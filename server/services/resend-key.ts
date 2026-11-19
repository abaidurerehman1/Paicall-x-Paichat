/**
 * Resend API keys are either "Full access" or "Sending access". A sending-only key is refused
 * by every endpoint except sending (e.g. listing domains) with this error, although it is valid.
 */
export function isSendOnlyResendKeyError(error: { name?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.name === "restricted_api_key" || /restricted to only send emails/i.test(error.message ?? "");
}
