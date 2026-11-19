// PLT-12 critical journey: a new customer signs up (email code), creates a phone agent, creates a call
// campaign, uploads contacts, and reads the results after the calls. Nothing real is sent or dialled:
// the sign-up code is read from the database (DEV_OTP_LOG_ONLY, set by run.sh) and the finished calls
// are written the way the call engine records them.
import { call, crashed, dropUsers, finish, ok, one, sql, B } from "./lib.mjs";

const EMAIL = "e2e-journey@local.test", PW = "Journey12345";
sql(`DELETE FROM users WHERE email = '${EMAIL}'`);
sql(`DELETE FROM otp_verifications WHERE email = '${EMAIL}'`);

try {
  // ══ 1. Sign up ══
  let r = await call("POST", "/api/auth/register", null, { email: EMAIL, password: PW, name: "Journey Clinic" });
  ok(r.s === 400 && /not verified/i.test(r.d.error), "registering before the email is verified is refused", r.d);

  r = await call("POST", "/api/auth/send-otp", null, { email: EMAIL, name: "Journey Clinic" });
  ok(r.s === 200 && r.d.success, "a sign-up code is issued", r.d);
  const code = one(`SELECT otp_code FROM otp_verifications WHERE email = '${EMAIL}' ORDER BY created_at DESC LIMIT 1`);
  ok(/^\d{6}$/.test(code), "the code is a 6-digit number", code);

  r = await call("POST", "/api/auth/verify-otp", null, { email: EMAIL, otpCode: code === "000000" ? "111111" : "000000" });
  ok(r.s === 400, "a wrong code is refused", r.d);
  r = await call("POST", "/api/auth/verify-otp", null, { email: EMAIL, otpCode: code });
  ok(r.s === 200, "the right code verifies the email", r.d);

  r = await call("POST", "/api/auth/register", null, { email: EMAIL, password: PW, name: "Journey Clinic" });
  const T = r.d?.token;
  ok(r.s === 200 && T && r.d.user?.email === EMAIL, "the account is created and signed in", r.d);
  const U = one(`SELECT id FROM users WHERE email = '${EMAIL}'`);
  ok(one(`SELECT plan_type FROM users WHERE id = '${U}'`) === "free", "a new account starts on the Free plan");
  r = await call("POST", "/api/auth/register", null, { email: EMAIL, password: PW, name: "Journey Clinic" });
  ok(r.s === 400, "the same email cannot register twice", r.d);

  // ══ 2. Create a phone agent (OpenAI engine: nothing is created at ElevenLabs) ══
  r = await call("POST", "/api/agents", T, {
    type: "incoming", name: "Journey Receptionist", telephonyProvider: "twilio_openai", openaiVoice: "marin", language: "en",
    systemPrompt: "You are the receptionist of Journey Clinic. Book appointments and answer questions politely.",
    firstMessage: "Hello, Journey Clinic.",
  });
  const AGENT = r.d?.id;
  ok((r.s === 200 || r.s === 201) && AGENT && !r.d.elevenLabsAgentId, "the agent is created", r.d);
  r = await call("GET", "/api/agents", T);
  ok(r.s === 200 && Array.isArray(r.d) && r.d.some((a) => a.id === AGENT), "the agent is in the account's agent list", r.d);

  // ══ 3. Create a campaign and upload contacts ══
  r = await call("POST", "/api/campaigns", T, { name: "Journey recall campaign", type: "outbound" });
  ok(r.s === 400 && /agent/i.test(r.d.error), "a campaign without an agent is refused", r.d);
  r = await call("POST", "/api/campaigns", T, { name: "Journey recall campaign", type: "outbound", agentId: AGENT, goal: "Book a check-up" });
  const CAMPAIGN = r.d?.id;
  ok((r.s === 200 || r.s === 201) && CAMPAIGN, "the campaign is created with the agent", r.d);

  const csv = "firstName,lastName,phone\nSara,Khan,+971501230701\nOmar,Ali,+971501230702\nLina,Haddad,+971501230703\n";
  const fd = new FormData();
  fd.append("file", new Blob([csv], { type: "text/csv" }), "contacts.csv");
  const up = await fetch(`${B}/api/campaigns/${CAMPAIGN}/contacts/upload`, { method: "POST", headers: { Authorization: `Bearer ${T}` }, body: fd });
  const upBody = await up.json().catch(() => ({}));
  ok(up.status === 200 && upBody.count === 3, "three contacts are uploaded to the campaign", upBody);
  r = await call("GET", `/api/campaigns/${CAMPAIGN}/contacts`, T);
  const contacts = Array.isArray(r.d) ? r.d : r.d?.contacts ?? r.d?.data ?? [];
  ok(r.s === 200 && contacts.length === 3, "the campaign lists its three contacts", r.d);

  r = await call("GET", `/api/campaigns/${CAMPAIGN}/validate`, T);
  ok(r.s === 200 && r.d && typeof r.d === "object", "the launch check answers (no number connected yet)", r.d);

  // ══ 4. Results after the calls ══
  const byPhone = Object.fromEntries(contacts.map((c) => [c.phone, c.id]));
  const callRow = (phone, status, duration, summary) =>
    sql(`INSERT INTO calls (user_id, campaign_id, contact_id, phone_number, status, call_direction, duration, ai_summary, started_at, ended_at)
         VALUES ('${U}', '${CAMPAIGN}', '${byPhone[phone]}', '${phone}', '${status}', 'outgoing', ${duration}, ${summary ? `'${summary}'` : "NULL"},
                 now() - interval '10 minutes', now() - interval '9 minutes')`);
  callRow("+971501230701", "completed", 95, "Booked a check-up for Monday 10:00.");
  callRow("+971501230702", "completed", 40, "Not interested at the moment.");
  callRow("+971501230703", "failed", 0, null);

  r = await call("GET", `/api/campaigns/${CAMPAIGN}/calls`, T);
  const calls = Array.isArray(r.d) ? r.d : [];
  ok(r.s === 200 && calls.length === 3, "the campaign shows its three calls", r.d);
  ok(calls.filter((c) => c.status === "completed").length === 2 && calls.filter((c) => c.status === "failed").length === 1,
    "two calls completed and one failed", calls.map((c) => c.status));
  ok(calls.some((c) => (c.aiSummary ?? c.ai_summary) === "Booked a check-up for Monday 10:00."), "the call summary is part of the results", calls);

  const exp = await fetch(`${B}/api/campaigns/${CAMPAIGN}/export`, { headers: { Authorization: `Bearer ${T}` } });
  const text = await exp.text();
  ok(exp.status === 200 && text.includes("+971501230701") && text.includes("+971501230703"), "the results export lists the contacts", text.slice(0, 300));

  // ══ 5. Nobody else sees it ══
  r = await call("GET", `/api/campaigns/${CAMPAIGN}/calls`, null);
  ok(r.s === 401, "the results need a signed-in user", r.d);
} catch (e) {
  crashed(e);
} finally {
  sql(`DELETE FROM otp_verifications WHERE email = '${EMAIL}'`);
  dropUsers(EMAIL);
  finish();
}
