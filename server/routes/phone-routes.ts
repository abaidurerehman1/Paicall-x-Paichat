"use strict";

import { Router, Request, Response } from "express";
import { RouteContext, AuthRequest } from "./common";
import { eq, and, ne, isNull, sql } from "drizzle-orm";
import { phoneNumbers, plivoPhoneNumbers, creditTransactions, phoneNumberRentals } from "@shared/schema";

// Raised by a guard that has to run inside the purchase transaction. It carries the response the
// equivalent pre-flight check would have sent, so the handler can answer with the same 400/403 the
// caller expects instead of the generic 500 any other transaction failure produces.
class PhonePurchaseGuardError extends Error {
  constructor(
    public readonly status: number,
    public readonly payload: Record<string, unknown>,
  ) {
    super(typeof payload.error === "string" ? payload.error : "Phone number purchase blocked");
    this.name = "PhonePurchaseGuardError";
  }
}

export function createPhoneRoutes(ctx: RouteContext): Router {
  const router = Router();
  const { db, storage, authenticateToken, authenticateHybrid, requireRole, checkActiveMembership, strictRateLimiter, twilioService } = ctx;

  // Twilio Addresses - For regulatory compliance in countries like Australia, UK, Germany
  router.get("/api/twilio/addresses", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const { country } = req.query;
      const addresses = await twilioService.listAddresses(country as string);
      res.json(addresses);
    } catch (error: any) {
      console.error("List Twilio addresses error:", error);
      
      if (error.message?.includes("Authentication") || error.message?.includes("not connected") || error.status === 401) {
        return res.status(503).json({ 
          error: "Twilio credentials not configured", 
          message: "Please configure your Twilio credentials to view addresses."
        });
      }
      
      res.status(500).json({ error: "Failed to list addresses" });
    }
  });
  
  router.get("/api/twilio/address-requirements/:country", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const { country } = req.params;
      const isoCountry = country.toUpperCase();
      const reqs = await twilioService.getCountryRequirements(isoCountry);
      res.json({ 
        country: isoCountry,
        requirement: reqs.addressRequired,
        requiresAddress: reqs.addressRequired !== "none",
        requiresLocalAddress: reqs.addressRequired === "local",
        requiresBundle: reqs.bundleRequired,
        message: reqs.addressRequired === "none" 
          ? "No address required for this country"
          : reqs.addressRequired === "local"
            ? `An address within ${isoCountry} is required for phone number purchase`
            : "Any verified address is required for phone number purchase"
      });
    } catch (error: any) {
      console.error("Get address requirements error:", error);
      res.status(500).json({ error: "Failed to get address requirements" });
    }
  });

  // Phone Numbers routes
  router.get("/api/phone-numbers", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const userPhoneNumbers = await storage.getUserPhoneNumbers(req.userId!);
      
      const user = await storage.getUser(req.userId!);
      
      let allPhoneNumbers = [...userPhoneNumbers];
      if (user && user.planType === "free") {
        const systemPoolNumbers = await db
          .select()
          .from(phoneNumbers)
          .where(
            and(
              eq(phoneNumbers.isSystemPool, true),
              isNull(phoneNumbers.userId)
            )
          );
        allPhoneNumbers = [...allPhoneNumbers, ...systemPoolNumbers];
      }
      
      res.json(allPhoneNumbers);
    } catch (error: any) {
      console.error("Get phone numbers error:", error);
      res.status(500).json({ error: "Failed to get phone numbers" });
    }
  });

  router.get("/api/phone-numbers/search", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const { country, areaCode, postalCode, locality, region, contains } = req.query;
      
      // Country is required, but other filters are optional
      if (!country) {
        return res.status(400).json({ error: "Country is required" });
      }

      const availableNumbers = await twilioService.searchAvailableNumbers({
        country: (country as string),
        areaCode: areaCode as string,
        contains: contains as string,
        inPostalCode: postalCode as string,
        inLocality: locality as string,
        inRegion: region as string,
        limit: 20,
      });

      res.json(availableNumbers);
    } catch (error: any) {
      console.error("Search phone numbers error:", error);
      
      if (error.message?.includes("Authentication") || error.message?.includes("not connected") || error.status === 401) {
        return res.status(503).json({ 
          error: "Twilio credentials not configured", 
          message: "Please configure your Twilio credentials. Set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in your .env file, or configure via Admin Panel > Settings. Get your credentials from console.twilio.com"
        });
      }
      
      res.status(500).json({ error: "Failed to search phone numbers" });
    }
  });
  
  // Legacy route for backward compatibility
  router.get("/api/phone-numbers/search/:areaCode", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const { areaCode } = req.params;
      
      if (!areaCode || areaCode.length !== 3) {
        return res.status(400).json({ error: "Area code must be exactly 3 digits" });
      }

      const availableNumbers = await twilioService.searchAvailableNumbers({
        areaCode,
        limit: 20,
      });

      res.json(availableNumbers);
    } catch (error: any) {
      console.error("Search phone numbers error:", error);
      
      if (error.message?.includes("Authentication") || error.message?.includes("not connected") || error.status === 401) {
        return res.status(503).json({ 
          error: "Twilio credentials not configured", 
          message: "Please configure your Twilio credentials. Set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in your .env file, or configure via Admin Panel > Settings. Get your credentials from console.twilio.com"
        });
      }
      
      res.status(500).json({ error: "Failed to search phone numbers" });
    }
  });

  // The transaction guards below reject a losing racer only AFTER the number has been bought from
  // Twilio, and Twilio does not refund the one-time provisioning fee on release. Without a cap on
  // request rate, one account can still fire unbounded concurrent buys and burn that fee N times
  // for a single number it is entitled to. strictRateLimiter runs after authenticateToken so it
  // keys on `user:<id>` (same ordering as analytics-routes.ts) and cannot be evaded by rotating IPs.
  router.post("/api/phone-numbers/buy", authenticateToken, strictRateLimiter, checkActiveMembership(storage), async (req: AuthRequest, res: Response) => {
    try {
      const { phoneNumber, friendlyName, addressSid, bundleSid, country } = req.body;

      if (!phoneNumber) {
        return res.status(400).json({ error: "Phone number is required" });
      }

      const user = await storage.getUser(req.userId!);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }

      const { getUserPlanCapabilities } = await import("../services/membership-service");
      const capabilities = await getUserPlanCapabilities(req.userId!);
      if (!capabilities.canPurchaseNumbers) {
        return res.status(403).json({
          error: "Plan upgrade required",
          message: `Your ${capabilities.planDisplayName} plan does not allow purchasing phone numbers. Please upgrade to Pro to purchase your own phone numbers.`,
          upgradeRequired: true
        });
      }
      
      // KYC Verification Check for Twilio
      const twilioKycSetting = await storage.getGlobalSetting("twilio_kyc_required");
      const twilioKycRequired = twilioKycSetting?.value === true || twilioKycSetting?.value === "true";
      
      if (twilioKycRequired) {
        const { KycService } = await import("../engines/kyc/services/kyc.service");
        const kycStatus = await KycService.getUserKycStatus(req.userId!);
        
        if (kycStatus.status !== "approved") {
          return res.status(403).json({
            error: "KYC verification required",
            message: "You must complete KYC verification before purchasing Twilio phone numbers. Please upload your documents in Settings.",
            kycRequired: true,
            kycStatus: kycStatus.status
          });
        }
      }
      
      const effectiveLimits = await storage.getUserEffectiveLimits(req.userId!);
      // The plan cap covers phone numbers of every provider, so it has to count both tables. The
      // Plivo purchase route counts the pair; when this route counted only the Twilio table the cap
      // came apart if you bought in the right order — buy N Plivo numbers first (each seeing a
      // combined count under the cap), then buy N Twilio numbers here (each seeing zero Twilio
      // rows), landing 2N numbers under a cap of N.
      const [twilioPhoneCount] = await db
        .select({ count: sql<number>`count(*)` })
        .from(phoneNumbers)
        .where(eq(phoneNumbers.userId, req.userId!));
      const [plivoPhoneCount] = await db
        .select({ count: sql<number>`count(*)` })
        .from(plivoPhoneNumbers)
        .where(
          and(
            eq(plivoPhoneNumbers.userId, req.userId!),
            ne(plivoPhoneNumbers.status, "released")
          )
        );

      const phoneCount = Number(twilioPhoneCount?.count || 0) + Number(plivoPhoneCount?.count || 0);
      const maxPhoneNumbers = typeof effectiveLimits.maxPhoneNumbers === "number" ? effectiveLimits.maxPhoneNumbers : 0;
      // Skip limit check if explicitly unlimited (999 or -1)
      if (maxPhoneNumbers !== 999 && maxPhoneNumbers !== -1 && phoneCount >= maxPhoneNumbers) {
        return res.status(403).json({ 
          error: "Phone number limit reached", 
          message: `You have reached your maximum of ${maxPhoneNumbers} phone numbers. Please upgrade your plan or release existing numbers.`,
          limit: maxPhoneNumbers,
          current: phoneCount
        });
      }

      const phoneNumberCostSetting = await storage.getGlobalSetting("phone_number_monthly_credits");
      const monthlyCredits = (phoneNumberCostSetting?.value as number) || 50;

      if (process.env.NODE_ENV !== "development") {
        if ((user.credits || 0) < monthlyCredits) {
          return res.status(400).json({ 
            error: `Insufficient credits. Phone number rental requires ${monthlyCredits} credits per month. You have ${user.credits || 0} credits.` 
          });
        }
      }

      // Server-side validation for address requirements (regulatory compliance)
      // Use country from request (preferred) or detect from phone number prefix as fallback
      let phoneCountry = country?.toUpperCase() || null;
      
      // Fallback: detect from phone number prefix if country not provided
      if (!phoneCountry) {
        const prefixMap: Record<string, string> = {
          "+61": "AU", "+44": "GB", "+49": "DE", "+33": "FR", "+39": "IT",
          "+34": "ES", "+31": "NL", "+32": "BE", "+43": "AT", "+41": "CH",
          "+353": "IE", "+351": "PT", "+48": "PL", "+46": "SE", "+47": "NO",
          "+45": "DK", "+358": "FI", "+64": "NZ", "+65": "SG", "+81": "JP", "+82": "KR",
          "+27": "ZA", "+55": "BR", "+52": "MX", "+30": "GR", "+36": "HU",
          "+359": "BG", "+352": "LU"
        };
        
        // Check longer prefixes first (e.g., +353 before +3)
        const sortedPrefixes = Object.keys(prefixMap).sort((a, b) => b.length - a.length);
        for (const prefix of sortedPrefixes) {
          if (phoneNumber.startsWith(prefix)) {
            phoneCountry = prefixMap[prefix];
            break;
          }
        }
        
        if (!phoneCountry) {
          console.log(`[Phone Purchase] Could not determine country for number: ${phoneNumber.substring(0, 5)}***. Address requirement check skipped.`);
        }
      }
      
      // Dynamically fetch country requirements from Twilio's Regulations API (cached 24h)
      // Single call determines both bundle and address requirements for any country
      let effectiveBundleSid = bundleSid;
      let effectiveAddressSid = addressSid;

      if (phoneCountry) {
        const countryReqs = await twilioService.getCountryRequirements(phoneCountry);
        console.log(`[Phone Purchase] Requirements for ${phoneCountry}: bundle=${countryReqs.bundleRequired}, address=${countryReqs.addressRequired}`);

        // Check regulatory bundle FIRST (harder blocker — requires admin action, 1-3 days approval)
        if (countryReqs.bundleRequired && !effectiveBundleSid) {
          console.log(`[Phone Purchase] Country ${phoneCountry} requires regulatory bundle, checking Twilio...`);
          const approvedBundle = await twilioService.getApprovedBundleForCountry(phoneCountry);

          if (approvedBundle) {
            effectiveBundleSid = approvedBundle.bundleSid;
            console.log(`[Phone Purchase] Auto-attached approved bundle: ${approvedBundle.friendlyName} (${approvedBundle.bundleSid})`);
          } else {
            return res.status(400).json({
              error: "Regulatory bundle required",
              message: `Phone numbers in ${phoneCountry} require a Twilio Regulatory Bundle that must be approved before purchase. Please contact your administrator to set up regulatory compliance for ${phoneCountry}.`,
              bundleRequired: true,
              country: phoneCountry,
              contactAdmin: true
            });
          }
        }

        // Then check address requirement (user can resolve this themselves via Settings)
        if (countryReqs.addressRequired !== "none") {
          if (effectiveBundleSid) {
            // Bundle is present — but Twilio still requires addressSid for some countries (e.g. UK).
            // The address must come from INSIDE the bundle (not a standalone account address).
            // getBundleAddressSid scans bundle item assignments and returns the address SID found there.
            const bundleAddress = await twilioService.getBundleAddressSid(effectiveBundleSid, phoneCountry);
            if (bundleAddress) {
              effectiveAddressSid = bundleAddress;
              console.log(`[Phone Purchase] Found address inside bundle for ${phoneCountry}: ${bundleAddress.substring(0, 8)}...`);
            } else {
              console.log(`[Phone Purchase] Bundle present for ${phoneCountry} — no address found inside bundle items, proceeding without addressSid`);
            }
          } else if (!effectiveAddressSid) {
            // No bundle — fall back to user's own saved verified address
            const { userAddresses } = await import("@shared/schema");
            const { eq, and } = await import("drizzle-orm");

            let userAddressList;
            if (countryReqs.addressRequired === "local") {
              userAddressList = await db.select()
                .from(userAddresses)
                .where(and(
                  eq(userAddresses.userId, req.userId!),
                  eq(userAddresses.isoCountry, phoneCountry),
                  eq(userAddresses.status, "verified")
                ));
            } else {
              userAddressList = await db.select()
                .from(userAddresses)
                .where(and(
                  eq(userAddresses.userId, req.userId!),
                  eq(userAddresses.status, "verified")
                ));
            }

            if (userAddressList.length > 0 && userAddressList[0].twilioAddressSid) {
              effectiveAddressSid = userAddressList[0].twilioAddressSid;
              console.log(`[Phone Purchase] Using user's verified address: ${userAddressList[0].customerName} for ${phoneCountry}`);
            } else {
              return res.status(400).json({
                error: "Address required",
                message: countryReqs.addressRequired === "local"
                  ? `Phone numbers in ${phoneCountry} require a verified local address. Please add an address for ${phoneCountry} in Settings → Addresses.`
                  : `Phone numbers in ${phoneCountry} require a verified address. Please add an address in Settings → Addresses.`,
                addressRequired: true,
                requiresLocalAddress: countryReqs.addressRequired === "local",
                country: phoneCountry,
                redirectToSettings: true
              });
            }
          }
        }
      }

      // Attempt phone number purchase
      let twilioNumber;
      try {
        twilioNumber = await twilioService.buyPhoneNumber({
          phoneNumber,
          friendlyName,
          addressSid: effectiveAddressSid,
          bundleSid: effectiveBundleSid,
        });
      } catch (buyError: any) {
        // Handle error 21649: Bundle required but not provided
        if (buyError.code === 21649 && !effectiveBundleSid && phoneCountry) {
          console.log(`[Phone Purchase] Twilio requires bundle for ${phoneCountry} (not in known list), attempting auto-fetch...`);
          const approvedBundle = await twilioService.getApprovedBundleForCountry(phoneCountry);

          if (approvedBundle) {
            console.log(`[Phone Purchase] Found bundle, retrying purchase with: ${approvedBundle.bundleSid}`);
            twilioNumber = await twilioService.buyPhoneNumber({
              phoneNumber,
              friendlyName,
              addressSid: effectiveAddressSid,
              bundleSid: approvedBundle.bundleSid,
            });
          } else {
            return res.status(400).json({
              error: "Regulatory bundle required",
              message: `Phone numbers in ${phoneCountry} require a Twilio Regulatory Bundle that must be approved before purchase. Please contact your administrator to set up regulatory compliance for ${phoneCountry}.`,
              bundleRequired: true,
              country: phoneCountry,
              contactAdmin: true
            });
          }
        // Handle address-required errors (21615, 21617, 21631, or message containing 'Address')
        // This catches cases where the dynamic API didn't detect address requirements
        // but Twilio still requires one (varies by account configuration)
        } else if (
          (buyError.code === 21615 || buyError.code === 21617 || buyError.code === 21631 ||
           (buyError.message && buyError.message.includes("Address"))) &&
          !effectiveAddressSid && !effectiveBundleSid && phoneCountry
        ) {
          console.log(`[Phone Purchase] Twilio requires address for ${phoneCountry} (error ${buyError.code}), returning friendly error`);
          return res.status(400).json({
            error: "Address required",
            message: `Phone numbers in ${phoneCountry} require a verified address. Please add an address in Settings → Addresses before purchasing.`,
            addressRequired: true,
            country: phoneCountry,
            redirectToSettings: true
          });
        } else if (
          typeof buyError?.message === "string" &&
          (/restricted/i.test(buyError.message) && /provision|long code|phone number/i.test(buyError.message))
        ) {
          // Twilio account-level block: trial limits, account review, fraud hold, or regional rules
          console.error(`[Phone Purchase] Twilio restriction:`, buyError.code, buyError.message);
          return res.status(403).json({
            error: "Twilio account restriction",
            message:
              `${buyError.message} — This comes from your Twilio account, not this app. Common fixes: upgrade from Trial in Twilio Console, complete account / business verification, resolve any Trust & Safety notices, or contact Twilio Support. For US SMS, A2P 10DLC registration may be required.`,
            twilioRestricted: true,
            twilioCode: buyError.code,
          });
        } else {
          throw buyError;
        }
      }
      
      const pricing = await twilioService.getPhoneNumberPricing(phoneNumber);
      
      const { ElevenLabsPoolService } = await import("../services/elevenlabs-pool");
      const elevenLabsResolved = await ElevenLabsPoolService.resolveApiKeyForAgentCreation(req.userId!);

      if (!elevenLabsResolved) {
        try {
          await twilioService.releasePhoneNumber(twilioNumber.sid);
        } catch (releaseError: any) {
          console.error("Failed to release Twilio number after credential error:", releaseError);
        }
        return res.status(500).json({
          error:
            "No ElevenLabs API key available. Set ELEVENLABS_API_KEY, add elevenlabs_api_key in Admin → Settings, or add a key to the ElevenLabs pool.",
          code: "ELEVENLABS_NO_KEY",
        });
      }
      console.log(
        `📞 [ElevenLabs] Using ${elevenLabsResolved.credentialId ? `pool credential ${elevenLabsResolved.credentialId}` : "ELEVENLABS_API_KEY / global key"} for phone purchase`,
      );
      
      let dbPhoneNumber;
      
      if (process.env.NODE_ENV !== "development") {
        try {
          await db.transaction(async (tx) => {
            // The plan-cap and balance checks above run before the Twilio purchase, so two buys
            // fired concurrently on the same account both read the pre-purchase state, both pass,
            // and both debit unconditionally — the tenant ends up over its number cap with a
            // negative balance, still billed monthly by Twilio. Re-check both here under an
            // advisory lock on the user (same idiom as credit-service) and debit conditionally;
            // throwing rolls the transaction back and the catch below releases the fresh number.
            await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${req.userId!}))`);

            if (maxPhoneNumbers !== 999 && maxPhoneNumbers !== -1) {
              const lockedPhoneCount = await tx
                .select({ count: sql<number>`count(*)` })
                .from(phoneNumbers)
                .where(eq(phoneNumbers.userId, req.userId!));
              const ownedPhoneCount = Number(lockedPhoneCount[0]?.count || 0);

              if (ownedPhoneCount >= maxPhoneNumbers) {
                throw new PhonePurchaseGuardError(403, {
                  error: "Phone number limit reached",
                  message: `You have reached your maximum of ${maxPhoneNumbers} phone numbers. Please upgrade your plan or release existing numbers.`,
                  limit: maxPhoneNumbers,
                  current: ownedPhoneCount,
                });
              }
            }

            await tx.insert(creditTransactions).values({
              userId: req.userId!,
              type: "debit",
              amount: monthlyCredits,
              description: `Phone number rental: ${twilioNumber.phoneNumber}`,
            });

            // Guarded so a call being billed concurrently (credit-service holds a different lock
            // key) can't drop the balance below the cost between the check and the debit.
            const debitResult = await tx.execute(sql`
              UPDATE users
              SET credits = COALESCE(credits, 0) - ${monthlyCredits}
              WHERE id = ${req.userId!} AND COALESCE(credits, 0) >= ${monthlyCredits}
              RETURNING id
            `);

            if (debitResult.rows.length === 0) {
              const balanceResult = await tx.execute(sql`
                SELECT COALESCE(credits, 0) AS credits FROM users WHERE id = ${req.userId!}
              `);
              const currentCredits = Number(balanceResult.rows?.[0]?.credits ?? 0);
              throw new PhonePurchaseGuardError(400, {
                error: `Insufficient credits. Phone number rental requires ${monthlyCredits} credits per month. You have ${currentCredits} credits.`,
              });
            }

            const nextBillingDate = new Date();
            nextBillingDate.setDate(nextBillingDate.getDate() + 30);

            const [phoneNumberRecord] = await tx.insert(phoneNumbers).values({
              userId: req.userId!,
              phoneNumber: twilioNumber.phoneNumber,
              twilioSid: twilioNumber.sid,
              friendlyName: twilioNumber.friendlyName,
              country: phoneCountry || "US",
              capabilities: twilioNumber.capabilities,
              status: "active",
              purchasePrice: pricing.purchasePrice,
              monthlyPrice: pricing.monthlyPrice,
              monthlyCredits: monthlyCredits,
              nextBillingDate: nextBillingDate,
              elevenLabsCredentialId: elevenLabsResolved.credentialId,
            }).returning();

            dbPhoneNumber = phoneNumberRecord;

            await tx.insert(phoneNumberRentals).values({
              phoneNumberId: phoneNumberRecord.id,
              userId: req.userId!,
              creditsCharged: monthlyCredits,
              status: "success",
            });
          });
        } catch (dbError: any) {
          console.error("Database transaction failed after Twilio purchase, releasing number:", {
            phoneNumber: twilioNumber.phoneNumber,
            sid: twilioNumber.sid,
            userId: req.userId,
            error: dbError.message
          });
          
          try {
            await twilioService.releasePhoneNumber(twilioNumber.sid);
            console.log("Successfully released orphaned Twilio number:", twilioNumber.sid);
          } catch (releaseError: any) {
            console.error("CRITICAL: Failed to release Twilio number after DB failure:", {
              phoneNumber: twilioNumber.phoneNumber,
              sid: twilioNumber.sid,
              userId: req.userId,
              originalError: dbError.message,
              releaseError: releaseError.message
            });
          }
          
          throw dbError;
        }
      } else {
        const nextBillingDate = new Date();
        nextBillingDate.setDate(nextBillingDate.getDate() + 30);

        const [devPhoneNumber] = await db.insert(phoneNumbers).values({
          userId: req.userId!,
          phoneNumber: twilioNumber.phoneNumber,
          twilioSid: twilioNumber.sid,
          friendlyName: twilioNumber.friendlyName,
          country: phoneCountry || "US",
          capabilities: twilioNumber.capabilities,
          status: "active",
          purchasePrice: pricing.purchasePrice,
          monthlyPrice: pricing.monthlyPrice,
          monthlyCredits: monthlyCredits,
          nextBillingDate: nextBillingDate,
          elevenLabsCredentialId: elevenLabsResolved.credentialId,
        }).returning();
        
        dbPhoneNumber = devPhoneNumber;
      }
      
      let elevenLabsPhoneNumberId: string | null = null;
      if (dbPhoneNumber) {
        try {
          console.log(`📞 [ElevenLabs Sync] Syncing phone number to ElevenLabs: ${twilioNumber.phoneNumber}`);
          
          const { ElevenLabsService } = await import("../services/elevenlabs");
          const elevenLabsService = new ElevenLabsService(elevenLabsResolved.apiKey);
          
          const { getTwilioAccountSid, getTwilioAuthToken } = await import("../services/twilio-connector");
          const twilioAccountSid = await getTwilioAccountSid();
          const twilioAuthToken = await getTwilioAuthToken();
          
          const elevenLabsResult = await elevenLabsService.syncPhoneNumberToElevenLabs({
            phoneNumber: twilioNumber.phoneNumber,
            twilioAccountSid,
            twilioAuthToken,
            label: friendlyName || twilioNumber.phoneNumber,
          });
          
          elevenLabsPhoneNumberId = elevenLabsResult.phone_number_id;
          console.log(`✅ [ElevenLabs Sync] Phone number synced successfully: ${elevenLabsPhoneNumberId}`);
          
          try {
            await db.update(phoneNumbers)
              .set({ 
                elevenLabsPhoneNumberId: elevenLabsPhoneNumberId,
                elevenLabsCredentialId: elevenLabsResolved.credentialId,
              })
              .where(eq(phoneNumbers.id, dbPhoneNumber.id));
            
            console.log(`✅ [ElevenLabs Sync] Phone number record updated with ElevenLabs ID and credential`);
            
            dbPhoneNumber.elevenLabsPhoneNumberId = elevenLabsPhoneNumberId;
            dbPhoneNumber.elevenLabsCredentialId = elevenLabsResolved.credentialId;
          } catch (dbUpdateError: any) {
            console.error("❌ [ElevenLabs Sync] Database update failed after ElevenLabs sync - cleaning up");
            
            try {
              await elevenLabsService.deletePhoneNumber(elevenLabsPhoneNumberId);
              console.log(`✅ [Rollback] Deleted ElevenLabs phone number: ${elevenLabsPhoneNumberId}`);
            } catch (deleteError: any) {
              console.error("❌ [Rollback] Failed to delete ElevenLabs phone number:", deleteError);
            }
            
            throw dbUpdateError;
          }
          
        } catch (elevenLabsError: any) {
          console.error("⚠️  [ElevenLabs Sync] Failed to sync phone number to ElevenLabs:", elevenLabsError);
          console.error("⚠️  [ElevenLabs Sync] Phone number purchased successfully but ElevenLabs sync failed");
          
          try {
            if (process.env.NODE_ENV !== "development") {
              await db.transaction(async (tx) => {
                await tx.insert(creditTransactions).values({
                  userId: req.userId!,
                  type: "credit",
                  amount: monthlyCredits,
                  description: `Refund: Phone number purchase rollback (${twilioNumber.phoneNumber})`,
                });
                
                await tx.execute(sql`
                  UPDATE users 
                  SET credits = COALESCE(credits, 0) + ${monthlyCredits}
                  WHERE id = ${req.userId!}
                `);
                
                console.log(`✅ [Rollback] Restored ${monthlyCredits} credits to user`);
              });
            }
            
            await db.delete(phoneNumbers).where(eq(phoneNumbers.id, dbPhoneNumber.id));
            console.log("✅ [Rollback] Deleted phone number from database");
            
            await twilioService.releasePhoneNumber(twilioNumber.sid);
            console.log("✅ [Rollback] Released Twilio phone number");
            
            console.log("✅ [Rollback] Complete rollback successful - all state restored consistently");
            throw new Error("Failed to sync phone number to ElevenLabs. Purchase fully rolled back.");
          } catch (rollbackError: any) {
            console.error("❌ [CRITICAL ROLLBACK FAILURE] Rollback failed after ElevenLabs sync failure:", rollbackError);
            console.error("❌ [CRITICAL] Manual intervention required - database and billing may be inconsistent");
            console.error("❌ [CRITICAL] User ID:", req.userId);
            console.error("❌ [CRITICAL] Phone Number:", twilioNumber.phoneNumber);
            console.error("❌ [CRITICAL] Twilio SID:", twilioNumber.sid);
            throw elevenLabsError;
          }
        }
      }

      res.json(dbPhoneNumber);
    } catch (error: any) {
      console.error("Buy phone number error:", error);

      // A guard that only fires inside the transaction (cap / balance re-checked under the lock)
      // is a client error, not a server failure — the number was already released above.
      if (error instanceof PhonePurchaseGuardError) {
        return res.status(error.status).json(error.payload);
      }

      if (error.message?.includes("Authentication") || error.message?.includes("not connected") || error.status === 401) {
        return res.status(503).json({ 
          error: "Twilio credentials not configured", 
          message: "Please configure your Twilio credentials. Set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in your .env file, or configure via Admin Panel > Settings. Get your credentials from console.twilio.com"
        });
      }

      const detail =
        typeof error?.message === "string" && error.message.trim()
          ? error.message.trim()
          : undefined;
      res.status(500).json({
        error: detail || "Failed to buy phone number",
        message: detail,
      });
    }
  });

  router.delete("/api/phone-numbers/:id", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const phoneNumber = await storage.getPhoneNumber(req.params.id);
      if (!phoneNumber || phoneNumber.userId !== req.userId) {
        return res.status(404).json({ error: "Phone number not found" });
      }

      if (phoneNumber.elevenLabsPhoneNumberId) {
        try {
          console.log(`📞 [ElevenLabs Delete] Deleting phone number from ElevenLabs: ${phoneNumber.elevenLabsPhoneNumberId}`);
          
          const { ElevenLabsPoolService } = await import("../services/elevenlabs-pool");

          let credential = null;
          if (phoneNumber.elevenLabsCredentialId) {
            credential = await ElevenLabsPoolService.getCredentialById(phoneNumber.elevenLabsCredentialId);
          }

          if (!credential) {
            console.warn(`⚠️  [ElevenLabs Delete] Phone number has no usable elevenLabsCredentialId, falling back to an arbitrary agent's credential`);
            const userAgents = await storage.getUserAgents(req.userId!);
            if (userAgents.length > 0 && userAgents[0].elevenLabsCredentialId) {
              credential = await ElevenLabsPoolService.getCredentialById(userAgents[0].elevenLabsCredentialId);
            }
          }

          if (credential) {
            const { ElevenLabsService } = await import("../services/elevenlabs");
            const elevenLabsService = new ElevenLabsService(credential.apiKey);
            await elevenLabsService.deletePhoneNumber(phoneNumber.elevenLabsPhoneNumberId);
            console.log(`✅ [ElevenLabs Delete] Phone number deleted from ElevenLabs successfully`);
          }
        } catch (elevenLabsError: any) {
          console.error("⚠️  [ElevenLabs Delete] Failed to delete from ElevenLabs:", elevenLabsError);
        }
      }

      try {
        await twilioService.releasePhoneNumber(phoneNumber.twilioSid);
      } catch (twilioError: any) {
        console.error("Failed to release from Twilio:", twilioError);
      }

      await storage.deletePhoneNumber(req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      console.error("Delete phone number error:", error);
      res.status(500).json({ error: "Failed to delete phone number" });
    }
  });

  // Admin Phone Numbers routes
  router.get("/api/admin/phone-numbers/search/:areaCode", authenticateToken, requireRole("admin"), async (req: AuthRequest, res: Response) => {
    try {
      const { areaCode } = req.params;
      
      if (!areaCode || areaCode.length !== 3) {
        return res.status(400).json({ error: "Area code must be exactly 3 digits" });
      }

      const availableNumbers = await twilioService.searchAvailableNumbers({
        areaCode,
        limit: 20,
      });

      res.json(availableNumbers);
    } catch (error: any) {
      console.error("Search numbers error:", error);
      res.status(500).json({ error: "Failed to search numbers" });
    }
  });

  router.post("/api/admin/phone-numbers/buy-system", authenticateToken, requireRole("admin"), async (req: AuthRequest, res: Response) => {
    try {
      const { phoneNumber, friendlyName } = req.body;

      if (!phoneNumber) {
        return res.status(400).json({ error: "Phone number is required" });
      }

      const twilioNumber = await twilioService.buyPhoneNumber(
        phoneNumber,
        friendlyName || "System Pool Number"
      );

      const pricing = await twilioService.getPhoneNumberPricing(phoneNumber);

      const countryPrefixMap: Record<string, string> = {
        "+61": "AU", "+44": "GB", "+49": "DE", "+33": "FR", "+39": "IT",
        "+34": "ES", "+31": "NL", "+32": "BE", "+43": "AT", "+41": "CH",
        "+353": "IE", "+351": "PT", "+48": "PL", "+46": "SE", "+47": "NO",
        "+45": "DK", "+358": "FI", "+64": "NZ", "+65": "SG", "+81": "JP", "+82": "KR",
        "+27": "ZA", "+55": "BR", "+52": "MX", "+30": "GR", "+36": "HU",
        "+359": "BG", "+352": "LU"
      };
      let detectedCountry = "US";
      const sortedPrefixes = Object.keys(countryPrefixMap).sort((a, b) => b.length - a.length);
      for (const prefix of sortedPrefixes) {
        if (twilioNumber.phoneNumber.startsWith(prefix)) {
          detectedCountry = countryPrefixMap[prefix];
          break;
        }
      }

      await storage.createPhoneNumber({
        userId: null,
        phoneNumber: twilioNumber.phoneNumber,
        twilioSid: twilioNumber.sid,
        friendlyName: twilioNumber.friendlyName,
        country: detectedCountry,
        capabilities: twilioNumber.capabilities,
        status: "active",
        isSystemPool: true,
        purchasePrice: pricing.purchasePrice,
        monthlyPrice: pricing.monthlyPrice,
        monthlyCredits: null,
        nextBillingDate: null,
      });

      res.json({ 
        success: true, 
        message: "System number added successfully",
        phoneNumber: twilioNumber.phoneNumber 
      });
    } catch (error: any) {
      console.error("Buy system number error:", error);
      
      if (error.message?.includes("Authentication") || error.message?.includes("not connected") || error.status === 401) {
        return res.status(503).json({ 
          error: "Twilio credentials not configured", 
          message: "Please configure your Twilio credentials. Set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in your .env file, or configure via Admin Panel > Settings. Get your credentials from console.twilio.com"
        });
      }
      
      res.status(500).json({ error: "Failed to add system number" });
    }
  });

  return router;
}
