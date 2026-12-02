/**
 * A phone number a user may call from: one they bought ("active") or one an admin gave them from the pool
 * ("assigned"). The rest of the app (incoming lines, flows) already accepts both.
 */
export const USABLE_NUMBER_STATUSES = ["active", "assigned"] as const;

export const isUsableNumberStatus = (status: string | null | undefined): boolean =>
  (USABLE_NUMBER_STATUSES as readonly string[]).includes(String(status));
