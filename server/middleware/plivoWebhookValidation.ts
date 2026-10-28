"use strict";

import type { Request } from "express";
import plivo from "plivo";
import { logger } from "../utils/logger";

/**
 * Verifies a Plivo webhook request's signature (V3, falling back to V2) against the given
 * auth token and the exact URL Plivo was configured to call.
 *
 * Returns:
 * - `"valid"` if a signature header was present and verified successfully
 * - `"invalid"` if a signature header was present but verification failed (caller should reject)
 * - `"missing"` if no signature header was sent at all (caller should log and allow, since Plivo
 *   webhook signing must be explicitly enabled on the account/application and we don't want to
 *   break inbound calls for accounts that haven't turned it on)
 */
export function verifyPlivoWebhookSignature(
  req: Request,
  authToken: string,
  fullUrl: string
): "valid" | "invalid" | "missing" {
  try {
    const v3Signature = req.headers["x-plivo-signature-v3"] as string | undefined;
    const v3Nonce = req.headers["x-plivo-signature-v3-nonce"] as string | undefined;

    if (v3Signature && v3Nonce) {
      const isValid = plivo.validateV3Signature("POST", fullUrl, v3Nonce, authToken, v3Signature);
      return isValid ? "valid" : "invalid";
    }

    const v2Signature = req.headers["x-plivo-signature-v2"] as string | undefined;
    const v2Nonce = req.headers["x-plivo-signature-v2-nonce"] as string | undefined;

    if (v2Signature && v2Nonce) {
      const isValid = plivo.validateSignature(fullUrl, v2Nonce, v2Signature, authToken);
      return isValid ? "valid" : "invalid";
    }

    return "missing";
  } catch (error: any) {
    logger.error(`Plivo signature verification error: ${error.message}`, error, "PlivoWebhookValidation");
    return "invalid";
  }
}
