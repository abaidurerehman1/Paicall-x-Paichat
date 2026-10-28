"use strict";
/**
 * ============================================================
 * KYC Engine Routes
 * 
 * User and admin endpoints for KYC management
 * ============================================================
 */

import { Router, Response } from "express";
import multer from "multer";
import * as path from "path";
import * as fs from "fs";
import { randomUUID } from "crypto";
import { KycService } from "../services/kyc.service";
import { KycEngineConfig } from "../config/kyc-config";
import type { KycDocumentType, KycSettings } from "../types";

interface AuthRequest extends Request {
  userId?: string;
  userRole?: string;
}

// The stored extension is pinned to the mime type we accepted rather than taken from the
// client's filename, so a document can never land on disk as .html/.svg and get served back
// as script by the admin download routes below.
const KYC_EXTENSION_BY_MIME: Record<string, string> = {
  "application/pdf": ".pdf",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
};

// Configure multer for KYC document uploads
const storage = multer.diskStorage({
  destination: (req: any, file, cb) => {
    const userId = req.userId;
    if (!userId) {
      return cb(new Error("User not authenticated"), "");
    }
    const userDir = KycService.ensureUserKycDirectory(userId);
    cb(null, userDir);
  },
  filename: (req: any, file, cb) => {
    // multer path.join()s whatever we return here onto the destination without sanitising it,
    // so anything request-controlled is a traversal primitive: a multipart documentType of
    // "../../public/audio/x" would drop attacker-chosen bytes into a statically served folder,
    // outside the per-user KYC directory. Name the file entirely server-side instead — the
    // document type is validated and recorded in the handler below, it doesn't need to be in
    // the path. Note the file part is streamed before the documentType field, so req.body is
    // not populated yet here anyway.
    // hasOwnProperty, not a bare lookup: a mime of "constructor"/"toString" would otherwise
    // resolve to an inherited Object.prototype member and pass the truthiness check below.
    const ext = Object.prototype.hasOwnProperty.call(KYC_EXTENSION_BY_MIME, file.mimetype)
      ? KYC_EXTENSION_BY_MIME[file.mimetype]
      : undefined;
    if (!ext) {
      return cb(new Error(`Invalid file type. Allowed: ${KycEngineConfig.allowedMimeTypes.join(", ")}`), "");
    }
    cb(null, `${randomUUID()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: KycEngineConfig.maxFileSizeMb * 1024 * 1024,
  },
  fileFilter: (req, file, cb) => {
    if (KycEngineConfig.allowedMimeTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`Invalid file type. Allowed: ${KycEngineConfig.allowedMimeTypes.join(", ")}`));
    }
  },
});

export function registerKycRoutes(
  router: Router,
  requireAuth: (req: any, res: Response, next: any) => void,
  requireAdmin: (req: any, res: Response, next: any) => void
): void {
  
  // ============================================================
  // USER ENDPOINTS
  // ============================================================

  /**
   * GET /api/kyc/status
   * Get current user's KYC status
   */
  router.get("/api/kyc/status", requireAuth, async (req: any, res: Response) => {
    try {
      const status = await KycService.getUserKycStatus(req.userId!);
      res.json(status);
    } catch (error: any) {
      console.error("[KYC] Error fetching KYC status:", error);
      res.status(500).json({ error: "Failed to fetch KYC status" });
    }
  });

  /**
   * GET /api/kyc/documents
   * Get current user's KYC documents
   */
  router.get("/api/kyc/documents", requireAuth, async (req: any, res: Response) => {
    try {
      const documents = await KycService.getUserDocuments(req.userId!);
      res.json(documents);
    } catch (error: any) {
      console.error("[KYC] Error fetching KYC documents:", error);
      res.status(500).json({ error: "Failed to fetch KYC documents" });
    }
  });

  /**
   * POST /api/kyc/upload
   * Upload a KYC document
   */
  router.post("/api/kyc/upload", requireAuth, upload.single("document"), async (req: any, res: Response) => {
    // multer has already written the upload to disk by the time we get here, so every
    // rejection below has to remove it or a caller can fill the disk with 400s.
    const discardUpload = (file: Express.Multer.File | undefined) => {
      if (!file?.path) return;
      try {
        fs.unlinkSync(file.path);
      } catch (error) {
        console.warn("[KYC] Failed to remove rejected upload:", error);
      }
    };

    try {
      const { documentType } = req.body;
      const file = req.file;

      if (!documentType) {
        discardUpload(file);
        return res.status(400).json({ error: "Document type is required" });
      }

      if (!file) {
        return res.status(400).json({ error: "File is required" });
      }

      const validTypes = KycEngineConfig.documentTypes;
      if (!validTypes.includes(documentType)) {
        discardUpload(file);
        return res.status(400).json({ error: `Invalid document type. Must be one of: ${validTypes.join(", ")}` });
      }

      const relativePath = path.join(KycEngineConfig.storagePath, req.userId!, file.filename);

      const document = await KycService.uploadDocument({
        userId: req.userId!,
        documentType: documentType as KycDocumentType,
        fileName: file.originalname,
        filePath: relativePath,
        mimeType: file.mimetype,
        fileSize: file.size,
      });

      res.json({ success: true, document });
    } catch (error: any) {
      console.error("[KYC] Error uploading document:", error);
      res.status(400).json({ error: "Failed to upload document" });
    }
  });

  /**
   * DELETE /api/kyc/documents/:id
   * Delete a KYC document
   */
  router.delete("/api/kyc/documents/:id", requireAuth, async (req: any, res: Response) => {
    try {
      const { id } = req.params;
      await KycService.deleteDocument(id, req.userId!);
      res.json({ success: true, message: "Document deleted" });
    } catch (error: any) {
      console.error("[KYC] Error deleting document:", error);
      res.status(400).json({ error: "Failed to delete document" });
    }
  });

  /**
   * POST /api/kyc/submit
   * Submit KYC for review
   */
  router.post("/api/kyc/submit", requireAuth, async (req: any, res: Response) => {
    try {
      const status = await KycService.submitForReview(req.userId!);
      res.json(status);
    } catch (error: any) {
      console.error("[KYC] Error submitting KYC:", error);
      res.status(400).json({ error: "Failed to submit KYC" });
    }
  });

  /**
   * GET /api/kyc/check-purchase/:provider
   * Check if user can purchase phone numbers for a provider
   */
  router.get("/api/kyc/check-purchase/:provider", requireAuth, async (req: any, res: Response) => {
    try {
      const { provider } = req.params;
      
      if (provider !== "twilio" && provider !== "plivo") {
        return res.status(400).json({ error: "Invalid provider. Must be twilio or plivo." });
      }

      // Get KYC settings from database
      const { db } = await import("../../../db");
      const { globalSettings } = await import("@shared/schema");
      const { eq } = await import("drizzle-orm");
      
      const twilioSetting = await db.select().from(globalSettings).where(eq(globalSettings.key, "twilio_kyc_required")).limit(1);
      const plivoSetting = await db.select().from(globalSettings).where(eq(globalSettings.key, "plivo_kyc_required")).limit(1);
      
      const kycSettings: KycSettings = {
        twilioKycRequired: (twilioSetting[0]?.value as any) === true || twilioSetting[0]?.value === "true",
        plivoKycRequired: (plivoSetting[0]?.value as any) === true || plivoSetting[0]?.value === "true",
      };

      const result = await KycService.canPurchasePhoneNumbers(req.userId!, provider, kycSettings);
      res.json(result);
    } catch (error: any) {
      console.error("[KYC] Error checking purchase eligibility:", error);
      res.status(500).json({ error: "Failed to check purchase eligibility" });
    }
  });

  // ============================================================
  // ADMIN ENDPOINTS
  // ============================================================

  /**
   * GET /api/admin/users/:userId/kyc
   * Get a user's KYC status and documents (admin)
   */
  router.get("/api/admin/users/:userId/kyc", requireAdmin, async (req: any, res: Response) => {
    try {
      const { userId } = req.params;
      const status = await KycService.getUserKycStatus(userId);
      res.json(status);
    } catch (error: any) {
      console.error("[KYC] Error fetching user KYC:", error);
      res.status(500).json({ error: "Failed to fetch user KYC" });
    }
  });

  /**
   * GET /api/admin/users/:userId/kyc/documents
   * Get a user's KYC documents (admin)
   */
  router.get("/api/admin/users/:userId/kyc/documents", requireAdmin, async (req: any, res: Response) => {
    try {
      const { userId } = req.params;
      const documents = await KycService.getUserDocuments(userId);
      res.json(documents);
    } catch (error: any) {
      console.error("[KYC] Error fetching user KYC documents:", error);
      res.status(500).json({ error: "Failed to fetch user KYC documents" });
    }
  });

  /**
   * POST /api/admin/users/:userId/kyc/approve
   * Approve a user's KYC (admin)
   */
  router.post("/api/admin/users/:userId/kyc/approve", requireAdmin, async (req: any, res: Response) => {
    try {
      const { userId } = req.params;
      const status = await KycService.approveKyc(userId);
      res.json(status);
    } catch (error: any) {
      console.error("[KYC] Error approving KYC:", error);
      res.status(400).json({ error: "Failed to approve KYC" });
    }
  });

  /**
   * POST /api/admin/users/:userId/kyc/reject
   * Reject a user's KYC (admin)
   */
  router.post("/api/admin/users/:userId/kyc/reject", requireAdmin, async (req: any, res: Response) => {
    try {
      const { userId } = req.params;
      const { reason } = req.body;
      const status = await KycService.rejectKyc(userId, reason);
      res.json(status);
    } catch (error: any) {
      console.error("[KYC] Error rejecting KYC:", error);
      res.status(400).json({ error: "Failed to reject KYC" });
    }
  });

  /**
   * GET /api/kyc/document/:userId/:filename
   * Serve KYC document file (admin only)
   */
  router.get("/api/kyc/document/:userId/:filename", requireAdmin, async (req: any, res: Response) => {
    try {
      const { userId, filename } = req.params;
      
      // Validate no path traversal in params
      if (userId.includes("..") || filename.includes("..") || userId.includes("/") || filename.includes("/")) {
        return res.status(400).json({ error: "Invalid path" });
      }
      
      const baseDir = path.resolve(process.cwd(), KycEngineConfig.storagePath);
      const filePath = path.resolve(baseDir, userId, filename);
      
      // Ensure resolved path is within base directory (prevent traversal). The trailing
      // separator matters: a bare prefix match also accepts sibling dirs like "<cwd>/kyc-evil".
      if (!filePath.startsWith(baseDir + path.sep)) {
        return res.status(400).json({ error: "Invalid path" });
      }
      
      if (!fs.existsSync(filePath)) {
        return res.status(404).json({ error: "Document not found" });
      }

      // Files uploaded before the filename fix can still carry an attacker-chosen extension
      // (e.g. image/png bytes stored as ".html"), and sendFile derives Content-Type from the
      // extension. Serve anything reached by raw filename as an inert download.
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Disposition", "attachment");
      res.setHeader("Content-Type", "application/octet-stream");
      res.sendFile(filePath);
    } catch (error: any) {
      console.error("[KYC] Error serving document:", error);
      res.status(500).json({ error: "Failed to serve document" });
    }
  });

  /**
   * GET /api/admin/kyc/documents/:documentId/download
   * Download KYC document by ID (admin only)
   */
  router.get("/api/admin/kyc/documents/:documentId/download", requireAdmin, async (req: any, res: Response) => {
    try {
      const { documentId } = req.params;
      
      const document = await KycService.getDocumentById(documentId);
      if (!document) {
        return res.status(404).json({ error: "Document not found" });
      }

      const baseDir = path.resolve(process.cwd(), KycEngineConfig.storagePath);
      const filePath = path.resolve(process.cwd(), document.filePath);
      
      // Ensure resolved path is within base directory (prevent traversal). The trailing
      // separator matters: a bare prefix match also accepts sibling dirs like "<cwd>/kyc-evil".
      if (!filePath.startsWith(baseDir + path.sep)) {
        console.error(`[KYC] Path traversal attempt detected: ${document.filePath}`);
        return res.status(400).json({ error: "Invalid document path" });
      }
      
      if (!fs.existsSync(filePath)) {
        return res.status(404).json({ error: "Document file not found" });
      }

      // Pin Content-Type to the stored (fileFilter-approved) mime rather than letting sendFile
      // infer it from the extension: rows written before the filename fix can still be named
      // ".html"/".svg", and the admin UI renders this response via URL.createObjectURL, which
      // would execute such a document on the app's own origin. send() only sets Content-Type
      // when it is not already present, so this wins.
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader(
        "Content-Type",
        Object.prototype.hasOwnProperty.call(KYC_EXTENSION_BY_MIME, document.mimeType ?? "")
          ? document.mimeType
          : "application/octet-stream"
      );
      res.sendFile(filePath);
    } catch (error: any) {
      console.error("[KYC] Error downloading document:", error);
      res.status(500).json({ error: "Failed to download document" });
    }
  });
}
