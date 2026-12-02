/**
 * WhatsApp template placeholders ({{1}}, {{2}} … in the template's body) and the values sent for them.
 *
 * Meta refuses a template message whose number of body values differs from the template's placeholders
 * ("#132000 Number of parameters does not match"): a campaign sending one value with hello_world (no placeholders)
 * reached nobody. Values are fitted to the template before sending.
 */
type TemplateLike = { components?: Array<{ type?: string; text?: string }> } | null | undefined;

/** The template's body text. */
export function templateBodyText(t: TemplateLike): string {
  return String((t?.components ?? []).find((c) => String(c.type).toUpperCase() === "BODY")?.text ?? "");
}

/** How many distinct placeholders ({{1}}, {{2}} …) the body has. */
export function templateVariableCount(t: TemplateLike): number {
  return new Set(templateBodyText(t).match(/\{\{\d+\}\}/g) ?? []).size;
}

/**
 * The values to send: exactly as many as the template has placeholders (extras dropped). `missing` counts the
 * placeholders left without a value (the send must not go). With the template unknown, the values go as given.
 */
export function fitTemplateParams(t: TemplateLike, values: string[]): { params: string[]; needed: number | null; missing: number } {
  if (!t) return { params: values, needed: null, missing: 0 };
  const needed = templateVariableCount(t);
  const params = values.slice(0, needed);
  return { params, needed, missing: Math.max(needed - params.filter((v) => v.trim()).length, 0) };
}
