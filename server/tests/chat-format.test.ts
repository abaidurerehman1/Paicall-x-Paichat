import { describe, expect, it } from "vitest";
import { formatReply } from "@shared/chat-format";

// AI replies arrive as Markdown; chat apps showed the raw "**" (seen on WhatsApp: "1. **Short Stays**: …").
const AI_REPLY = [
  "### Our services",
  "We offer two main services:",
  "1. **Short Stays**: guests book fully furnished homes in *Dubai*.",
  "2. __Property Management__: we manage your home ~~for free~~ for 15%.",
  "* Free consultation",
  "- Book at [our website](https://atlasaipro.cloud/book) or https://atlasaipro.cloud",
  "---",
  "Use code `WELCOME` · email hello_team@atlas.ae · see snake_case_name.",
].join("\n");

describe("AI replies formatted for the channel", () => {
  it("WhatsApp: its own bold / italic / strike; headings bold; links as text and URL", () => {
    expect(formatReply(AI_REPLY, "whatsapp")).toBe([
      "*Our services*",
      "We offer two main services:",
      "1. *Short Stays*: guests book fully furnished homes in _Dubai_.",
      "2. *Property Management*: we manage your home ~for free~ for 15%.",
      "- Free consultation",
      "- Book at our website: https://atlasaipro.cloud/book or https://atlasaipro.cloud",
      "Use code WELCOME · email hello_team@atlas.ae · see snake_case_name.",
    ].join("\n"));
  });

  it("plain channels (SMS, Messenger, Instagram, email, guests): no markers at all", () => {
    expect(formatReply(AI_REPLY, "plain")).toBe([
      "Our services",
      "We offer two main services:",
      "1. Short Stays: guests book fully furnished homes in Dubai.",
      "2. Property Management: we manage your home for free for 15%.",
      "- Free consultation",
      "- Book at our website: https://atlasaipro.cloud/book or https://atlasaipro.cloud",
      "Use code WELCOME · email hello_team@atlas.ae · see snake_case_name.",
    ].join("\n"));
  });

  it("leaves ordinary text alone", () => {
    const text = "Hi Sara! Check-in is 3pm, check-out 11am. Price: 2*3 = 6 nights at AED 500. Call +971 50 123 4567.";
    expect(formatReply(text, "whatsapp")).toBe(text);
    expect(formatReply(text, "plain")).toBe(text);
    expect(formatReply("Hello!\n\n\n\nBye", "plain")).toBe("Hello!\n\nBye");
  });
});
