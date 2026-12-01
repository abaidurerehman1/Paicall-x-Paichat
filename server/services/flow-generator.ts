"use strict";
/**
 * FlowGeneratorService - AI-powered flow generation and refinement
 *
 * Turns a plain-English description of a call flow into a starter set of
 * Flow Builder nodes/edges, or applies a plain-English instruction to an
 * existing flow's nodes/edges. Follows the same OpenAI chat-completions +
 * response_format:json_object pattern used by CallInsightsService.
 *
 * Node types: message, question, condition, appointment, webhook, transfer,
 * end, form, play_audio. `form` nodes are matched against the user's real
 * forms (fetched from the DB and given to the model) rather than left
 * fabricated; `play_audio` nodes are generated with an empty audioUrl since
 * an LLM can't produce a valid uploaded-file reference - the user attaches
 * the actual file afterward.
 */

import OpenAI from "openai";
import { createOpenAIClient } from "../utils/openai-client";
import { openAiKey } from "./platform-keys";
import { z } from "zod";
import { logger } from "../utils/logger";
import { nanoid } from "nanoid";
import { db } from "../db";
import { forms, formFields } from "@shared/schema";
import { eq, and } from "drizzle-orm";

const ALLOWED_NODE_TYPES = ["message", "question", "condition", "appointment", "webhook", "transfer", "end", "form", "play_audio"] as const;

const generatedNodeSchema = z.object({
  id: z.string().min(1),
  type: z.enum(ALLOWED_NODE_TYPES),
  label: z.string().min(1).max(80),
  config: z.record(z.any()),
});

const generatedEdgeSchema = z.object({
  source: z.string().min(1),
  target: z.string().min(1),
  sourceHandle: z.enum(["true", "false"]).optional(),
});

const generatedFlowSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(500).optional().default(""),
  nodes: z.array(generatedNodeSchema).min(1).max(30),
  edges: z.array(generatedEdgeSchema).max(60),
});

export type GeneratedFlowNode = z.infer<typeof generatedNodeSchema>;
export type GeneratedFlowEdge = z.infer<typeof generatedEdgeSchema>;
export type GeneratedFlow = z.infer<typeof generatedFlowSchema>;

/** Final Flow Builder node/edge shape - matches server/services/flow-templates.ts and what FlowBuilderPage.tsx (React Flow) expects. */
export interface FlowBuilderNode {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: { type: string; label: string; config: Record<string, any> };
}

export interface FlowBuilderEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string;
}

export interface GeneratedFlowResult {
  name: string;
  description: string;
  nodes: FlowBuilderNode[];
  edges: FlowBuilderEdge[];
}

export interface AvailableForm {
  id: string;
  name: string;
  description: string | null;
  fields: string[];
}

const MAX_ATTEMPTS = 3;
const MODEL = "gpt-4o";

function buildSystemPrompt(availableForms: AvailableForm[]): string {
  const formsSection = availableForms.length > 0
    ? `\n\nThe user's existing forms you may reference from a "form" node (use the real "id" as formId when one clearly matches what's being collected; otherwise set formId to null):\n${JSON.stringify(availableForms, null, 2)}`
    : `\n\nThe user has no existing forms yet, so any "form" node must use formId: null.`;

  return `You are an expert conversation designer for an AI voice agent platform, building call flows for real production use. Given a plain-English description or change request, generate or update a flow graph.

Respond ONLY with valid JSON in this exact format:
{
  "name": "Short flow name (max 100 chars)",
  "description": "One-sentence summary of what this flow does",
  "nodes": [
    { "id": "node-1", "type": "message", "label": "Short label", "config": { "message": "What the AI says", "waitForResponse": false } },
    { "id": "node-2", "type": "question", "label": "Short label", "config": { "question": "What the AI asks", "variableName": "snake_case_var_name", "waitForResponse": true } },
    { "id": "node-3", "type": "condition", "label": "Short label", "config": { "condition": "Plain-English condition describing when this branch is true, e.g. 'The caller said the issue is urgent'" } },
    { "id": "node-4", "type": "appointment", "label": "Short label", "config": { "appointmentType": "Type of appointment being booked", "waitForResponse": true } },
    { "id": "node-5", "type": "webhook", "label": "Short label", "config": { "url": "https://example.com/api/placeholder", "method": "POST", "headers": { "Content-Type": "application/json" }, "payload": { "example": "field" }, "description": "What this webhook is for - the user will replace the URL" } },
    { "id": "node-6", "type": "transfer", "label": "Short label", "config": { "transferNumber": "+15555550100", "message": "What the AI says before transferring - the user will replace this placeholder number" } },
    { "id": "node-7", "type": "end", "label": "Short label", "config": { "endMessage": "Closing line the AI says before hanging up" } },
    { "id": "node-8", "type": "form", "label": "Short label", "config": { "formId": null, "message": "What the AI says before collecting form answers", "waitForResponse": true } },
    { "id": "node-9", "type": "play_audio", "label": "Play <description> (needs audio upload)", "config": { "audioUrl": "", "interruptible": false, "waitForComplete": true } }
  ],
  "edges": [
    { "source": "node-1", "target": "node-2" },
    { "source": "node-3", "target": "node-4", "sourceHandle": "true" },
    { "source": "node-3", "target": "node-5", "sourceHandle": "false" }
  ]
}

Rules:
- ONLY use these 9 node types: message, question, condition, appointment, webhook, transfer, end, form, play_audio. Never invent other types.
- Every flow must start with exactly one node that has no incoming edge, and every node must be reachable from it.
- A "condition" node must have exactly two outgoing edges, one with sourceHandle "true" and one with sourceHandle "false". Non-condition nodes' outgoing edges must NOT set sourceHandle.
- Every path through the flow must end at an "end" node or a "transfer" node - never leave a dead end with no outgoing edge unless it's one of those two terminal types.
- Keep it focused: typically 5-12 nodes for a simple request, up to 20-25 for an explicitly multi-branch/complex one. Don't pad with unnecessary steps, and don't collapse genuinely distinct branches (e.g. billing vs. support vs. sales routing) into one generic path - infer realistic branch points from the description even if not spelled out step-by-step.
- Prefer a "webhook" node when the description implies sending data to an external system (CRM, ticketing, notification); prefer "appointment" only when actually booking a calendar slot; prefer "transfer" only when the description implies handing off to a human; prefer "form" only when the description implies collecting multiple structured pieces of data as a set (not a single question, which should be a "question" node instead) - do not use these just to pad the flow.
- "webhook" and "transfer" nodes reference external systems (a real API URL, a real phone number) that don't exist yet - always use an obvious placeholder (like the examples above) since the user will fill in the real value; never fabricate a realistic-looking URL or phone number.
- "play_audio" nodes always use audioUrl: "" since no file has been uploaded yet - make the label explicit that an upload is needed (e.g. "Play Welcome Jingle (needs audio upload)"). Only use this type if the description explicitly asks for playing a pre-recorded clip (hold music, jingle, disclaimer recording) - never as a substitute for a spoken message, which should be a "message" node.
- variableName in "question" nodes must be snake_case and unique per flow.
- Node ids must be unique strings within the flow (e.g. "node-1", "node-2", ...). When updating an existing flow, KEEP the existing id for every node you are not removing, so the user's edits/positions on unchanged nodes are preserved - only invent new ids for genuinely new nodes.${formsSection}`;
}

export class FlowGeneratorService {
  private static openai: { key: string; client: OpenAI } | null = null;

  /** Rebuilt when the key changes (a new key saved in Admin applies without a restart). */
  private static getOpenAIClient(): OpenAI {
    const key = openAiKey();
    if (!key) {
      throw new Error("No OpenAI key is configured (Admin → Settings or OPENAI_API_KEY)");
    }
    if (this.openai?.key !== key) this.openai = { key, client: createOpenAIClient(key) };
    return this.openai.client;
  }

  private static async fetchUserForms(userId: string): Promise<AvailableForm[]> {
    const userForms = await db
      .select({ id: forms.id, name: forms.name, description: forms.description })
      .from(forms)
      .where(and(eq(forms.userId, userId), eq(forms.isActive, true)));

    if (userForms.length === 0) return [];

    return Promise.all(
      userForms.map(async (form) => {
        const fields = await db
          .select({ question: formFields.question })
          .from(formFields)
          .where(eq(formFields.formId, form.id));
        return {
          id: form.id,
          name: form.name,
          description: form.description,
          fields: fields.map(f => f.question),
        };
      })
    );
  }

  /** Generate a brand-new flow from a plain-English description. */
  static async generateFromDescription(description: string, userId: string): Promise<GeneratedFlowResult> {
    const trimmed = description.trim();
    if (!trimmed) {
      throw new Error("Description is required");
    }
    const flow = await this.runGeneration(userId, [
      { role: "user", content: `Generate a flow for: ${trimmed}` },
    ]);
    return this.layout(flow, null);
  }

  /**
   * Apply a plain-English instruction to an existing flow's nodes/edges, returning the
   * complete updated flow (not a diff). Existing node positions are preserved for any node
   * id the model keeps; only genuinely new nodes get an auto-computed position.
   */
  static async refineFlow(
    existingNodes: FlowBuilderNode[],
    existingEdges: FlowBuilderEdge[],
    instruction: string,
    userId: string
  ): Promise<GeneratedFlowResult> {
    const trimmedInstruction = instruction.trim();
    if (!trimmedInstruction) {
      throw new Error("Instruction is required");
    }
    if (existingNodes.length === 0) {
      throw new Error("There is no existing flow to refine - generate one first");
    }

    const existingPositions = new Map<string, { x: number; y: number }>();
    for (const node of existingNodes) {
      existingPositions.set(node.id, node.position);
    }

    // Send back a simplified view (drop position - the model doesn't need it and it just
    // wastes tokens/attention) so the model edits the same id/type/label/config/edge shape
    // it's asked to produce.
    const simplifiedFlow = {
      nodes: existingNodes.map(n => ({ id: n.id, type: n.data.type || n.type, label: n.data.label, config: n.data.config })),
      edges: existingEdges.map(e => ({ source: e.source, target: e.target, ...(e.sourceHandle ? { sourceHandle: e.sourceHandle } : {}) })),
    };

    const flow = await this.runGeneration(userId, [
      {
        role: "user",
        content: `Here is the current flow:\n${JSON.stringify(simplifiedFlow, null, 2)}\n\nApply this change: ${trimmedInstruction}\n\nReturn the COMPLETE updated flow (every node and edge, not just the changed ones) in the same JSON format. Keep the existing "id" for every node you are not removing.`,
      },
    ]);
    return this.layout(flow, existingPositions);
  }

  /**
   * Runs the chat-completion call and validates the result, retrying with the validation
   * error fed back to the model (self-correction) up to MAX_ATTEMPTS times before giving up.
   */
  private static async runGeneration(
    userId: string,
    initialMessages: { role: "user" | "assistant" | "system"; content: string }[]
  ): Promise<GeneratedFlow> {
    const source = "FlowGeneratorService";
    const openai = this.getOpenAIClient();
    const availableForms = await this.fetchUserForms(userId);
    const systemPrompt = buildSystemPrompt(availableForms);

    const messages: { role: "user" | "assistant" | "system"; content: string }[] = [
      { role: "system", content: systemPrompt },
      ...initialMessages,
    ];

    let lastError: string | null = null;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      if (lastError) {
        messages.push({
          role: "user",
          content: `That output was invalid: ${lastError}\n\nPlease return the corrected, complete JSON in the same format.`,
        });
      }

      logger.info(`Generating flow (attempt ${attempt}/${MAX_ATTEMPTS})`, { userId, attempt }, source);

      // Every other failure mode below (empty content, invalid JSON, schema failure, graph
      // validation) is caught and fed back to the model for a corrective retry across
      // MAX_ATTEMPTS. Without this try/catch, a transient OpenAI error (rate limit, timeout,
      // 5xx) on attempt 1 threw straight out of runGeneration, skipping the retry mechanism
      // entirely even though attempt 2 or 3 might well have succeeded.
      let response;
      try {
        response = await openai.chat.completions.create({
          model: MODEL,
          messages,
          response_format: { type: "json_object" },
          max_tokens: 4000,
          temperature: 0.4,
        });
      } catch (apiError: any) {
        logger.warn(`Attempt ${attempt}: OpenAI request failed`, { userId, error: apiError.message }, source);
        lastError = `OpenAI request failed: ${apiError.message}`;
        continue;
      }

      const content = response.choices[0]?.message?.content;
      if (!content) {
        lastError = "Empty response from the model";
        continue;
      }
      messages.push({ role: "assistant", content });

      let parsed: unknown;
      try {
        parsed = JSON.parse(content);
      } catch {
        logger.warn(`Attempt ${attempt}: response was not valid JSON`, { userId }, source);
        lastError = "The response was not valid JSON";
        continue;
      }

      const result = generatedFlowSchema.safeParse(parsed);
      if (!result.success) {
        const issues = result.error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; ");
        logger.warn(`Attempt ${attempt}: schema validation failed`, { userId, issues }, source);
        lastError = `Schema validation failed - ${issues}`;
        continue;
      }

      try {
        return this.validateGraph(result.data, availableForms);
      } catch (graphError: any) {
        logger.warn(`Attempt ${attempt}: graph validation failed`, { userId, error: graphError.message }, source);
        lastError = graphError.message;
        continue;
      }
    }

    logger.error(`Flow generation failed after ${MAX_ATTEMPTS} attempts`, { userId, lastError }, source);
    throw new Error(lastError || "Failed to generate a valid flow - please try again or rephrase your description");
  }

  /**
   * Structural checks the JSON schema alone can't express: node ids referenced by edges must
   * exist, condition nodes need exactly one true and one false outgoing edge, non-condition
   * nodes must not use sourceHandle, and every node must be reachable from the entry node.
   */
  private static validateGraph(flow: GeneratedFlow, availableForms: AvailableForm[] = []): GeneratedFlow {
    const nodeIds = new Set(flow.nodes.map(n => n.id));
    if (nodeIds.size !== flow.nodes.length) {
      throw new Error("duplicate node ids");
    }

    // The system prompt instructs the model to only use a real form id from the list it was
    // given, but config is z.record(z.any()) -- nothing enforced that instruction. Without this
    // check, a hallucinated/stale/cross-tenant form id would be silently accepted and saved,
    // then later drive the submit_form webhook tool for a live call against a form that doesn't
    // exist (or isn't this user's).
    const validFormIds = new Set(availableForms.map(f => f.id));
    for (const node of flow.nodes) {
      if (node.type === "form") {
        const formId = node.config?.formId;
        if (formId !== null && formId !== undefined && !validFormIds.has(formId)) {
          throw new Error(`form node "${node.label}" (${node.id}) references formId "${formId}" which is not one of the user's real forms -- use formId: null or a real id from the provided list`);
        }
      }
    }

    const targets = new Set(flow.edges.map(e => e.target));
    const entryNodes = flow.nodes.filter(n => !targets.has(n.id));
    if (entryNodes.length !== 1) {
      throw new Error(`flow must have exactly one starting node with no incoming edges (found ${entryNodes.length})`);
    }

    const outgoingByNode = new Map<string, GeneratedFlowEdge[]>();
    for (const edge of flow.edges) {
      if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) {
        throw new Error(`edge references a non-existent node (source: ${edge.source}, target: ${edge.target})`);
      }
      if (!outgoingByNode.has(edge.source)) outgoingByNode.set(edge.source, []);
      outgoingByNode.get(edge.source)!.push(edge);
    }

    for (const node of flow.nodes) {
      const outgoing = outgoingByNode.get(node.id) || [];
      if (node.type === "condition") {
        const trueEdges = outgoing.filter(e => e.sourceHandle === "true");
        const falseEdges = outgoing.filter(e => e.sourceHandle === "false");
        if (trueEdges.length !== 1 || falseEdges.length !== 1) {
          throw new Error(`condition node "${node.label}" (${node.id}) must have exactly one true and one false outgoing edge`);
        }
      } else if (outgoing.some(e => e.sourceHandle)) {
        throw new Error(`non-condition node "${node.label}" (${node.id}) must not use sourceHandle on its outgoing edges`);
      } else if (outgoing.length === 0 && node.type !== "end" && node.type !== "transfer") {
        throw new Error(`node "${node.label}" (${node.id}) of type "${node.type}" has no outgoing edge and is not an end/transfer node`);
      }
    }

    const entryId = entryNodes[0].id;
    const visited = new Set<string>([entryId]);
    const queue = [entryId];
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const edge of outgoingByNode.get(current) || []) {
        if (!visited.has(edge.target)) {
          visited.add(edge.target);
          queue.push(edge.target);
        }
      }
    }
    if (visited.size !== flow.nodes.length) {
      throw new Error(`${flow.nodes.length - visited.size} node(s) are unreachable from the starting node`);
    }

    return flow;
  }

  /**
   * Assigns positions using the same simple vertical-stack heuristic the hand-authored
   * templates in flow-templates.ts use (no graph-layout library in this codebase): x=250 for
   * the main column, offset +/-200 per sibling when a node has multiple children (a condition
   * branch), y incrementing ~120px per depth level via BFS from the entry node.
   *
   * When `existingPositions` is provided (refine mode), any node id present there keeps its
   * original position instead of being recomputed, so a user's manual drag-to-reposition
   * survives an AI refinement of the rest of the flow. Only genuinely new node ids get a
   * freshly computed position.
   */
  private static layout(flow: GeneratedFlow, existingPositions: Map<string, { x: number; y: number }> | null): GeneratedFlowResult {
    const targets = new Set(flow.edges.map(e => e.target));
    const entryNode = flow.nodes.find(n => !targets.has(n.id))!;

    const childrenByNode = new Map<string, string[]>();
    for (const edge of flow.edges) {
      if (!childrenByNode.has(edge.source)) childrenByNode.set(edge.source, []);
      childrenByNode.get(edge.source)!.push(edge.target);
    }

    const positions = new Map<string, { x: number; y: number }>();
    if (existingPositions?.has(entryNode.id)) {
      positions.set(entryNode.id, existingPositions.get(entryNode.id)!);
    } else {
      positions.set(entryNode.id, { x: 250, y: 50 });
    }

    const visited = new Set<string>([entryNode.id]);
    const queue = [entryNode.id];
    while (queue.length > 0) {
      const current = queue.shift()!;
      const currentPos = positions.get(current)!;
      const children = (childrenByNode.get(current) || []).filter(id => !visited.has(id));

      children.forEach((childId, index) => {
        visited.add(childId);
        if (existingPositions?.has(childId)) {
          positions.set(childId, existingPositions.get(childId)!);
        } else {
          const spread = (children.length - 1) * 200;
          const x = children.length > 1
            ? currentPos.x - spread / 2 + index * 200
            : currentPos.x;
          positions.set(childId, { x, y: currentPos.y + 120 });
        }
        queue.push(childId);
      });
    }

    const nodes: FlowBuilderNode[] = flow.nodes.map(n => ({
      id: n.id,
      type: n.type,
      position: positions.get(n.id) || { x: 250, y: 50 },
      data: {
        type: n.type,
        label: n.label,
        config: { type: n.type, ...n.config },
      },
    }));

    const edges: FlowBuilderEdge[] = flow.edges.map(e => ({
      id: `e-${nanoid(8)}`,
      source: e.source,
      target: e.target,
      ...(e.sourceHandle ? { sourceHandle: e.sourceHandle } : {}),
    }));

    return {
      name: flow.name,
      description: flow.description || "",
      nodes,
      edges,
    };
  }
}
