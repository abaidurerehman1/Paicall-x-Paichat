/**
 * CAL-03 API (/api/contact-imports): the import wizard.
 *   POST /                    upload an .xlsx / .csv (multipart "file") → sheets, header row, suggested or saved mapping
 *   GET  /:id                 the upload (and its report once imported)
 *   POST /:id/mapping         { sheet, headerRow } → that sheet's headers and mapping
 *   POST /:id/preview         { sheet, headerRow, mapping, defaultCountry, target: { type: campaign|list, id } } → checks + first 20 rows
 *   POST /:id/import          the same body → imports the rows without problems; saves the mapping for these headers
 *   GET  /:id/report.csv      every row and what happened to it
 */
import { Router, type Request, type Response } from "express";
import multer from "multer";
import { commitImport, getImport, ImportError, importReport, previewImport, sheetMapping, uploadImport } from "./service";

const userIdOf = (req: Request) => (req as Request & { userId?: string }).userId!;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 1 } });

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req, res).catch((e: any) => {
    if (e instanceof ImportError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[Contact import]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

export function createContactImportRoutes(): Router {
  const router = Router();
  router.post("/", (req, res, next) => upload.single("file")(req, res, (err: any) => {
    if (err) return res.status(400).json({ success: false, error: err.code === "LIMIT_FILE_SIZE" ? "The file is over 20 MB" : "The file could not be read" });
    next();
  }), wrap(async (req, res) => {
    const f = (req as Request & { file?: Express.Multer.File }).file;
    if (!f) throw new ImportError(400, "Choose a file");
    res.status(201).json({ success: true, data: await uploadImport(userIdOf(req), { buffer: f.buffer, originalname: f.originalname, size: f.size }) });
  }));
  router.get("/:id", wrap(async (req, res) => res.json({ success: true, data: await getImport(userIdOf(req), req.params.id) })));
  router.post("/:id/mapping", wrap(async (req, res) => res.json({ success: true, data: await sheetMapping(userIdOf(req), req.params.id, req.body?.sheet, req.body?.headerRow) })));
  router.post("/:id/preview", wrap(async (req, res) => res.json({ success: true, data: await previewImport(userIdOf(req), req.params.id, req.body ?? {}) })));
  router.post("/:id/import", wrap(async (req, res) => res.json({ success: true, data: await commitImport(userIdOf(req), req.params.id, req.body ?? {}) })));
  router.get("/:id/report.csv", wrap(async (req, res) => {
    const r = await importReport(userIdOf(req), req.params.id);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${r.fileName.replace(/[^\w.-]+/g, "_")}-import-report.csv"`);
    res.send("﻿" + r.csv);
  }));
  return router;
}
