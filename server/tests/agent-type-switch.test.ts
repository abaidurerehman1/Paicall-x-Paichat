import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../db", () => ({ db: {}, pool: { query: vi.fn(async () => ({ rows: [] })) } }));

import type { Agent } from "@shared/schema";
import { answersIncomingCalls, runsWorkflow } from "@shared/agent-types";
import { planTypeSwitch, providerReason, switchAgentType, AgentTypeSwitchError, type TypeSwitchDeps } from "../services/agent-type-switch";
import { ElevenLabsService, takesFirstMessageOverride } from "../services/elevenlabs";

const agentOf = (fields: Partial<Agent>): Agent => ({
  id: "agent_1",
  userId: "user_1",
  name: "Front desk",
  type: "incoming",
  systemPrompt: "You answer the phone for Acme.",
  firstMessage: "Hi, Acme here.",
  flowId: null,
  maxDurationSeconds: null,
  elevenLabsAgentId: "el_1",
  knowledgeBaseIds: ["kb_1"],
  ...fields,
} as Agent);

/** Records what the switch does; `fail` makes that step throw. */
function fakeDeps(fail: Partial<Record<keyof TypeSwitchDeps, boolean>> = {}, ownedFlows = ["flow_1", "flow_2"]) {
  const steps: string[] = [];
  const step = (name: keyof TypeSwitchDeps, label: string) => {
    steps.push(label);
    if (fail[name]) throw new Error(`${name} failed`);
  };
  const deps: TypeSwitchDeps = {
    flowBelongsTo: async (flowId) => ownedFlows.includes(flowId),
    attachFlow: async (_agent, flowId) => step("attachFlow", `attach ${flowId}`),
    detachFlow: async () => step("detachFlow", "detach"),
    save: async (_id, fields) => step("save", `save ${JSON.stringify(fields)}`),
    linkFlow: async (_agent, flowId) => step("linkFlow", `link ${flowId}`),
  };
  return { deps, steps };
}

describe("planTypeSwitch", () => {
  it("incoming -> flow takes the chosen flow and a max duration", () => {
    expect(planTypeSwitch(agentOf({}), "flow", { flowId: "flow_1" })).toEqual({
      to: "flow",
      flowId: "flow_1",
      fields: { type: "flow", flowId: "flow_1", maxDurationSeconds: 600 },
    });
  });

  it("flow -> incoming clears the flow", () => {
    const plan = planTypeSwitch(agentOf({ type: "flow", flowId: "flow_1" }), "incoming", {});
    expect(plan).toEqual({ to: "incoming", flowId: null, fields: { type: "incoming", flowId: null } });
  });

  it("refuses an unknown type, a flow agent without a flow and an incoming agent without a prompt", () => {
    expect(() => planTypeSwitch(agentOf({}), "natural", {})).toThrow(AgentTypeSwitchError);
    expect(() => planTypeSwitch(agentOf({}), "flow", {})).toThrow("Choose a conversation flow");
    expect(() => planTypeSwitch(agentOf({ type: "flow", flowId: "flow_1", systemPrompt: null }), "incoming", { systemPrompt: "  " }))
      .toThrow("System prompt is required");
  });
});

describe("switchAgentType", () => {
  it("incoming -> flow attaches the workflow to the same ElevenLabs agent, then saves and links the flow", async () => {
    const { deps, steps } = fakeDeps();
    await switchAgentType(agentOf({}), "flow", { type: "flow", flowId: "flow_1", name: "Front desk" }, deps);
    expect(steps).toEqual([
      "attach flow_1",
      `save ${JSON.stringify({ type: "flow", flowId: "flow_1", name: "Front desk", maxDurationSeconds: 600 })}`,
      "link flow_1",
    ]);
  });

  it("flow -> incoming removes the workflow, then saves and un-links the flow", async () => {
    const { deps, steps } = fakeDeps();
    await switchAgentType(agentOf({ type: "flow", flowId: "flow_1" }), "incoming", { type: "incoming" }, deps);
    expect(steps).toEqual(["detach", `save ${JSON.stringify({ type: "incoming", flowId: null })}`, "link null"]);
  });

  it("refuses a flow of another account before touching anything", async () => {
    const { deps, steps } = fakeDeps({}, []);
    await expect(switchAgentType(agentOf({}), "flow", { flowId: "flow_x" }, deps)).rejects.toMatchObject({ status: 404 });
    expect(steps).toEqual([]);
  });

  it("when ElevenLabs fails, puts the ElevenLabs agent back and saves nothing", async () => {
    const toFlow = fakeDeps({ attachFlow: true });
    await expect(switchAgentType(agentOf({}), "flow", { flowId: "flow_1" }, toFlow.deps)).rejects.toMatchObject({ status: 502 });
    expect(toFlow.steps).toEqual(["attach flow_1", "detach"]);

    const toIncoming = fakeDeps({ detachFlow: true });
    await expect(switchAgentType(agentOf({ type: "flow", flowId: "flow_1" }), "incoming", {}, toIncoming.deps)).rejects.toMatchObject({ status: 502 });
    expect(toIncoming.steps).toEqual(["detach", "attach flow_1"]);
  });

  it("when the database save fails, puts the ElevenLabs agent back", async () => {
    const { deps, steps } = fakeDeps({ save: true });
    await expect(switchAgentType(agentOf({}), "flow", { flowId: "flow_2" }, deps)).rejects.toThrow("save failed");
    expect(steps[0]).toBe("attach flow_2");
    expect(steps.at(-1)).toBe("detach");
  });

  it("an ElevenLabs agent switched while moving to an OpenAI engine only changes in the database", async () => {
    const { deps, steps } = fakeDeps();
    await switchAgentType(agentOf({ elevenLabsAgentId: "el_1", telephonyProvider: "twilio" }), "flow", { flowId: "flow_1", telephonyProvider: "twilio_openai" }, deps);
    expect(steps).toEqual([`save ${JSON.stringify({ flowId: "flow_1", telephonyProvider: "twilio_openai", type: "flow", maxDurationSeconds: 600 })}`, "link flow_1"]);
  });

  it("an agent without an ElevenLabs agent (OpenAI engines) only changes in the database", async () => {
    const { deps, steps } = fakeDeps();
    await switchAgentType(agentOf({ elevenLabsAgentId: null }), "flow", { flowId: "flow_1" }, deps);
    expect(steps).toEqual([`save ${JSON.stringify({ flowId: "flow_1", type: "flow", maxDurationSeconds: 600 })}`, "link flow_1"]);
  });
});

describe("an agent with a workflow takes no first-message override", () => {
  it("flow agents run their workflow and send no first message; incoming agents do", () => {
    expect(runsWorkflow({ type: "flow" })).toBe(true);
    expect(takesFirstMessageOverride({ type: "flow" })).toBe(false);
    expect(runsWorkflow({ type: "incoming" })).toBe(false);
    expect(takesFirstMessageOverride({ type: "incoming" })).toBe(true);
  });

  it("follows the agent across a switch", () => {
    const agent = agentOf({});
    const switched = { ...agent, ...planTypeSwitch(agent, "flow", { flowId: "flow_1" }).fields };
    expect(takesFirstMessageOverride(switched)).toBe(false);
    const back = { ...switched, ...planTypeSwitch(switched, "incoming", {}).fields };
    expect(takesFirstMessageOverride(back)).toBe(true);
  });

  it("both kinds answer incoming calls", () => {
    expect(answersIncomingCalls({ type: "incoming" })).toBe(true);
    expect(answersIncomingCalls({ type: "flow" })).toBe(true);
    expect(answersIncomingCalls({ type: "natural" })).toBe(false);
  });
});

describe("ElevenLabsService.updateAgent clearWorkflow", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("removes the workflow and scripted mode in the same update as the restored prompt", async () => {
    const sent: any[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit = {}) => {
      sent.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ agent_id: "el_1" }), { status: 200 });
    }));

    await new ElevenLabsService("key").updateAgent("el_1", { prompt: "You answer the phone.", first_message: "Hi!", skipWorkflowRebuild: true, clearWorkflow: true });

    expect(sent).toHaveLength(1);
    expect(sent[0].workflow).toEqual({ nodes: {}, edges: {} });
    expect(sent[0].conversation_config.agent.prompt.ignore_default_personality).toBe(false);
    expect(sent[0].conversation_config.agent.prompt.prompt).toContain("You answer the phone.");
    expect(sent[0].conversation_config.agent.first_message).toBe("Hi!");
  });

  it("leaves the workflow alone otherwise", async () => {
    const sent: any[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit = {}) => {
      sent.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ agent_id: "el_1" }), { status: 200 });
    }));

    await new ElevenLabsService("key").updateAgent("el_1", { prompt: "You answer the phone.", skipWorkflowRebuild: true });

    expect(sent[0].workflow).toBeUndefined();
    expect(sent[0].conversation_config.agent.prompt.ignore_default_personality).toBeUndefined();
  });
});

describe("providerReason", () => {
  it("keeps an ElevenLabs validation error short: the field and the start of the message", () => {
    const long = "Input should be " + Array.from({ length: 80 }, (_, i) => `'model-${i}'`).join(", ");
    const err = new Error(`ElevenLabs API error: 422 - ${JSON.stringify({ detail: [{ loc: ["body", "conversation_config", "agent", "prompt", "llm"], msg: long }] })}`);
    const reason = providerReason(err);
    expect(reason.startsWith("llm: Input should be 'model-0'")).toBe(true);
    expect(reason.length).toBeLessThan(140);
  });

  it("cuts any other long message", () => {
    expect(providerReason(new Error("x".repeat(500))).length).toBe(201);
    expect(providerReason(new Error("timeout"))).toBe("timeout");
  });
});
