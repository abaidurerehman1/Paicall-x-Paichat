/**
 * OPS-01: files kept with a task (photos of finished work, delivery notes), up to MAX_TASK_FILES.
 * Storage and serving: server/files/private-files.ts (TASK_FILES_DIR, default data/tasks/).
 */
import type { Response } from "express";
import { privateFiles } from "../files/private-files";
import { MAX_TASK_FILES, TaskError, forgetAttachment, getTask, recordAttachment, type TaskActor } from "./service";

const store = privateFiles("tasks", "TASK_FILES_DIR");

/** Upload middleware; the task is the URL's :id, or whatever taskIdOf resolves (the staff link page, OPS-03). */
export function receiveTaskFile(taskIdOf: (req: any) => string = (req) => req.params.id) {
  return store.receive(async (req) => {
    const task = await getTask(req.userId!, taskIdOf(req));
    if (task.attachments.length >= MAX_TASK_FILES) throw new TaskError(400, `A task can keep up to ${MAX_TASK_FILES} files`);
  });
}

export async function addTaskFile(userId: string, taskId: string, file: Express.Multer.File | undefined, actor: TaskActor) {
  const stored = store.describe(file);
  if (!(await recordAttachment(userId, taskId, stored, actor))) {
    store.discardUpload(file);
    throw new TaskError(400, `A task can keep up to ${MAX_TASK_FILES} files`);
  }
  return stored;
}

/** A file that arrived another way (a staff member's WhatsApp photo, OPS-03). False when the task is full. */
export async function keepTaskFile(userId: string, taskId: string, data: Buffer, mime: string, name: string, actor: TaskActor) {
  const stored = await store.adopt(userId, data, mime, name);
  if (await recordAttachment(userId, taskId, stored, actor)) return stored;
  store.discard(userId, stored);
  return null;
}

export async function sendTaskFile(userId: string, taskId: string, fileId: string, res: Response) {
  const task = await getTask(userId, taskId);
  store.send(userId, task.attachments.find((a) => a.id === fileId), res);
}

export async function removeTaskFile(userId: string, taskId: string, fileId: string, actor: TaskActor) {
  store.discard(userId, await forgetAttachment(userId, taskId, fileId, actor));
}
