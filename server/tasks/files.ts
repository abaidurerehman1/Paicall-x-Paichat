/**
 * OPS-01: files kept with a task (photos of finished work, delivery notes), up to MAX_TASK_FILES.
 * Storage and serving: server/files/private-files.ts (TASK_FILES_DIR, default data/tasks/).
 */
import type { Response } from "express";
import { privateFiles } from "../files/private-files";
import { MAX_TASK_FILES, TaskError, forgetAttachment, getTask, recordAttachment, type TaskActor } from "./service";

const store = privateFiles("tasks", "TASK_FILES_DIR");

export function receiveTaskFile() {
  return store.receive(async (req) => {
    const task = await getTask(req.userId!, req.params.id);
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

export async function sendTaskFile(userId: string, taskId: string, fileId: string, res: Response) {
  const task = await getTask(userId, taskId);
  store.send(userId, task.attachments.find((a) => a.id === fileId), res);
}

export async function removeTaskFile(userId: string, taskId: string, fileId: string, actor: TaskActor) {
  store.discard(userId, await forgetAttachment(userId, taskId, fileId, actor));
}
