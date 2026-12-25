import type { NextFunction, Request, Response } from "express";
import type { ApiErrorResponse } from "@clearport/contracts";
import { HttpError } from "../lib/http-error.js";
import { logger } from "../lib/logger.js";

export function notFoundHandler(req: Request, res: Response): void {
  const payload: ApiErrorResponse = {
    success: false,
    error: {
      code: "NOT_FOUND",
      message: `Route ${req.method} ${req.originalUrl} does not exist`,
    },
    meta: {
      requestId: req.requestId ?? "unknown",
      timestamp: new Date().toISOString(),
    },
  };
  res.status(404).json(payload);
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof HttpError) {
    const payload: ApiErrorResponse = {
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
      meta: {
        requestId: req.requestId ?? "unknown",
        timestamp: new Date().toISOString(),
      },
    };
    res.status(err.status).json(payload);
    return;
  }

  if (
    err instanceof SyntaxError &&
    "status" in err &&
    (err as { status?: number }).status === 400 &&
    "body" in err
  ) {
    const payload: ApiErrorResponse = {
      success: false,
      error: {
        code: "BAD_REQUEST",
        message: "Malformed JSON in request body.",
      },
      meta: {
        requestId: req.requestId ?? "unknown",
        timestamp: new Date().toISOString(),
      },
    };
    res.status(400).json(payload);
    return;
  }

  logger.error({ err, requestId: req.requestId }, "Unhandled Express error");

  const payload: ApiErrorResponse = {
    success: false,
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message: "An unexpected server error occurred",
    },
    meta: {
      requestId: req.requestId ?? "unknown",
      timestamp: new Date().toISOString(),
    },
  };
  res.status(500).json(payload);
}
