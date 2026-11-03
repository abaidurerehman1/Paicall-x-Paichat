/**
 * OPS-01 API, under /api/tasks (signed in, module "tasks"; team members need the Tasks permission).
 *
 *   GET POST     /                          ?status=open|done|all|<status,…>&type&assignee=me|unassigned|<type>:<id>&overdue=1
 *                                           &propertyId&reservationId&ticketId&contactId&campaignId&dueFrom&dueTo&q&limit&offset
 *   GET          /assignees                 the owner and active team members
 *   GET PATCH    /:id                       task + history + allowed next statuses / title, type, priority, assignee, due, links
 *   POST         /:id/status                { status, reason? }   (reason required for delayed, blocked, cancelled, reopening)
 *   POST         /:id/comments              { text }
 *   POST         /:id/checklist             { text };   PATCH DELETE /:id/checklist/:itemId   { done }
 *   POST         /:id/attachments           multipart "file";   GET DELETE /:id/attachments/:fileId
 *   POST         /:id/dispatch              OPS-03: send (again) to the field-staff assignee on WhatsApp / SMS
 */
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { FileError } from "../files/private-files";
import {
  TaskError, addChecklistItem, addComment, createTask, getTask, listAssignees, listTasks, nextStatuses, removeChecklistItem,
  setChecklistItem, setTaskStatus, taskHistory, updateTask, type Assignee, type TaskActor,
} from "./service";
import { addTaskFile, receiveTaskFile, removeTaskFile, sendTaskFile } from "./files";
import { dispatchTask, dispatchView } from "../staff/dispatch";
import { timeEntries } from "../staff/app";

type AuthedRequest = Request & { userId?: string; isTeamMember?: boolean; teamMember?: { memberId: string } };

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: any) => {
    if (e instanceof TaskError || e instanceof FileError) return res.status(e.status).json({ success: false, error: e.message });
    if (e instanceof z.ZodError) return res.status(400).json({ success: false, error: e.errors.map((x) => (x.path.length ? `${x.path.join(".")}: ${x.message}` : x.message)).join("; ") });
    console.error("[Tasks]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

function userIdOf(req: AuthedRequest) {
  if (!req.userId) throw new TaskError(401, "Authentication required");
  return req.userId;
}
const actorOf = (req: AuthedRequest): TaskActor =>
  (req.isTeamMember && req.teamMember?.memberId ? { type: "team_member", id: req.teamMember.memberId } : { type: "user", id: req.userId ?? null });
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

/** assignee=me | unassigned | user:<id> | team_member:<id> */
function assigneeFilter(req: AuthedRequest): Assignee | "unassigned" | undefined {
  const v = str(req.query.assignee);
  if (!v) return undefined;
  if (v === "unassigned") return "unassigned";
  if (v === "me") {
    const a = actorOf(req);
    return { type: a.type === "team_member" ? "team_member" : "user", id: a.id ?? "" };
  }
  const [type, id] = v.split(":");
  if ((type === "user" || type === "team_member") && id) return { type, id };
  throw new TaskError(400, "assignee must be me, unassigned or <type>:<id>");
}

export function createTaskRoutes(): Router {
  const router = Router();

  router.get("/", wrap(async (req, res) => {
    const q = req.query;
    res.json({ success: true, data: await listTasks(userIdOf(req), {
      status: str(q.status), type: str(q.type), assignee: assigneeFilter(req), overdue: q.overdue === "1",
      propertyId: str(q.propertyId), reservationId: str(q.reservationId), ticketId: str(q.ticketId), contactId: str(q.contactId), campaignId: str(q.campaignId),
      dueFrom: str(q.dueFrom), dueTo: str(q.dueTo), q: str(q.q), limit: Number(q.limit) || undefined, offset: Number(q.offset) || undefined,
    }) });
  }));
  router.post("/", wrap(async (req, res) => res.status(201).json({ success: true, data: await createTask(userIdOf(req), req.body, actorOf(req)) })));
  router.get("/assignees", wrap(async (req, res) => res.json({ success: true, data: await listAssignees(userIdOf(req)) })));

  router.get("/:id", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const task = await getTask(userId, req.params.id);
    res.json({ success: true, data: { task, history: await taskHistory(userId, task.id), nextStatuses: nextStatuses(task.status), dispatch: await dispatchView(userId, task.id), timeEntries: await timeEntries(userId, task.id) } });
  }));
  router.patch("/:id", wrap(async (req, res) => res.json({ success: true, data: await updateTask(userIdOf(req), req.params.id, req.body, actorOf(req)) })));
  router.post("/:id/status", wrap(async (req, res) => res.json({ success: true, data: await setTaskStatus(userIdOf(req), req.params.id, req.body, actorOf(req)) })));
  router.post("/:id/dispatch", wrap(async (req, res) => res.json({ success: true, data: await dispatchTask(userIdOf(req), req.params.id, actorOf(req)) })));
  router.post("/:id/comments", wrap(async (req, res) => { await addComment(userIdOf(req), req.params.id, req.body, actorOf(req)); res.status(201).json({ success: true }); }));

  router.post("/:id/checklist", wrap(async (req, res) => res.status(201).json({ success: true, data: await addChecklistItem(userIdOf(req), req.params.id, req.body, actorOf(req)) })));
  router.patch("/:id/checklist/:itemId", wrap(async (req, res) => res.json({ success: true, data: await setChecklistItem(userIdOf(req), req.params.id, req.params.itemId, req.body, actorOf(req)) })));
  router.delete("/:id/checklist/:itemId", wrap(async (req, res) => res.json({ success: true, data: await removeChecklistItem(userIdOf(req), req.params.id, req.params.itemId, actorOf(req)) })));

  router.post("/:id/attachments", receiveTaskFile(), wrap(async (req, res) => {
    res.status(201).json({ success: true, data: await addTaskFile(userIdOf(req), req.params.id, (req as any).file, actorOf(req)) });
  }));
  router.get("/:id/attachments/:fileId", wrap(async (req, res) => sendTaskFile(userIdOf(req), req.params.id, req.params.fileId, res)));
  router.delete("/:id/attachments/:fileId", wrap(async (req, res) => {
    await removeTaskFile(userIdOf(req), req.params.id, req.params.fileId, actorOf(req));
    res.json({ success: true });
  }));

  return router;
}
