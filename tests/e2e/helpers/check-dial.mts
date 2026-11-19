// The calling compliance check that runs right before every call (server/calling/compliance.ts checkDial).
// Args: userId phone purpose(campaign|test|…) nowISO campaignScheduleJSON|-     Prints: RESULT {decision}
await import(new URL("../../../server/load-env.ts", import.meta.url).href);
const { checkDial } = await import(new URL("../../../server/calling/compliance.ts", import.meta.url).href);

const [userId, phone, purpose, nowIso, scheduleJson] = process.argv.slice(2);
const decision = await checkDial({
  userId, phone, purpose: purpose as any, now: new Date(nowIso),
  campaign: scheduleJson && scheduleJson !== "-" ? JSON.parse(scheduleJson) : null,
});
console.log(`RESULT ${JSON.stringify(decision)}`);
process.exit(0);
