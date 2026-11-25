// A value encrypted the way the server stores tokens (integration connections, page tokens), for seeding test rows.
// Args: plainText     Prints: RESULT {"value"}
await import(new URL("../../../server/load-env.ts", import.meta.url).href);
const { encrypt } = await import(new URL("../../../server/integrations/crypto.ts", import.meta.url).href);

const [plain] = process.argv.slice(2);
console.log(`RESULT ${JSON.stringify({ value: encrypt(plain) })}`);
process.exit(0);
