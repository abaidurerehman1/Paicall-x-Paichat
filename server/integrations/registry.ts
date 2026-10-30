/**
 * All providers available on this install. Add a new adapter here (one line).
 */
import type { IntegrationProvider } from "./types";
import { googleCalendar } from "./providers/google-calendar";
import { createTestProvider } from "./providers/test-provider";

const providers: IntegrationProvider[] = [googleCalendar];

if (process.env.INTEGRATIONS_TEST_PROVIDER_URL && process.env.NODE_ENV !== "production") {
  providers.push(createTestProvider(process.env.INTEGRATIONS_TEST_PROVIDER_URL.replace(/\/+$/, "")));
}

export function listProviders(): IntegrationProvider[] {
  return providers;
}

export function getProvider(id: string): IntegrationProvider | undefined {
  return providers.find((p) => p.id === id);
}
