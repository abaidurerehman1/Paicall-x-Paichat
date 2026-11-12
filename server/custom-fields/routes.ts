/**
 * IND-02 API.
 *   /api/custom-fields
 *     GET    /?entity                              definitions (all record types, or one)
 *     POST   /                                     { entity, label, labelAr?, type, options?, currency?, required?, aiVisible? }
 *     PATCH DELETE /:id
 *     GET PUT /values/:entity/:recordId            a record's values; PUT { values }
 *     GET    /records/:entity?filters=key:op:value,…&limit
 *     GET    /report/:entity?field&groupBy&filters
 *   /api/crm/pipelines
 *     GET POST /   ·  PATCH DELETE /:id  ·  GET /:id/board?filters&search  ·  POST /move { leadId, stageId }
 */
import { Router, type Request, type Response } from "express";
import { createDef, CustomFieldError, deleteDef, entityOf, getValues, listDefs, records, report, setValues, updateDef } from "./service";
import { board, createPipeline, deletePipeline, listPipelines, moveLead, PipelineError, updatePipeline } from "../pipelines/service";

const userIdOf = (req: Request) => (req as Request & { userId?: string }).userId!;
const wrap = (fn: (req: Request) => Promise<unknown>, status = 200) => (req: Request, res: Response) => {
  fn(req).then((data) => res.status(status).json({ success: true, data })).catch((e: any) => {
    if (e instanceof CustomFieldError || e instanceof PipelineError) return res.status(e.status).json({ success: false, error: e.message, details: (e as CustomFieldError).details });
    console.error("[Custom fields]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

export function createCustomFieldRoutes(): Router {
  const r = Router();
  r.get("/", wrap((req) => listDefs(userIdOf(req), req.query.entity ? entityOf(req.query.entity) : null)));
  r.post("/", wrap((req) => createDef(userIdOf(req), req.body ?? {}), 201));
  r.get("/values/:entity/:recordId", wrap((req) => getValues(userIdOf(req), entityOf(req.params.entity), req.params.recordId)));
  r.put("/values/:entity/:recordId", wrap((req) => setValues(userIdOf(req), entityOf(req.params.entity), req.params.recordId, req.body?.values ?? {})));
  r.get("/records/:entity", wrap((req) => records(userIdOf(req), entityOf(req.params.entity), req.query)));
  r.get("/report/:entity", wrap((req) => report(userIdOf(req), entityOf(req.params.entity), req.query)));
  r.patch("/:id", wrap((req) => updateDef(userIdOf(req), req.params.id, req.body ?? {})));
  r.delete("/:id", wrap((req) => deleteDef(userIdOf(req), req.params.id)));
  return r;
}

export function createPipelineRoutes(): Router {
  const r = Router();
  r.get("/", wrap((req) => listPipelines(userIdOf(req))));
  r.post("/", wrap((req) => createPipeline(userIdOf(req), req.body ?? {}), 201));
  r.post("/move", wrap((req) => moveLead(userIdOf(req), String(req.body?.leadId ?? ""), String(req.body?.stageId ?? ""))));
  r.get("/:id/board", wrap(async (req) => board(userIdOf(req), req.params.id, req.query, await listDefs(userIdOf(req), "lead"))));
  r.patch("/:id", wrap((req) => updatePipeline(userIdOf(req), req.params.id, req.body ?? {})));
  r.delete("/:id", wrap((req) => deletePipeline(userIdOf(req), req.params.id)));
  return r;
}
