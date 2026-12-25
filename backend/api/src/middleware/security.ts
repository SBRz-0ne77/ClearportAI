import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { allowedCorsOrigins, env } from "../config/env.js";

export const helmetMiddleware = helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:"],
    },
  },
  crossOriginResourcePolicy: { policy: "same-site" },
});

export const corsMiddleware = cors({
  origin: (origin, callback) => {
    if (
      !origin ||
      allowedCorsOrigins.includes(origin) ||
      (env.NODE_ENV === "development" &&
        (/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i.test(origin) ||
          /^http:\/\/192\.168\.\d+\.\d+:3000$/.test(origin)))
    ) {
      callback(null, true);
      return;
    }
    callback(new Error(`Origin ${origin} not allowed by CORS`));
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "X-CSRF-Token", "X-Request-Id", "Authorization"],
  exposedHeaders: ["X-Request-Id"],
});

export const globalRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: env.NODE_ENV === "test" ? 1000 : 120,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: "RATE_LIMITED",
      message: "Too many requests — please slow down.",
    },
  },
});

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.NODE_ENV === "test" ? 500 : 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: "RATE_LIMITED",
      message: "Too many authentication attempts — please try again shortly.",
    },
  },
});

export const demoLoginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.NODE_ENV === "test" ? 500 : 200,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: "RATE_LIMITED",
      message: "Demo workspace rate limit reached — please wait a moment and try again.",
    },
  },
});

export const uploadRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: env.NODE_ENV === "test" ? 500 : 30,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: "RATE_LIMITED",
      message: "Too many document uploads — please wait a moment before uploading again.",
    },
  },
});

export const aiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: env.NODE_ENV === "test" ? 500 : 25,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    success: false,
    error: {
      code: "RATE_LIMITED",
      message: "AI request quota reached for this minute — please wait a moment.",
    },
  },
});
