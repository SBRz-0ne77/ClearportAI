import crypto from "node:crypto";
import { Router } from "express";
import argon2 from "argon2";
import {
  googleGmailLoginSchema,
  loginSchema,
  registerSchema,
} from "@clearport/contracts";
import { env } from "../../config/env.js";
import { badRequest, conflict, forbidden, unauthorized } from "../../lib/http-error.js";
import { sendSuccess } from "../../lib/response.js";
import {
  clearSessionCookie,
  requireAuth,
  SESSION_COOKIE_NAME,
  setSessionCookie,
  verifyCsrf,
} from "../../middleware/auth.js";
import { authRateLimiter, demoLoginRateLimiter } from "../../middleware/security.js";
import { validateBody } from "../../middleware/validate.js";
import { authRepo } from "../../repositories/auth.repo.js";

export const identityRouter = Router();

identityRouter.post("/register", authRateLimiter, validateBody(registerSchema), async (req, res) => {
  const { name, organizationName, email, password } = req.body;
  if (await authRepo.emailExists(email)) {
    throw conflict("An account with this email already exists.");
  }

  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
  const { rawToken, sessionUser } = await authRepo.registerOwner({
    name,
    organizationName,
    email,
    passwordHash,
  });
  setSessionCookie(res, rawToken);

  await authRepo.recordAuditLog({
    organizationId: sessionUser.organizationId,
    actorEmail: sessionUser.email,
    action: "USER_REGISTERED",
    resource: `organization:${sessionUser.organizationId}`,
    requestId: req.requestId ?? "unknown",
  });

  sendSuccess(req, res, { user: sessionUser }, 201);
});

identityRouter.post("/login", authRateLimiter, validateBody(loginSchema), async (req, res) => {
  const { email, password } = req.body;
  const user = await authRepo.findUserByEmail(email);
  if (!user) {
    throw unauthorized("Invalid email or password.");
  }

  const valid = await argon2.verify(user.passwordHash, password);
  if (!valid) {
    throw unauthorized("Invalid email or password.");
  }

  const { rawToken, sessionId, sessionUser } = await authRepo.createSessionForUser({
    userId: user.id,
    name: user.name,
    email: user.email,
    organizationId: user.organizationId,
    organizationName: user.organizationName,
    role: user.role,
  });
  setSessionCookie(res, rawToken);

  await authRepo.recordAuditLog({
    organizationId: user.organizationId,
    actorEmail: user.email,
    action: "USER_LOGIN",
    resource: `session:${sessionId}`,
    requestId: req.requestId ?? "unknown",
  });

  sendSuccess(req, res, { user: sessionUser });
});

identityRouter.post("/demo-login", demoLoginRateLimiter, async (req, res) => {
  const user = await authRepo.findUserByEmail("rahim@meghnaapparels.com");
  if (!user) throw unauthorized("Demo account unavailable");
  const { rawToken, sessionUser } = await authRepo.createSessionForUser({
    userId: user.id,
    name: user.name,
    email: user.email,
    organizationId: user.organizationId,
    organizationName: user.organizationName,
    role: user.role,
  });
  setSessionCookie(res, rawToken);
  sendSuccess(req, res, { user: sessionUser });
});

identityRouter.post("/logout", requireAuth, verifyCsrf, async (req, res) => {
  const rawToken = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  if (rawToken) await authRepo.revokeSession(rawToken);
  clearSessionCookie(res);
  sendSuccess(req, res, { loggedOut: true });
});

identityRouter.get("/me", (req, res) => {
  sendSuccess(req, res, { user: req.sessionUser ?? null });
});

// ---------- Google / Gmail OAuth 2.0 (OIDC) ----------

const OAUTH_STATE_COOKIE = "clearport_oauth_state";

function isGoogleOAuthConfigured(): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

identityRouter.get("/providers", (req, res) => {
  sendSuccess(req, res, {
    googleOAuthConfigured: isGoogleOAuthConfigured(),
    googleDevFallbackEnabled: env.NODE_ENV !== "production",
  });
});

identityRouter.get("/google", authRateLimiter, (_req, res) => {
  if (!isGoogleOAuthConfigured()) {
    throw badRequest(
      "Google OAuth client credentials (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) are not configured on the server.",
    );
  }
  const state = crypto.randomBytes(24).toString("base64url");
  res.cookie(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: "lax",
    path: "/",
    maxAge: 10 * 60 * 1000,
  });

  const redirectUri = env.GOOGLE_CALLBACK_URL ?? `${env.WEB_APP_URL}/api/v1/auth/google/callback`;
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    prompt: "select_account",
    state,
  });

  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

identityRouter.get("/google/callback", authRateLimiter, async (req, res) => {
  if (!isGoogleOAuthConfigured()) {
    throw badRequest("Google OAuth is not configured.");
  }

  const code = typeof req.query.code === "string" ? req.query.code : "";
  const state = typeof req.query.state === "string" ? req.query.state : "";
  const expectedState = req.cookies?.[OAUTH_STATE_COOKIE] as string | undefined;

  res.clearCookie(OAUTH_STATE_COOKIE, { path: "/" });

  if (!code || !state || !expectedState || state !== expectedState) {
    throw forbidden("Invalid OAuth state or authorization code.");
  }

  const redirectUri = env.GOOGLE_CALLBACK_URL ?? `${env.WEB_APP_URL}/api/v1/auth/google/callback`;
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID!,
      client_secret: env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });

  if (!tokenRes.ok) {
    throw unauthorized("Failed to exchange Google authorization code.");
  }

  const tokenData = (await tokenRes.json()) as { access_token?: string };
  if (!tokenData.access_token) {
    throw unauthorized("Google OAuth did not return an access token.");
  }

  const profileRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  if (!profileRes.ok) {
    throw unauthorized("Failed to retrieve Google account profile.");
  }

  const profile = (await profileRes.json()) as {
    email?: string;
    email_verified?: boolean;
    name?: string;
  };
  if (!profile.email || !profile.email_verified) {
    throw unauthorized("A verified Google Gmail account is required.");
  }

  const randomSecretHash = await argon2.hash(crypto.randomBytes(24).toString("hex"), {
    type: argon2.argon2id,
  });
  const user = await authRepo.findOrCreateGoogleUser({
    email: profile.email,
    displayName: profile.name,
    randomPasswordHash: randomSecretHash,
  });
  const { rawToken } = await authRepo.createSessionForUser({
    userId: user.id,
    name: user.name,
    email: user.email,
    organizationId: user.organizationId,
    organizationName: user.organizationName,
    role: user.role,
  });
  setSessionCookie(res, rawToken);

  await authRepo.recordAuditLog({
    organizationId: user.organizationId,
    actorEmail: user.email,
    action: "USER_GOOGLE_OAUTH_LOGIN",
    resource: `user:${user.email}`,
    requestId: req.requestId ?? "unknown",
  });

  res.redirect(`${env.WEB_APP_URL}/dashboard`);
});

identityRouter.post(
  "/google/dev",
  authRateLimiter,
  validateBody(googleGmailLoginSchema),
  async (req, res) => {
    if (env.NODE_ENV === "production") {
      throw forbidden("Dev Gmail login is disabled in production; use Google OAuth 2.0.");
    }
    const { email, name } = req.body as { email: string; name?: string };
    const randomSecretHash = await argon2.hash(crypto.randomBytes(24).toString("hex"), {
      type: argon2.argon2id,
    });
    const user = await authRepo.findOrCreateGoogleUser({
      email,
      displayName: name,
      randomPasswordHash: randomSecretHash,
    });
    const { rawToken, sessionUser } = await authRepo.createSessionForUser({
      userId: user.id,
      name: user.name,
      email: user.email,
      organizationId: user.organizationId,
      organizationName: user.organizationName,
      role: user.role,
    });
    setSessionCookie(res, rawToken);

    await authRepo.recordAuditLog({
      organizationId: user.organizationId,
      actorEmail: user.email,
      action: "USER_GOOGLE_GMAIL_LOGIN",
      resource: `user:${user.email}`,
      requestId: req.requestId ?? "unknown",
    });

    sendSuccess(req, res, { user: sessionUser });
  },
);
