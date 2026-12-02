import { describe, it, expect } from "vitest";
import { languageName, languageRule } from "../calling/language-rule";

describe("the voice agent's language rule", () => {
  it("names the language from any code form", () => {
    expect(languageName("en")).toBe("English");
    expect(languageName("es-ES")).toBe("Spanish");
    expect(languageName("ur_PK")).toBe("Urdu");
    expect(languageName(null)).toBe("English");
  });

  it("detection off: stays in the agent's language even when the caller is unclear (English too)", () => {
    const rule = languageRule("en", false);
    expect(rule).toContain("Speak only English for the whole call");
    expect(rule).toContain("Never switch to another language");
  });

  it("detection on: starts in the agent's language and switches only on clear whole sentences", () => {
    const rule = languageRule("en", true);
    expect(rule).toContain("Start the call in English");
    expect(rule).toContain("only when the caller clearly speaks whole sentences");
    expect(rule).toContain("never a reason to switch");
  });
});
