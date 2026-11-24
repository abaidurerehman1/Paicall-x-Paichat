// The AI answering a customer conversation the way WhatsApp, SMS, email and Messenger do — nothing is sent.
// Args: answer  userId conversationId chatbotId   Prints: RESULT {"sent":[{text,kind,meta}],"request":{…},"routed":n}
//         Messenger's flow (chatbotId = the channel's main employee); the reply is recorded instead of sent. The AI is a
//         fake on 7899 (runHelper's address): it answers "no answer" when told there are no documents, else "Hello!";
//         routing sends a price question to the employee named Sales. "request" is what the answering AI was sent,
//         "routed" how many routing calls were made.
//       history conversationId chatbotId          Prints: RESULT {"rows":[…]}   (what WhatsApp's AI reads, by occurred_at)
import http from "http";

await import(new URL("../../../server/load-env.ts", import.meta.url).href);

const [mode, ...args] = process.argv.slice(2);
if (mode === "answer") {
  const { answerNow } = await import(new URL("../../../server/conversations-ai/answer.ts", import.meta.url).href);
  const { NO_CONTEXT_REPLY } = await import(new URL("../../../server/modules/chat/chat-text.ts", import.meta.url).href);
  let request: any = null;
  let routed = 0;
  const fakeAI = http.createServer(async (rq, rs) => {
    let body = "";
    for await (const c of rq) body += c;
    const b = JSON.parse(body || "{}");
    const system = String(b.messages?.[0]?.content ?? "");
    const said = String(b.messages?.[1]?.content ?? "");
    const reply = (content: string) => {
      rs.writeHead(200, { "Content-Type": "application/json" });
      rs.end(JSON.stringify({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }] }));
    };
    if (system.startsWith("You route")) {
      // Routing: a price question goes to the employee listed as Sales; "FAIL" is an outage; anything else is unclear.
      routed++;
      if (/FAIL/.test(said)) { rs.writeHead(500); return rs.end("down"); }
      const sales = /(\d+)\. Sales/.exec(system)?.[1];
      return reply(JSON.stringify({ employee: /price|cost|how much/i.test(said) && sales ? Number(sales) : 0 }));
    }
    request = b;
    reply(system.includes("NO DOCUMENTS:") ? NO_CONTEXT_REPLY : "Hello!");
  });
  await new Promise<void>((r) => fakeAI.listen(7899, r));
  const [userId, conversationId, chatbotId] = args;
  const sent: unknown[] = [];
  await answerNow({
    userId, conversationId, chatbotId, channel: "messenger", style: "",
    send: async (text: string, kind: string, meta: unknown) => { sent.push({ text, kind, meta }); },
  });
  console.log(`RESULT ${JSON.stringify({ sent, request, routed })}`);
} else {
  const { aiHistory } = await import(new URL("../../../server/conversations-ai/history.ts", import.meta.url).href);
  const [conversationId, chatbotId] = args;
  console.log(`RESULT ${JSON.stringify({ rows: await aiHistory(conversationId, chatbotId, "occurred_at") })}`);
}
process.exit(0);
