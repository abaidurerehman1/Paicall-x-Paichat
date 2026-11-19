/**
 * Mercado Pago webhook signatures (x-signature header), as documented by Mercado Pago:
 *
 *   x-signature: ts=<timestamp>,v1=<hex HMAC-SHA256>
 *   signed text: id:<data.id>;request-id:<x-request-id>;ts:<ts>;
 *
 * `data.id` comes from the notification (query string `data.id`, else the body's data.id) and is
 * lowercased when alphanumeric. A part whose value is missing is left out of the signed text.
 */
import crypto from "crypto";

export function parseMercadoPagoSignatureHeader(header: string | undefined): { ts: string; v1: string } | null {
  if (!header) return null;
  let ts = "";
  let v1 = "";
  for (const part of header.split(",")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key === "ts") ts = value;
    if (key === "v1") v1 = value;
  }
  return ts && v1 ? { ts, v1 } : null;
}

export function buildMercadoPagoManifest(dataId: string | undefined, requestId: string | undefined, ts: string): string {
  const id = dataId?.trim();
  const normalizedId = id && /^[a-z0-9]+$/i.test(id) ? id.toLowerCase() : id;
  return (
    (normalizedId ? `id:${normalizedId};` : "") +
    (requestId?.trim() ? `request-id:${requestId.trim()};` : "") +
    `ts:${ts};`
  );
}

export function isValidMercadoPagoSignature(input: {
  secret: string;
  signatureHeader: string | undefined;
  requestId: string | undefined;
  dataId: string | undefined;
}): boolean {
  const parsed = parseMercadoPagoSignatureHeader(input.signatureHeader);
  if (!input.secret || !parsed) return false;
  const expected = crypto
    .createHmac("sha256", input.secret)
    .update(buildMercadoPagoManifest(input.dataId, input.requestId, parsed.ts))
    .digest();
  const received = /^[0-9a-f]+$/i.test(parsed.v1) ? Buffer.from(parsed.v1, "hex") : Buffer.alloc(0);
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}
