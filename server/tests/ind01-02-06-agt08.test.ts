/**
 * IND-02 custom fields (definitions, values, filters SQL); IND-06 usage decisions; AGT-08 / IND-01 packs (both
 * languages complete, employees valid for the real validators, scenarios valid) and module choice. Pure.
 */
import { describe, expect, it } from "vitest";
import { aiContextLines, coerceValues, displayValue, fieldKey, filterSql, normalizeFieldDef, parseFieldFilters, FieldInputError } from "@shared/custom-fields";
import { decide, normalizeUsageLimits, UsageInputError } from "@shared/usage";
import { employeeInput, INDUSTRY_MODULES, modulesFor, PACK_FOR_INDUSTRY, PACK_KEYS, PACKS, packTexts, WIZARD_INDUSTRIES } from "@shared/industry-packs";
import { normalizeEmployee } from "@shared/ai-employees";
import { normalizePlaybook } from "@shared/playbook";
import { normalizeScenario } from "@shared/agent-scenarios";
import { MODULE_IDS } from "@shared/modules";

describe("IND-02 custom fields", () => {
  const budget = normalizeFieldDef({ entity: "lead", label: "Budget (AED)", type: "money", currency: "aed" });
  const type = normalizeFieldDef({ entity: "lead", label: "Property type", type: "select", options: "Apartment\nVilla" });
  const tags = normalizeFieldDef({ entity: "lead", label: "Amenities", type: "multi_select", options: ["Pool", "Gym", "Parking"], aiVisible: false });
  const defs = [budget, type, tags, normalizeFieldDef({ entity: "lead", label: "Move-in", type: "date", required: true })];

  it("makes keys from labels and validates definitions", () => {
    expect(fieldKey("Budget (AED)")).toBe("budget_aed");
    expect(budget).toMatchObject({ key: "budget_aed", type: "money", currency: "AED" });
    expect(() => normalizeFieldDef({ entity: "lead", label: "Size", type: "select", options: ["Only one"] })).toThrow(FieldInputError);
    expect(() => normalizeFieldDef({ entity: "deal", label: "X", type: "text" })).toThrow(/Choose what the field is for/);
    expect(() => normalizeFieldDef({ entity: "lead", label: "Email", type: "email" })).toThrow(/built-in/);
  });
  it("checks and converts values by type, and enforces required fields", () => {
    const r = coerceValues(defs, { budget_aed: "1.5M", property_type: "villa", amenities: "pool, gym", move_in: "2026-12-01", other_key: "kept" }, { checkRequired: true });
    expect(r.errors).toEqual({});
    expect(r.values).toEqual({ budget_aed: 1_500_000, property_type: "Villa", amenities: ["Pool", "Gym"], move_in: "2026-12-01", other_key: "kept" });
    const bad = coerceValues(defs, { budget_aed: "a lot", property_type: "Castle" }, { checkRequired: true });
    expect(Object.keys(bad.errors).sort()).toEqual(["budget_aed", "move_in", "property_type"]);
    expect(displayValue(budget, 1500000)).toBe("AED 1,500,000");
  });
  it("gives the AI only the fields it may see", () => {
    expect(aiContextLines(defs, { budget_aed: 2000000, amenities: ["Pool"] })).toEqual(["Budget (AED): AED 2,000,000"]);
  });
  it("builds safe filters (numbers compare as numbers)", () => {
    const f = parseFieldFilters("budget_aed:gte:1M,property_type:eq:Villa,unknown:eq:x,budget_aed:contains:1,amenities:eq:Pool", defs);
    expect(f).toEqual([{ key: "budget_aed", op: "gte", value: 1_000_000 }, { key: "property_type", op: "eq", value: "Villa" }, { key: "budget_aed", op: "contains", value: "1" }, { key: "amenities", op: "eq", value: "Pool" }]);
    const sql = filterSql(f.slice(0, 2), defs, "r.custom_fields", 2);
    expect(sql.sql[0]).toMatch(/::numeric END\) >= \$3$/);
    expect(sql.params).toEqual(["budget_aed", 1_000_000, "property_type", "Villa"]);
    expect(sql.sql.join(" ")).not.toMatch(/Villa|budget_aed/); // values and keys are parameters
  });
  it("keeps the key on rename, checks currencies, and matches one option of a several-choice field", () => {
    expect(normalizeFieldDef({ label: "Budget" }, budget)).toMatchObject({ key: "budget_aed", label: "Budget" });
    expect(() => normalizeFieldDef({ entity: "lead", label: "Cost", type: "money", currency: "A1" })).toThrow(/3-letter/);
    const sql = filterSql(parseFieldFilters("amenities:eq:Pool", defs), defs, "r.custom_fields", 1);
    expect(sql).toEqual({ sql: ["(r.custom_fields -> $1) ? $2"], params: ["amenities", "Pool"] });
  });
});

describe("IND-06 usage rules", () => {
  const limits = normalizeUsageLimits({
    sms_segment: { included: 100, rule: "block" }, email: { included: 1000, rule: "overage", overageCredits: 1 },
    ai_tokens: { included: 50000, rule: "overage", overageCredits: 2 }, whatsapp_message: { included: 10, rule: "prompt" },
    property_managed: { included: 5, rule: "overage", overageCredits: 30 },
  });
  it("block stops at the allowance", () => {
    expect(decide("sms_segment", limits.sms_segment!, 99, 1, 0)).toMatchObject({ allowed: true, credits: 0 });
    expect(decide("sms_segment", limits.sms_segment!, 99, 2, 0)).toMatchObject({ allowed: false, reason: "limit" });
  });
  it("overage charges only the units past the allowance, priced per unit (AI per 1,000 tokens)", () => {
    expect(decide("email", limits.email!, 999, 3, 10)).toEqual({ allowed: true, overageUnits: 2, credits: 2, prompt: false });
    expect(decide("ai_tokens", limits.ai_tokens!, 49_000, 2_500, 100)).toEqual({ allowed: true, overageUnits: 1_500, credits: 3, prompt: false });
    expect(decide("email", limits.email!, 1000, 5, 2)).toMatchObject({ allowed: false, reason: "credits" });
  });
  it("prompt allows and asks to upgrade", () => {
    expect(decide("whatsapp_message", limits.whatsapp_message!, 10, 1, 0)).toEqual({ allowed: true, overageUnits: 1, credits: 0, prompt: true });
  });
  it("properties count the month's peak: only an increase over it is charged", () => {
    expect(decide("property_managed", limits.property_managed!, 0, 7, 100)).toEqual({ allowed: true, overageUnits: 2, credits: 60, prompt: false });
    expect(decide("property_managed", limits.property_managed!, 7, 7, 100)).toMatchObject({ allowed: true, credits: 0 });
    expect(decide("property_managed", limits.property_managed!, 7, 8, 100)).toMatchObject({ overageUnits: 1, credits: 30 });
  });
  it("unconfigured kinds are unlimited; settings are validated", () => {
    expect(decide("call_minutes", { included: null, rule: "prompt", overageCredits: 0 }, 1e9, 1, 0)).toMatchObject({ allowed: true, credits: 0 });
    expect(() => normalizeUsageLimits({ email: { included: 10, rule: "overage", overageCredits: 0 } })).toThrow(UsageInputError);
  });
});

describe("AGT-08 / IND-01 industry packs", () => {
  it("has a pack for every wizard industry, with modules that exist", () => {
    for (const i of WIZARD_INDUSTRIES) {
      expect(PACKS[PACK_FOR_INDUSTRY[i]]).toBeTruthy();
      expect(INDUSTRY_MODULES[i].every((m) => (MODULE_IDS as readonly string[]).includes(m))).toBe(true);
    }
    expect(modulesFor("healthcare", ["more_leads"])).toEqual(expect.arrayContaining(["calling", "chat", "prospecting", "email_campaigns"]));
    expect(modulesFor("healthcare", [])).not.toContain("holiday_homes");
  });
  it("every text is in English and Arabic", () => {
    for (const k of PACK_KEYS) {
      for (const t of packTexts(PACKS[k])) {
        expect(t.en.trim().length, `${k}: ${JSON.stringify(t)}`).toBeGreaterThan(0);
        expect(/[؀-ۿ]/.test(t.ar) || /^\[|\{\{/.test(t.ar), `${k} Arabic: ${t.ar}`).toBe(true);
      }
    }
  });
  it("employees pass the real employee and playbook validators in both languages; 3 valid scenarios each", () => {
    for (const k of PACK_KEYS) {
      expect(PACKS[k].pipeline.stages.length).toBeGreaterThanOrEqual(4);
      for (const e of PACKS[k].employees) {
        for (const lang of ["en", "ar"] as const) {
          const input = employeeInput(e, lang, []);
          const n = normalizeEmployee(input);
          expect(n.channels.web_chat.enabled).toBe(true);
          expect(normalizePlaybook(input.playbook).questions.length).toBe(e.playbook.questions.length);
        }
        expect(e.scenarios).toHaveLength(3);
        for (const s of e.scenarios) expect(() => normalizeScenario({ name: s.name, persona: s.persona, opening: s.opening, expectations: s.expectations })).not.toThrow();
      }
    }
  });
});
