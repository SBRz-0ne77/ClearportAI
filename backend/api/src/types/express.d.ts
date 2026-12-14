import type { SessionUser } from "@clearport/contracts";

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      sessionUser?: SessionUser;
      validatedQuery?: unknown;
    }
  }
}

export {};
