/**
 * Renders a user-supplied JSON template against a webhook payload.
 *
 * Destinations rarely accept our envelope verbatim. A CRM endpoint typically wants flat,
 * snake_cased fields of its own choosing, and asking every integrator to rewrite their
 * receiver is the wrong way round. A template lets the webhook emit the shape the
 * destination already speaks.
 *
 * Placeholders are `{{dot.path}}` into the payload. Two substitution modes, chosen by
 * context, because JSON cares about quoting:
 *
 *   "{{data.call.duration}}"  -> 137          whole-slot: emits the real JSON type
 *   "call {{data.call.id}}"   -> "call c_12"  embedded: escaped and inlined as text
 *
 * The whole-slot form is what makes numbers, booleans and null survive as themselves
 * instead of becoming strings. The embedded form is what stops a transcript containing a
 * quote or newline from producing invalid JSON.
 */

/** Walks a dot path. Returns undefined for any missing link rather than throwing. */
function resolvePath(source: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, key) => {
    if (acc === null || acc === undefined) return undefined;
    if (typeof acc !== "object") return undefined;
    return (acc as Record<string, unknown>)[key];
  }, source);
}

/**
 * `{{ a.b }}` and `{{a.b}}` are the same placeholder. `{{a.b || c.d}}` walks the chain and
 * takes the first path that resolves to something other than null/undefined.
 *
 * Fallbacks are not a nicety here. The same template has to serve payloads whose field names
 * genuinely differ: an inbound call from an unknown number has no `data.contact.phone`, only
 * `data.call.phoneNumber`; the test ping carries `call.summary` where a real `call.completed`
 * carries `call.aiSummary`. Without a fallback a template works on the Test button and then
 * silently sends nulls in production, which is the worst possible split.
 */
const PATH_CHAR = "[A-Za-z0-9_.]";
const WHOLE_SLOT = new RegExp('"\\{\\{\\s*(' + PATH_CHAR + '+(?:\\s*\\|\\|\\s*' + PATH_CHAR + '+)*)\\s*\\}\\}"', "g");
const EMBEDDED = new RegExp('\\{\\{\\s*(' + PATH_CHAR + '+(?:\\s*\\|\\|\\s*' + PATH_CHAR + '+)*)\\s*\\}\\}', "g");

/** First path in the chain that yields a usable value; undefined if none do. */
function resolveChain(source: unknown, expr: string): unknown {
  for (const path of expr.split("||").map(p => p.trim()).filter(Boolean)) {
    const value = resolvePath(source, path);
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}

export interface RenderResult {
  ok: boolean;
  body?: string;
  error?: string;
}

export function renderPayloadTemplate(template: string, payload: unknown): RenderResult {
  if (typeof template !== "string" || !template.trim()) {
    return { ok: false, error: "Template is empty" };
  }

  // Whole-slot first: it consumes the surrounding quotes, so a later embedded pass cannot
  // re-process the value it produced.
  let out = template.replace(WHOLE_SLOT, (_m, path: string) => {
    const value = resolveChain(payload, path);
    // undefined is not valid JSON; a missing field becomes null so the destination sees an
    // explicit absence instead of a malformed body.
    return JSON.stringify(value === undefined ? null : value);
  });

  out = out.replace(EMBEDDED, (_m, path: string) => {
    const value = resolveChain(payload, path);
    if (value === undefined || value === null) return "";
    const asText = typeof value === "object" ? JSON.stringify(value) : String(value);
    // Strip the quotes JSON.stringify adds — we are inside an existing string literal.
    return JSON.stringify(asText).slice(1, -1);
  });

  // Validate before it leaves the building. A template typo should surface in the delivery
  // log as a clear error, not as a 400 from someone else's server.
  try {
    JSON.parse(out);
  } catch (err: any) {
    return { ok: false, error: `Template produced invalid JSON: ${err?.message || "parse error"}` };
  }

  return { ok: true, body: out };
}
