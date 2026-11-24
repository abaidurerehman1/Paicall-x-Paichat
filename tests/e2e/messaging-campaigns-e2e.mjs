// Messaging campaigns: deleting.
//   A draft is deleted · a campaign that may still send (scheduled, running, paused …) is refused until it's
//   cancelled · a cancelled or completed one is deleted together with the automation its launch built (one
//   statement) · another account can't delete it · the automation of a campaign that wasn't deleted stays.
// Nothing is sent: launched states are set in the database, with an automation row that has no steps.
import { call, crashed, dropUsers, finish, login, makeUser, ok, one, sql } from "./lib.mjs";

const A_EMAIL = "e2e-mc-a@local.test", B_EMAIL = "e2e-mc-b@local.test", PW = "Campaign12345";
const A = makeUser(A_EMAIL, PW);
makeUser(B_EMAIL, PW, { name: "Other" });
const M = "/api/messaging-campaigns";

/** A campaign in a launched state, with its automation (as a launch leaves it). */
async function launched(token, name, status) {
  const id = (await call("POST", M, token, { name })).d.data?.id;
  const automation = one(`INSERT INTO automations (user_id, name, status) VALUES ('${A}', 'Campaign: ${name}', 'paused') RETURNING id`);
  sql(`UPDATE messaging_campaigns SET status = '${status}', automation_id = '${automation}' WHERE id = '${id}'`);
  return { id, automation };
}
const exists = (table, id) => one(`SELECT count(*) FROM ${table} WHERE id = '${id}'`) === "1";

try {
  const TA = await login(A_EMAIL, PW), TB = await login(B_EMAIL, PW);
  let r;

  // ══ A draft ══
  const draft = (await call("POST", M, TA, { name: "Spring offer" })).d.data?.id;
  r = await call("DELETE", `${M}/${draft}`, TB);
  ok(r.s === 404 && exists("messaging_campaigns", draft), "another account can't delete it", r.d);
  r = await call("DELETE", `${M}/${draft}`, TA);
  ok(r.s === 200 && r.d.data?.deleted === true && !exists("messaging_campaigns", draft), "a draft is deleted", r.d);
  ok((await call("GET", `${M}/${draft}`, TA)).s === 404, "and is gone");

  // ══ Still able to send → cancel first ══
  for (const status of ["pending_approval", "scheduled", "starting", "running", "paused"]) {
    const c = await launched(TA, `Live ${status}`, status);
    r = await call("DELETE", `${M}/${c.id}`, TA);
    ok(r.s === 409 && /Cancel the campaign/.test(r.d.error) && exists("messaging_campaigns", c.id) && exists("automations", c.automation),
      `a ${status} campaign is refused ("cancel it first"), its automation kept`, r.d);
  }

  // ══ Ended → deleted with its automation ══
  for (const status of ["cancelled", "completed"]) {
    const c = await launched(TA, `Ended ${status}`, status);
    const other = await launched(TA, `Kept ${status}`, status);
    r = await call("DELETE", `${M}/${c.id}`, TA);
    ok(r.s === 200 && !exists("messaging_campaigns", c.id) && !exists("automations", c.automation), `a ${status} campaign is deleted with its automation`, r.d);
    ok(exists("messaging_campaigns", other.id) && exists("automations", other.automation), "another campaign and its automation are untouched");
  }

  // The real flow: cancel, then delete.
  const live = await launched(TA, "Cancel then delete", "running");
  r = await call("POST", `${M}/${live.id}/cancel`, TA);
  ok(r.s === 200 && r.d.data?.status === "cancelled", "a running campaign is cancelled", r.d);
  r = await call("DELETE", `${M}/${live.id}`, TA);
  ok(r.s === 200 && !exists("messaging_campaigns", live.id) && !exists("automations", live.automation), "then deleted, with its automation", r.d);
} catch (e) {
  crashed(e);
} finally {
  dropUsers(A_EMAIL, B_EMAIL);
  finish();
}
