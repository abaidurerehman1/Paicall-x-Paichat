/**
 * All providers available on this install. Add a new adapter here (one line).
 */
import type { IntegrationProvider } from "./types";
import { googleCalendar } from "./providers/google-calendar";
import { hostaway } from "./providers/hostaway";
import { microsoftCalendar } from "./providers/microsoft-calendar";
import { metaLeadAds } from "./providers/meta-lead-ads";
import { instagramLogin } from "./providers/instagram-login";
import { gmailMailbox, imapMailbox, microsoftMailbox } from "./providers/mail-providers";
import { hubspot } from "./providers/hubspot";
import { googleSheets, quickbooks, xero } from "./providers/accounting";
import { createTestProvider } from "./providers/test-provider";
import { airbnbSession } from "./providers/airbnb-session";
import { createTestBrowserProvider } from "./providers/test-browser-provider";

const providers: IntegrationProvider[] = [googleCalendar, microsoftCalendar, hostaway, metaLeadAds, instagramLogin, gmailMailbox, microsoftMailbox, imapMailbox, hubspot, xero, quickbooks, googleSheets, airbnbSession];

if (process.env.INTEGRATIONS_TEST_PROVIDER_URL && process.env.NODE_ENV !== "production") {
  providers.push(createTestProvider(process.env.INTEGRATIONS_TEST_PROVIDER_URL.replace(/\/+$/, "")));
}
if (process.env.BROWSER_TEST_PROVIDER_URL && process.env.NODE_ENV !== "production") {
  providers.push(createTestBrowserProvider(process.env.BROWSER_TEST_PROVIDER_URL.replace(/\/+$/, "")));
}

export function listProviders(): IntegrationProvider[] {
  return providers;
}

export function getProvider(id: string): IntegrationProvider | undefined {
  return providers.find((p) => p.id === id);
}
