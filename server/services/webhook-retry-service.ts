"use strict";

import { storage } from "../storage";
import type { PaymentWebhookQueue, InsertPaymentWebhookQueue } from "@shared/schema";

// Default retry delays - used as fallback if database unavailable
const DEFAULT_RETRY_INTERVALS_MINUTES = [1, 5, 15, 30, 60];
const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_WEBHOOK_EXPIRY_HOURS = 24;

// Cache for webhook settings
let cachedRetryIntervals: number[] = DEFAULT_RETRY_INTERVALS_MINUTES;
let cachedMaxAttempts: number = DEFAULT_MAX_ATTEMPTS;
let cachedExpiryHours: number = DEFAULT_WEBHOOK_EXPIRY_HOURS;
let settingsCacheTime: number = 0;
const SETTINGS_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

async function loadWebhookSettings(): Promise<void> {
  const now = Date.now();
  if ((now - settingsCacheTime) < SETTINGS_CACHE_TTL) {
    return;
  }
  
  try {
    const [intervalsSetting, maxAttemptsSetting, expirySetting] = await Promise.all([
      storage.getGlobalSetting("webhook_retry_intervals_minutes"),
      storage.getGlobalSetting("webhook_retry_max_attempts"),
      storage.getGlobalSetting("webhook_expiry_hours"),
    ]);
    
    if (Array.isArray(intervalsSetting?.value)) {
      cachedRetryIntervals = intervalsSetting.value;
    }
    if (typeof maxAttemptsSetting?.value === "number") {
      cachedMaxAttempts = maxAttemptsSetting.value;
    }
    if (typeof expirySetting?.value === "number") {
      cachedExpiryHours = expirySetting.value;
    }
    settingsCacheTime = now;
  } catch (error) {
    console.error("[WebhookRetry] Failed to load settings from database, using defaults:", error);
  }
}

function getRetryDelayMs(attemptNumber: number): number {
  const intervalMinutes = cachedRetryIntervals[attemptNumber - 1] || cachedRetryIntervals[cachedRetryIntervals.length - 1] || 60;
  return intervalMinutes * 60 * 1000;
}

function getMaxAttempts(): number {
  return cachedMaxAttempts;
}

function getExpiryHours(): number {
  return cachedExpiryHours;
}

const SCHEDULER_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

export class WebhookRetryService {
  private schedulerInterval: NodeJS.Timeout | null = null;
  private isProcessing = false;

  start(): void {
    if (this.schedulerInterval) {
      console.log("⚠️ [WebhookRetry] Scheduler already running");
      return;
    }

    console.log("🚀 [WebhookRetry] Starting webhook retry scheduler (runs every 5 minutes)");
    
    this.schedulerInterval = setInterval(() => {
      this.processRetryableWebhooks().catch(err => {
        console.error("❌ [WebhookRetry] Error in scheduled processing:", err);
      });
    }, SCHEDULER_INTERVAL_MS);

    this.processRetryableWebhooks().catch(err => {
      console.error("❌ [WebhookRetry] Error in initial processing:", err);
    });
  }

  stop(): void {
    if (this.schedulerInterval) {
      clearInterval(this.schedulerInterval);
      this.schedulerInterval = null;
      console.log("⏹️ [WebhookRetry] Scheduler stopped");
    }
  }

  async processRetryableWebhooks(): Promise<void> {
    if (this.isProcessing) {
      console.log("⏳ [WebhookRetry] Already processing, skipping this cycle");
      return;
    }

    this.isProcessing = true;

    try {
      // Load latest settings from database
      await loadWebhookSettings();
      
      await this.markExpired();

      const webhooks = await storage.getRetryableWebhooks();
      
      if (webhooks.length === 0) {
        return;
      }

      console.log(`📋 [WebhookRetry] Processing ${webhooks.length} retryable webhook(s)`);

      for (const webhook of webhooks) {
        try {
          await this.processWebhook(webhook);
        } catch (error: any) {
          console.error(`❌ [WebhookRetry] Error processing webhook ${webhook.id}:`, error);
        }
      }

      console.log(`✅ [WebhookRetry] Finished processing ${webhooks.length} webhook(s)`);
    } catch (error: any) {
      console.error("❌ [WebhookRetry] Error in processRetryableWebhooks:", error);
    } finally {
      this.isProcessing = false;
    }
  }

  async processWebhook(webhook: PaymentWebhookQueue): Promise<void> {
    const attemptCount = (webhook.attemptCount || 0) + 1;
    
    console.log(`🔄 [WebhookRetry] Processing webhook ${webhook.id} (${webhook.gateway}/${webhook.eventType}) - Attempt ${attemptCount}/${getMaxAttempts()}`);

    try {
      await storage.updateWebhookQueueItem(webhook.id, {
        status: "processing",
        lastAttemptAt: new Date(),
      });

      const result = await this.reprocessWebhookEvent(webhook);

      if (result.success) {
        await storage.updateWebhookQueueItem(webhook.id, {
          status: "completed",
          processedAt: new Date(),
          attemptCount,
        });
        console.log(`✅ [WebhookRetry] Successfully processed webhook ${webhook.id}`);
      } else {
        throw new Error(result.error || "Unknown error during reprocessing");
      }
    } catch (error: any) {
      const errorMessage = error.message || "Unknown error";
      const errorHistory = [...(webhook.errorHistory || []), {
        attempt: attemptCount,
        error: errorMessage,
        timestamp: new Date().toISOString(),
      }];

      if (attemptCount >= getMaxAttempts()) {
        await storage.updateWebhookQueueItem(webhook.id, {
          status: "failed",
          attemptCount,
          lastError: errorMessage,
          errorHistory,
        });
        console.log(`❌ [WebhookRetry] Webhook ${webhook.id} failed after ${getMaxAttempts()} attempts`);
      } else {
        const nextRetryAt = this.calculateNextRetry(attemptCount);
        await storage.updateWebhookQueueItem(webhook.id, {
          status: "pending",
          attemptCount,
          lastError: errorMessage,
          errorHistory,
          nextRetryAt,
        });
        console.log(`⏳ [WebhookRetry] Webhook ${webhook.id} will retry at ${nextRetryAt.toISOString()}`);
      }
    }
  }

  calculateNextRetry(attemptCount: number): Date {
    const delayMs = getRetryDelayMs(attemptCount);
    return new Date(Date.now() + delayMs);
  }

  async markExpired(): Promise<void> {
    try {
      const expiredWebhooks = await storage.getExpiredWebhooks();
      
      if (expiredWebhooks.length === 0) {
        return;
      }

      console.log(`⏰ [WebhookRetry] Marking ${expiredWebhooks.length} webhook(s) as expired`);

      for (const webhook of expiredWebhooks) {
        await storage.updateWebhookQueueItem(webhook.id, {
          status: "expired",
        });
      }
    } catch (error: any) {
      console.error("❌ [WebhookRetry] Error marking expired webhooks:", error);
    }
  }

  /**
   * Actually replays the original gateway event handler for a queued webhook, instead of just
   * logging and reporting success. Previously this function did nothing but return
   * `{ success: true }`, which meant every queued webhook (credits not applied, subscription
   * not synced, refund not recorded because the original request threw a transient error) got
   * marked "completed" after doing zero actual work -- silently dropping real money/account
   * state changes with no visible failure anywhere.
   *
   * Dynamic imports are used (rather than a static top-of-file import) because each gateway's
   * routes.ts already imports `queueFailedWebhook` from this file -- a static import back would
   * create a circular module dependency.
   */
  private async reprocessWebhookEvent(webhook: PaymentWebhookQueue): Promise<{ success: boolean; error?: string }> {
    try {
      console.log(`🔍 [WebhookRetry] Re-processing ${webhook.gateway} event: ${webhook.eventType}`);

      const payload: any = webhook.payload;
      let result: { success: boolean; [key: string]: any } | undefined;

      switch (webhook.gateway) {
        case "stripe": {
          const handlers = await import("../engines/payment/gateways/stripe/handlers");
          switch (webhook.eventType) {
            case "checkout.session.completed":
              result = await handlers.handleCheckoutSessionCompleted(payload);
              break;
            case "invoice.payment_succeeded":
              result = await handlers.handleInvoicePaymentSucceeded(payload);
              break;
            case "invoice.payment_failed":
              result = await handlers.handleInvoicePaymentFailed(payload);
              break;
            case "customer.subscription.deleted":
              result = await handlers.handleSubscriptionDeleted(payload);
              break;
            case "customer.subscription.updated":
              result = await handlers.handleSubscriptionUpdated(payload);
              break;
            case "charge.dispute.created":
              result = await handlers.handleChargeDispute(payload);
              break;
            case "charge.refunded":
              result = await handlers.handleChargeRefunded(payload);
              break;
            default:
              result = { success: true, action: "unhandled" };
          }
          break;
        }

        case "razorpay": {
          const handlers = await import("../engines/payment/gateways/razorpay/handlers");
          switch (webhook.eventType) {
            case "subscription.authenticated":
              result = await handlers.handleSubscriptionAuthenticated();
              break;
            case "subscription.activated":
              result = await handlers.handleSubscriptionActivated(payload.subscription?.entity, payload.payment?.entity);
              break;
            case "subscription.charged":
              result = await handlers.handleSubscriptionCharged(payload.subscription?.entity, payload.payment?.entity);
              break;
            case "subscription.pending":
              result = await handlers.handleSubscriptionPending(payload.subscription?.entity);
              break;
            case "subscription.halted":
              result = await handlers.handleSubscriptionHalted(payload.subscription?.entity);
              break;
            case "subscription.cancelled":
              result = await handlers.handleSubscriptionCancelled(payload.subscription?.entity);
              break;
            case "subscription.completed":
              result = await handlers.handleSubscriptionCompleted(payload.subscription?.entity);
              break;
            case "payment.captured":
              result = await handlers.handlePaymentCaptured(payload.payment?.entity);
              break;
            case "payment.failed":
              result = await handlers.handlePaymentFailed(payload.payment?.entity);
              break;
            case "refund.created":
              result = await handlers.handleRefundCreated(payload.refund?.entity, payload.payment?.entity);
              break;
            case "payment.dispute.created":
            case "payment.dispute.won":
            case "payment.dispute.lost":
              result = await handlers.handleDispute(payload.dispute?.entity, payload.payment?.entity);
              break;
            default:
              result = { success: true, action: "unhandled" };
          }
          break;
        }

        case "paystack": {
          const handlers = await import("../engines/payment/gateways/paystack/handlers");
          switch (webhook.eventType) {
            case "charge.success":
              result = await handlers.handleChargeSuccess(payload);
              break;
            case "subscription.create":
              result = await handlers.handleSubscriptionCreate(payload);
              break;
            case "subscription.disable":
              result = await handlers.handleSubscriptionDisable(payload);
              break;
            case "subscription.not_renew":
              result = await handlers.handleSubscriptionNotRenew(payload);
              break;
            case "invoice.create":
              result = await handlers.handleInvoiceCreate(payload);
              break;
            case "invoice.payment_failed":
              result = await handlers.handleInvoicePaymentFailed(payload);
              break;
            case "transfer.success":
              result = await handlers.handleTransferSuccess(payload);
              break;
            case "transfer.failed":
              result = await handlers.handleTransferFailed(payload);
              break;
            case "refund.processed":
              result = await handlers.handleRefundProcessed(payload);
              break;
            case "charge.dispute.create":
            case "charge.dispute.remind":
            case "charge.dispute.resolve":
              result = await handlers.handleChargeback(payload);
              break;
            case "paymentrequest.pending":
              result = await handlers.handlePaymentRequestPending(payload);
              break;
            case "paymentrequest.success":
              result = await handlers.handlePaymentRequestSuccess(payload);
              break;
            default:
              result = { success: true, action: "unhandled" };
          }
          break;
        }

        case "paypal": {
          const handlers = await import("../engines/payment/gateways/paypal/handlers");
          switch (webhook.eventType) {
            case "BILLING.SUBSCRIPTION.ACTIVATED": {
              const subscriptionId = payload?.id;
              result = subscriptionId
                ? await handlers.handleSubscriptionActivated(subscriptionId, payload)
                : { success: true, action: "missing_subscription_id" };
              break;
            }
            case "BILLING.SUBSCRIPTION.RENEWED":
            case "PAYMENT.SALE.COMPLETED": {
              const subscriptionId = payload?.billing_agreement_id || payload?.id;
              result = subscriptionId
                ? await handlers.handleSubscriptionRenewed(subscriptionId, payload)
                : { success: true, action: "missing_subscription_id" };
              break;
            }
            case "BILLING.SUBSCRIPTION.CANCELLED":
            case "BILLING.SUBSCRIPTION.EXPIRED": {
              const subscriptionId = payload?.id;
              result = subscriptionId
                ? await handlers.handleSubscriptionCancelled(subscriptionId)
                : { success: true, action: "missing_subscription_id" };
              break;
            }
            case "BILLING.SUBSCRIPTION.PAYMENT.FAILED": {
              const subscriptionId = payload?.id;
              result = subscriptionId
                ? await handlers.handlePaymentFailed(subscriptionId, payload)
                : { success: true, action: "missing_subscription_id" };
              break;
            }
            case "PAYMENT.CAPTURE.COMPLETED": {
              const captureId = payload?.id;
              result = captureId
                ? await handlers.handleCaptureCompleted(captureId, payload)
                : { success: true, action: "missing_capture_id" };
              break;
            }
            case "PAYMENT.CAPTURE.REFUNDED": {
              const captureId = payload?.id;
              result = captureId
                ? await handlers.handleCaptureRefunded(captureId, payload, webhook.eventId)
                : { success: true, action: "missing_capture_id" };
              break;
            }
            case "CUSTOMER.DISPUTE.CREATED": {
              const disputeId = payload?.dispute_id;
              result = disputeId
                ? await handlers.handleDisputeCreated(disputeId, payload)
                : { success: true, action: "missing_dispute_id" };
              break;
            }
            default:
              result = { success: true, action: "unhandled" };
          }
          break;
        }

        case "mercadopago": {
          const handlers = await import("../engines/payment/gateways/mercadopago/handlers");
          const service = await import("../engines/payment/gateways/mercadopago/service");
          switch (webhook.eventType) {
            case "payment": {
              const paymentId = payload?.id;
              if (!paymentId) {
                result = { success: true, action: "missing_payment_id" };
                break;
              }
              const payment = await service.fetchMercadoPagoPayment(paymentId);
              if (payment.status === "approved" && payment.external_reference) {
                result = await handlers.handlePaymentApproved(paymentId, payment.external_reference);
              } else if (payment.status === "refunded") {
                result = await handlers.handleRefundProcessed(paymentId, payment);
              } else {
                result = { success: true, action: "payment_not_actionable", status: payment.status };
              }
              break;
            }
            case "subscription_preapproval": {
              const preapprovalId = payload?.id;
              if (!preapprovalId) {
                result = { success: true, action: "missing_preapproval_id" };
                break;
              }
              const subscription = await service.fetchMercadoPagoSubscription(preapprovalId);
              if (subscription.status === "cancelled") {
                result = await handlers.handleSubscriptionCancelled(preapprovalId);
              } else if (subscription.status === "authorized") {
                result = await handlers.handleSubscriptionAuthorized(preapprovalId);
              } else if (subscription.status === "paused") {
                result = await handlers.handlePaymentFailed(preapprovalId);
              } else {
                result = { success: true, action: "subscription_not_actionable", status: subscription.status };
              }
              break;
            }
            case "chargebacks":
            case "claim": {
              const disputeId = payload?.id;
              const paymentId = payload?.payment_id;
              result = (disputeId && paymentId)
                ? await handlers.handleDisputeCreated(disputeId, paymentId, payload?.reason || "unknown")
                : { success: true, action: "missing_dispute_or_payment_id" };
              break;
            }
            default:
              result = { success: true, action: "unhandled" };
          }
          break;
        }

        default:
          return { success: false, error: `Unknown gateway: ${webhook.gateway}` };
      }

      if (result && result.success === false) {
        return { success: false, error: (result as any).error || "Handler reported failure" };
      }

      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }
}

export async function queueFailedWebhook(
  gateway: string,
  eventType: string,
  eventId: string,
  payload: any,
  error: string,
  userId?: string
): Promise<void> {
  try {
    const existingWebhook = await storage.getWebhookByEventId(gateway, eventId);
    if (existingWebhook) {
      console.log(`ℹ️ [WebhookRetry] Webhook with eventId ${eventId} already queued, skipping`);
      return;
    }

    // Load latest settings before queueing
    await loadWebhookSettings();
    const expiresAt = new Date(Date.now() + getExpiryHours() * 60 * 60 * 1000);

    const queueItem: InsertPaymentWebhookQueue = {
      gateway,
      eventType,
      eventId,
      payload,
      status: "pending",
      attemptCount: 0,
      maxAttempts: getMaxAttempts(),
      lastError: error,
      errorHistory: [{
        attempt: 0,
        error,
        timestamp: new Date().toISOString(),
      }],
      expiresAt,
      userId: userId || null,
    };

    await storage.createWebhookQueueItem(queueItem);
    console.log(`📥 [WebhookRetry] Queued failed ${gateway} webhook: ${eventType} (${eventId})`);
  } catch (queueError: any) {
    console.error(`❌ [WebhookRetry] Failed to queue webhook:`, queueError);
  }
}

export const webhookRetryService = new WebhookRetryService();
