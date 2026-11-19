// An SMS arriving at one of the account's numbers (what the Twilio / Plivo webhook hands over). Runs in this process, whose
// TWILIO_API_BASE / PLIVO_API_BASE point at the suite's fake provider (lib.mjs runHelper), so a reply never really goes out.
// Args: from to body     Prints: RESULT {"handled", "reason"?, "error"?}
await import(new URL("../../../server/load-env.ts", import.meta.url).href);
const { handleInboundSms } = await import(new URL("../../../server/sms/inbound.ts", import.meta.url).href);

const [from, to, body] = process.argv.slice(2);
try {
  const out = await handleInboundSms({ provider: "twilio", from, to, body, messageId: `SM-e2e-${Date.now()}` });
  console.log(`RESULT ${JSON.stringify(out)}`);
} catch (e: any) {
  // The opt-out itself is recorded before the confirmation text; a failed (fake) send is reported, not fatal.
  console.log(`RESULT ${JSON.stringify({ handled: true, error: String(e?.message ?? e).slice(0, 200) })}`);
}
process.exit(0);
