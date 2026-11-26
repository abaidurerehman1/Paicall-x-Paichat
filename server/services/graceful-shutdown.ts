"use strict";
import { Server } from "http";
import { CampaignScheduler } from "./campaign-scheduler";
import { stopPhoneBillingCron } from "./phone-billing-cron";
import { pool } from "../db";

/**
 * Graceful Shutdown Service
 * 
 * Handles clean application shutdown by:
 * 1. Stopping background schedulers and cron jobs
 * 2. Closing HTTP server (stop accepting new connections)
 * 3. Draining existing connections
 * 4. Closing database pool
 * 
 * This ensures data integrity and proper resource cleanup.
 */

let isShuttingDown = false;
let httpServer: Server | null = null;

/**
 * Register the HTTP server for graceful shutdown
 */
export function registerServer(server: Server): void {
  httpServer = server;
}

/**
 * Perform graceful shutdown
 * @param signal - The signal that triggered shutdown (SIGTERM, SIGINT, etc.)
 * @param exitCode - Exit code to use (default 0)
 */
export async function gracefulShutdown(signal: string, exitCode: number = 0): Promise<void> {
  if (isShuttingDown) {
    console.log(`⚠️ [Shutdown] Already shutting down, ignoring ${signal}`);
    return;
  }

  isShuttingDown = true;
  console.log(`\n🛑 [Shutdown] Received ${signal}, starting graceful shutdown...`);

  const shutdownStart = Date.now();
  const SHUTDOWN_TIMEOUT = 10000; // 10 seconds max

  try {
    // Step 1: Stop accepting new requests
    if (httpServer) {
      console.log("   [1/4] Closing HTTP server (no new connections)...");
      await new Promise<void>((resolve) => {
        httpServer!.close(() => {
          console.log("   ✓ HTTP server closed");
          resolve();
        });
        
        // Force close after timeout
        setTimeout(() => {
          console.log("   ⚠️ HTTP server close timed out, forcing...");
          resolve();
        }, 5000);
      });
    }

    // Step 2: Stop background schedulers
    console.log("   [2/4] Stopping background schedulers...");
    CampaignScheduler.stopBackgroundScheduler();
    stopPhoneBillingCron();
    // Browser sign-in windows and session checks (integrations/browser): close the server's Chrome with them.
    await import("../integrations/browser/live-login").then((m) => m.closeAllLiveLogins()).catch(() => {});
    await import("../integrations/providers/airbnb-live").then((m) => m.stopAirbnbLiveWatch()).catch(() => {});
    await import("../integrations/browser/chrome").then((m) => m.closeBrowser()).catch(() => {});
    console.log("   ✓ Schedulers stopped");

    // Step 3: Wait for pending operations (brief delay)
    console.log("   [3/4] Draining pending operations...");
    await new Promise(resolve => setTimeout(resolve, 1000));
    console.log("   ✓ Operations drained");

    // Step 4: Close database pool
    console.log("   [4/4] Closing database connections...");
    try {
      await pool.end();
      console.log("   ✓ Database pool closed");
    } catch (dbError: any) {
      console.log(`   ⚠️ Database close warning: ${dbError.message}`);
    }

    const shutdownDuration = Date.now() - shutdownStart;
    console.log(`✅ [Shutdown] Graceful shutdown completed in ${shutdownDuration}ms`);
    
    // Signal PM2 that we're ready to die
    process.exit(exitCode);

  } catch (error: any) {
    console.error(`❌ [Shutdown] Error during graceful shutdown:`, error);
    process.exit(1);
  }
}

/**
 * PLT-13: store a crash in Admin → Monitoring before the process exits. Waits at most 2 s, so a
 * database that is down cannot hold up the restart.
 */
async function recordFatal(reason: unknown, kind: string): Promise<void> {
  try {
    const { recordError } = await import("../observability/errors");
    const err = reason instanceof Error ? reason : new Error(String(reason));
    await Promise.race([
      recordError({ source: "server", message: `[${kind}] ${err.message}`, stack: err.stack, context: { fatal: true } }),
      new Promise((resolve) => setTimeout(resolve, 2000)),
    ]);
  } catch {
    // never let monitoring stop the shutdown
  }
}

/**
 * Setup global error handlers and shutdown signals
 */
export function setupGlobalHandlers(): void {
  // Handle uncaught exceptions
  process.on("uncaughtException", (error: Error) => {
    console.error("💥 [FATAL] Uncaught Exception:", error.message);
    console.error(error.stack);
    void recordFatal(error, "uncaughtException").finally(() => gracefulShutdown("uncaughtException", 1));
  });

  // Handle unhandled promise rejections
  process.on("unhandledRejection", (reason: any, promise: Promise<any>) => {
    console.error("💥 [FATAL] Unhandled Promise Rejection:", reason);
    if (reason instanceof Error) {
      console.error(reason.stack);
    }
    void recordFatal(reason, "unhandledRejection").finally(() => gracefulShutdown("unhandledRejection", 1));
  });

  // Handle termination signals
  process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
  process.on("SIGINT", () => gracefulShutdown("SIGINT"));

  // PM2 graceful reload signal
  process.on("SIGUSR2", () => {
    console.log("📡 [PM2] Received SIGUSR2 (graceful reload)");
    gracefulShutdown("SIGUSR2");
  });

  console.log("🛡️ [Process] Global error handlers and shutdown signals registered");
}

/**
 * Signal PM2 that the process is ready to receive connections
 * Call this after the server is fully initialized
 */
export function signalReady(): void {
  if (process.send) {
    process.send("ready");
    console.log("📡 [PM2] Signaled ready to process manager");
  }
}
