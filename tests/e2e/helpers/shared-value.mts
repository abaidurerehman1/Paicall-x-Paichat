// A constant from shared/ (wording the server and the app both use), so a suite checks the exact text.
// Args: module exportName     Prints: RESULT {"value"}     e.g. instagram-messaging INSTAGRAM_MESSAGES_OFF
const [mod, name] = process.argv.slice(2);
if (!/^[\w-]+$/.test(mod) || !/^\w+$/.test(name)) throw new Error("module and export names only");
const m = await import(new URL(`../../../shared/${mod}.ts`, import.meta.url).href);
console.log(`RESULT ${JSON.stringify({ value: m[name] })}`);
process.exit(0);
