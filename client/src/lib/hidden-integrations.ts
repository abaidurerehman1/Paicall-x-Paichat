/**
 * Integrations hidden from the app for now. They are still built and keep working behind the scenes (an existing
 * connection keeps syncing); only the screens stop offering them. To bring one back, remove its id from this list.
 */
export const HIDDEN_INTEGRATIONS: ReadonlySet<string> = new Set(["hostaway", "xero", "quickbooks"]);

/** The integration is offered in the app (not in HIDDEN_INTEGRATIONS). */
export const isIntegrationShown = (id: string) => !HIDDEN_INTEGRATIONS.has(id);
