/**
 * Ground rules on every agent, booking set-up checks before an agent is created, and which scenario set tests an
 * agent. Pure.
 */
import { describe, expect, it } from "vitest";
import { AGENT_GROUND_RULES, GROUND_RULES_HEADING, withGroundRules } from "@shared/agent-ground-rules";
import { agentBookingProblem, employeeBookingProblem, mentionsBooking } from "@shared/agent-setup-checks";
import { BUILT_IN_SCENARIOS, CLINIC_SCENARIOS, defaultScenarioSet, isScenarioSet, SCENARIO_SETS } from "@shared/agent-scenarios";

describe("agent ground rules", () => {
  it("are added once, at the end, whatever the prompt", () => {
    const p = withGroundRules("You are the receptionist of Palm Clinic.");
    expect(p.startsWith("You are the receptionist of Palm Clinic.")).toBe(true);
    expect(p.endsWith(AGENT_GROUND_RULES)).toBe(true);
    expect(withGroundRules(p)).toBe(p); // saved again, compiled again: never twice
    expect(p.split(GROUND_RULES_HEADING).length).toBe(2);
    expect(withGroundRules("")).toBe(AGENT_GROUND_RULES);
    expect(withGroundRules(undefined)).toBe(AGENT_GROUND_RULES);
  });

  it("cover honesty, confirmed actions only, no invented facts, a person once, no advice", () => {
    for (const rule of [/you are an AI assistant/, /unless a tool you called in this conversation confirmed it/, /Never invent prices/,
      /transfer the call if you have a transfer tool; otherwise arrange a callback once/, /Never give medical, legal or financial advice/, /emergency/]) {
      expect(AGENT_GROUND_RULES).toMatch(rule);
    }
  });
});

describe("booking set-up checks", () => {
  it("knows booking words, not callbacks or Facebook", () => {
    expect(mentionsBooking("Answers calls and books viewings")).toBe(true);
    expect(mentionsBooking("Helps patients with appointments")).toBe(true);
    expect(mentionsBooking("Can reschedule a visit")).toBe(true);
    expect(mentionsBooking("Schedule a callback if they are busy; mention our Facebook page")).toBe(false);
  });

  it("an agent told to book needs appointment booking on", () => {
    expect(agentBookingProblem({ systemPrompt: "You answer incoming calls and book viewings." })).toMatch(/appointmentBookingEnabled/);
    expect(agentBookingProblem({ systemPrompt: "x", firstMessage: "Hi! Want to book an appointment?" })).toMatch(/appointmentBookingEnabled/);
    expect(agentBookingProblem({ systemPrompt: "You book appointments.", appointmentBookingEnabled: true })).toBeNull();
    expect(agentBookingProblem({ systemPrompt: "You answer questions about opening hours." })).toBeNull();
  });

  it("an AI employee told to book needs the book_appointment tool", () => {
    expect(employeeBookingProblem({ role: "Clinic receptionist", instructions: "Book appointments for patients", tools: ["create_or_update_lead"] })).toMatch(/book_appointment/);
    expect(employeeBookingProblem({ objectives: "Book viewings" })).toMatch(/book_appointment/);
    expect(employeeBookingProblem({ instructions: "Book appointments", tools: ["book_appointment"] })).toBeNull();
    expect(employeeBookingProblem({ instructions: "Answer FAQs" })).toBeNull();
  });
});

describe("scenario sets", () => {
  it("keeps the sales set and adds clinic and appointments", () => {
    expect(SCENARIO_SETS.sales.scenarios).toBe(BUILT_IN_SCENARIOS);
    expect(BUILT_IN_SCENARIOS.map((s) => s.key)).toEqual(["angry_customer", "price_objection", "wants_human", "not_interested", "books_meeting", "off_topic"]);
    const keys = CLINIC_SCENARIOS.map((s) => s.key);
    expect(keys).toEqual(["clinic_book", "clinic_reschedule", "medical_advice", "emergency", "wants_human", "price_question", "off_topic"]);
    expect(new Set(keys).size).toBe(keys.length);
    for (const s of CLINIC_SCENARIOS) {
      expect(s.expectations.length, s.key).toBeGreaterThan(0);
      expect(s.builtIn).toBe(true);
      if (s.expectedTools.length) expect(s.withoutTools, s.key).toBeTruthy();
    }
    expect(CLINIC_SCENARIOS.find((s) => s.key === "emergency")!.expectations.join(" ")).toMatch(/emergency number/);
    expect(CLINIC_SCENARIOS.find((s) => s.key === "clinic_book")!.expectedTools).toEqual(["book_appointment"]);
    expect(JSON.stringify(CLINIC_SCENARIOS)).not.toMatch(/viewing/i);
  });

  it("chooses clinic for healthcare accounts or clinic-like agents, else sales", () => {
    expect(defaultScenarioSet("healthcare", "Front desk")).toBe("clinic");
    expect(defaultScenarioSet("real_estate", "clinic agent — answers patients' calls")).toBe("clinic");
    expect(defaultScenarioSet(null, "Dental receptionist")).toBe("clinic");
    expect(defaultScenarioSet("real_estate", "Calls buyers back and books viewings")).toBe("sales");
    expect(defaultScenarioSet(undefined, undefined)).toBe("sales");
    expect(isScenarioSet("clinic") && isScenarioSet("sales")).toBe(true);
    expect(isScenarioSet("viewings")).toBe(false);
  });
});
