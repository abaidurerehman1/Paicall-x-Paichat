"use strict";
/**
 * OPS-01: the AI works with the task engine — sees tasks, adds them (e.g. "call this lead back
 * tomorrow", "send a cleaner to Villa 4"), moves them along and comments. Every change is in the
 * task's history as made by the AI. The account's approval rules (PLT-07) apply to every tool.
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpAuthContext, errorResult, hasScope, jsonResult, notFoundResult, scopeErrorResult } from "../context";
import { TASK_PRIORITIES, TASK_STATUSES, TASK_TYPES } from "@shared/tasks";
import {
  TaskError, addComment, assertTasksOn, createTask, getTask, listAssignees, listTasks, setTaskStatus, taskHistory, updateTask,
  type TaskActor, type TaskView,
} from "../../tasks/service";
import { StaffError, suggestAssignees } from "../../staff/service";

const assignee = z.object({ type: z.enum(["user", "team_member", "staff"]), id: z.string() })
  .describe("Who does it: { type: 'user', id } (account owner), { type: 'team_member', id } or { type: 'staff', id } for field staff, who get the task on WhatsApp (see suggest_task_assignees / list_task_assignees).");

function summary(t: TaskView) {
  return {
    taskId: t.id, number: t.number, type: t.type, title: t.title, status: t.status, statusReason: t.statusReason, priority: t.priority,
    assignee: t.assignee, dueAt: t.dueAt, property: t.propertyName, ticketNumber: t.ticketNumber, contact: t.contactName, contactId: t.contactId,
    campaign: t.campaignName, location: t.location, checklist: t.checklist.map((i) => ({ text: i.text, done: i.done })), source: t.source,
  };
}

export function registerTaskTools(server: McpServer, ctx: McpAuthContext): void {
  const actor: TaskActor = { type: "ai", id: ctx.apiKeyId, label: "AI" };
  /** Runs a task call: scope, module switch and task errors become tool results. */
  const run = async (scope: string, fn: () => Promise<unknown>) => {
    if (!hasScope(ctx, scope)) return scopeErrorResult(scope);
    try {
      await assertTasksOn(ctx.userId);
      return jsonResult(await fn());
    } catch (e) {
      if (e instanceof TaskError || e instanceof StaffError) return e.status === 404 ? notFoundResult(e.message) : errorResult(e.message);
      if (e instanceof z.ZodError) return errorResult(e.errors.map((x) => `${x.path.join(".") || "input"}: ${x.message}`).join("; "));
      throw e;
    }
  };

  server.registerTool(
    "list_tasks",
    {
      title: "List Tasks",
      description: "List the account's tasks (turnover cleans, technician visits, sales follow-ups, support to-dos), soonest due first. Defaults to open tasks.",
      inputSchema: {
        status: z.string().optional().describe("'open' (default), 'done', 'all', or statuses separated by commas: " + TASK_STATUSES.join(", ")),
        type: z.enum(TASK_TYPES).optional(),
        overdue: z.boolean().optional().describe("Only open tasks past their due time."),
        contactId: z.string().optional().describe("Only tasks about this contact (globalContactId)."),
        propertyId: z.string().optional(),
        ticketId: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (a) => run("tasks:read", async () => {
      const { tasks, hasMore } = await listTasks(ctx.userId, { ...a, limit: a.limit ?? 25 });
      return { returned: tasks.length, hasMore, tasks: tasks.map(summary) };
    }),
  );

  server.registerTool(
    "get_task",
    {
      title: "Get Task",
      description: "One task with its full history: every status change (when and by whom), comments, assignments and edits.",
      inputSchema: { taskId: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ taskId }) => run("tasks:read", async () => {
      const task = await getTask(ctx.userId, taskId);
      const history = await taskHistory(ctx.userId, taskId);
      return { ...summary(task), description: task.description, history: history.map((h) => ({ at: h.createdAt, by: h.actorLabel, kind: h.kind, message: h.message })) };
    }),
  );

  server.registerTool(
    "list_task_assignees",
    {
      title: "List Task Assignees",
      description: "People who can be given tasks: the account owner and active team members, with the id to use in create_task / update_task.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => run("tasks:read", async () => ({ assignees: await listAssignees(ctx.userId) })),
  );

  server.registerTool(
    "suggest_task_assignees",
    {
      title: "Suggest Task Assignees",
      description: "Who suits a task best: field staff ranked by skill, the property's area, working hours / leave at the due time and their load that day, with the reasons. Pass taskId, or type + propertyId + dueAt for a task you are about to create.",
      inputSchema: {
        taskId: z.string().optional(),
        type: z.enum(TASK_TYPES).optional(),
        propertyId: z.string().optional(),
        ticketId: z.string().optional(),
        dueAt: z.string().optional().describe("ISO 8601 date-time."),
      },
      annotations: { readOnlyHint: true },
    },
    async (a) => run("tasks:read", async () => {
      const r = await suggestAssignees(ctx.userId, a);
      return { neededSkills: r.neededSkills, suggestions: r.suggestions.slice(0, 10).map((s) => ({ type: s.type, id: s.id, name: s.name, role: s.role, score: s.score, ...s.reasons })) };
    }),
  );

  server.registerTool(
    "create_task",
    {
      title: "Create Task",
      description: "Add a task for staff, linked to what it is about (a contact for a sales follow-up, a property / ticket for field work). It appears on that page and in Tasks.",
      inputSchema: {
        title: z.string().min(1).max(300),
        type: z.enum(TASK_TYPES).optional().describe("Default 'general'. Use 'follow_up' for sales follow-ups."),
        description: z.string().max(5000).optional(),
        priority: z.enum(TASK_PRIORITIES).optional(),
        dueAt: z.string().optional().describe("ISO 8601 date-time, e.g. 2026-11-04T09:00:00Z."),
        assignee: assignee.optional(),
        contactId: z.string().optional().describe("globalContactId of the lead / customer."),
        propertyId: z.string().optional(),
        ticketId: z.string().optional(),
        campaignId: z.string().optional(),
        checklist: z.array(z.string().min(1).max(300)).max(50).optional(),
      },
    },
    async (a) => run("tasks:write", async () => summary(await createTask(ctx.userId, a, actor))),
  );

  server.registerTool(
    "update_task_status",
    {
      title: "Update Task Status",
      description: "Move a task: pending → accepted → in_progress → completed, or delayed / blocked / cancelled (a reason is required for those, and to reopen a completed or cancelled task).",
      inputSchema: { taskId: z.string(), status: z.enum(TASK_STATUSES), reason: z.string().max(1000).optional() },
    },
    async ({ taskId, status, reason }) => run("tasks:write", async () => summary(await setTaskStatus(ctx.userId, taskId, { status, reason }, actor))),
  );

  server.registerTool(
    "update_task",
    {
      title: "Update Task",
      description: "Change a task's title, description, priority, due time or assignee (null to unassign).",
      inputSchema: {
        taskId: z.string(),
        title: z.string().min(1).max(300).optional(),
        description: z.string().max(5000).nullable().optional(),
        priority: z.enum(TASK_PRIORITIES).optional(),
        dueAt: z.string().nullable().optional(),
        assignee: assignee.nullable().optional(),
      },
    },
    async ({ taskId, ...changes }) => run("tasks:write", async () => summary(await updateTask(ctx.userId, taskId, changes, actor))),
  );

  server.registerTool(
    "add_task_comment",
    {
      title: "Add Task Comment",
      description: "Add a comment to a task's history (what was done, what the customer said).",
      inputSchema: { taskId: z.string(), text: z.string().min(1).max(4000) },
    },
    async ({ taskId, text }) => run("tasks:write", async () => {
      await addComment(ctx.userId, taskId, { text }, actor);
      return { ok: true };
    }),
  );
}
