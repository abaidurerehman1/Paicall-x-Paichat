/**
 * HHO-14: lock platforms behind one interface. Each provider puts a time-limited code on a device
 * and takes it off again; events (battery, failed attempts, a code used) come back through
 * handleLockEvent() — from the provider's webhook, or the test lock's simulator.
 *
 * "test" simulates a lock entirely in this app (codes are checked against their windows by
 * tryCode) — for demos and tests, and as the pattern for real adapters (Nuki, TTLock, igloohome …),
 * which add their API calls and a webhook route here.
 */
import crypto from "crypto";
import type { LockProvider as ProviderId } from "@shared/locks";

export type LockDevice = { id: string; provider: string; externalId: string | null; credentials: Record<string, unknown> | null };
export type CodeSpec = { code: string; name: string; startsAt: Date; endsAt: Date };

export interface LockProvider {
  id: ProviderId;
  /** Puts the code on the lock for its window; returns the provider's id for it. */
  createCode(lock: LockDevice, code: CodeSpec): Promise<{ externalCodeId: string }>;
  /** Takes the code off the lock (no error if it is already gone). */
  deleteCode(lock: LockDevice, externalCodeId: string): Promise<void>;
}

const testLock: LockProvider = {
  id: "test",
  async createCode() {
    return { externalCodeId: `test-${crypto.randomUUID()}` };
  },
  async deleteCode() {
    /* nothing on a device to remove: the code's status in the database is what the simulator checks */
  },
};

const PROVIDERS: Record<ProviderId, LockProvider> = { test: testLock };

export function providerFor(id: string): LockProvider {
  const p = PROVIDERS[id as ProviderId];
  if (!p) throw new Error(`Unknown lock provider "${id}"`);
  return p;
}
