/**
 * CMP-08 API, /api/email-designs:
 *   GET PUT  /brand-kit          logo, colours, font, footer, social links
 *   GET POST /                   designs (+ starters); POST { name, starter? | design? }
 *   GET PUT DELETE /:id          a design (in-use designs can't be deleted)
 *   POST /preview                { design } → { html, text, issues, sizeKb }
 *   POST /ai-section             { blockType, instruction, current?, context? } → text for the block
 *   POST /images                 multipart "file" (PNG / JPEG / GIF / WebP, 2 MB) → { url }
 *   POST /test                   { design, subject, to } → a test email
 */
import { Router, type Request, type Response } from "express";
import multer from "multer";
import {
  createDesign, deleteDesign, DesignError, getBrandKit, getDesign, listDesigns, preview, saveBrandKit, sendTest, updateDesign, uploadImage, writeSection,
} from "./service";

const userIdOf = (req: Request) => (req as Request & { userId?: string }).userId!;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });

const wrap = (fn: (req: Request) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req).then((data) => res.json({ success: true, data })).catch((e: any) => {
    if (e instanceof DesignError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[Email designs]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

export function createEmailDesignRoutes(): Router {
  const r = Router();
  r.get("/brand-kit", wrap((req) => getBrandKit(userIdOf(req))));
  r.put("/brand-kit", wrap((req) => saveBrandKit(userIdOf(req), req.body ?? {})));
  r.post("/preview", wrap((req) => preview(userIdOf(req), req.body?.design)));
  r.post("/ai-section", wrap((req) => writeSection(userIdOf(req), req.body ?? {})));
  r.post("/test", wrap((req) => sendTest(userIdOf(req), req.body ?? {})));
  r.post("/images", (req, res, next) => upload.single("file")(req, res, (err: any) => {
    if (err) return res.status(400).json({ success: false, error: err.code === "LIMIT_FILE_SIZE" ? "Images up to 2 MB" : "Upload failed" });
    next();
  }), wrap(async (req) => {
    const file = (req as any).file;
    if (!file) throw new DesignError(400, "Choose an image");
    return uploadImage(userIdOf(req), file);
  }));
  r.get("/", wrap((req) => listDesigns(userIdOf(req))));
  r.post("/", wrap((req) => createDesign(userIdOf(req), req.body ?? {})));
  r.get("/:id", wrap((req) => getDesign(userIdOf(req), req.params.id)));
  r.put("/:id", wrap((req) => updateDesign(userIdOf(req), req.params.id, req.body ?? {})));
  r.delete("/:id", wrap((req) => deleteDesign(userIdOf(req), req.params.id)));
  return r;
}
