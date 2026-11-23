/**
 * The CRM board's first column: leads not categorised yet (ai_category NULL), e.g. from email, Messenger or lead
 * ads before a call or qualification has placed them. A column, not a category: a lead moved there has none.
 * Kept apart from shared/schema.ts so the browser can use it without the database schema.
 */
export const NEW_LEADS_COLUMN = "new" as const;
export const NEW_LEADS_LABEL = "New";
export const NEW_LEADS_COLOR = "#64748B";
