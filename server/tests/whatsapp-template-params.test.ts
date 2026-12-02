import { describe, it, expect } from "vitest";
import { fitTemplateParams, templateVariableCount } from "@shared/whatsapp-template";

const helloWorld = { components: [{ type: "HEADER", text: "Hello World" }, { type: "BODY", text: "Welcome and congratulations!! This message demonstrates your ability to send a WhatsApp message." }] };
const greeting = { components: [{ type: "BODY", text: "Hi {{1}}, your visit is on {{2}}. Reply {{1}} to confirm." }] };

describe("WhatsApp template values", () => {
  it("counts distinct body placeholders", () => {
    expect(templateVariableCount(helloWorld)).toBe(0);
    expect(templateVariableCount(greeting)).toBe(2);
  });

  it("a template without placeholders gets no values (Meta refused 1 for hello_world: #132000)", () => {
    expect(fitTemplateParams(helloWorld, ["Abaid"])).toEqual({ params: [], needed: 0, missing: 0 });
  });

  it("extra values are dropped, missing ones are reported", () => {
    expect(fitTemplateParams(greeting, ["Abaid", "Monday", "extra"])).toEqual({ params: ["Abaid", "Monday"], needed: 2, missing: 0 });
    expect(fitTemplateParams(greeting, ["Abaid"]).missing).toBe(1);
    expect(fitTemplateParams(greeting, ["Abaid", "  "]).missing).toBe(1);
  });

  it("with the template unknown, the values go as given", () => {
    expect(fitTemplateParams(null, ["Abaid"])).toEqual({ params: ["Abaid"], needed: null, missing: 0 });
  });
});
