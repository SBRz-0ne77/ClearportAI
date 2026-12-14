import type { Request, Response } from "express";
import type { ApiMeta, ApiSuccessResponse } from "@clearport/contracts";

export function sendSuccess<T>(
  req: Request,
  res: Response,
  data: T,
  status = 200,
  pagination?: ApiMeta["pagination"],
): void {
  const payload: ApiSuccessResponse<T> = {
    success: true,
    data,
    meta: {
      requestId: req.requestId ?? "unknown",
      timestamp: new Date().toISOString(),
      ...(pagination ? { pagination } : {}),
    },
  };
  res.status(status).json(payload);
}
