import type { NextFunction, Request, Response } from "express";
import type { OrgRole } from "@clearport/contracts";
import { env } from "../config/env.js";
import { forbidden, unauthorized } from "../lib/http-error.js";
import { authRepo } from "../repositories/auth.repo.js";

export const SESSION_COOKIE_NAME = "clearport_session";

export function setSessionCookie(res: Response, rawToken: string): void {
  res.cookie(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: "lax",
    path: "/",
    maxAge: env.SESSION_TTL_HOURS * 60 * 60 * 1000,
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: "lax",
    path: "/",
  });
}

export async function attachSessionMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const rawToken = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  if (!rawToken) {
    next();
    return;
  }

  const sessionUser = await authRepo.resolveSessionByRawToken(rawToken);
  if (sessionUser) {
    req.sessionUser = sessionUser;
  }
  next();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  if (!req.sessionUser) {
    next(unauthorized("Valid session required. Sign in to access this resource."));
    return;
  }
  next();
}

export function verifyCsrf(req: Request, _res: Response, next: NextFunction): void {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    next();
    return;
  }
  if (!req.sessionUser) {
    next(unauthorized("Session required for state-changing operation."));
    return;
  }
  const token = req.header("x-csrf-token");
  if (!token || token !== req.sessionUser.csrfToken) {
    next(forbidden("Invalid or missing CSRF token."));
    return;
  }
  next();
}

export function requireRole(...allowedRoles: OrgRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.sessionUser) {
      next(unauthorized());
      return;
    }
    if (!allowedRoles.includes(req.sessionUser.role)) {
      next(forbidden(`Role '${req.sessionUser.role}' cannot perform this action.`));
      return;
    }
    next();
  };
}

/**
 * Returns the authenticated user's organizationId, or resolves the seeded/first
 * organization UUID from PostgreSQL for read-only preview routes when unauthenticated.
 */
export async function resolveReadOrgId(req: Request): Promise<string | null> {
  if (req.sessionUser?.organizationId) return req.sessionUser.organizationId;
  return authRepo.resolveDemoOrgId();
}
