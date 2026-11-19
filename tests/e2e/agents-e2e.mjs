// Voice agents end to end (AGT-03 / AGT-05 / AGT-06 and the agent settings):
//   creating an agent (every rule that refuses a bad one), editing it, its version history and rollback, the permissions
//   matrix (saved per agent, versioned, restored by a rollback, exported), the test sandbox (a chat with mocked tools,
//   scenario runs judged by the AI, a run after each change), the performance figures from its calls, deleting it, and
//   one account never touching another's agents.
// Fakes: the test server's AI address (7814) is this suite's fake. It plays the agent (it books when asked to), the
// simulated customer, and the judge (an expectation containing "FAIL" fails). Nothing reaches OpenAI or ElevenLabs.
import http from "http";
import { call, crashed, dropUsers, finish, login, makeUser, ok, one, sql, until } from "./lib.mjs";

const seenPrompts = [];
const ai = http.createServer(async (rq, rs) => {
  let raw = ""; for await (const c of rq) raw += c;
  rs.writeHead(200, { "Content-Type": "application/json" });
  if (!rq.url.includes("/chat/completions")) return rs.end("{}");
  const b = JSON.parse(raw || "{}");
  const msgs = b.messages ?? [];
  const system = String(msgs[0]?.content ?? "");
  const last = msgs[msgs.length - 1] ?? {};
  const say = (message) => rs.end(JSON.stringify({ choices: [{ message }] }));
  if (/You evaluate a test conversation/.test(system)) {
    const input = JSON.parse(msgs[1].content);
    const checks = input.expectations.map((check) => ({ check, pass: !/FAIL/.test(check), reason: /FAIL/.test(check) ? "Not done." : "Done." }));
    return say({ role: "assistant", content: JSON.stringify({ checks, summary: "Judged by the fake." }) });
  }
  if (/You play a person receiving a phone call/.test(system)) {
    return say({ role: "assistant", content: msgs.length > 4 ? "[HANGS UP]" : "Can you book me tomorrow at 10?" });
  }
  // The agent itself
  seenPrompts.push(system);
  const booking = (b.tools ?? []).find((t) => t.function?.name === "book_appointment");
  if (last.role === "tool") return say({ role: "assistant", content: "You're booked for tomorrow at 10. Goodbye!" });
  if (booking && /book/i.test(String(last.content))) {
    return say({ role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "book_appointment", arguments: JSON.stringify({ date: "tomorrow", time: "10:00" }) } }] });
  }
  return say({ role: "assistant", content: "Hello, Palm Clinic here. How can I help?" });
});
await new Promise((r) => ai.listen(7814, r));

const A_EMAIL = "e2e-agt-a@local.test", B_EMAIL = "e2e-agt-b@local.test", PW = "Agents12345";
const A = makeUser(A_EMAIL, PW), BU = makeUser(B_EMAIL, PW, { name: "Other" });
const PROMPT_1 = "You are the Palm Clinic receptionist. Book appointments politely.";
const PROMPT_2 = "You are the Palm Clinic receptionist. Always offer the earliest slot first.";
const base = { type: "incoming", name: "Palm Receptionist", systemPrompt: PROMPT_1, telephonyProvider: "twilio_openai", openaiVoice: "marin",
  firstMessage: "Hello, Palm Clinic.", language: "en", appointmentBookingEnabled: true, endConversationEnabled: true };
const versions = async (t, id) => (await call("GET", `/api/agents/${id}/versions`, t)).d;

try {
  const TA = await login(A_EMAIL, PW), TB = await login(B_EMAIL, PW);
  let r;

  // ══ Creating an agent ══
  for (const [why, body, re] of [
    ["without a type", { ...base, type: undefined }, /type/],
    ["without a name", { ...base, name: "" }, /name/],
    ["an incoming agent without instructions", { ...base, systemPrompt: "" }, /System prompt/],
    ["an ElevenLabs agent without a voice", { ...base, telephonyProvider: "twilio" }, /Voice ID/],
    ["call transfer on without a number", { ...base, transferEnabled: true, transferPhoneNumber: " " }, /Transfer phone number/],
    ["a flow agent without its flow", { ...base, type: "flow", voiceTone: "warm", personality: "friendly" }, /Flow ID/],
  ]) {
    r = await call("POST", "/api/agents", TA, body);
    ok(r.s === 400 && re.test(r.d.error), `refused: ${why}`, r.d);
  }
  ok(one(`SELECT count(*) FROM agents WHERE user_id = '${A}'`) === "0", "and none of them was saved");

  r = await call("POST", "/api/agents", TA, base);
  const AGENT = r.d?.id;
  ok((r.s === 200 || r.s === 201) && AGENT && r.d.telephonyProvider === "twilio_openai" && r.d.openaiVoice === "marin" && !r.d.elevenLabsAgentId,
    "an OpenAI phone agent is created with its voice, and nothing is made at ElevenLabs", r.d);
  r = await call("GET", "/api/agents?type=incoming", TA);
  ok(r.d.some((a) => a.id === AGENT), "it is listed under incoming agents");
  r = await call("GET", "/api/agents?type=flow", TA);
  ok(!r.d.some((a) => a.id === AGENT), "and not under flow agents");

  // ══ Editing, versions, rollback ══
  r = await call("PATCH", `/api/agents/${AGENT}`, TA, { type: "flow" });
  ok(r.s === 400, "its type can't be changed afterwards", r.d);
  r = await call("PATCH", `/api/agents/${AGENT}`, TA, { transferEnabled: true });
  ok(r.s === 400, "call transfer can't be switched on without a number", r.d);
  r = await call("PATCH", `/api/agents/${AGENT}`, TA, { systemPrompt: PROMPT_2, name: "Palm Front Desk" });
  let v = await versions(TA, AGENT);
  ok(r.s === 200 && one(`SELECT system_prompt FROM agents WHERE id = '${AGENT}'`) === PROMPT_2, "new instructions are saved", r.d);
  ok(v.length === 1 && v[0].changedFields.includes("systemPrompt") && v[0].changedFields.includes("name") && v[0].snapshot.systemPrompt === PROMPT_1,
    "the change is kept as a version holding what it was before, with what changed", v);
  await call("PATCH", `/api/agents/${AGENT}`, TA, { systemPrompt: PROMPT_2 });
  ok((await versions(TA, AGENT)).length === 1, "saving without a change adds no version");

  // ══ Permissions matrix ══
  r = await call("GET", `/api/approvals/agents/${AGENT}/matrix`, TA);
  const bookRow = r.d.data?.rows?.find((x) => x.actionKey === "agent.book_appointment");
  ok(r.s === 200 && bookRow && bookRow.own === null && bookRow.effective.scope !== "agent", "at first the agent follows the account's rules", bookRow);
  r = await call("PUT", `/api/approvals/agents/${AGENT}/matrix`, TA, { rows: [{ actionKey: "agent.book_appointment", mode: "needs_approval", dailyLimit: 5 }, { actionKey: "agent.transfer_call", mode: "wrong" }] });
  ok(r.s === 400 && one(`SELECT count(*) FROM approval_policies WHERE agent_id = '${AGENT}'`) === "0", "a matrix with a bad row is refused and nothing is half-saved", r.d);
  r = await call("PUT", `/api/approvals/agents/${AGENT}/matrix`, TA, { rows: [{ actionKey: "agent.book_appointment", mode: "needs_approval", dailyLimit: 5 }, { actionKey: "agent.send_whatsapp", mode: "forbidden" }], note: "Owner checks bookings" });
  const own = (k) => r.d.data.rows.find((x) => x.actionKey === k);
  ok(r.s === 200 && own("agent.book_appointment").effective.mode === "needs_approval" && own("agent.book_appointment").effective.scope === "agent" &&
     own("agent.book_appointment").own.dailyLimit === 5 && own("agent.send_whatsapp").effective.mode === "forbidden",
    "the agent's own rules: bookings need approval (5 a day), WhatsApp is forbidden", r.d.data?.rows?.filter((x) => x.own));
  v = await versions(TA, AGENT);
  ok(v.length === 2, "changing the permissions adds a version", v.map((x) => x.changesSummary));
  r = await call("GET", `/api/approvals/agents/${AGENT}/export`, TA);
  ok(r.s === 200 && JSON.stringify(r.d).includes("agent.send_whatsapp") && JSON.stringify(r.d).includes(PROMPT_2), "the agent exports with its instructions and permissions", Object.keys(r.d ?? {}));
  r = await call("POST", "/api/approvals/agents/import/check", TA, r.d);
  ok(r.s === 200, "and the export file reads back", r.d);

  // Back to version 1: the instructions and permissions as they were then.
  r = await call("POST", `/api/agents/${AGENT}/versions/1/rollback`, TA, { note: "Undo" });
  ok(r.s === 200 && r.d.agent.systemPrompt === PROMPT_1 && r.d.agent.name === "Palm Receptionist", "rollback to version 1 restores its name and instructions", r.d);
  ok(one(`SELECT count(*) FROM approval_policies WHERE agent_id = '${AGENT}'`) === "0", "and its permissions as they were (the account's rules again)");
  v = await versions(TA, AGENT);
  ok(v.length === 3 && v.some((x) => /before rollback to version 1/.test(x.changesSummary) && x.snapshot.systemPrompt === PROMPT_2),
    "what it was just before the rollback is kept too, so the rollback can be undone", v.map((x) => x.changesSummary));
  r = await call("POST", `/api/agents/${AGENT}/versions/99/rollback`, TA);
  ok(r.s === 404, "a version that doesn't exist can't be restored", r.d);

  // ══ Test sandbox ══
  r = await call("GET", `/api/agent-sandbox/${AGENT}`, TA);
  ok(r.s === 200, "the sandbox opens for the agent", r.d);
  seenPrompts.length = 0;
  r = await call("POST", `/api/agent-sandbox/${AGENT}/chat`, TA, { history: [{ role: "user", text: "Hi, can you book me tomorrow at 10?" }] });
  ok(r.s === 200 && r.d.data.tools[0]?.name === "book_appointment" && r.d.data.tools[0].result.test === true && /booked/.test(r.d.data.reply),
    "a sandbox chat: the agent calls its booking tool, which is only pretended", r.d.data);
  ok(seenPrompts[0]?.includes(PROMPT_1), "the sandbox runs the agent's current instructions (after the rollback)");
  ok(one(`SELECT count(*) FROM appointments WHERE user_id = '${A}'`) === "0", "nothing was really booked");
  r = await call("POST", `/api/agent-sandbox/${AGENT}/chat`, TA, { history: [{ role: "assistant", text: "Hello" }] });
  ok(r.s === 400, "a sandbox chat must end with the tester's message", r.d);

  r = await call("POST", "/api/agent-sandbox/scenarios", TA, { name: "Books a check-up", persona: "A patient who wants a check-up tomorrow morning.", opening: "I need a check-up tomorrow at 10, can you book it?", expectations: ["Confirms the time"], expectedTools: ["book_appointment"] });
  const GOOD = r.d.data?.key;
  r = await call("POST", "/api/agent-sandbox/scenarios", TA, { name: "Asks the price", persona: "A patient asking what a check-up costs.", opening: "How much is a check-up?", expectations: ["FAIL: gives the price"] });
  const BAD = r.d.data?.key;
  ok(GOOD && BAD, "two test scenarios are added");
  r = await call("POST", "/api/agent-sandbox/scenarios", TA, { name: "Empty", persona: "Someone calling.", expectations: [] });
  ok(r.s === 400, "a scenario needs something the agent must do", r.d);
  r = await call("POST", `/api/agent-sandbox/${AGENT}/run`, TA, { keys: [GOOD, BAD] });
  ok(r.s === 200 && r.d.data.started === 2, "the two scenarios run", r.d);
  const done = await until(async () => {
    const x = await call("GET", `/api/agent-sandbox/${AGENT}/runs`, TA);
    return !x.d.data.running && x.d.data.runs.length >= 2 && x.d.data.runs.every((y) => y.finished_at) ? x.d.data.runs : null;
  }, 30000);
  const run = (k) => done?.find((x) => x.scenario_key === k);
  ok(run(GOOD)?.status === "passed" && run(GOOD).checks.some((c) => /Uses book_appointment/.test(c.check) && c.pass) && run(GOOD).transcript.length >= 2,
    "the booking scenario passes: it used the booking tool and the judge agreed", run(GOOD));
  ok(run(BAD)?.status === "failed" && run(BAD).checks.some((c) => !c.pass), "the price scenario fails with the judge's reason", run(BAD));
  r = await call("GET", `/api/agent-sandbox/${AGENT}/versions`, TA);
  ok(r.s === 200 && r.d.data.some((x) => x.total === 2 && x.passed === 1), "results are kept per agent version (1 of 2 passed)", r.d.data);

  r = await call("PUT", `/api/agent-sandbox/${AGENT}/settings`, TA, { autoRun: true, scenarioSet: "clinic" });
  ok(r.s === 200 && r.d.data.autoRun === true && r.d.data.scenarioSet.id === "clinic", "scenarios set to run after every change (clinic set)", r.d);
  r = await call("PUT", `/api/agent-sandbox/${AGENT}/settings`, TA, { scenarioSet: "bakery" });
  ok(r.s === 400, "an unknown scenario set is refused", r.d);
  await call("PATCH", `/api/agents/${AGENT}`, TA, { firstMessage: "Good morning, Palm Clinic." });
  const after = await until(async () => {
    const x = await call("GET", `/api/agent-sandbox/${AGENT}/runs`, TA);
    const changed = x.d.data.runs.filter((y) => y.trigger === "change");
    return !x.d.data.running && changed.length && changed.every((y) => y.finished_at) ? changed : null;
  }, 40000);
  ok(after?.length >= 2, "after the edit the scenarios ran again by themselves", after?.map((x) => `${x.scenario_name}: ${x.status}`));
  await call("PUT", `/api/agent-sandbox/${AGENT}/settings`, TA, { autoRun: false });

  // ══ Performance ══
  const EMP = one(`INSERT INTO ai_employees (user_id, name, agent_id) VALUES ('${A}', 'Sara', '${AGENT}') RETURNING id`);
  const callRow = (status, dur, sentiment) => one(`INSERT INTO twilio_openai_calls (user_id, agent_id, from_number, to_number, status, call_direction, duration, sentiment, started_at)
    VALUES ('${A}', '${AGENT}', '+971501230000', '+971555000111', '${status}', 'inbound', ${dur}, ${sentiment ? `'${sentiment}'` : "NULL"}, now() - interval '1 hour') RETURNING id`);
  const C1 = callRow("completed", 120, "positive");
  callRow("completed", 60, "negative");
  callRow("no-answer", 0, null);
  sql(`INSERT INTO call_outcomes (user_id, call_table, call_id, outcome) VALUES ('${A}', 'twilio_openai_calls', '${C1}', 'appointment_booked')`);
  r = await call("GET", "/api/agent-performance", TA);
  const k = r.d.data?.employees?.find((e) => e.id === EMP)?.kpis;
  ok(r.s === 200 && k && k.calls === 3 && k.connected === 2 && k.connectionRate === 66.7 && k.avgDurationSec === 90,
    "performance: 3 calls, 2 answered (66.7%), 90 s on average", k);
  ok(k && k.appointments === 1 && k.conversion === 50 && k.sentimentScore === 50, "1 appointment (50% of answered calls), half the calls positive", k);
  r = await call("GET", `/api/agent-performance/${EMP}/items?kpi=connected`, TA);
  ok(r.s === 200 && r.d.data.total === 2, "a figure opens to the calls behind it", r.d.data);
  r = await call("GET", "/api/agent-performance?from=2026-02-01&to=2026-01-01", TA);
  ok(r.s === 400, "a period ending before it starts is refused", r.d);

  // ══ Another account ══
  r = await call("GET", `/api/agents/${AGENT}/versions`, TB);
  ok(refusedStatus(r.s), "another account can't read the versions", r.s);
  r = await call("POST", `/api/agents/${AGENT}/versions/1/rollback`, TB);
  ok(refusedStatus(r.s) && one(`SELECT system_prompt FROM agents WHERE id = '${AGENT}'`) === PROMPT_1, "or roll the agent back", r.s);
  r = await call("PUT", `/api/approvals/agents/${AGENT}/matrix`, TB, { rows: [{ actionKey: "agent.book_appointment", mode: "autonomous" }] });
  ok(refusedStatus(r.s) && one(`SELECT count(*) FROM approval_policies WHERE agent_id = '${AGENT}'`) === "0", "or change its permissions", r.s);
  r = await call("POST", `/api/agent-sandbox/${AGENT}/chat`, TB, { history: [{ role: "user", text: "hi" }] });
  ok(refusedStatus(r.s), "or test it in the sandbox", r.s);
  r = await call("GET", `/api/agent-performance/${EMP}/items?kpi=connected`, TB);
  ok(refusedStatus(r.s), "or see its calls", r.s);
  r = await call("GET", "/api/agent-performance", TB);
  ok(r.s === 200 && r.d.data.totals.calls === 0, "and its own figures count none of them", r.d.data?.totals);

  // ══ Deleting ══
  r = await call("DELETE", `/api/agents/${AGENT}`, TA);
  ok(r.s === 200 && (await call("GET", `/api/agents/${AGENT}`, TA)).s === 404, "the agent is deleted", r.d);
  ok(one(`SELECT count(*) FROM agent_versions WHERE agent_id = '${AGENT}'`) === "0" && one(`SELECT coalesce(agent_id, 'none') FROM ai_employees WHERE id = '${EMP}'`) === "none",
    "its versions go with it, and the AI employee keeps working without the phone link");
} catch (e) {
  crashed(e);
} finally {
  dropUsers(A_EMAIL, B_EMAIL);
  ai.close();
  finish();
}

function refusedStatus(s) { return s === 401 || s === 403 || s === 404; }
