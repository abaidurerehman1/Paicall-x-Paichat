/**
 * IND-06: which workspace an action runs for, without passing it through every call. Web requests carry it (the
 * signed-in user, set by the auth middleware on req.userId); background jobs set it with withUsageUser(). The AI
 * meter reads it to attribute model tokens.
 */
import { AsyncLocalStorage } from "async_hooks";
import type { NextFunction, Request, Response } from "express";

type Store = { userId?: string | null; req?: Request & { userId?: string } };
const als = new AsyncLocalStorage<Store>();

/** Express middleware (early): every request runs in its own context. */
export function usageContextMiddleware(req: Request, _res: Response, next: NextFunction) {
  als.run({ req: req as Request & { userId?: string } }, next);
}

/** Runs `fn` for this workspace (background jobs). */
export function withUsageUser<T>(userId: string | null | undefined, fn: () => Promise<T>): Promise<T> {
  return userId ? als.run({ userId }, fn) : fn();
}

export function currentUsageUser(): string | null {
  const s = als.getStore();
  return s?.userId ?? s?.req?.userId ?? null;
}
