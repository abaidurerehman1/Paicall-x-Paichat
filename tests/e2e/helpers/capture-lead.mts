// The AI's "Capture leads" tool in a conversation on a channel — what a chatbot / AI employee does.
// Args: userId chatbotId channel phone name     Prints: RESULT {tool result}
await import(new URL("../../../server/load-env.ts", import.meta.url).href);
const { runTool } = await import(new URL("../../../server/chat-tools/registry.ts", import.meta.url).href);

const [userId, agentId, channel, phone, name] = process.argv.slice(2);
const out = await runTool({ userId, agentId, channel: channel as any, conversationId: null, contactPhone: phone },
  "create_or_update_lead", JSON.stringify({ name, interest: "Teeth whitening" }));
console.log(`RESULT ${out}`);
process.exit(0);
