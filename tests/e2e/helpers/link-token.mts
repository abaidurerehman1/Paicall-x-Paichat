// A signed unsubscribe / confirmation link token, as the server puts in emails and texts.
// Args: kind(unsub|confirm) userId channel address     Prints: RESULT {"token"}
await import(new URL("../../../server/load-env.ts", import.meta.url).href);
const { signLinkToken } = await import(new URL("../../../server/messaging-compliance/addresses.ts", import.meta.url).href);

const [k, u, c, a] = process.argv.slice(2);
console.log(`RESULT ${JSON.stringify({ token: signLinkToken({ k: k as any, u, c: c as any, a }) })}`);
process.exit(0);
