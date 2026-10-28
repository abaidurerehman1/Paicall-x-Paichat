/**
 * Chat platform (merged from PaiChat): OCR for scanned PDFs and images via OpenAI vision.
 */
import { getOpenAIBaseUrl, getOpenAIKey } from "./chat-text";

const OCR_MODEL = process.env.OPENAI_OCR_MODEL || "gpt-4o-mini";
const MAX_PAGES = 12;
const MIN_NATIVE_TEXT = 80;

type EmbeddedImage = { mime: string; bytes: Uint8Array };

export function needsOcr(text: string | null | undefined): boolean {
  return !text || text.trim().length < MIN_NATIVE_TEXT;
}

export function extractEmbeddedImagesFromPdf(data: Uint8Array | Buffer): EmbeddedImage[] {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const images: EmbeddedImage[] = [];

  for (let i = 0; i < bytes.length - 1; i++) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd8) {
      for (let j = i + 2; j < bytes.length - 1; j++) {
        if (bytes[j] === 0xff && bytes[j + 1] === 0xd9) {
          const slice = bytes.slice(i, j + 2);
          if (slice.length > 25000) images.push({ mime: "image/jpeg", bytes: slice });
          i = j + 1;
          break;
        }
      }
    }
  }

  const pngSig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < bytes.length - 8; i++) {
    let match = true;
    for (let k = 0; k < 8; k++) {
      if (bytes[i + k] !== pngSig[k]) {
        match = false;
        break;
      }
    }
    if (!match) continue;
    let pos = i + 8;
    while (pos + 8 < bytes.length) {
      const len =
        (bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3];
      const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
      pos += 12 + len;
      if (type === "IEND") {
        const slice = bytes.slice(i, pos);
        if (slice.length > 25000) images.push({ mime: "image/png", bytes: slice });
        i = pos;
        break;
      }
      if (len < 0 || pos > bytes.length) break;
    }
  }

  const seen = new Set<string>();
  return images
    .sort((a, b) => b.bytes.length - a.bytes.length)
    .filter((img) => {
      const key = `${img.mime}:${img.bytes.length}:${img.bytes[10]}:${img.bytes[20]}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_PAGES);
}

export async function ocrImageBytes(bytes: Uint8Array, mime: string, pageHint?: number): Promise<string> {
  const apiKey = getOpenAIKey();
  const baseUrl = getOpenAIBaseUrl();
  const dataUrl = `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
  const prompt = pageHint
    ? `Extract ALL readable text from this scanned document page ${pageHint}. Preserve structure. Output only the extracted text.`
    : `Extract ALL readable text from this scanned document image. Preserve structure. Output only the extracted text.`;

  const response = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: OCR_MODEL,
      temperature: 0,
      max_tokens: 4000,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            { type: "image_url", image_url: { url: dataUrl, detail: "high" } },
          ],
        },
      ],
    }),
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`OCR failed (${response.status}): ${err.slice(0, 300)}`);
  }
  const json: any = await response.json();
  return (json.choices?.[0]?.message?.content || "").trim();
}

export async function ocrPdfViaEmbeddedImages(data: Uint8Array | Buffer): Promise<string> {
  const images = extractEmbeddedImagesFromPdf(data);
  if (!images.length) {
    throw new Error(
      "This PDF looks scanned but no page images were found. Upload PNG/JPG page photos or paste text.",
    );
  }
  const parts: string[] = [];
  for (let i = 0; i < images.length; i++) {
    try {
      const text = await ocrImageBytes(images[i].bytes, images[i].mime, i + 1);
      if (text && text.length > 10) parts.push(`--- Page ${i + 1} ---\n${text}`);
    } catch (e: any) {
      console.error(`[Chat] OCR page ${i + 1} failed:`, e.message);
    }
  }
  const joined = parts.join("\n\n").trim();
  if (joined.length < MIN_NATIVE_TEXT) {
    throw new Error("OCR could not read enough text. Try clearer page photos.");
  }
  return joined;
}

export async function ocrPdfOrImage(data: Uint8Array | Buffer, fileType: string): Promise<string> {
  const t = String(fileType || "").toUpperCase();
  if (["PNG", "JPG", "JPEG", "WEBP", "GIF", "IMAGE"].includes(t)) {
    const mime =
      t === "PNG" ? "image/png" : t === "WEBP" ? "image/webp" : t === "GIF" ? "image/gif" : "image/jpeg";
    const text = await ocrImageBytes(new Uint8Array(data), mime);
    if (needsOcr(text)) throw new Error("Could not read text from this image.");
    return text;
  }
  if (t === "PDF") return ocrPdfViaEmbeddedImages(data);
  throw new Error(`OCR not supported for type: ${fileType}`);
}
