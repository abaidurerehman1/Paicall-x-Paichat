/**
 * Agents page, Knowledge step: an agent lists Knowledge library documents as "chat:<id>" (searched on calls by
 * server/services/rag-knowledge.ts); old voice ids keep working and count as their migrated library item.
 */
import { describe, expect, it } from "vitest";
import { agentHasKnowledge, agentLibraryKnowledge, withAgentKnowledge } from "@shared/ai-employees";

const doc = { id: "11111111-2222-3333-4444-555555555555", legacyVoiceId: null };
const migrated = { id: "66666666-7777-8888-9999-000000000000", legacyVoiceId: "kb-old" };

describe("agent knowledge from the Knowledge library", () => {
  it("ticking adds the library entry once and keeps the agent's other entries", () => {
    const ids = withAgentKnowledge(["kb-voice"], doc, true);
    expect(ids).toEqual(["kb-voice", `chat:${doc.id}`]);
    expect(withAgentKnowledge(ids, doc, true)).toEqual(ids);
    expect(agentHasKnowledge(ids, doc)).toBe(true);
  });

  it("unticking removes only that document", () => {
    expect(withAgentKnowledge(["kb-voice", `chat:${doc.id}`, `chat:${migrated.id}`], doc, false)).toEqual(["kb-voice", `chat:${migrated.id}`]);
    expect(agentHasKnowledge(["kb-voice"], doc)).toBe(false);
  });

  it("an item migrated from the old voice store is ticked by its old id, and moves to its library entry", () => {
    expect(agentHasKnowledge(["kb-old"], migrated)).toBe(true);
    expect(withAgentKnowledge(["kb-old", "kb-voice"], migrated, true)).toEqual(["kb-voice", `chat:${migrated.id}`]);
    expect(withAgentKnowledge(["kb-old", `chat:${migrated.id}`], migrated, false)).toEqual([]);
  });

  it("the agent's library documents, as its AI employee's knowledge", () => {
    expect(agentLibraryKnowledge(["kb-voice", `chat:${doc.id}`, `chat:${migrated.id}`, `chat:${doc.id}`])).toEqual([doc.id, migrated.id]);
    expect(agentLibraryKnowledge(null)).toEqual([]);
    expect(agentLibraryKnowledge(["kb-voice"])).toEqual([]);
  });
});
