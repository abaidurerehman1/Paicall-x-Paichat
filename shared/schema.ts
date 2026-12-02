import { sql } from "drizzle-orm";
import { pgTable, text, varchar, integer, timestamp, boolean, jsonb, decimal, doublePrecision, serial, date, time, unique, uniqueIndex, index, uuid, check, real, primaryKey, vector, foreignKey, type AnyPgColumn } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { NEW_LEADS_COLUMN, NEW_LEADS_LABEL, NEW_LEADS_COLOR } from "./crm-board";
import { secretText } from "./secret-column";

export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  email: text("email").notNull().unique(),
  password: text("password").notNull(),
  name: text("name").notNull(),
  role: text("role").notNull().default("user"),
  planType: text("plan_type").notNull().default("free"), // 'free' or 'pro'
  planExpiresAt: timestamp("plan_expires_at"),
  credits: integer("credits").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  maxWebhooks: integer("max_webhooks").notNull().default(3), // Webhook subscription limit (admin can adjust)
  isDeleted: boolean("is_deleted").notNull().default(false), // Soft delete flag - user requested account deletion
  deletedAt: timestamp("deleted_at"), // When the user requested deletion
  deletedBy: varchar("deleted_by"), // Who deleted: 'user' for self-deletion, admin user ID for admin deletion
  // Timezone preference - IANA timezone string (e.g., "America/New_York", "Europe/London")
  timezone: text("timezone"),
  // GDPR Consent preferences
  cookieConsent: boolean("cookie_consent"), // Essential cookies always enabled, this tracks analytics/marketing consent
  analyticsConsent: boolean("analytics_consent"),
  marketingConsent: boolean("marketing_consent"),
  consentTimestamp: timestamp("consent_timestamp"), // When user gave/updated consent
  termsAcceptedAt: timestamp("terms_accepted_at"), // When user accepted Terms of Service
  privacyAcceptedAt: timestamp("privacy_accepted_at"), // When user accepted Privacy Policy
  // User blocking for content violations
  blockedReason: text("blocked_reason"), // Reason for blocking (e.g., "Content violation: banned words detected")
  blockedAt: timestamp("blocked_at"), // When the user was blocked
  blockedBy: varchar("blocked_by"), // Admin who blocked the user
  // ElevenLabs Multi-Key Pool Affinity - Once assigned, user's agents and phone numbers stay on this key
  elevenLabsCredentialId: varchar("eleven_labs_credential_id"), // References elevenLabsCredentials.id (can't use .references() due to declaration order)
  // User-level KYC for phone number purchases
  kycStatus: text("kyc_status").default("pending"), // pending, submitted, approved, rejected
  kycSubmittedAt: timestamp("kyc_submitted_at"),
  kycApprovedAt: timestamp("kyc_approved_at"),
  kycRejectionReason: text("kyc_rejection_reason"),
  // Billing Details - Stored for payment processing and pre-filling
  billingName: text("billing_name"),
  billingAddressLine1: text("billing_address_line1"),
  billingAddressLine2: text("billing_address_line2"),
  billingCity: text("billing_city"),
  billingState: text("billing_state"),
  billingPostalCode: text("billing_postal_code"),
  billingCountry: text("billing_country"),
  company: text("company"), // Company name for profile and team naming
  // Chat platform (merged from PaiChat)
  chatOnboardingCompleted: boolean("chat_onboarding_completed").notNull().default(false),
  legacyChatPassword: text("legacy_chat_password"), // bcrypt hash from PaiChat for users who had both accounts; accepted at login
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// OTP Verifications for signup
export const otpVerifications = pgTable("otp_verifications", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  email: text("email").notNull(),
  otpCode: text("otp_code").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  attempts: integer("attempts").notNull().default(0),
  verified: boolean("verified").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Refresh Tokens for session management
export const refreshTokens = pgTable("refresh_tokens", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  isValid: boolean("is_valid").notNull().default(true),
  userAgent: text("user_agent"),
  ipAddress: text("ip_address"),
  lastUsedAt: timestamp("last_used_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// ElevenLabs API Key Pool
export const elevenLabsCredentials = pgTable("eleven_labs_credentials", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(), // Friendly name for the key (e.g., "Primary Account", "Backup Key 1")
  apiKey: secretText("api_key").notNull(), // stored encrypted (shared/secret-column.ts)
  webhookSecret: text("webhook_secret"), // HMAC secret for verifying webhooks from this ElevenLabs workspace (nullable for migration)
  isActive: boolean("is_active").notNull().default(true),
  maxConcurrency: integer("max_concurrency").notNull().default(30), // ElevenLabs default limit
  currentLoad: integer("current_load").notNull().default(0), // Current active calls using this key
  totalAssignedAgents: integer("total_assigned_agents").notNull().default(0), // How many agents use this key
  totalAssignedUsers: integer("total_assigned_users").notNull().default(0), // How many users are assigned to this key
  maxAgentsThreshold: integer("max_agents_threshold").notNull().default(100), // Soft limit before moving to next key
  lastHealthCheck: timestamp("last_health_check"),
  healthStatus: text("health_status").notNull().default("healthy"), // healthy, degraded, unhealthy
  metadata: jsonb("metadata"), // For storing additional info like account tier, limits, etc.
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Synced Voices - Tracks which shared library voices have been synced to which pool credentials
export const syncedVoices = pgTable("synced_voices", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  credentialId: varchar("credential_id").notNull().references(() => elevenLabsCredentials.id, { onDelete: "cascade" }),
  voiceId: text("voice_id").notNull(), // ElevenLabs voice_id
  publicOwnerId: text("public_owner_id").notNull(), // Voice owner's public ID for API call
  voiceName: text("voice_name"), // Cached voice name for display
  status: text("status").notNull().default("synced"), // synced, failed, pending
  errorMessage: text("error_message"),
  syncedAt: timestamp("synced_at").notNull().defaultNow(),
}, (table) => ({
  credentialVoiceUnique: unique().on(table.credentialId, table.voiceId),
}));

export const agents = pgTable("agents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  elevenLabsCredentialId: varchar("eleven_labs_credential_id").references(() => elevenLabsCredentials.id, { onDelete: "set null" }), // Which API key this agent uses
  
  // Telephony Provider Configuration - Determines which engine handles calls
  // 'twilio' = ElevenLabs Conversational AI via Twilio (default)
  // 'plivo' = Plivo telephony + OpenAI Realtime API
  // 'twilio_openai' = Twilio telephony + OpenAI Realtime API
  // 'elevenlabs-sip' = ElevenLabs native SIP (user's own SIP trunk)
  // 'openai-sip' = OpenAI Realtime API with SIP (incoming only)
  telephonyProvider: text("telephony_provider").default("twilio"), // 'twilio' | 'plivo' | 'twilio_openai' | 'elevenlabs-sip' | 'openai-sip'
  
  // SIP Trunk Configuration (used when telephonyProvider='elevenlabs-sip' or 'openai-sip')
  sipTrunkId: varchar("sip_trunk_id"), // References sip_trunks.id for SIP-based engines
  sipPhoneNumberId: varchar("sip_phone_number_id"), // References sip_phone_numbers.id for SIP-based calls
  
  // OpenAI Realtime Configuration (used when telephonyProvider='plivo', 'twilio_openai', or 'openai-sip')
  openaiVoice: text("openai_voice"), // 'alloy' | 'echo' | 'shimmer' | 'ash' | 'ballad' | 'coral' | 'sage' | 'verse' | 'cedar' | 'marin'
  openaiCredentialId: varchar("openai_credential_id"), // References openaiCredentials.id (can't use .references() due to declaration order)
  
  // Agent Type: Determines execution pipeline and usage
  // NO DEFAULT - must be explicitly set to prevent misconfiguration
  type: text("type").notNull(), // 'incoming' (prompt-driven conversational agent) or 'flow' (follows flow_id's flow); both answer calls, and an agent can switch between them (shared/agent-types.ts)
  
  // Incoming Agent Fields (used when type='incoming')
  // Incoming agents are used for receiving calls on purchased phone numbers with call transfer capability
  name: text("name").notNull(),
  voiceTone: text("voice_tone"),
  personality: text("personality"),
  systemPrompt: text("system_prompt"),
  language: text("language").default("en"),
  firstMessage: text("first_message").default("Hello! How can I help you today?"),
  llmModel: text("llm_model").default("gpt-4o-mini"),
  temperature: doublePrecision("temperature").default(0.5),
  elevenLabsAgentId: text("eleven_labs_agent_id"),
  
  // Call Transfer Configuration (for incoming agents)
  transferPhoneNumber: text("transfer_phone_number"),
  transferEnabled: boolean("transfer_enabled").default(false),
  
  // ElevenLabs System Tools Configuration (for incoming agents)
  detectLanguageEnabled: boolean("detect_language_enabled").default(false),
  // AGT-07: the voice per detected language [{ language: "ar", voiceId }] (ElevenLabs language presets / OpenAI voice per call language).
  languageVoices: jsonb("language_voices").$type<Array<{ language: string; voiceId: string }>>().notNull().default(sql`'[]'::jsonb`),
  endConversationEnabled: boolean("end_conversation_enabled").default(true),
  appointmentBookingEnabled: boolean("appointment_booking_enabled").default(false),
  messagingEmailEnabled: boolean("messaging_email_enabled").default(false),
  messagingWhatsappEnabled: boolean("messaging_whatsapp_enabled").default(false),
  messagingEmailTemplate: text("messaging_email_template"),
  messagingWhatsappTemplate: text("messaging_whatsapp_template"),
  messagingWhatsappVariables: text("messaging_whatsapp_variables"),
  expressiveMode: boolean("expressive_mode").default(false),
  
  // Knowledge Base (for incoming agents)
  knowledgeBaseIds: text("knowledge_base_ids").array(),
  
  // Shared Voice Configuration (used by both Incoming and Flow agents)
  elevenLabsVoiceId: text("eleven_labs_voice_id"),
  voiceStability: doublePrecision("voice_stability").default(0.65),
  voiceSimilarityBoost: doublePrecision("voice_similarity_boost").default(0.85),
  voiceSpeed: doublePrecision("voice_speed").default(0.92),
  turnTimeout: doublePrecision("turn_timeout").default(1.5),
  
  // Flow Agent Fields (used when type='flow')
  flowId: varchar("flow_id"), // Reference to flows table for Flow Agents
  maxDurationSeconds: integer("max_duration_seconds").default(600), // Max conversation duration in seconds (default 10 min, range 60-1800)
  
  // Legacy/Common Fields
  agentLink: text("agent_link"),
  config: jsonb("config"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const knowledgeBase = pgTable("knowledge_base", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  title: text("title").notNull(),
  content: text("content"),
  url: text("url"),
  fileUrl: text("file_url"),
  elevenLabsDocId: text("eleven_labs_doc_id"),
  metadata: jsonb("metadata"),
  storageSize: integer("storage_size").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Incoming Agents - Completely isolated from campaign agents
// Used for receiving calls on purchased phone numbers with call transfer capability
export const incomingAgents = pgTable("incoming_agents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  elevenLabsCredentialId: varchar("eleven_labs_credential_id").references(() => elevenLabsCredentials.id, { onDelete: "set null" }),
  
  // Basic Configuration
  name: text("name").notNull(),
  elevenLabsAgentId: text("eleven_labs_agent_id").notNull(), // Always uses ElevenLabs Conversational AI
  elevenLabsVoiceId: text("eleven_labs_voice_id").notNull(),
  language: text("language").notNull().default("en"),
  
  // AI Configuration
  systemPrompt: text("system_prompt").notNull(),
  personality: text("personality").default("helpful"),
  voiceTone: text("voice_tone").default("professional"),
  firstMessage: text("first_message").notNull().default("Hello! How can I help you today?"),
  llmModel: text("llm_model").default("gpt-4o-mini"),
  temperature: doublePrecision("temperature").default(0.5),
  
  // Call Transfer Configuration
  transferPhoneNumber: text("transfer_phone_number"), // Phone number to transfer calls to
  transferEnabled: boolean("transfer_enabled").notNull().default(false),
  
  // Business Hours Configuration
  businessHoursEnabled: boolean("business_hours_enabled").notNull().default(false),
  businessHoursStart: text("business_hours_start"), // Format: "09:00"
  businessHoursEnd: text("business_hours_end"), // Format: "17:00"
  businessDays: text("business_days").array(), // ["monday", "tuesday", etc.]
  businessHoursTimezone: text("business_hours_timezone").default("America/New_York"),
  afterHoursMessage: text("after_hours_message").default("Thank you for calling. We're currently closed. Please call back during business hours."),
  
  // Knowledge Base
  knowledgeBaseIds: text("knowledge_base_ids").array(),
  
  // Metadata
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// A user's own Twilio account, connected so they can import numbers they already own
// there instead of only being able to buy new numbers through the platform's pooled
// (admin-managed, single global) Twilio credential. One user can connect multiple
// Twilio accounts. Stored in plaintext, matching every other provider-credential table
// in this schema (openaiCredentials, elevenLabsCredentials, plivoCredentials) — no
// column here is encrypted at the application layer, so don't treat this table as more
// protected than those.
export const userTwilioCredentials = pgTable("user_twilio_credentials", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  friendlyName: text("friendly_name"), // user-facing label, e.g. "My Company Twilio"
  accountSid: text("account_sid").notNull(),
  authToken: text("auth_token").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const phoneNumbers = pgTable("phone_numbers", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id, { onDelete: "cascade" }), // Nullable for system pool numbers
  phoneNumber: text("phone_number").notNull().unique(),
  twilioSid: text("twilio_sid").notNull().unique(),
  elevenLabsPhoneNumberId: text("eleven_labs_phone_number_id"), // ElevenLabs phone_number_id for synced numbers
  elevenLabsCredentialId: varchar("eleven_labs_credential_id").references(() => elevenLabsCredentials.id, { onDelete: "set null" }), // Which API key this phone number uses (for multi-API key pool isolation)
  // Set only for numbers imported from a user's own Twilio account (BYO Twilio). Null for
  // numbers purchased through the platform's pooled/global Twilio credential — those keep
  // using resolveTwilioCredentials()'s global lookup as before.
  twilioCredentialId: varchar("twilio_credential_id").references(() => userTwilioCredentials.id, { onDelete: "set null" }),
  friendlyName: text("friendly_name"),
  country: text("country").notNull().default("US"),
  capabilities: jsonb("capabilities"),
  status: text("status").notNull().default("active"),
  isSystemPool: boolean("is_system_pool").notNull().default(false), // For free plan numbers
  purchasePrice: decimal("purchase_price", { precision: 10, scale: 2 }),
  monthlyPrice: decimal("monthly_price", { precision: 10, scale: 2 }),
  monthlyCredits: integer("monthly_credits"), // Credits charged per month for user-purchased numbers
  nextBillingDate: timestamp("next_billing_date"), // Next date when credits will be charged
  purchasedAt: timestamp("purchased_at").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  
  // DEPRECATED: Use incoming_connections table instead
  assignedIncomingAgentId: varchar("assigned_incoming_agent_id").references(() => incomingAgents.id, { onDelete: "set null" }),
});

// Incoming Connections - Links agents that answer calls (type 'incoming' or 'flow') to phone numbers
// One connection per phone number, allowing users to route incoming calls to specific agents
export const incomingConnections = pgTable("incoming_connections", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  agentId: varchar("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }), // type 'incoming' or 'flow'
  phoneNumberId: varchar("phone_number_id").notNull().references(() => phoneNumbers.id, { onDelete: "cascade" }).unique(), // One connection per phone number
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const campaigns = pgTable("campaigns", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  agentId: varchar("agent_id").references(() => agents.id, { onDelete: "set null" }),
  voiceId: text("voice_id"),
  phoneNumberId: varchar("phone_number_id").references(() => phoneNumbers.id, { onDelete: "set null" }),
  sipPhoneNumberId: varchar("sip_phone_number_id"), // References sip_phone_numbers.id for SIP-based campaigns (plugin)
  plivoPhoneNumberId: varchar("plivo_phone_number_id"), // References plivo_phone_numbers.id for Plivo-based campaigns
  flowId: varchar("flow_id"),  // Reference to visual conversation flow (mutually exclusive with script)
  name: text("name").notNull(),
  type: text("type").notNull(),
  goal: text("goal"),
  script: text("script"),
  status: text("status").notNull().default("pending"),
  totalContacts: integer("total_contacts").notNull().default(0),
  completedCalls: integer("completed_calls").notNull().default(0),
  successfulCalls: integer("successful_calls").notNull().default(0),
  failedCalls: integer("failed_calls").notNull().default(0),
  scheduledFor: timestamp("scheduled_for"),
  startedAt: timestamp("started_at"),
  completedAt: timestamp("completed_at"),
  deletedAt: timestamp("deleted_at"),
  // Campaign Time Scheduling
  scheduleEnabled: boolean("schedule_enabled").notNull().default(false), // Whether to respect time windows
  scheduleTimeStart: text("schedule_time_start"), // Start time in HH:MM format (e.g., "09:00")
  scheduleTimeEnd: text("schedule_time_end"), // End time in HH:MM format (e.g., "17:00")
  scheduleDays: text("schedule_days").array(), // Array of days: ["monday", "tuesday", "wednesday", etc.]
  scheduleTimezone: text("schedule_timezone").default("America/New_York"), // Timezone for the schedule
  
  // ElevenLabs Batch Calling Integration
  batchJobId: text("batch_job_id"), // ElevenLabs batch job ID when campaign is running
  batchJobStatus: text("batch_job_status"), // pending, in_progress, completed, failed, cancelled
  retryEnabled: boolean("retry_enabled").notNull().default(false), // Whether to auto-retry failed/no-response calls
  // CAL-05 / CAL-06: retry rules and pacing (shared/campaign-dialing.ts); why the campaign is waiting, if it is
  dialRules: jsonb("dial_rules").$type<Record<string, unknown>>(),
  dialStatus: text("dial_status"),
  // CAL-04: the contact lists this campaign calls and leaves out (shared/segments.ts)
  audience: jsonb("audience").$type<{ include: string[]; exclude: string[] }>(),
  // CAL-13: the numbers this campaign rotates through, local presence (shared/caller-id.ts)
  numberPool: jsonb("number_pool").$type<Record<string, unknown>>(),
  
  // Error tracking for failed campaigns
  errorMessage: text("error_message"), // Detailed error message when campaign fails
  errorCode: text("error_code"), // Error code for categorization (e.g., AGENT_NOT_SYNCED, NO_CONTACTS)
  
  config: jsonb("config"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  // Campaign list queries always filter by userId (and usually also deletedAt IS NULL) and
  // sort by createdAt; Postgres doesn't auto-index foreign-key columns, so this was a
  // sequential scan on every campaigns-list/dashboard load.
  userIdCreatedAtIdx: index("campaigns_user_id_created_at_idx").on(table.userId, table.createdAt),
}));

export const contacts = pgTable("contacts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  campaignId: varchar("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  firstName: text("first_name").notNull(),
  lastName: text("last_name"),
  phone: text("phone").notNull(),
  email: text("email"),
  customFields: jsonb("custom_fields"),
  // pending | in_progress | completed | failed | skipped (CAL-01/02: never dialed, see call_compliance_events)
  status: text("status").notNull().default("pending"),
  // CAL-02: outside the contact's calling hours or over the call cap; dial again from this time.
  nextCallAt: timestamp("next_call_at"),
  // CAL-05: calls made to this contact by the campaign, the last one and how it ended (shared/campaign-dialing.ts)
  attempts: integer("attempts").notNull().default(0),
  lastAttemptAt: timestamp("last_attempt_at"),
  lastResult: text("last_result"),
  // CAL-12: the A/B variant (campaign_variants) this contact is called with
  variantId: varchar("variant_id").references(() => campaignVariants.id, { onDelete: "set null" }),
  // PLT-05: the person this row belongs to (set by the database, see migrations/0002_global_contacts_linking.sql).
  globalContactId: varchar("global_contact_id").references(() => globalContacts.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  // Contacts are always looked up/joined by campaignId (contact lists, dedup, dashboard).
  campaignIdIdx: index("contacts_campaign_id_idx").on(table.campaignId),
  globalContactIdx: index("idx_contacts_global_contact_id").on(table.globalContactId),
}));

// ── PLT-05: one record per person, across every campaign and channel ──────────────
// Rows in contacts (per campaign), leads, chat_leads, appointments, form_submissions, the
// call tables and messaging conversations point here through global_contact_id. The link is
// set by database triggers (migrations/0002_global_contacts_linking.sql) from the phone
// (last 10 digits, like the CRM) or email, so every insert path is covered.
export type ConsentBasis = "opt_in" | "existing_customer" | "b2b" | "other";
export type ContactConsent = {
  status: "granted" | "denied";
  at?: string;
  source?: string;
  basis?: ConsentBasis;
  proof?: string;
};

export const globalContacts = pgTable("global_contacts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  displayName: text("display_name"),
  firstName: text("first_name"),
  lastName: text("last_name"),
  company: text("company"),
  primaryPhone: text("primary_phone"),
  primaryEmail: text("primary_email"),
  tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
  customFields: jsonb("custom_fields").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  // { call | sms | whatsapp | email: { status: "granted" | "denied", at, source } }
  // CAL-02: call consent also carries basis (opt_in | existing_customer | b2b | other) and proof.
  consent: jsonb("consent").$type<Record<string, ContactConsent>>().notNull().default(sql`'{}'::jsonb`),
  // CAL-02: IANA zone set by hand or import; otherwise it is worked out from the phone number.
  timezone: text("timezone"),
  ownerMemberId: uuid("owner_member_id").references(() => teamMembers.id, { onDelete: "set null" }),
  source: text("source"), // where the person was first seen: campaign, crm, chat, appointment, call, form, whatsapp, manual
  // Set when this contact was merged into another; the row is kept for history and old links.
  mergedIntoId: varchar("merged_into_id").references((): AnyPgColumn => globalContacts.id, { onDelete: "set null" }),
  lastActivityAt: timestamp("last_activity_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userActivityIdx: index("idx_global_contacts_user_activity").on(table.userId, table.lastActivityAt),
  mergedIntoIdx: index("idx_global_contacts_merged_into").on(table.mergedIntoId),
}));

export const globalContactIdentities = pgTable("global_contact_identities", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  contactId: varchar("contact_id").notNull().references(() => globalContacts.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: text("type").notNull(), // phone | email | instagram | facebook | other
  value: text("value").notNull(), // shown to users: E.164 when known, lowercase email
  matchKey: text("match_key").notNull(), // phone: last 10 digits; email: lowercase
  isPrimary: boolean("is_primary").notNull().default(false),
  source: text("source"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  // One phone / email belongs to one contact per account: this is the matching rule.
  userTypeKeyUnique: unique("uq_global_contact_identities_user_type_key").on(table.userId, table.type, table.matchKey),
  contactIdx: index("idx_global_contact_identities_contact").on(table.contactId),
}));

export const globalContactMerges = pgTable("global_contact_merges", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  keptContactId: varchar("kept_contact_id").notNull().references(() => globalContacts.id, { onDelete: "cascade" }),
  mergedContactId: varchar("merged_contact_id").notNull(),
  mergedSnapshot: jsonb("merged_snapshot").$type<Record<string, unknown>>().notNull(), // the merged contact + identities before the merge
  movedCounts: jsonb("moved_counts").$type<Record<string, number>>().notNull(),
  mergedByUserId: varchar("merged_by_user_id"),
  mergedByMemberId: uuid("merged_by_member_id"),
  reason: text("reason"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  userCreatedIdx: index("idx_global_contact_merges_user").on(table.userId, table.createdAt),
  keptIdx: index("idx_global_contact_merges_kept").on(table.keptContactId),
}));

export type GlobalContact = typeof globalContacts.$inferSelect;
export type GlobalContactIdentity = typeof globalContactIdentities.$inferSelect;
export type GlobalContactMerge = typeof globalContactMerges.$inferSelect;

// ── PLT-04: business profile and module switches, one per account ─────────────────
// The account's timezone stays in users.timezone (already used by profile and calling), so
// there is one source for it. See server/services/workspace.ts and shared/modules.ts.
export const workspaces = pgTable("workspaces", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  legalName: text("legal_name"),
  industry: text("industry").notNull().default("general"),
  country: text("country"), // ISO 3166-1 alpha-2
  currency: text("currency").notNull().default("USD"), // ISO 4217
  // FIN-01: tax shown on invoices and revenue by default (e.g. "VAT", 5). NULL name = no tax.
  taxName: text("tax_name"),
  taxRate: decimal("tax_rate", { precision: 6, scale: 3 }).notNull().default("0"),
  defaultLanguage: text("default_language").notNull().default("en"),
  // Owner switches: { moduleId: false } turns a module off. Missing = on.
  modules: jsonb("modules").$type<Record<string, boolean>>().notNull().default(sql`'{}'::jsonb`),
  // Admin overrides: { moduleId: "on" | "off" }. "on" also unlocks modules the plan lacks.
  adminOverrides: jsonb("admin_overrides").$type<Record<string, "on" | "off">>().notNull().default(sql`'{}'::jsonb`),
  // PLT-06: delete conversation history older than this many days. NULL = keep forever.
  conversationRetentionDays: integer("conversation_retention_days"),
  // PLT-07: owner's WhatsApp number for one-tap approval requests (E.164).
  approvalWhatsapp: text("approval_whatsapp"),
  // FIN-03: expenses up to this amount each can be approved several at once (NULL = no bulk approval limit).
  bulkApproveLimit: decimal("bulk_approve_limit", { precision: 12, scale: 2 }),
  // FIN-02: invoices forwarded to invoices-<token>@… (or posted to /api/webhooks/finance-inbox/<token>) land in the inbox
  financeInboxToken: text("finance_inbox_token").unique(),
  // FIN-04: { enabled, recipients[], groupBy[] } — the monthly report by email (server/finance/report-jobs.ts)
  financeReportSchedule: jsonb("finance_report_schedule").$type<Record<string, unknown>>(),
  // CAL-11: { enabled, recipients[], frequency } — the campaign report by email (server/campaign-analytics/report-job.ts)
  campaignReportSchedule: jsonb("campaign_report_schedule").$type<Record<string, unknown>>(),
  // CAL-10: { warmTransfer: { enabled, ringSeconds, maxReps, callbackAfterMinutes } } (shared/live-calls.ts)
  liveCallSettings: jsonb("live_call_settings").$type<Record<string, unknown>>(),
  // FIN-07: { creditPrice, usdRate, emailCost } — campaign costs in money (server/campaign-costs/service.ts)
  campaignCostSettings: jsonb("campaign_cost_settings").$type<Record<string, unknown>>(),
  // CMP-03: { tone, audience, dos[], donts[], signature, example } — how AI writes campaign messages
  brandVoice: jsonb("brand_voice").$type<Record<string, unknown>>(),
  // CMP-08: logo, colours, font, footer and social links for email designs.
  brandKit: jsonb("brand_kit").$type<Record<string, unknown>>(),
  // PRO-07: what the AI may do with prospects' replies (answer questions, offer and book meetings).
  prospectReplyPolicy: jsonb("prospect_reply_policy").$type<Record<string, unknown>>(),
  // IND-01: the onboarding wizard's progress { step, goals, industry, completedAt, skippedAt }; null = finished / not needed.
  onboarding: jsonb("onboarding").$type<Record<string, unknown>>(),
  // AGT-07: how names and places are said on calls [{ term, sayAs }] (shared/pronunciation.ts), and the ElevenLabs
  // dictionary made from it per ElevenLabs account { [credentialId]: { id, versionId, hash } }.
  pronunciations: jsonb("pronunciations").$type<Array<{ term: string; sayAs: string }>>().notNull().default(sql`'[]'::jsonb`),
  pronunciationDictionaries: jsonb("pronunciation_dictionaries").$type<Record<string, { id: string; versionId: string; hash: string }>>().notNull().default(sql`'{}'::jsonb`),
  // FIN-05: { missingInvoiceDays, duplicateWindowDays, digest } (server/finance/checks.ts)
  financeCheckSettings: jsonb("finance_check_settings").$type<Record<string, unknown>>(),
  // DSH-05: channels per notification type, quiet hours, digest time (shared/notifications.ts)
  notificationSettings: jsonb("notification_settings").$type<Record<string, unknown>>(),
  // DSH-03: { enabled, time, days[], channels: { email, whatsapp } } — the scheduled briefing (server/dashboard/briefing-jobs.ts)
  briefingSettings: jsonb("briefing_settings").$type<Record<string, unknown>>(),
  briefingLastSentOn: text("briefing_last_sent_on"), // local date (YYYY-MM-DD) of the last scheduled briefing
  // INB-05: instant response to new leads — rules per source, business hours, after-hours flow (shared/inbound.ts)
  leadResponseSettings: jsonb("lead_response_settings").$type<Record<string, unknown>>(),
  // INB-07: when leads are assigned, SLA minutes, what happens when nobody is on shift (shared/inbound.ts)
  leadRoutingSettings: jsonb("lead_routing_settings").$type<Record<string, unknown>>(),
  // INB-06 / INB-08 / INB-10 settings (shared/qualification.ts, shared/lead-alerts.ts, shared/scheduling.ts)
  leadQualificationSettings: jsonb("lead_qualification_settings").$type<Record<string, unknown>>(),
  leadAlertSettings: jsonb("lead_alert_settings").$type<Record<string, unknown>>(),
  schedulingSettings: jsonb("scheduling_settings").$type<Record<string, unknown>>(),
  // INB-13 won / lost stages (shared/funnel.ts); CHT-02 SMS AI replies (shared/sms.ts)
  leadFunnelSettings: jsonb("lead_funnel_settings").$type<Record<string, unknown>>(),
  smsSettings: jsonb("sms_settings").$type<Record<string, unknown>>(),
  // CHT-07 conversation memory on/off (shared/memory.ts); CHT-03 AI replies on Messenger / Instagram
  memorySettings: jsonb("memory_settings").$type<Record<string, unknown>>(),
  socialSettings: jsonb("social_settings").$type<Record<string, unknown>>(),
  // CMP-05 what happens to replies to campaigns (shared/replies.ts); PLT-14 how long call data and messages are kept (shared/privacy.ts)
  replySettings: jsonb("reply_settings").$type<Record<string, unknown>>(),
  // CAL-07: the workspace's call outcomes (shared/call-outcomes.ts)
  callOutcomes: jsonb("call_outcomes").$type<unknown[]>(),
  retentionSettings: jsonb("retention_settings").$type<Record<string, unknown>>(),
  // CHT-04: when the AI hands a conversation to staff (see server/handover/service.ts for defaults).
  handoverSettings: jsonb("handover_settings").$type<Record<string, unknown>>(),
  // CAL-01/02: DNC, local calling hours, consent policy, disclosure, call caps (server/calling/settings.ts).
  callingRules: jsonb("calling_rules").$type<Record<string, unknown>>(),
  // CMP-02: { requireOptIn: { email, sms, whatsapp }, doubleOptInEmail } (server/messaging-compliance/settings.ts).
  messagingConsent: jsonb("messaging_consent").$type<Record<string, unknown>>(),
  // HHO-03: { aiGuestReplies: { enabled, chatbotId } } (server/holiday-homes/settings.ts).
  holidayHomes: jsonb("holiday_homes").$type<Record<string, unknown>>(),
  // OPS-03: sending tasks to field staff (shared/staff.ts DispatchSettings).
  taskDispatch: jsonb("task_dispatch").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export type Workspace = typeof workspaces.$inferSelect;

// ── PLT-06: unified conversations (every channel in one model) ───────────────────
// Rows are written by database triggers on the channel tables (calls, chat_messages,
// messaging_*), so existing code paths stay unchanged. New channels (SMS, email inbox)
// write through server/services/conversations.ts recordMessage(). See docs/PLT-06_CONVERSATIONS.md.

export const conversations = pgTable("conversations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  channel: text("channel").notNull(), // call | web_chat | whatsapp | sms | email | messenger | instagram
  // Where the thread comes from: call table name, "chat_session", "messaging_conversation", "email_thread", ...
  sourceType: text("source_type").notNull(),
  sourceId: text("source_id").notNull(),
  globalContactId: varchar("global_contact_id").references(() => globalContacts.id, { onDelete: "set null" }),
  contactName: text("contact_name"),
  contactAddress: text("contact_address"), // phone, email or visitor id as seen on the channel
  agentType: text("agent_type"), // voice_agent | incoming_agent | voice_widget | chatbot | whatsapp_agent
  agentId: varchar("agent_id"),
  status: text("status").notNull().default("open"), // open | waiting_customer | waiting_staff | closed
  handledBy: text("handled_by").notNull().default("ai"), // ai | human
  assigneeType: text("assignee_type"), // user | team_member
  assigneeId: varchar("assignee_id"),
  subject: text("subject"),
  lastMessageAt: timestamp("last_message_at").notNull().defaultNow(),
  lastMessagePreview: text("last_message_preview"),
  lastDirection: text("last_direction"),
  messageCount: integer("message_count").notNull().default(0),
  unreadCount: integer("unread_count").notNull().default(0),
  closedAt: timestamp("closed_at"),
  // CHT-05: hidden from the inbox until then; a new customer message wakes it up.
  snoozedUntil: timestamp("snoozed_until"),
  // CHT-04: the customer is waiting for a person (set on handover, cleared on "return to AI").
  handoverAt: timestamp("handover_at"),
  handoverReason: text("handover_reason"), // human_request | keyword | negative_sentiment | low_confidence | staff
  // CHT-07: website chat — the browser's visitor id (its earlier visits are this visitor's memory).
  visitorId: text("visitor_id"),

  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  visitorIdx: index("idx_conversations_visitor").on(table.userId, table.visitorId),
  sourceUnique: unique("uq_conversations_source").on(table.userId, table.sourceType, table.sourceId),
  // Inbox: newest open conversations of an account.
  openInboxIdx: index("idx_conversations_open_inbox").on(table.userId, table.lastMessageAt.desc(), table.id.desc()).where(sql`status <> 'closed'`),
  userLastIdx: index("idx_conversations_user_last").on(table.userId, table.lastMessageAt.desc(), table.id.desc()),
  contactIdx: index("idx_conversations_contact").on(table.globalContactId, table.lastMessageAt.desc()),
  assigneeIdx: index("idx_conversations_assignee").on(table.assigneeId).where(sql`assignee_id IS NOT NULL`),
}));

export const conversationMessages = pgTable("conversation_messages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  conversationId: varchar("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull(), // owner, copied for isolation checks; rows go with their conversation
  direction: text("direction").notNull(), // inbound | outbound | internal
  senderType: text("sender_type").notNull(), // contact | ai | staff | system
  senderId: varchar("sender_id"),
  kind: text("kind").notNull().default("text"), // text | call | template | media | email | note
  body: text("body"),
  attachments: jsonb("attachments").$type<Array<{ type: string; url?: string; name?: string; [k: string]: unknown }>>().notNull().default(sql`'[]'::jsonb`),
  transcript: jsonb("transcript"), // calls: text or turn list, as stored by the engine
  provider: text("provider"), // twilio | plivo | sip | elevenlabs | meta | ...
  providerMessageId: text("provider_message_id"),
  deliveryStatus: text("delivery_status"), // sent | delivered | read | failed | received | in_progress | completed ...
  error: text("error"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  sourceType: text("source_type").notNull(),
  sourceId: text("source_id").notNull(),
  occurredAt: timestamp("occurred_at").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  sourceUnique: unique("uq_conversation_messages_source").on(table.sourceType, table.sourceId),
  conversationOrderIdx: index("idx_conversation_messages_order").on(table.conversationId, table.occurredAt, table.id),
  providerIdx: index("idx_conversation_messages_provider_id").on(table.providerMessageId).where(sql`provider_message_id IS NOT NULL`),
}));

export const conversationParticipants = pgTable("conversation_participants", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  conversationId: varchar("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  type: text("type").notNull(), // contact | ai_agent | staff
  refId: text("ref_id").notNull(), // global contact id / agent or chatbot id / user or team member id
  displayName: text("display_name"),
  joinedAt: timestamp("joined_at").notNull().defaultNow(),
}, (table) => ({
  uniqueParticipant: unique("uq_conversation_participants").on(table.conversationId, table.type, table.refId),
  refIdx: index("idx_conversation_participants_ref").on(table.type, table.refId),
}));

// ── PLT-07: approvals & guardrails (human-in-the-loop) ───────────────────────────
// Engine: server/approvals/*. See docs/PLT-07_APPROVALS.md.

// property_owner (HHO-12): an external owner of a property (property_owners.id), approving by WhatsApp or email link.
export type Approver = { type: "user" | "team_member" | "property_owner"; id: string };

/** Per account (agent_id NULL) or per agent: how one action may run. */
export const approvalPolicies = pgTable("approval_policies", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  actionKey: text("action_key").notNull(), // from the action catalogue (server/approvals/catalog.ts)
  agentId: varchar("agent_id"), // NULL = whole account
  mode: text("mode").notNull(), // autonomous | needs_approval | forbidden
  // needs_approval only: amounts below this run on their own (and are logged).
  autoApproveBelow: decimal("auto_approve_below", { precision: 14, scale: 2 }),
  /** AGT-03: at most this many times a day on its own (per agent and action); more are blocked and logged. */
  dailyLimit: integer("daily_limit"),
  approvers: jsonb("approvers").$type<Approver[]>().notNull().default(sql`'[]'::jsonb`), // in escalation order; empty = owner
  escalateAfterMinutes: integer("escalate_after_minutes").notNull().default(60),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  scopeUnique: uniqueIndex("uq_approval_policies_scope").on(table.userId, table.actionKey, sql`coalesce(${table.agentId}, '')`),
}));

export const approvalRequests = pgTable("approval_requests", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  actionKey: text("action_key").notNull(),
  agentId: varchar("agent_id"),
  requestedByType: text("requested_by_type").notNull(), // ai_agent | api_key | workflow | user
  requestedById: varchar("requested_by_id"),
  title: text("title").notNull(),
  reason: text("reason"),
  options: jsonb("options").$type<Array<{ id: string; label: string }>>().notNull().default(sql`'[]'::jsonb`),
  amount: decimal("amount", { precision: 14, scale: 2 }),
  currency: text("currency"),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`), // what runs after approval
  entityType: text("entity_type"),
  entityId: varchar("entity_id"),
  // pending → approved → executing → executed | failed;  pending → rejected | expired | cancelled
  status: text("status").notNull().default("pending"),
  chosenOption: text("chosen_option"),
  decidedByType: text("decided_by_type"), // user | team_member | system
  decidedById: varchar("decided_by_id"),
  decidedVia: text("decided_via"), // dashboard | email | whatsapp | api
  decisionNote: text("decision_note"),
  decidedAt: timestamp("decided_at"),
  approvers: jsonb("approvers").$type<Approver[]>().notNull().default(sql`'[]'::jsonb`),
  approverIndex: integer("approver_index").notNull().default(0),
  escalateAfterMinutes: integer("escalate_after_minutes").notNull().default(60),
  expiresAt: timestamp("expires_at").notNull(),
  tokenHash: text("token_hash").notNull().unique(), // one-tap email / WhatsApp link (sha256 of the token)
  result: jsonb("result"),
  error: text("error"),
  executedAt: timestamp("executed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userStatusIdx: index("idx_approval_requests_user_status").on(table.userId, table.status, table.createdAt.desc()),
  pendingExpiryIdx: index("idx_approval_requests_pending_expiry").on(table.expiresAt).where(sql`status = 'pending'`),
  toRunIdx: index("idx_approval_requests_to_run").on(table.decidedAt).where(sql`status IN ('approved', 'executing')`),
}));

/**
 * Append-only: every approval step and every autonomous AI action. A database trigger blocks
 * UPDATE and DELETE (rows go only with their account). See migrations/0009_approvals_audit.sql.
 */
export const auditLog = pgTable("audit_log", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  actorType: text("actor_type").notNull(), // ai_agent | api_key | user | team_member | system
  actorId: varchar("actor_id"),
  actorLabel: text("actor_label"),
  action: text("action").notNull(), // e.g. mcp.create_campaign, approval.approved
  outcome: text("outcome").notNull(), // executed | requested | approved | rejected | denied | escalated | expired | failed
  entityType: text("entity_type"),
  entityId: varchar("entity_id"),
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  userCreatedIdx: index("idx_audit_log_user_created").on(table.userId, table.createdAt.desc()),
  entityIdx: index("idx_audit_log_entity").on(table.entityType, table.entityId),
}));

// ── PLT-09: cross-channel automations (triggers → conditions → actions) ─────────
// Engine: server/automations/*. See docs/PLT-09_AUTOMATIONS.md.

export const automations = pgTable("automations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  status: text("status").notNull().default("draft"), // draft | active | paused
  // The editable draft. Activating publishes it as a new automation_versions row.
  trigger: jsonb("trigger").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  graph: jsonb("graph").$type<{ nodes: unknown[]; edges: unknown[] }>().notNull().default(sql`'{"nodes":[],"edges":[]}'::jsonb`),
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  publishedVersionId: varchar("published_version_id"),
  nextScheduleAt: timestamp("next_schedule_at"), // schedule triggers only
  // CMP-07: paused automatically (bounce / complaint rates) and waiting for an admin's review before it may resume
  pausedReason: text("paused_reason"),
  reviewStatus: text("review_status"), // null | needs_review | cleared | blocked
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userIdx: index("idx_automations_user").on(table.userId),
  liveIdx: index("idx_automations_live").on(table.userId).where(sql`status <> 'draft'`),
  scheduleIdx: index("idx_automations_schedule").on(table.nextScheduleAt).where(sql`status = 'active' AND next_schedule_at IS NOT NULL`),
}));

/** Immutable snapshot that runs execute, so editing an automation never breaks contacts already in it. */
export const automationVersions = pgTable("automation_versions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  automationId: varchar("automation_id").notNull().references(() => automations.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  trigger: jsonb("trigger").$type<Record<string, unknown>>().notNull(),
  graph: jsonb("graph").$type<{ nodes: unknown[]; edges: unknown[] }>().notNull(),
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  versionUnique: unique("uq_automation_versions").on(table.automationId, table.version),
}));

/** One contact going through one automation. */
export const automationRuns = pgTable("automation_runs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  automationId: varchar("automation_id").notNull().references(() => automations.id, { onDelete: "cascade" }),
  versionId: varchar("version_id").notNull().references(() => automationVersions.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull(),
  globalContactId: varchar("global_contact_id").notNull().references(() => globalContacts.id, { onDelete: "cascade" }),
  // active (due now) | waiting (until next_run_at) | completed | exited | failed | cancelled
  status: text("status").notNull().default("active"),
  currentNodeId: text("current_node_id"),
  nextRunAt: timestamp("next_run_at").notNull().defaultNow(),
  lockedUntil: timestamp("locked_until"), // lease while a worker processes it
  lockToken: varchar("lock_token"), // owner of the lease; a worker whose token changed stops
  stepsTaken: integer("steps_taken").notNull().default(0),
  exitReason: text("exit_reason"), // replied | unsubscribed | booked | max_steps | cancelled | automation_deleted
  context: jsonb("context").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`), // trigger data + step results
  startedAt: timestamp("started_at").notNull().defaultNow(),
  finishedAt: timestamp("finished_at"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  // A contact is in an automation at most once at a time.
  oneLiveRun: uniqueIndex("uq_automation_runs_live").on(table.automationId, table.globalContactId).where(sql`status IN ('active', 'waiting')`),
  dueIdx: index("idx_automation_runs_due").on(table.nextRunAt).where(sql`status IN ('active', 'waiting')`),
  automationIdx: index("idx_automation_runs_automation").on(table.automationId, table.startedAt.desc()),
  contactIdx: index("idx_automation_runs_contact").on(table.globalContactId).where(sql`status IN ('active', 'waiting')`),
}));

/** The run log: every step with its time and result. */
export const automationRunSteps = pgTable("automation_run_steps", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  runId: varchar("run_id").notNull().references(() => automationRuns.id, { onDelete: "cascade" }),
  nodeId: text("node_id").notNull(),
  nodeType: text("node_type").notNull(),
  // running | ok | skipped | deferred | waiting | failed | interrupted | exited
  status: text("status").notNull(),
  message: text("message"),
  result: jsonb("result").$type<Record<string, unknown>>(),
  startedAt: timestamp("started_at").notNull().defaultNow(),
  finishedAt: timestamp("finished_at"),
}, (table) => ({
  runIdx: index("idx_automation_run_steps_run").on(table.runId, table.startedAt),
}));

/**
 * Outbox written by database triggers (migrations/0011_automations_events.sql): leads, forms,
 * messages, calls, bookings, consent. The dispatcher enrolls contacts and applies exits.
 */
export const automationEvents = pgTable("automation_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull(),
  type: text("type").notNull(), // lead_created | form_submitted | message_received | call_completed | booking | unsubscribed | task_overdue
  globalContactId: varchar("global_contact_id"),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  processedAt: timestamp("processed_at"),
}, (table) => ({
  pendingIdx: index("idx_automation_events_pending").on(table.createdAt).where(sql`processed_at IS NULL`),
  processedIdx: index("idx_automation_events_processed").on(table.processedAt).where(sql`processed_at IS NOT NULL`),
}));

export type Automation = typeof automations.$inferSelect;
export type AutomationRun = typeof automationRuns.$inferSelect;

export type ApprovalPolicy = typeof approvalPolicies.$inferSelect;
export type ApprovalRequest = typeof approvalRequests.$inferSelect;

/** CHT-01: what each WhatsApp message costs (Meta pricing category on its status), for billing. */
export const whatsappMessageUsage = pgTable("whatsapp_message_usage", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  metaMessageId: text("meta_message_id").notNull().unique(),
  category: text("category"), // marketing | utility | authentication | service | referral_conversion
  pricingModel: text("pricing_model"), // PMP (per message) | CBP (per conversation, older)
  billable: boolean("billable").notNull().default(true),
  cost: decimal("cost", { precision: 12, scale: 5 }).notNull().default("0"),
  currency: text("currency").notNull().default("USD"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  userCreatedIdx: index("idx_whatsapp_message_usage_user").on(table.userId, table.createdAt),
}));

/** CHT-04: every handover from AI to staff — when it was asked for, first answered and ended. */
export const handoverEvents = pgTable("handover_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  conversationId: varchar("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  reason: text("reason").notNull(),
  detail: text("detail"),
  requestedAt: timestamp("requested_at").notNull().defaultNow(),
  answeredAt: timestamp("answered_at"), // first staff message after the request (database trigger)
  endedAt: timestamp("ended_at"), // returned to AI
}, (table) => ({
  openIdx: index("idx_handover_events_open").on(table.conversationId).where(sql`ended_at IS NULL`),
  statsIdx: index("idx_handover_events_stats").on(table.userId, table.requestedAt.desc()),
}));

// ── CAL-01 / CAL-02: calling compliance ─────────────────────────────────────────────
// Every outbound dial is checked by server/calling/compliance.ts. See docs/CAL-01-02_CALLING_COMPLIANCE.md.

/** Numbers that must never be called. user_id NULL = the platform-wide list (admins). */
export const dncEntries = pgTable("dnc_entries", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id, { onDelete: "cascade" }),
  phone: text("phone").notNull(), // as entered / received
  matchKey: text("match_key").notNull(), // last 10 digits, like the CRM's phone matching
  source: text("source").notNull(), // manual | import | registry | call_classification | call_transcript | whatsapp_stop | admin
  reason: text("reason"),
  sourceRef: text("source_ref"), // e.g. "calls:<id>", import file name
  createdByUserId: varchar("created_by_user_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  scopeKeyUnique: uniqueIndex("uq_dnc_entries_scope_key").on(sql`coalesce(${table.userId}, '')`, table.matchKey),
  userCreatedIdx: index("idx_dnc_entries_user_created").on(table.userId, table.createdAt.desc()),
}));

/** Country presets for calling hours. Editable by admins; defaults need legal review. */
export const callingCountryRules = pgTable("calling_country_rules", {
  country: text("country").primaryKey(), // ISO 3166 alpha-2
  name: text("name").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  days: integer("days").array().notNull(), // 0 = Sunday … 6 = Saturday
  startTime: text("start_time").notNull(), // HH:MM local
  endTime: text("end_time").notNull(),
  holidays: text("holidays").array().notNull().default(sql`'{}'::text[]`), // YYYY-MM-DD
  notes: text("notes"),
  legalReviewed: boolean("legal_reviewed").notNull().default(false),
  reviewedBy: text("reviewed_by"),
  reviewedAt: timestamp("reviewed_at"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** One row per dial the compliance check allowed; the call cap counts these. */
export const callAttempts = pgTable("call_attempts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  matchKey: text("match_key").notNull(),
  purpose: text("purpose").notNull(), // campaign | automation | test
  campaignId: varchar("campaign_id"),
  contactId: varchar("contact_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  userKeyIdx: index("idx_call_attempts_user_key").on(table.userId, table.matchKey, table.createdAt.desc()),
}));

/** Dials that were blocked or postponed, and why. */
export const callComplianceEvents = pgTable("call_compliance_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  phone: text("phone").notNull(),
  decision: text("decision").notNull(), // blocked | deferred
  reason: text("reason").notNull(), // dnc | no_consent | outside_hours | frequency_cap | unknown_location
  detail: text("detail"),
  purpose: text("purpose").notNull(),
  campaignId: varchar("campaign_id"),
  contactId: varchar("contact_id"),
  retryAt: timestamp("retry_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  userCreatedIdx: index("idx_call_compliance_events_user").on(table.userId, table.createdAt.desc()),
  campaignIdx: index("idx_call_compliance_events_campaign").on(table.campaignId),
}));

export type DncEntry = typeof dncEntries.$inferSelect;
export type CallingCountryRule = typeof callingCountryRules.$inferSelect;
export type CallComplianceEvent = typeof callComplianceEvents.$inferSelect;

// ── PRO-01: prospecting sources, provenance and opt-outs ─────────────────────────────
// Policy (which sources and methods are allowed) lives in prospect_sources and is enforced by
// server/prospecting/policy.ts. See docs/PRO-01_PROSPECTING_SOURCE_POLICY.md.

/** The source matrix: one row per data source or method, kept by platform admins. */
export const prospectSources = pgTable("prospect_sources", {
  key: text("key").primaryKey(), // e.g. google_places, user_import, linkedin
  name: text("name").notNull(),
  // official_api | data_partner | licensed_feed | public_registry | user_export | web_research | marketplace
  category: text("category").notNull(),
  status: text("status").notNull().default("under_review"), // allowed | under_review | not_allowed
  accessMethod: text("access_method"), // how we may access it (API, licensed feed, customer's own export …)
  industries: text("industries").array().notNull().default(sql`'{}'::text[]`), // empty = any industry
  regions: text("regions").array().notNull().default(sql`'{}'::text[]`), // ISO codes; empty = any
  domains: text("domains").array().notNull().default(sql`'{}'::text[]`), // hosts that belong to this source
  termsUrl: text("terms_url"),
  termsCheckedAt: date("terms_checked_at"),
  robotsNote: text("robots_note"),
  conditions: text("conditions"), // conditions of use, shown wherever the source is offered
  // Days each field may be kept: { "*": default, "<field>": days }. null = no limit, 0 = must not be stored.
  fieldRetention: jsonb("field_retention").$type<Record<string, number | null>>().notNull().default(sql`'{"*": null}'::jsonb`),
  ratePerMinute: integer("rate_per_minute"),
  ratePerDay: integer("rate_per_day"),
  personalData: boolean("personal_data").notNull().default(false), // may return data about individuals
  notes: text("notes"),
  // PRO-04: the connector behind the source. Credits charged to the workspace per API call and per new prospect,
  // the provider's price per call (for reporting), the platform's API key (encrypted) and connector settings.
  creditsPerCall: decimal("credits_per_call", { precision: 10, scale: 3 }).notNull().default("0"),
  creditsPerResult: decimal("credits_per_result", { precision: 10, scale: 3 }).notNull().default("0"),
  costPerCallUsd: decimal("cost_per_call_usd", { precision: 10, scale: 4 }),
  apiKeyEnc: text("api_key_enc"),
  connectorConfig: jsonb("connector_config").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** Sign-off of the source matrix by the business owner and the legal advisor. */
export const prospectPolicyApprovals = pgTable("prospect_policy_approvals", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  role: text("role").notNull(), // business_owner | legal_advisor
  name: text("name").notNull(),
  matrixVersion: text("matrix_version").notNull(), // hash of the matrix that was approved
  note: text("note"),
  approvedByUserId: varchar("approved_by_user_id"),
  approvedAt: timestamp("approved_at").notNull().defaultNow(),
});

/** Domains no prospecting may collect from (except a source's own official domains). */
export const prospectBlockedDomains = pgTable("prospect_blocked_domains", {
  domain: text("domain").primaryKey(), // lower-case host, subdomains included
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/** Calls made to each source, per minute and per day, for its rate limits. */
export const prospectSourceUsage = pgTable("prospect_source_usage", {
  sourceKey: text("source_key").notNull(),
  window: text("window").notNull(), // minute | day
  windowStart: timestamp("window_start").notNull(),
  count: integer("count").notNull().default(0),
}, (table) => ({
  pk: primaryKey({ columns: [table.sourceKey, table.window, table.windowStart] }),
}));

/** A person or company found by prospecting. Source and capture date are required. */
export const prospects = pgTable("prospects", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").notNull().default("company"), // company | person
  displayName: text("display_name").notNull(),
  sourceKey: text("source_key").notNull().references(() => prospectSources.key),
  sourceUrl: text("source_url"),
  sourceRecordId: text("source_record_id"),
  capturedAt: timestamp("captured_at").notNull(),
  // PRO-02: new → reviewed → approved → contacted → replied → interested → meeting_booked → won | lost; rejected; opted_out
  status: text("status").notNull().default("new"),
  // PRO-02: the current value of each field (latest unexpired data point), for filters; rebuilt from the data points.
  fields: jsonb("fields").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
  // PRO-02: keys that identify the same prospect (email, phone, listing ID, company) for de-duplication.
  dedupeKeys: text("dedupe_keys").array().notNull().default(sql`'{}'::text[]`),
  score: integer("score"),
  contactId: varchar("contact_id").references(() => globalContacts.id, { onDelete: "set null" }), // once contacted
  statusChangedAt: timestamp("status_changed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userCreatedIdx: index("idx_prospects_user_created").on(table.userId, table.createdAt.desc()),
  userStatusIdx: index("idx_prospects_user_status").on(table.userId, table.status),
  dedupeIdx: index("idx_prospects_dedupe").using("gin", table.dedupeKeys),
  contactIdx: index("idx_prospects_contact").on(table.contactId).where(sql`contact_id IS NOT NULL`),
  sourceRecordUnique: uniqueIndex("uq_prospects_source_record").on(table.userId, table.sourceKey, table.sourceRecordId).where(sql`source_record_id IS NOT NULL`),
}));

/** Every value on a prospect, with where it came from and when; purged when its retention ends. */
export const prospectDataPoints = pgTable("prospect_data_points", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  prospectId: varchar("prospect_id").notNull().references(() => prospects.id, { onDelete: "cascade" }),
  field: text("field").notNull(), // name | company | email | phone | website | title | address | linkedin_url | place_id | …
  value: text("value").notNull(),
  sourceKey: text("source_key").notNull().references(() => prospectSources.key),
  sourceUrl: text("source_url"),
  capturedAt: timestamp("captured_at").notNull(),
  expiresAt: timestamp("expires_at"), // from the source's field retention; null = kept
  // Hashes of the identifiers in this value (email, phone, domain, LinkedIn), as in prospect_suppressions.
  matchHashes: text("match_hashes").array().notNull().default(sql`'{}'::text[]`),
}, (table) => ({
  prospectIdx: index("idx_prospect_data_points_prospect").on(table.prospectId),
  matchHashesIdx: index("idx_prospect_data_points_match").using("gin", table.matchHashes),
  expiresIdx: index("idx_prospect_data_points_expires").on(table.expiresAt).where(sql`expires_at IS NOT NULL`),
}));

/**
 * People and companies that must never be prospected again. Only a hash of the identifier is
 * kept (plus a masked hint). user_id NULL = platform-wide (e.g. the public opt-out page).
 */
export const prospectSuppressions = pgTable("prospect_suppressions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // email | phone | domain | linkedin
  valueHash: text("value_hash").notNull(), // sha256 of the normalised value
  hint: text("hint").notNull(), // masked, for display: j***@acme.com
  source: text("source").notNull(), // manual | import | public_request | reply | admin
  reason: text("reason"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  scopeUnique: uniqueIndex("uq_prospect_suppressions_scope").on(sql`coalesce(${table.userId}, '')`, table.kind, table.valueHash),
  hashIdx: index("idx_prospect_suppressions_hash").on(table.kind, table.valueHash),
}));

/**
 * PRO-02 / PRO-03: a prospecting search. The brief in the user's words, the criteria it was turned into (and the user
 * confirmed), the sources searched, progress per source, and the AI's draft campaign (agent, script, sequence).
 */
export const prospectSearches = pgTable("prospect_searches", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  brief: text("brief"),
  criteria: jsonb("criteria").$type<Record<string, unknown>>().notNull(),
  sourceKeys: text("source_keys").array().notNull().default(sql`'{}'::text[]`),
  // draft | queued | running | completed | failed | cancelled
  status: text("status").notNull().default("draft"),
  progress: jsonb("progress").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  draft: jsonb("draft").$type<Record<string, unknown>>(),
  error: text("error"),
  startedAt: timestamp("started_at"),
  finishedAt: timestamp("finished_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userIdx: index("idx_prospect_searches_user").on(table.userId, table.createdAt.desc()),
  statusIdx: index("idx_prospect_searches_status").on(table.status),
}));

/** PRO-02: the prospects a search found (one prospect can be found by several searches). */
export const prospectSearchMembers = pgTable("prospect_search_members", {
  searchId: varchar("search_id").notNull().references(() => prospectSearches.id, { onDelete: "cascade" }),
  prospectId: varchar("prospect_id").notNull().references(() => prospects.id, { onDelete: "cascade" }),
  sourceKey: text("source_key").notNull(),
  addedAt: timestamp("added_at").notNull().defaultNow(),
}, (table) => ({
  pk: primaryKey({ columns: [table.searchId, table.prospectId] }),
  prospectIdx: index("idx_prospect_search_members_prospect").on(table.prospectId),
}));

/** PRO-02: a prospect's history (status changes, edits, merges, enrolment, replies, bookings). */
export const prospectEvents = pgTable("prospect_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  prospectId: varchar("prospect_id").notNull().references(() => prospects.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  prospectIdx: index("idx_prospect_events_prospect").on(table.prospectId, table.createdAt),
}));

/** PRO-04: what each workspace used of each source (API calls, prospects added, credits charged). */
export const prospectUsage = pgTable("prospect_usage", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  searchId: varchar("search_id").references(() => prospectSearches.id, { onDelete: "set null" }),
  sourceKey: text("source_key").notNull(),
  action: text("action").notNull(), // search | enrich | details | import
  calls: integer("calls").notNull().default(0),
  results: integer("results").notNull().default(0),
  credits: integer("credits").notNull().default(0),
  costUsd: decimal("cost_usd", { precision: 12, scale: 4 }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  userIdx: index("idx_prospect_usage_user").on(table.userId, table.createdAt),
}));

/** PRO-05: a web research job: allow-listed company websites read (robots.txt, throttled) and facts extracted. */
export const prospectResearchJobs = pgTable("prospect_research_jobs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  searchId: varchar("search_id").references(() => prospectSearches.id, { onDelete: "set null" }),
  // [{ domain, prospectId | null }]: the only sites the job may read (the allow-list)
  targets: jsonb("targets").$type<Array<{ domain: string; prospectId: string | null }>>().notNull(),
  minConfidence: integer("min_confidence").notNull().default(80),
  // queued | running | completed | cancelled | failed
  status: text("status").notNull().default("queued"),
  progress: jsonb("progress").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  error: text("error"),
  startedAt: timestamp("started_at"),
  finishedAt: timestamp("finished_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userIdx: index("idx_prospect_research_jobs_user").on(table.userId, table.createdAt.desc()),
  statusIdx: index("idx_prospect_research_jobs_status").on(table.status),
}));

/** PRO-05: one fact found on a page, with the page and the words it came from; low confidence waits for review. */
export const prospectResearchFindings = pgTable("prospect_research_findings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  jobId: varchar("job_id").notNull().references(() => prospectResearchJobs.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  prospectId: varchar("prospect_id").references(() => prospects.id, { onDelete: "cascade" }),
  domain: text("domain").notNull(),
  field: text("field").notNull(),
  value: text("value").notNull(),
  confidence: integer("confidence").notNull(),
  sourceUrl: text("source_url").notNull(),
  quote: text("quote"),
  // added (high confidence, stored at once) | pending (review queue) | accepted | rejected | refused (opted out / policy)
  status: text("status").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  decidedAt: timestamp("decided_at"),
}, (table) => ({
  jobIdx: index("idx_prospect_research_findings_job").on(table.jobId),
  reviewIdx: index("idx_prospect_research_findings_review").on(table.userId, table.status),
}));

/** PRO-07: meeting times offered to a prospect in an answer to their reply; their next reply can pick one. */
export const prospectMeetingOffers = pgTable("prospect_meeting_offers", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  prospectId: varchar("prospect_id").references(() => prospects.id, { onDelete: "cascade" }),
  contactId: varchar("contact_id").notNull(),
  conversationId: varchar("conversation_id"),
  channel: text("channel").notNull(),
  slots: jsonb("slots").$type<Array<{ date: string; time: string; label: string }>>().notNull(),
  durationMin: integer("duration_min").notNull(),
  // open | booked | expired | cancelled
  status: text("status").notNull().default("open"),
  appointmentId: varchar("appointment_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  expiresAt: timestamp("expires_at").notNull(),
}, (table) => ({
  contactIdx: index("idx_prospect_meeting_offers_contact").on(table.userId, table.contactId, table.status),
}));

/** CMP-08: saved email designs (blocks; the brand kit is the workspace's). */
export const emailDesigns = pgTable("email_designs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  design: jsonb("design").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userIdx: index("idx_email_designs_user").on(table.userId, table.updatedAt.desc()),
}));

/** IND-02: custom field definitions per workspace and record type; the values live in each record's custom_fields. */
export const customFieldDefs = pgTable("custom_field_defs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  entity: text("entity").notNull(), // contact | lead | property | task | ticket
  key: text("key").notNull(), // the key in custom_fields, e.g. budget_aed
  label: text("label").notNull(),
  labelAr: text("label_ar"),
  type: text("type").notNull(), // text | long_text | number | money | date | select | multi_select | checkbox | email | phone | url
  options: text("options").array().notNull().default(sql`'{}'::text[]`),
  currency: text("currency"),
  required: boolean("required").notNull().default(false),
  aiVisible: boolean("ai_visible").notNull().default(true), // given to the AI as context
  position: integer("position").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  uniqueKey: uniqueIndex("uq_custom_field_defs_key").on(table.userId, table.entity, table.key),
}));

/** AGT-08: industry packs installed in a workspace, with what was created and the test results. */
export const industryPackInstalls = pgTable("industry_pack_installs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  packKey: text("pack_key").notNull(),
  language: text("language").notNull(),
  created: jsonb("created").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  tests: jsonb("tests").$type<Record<string, unknown>>(),
  installedAt: timestamp("installed_at").notNull().defaultNow(),
  testedAt: timestamp("tested_at"),
}, (table) => ({
  userIdx: index("idx_industry_pack_installs_user").on(table.userId, table.installedAt),
}));

/** IND-06: one row per billable action (SMS segments, WhatsApp, emails, prospect lookups, AI tokens, call minutes, properties). */
export const usageEvents = pgTable("usage_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  quantity: decimal("quantity", { precision: 14, scale: 3 }).notNull(),
  credits: integer("credits").notNull().default(0), // overage charged for this record
  overage: boolean("overage").notNull().default(false),
  ref: text("ref"), // the action (message id, call id …): one record per action
  meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  userKindIdx: index("idx_usage_events_user_kind").on(table.userId, table.kind, table.createdAt),
  refUnique: uniqueIndex("uq_usage_events_ref").on(table.userId, table.kind, table.ref).where(sql`ref IS NOT NULL`),
}));

export type ProspectSource = typeof prospectSources.$inferSelect;
export type Prospect = typeof prospects.$inferSelect;
export type ProspectDataPoint = typeof prospectDataPoints.$inferSelect;

// ── CMP-02: unsubscribe, suppression and consent for all messaging ──────────────────
// Every marketing / outreach send goes through server/messaging-compliance/precheck.ts.
// See docs/CMP-01-02_EMAIL_SENDING_AND_CONSENT.md.

/**
 * Addresses a workspace must not message. scope "marketing" (an unsubscribe) still allows
 * transactional messages; scope "all" (STOP, hard bounce, complaint, manual) blocks everything.
 * channel "all" = every channel.
 */
export const messagingSuppressions = pgTable("messaging_suppressions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  channel: text("channel").notNull(), // email | sms | whatsapp | all
  address: text("address").notNull(), // as received: email, or phone number
  matchKey: text("match_key").notNull(), // lower-case email, or last 10 digits of a phone
  scope: text("scope").notNull().default("all"), // marketing | all
  reason: text("reason").notNull(), // unsubscribe | stop | hard_bounce | complaint | manual | import | preference_centre
  source: text("source"), // where it came from: one-click link, Twilio inbound, Resend webhook, staff name …
  detail: text("detail"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  keyUnique: uniqueIndex("uq_messaging_suppressions_key").on(table.userId, table.channel, table.matchKey),
  lookupIdx: index("idx_messaging_suppressions_lookup").on(table.userId, table.matchKey),
}));

/** History of consent per contact and channel: the exportable proof. */
export const consentEvents = pgTable("consent_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  globalContactId: varchar("global_contact_id").references(() => globalContacts.id, { onDelete: "set null" }),
  channel: text("channel").notNull(), // email | sms | whatsapp | call
  address: text("address").notNull(),
  matchKey: text("match_key").notNull(),
  status: text("status").notNull(), // granted | denied | pending
  // single_opt_in | double_opt_in | confirmed | import | manual | form | unsubscribe | resubscribe | stop | start | hard_bounce | complaint
  method: text("method").notNull(),
  source: text("source"),
  proof: text("proof"),
  ip: text("ip"),
  userAgent: text("user_agent"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  contactIdx: index("idx_consent_events_contact").on(table.globalContactId, table.createdAt),
  keyIdx: index("idx_consent_events_key").on(table.userId, table.matchKey, table.createdAt),
}));

// ── CMP-01: bulk email sending (separate from system email) ──────────────────────────

/** A workspace's own sending domain on the bulk email provider. */
export const emailSendingDomains = pgTable("email_sending_domains", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  domain: text("domain").notNull(),
  provider: text("provider").notNull().default("resend"),
  providerDomainId: text("provider_domain_id"),
  // True when the domain already existed in the platform's provider account (e.g. the system-email
  // domain) and was reused rather than created: removing it here must not delete it at the provider.
  providerDomainShared: boolean("provider_domain_shared").notNull().default(false),
  status: text("status").notNull().default("pending"), // pending | verified | failed
  // DNS records to publish, with their last check: [{ purpose, type, name, value, priority?, required, status, checkedValue? }]
  records: jsonb("records").$type<Record<string, unknown>[]>().notNull().default(sql`'[]'::jsonb`),
  trackingSubdomain: text("tracking_subdomain"), // e.g. links → links.example.com CNAME to the app
  fromName: text("from_name"),
  fromLocalPart: text("from_local_part").notNull().default("hello"),
  maxPerMinute: integer("max_per_minute").notNull().default(60),
  lastCheckedAt: timestamp("last_checked_at"),
  verifiedAt: timestamp("verified_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  domainUnique: uniqueIndex("uq_email_sending_domains_domain").on(table.domain),
  userIdx: index("idx_email_sending_domains_user").on(table.userId),
}));

/** Sends per domain per minute / day, for throttling and warm-up. */
export const emailDomainUsage = pgTable("email_domain_usage", {
  domainId: varchar("domain_id").notNull().references(() => emailSendingDomains.id, { onDelete: "cascade" }),
  window: text("window").notNull(), // minute | day
  windowStart: timestamp("window_start").notNull(),
  count: integer("count").notNull().default(0),
}, (table) => ({
  pk: primaryKey({ columns: [table.domainId, table.window, table.windowStart] }),
}));

/** Every marketing / outreach email sent on the bulk stream, and what happened to it. */
export const bulkEmailMessages = pgTable("bulk_email_messages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  domainId: varchar("domain_id").references(() => emailSendingDomains.id, { onDelete: "set null" }),
  providerMessageId: text("provider_message_id"),
  fromAddress: text("from_address").notNull(),
  toAddress: text("to_address").notNull(),
  subject: text("subject").notNull(),
  category: text("category").notNull().default("marketing"), // marketing | transactional
  status: text("status").notNull(), // sent | delivered | bounced | complained | failed | blocked
  error: text("error"),
  reference: text("reference"), // what sent it: automation run, broadcast, test …
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  providerIdx: index("idx_bulk_email_messages_provider").on(table.providerMessageId),
  userCreatedIdx: index("idx_bulk_email_messages_user").on(table.userId, table.createdAt.desc()),
}));

export type MessagingSuppression = typeof messagingSuppressions.$inferSelect;
export type ConsentEvent = typeof consentEvents.$inferSelect;
export type EmailSendingDomain = typeof emailSendingDomains.$inferSelect;

// ── HHO-02: holiday-home operations: properties, owners, reservations ────────────────
// Reservations come from manual entry, a PMS (HHO-03, server/integrations/providers/hostaway.ts)
// or iCal (HHO-04). See docs/HHO-02-04_PROPERTIES_AND_BOOKINGS.md.

export type ApplianceItem = { name: string; brand?: string; model?: string; serial?: string; warrantyUntil?: string; notes?: string };
export type PropertyPhoto = { url: string; caption?: string };
export type EmergencyContact = { name: string; role?: string; phone?: string; email?: string };

/** A property owner (the person behind it is a unified contact) and how the management fee works. */
export const propertyOwners = pgTable("property_owners", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  globalContactId: varchar("global_contact_id").references(() => globalContacts.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  email: text("email"),
  phone: text("phone"),
  feeType: text("fee_type").notNull().default("percentage"), // percentage | fixed_per_booking | fixed_monthly
  feeValue: decimal("fee_value", { precision: 12, scale: 2 }).notNull().default("0"),
  feeBasis: text("fee_basis").notNull().default("net"), // gross | net (after channel fees)
  notes: text("notes"),
  // HHO-17: the owner's read-only portal link (/o/<token>, hash stored) and monthly statement by email
  portalTokenHash: text("portal_token_hash"),
  portalLinkCreatedAt: timestamp("portal_link_created_at"),
  portalLastSeenAt: timestamp("portal_last_seen_at"),
  statementEmail: boolean("statement_email").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userIdx: index("idx_property_owners_user").on(table.userId),
}));

export const properties = pgTable("properties", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  ownerId: varchar("owner_id").references(() => propertyOwners.id, { onDelete: "set null" }),
  customFields: jsonb("custom_fields").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`), // IND-02
  name: text("name").notNull(),
  addressLine: text("address_line"),
  city: text("city"),
  country: text("country"), // ISO alpha-2
  postalCode: text("postal_code"),
  latitude: doublePrecision("latitude"),
  longitude: doublePrecision("longitude"),
  timezone: text("timezone"),
  bedrooms: integer("bedrooms"),
  bathrooms: decimal("bathrooms", { precision: 4, scale: 1 }),
  maxGuests: integer("max_guests"),
  accessMethod: text("access_method"), // lockbox | smart_lock | keypad | key_handover | concierge | other
  accessDetailsEnc: text("access_details_enc"), // codes / where the key is: encrypted
  wifiName: text("wifi_name"),
  wifiPasswordEnc: text("wifi_password_enc"), // encrypted
  houseRules: text("house_rules"),
  checkInTime: text("check_in_time"), // HH:MM
  checkOutTime: text("check_out_time"),
  checkInInstructions: text("check_in_instructions"),
  checkOutInstructions: text("check_out_instructions"),
  parking: text("parking"),
  appliances: jsonb("appliances").$type<ApplianceItem[]>().notNull().default(sql`'[]'::jsonb`),
  photos: jsonb("photos").$type<PropertyPhoto[]>().notNull().default(sql`'[]'::jsonb`),
  emergencyContacts: jsonb("emergency_contacts").$type<EmergencyContact[]>().notNull().default(sql`'[]'::jsonb`),
  notes: text("notes"),
  // occupied | vacant_dirty | cleaning | inspecting | ready | blocked | maintenance
  status: text("status").notNull().default("ready"),
  statusChangedAt: timestamp("status_changed_at").notNull().defaultNow(),
  restockTaskId: varchar("restock_task_id"), // HHO-16: the open "restock supplies" task (one at a time)
  archivedAt: timestamp("archived_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userIdx: index("idx_properties_user").on(table.userId),
}));

/** A property as it is known in an outside system (a PMS listing). */
export const propertyExternalLinks = pgTable("property_external_links", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  propertyId: varchar("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  source: text("source").notNull(), // hostaway | guesty | …
  connectionId: varchar("connection_id").references(() => integrationConnections.id, { onDelete: "set null" }),
  externalId: text("external_id").notNull(),
  lastSyncedAt: timestamp("last_synced_at"),
}, (table) => ({
  externalUnique: uniqueIndex("uq_property_external_links").on(table.userId, table.source, table.externalId),
  propertyIdx: index("idx_property_external_links_property").on(table.propertyId),
}));

export const reservations = pgTable("reservations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  propertyId: varchar("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
  source: text("source").notNull().default("manual"), // manual | hostaway | ical
  sourceRef: varchar("source_ref"), // the connection or iCal feed it came from
  externalId: text("external_id"), // id in the PMS, or the iCal event UID
  channel: text("channel").notNull().default("direct"), // airbnb | booking_com | vrbo | direct | other
  kind: text("kind").notNull().default("booking"), // booking | block (owner stay, not available)
  status: text("status").notNull().default("confirmed"), // inquiry | pending | confirmed | cancelled
  guestContactId: varchar("guest_contact_id").references(() => globalContacts.id, { onDelete: "set null" }),
  guestName: text("guest_name"),
  guestEmail: text("guest_email"),
  guestPhone: text("guest_phone"),
  guestsCount: integer("guests_count"),
  checkIn: date("check_in", { mode: "string" }).notNull(), // property-local date
  checkOut: date("check_out", { mode: "string" }).notNull(),
  /** HHO-06: this guest's own times (early check-in / late checkout), HH:MM; else the property's. */
  arrivalTime: text("arrival_time"),
  departureTime: text("departure_time"),
  totalAmount: decimal("total_amount", { precision: 12, scale: 2 }),
  payoutAmount: decimal("payout_amount", { precision: 12, scale: 2 }),
  currency: text("currency"),
  notes: text("notes"),
  /** Another active reservation of the same property that overlaps this one (double booking). */
  conflictWithId: varchar("conflict_with_id"),
  cancelledAt: timestamp("cancelled_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  externalUnique: uniqueIndex("uq_reservations_external").on(table.userId, table.source, table.externalId).where(sql`external_id IS NOT NULL`),
  propertyDatesIdx: index("idx_reservations_property_dates").on(table.propertyId, table.checkIn, table.checkOut),
  userDatesIdx: index("idx_reservations_user_dates").on(table.userId, table.checkIn),
}));

/** HHO-04: iCal links per property and channel, polled every 15 minutes. */
export const propertyIcalFeeds = pgTable("property_ical_feeds", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  propertyId: varchar("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  channel: text("channel").notNull(), // airbnb | booking_com | vrbo | other
  urlEnc: text("url_enc").notNull(), // the link contains a secret token: encrypted
  urlHint: text("url_hint").notNull(), // host + masked path, for display
  lastPolledAt: timestamp("last_polled_at"),
  lastStatus: text("last_status"), // ok | failed
  lastError: text("last_error"),
  eventCount: integer("event_count").notNull().default(0),
  nextPollAt: timestamp("next_poll_at").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  propertyIdx: index("idx_property_ical_feeds_property").on(table.propertyId),
  dueIdx: index("idx_property_ical_feeds_due").on(table.nextPollAt),
}));

export type Property = typeof properties.$inferSelect;
export type Reservation = typeof reservations.$inferSelect;
export type PropertyOwner = typeof propertyOwners.$inferSelect;

// ── HHO-07 / HHO-12: guest issues, maintenance tickets, suppliers, spend rules; FIN-01 ledger ──
// Core of HHO-08 (tickets) and HHO-09 (suppliers), built so those cards extend these tables. See docs/HHO-07-12_ISSUES_AND_APPROVALS.md.

/** HHO-09 core: a company or person who fixes things (plumber, AC technician, locksmith …). */
export const suppliers = pgTable("suppliers", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  globalContactId: varchar("global_contact_id").references(() => globalContacts.id, { onDelete: "set null" }),
  name: text("name").notNull(), // company
  contactName: text("contact_name"),
  phone: text("phone"),
  whatsapp: text("whatsapp"), // E.164; job requests go here first
  email: text("email"),
  categories: text("categories").array().notNull().default(sql`'{}'::text[]`), // ticket categories they cover
  // HHO-09: cities / areas they serve (none = everywhere), matched like field staff areas (shared/staff.ts coversArea)
  serviceAreas: text("service_areas").array().notNull().default(sql`'{}'::text[]`),
  workingHours: jsonb("working_hours").$type<{ days: number[]; start: string; end: string } | null>(), // null = any time
  calloutFee: decimal("callout_fee", { precision: 12, scale: 2 }),
  typicalRates: text("typical_rates"), // e.g. "AED 150 / hour, parts extra"
  paymentTerms: text("payment_terms"), // e.g. "on completion", "30 days"
  currency: text("currency"),
  preferred: boolean("preferred").notNull().default(false),
  notes: text("notes"),
  archivedAt: timestamp("archived_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userIdx: index("idx_suppliers_user").on(table.userId),
}));

/** HHO-09: a supplier's documents (trade licence, insurance …) with their expiry; files are private (data/suppliers). */
export const supplierDocuments = pgTable("supplier_documents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  supplierId: varchar("supplier_id").notNull().references(() => suppliers.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // trade_licence | insurance | certificate | contract | other
  file: jsonb("file").$type<FinanceAttachment>().notNull(),
  expiresOn: date("expires_on", { mode: "string" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  supplierIdx: index("idx_supplier_documents_supplier").on(table.supplierId),
}));

/** HHO-08 core: one operational issue from report to fix. */
export const maintenanceTickets = pgTable("maintenance_tickets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  number: integer("number").notNull(), // per account: #1, #2 …
  customFields: jsonb("custom_fields").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`), // IND-02
  propertyId: varchar("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
  reservationId: varchar("reservation_id").references(() => reservations.id, { onDelete: "set null" }),
  conversationId: varchar("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
  guestContactId: varchar("guest_contact_id").references(() => globalContacts.id, { onDelete: "set null" }),
  // ac | wifi | plumbing | electrical | appliance | lock_access | cleaning | pest | other
  category: text("category").notNull(),
  urgency: text("urgency").notNull(), // emergency | same_day | can_wait
  safetyFlags: text("safety_flags").array().notNull().default(sql`'{}'::text[]`),
  title: text("title").notNull(),
  description: text("description"),
  appliance: jsonb("appliance").$type<ApplianceItem | null>(), // the property's appliance it is about
  photos: jsonb("photos").$type<Array<{ url: string; caption?: string | null }>>().notNull().default(sql`'[]'::jsonb`),
  // reported → triaged → quoting → awaiting_approval → scheduled → in_progress → resolved → verified → closed (+ cancelled)
  status: text("status").notNull().default("reported"),
  supplierId: varchar("supplier_id").references(() => suppliers.id, { onDelete: "set null" }),
  scheduledFor: timestamp("scheduled_for"),
  etaNote: text("eta_note"), // what the guest is told, e.g. "today between 4 and 6 pm"
  source: text("source").notNull().default("staff"), // ai | staff
  // HHO-09: the host's rating of the supplier's work on this ticket (1–5), for the supplier's stats
  supplierRating: integer("supplier_rating"),
  supplierRatingNote: text("supplier_rating_note"),
  // HHO-13: photos and documents the supplier sent (completion photos, quote / invoice PDFs), private files
  files: jsonb("files").$type<Array<FinanceAttachment & { source: string; kind: string }>>().notNull().default(sql`'[]'::jsonb`),
  fixCheckAt: timestamp("fix_check_at"), // when the guest was asked whether it is fixed (closes on yes, or after the timeout)
  resolvedAt: timestamp("resolved_at"),
  closedAt: timestamp("closed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  numberUnique: uniqueIndex("uq_maintenance_tickets_number").on(table.userId, table.number),
  userStatusIdx: index("idx_maintenance_tickets_user_status").on(table.userId, table.status),
  propertyIdx: index("idx_maintenance_tickets_property").on(table.propertyId),
}));

/** The ticket's timeline: every status change, note, guest update, approval and booking. */
export const maintenanceTicketEvents = pgTable("maintenance_ticket_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  ticketId: varchar("ticket_id").notNull().references(() => maintenanceTickets.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: text("type").notNull(), // created | status | note | guest_update | approval | supplier_booked | expense | alert | escalation
  message: text("message").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  actorType: text("actor_type").notNull().default("system"), // system | ai | user | team_member | property_owner | staff | guest | supplier
  actorId: varchar("actor_id"),
  actorLabel: text("actor_label"), // HHO-08: who it was, by name at the time ("Aisha", "Owner: John", "Spend rule")
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  ticketIdx: index("idx_maintenance_ticket_events_ticket").on(table.ticketId, table.createdAt),
}));

/** HHO-08: overdue escalations already sent, so each (stage, level, deadline) is escalated once. */
export const maintenanceTicketEscalations = pgTable("maintenance_ticket_escalations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  ticketId: varchar("ticket_id").notNull().references(() => maintenanceTickets.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // "<stage>:<level>:<deadline ISO>"
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  kindUnique: uniqueIndex("uq_maintenance_ticket_escalations").on(table.ticketId, table.kind),
}));

/** HHO-10: a quote round — suppliers asked to quote for a ticket until the deadline; then HHO-11 recommends one. */
export const maintenanceQuoteRounds = pgTable("maintenance_quote_rounds", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  ticketId: varchar("ticket_id").notNull().references(() => maintenanceTickets.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("open"), // open | closed | cancelled
  deadlineAt: timestamp("deadline_at").notNull(),
  timeWindow: text("time_window"), // when the work should happen, as told to suppliers ("today", "after 2 pm")
  closedAt: timestamp("closed_at"),
  closeReason: text("close_reason"), // all_answered | deadline | chosen | cancelled
  recommendedRequestId: varchar("recommended_request_id"), // HHO-11: the supplier request whose quote is recommended
  recommendationReason: text("recommendation_reason"),
  approvalRequestId: varchar("approval_request_id"), // the decision sent to the host (PLT-07)
  createdByType: text("created_by_type").notNull().default("system"),
  createdById: varchar("created_by_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  ticketIdx: index("idx_maintenance_quote_rounds_ticket").on(table.ticketId),
  openUnique: uniqueIndex("uq_maintenance_quote_rounds_open").on(table.ticketId).where(sql`status = 'open'`),
  deadlineIdx: index("idx_maintenance_quote_rounds_deadline").on(table.deadlineAt).where(sql`status = 'open'`),
}));

/**
 * HHO-10 / HHO-13: one supplier asked about one ticket — first for a quote (in a round), then, if
 * chosen, the job itself. The supplier answers on WhatsApp or on their private link (/q/<token>).
 */
export const maintenanceSupplierRequests = pgTable("maintenance_supplier_requests", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  ticketId: varchar("ticket_id").notNull().references(() => maintenanceTickets.id, { onDelete: "cascade" }),
  roundId: varchar("round_id").references(() => maintenanceQuoteRounds.id, { onDelete: "cascade" }), // null = booked directly
  supplierId: varchar("supplier_id").notNull().references(() => suppliers.id, { onDelete: "cascade" }),
  // sent | failed | quoted | declined | no_response | booked | lost | withdrawn
  status: text("status").notNull().default("sent"),
  channel: text("channel"), // whatsapp | email | null (not delivered)
  toAddress: text("to_address"),
  tokenHash: text("token_hash").notNull(), // the private link's token, hashed
  error: text("error"),
  sentAt: timestamp("sent_at"),
  remindedAt: timestamp("reminded_at"),
  repliedAt: timestamp("replied_at"),
  // The quote as understood from their reply (or typed on the link / by staff)
  amount: decimal("amount", { precision: 12, scale: 2 }),
  currency: text("currency"),
  earliestAt: timestamp("earliest_at"),
  earliestText: text("earliest_text"),
  inclusions: text("inclusions"),
  warranty: text("warranty"),
  validUntil: date("valid_until", { mode: "string" }),
  quoteNotes: text("quote_notes"),
  readBy: text("read_by"), // rules | ai | link | staff
  quoteId: varchar("quote_id").references(() => financeRecords.id, { onDelete: "set null" }), // FIN-01 quote
  // HHO-13: the job
  bookedAt: timestamp("booked_at"),
  confirmedAt: timestamp("confirmed_at"),
  visitRemindedAt: timestamp("visit_reminded_at"),
  completedAt: timestamp("completed_at"),
  finalAmount: decimal("final_amount", { precision: 12, scale: 2 }),
  invoiceId: varchar("invoice_id").references(() => financeRecords.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  ticketIdx: index("idx_maintenance_supplier_requests_ticket").on(table.ticketId),
  roundIdx: index("idx_maintenance_supplier_requests_round").on(table.roundId),
  supplierIdx: index("idx_maintenance_supplier_requests_supplier").on(table.supplierId, table.status),
  tokenUnique: uniqueIndex("uq_maintenance_supplier_requests_token").on(table.tokenHash),
}));

/**
 * HHO-07: a problem a guest reported in a conversation. Some categories (Wi-Fi, AC) get
 * troubleshooting steps first; a ticket is opened only if they don't help.
 */
export const guestIssues = pgTable("guest_issues", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  conversationId: varchar("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  propertyId: varchar("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
  reservationId: varchar("reservation_id").references(() => reservations.id, { onDelete: "set null" }),
  category: text("category").notNull(),
  urgency: text("urgency").notNull(),
  safetyFlags: text("safety_flags").array().notNull().default(sql`'{}'::text[]`),
  report: text("report").notNull(), // the guest's words
  status: text("status").notNull(), // troubleshooting | ticketed | solved_by_guest
  ticketId: varchar("ticket_id").references(() => maintenanceTickets.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  openIdx: index("idx_guest_issues_open").on(table.conversationId).where(sql`status = 'troubleshooting'`),
}));

/**
 * FIN-01: the operational finance ledger. Every estimate, quote, approved expense, invoice, payment,
 * refund and revenue is one row; parent_id links a record to the one it came from (quote → expense
 * → invoice → payment). Types, statuses and transitions: shared/finance.ts. Status changes are
 * written to audit_log (entity_type "finance_record"). Records are voided, never deleted.
 */
export const financeRecords = pgTable("finance_records", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  number: integer("number").notNull(), // per account, shown as #12
  type: text("type").notNull(), // estimate | quote | expense | invoice | payment | refund | revenue
  direction: text("direction").notNull(), // cost | income
  status: text("status").notNull(),
  parentId: varchar("parent_id").references((): AnyPgColumn => financeRecords.id, { onDelete: "no action" }),
  category: text("category").notNull(),
  description: text("description").notNull(),
  reference: text("reference"), // supplier's invoice number, payment reference
  amount: decimal("amount", { precision: 14, scale: 2 }).notNull(), // before tax
  taxRate: decimal("tax_rate", { precision: 6, scale: 3 }).notNull().default("0"),
  taxAmount: decimal("tax_amount", { precision: 14, scale: 2 }).notNull().default("0"),
  total: decimal("total", { precision: 14, scale: 2 }).notNull(),
  currency: text("currency").notNull(),
  recordDate: date("record_date", { mode: "string" }).notNull(),
  dueDate: date("due_date", { mode: "string" }),
  paymentMethod: text("payment_method"),
  // What it belongs to
  propertyId: varchar("property_id").references(() => properties.id, { onDelete: "set null" }),
  ownerId: varchar("owner_id").references(() => propertyOwners.id, { onDelete: "set null" }),
  reservationId: varchar("reservation_id").references(() => reservations.id, { onDelete: "set null" }),
  contactId: varchar("contact_id").references(() => globalContacts.id, { onDelete: "set null" }), // the customer
  ticketId: varchar("ticket_id").references(() => maintenanceTickets.id, { onDelete: "set null" }),
  supplierId: varchar("supplier_id").references(() => suppliers.id, { onDelete: "set null" }),
  campaignId: varchar("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  taskId: varchar("task_id"), // OPS-01 adds the tasks table and this foreign key
  department: text("department"),
  // How it was approved (quotes / expenses)
  approvalRequestId: varchar("approval_request_id").references(() => approvalRequests.id, { onDelete: "set null" }),
  approvedVia: text("approved_via"), // auto_rule | approval | staff
  spendRuleId: varchar("spend_rule_id"),
  // [{ id, name, mime, size, uploadedAt }]; the files are private (server/finance/attachments.ts)
  attachments: jsonb("attachments").$type<FinanceAttachment[]>().notNull().default(sql`'[]'::jsonb`),
  notes: text("notes"),
  createdByType: text("created_by_type").notNull(), // user | team_member | ai | system
  createdById: varchar("created_by_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  numberUnique: uniqueIndex("uq_finance_records_number").on(table.userId, table.number),
  userDateIdx: index("idx_finance_records_user_date").on(table.userId, table.recordDate),
  parentIdx: index("idx_finance_records_parent").on(table.parentId),
  ticketIdx: index("idx_finance_records_ticket").on(table.ticketId),
  propertyIdx: index("idx_finance_records_property").on(table.propertyId),
  supplierIdx: index("idx_finance_records_supplier").on(table.supplierId),
  // FIN-04: one live booking-revenue record per reservation (server/finance/booking-revenue.ts)
  bookingRevenueUnique: uniqueIndex("uq_finance_records_booking_revenue").on(table.reservationId).where(sql`type = 'revenue' AND status = 'recorded' AND category = 'booking_income'`),
  typeCheck: check("chk_finance_records_type", sql`type IN ('estimate', 'quote', 'expense', 'invoice', 'payment', 'refund', 'revenue')`),
  directionCheck: check("chk_finance_records_direction", sql`direction IN ('cost', 'income')`),
  amountsCheck: check("chk_finance_records_amounts", sql`amount >= 0 AND tax_rate >= 0 AND tax_rate <= 100 AND total >= 0`),
}));

export type FinanceAttachment = { id: string; name: string; mime: string; size: number; uploadedAt: string };

/**
 * FIN-02: a supplier invoice or receipt that arrived (WhatsApp, email, upload), what the AI read
 * from it and what it became. Low confidence or no match → waits for review.
 */
export const financeDocuments = pgTable("finance_documents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  source: text("source").notNull(), // whatsapp | email | upload
  sender: text("sender"), // phone or email it came from
  file: jsonb("file").$type<FinanceAttachment>().notNull(), // private file (finance store)
  status: text("status").notNull().default("processing"), // processing | needs_review | recorded | not_invoice | discarded | failed
  extracted: jsonb("extracted").$type<Record<string, unknown>>(),
  confidence: real("confidence"),
  issues: text("issues").array().notNull().default(sql`'{}'::text[]`), // why it needs a look / mismatches
  supplierId: varchar("supplier_id").references(() => suppliers.id, { onDelete: "set null" }),
  ticketId: varchar("ticket_id").references(() => maintenanceTickets.id, { onDelete: "set null" }),
  expenseId: varchar("expense_id").references(() => financeRecords.id, { onDelete: "set null" }),
  recordId: varchar("record_id").references(() => financeRecords.id, { onDelete: "set null" }), // the invoice it became
  error: text("error"),
  reviewedBy: varchar("reviewed_by"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userStatusIdx: index("idx_finance_documents_user_status").on(table.userId, table.status, table.createdAt),
}));

/**
 * FIN-05: a financial problem found by the checks (server/finance/checks.ts) — open until it is
 * fixed (resolved by itself when the rule no longer applies), resolved or dismissed with a note.
 */
export const financeFlags = pgTable("finance_flags", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  rule: text("rule").notNull(), // missing_invoice | duplicate | overdue | invoice_mismatch | budget_overrun
  key: text("key").notNull(), // what the flag is about, e.g. "overdue:<record id>" (one flag per key)
  recordId: varchar("record_id").references(() => financeRecords.id, { onDelete: "cascade" }),
  relatedIds: text("related_ids").array().notNull().default(sql`'{}'::text[]`),
  link: text("link").notNull(), // where to look (the record, or the report)
  title: text("title").notNull(),
  detail: text("detail"),
  amount: decimal("amount", { precision: 14, scale: 2 }),
  currency: text("currency"),
  status: text("status").notNull().default("open"), // open | resolved | dismissed
  note: text("note"),
  autoResolved: boolean("auto_resolved").notNull().default(false),
  resolvedByType: text("resolved_by_type"),
  resolvedById: varchar("resolved_by_id"),
  resolvedAt: timestamp("resolved_at"),
  firstSeenAt: timestamp("first_seen_at").notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at").notNull().defaultNow(),
}, (table) => ({
  keyUnique: uniqueIndex("uq_finance_flags_key").on(table.userId, table.key),
  userStatusIdx: index("idx_finance_flags_user_status").on(table.userId, table.status),
}));

/** FIN-05: a monthly spending budget (per property and / or category; none = the whole account). */
export const financeBudgets = pgTable("finance_budgets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  propertyId: varchar("property_id").references(() => properties.id, { onDelete: "cascade" }),
  category: text("category"),
  monthlyAmount: decimal("monthly_amount", { precision: 14, scale: 2 }).notNull(),
  currency: text("currency").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  userIdx: index("idx_finance_budgets_user").on(table.userId),
}));

/** HHO-16: a consumable kept at a property (toilet paper, coffee, towels) with its par level. */
export const propertySupplies = pgTable("property_supplies", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  propertyId: varchar("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  category: text("category").notNull().default("other"), // toiletries | linen | kitchen | cleaning | other
  unit: text("unit"), // rolls, bottles, sets …
  parLevel: integer("par_level").notNull(), // what a full stock is
  reorderLevel: integer("reorder_level").notNull(), // at or below this, it is restocked
  onHand: integer("on_hand").notNull().default(0),
  unitCost: decimal("unit_cost", { precision: 12, scale: 2 }),
  archivedAt: timestamp("archived_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  propertyIdx: index("idx_property_supplies_property").on(table.propertyId),
}));

/** HHO-16: every change to a supply's stock — used (reported by a cleaner), restocked, counted. */
export const supplyMovements = pgTable("supply_movements", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  supplyId: varchar("supply_id").notNull().references(() => propertySupplies.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // used | restocked | counted
  change: integer("change").notNull(),
  onHandAfter: integer("on_hand_after").notNull(),
  taskId: varchar("task_id"),
  financeRecordId: varchar("finance_record_id").references(() => financeRecords.id, { onDelete: "set null" }),
  note: text("note"),
  actorType: text("actor_type").notNull(),
  actorId: varchar("actor_id"),
  actorLabel: text("actor_label"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  supplyIdx: index("idx_supply_movements_supply").on(table.supplyId, table.createdAt),
}));

/**
 * HHO-05: guest messages the concierge sends or waits to send — scheduled ones per booking (one of
 * each kind) and, in approval mode, AI replies waiting for the host.
 */
export const guestMessageOutbox = pgTable("guest_message_outbox", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  reservationId: varchar("reservation_id").references(() => reservations.id, { onDelete: "cascade" }),
  conversationId: varchar("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
  // confirmation | pre_arrival | check_in | mid_stay | checkout_reminder | review_request | reply
  kind: text("kind").notNull(),
  body: text("body").notNull(),
  status: text("status").notNull(), // pending_approval | sent | failed | rejected
  channel: text("channel"), // pms | whatsapp | email
  error: text("error"),
  dueAt: timestamp("due_at"),
  sentAt: timestamp("sent_at"),
  decidedByType: text("decided_by_type"),
  decidedById: varchar("decided_by_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  oncePerBooking: uniqueIndex("uq_guest_message_outbox_kind").on(table.reservationId, table.kind).where(sql`kind <> 'reply'`),
  userStatusIdx: index("idx_guest_message_outbox_user").on(table.userId, table.status, table.createdAt),
}));

/** FIN-04 / HHO-17: scheduled sends already made (monthly report, owner statements), so each goes once. */
export const financeScheduledSends = pgTable("finance_scheduled_sends", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // report | owner_statement
  ref: text("ref").notNull().default(""), // owner id for statements
  period: text("period").notNull(), // YYYY-MM
  result: text("result"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  once: uniqueIndex("uq_finance_scheduled_sends").on(table.userId, table.kind, table.ref, table.period),
}));

/** HHO-14: a smart lock on a property (provider "test" simulates one; real platforms plug in the same way). */
export const smartLocks = pgTable("smart_locks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  propertyId: varchar("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(), // test | (nuki, ttlock … later)
  name: text("name").notNull(),
  externalId: text("external_id"), // the device id on the provider
  credentialsEnc: text("credentials_enc"), // provider credentials, encrypted
  batteryLevel: integer("battery_level"),
  online: boolean("online").notNull().default(true),
  batteryTaskId: varchar("battery_task_id"), // the open "replace batteries" task (one at a time)
  lastEventAt: timestamp("last_event_at"),
  archivedAt: timestamp("archived_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  propertyIdx: index("idx_smart_locks_property").on(table.propertyId),
}));

/** HHO-14: a time-limited door code — per reservation (the stay) or per supplier visit (the visit window). */
export const lockAccessCodes = pgTable("lock_access_codes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  lockId: varchar("lock_id").notNull().references(() => smartLocks.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // reservation | supplier | manual
  reservationId: varchar("reservation_id").references(() => reservations.id, { onDelete: "cascade" }),
  ticketId: varchar("ticket_id").references(() => maintenanceTickets.id, { onDelete: "cascade" }),
  supplierRequestId: varchar("supplier_request_id"),
  label: text("label").notNull(), // "Sara Khan (stay)", "Key Masters (job #12)"
  codeEnc: text("code_enc").notNull(), // the code, encrypted
  externalCodeId: text("external_code_id"), // its id on the provider
  startsAt: timestamp("starts_at").notNull(),
  endsAt: timestamp("ends_at").notNull(),
  status: text("status").notNull().default("active"), // active | revoked | expired | failed
  error: text("error"),
  revokedAt: timestamp("revoked_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  lockIdx: index("idx_lock_access_codes_lock").on(table.lockId, table.status),
  reservationIdx: index("idx_lock_access_codes_reservation").on(table.reservationId),
  ticketIdx: index("idx_lock_access_codes_ticket").on(table.ticketId),
}));

/** HHO-14: what a lock reported (battery, failed attempts, a code used, offline). */
export const lockEvents = pgTable("lock_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  lockId: varchar("lock_id").notNull().references(() => smartLocks.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: text("type").notNull(), // battery | failed_attempts | code_used | code_rejected | offline | online
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  lockIdx: index("idx_lock_events_lock").on(table.lockId, table.createdAt),
}));

/**
 * OPS-01: the task engine, one for every industry (cleaners, technicians, sales, support).
 * Rules: shared/tasks.ts. A task is linked to what it is about (property, reservation, ticket,
 * contact, campaign) and shows on that page. Every change is a task_events row (append-only).
 */
export const tasks = pgTable("tasks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  number: integer("number").notNull(), // per account, shown as #12
  customFields: jsonb("custom_fields").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`), // IND-02
  type: text("type").notNull(),
  title: text("title").notNull(),
  description: text("description"),
  status: text("status").notNull().default("pending"),
  statusReason: text("status_reason"), // why it is delayed / blocked / cancelled
  priority: text("priority").notNull().default("normal"),
  source: text("source").notNull(), // user | automation | ai | system
  assigneeType: text("assignee_type"), // user | team_member | staff (OPS-02 field staff, no login)
  assigneeId: varchar("assignee_id"),
  dueAt: timestamp("due_at"),
  // OPS-04: a hard deadline the task depends on (a turnover: the next guests' arrival). Priority
  // rises as it nears; the owner is alerted if the task is unfinished shortly before it.
  deadlineAt: timestamp("deadline_at"),
  deadlineLabel: text("deadline_label"), // e.g. "Next guests arrive"
  startedAt: timestamp("started_at"),
  completedAt: timestamp("completed_at"),
  // What it is about
  propertyId: varchar("property_id").references(() => properties.id, { onDelete: "set null" }),
  reservationId: varchar("reservation_id").references(() => reservations.id, { onDelete: "set null" }),
  ticketId: varchar("ticket_id").references(() => maintenanceTickets.id, { onDelete: "set null" }),
  contactId: varchar("contact_id").references(() => globalContacts.id, { onDelete: "set null" }), // lead / customer
  campaignId: varchar("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  location: text("location"),
  latitude: doublePrecision("latitude"),
  longitude: doublePrecision("longitude"),
  checklist: jsonb("checklist").$type<Array<{ id: string; text: string; done: boolean; doneAt?: string | null; doneBy?: string | null }>>().notNull().default(sql`'[]'::jsonb`),
  attachments: jsonb("attachments").$type<FinanceAttachment[]>().notNull().default(sql`'[]'::jsonb`),
  createdByType: text("created_by_type").notNull(), // user | team_member | ai | automation | system
  createdById: varchar("created_by_id"),
  automationRunId: varchar("automation_run_id"),
  // OPS-06: made from a template / by a repeating schedule (one task per occurrence and target).
  templateId: varchar("template_id").references((): AnyPgColumn => taskTemplates.id, { onDelete: "set null" }),
  scheduleId: varchar("schedule_id").references((): AnyPgColumn => taskSchedules.id, { onDelete: "set null" }),
  occurrenceOn: date("occurrence_on", { mode: "string" }),
  overdueNotifiedAt: timestamp("overdue_notified_at"), // task_overdue automations fired
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  numberUnique: uniqueIndex("uq_tasks_number").on(table.userId, table.number),
  // One live turnover per booking (a cancelled one may be followed by a new one).
  turnoverUnique: uniqueIndex("uq_tasks_turnover_reservation").on(table.reservationId).where(sql`type = 'turnover' AND status <> 'cancelled'`),
  // HHO-06: the inspection after a booking's turnover clean, at most one live one
  inspectionUnique: uniqueIndex("uq_tasks_inspection_reservation").on(table.reservationId).where(sql`type = 'inspection' AND status <> 'cancelled'`),
  // OPS-06: a schedule makes each occurrence once per property / customer.
  occurrenceUnique: uniqueIndex("uq_tasks_schedule_occurrence").on(table.scheduleId, table.occurrenceOn, sql`coalesce(${table.propertyId}, '')`, sql`coalesce(${table.contactId}, '')`).where(sql`schedule_id IS NOT NULL`),
  userStatusDueIdx: index("idx_tasks_user_status_due").on(table.userId, table.status, table.dueAt),
  assigneeIdx: index("idx_tasks_assignee").on(table.userId, table.assigneeType, table.assigneeId),
  propertyIdx: index("idx_tasks_property").on(table.propertyId),
  reservationIdx: index("idx_tasks_reservation").on(table.reservationId),
  ticketIdx: index("idx_tasks_ticket").on(table.ticketId),
  contactIdx: index("idx_tasks_contact").on(table.contactId),
  campaignIdx: index("idx_tasks_campaign").on(table.campaignId),
  typeCheck: check("chk_tasks_type", sql`type IN ('turnover', 'cleaning', 'maintenance', 'inspection', 'delivery', 'follow_up', 'call', 'meeting', 'support', 'general')`),
  statusCheck: check("chk_tasks_status", sql`status IN ('pending', 'accepted', 'in_progress', 'completed', 'delayed', 'blocked', 'cancelled')`),
  priorityCheck: check("chk_tasks_priority", sql`priority IN ('low', 'normal', 'high', 'urgent')`),
  assigneeCheck: check("chk_tasks_assignee", sql`(assignee_type IS NULL) = (assignee_id IS NULL) AND (assignee_type IS NULL OR assignee_type IN ('user', 'team_member', 'staff'))`),
}));

/** OPS-01: a task's history — created, every status change (with time and actor), comments, edits. */
export const taskEvents = pgTable("task_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  taskId: varchar("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // created | status | assigned | updated | comment | checklist | attachment
  fromStatus: text("from_status"),
  toStatus: text("to_status"),
  message: text("message").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  actorType: text("actor_type").notNull(), // user | team_member | ai | automation | system
  actorId: varchar("actor_id"),
  actorLabel: text("actor_label"), // the name at the time, for the history
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  taskIdx: index("idx_task_events_task").on(table.taskId, table.createdAt),
}));

export type Task = typeof tasks.$inferSelect;
export type TaskEvent = typeof taskEvents.$inferSelect;

/**
 * OPS-02: field staff — cleaners, technicians, inspectors who may never log in. A name and a
 * WhatsApp / phone number are enough; skills, areas and working hours drive assignment
 * suggestions (shared/staff.ts). Office users stay in team_members (they log in).
 */
export const fieldStaff = pgTable("field_staff", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  role: text("role").notNull().default("cleaner"),
  phone: text("phone"), // E.164
  channel: text("channel").notNull().default("whatsapp"), // whatsapp | sms
  email: text("email"),
  languages: text("languages").array().notNull().default(sql`'{}'::text[]`),
  skills: text("skills").array().notNull().default(sql`'{}'::text[]`),
  areas: text("areas").array().notNull().default(sql`'{}'::text[]`),
  workingHours: jsonb("working_hours").$type<{ days: number[]; start: string; end: string }>(), // NULL = any time
  costRate: decimal("cost_rate", { precision: 12, scale: 2 }),
  costUnit: text("cost_unit"), // hour | job
  notes: text("notes"),
  // OPS-05: their personal staff-app link (/s/<token>); only the hash is kept. New link = old one stops.
  appTokenHash: text("app_token_hash"),
  appTokenCreatedAt: timestamp("app_token_created_at"),
  archivedAt: timestamp("archived_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userIdx: index("idx_field_staff_user").on(table.userId),
  appTokenUnique: uniqueIndex("uq_field_staff_app_token").on(table.appTokenHash).where(sql`app_token_hash IS NOT NULL`),
  phoneUnique: uniqueIndex("uq_field_staff_phone").on(table.userId, table.phone).where(sql`archived_at IS NULL AND phone IS NOT NULL`),
  channelCheck: check("chk_field_staff_channel", sql`channel IN ('whatsapp', 'sms')`),
}));

/** OPS-02: days off (holiday, sick) — the availability calendar. Dates are local to the account. */
export const staffLeave = pgTable("staff_leave", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  staffId: varchar("staff_id").notNull().references(() => fieldStaff.id, { onDelete: "cascade" }),
  startsOn: date("starts_on", { mode: "string" }).notNull(),
  endsOn: date("ends_on", { mode: "string" }).notNull(),
  reason: text("reason"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  staffIdx: index("idx_staff_leave_staff").on(table.staffId, table.startsOn),
  rangeCheck: check("chk_staff_leave_range", sql`ends_on >= starts_on`),
}));

/**
 * OPS-03: a task sent to field staff (WhatsApp / SMS) with its private link (/t/<token>; only a
 * hash is stored). Tracks delivery and the staff member's confirmation; replies go to task_events.
 */
export const taskDispatches = pgTable("task_dispatches", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  taskId: varchar("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  staffId: varchar("staff_id").notNull().references(() => fieldStaff.id, { onDelete: "cascade" }),
  channel: text("channel").notNull(), // whatsapp | sms
  toAddress: text("to_address").notNull(),
  tokenHash: text("token_hash").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  status: text("status").notNull(), // sent | failed | closed
  messageId: varchar("message_id"), // provider id of the last message sent (delivery / read)
  awaiting: text("awaiting"), // "problem": the next free text is the problem description
  error: text("error"),
  sentAt: timestamp("sent_at"),
  confirmedAt: timestamp("confirmed_at"),
  linkOpenedAt: timestamp("link_opened_at"), // first time the staff member opened /t/<token>
  lastReplyAt: timestamp("last_reply_at"),
  remindedAt: timestamp("reminded_at"),
  escalatedAt: timestamp("escalated_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  tokenUnique: uniqueIndex("uq_task_dispatches_token").on(table.tokenHash),
  taskIdx: index("idx_task_dispatches_task").on(table.taskId),
  staffIdx: index("idx_task_dispatches_staff").on(table.staffId, table.status),
}));

/**
 * OPS-04: follow-ups already done for a task — a reminder before it is due, an overdue alert, a
 * priority raise or alert before its deadline — so each happens once. The history (task_events,
 * kind "escalation" / "reminder") is what people read; this is only the bookkeeping.
 */
export const taskFollowups = pgTable("task_followups", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  taskId: varchar("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // remind:<minutes>:<due> | overdue:<due> | deadline_alert:<deadline> | priority:<level>
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  kindUnique: uniqueIndex("uq_task_followups_kind").on(table.taskId, table.kind),
}));

/**
 * OPS-05: time on site — staff clock in when they arrive and out when they leave (from the staff
 * app, possibly offline: the time is when they tapped, not when it reached us). One open entry
 * per person and task.
 */
export const taskTimeEntries = pgTable("task_time_entries", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  taskId: varchar("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  staffId: varchar("staff_id").notNull().references(() => fieldStaff.id, { onDelete: "cascade" }),
  clockInAt: timestamp("clock_in_at").notNull(),
  clockOutAt: timestamp("clock_out_at"),
  inLatitude: doublePrecision("in_latitude"),
  inLongitude: doublePrecision("in_longitude"),
  outLatitude: doublePrecision("out_latitude"),
  outLongitude: doublePrecision("out_longitude"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  taskIdx: index("idx_task_time_entries_task").on(table.taskId, table.clockInAt),
  openUnique: uniqueIndex("uq_task_time_entries_open").on(table.taskId, table.staffId).where(sql`clock_out_at IS NULL`),
}));

/**
 * OPS-07: each stint of a person holding a task — when it was given to them, when they accepted,
 * whether they let the accept-time limit pass (OPS-04) and how it ended. Team reports read this, so
 * a reassigned task still counts for everyone who had it.
 */
export const taskAssignments = pgTable("task_assignments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  taskId: varchar("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  assigneeType: text("assignee_type").notNull(), // user | team_member | staff
  assigneeId: varchar("assignee_id").notNull(),
  assignedAt: timestamp("assigned_at").notNull().defaultNow(),
  acceptedAt: timestamp("accepted_at"),
  acceptMissedAt: timestamp("accept_missed_at"),
  endedAt: timestamp("ended_at"),
  endReason: text("end_reason"), // declined | reassigned | unassigned
}, (table) => ({
  userAssignedIdx: index("idx_task_assignments_user").on(table.userId, table.assignedAt),
  personIdx: index("idx_task_assignments_person").on(table.userId, table.assigneeType, table.assigneeId),
  openUnique: uniqueIndex("uq_task_assignments_open").on(table.taskId).where(sql`ended_at IS NULL`),
}));

/** OPS-05: actions the staff app sent (offline it retries): each client id is applied once. */
export const staffClientActions = pgTable("staff_client_actions", {
  clientId: varchar("client_id").primaryKey(),
  staffId: varchar("staff_id").notNull().references(() => fieldStaff.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/** OPS-05: browsers / phones that asked for push notifications for a staff member. */
export const staffPushSubscriptions = pgTable("staff_push_subscriptions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  staffId: varchar("staff_id").notNull().references(() => fieldStaff.id, { onDelete: "cascade" }),
  endpoint: text("endpoint").notNull(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  lastSuccessAt: timestamp("last_success_at"),
}, (table) => ({
  endpointUnique: uniqueIndex("uq_staff_push_endpoint").on(table.endpoint),
  staffIdx: index("idx_staff_push_staff").on(table.staffId),
}));

/**
 * OPS-06: a standard procedure — what the task is, its checklist and who gets it (nobody, a fixed
 * person, or the best available staff member per property, OPS-02).
 */
export const taskTemplates = pgTable("task_templates", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  type: text("type").notNull(),
  title: text("title").notNull(),
  description: text("description"),
  priority: text("priority").notNull().default("normal"),
  checklist: jsonb("checklist").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  assigneeRule: text("assignee_rule").notNull().default("none"), // none | fixed | best
  assigneeType: text("assignee_type"),
  assigneeId: varchar("assignee_id"),
  dueTime: text("due_time").notNull().default("10:00"), // HH:MM, local to the property / account
  archivedAt: timestamp("archived_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userIdx: index("idx_task_templates_user").on(table.userId),
  ruleCheck: check("chk_task_templates_rule", sql`assignee_rule IN ('none', 'fixed', 'best') AND (assignee_rule <> 'fixed' OR assignee_id IS NOT NULL)`),
}));

/**
 * OPS-06: repeat a template (RRULE, shared/recurrence.ts) for every property, chosen properties,
 * chosen customers or once. Occurrences are made leadDays ahead.
 */
export const taskSchedules = pgTable("task_schedules", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  templateId: varchar("template_id").notNull().references(() => taskTemplates.id, { onDelete: "cascade" }),
  rrule: text("rrule").notNull(),
  startsOn: date("starts_on", { mode: "string" }).notNull(),
  scope: text("scope").notNull(), // all_properties | properties | contacts | none
  propertyIds: text("property_ids").array().notNull().default(sql`'{}'::text[]`),
  contactIds: text("contact_ids").array().notNull().default(sql`'{}'::text[]`),
  leadDays: integer("lead_days").notNull().default(7),
  active: boolean("active").notNull().default(true),
  lastRunAt: timestamp("last_run_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userIdx: index("idx_task_schedules_user").on(table.userId),
  scopeCheck: check("chk_task_schedules_scope", sql`scope IN ('all_properties', 'properties', 'contacts', 'none')`),
}));

export type FieldStaff = typeof fieldStaff.$inferSelect;
export type TaskDispatch = typeof taskDispatches.$inferSelect;

/** Who approves property spending (in escalation order). property_owner = that property's owner. */
export type SpendApprover = { type: "user" } | { type: "team_member"; id: string } | { type: "property_owner" };

/**
 * HHO-12: auto-approve thresholds and approvers, per account, owner or property, optionally per
 * category. The most specific rule wins: property > owner > account, a category rule > any category.
 */
export const spendRules = pgTable("spend_rules", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  propertyId: varchar("property_id").references(() => properties.id, { onDelete: "cascade" }),
  ownerId: varchar("owner_id").references(() => propertyOwners.id, { onDelete: "cascade" }),
  category: text("category"), // NULL = every category
  autoApproveBelow: decimal("auto_approve_below", { precision: 14, scale: 2 }), // NULL = always ask
  approvers: jsonb("approvers").$type<SpendApprover[]>().notNull().default(sql`'[]'::jsonb`), // empty = account owner
  escalateAfterMinutes: integer("escalate_after_minutes").notNull().default(60),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  scopeUnique: uniqueIndex("uq_spend_rules_scope").on(table.userId, sql`coalesce(${table.propertyId}, '')`, sql`coalesce(${table.ownerId}, '')`, sql`coalesce(${table.category}, '')`),
}));

export type MaintenanceTicket = typeof maintenanceTickets.$inferSelect;
export type Supplier = typeof suppliers.$inferSelect;
export type FinanceRecord = typeof financeRecords.$inferSelect;

/** CHT-05: saved answers staff insert into a reply ("/shortcut" in the composer). */
export const cannedReplies = pgTable("canned_replies", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  shortcut: text("shortcut"),
  body: text("body").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userIdx: index("idx_canned_replies_user").on(table.userId),
}));

export type Conversation = typeof conversations.$inferSelect;
export type ConversationMessage = typeof conversationMessages.$inferSelect;

// ── PLT-08: integrations hub (OAuth connections to outside services) ─────────────
// Adapters live in server/integrations/providers/*; the framework is server/integrations/*.
// Secrets and tokens are encrypted (AES-256-GCM, server/integrations/crypto.ts).

/** Platform-level settings per provider: the OAuth app the admin registered (client id/secret). */
export const integrations = pgTable("integrations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  provider: text("provider").notNull().unique(),
  enabled: boolean("enabled").notNull().default(true),
  clientId: text("client_id"),
  clientSecretEnc: text("client_secret_enc"),
  config: jsonb("config").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** One account's connection to one external account of a provider. */
export const integrationConnections = pgTable("integration_connections", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  externalAccountId: text("external_account_id").notNull(),
  accountLabel: text("account_label"),
  scopes: text("scopes").array().notNull().default(sql`'{}'::text[]`),
  accessTokenEnc: text("access_token_enc"),
  refreshTokenEnc: text("refresh_token_enc"),
  tokenExpiresAt: timestamp("token_expires_at"),
  status: text("status").notNull().default("connected"), // connected | error | disconnected
  lastError: text("last_error"),
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  lastSyncAt: timestamp("last_sync_at"),
  lastSyncStatus: text("last_sync_status"), // ok | failed
  syncCursor: jsonb("sync_cursor").$type<Record<string, unknown>>(),
  nextSyncAt: timestamp("next_sync_at"),
  connectedAt: timestamp("connected_at").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userProviderAccountUnique: unique("uq_integration_connections_user_provider_account").on(table.userId, table.provider, table.externalAccountId),
  userIdx: index("idx_integration_connections_user").on(table.userId),
  dueIdx: index("idx_integration_connections_next_sync").on(table.status, table.nextSyncAt),
}));

/** Short-lived OAuth "state" values (CSRF protection + PKCE verifier), single use. */
export const integrationOauthStates = pgTable("integration_oauth_states", {
  state: varchar("state").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  codeVerifier: text("code_verifier").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const integrationLogs = pgTable("integration_logs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  connectionId: varchar("connection_id").references(() => integrationConnections.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  level: text("level").notNull().default("info"), // info | warn | error
  event: text("event").notNull(),
  message: text("message").notNull(),
  details: jsonb("details").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  connectionCreatedIdx: index("idx_integration_logs_connection").on(table.connectionId, table.createdAt),
}));

/**
 * Proxies for browser-session integrations (Airbnb), a pool the platform admin manages (server/integrations/browser/
 * proxy-pool.ts). Each client account gets one proxy per browser provider and keeps it, also across reconnects: the
 * site sees the account at one address. user_id and provider are set together (assigned) or both empty (free). The
 * password is encrypted (server/integrations/crypto.ts).
 */
export const browserProxies = pgTable("browser_proxies", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  label: text("label").notNull(),
  country: text("country"), // ISO 3166-1 alpha-2, where the proxy's address is
  protocol: text("protocol").notNull().default("http"), // http | socks5
  host: text("host").notNull(),
  port: integer("port").notNull(),
  username: text("username"),
  passwordEnc: text("password_enc"),
  userId: varchar("user_id").references(() => users.id, { onDelete: "set null" }),
  provider: text("provider"),
  assignedAt: timestamp("assigned_at"),
  lastCheckAt: timestamp("last_check_at"),
  lastCheckIp: text("last_check_ip"),
  lastCheckError: text("last_check_error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  assignmentUnique: unique("uq_browser_proxies_user_provider").on(table.userId, table.provider),
  endpointUnique: unique("uq_browser_proxies_endpoint").on(table.host, table.port, table.username),
}));

export type Integration = typeof integrations.$inferSelect;
export type IntegrationConnection = typeof integrationConnections.$inferSelect;
export type BrowserProxy = typeof browserProxies.$inferSelect;

export const calls = pgTable("calls", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id, { onDelete: "cascade" }), // Direct user ownership for guaranteed isolation
  campaignId: varchar("campaign_id").references(() => campaigns.id, { onDelete: "cascade" }), // Nullable for test/manual/incoming calls
  contactId: varchar("contact_id").references(() => contacts.id, { onDelete: "cascade" }), // Nullable for test/incoming calls
  
  // Agent references - either from campaign (agentId via campaigns table) or incoming call (via connection)
  incomingConnectionId: varchar("incoming_connection_id").references(() => incomingConnections.id, { onDelete: "set null" }), // For incoming calls
  
  // Website Widget reference - for calls initiated through embeddable widgets
  widgetId: varchar("widget_id"), // References websiteWidgets.id (added later in schema)
  
  // DEPRECATED: Use incomingConnectionId instead
  incomingAgentId: varchar("incoming_agent_id").references(() => incomingAgents.id, { onDelete: "set null" }),
  
  phoneNumber: text("phone_number"), // Phone number dialed/caller (for test calls without contacts, or incoming caller)
  fromNumber: text("from_number"), // The phone number that initiated the call (caller ID)
  toNumber: text("to_number"), // The phone number that received the call (destination)
  twilioSid: text("twilio_sid"),
  elevenLabsConversationId: text("elevenlabs_conversation_id"), // ElevenLabs conversation ID for fetching details/recordings
  status: text("status").notNull().default("pending"),
  callDirection: text("call_direction").notNull().default("outgoing"), // 'incoming' or 'outgoing'
  duration: integer("duration"),
  recordingUrl: text("recording_url"),
  transcript: text("transcript"),
  aiSummary: text("ai_summary"),
  classification: text("classification"),
  sentiment: text("sentiment"),
  metadata: jsonb("metadata"),
  wasTransferred: boolean("was_transferred").default(false), // Whether call was transferred
  transferredTo: text("transferred_to"), // Number call was transferred to
  transferredAt: timestamp("transferred_at"), // When call was transferred
  startedAt: timestamp("started_at"),
  endedAt: timestamp("ended_at"),
  // PLT-05: the person this row belongs to (set by the database, see migrations/0002_global_contacts_linking.sql).
  globalContactId: varchar("global_contact_id").references(() => globalContacts.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  agentId: varchar("agent_id"),
  engineType: text("engine_type"),
  creditsUsed: integer("credits_used").default(0),
}, (table) => ({
  // The calls table is the single busiest table in the app - every dashboard load, calls-list
  // page, and CRM lookup filters by userId and/or campaignId and sorts by createdAt. Neither
  // foreign-key column was indexed, making these sequential scans that get linearly worse as
  // call history grows.
  userIdCreatedAtIdx: index("calls_user_id_created_at_idx").on(table.userId, table.createdAt),
  campaignIdIdx: index("calls_campaign_id_idx").on(table.campaignId),
  globalContactIdx: index("idx_calls_global_contact_id").on(table.globalContactId),
  // AGT-01: an AI employee's last activity
  agentCreatedIdx: index("idx_calls_agent_created").on(table.agentId, table.createdAt),
}));

export const creditTransactions = pgTable("credit_transactions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  amount: integer("amount").notNull(),
  description: text("description").notNull(),
  reference: text("reference"),
  stripePaymentId: text("stripe_payment_id").unique(), // Unique constraint for idempotency
  widgetId: varchar("widget_id"), // For widget-originated credit deductions
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  userReferenceUnique: uniqueIndex("credit_transactions_user_reference_unique")
    .on(table.userId, table.reference)
    .where(sql`reference IS NOT NULL`),
}));

export const tools = pgTable("tools", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  type: text("type").notNull(),
  config: jsonb("config").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const voices = pgTable("voices", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  elevenLabsVoiceId: text("eleven_labs_voice_id"),
  gender: text("gender"),
  accent: text("accent"),
  tone: text("tone"),
  isCustom: boolean("is_custom").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// New SaaS Platform Tables
export const plans = pgTable("plans", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull().unique(), // 'free' or 'pro'
  // IND-06: monthly allowance per usage kind { kind: { included, rule: block | overage | prompt, overageCredits } }
  usageLimits: jsonb("usage_limits").$type<Record<string, unknown>>(),
  displayName: text("display_name").notNull(),
  description: text("description").notNull(),
  monthlyPrice: decimal("monthly_price", { precision: 10, scale: 2 }).notNull(), // USD price
  yearlyPrice: decimal("yearly_price", { precision: 10, scale: 2 }), // USD price
  razorpayMonthlyPrice: decimal("razorpay_monthly_price", { precision: 10, scale: 2 }), // INR price
  razorpayYearlyPrice: decimal("razorpay_yearly_price", { precision: 10, scale: 2 }), // INR price
  stripeMonthlyPriceId: text("stripe_monthly_price_id"), // Stripe Price ID for monthly plan
  stripeYearlyPriceId: text("stripe_yearly_price_id"), // Stripe Price ID for yearly plan
  stripeProductId: text("stripe_product_id"), // Stripe Product ID
  razorpayPlanId: text("razorpay_plan_id"), // Razorpay Plan ID (monthly)
  razorpayYearlyPlanId: text("razorpay_yearly_plan_id"), // Razorpay Plan ID (yearly)
  
  // PayPal pricing and plan IDs
  paypalMonthlyPrice: decimal("paypal_monthly_price", { precision: 10, scale: 2 }), // PayPal price (supports multiple currencies)
  paypalYearlyPrice: decimal("paypal_yearly_price", { precision: 10, scale: 2 }),
  paypalProductId: text("paypal_product_id"), // PayPal Product ID
  paypalMonthlyPlanId: text("paypal_monthly_plan_id"), // PayPal Plan ID for monthly
  paypalYearlyPlanId: text("paypal_yearly_plan_id"), // PayPal Plan ID for yearly
  
  // Paystack pricing and plan codes (Africa: NGN, GHS, ZAR, KES)
  paystackMonthlyPrice: decimal("paystack_monthly_price", { precision: 10, scale: 2 }),
  paystackYearlyPrice: decimal("paystack_yearly_price", { precision: 10, scale: 2 }),
  paystackMonthlyPlanCode: text("paystack_monthly_plan_code"), // Paystack Plan Code for monthly
  paystackYearlyPlanCode: text("paystack_yearly_plan_code"), // Paystack Plan Code for yearly
  
  // MercadoPago pricing and plan IDs (LATAM: BRL, MXN, ARS, CLP, COP)
  mercadopagoMonthlyPrice: decimal("mercadopago_monthly_price", { precision: 10, scale: 2 }),
  mercadopagoYearlyPrice: decimal("mercadopago_yearly_price", { precision: 10, scale: 2 }),
  mercadopagoMonthlyPlanId: text("mercadopago_monthly_plan_id"), // MercadoPago preapproval_plan_id
  mercadopagoYearlyPlanId: text("mercadopago_yearly_plan_id"),
  
  maxAgents: integer("max_agents").notNull().default(1),
  maxCampaigns: integer("max_campaigns").notNull().default(1),
  maxContactsPerCampaign: integer("max_contacts_per_campaign").notNull().default(5),
  // CAL-06: what a campaign may set (null = the platform default, shared/campaign-dialing.ts PLATFORM_CAPS)
  maxConcurrentCalls: integer("max_concurrent_calls"),
  maxCallsPerDay: integer("max_calls_per_day"),
  // CMP-07: marketing messages (email, SMS, WhatsApp) per workspace; null = platform default
  maxMessagesPerHour: integer("max_messages_per_hour"),
  maxMessagesPerDay: integer("max_messages_per_day"),
  maxWebhooks: integer("max_webhooks").notNull().default(3), // Max webhook subscriptions
  maxKnowledgeBases: integer("max_knowledge_bases").notNull().default(5), // Max knowledge base items
  maxFlows: integer("max_flows").notNull().default(3), // Max flow automations
  maxPhoneNumbers: integer("max_phone_numbers").notNull().default(1), // Max rented phone numbers
  maxWidgets: integer("max_widgets").notNull().default(1), // Max website widgets
  includedCredits: integer("included_credits").notNull().default(0),
  defaultLlmModel: text("default_llm_model"), // For free plan restrictions
  canChooseLlm: boolean("can_choose_llm").notNull().default(false),
  canPurchaseNumbers: boolean("can_purchase_numbers").notNull().default(false),
  useSystemPool: boolean("use_system_pool").notNull().default(true), // Free plan uses system pool
  features: jsonb("features"), // Additional feature flags
  
  // SIP Engine Plugin - Plan-level access control
  sipEnabled: boolean("sip_enabled").notNull().default(false),
  maxConcurrentSipCalls: integer("max_concurrent_sip_calls").notNull().default(1),
  sipEnginesAllowed: text("sip_engines_allowed").array().default(sql`ARRAY['elevenlabs-sip']::text[]`), // ['elevenlabs-sip', 'openai-sip']
  
  // REST API Plugin - Plan-level access control
  restApiEnabled: boolean("rest_api_enabled").notNull().default(false),
  
  // Team Management Plugin - Plan-level access control
  teamManagementEnabled: boolean("team_management_enabled").notNull().default(false),
  maxTeamMembers: integer("max_team_members").notNull().default(0), // 0 = disabled
  maxCustomRoles: integer("max_custom_roles").notNull().default(0), // 0 = disabled

  // PLT-04: modules this plan includes (shared/modules.ts). NULL = every module, so plans
  // created before modules existed keep giving access to everything.
  allowedModules: text("allowed_modules").array(),

  // Chat platform (merged from PaiChat) - chatbot allowances per plan
  chatMaxChatbots: integer("chat_max_chatbots").notNull().default(1),
  chatMaxMessages: integer("chat_max_messages").notNull().default(500), // chat messages per month
  chatEmbedEnabled: boolean("chat_embed_enabled").notNull().default(false), // website widget + public link
  chatApiEnabled: boolean("chat_api_enabled").notNull().default(false), // POST /api/v1/chat

  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Global Platform Settings
export const globalSettings = pgTable("global_settings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  key: text("key").notNull().unique(),
  value: jsonb("value").notNull(),
  description: text("description"),
  updatedBy: varchar("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// LLM Models - Available models with tier restrictions
export const llmModels = pgTable("llm_models", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  modelId: text("model_id").notNull().unique(), // e.g., 'gpt-4o-mini', 'claude-3-5-sonnet'
  name: text("name").notNull(), // Display name e.g., 'GPT-4o Mini (OpenAI)'
  provider: text("provider").notNull(), // 'openai', 'anthropic', 'google', 'elevenlabs'
  tier: text("tier").notNull(), // 'free' or 'pro'
  isActive: boolean("is_active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0), // For custom ordering in UI
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Supported Languages - Available languages with provider support
export const supportedLanguages = pgTable("supported_languages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  code: text("code").notNull().unique(), // ISO 639-1 code e.g., 'en', 'es', 'fr'
  label: text("label").notNull(), // Display name e.g., 'English', 'Spanish'
  providers: text("providers").notNull(), // 'elevenlabs', 'openai', or 'both'
  sortOrder: integer("sort_order").notNull().default(0), // For custom ordering in UI
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Credit Packages
export const creditPackages = pgTable("credit_packages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description"),
  credits: integer("credits").notNull(),
  price: decimal("price", { precision: 10, scale: 2 }).notNull(), // USD price
  razorpayPrice: decimal("razorpay_price", { precision: 10, scale: 2 }), // INR price
  stripeProductId: text("stripe_product_id"),
  stripePriceId: text("stripe_price_id"),
  razorpayItemId: text("razorpay_item_id"), // Razorpay Item ID for credit package
  
  // PayPal credit package pricing
  paypalPrice: decimal("paypal_price", { precision: 10, scale: 2 }), // PayPal price
  
  // Paystack credit package pricing (Africa)
  paystackPrice: decimal("paystack_price", { precision: 10, scale: 2 }), // Paystack price
  
  // MercadoPago credit package pricing (LATAM)
  mercadopagoPrice: decimal("mercadopago_price", { precision: 10, scale: 2 }), // MercadoPago price
  
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// User Subscriptions
export const userSubscriptions = pgTable("user_subscriptions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  planId: varchar("plan_id").notNull().references(() => plans.id, { onDelete: "restrict" }),
  status: text("status").notNull().default("active"), // 'active', 'cancelled', 'expired'
  currentPeriodStart: timestamp("current_period_start").notNull().defaultNow(),
  currentPeriodEnd: timestamp("current_period_end").notNull(),
  stripeSubscriptionId: text("stripe_subscription_id").unique(), // Unique constraint for idempotency
  razorpaySubscriptionId: text("razorpay_subscription_id").unique(), // Razorpay Subscription ID
  
  // PayPal subscription tracking
  paypalSubscriptionId: text("paypal_subscription_id").unique(), // PayPal Subscription ID
  
  // Paystack subscription tracking (Africa)
  paystackSubscriptionCode: text("paystack_subscription_code").unique(), // Paystack Subscription Code
  paystackCustomerCode: text("paystack_customer_code"), // Paystack Customer Code
  paystackEmailToken: text("paystack_email_token"), // Token for customer management
  
  // MercadoPago subscription tracking (LATAM)
  mercadopagoSubscriptionId: text("mercadopago_subscription_id").unique(), // MercadoPago preapproval ID
  
  cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
  billingPeriod: text("billing_period").notNull().default("monthly"), // 'monthly' or 'yearly'
  
  // Admin-set per-user limit overrides (null = use plan defaults)
  overrideMaxAgents: integer("override_max_agents"), // Override plan's maxAgents
  overrideMaxCampaigns: integer("override_max_campaigns"), // Override plan's maxCampaigns
  overrideMaxContactsPerCampaign: integer("override_max_contacts_per_campaign"), // Override plan's maxContactsPerCampaign
  overrideMaxWebhooks: integer("override_max_webhooks"), // Override plan's maxWebhooks
  overrideMaxKnowledgeBases: integer("override_max_knowledge_bases"), // Override plan's maxKnowledgeBases
  overrideMaxFlows: integer("override_max_flows"), // Override plan's maxFlows
  overrideMaxPhoneNumbers: integer("override_max_phone_numbers"), // Override plan's maxPhoneNumbers
  overrideMaxWidgets: integer("override_max_widgets"), // Override plan's maxWidgets
  overrideIncludedCredits: integer("override_included_credits"), // Override plan's includedCredits
  
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Phone Number Rental Billing History
export const phoneNumberRentals = pgTable("phone_number_rentals", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  phoneNumberId: varchar("phone_number_id").notNull().references(() => phoneNumbers.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  creditsCharged: integer("credits_charged").notNull(),
  billingDate: timestamp("billing_date").notNull().defaultNow(),
  status: text("status").notNull().default("success"), // 'success', 'failed', 'insufficient_credits'
  transactionId: varchar("transaction_id").references(() => creditTransactions.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Usage Records
export const usageRecords = pgTable("usage_records", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  subscriptionId: varchar("subscription_id").references(() => userSubscriptions.id, { onDelete: "cascade" }),
  callId: varchar("call_id").references(() => calls.id, { onDelete: "set null" }),
  type: text("type").notNull(),
  minutesUsed: integer("minutes_used").notNull().default(0),
  cost: decimal("cost", { precision: 10, scale: 2 }).notNull().default("0.00"),
  billingStatus: text("billing_status").notNull().default("pending"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Legacy Webhooks - DEPRECATED: Use webhookSubscriptions from flow-automation
// Uses original database table name 'webhooks' to preserve existing data
export const legacyWebhooks = pgTable("webhooks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  campaignId: varchar("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  secret: text("secret").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Legacy Webhook Delivery Logs - DEPRECATED
// Uses original database table name 'webhook_deliveries' to preserve existing data
export const legacyWebhookDeliveries = pgTable("webhook_deliveries", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  webhookId: varchar("webhook_id").notNull().references(() => legacyWebhooks.id, { onDelete: "cascade" }),
  callId: varchar("call_id").references(() => calls.id, { onDelete: "set null" }),
  status: text("status").notNull(),
  responseCode: integer("response_code"),
  responseBody: text("response_body"),
  payload: jsonb("payload").notNull(),
  errorMessage: text("error_message"),
  attemptCount: integer("attempt_count").notNull().default(1),
  lastAttemptAt: timestamp("last_attempt_at").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Notifications
export const notifications = pgTable("notifications", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id, { onDelete: "cascade" }), // Nullable for broadcast notifications
  type: text("type").notNull(), // low_credits, membership_upgraded, membership_expiry, campaign_completed, campaign_failed, etc.
  title: text("title").notNull(),
  message: text("message").notNull(),
  link: text("link"), // Optional link to navigate when clicked
  icon: text("icon"), // Custom icon name (lucide icon name)
  displayType: text("display_type").notNull().default("bell"), // 'bell', 'banner', or 'both'
  priority: integer("priority").notNull().default(0), // For ordering banner notifications (higher = more important)
  dismissible: boolean("dismissible").notNull().default(true), // Whether the notification can be dismissed
  expiresAt: timestamp("expires_at"), // When the notification should expire (null = never)
  isRead: boolean("is_read").notNull().default(false),
  isDismissed: boolean("is_dismissed").notNull().default(false), // For banner dismissals
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Email Templates - Customizable email templates for system notifications
export const emailTemplates = pgTable("email_templates", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  templateType: text("template_type").notNull().unique(), // 'otp', 'welcome', 'low_credits', 'campaign_complete', 'membership_upgrade', etc.
  name: text("name").notNull(), // Display name for admin
  subject: text("subject").notNull(), // Email subject line with variable support
  htmlBody: text("html_body").notNull(), // HTML email body with variable support
  textBody: text("text_body").notNull(), // Plain text fallback with variable support
  variables: text("variables").array(), // Available variables: ['userName', 'companyName', 'code', etc.]
  isActive: boolean("is_active").notNull().default(true),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Prompt Templates - Reusable system prompts with variable placeholders
// Users can create templates with {{variable}} syntax for personalization
export const promptTemplates = pgTable("prompt_templates", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id, { onDelete: "cascade" }), // null = system template
  name: text("name").notNull(),
  description: text("description"),
  category: text("category").notNull().default("general"), // 'sales', 'support', 'appointment', 'survey', 'general'
  systemPrompt: text("system_prompt").notNull(),
  firstMessage: text("first_message"),
  variables: text("variables").array(), // Available variables: ['company', 'product', 'customerName', etc.]
  suggestedVoiceTone: text("suggested_voice_tone"), // Recommended voice settings
  suggestedPersonality: text("suggested_personality"),
  isSystemTemplate: boolean("is_system_template").notNull().default(false), // System-provided templates
  isPublic: boolean("is_public").notNull().default(false), // Can be used by other users
  usageCount: integer("usage_count").notNull().default(0), // Track popularity
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Agent Version History - Track changes to agents for rollback and audit
export const agentVersions = pgTable("agent_versions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  agentId: varchar("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  versionNumber: integer("version_number").notNull(),
  snapshot: jsonb("snapshot").notNull().$type<{
    name: string;
    type: string;
    voiceTone?: string | null;
    personality?: string | null;
    systemPrompt?: string | null;
    language?: string | null;
    firstMessage?: string | null;
    llmModel?: string | null;
    temperature?: number | null;
    elevenLabsVoiceId?: string | null;
    voiceStability?: number | null;
    voiceSimilarityBoost?: number | null;
    voiceSpeed?: number | null;
    transferPhoneNumber?: string | null;
    transferEnabled?: boolean | null;
    detectLanguageEnabled?: boolean | null;
    endConversationEnabled?: boolean | null;
    knowledgeBaseIds?: string[] | null;
    maxDurationSeconds?: number | null;
    config?: Record<string, unknown> | null;
    /** AGT-03: the agent's own permission rules at that version. */
    permissions?: Array<{ actionKey: string; mode: string; dailyLimit?: number | null; autoApproveBelow?: number | null }>;
    // AGT-02: the AI employee's playbook at that version (shared/playbook.ts).
    playbook?: object | null;
  }>(),
  changesSummary: text("changes_summary"), // Human-readable summary of what changed
  changedFields: text("changed_fields").array(), // Array of field names that changed
  editedBy: varchar("edited_by").references(() => users.id, { onDelete: "set null" }),
  note: text("note"), // Optional note about why changes were made
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Audit Logs - Track sensitive operations for security and compliance
export const auditLogs = pgTable("audit_logs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  action: text("action").notNull(), // e.g., 'user.login', 'admin.user_update', 'payment.subscription_created'
  userId: varchar("user_id").references(() => users.id, { onDelete: "set null" }), // User who performed the action
  targetUserId: varchar("target_user_id").references(() => users.id, { onDelete: "set null" }), // User affected by the action
  resourceType: text("resource_type"), // e.g., 'agent', 'campaign', 'payment'
  resourceId: varchar("resource_id"), // ID of the affected resource
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>(), // Additional context
  severity: text("severity").notNull().default("info"), // 'info', 'warning', 'error', 'critical'
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Platform Languages - UI languages with translations (admin-managed)
export const platformLanguages = pgTable("platform_languages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  code: text("code").notNull().unique(), // ISO 639-1 code e.g., 'en', 'es', 'ar'
  name: text("name").notNull(), // Display name e.g., 'English', 'Spanish'
  nativeName: text("native_name").notNull(), // Native name e.g., 'English', 'Español'
  flag: text("flag"), // Flag emoji e.g., '🇺🇸', '🇪🇸'
  direction: text("direction").notNull().default("ltr"), // 'ltr' or 'rtl'
  isEnabled: boolean("is_enabled").notNull().default(true),
  isDefault: boolean("is_default").notNull().default(false), // Only one can be default
  sortOrder: integer("sort_order").notNull().default(0),
  translations: jsonb("translations").notNull().$type<Record<string, unknown>>(), // Full translation keys
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertUserSchema = createInsertSchema(users).pick({
  email: true,
  password: true,
  name: true,
  role: true,
});

export const insertElevenLabsCredentialSchema = createInsertSchema(elevenLabsCredentials, { apiKey: z.string().min(1) }).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  currentLoad: true,
  totalAssignedAgents: true,
});

export const insertSyncedVoiceSchema = createInsertSchema(syncedVoices).omit({
  id: true,
  syncedAt: true,
});

export const insertAgentSchema = createInsertSchema(agents).omit({
  id: true,
  createdAt: true,
});

export const insertKnowledgeBaseSchema = createInsertSchema(knowledgeBase).omit({
  id: true,
  createdAt: true,
});

export const insertIncomingAgentSchema = createInsertSchema(incomingAgents).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertPromptTemplateSchema = createInsertSchema(promptTemplates).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  usageCount: true,
});

export const insertAgentVersionSchema = createInsertSchema(agentVersions).omit({
  id: true,
  createdAt: true,
});

export const insertIncomingConnectionSchema = createInsertSchema(incomingConnections).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertCampaignSchema = createInsertSchema(campaigns).omit({
  id: true,
  createdAt: true,
  completedCalls: true,
  successfulCalls: true,
  failedCalls: true,
});

export const insertContactSchema = createInsertSchema(contacts).omit({
  globalContactId: true,
  id: true,
  createdAt: true,
});

export const insertCallSchema = createInsertSchema(calls).omit({
  globalContactId: true,
  id: true,
  createdAt: true,
});


export const insertCreditTransactionSchema = createInsertSchema(creditTransactions).omit({
  id: true,
  createdAt: true,
});

export const insertToolSchema = createInsertSchema(tools).omit({
  id: true,
  createdAt: true,
});

export const insertVoiceSchema = createInsertSchema(voices).omit({
  id: true,
  createdAt: true,
});

export const insertPlanSchema = createInsertSchema(plans).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertGlobalSettingsSchema = createInsertSchema(globalSettings).omit({
  id: true,
  updatedAt: true,
});

export const insertLlmModelSchema = createInsertSchema(llmModels).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertSupportedLanguageSchema = createInsertSchema(supportedLanguages).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertPlatformLanguageSchema = createInsertSchema(platformLanguages).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertCreditPackageSchema = createInsertSchema(creditPackages).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  // Coerce number inputs to strings for decimal fields (frontend sends numbers)
  price: z.union([z.string(), z.number()]).transform(v => String(v)),
  razorpayPrice: z.union([z.string(), z.number()]).transform(v => v != null ? String(v) : null).nullable().optional(),
  paypalPrice: z.union([z.string(), z.number()]).transform(v => v != null ? String(v) : null).nullable().optional(),
  paystackPrice: z.union([z.string(), z.number()]).transform(v => v != null ? String(v) : null).nullable().optional(),
  mercadopagoPrice: z.union([z.string(), z.number()]).transform(v => v != null ? String(v) : null).nullable().optional(),
});

export const insertUserSubscriptionSchema = createInsertSchema(userSubscriptions).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertPhoneNumberSchema = createInsertSchema(phoneNumbers).omit({
  id: true,
  createdAt: true,
});

export const insertUsageRecordSchema = createInsertSchema(usageRecords).omit({
  id: true,
  createdAt: true,
});

// Legacy webhook schemas - DEPRECATED: Use flow-automation webhook schemas
export const insertLegacyWebhookSchema = createInsertSchema(legacyWebhooks).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertLegacyWebhookDeliverySchema = createInsertSchema(legacyWebhookDeliveries).omit({
  id: true,
  createdAt: true,
});

export const insertPhoneNumberRentalSchema = createInsertSchema(phoneNumberRentals).omit({
  id: true,
  createdAt: true,
});

export const insertNotificationSchema = createInsertSchema(notifications).omit({
  id: true,
  createdAt: true,
  isRead: true,
  isDismissed: true,
});

export const insertEmailTemplateSchema = createInsertSchema(emailTemplates).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

// Twilio Supported Countries for Phone Number Purchasing
export const twilioCountries = pgTable("twilio_countries", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  code: varchar("code", { length: 2 }).notNull().unique(), // ISO 3166-1 alpha-2 code (e.g., "US", "GB")
  name: text("name").notNull(),
  dialCode: text("dial_code").notNull(), // International dialing code (e.g., "+1", "+44")
  isActive: boolean("is_active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(100), // For display ordering (popular countries first)
});

export const insertTwilioCountrySchema = createInsertSchema(twilioCountries).omit({
  id: true,
});

export type TwilioCountry = typeof twilioCountries.$inferSelect;
export type InsertTwilioCountry = z.infer<typeof insertTwilioCountrySchema>;

// ============================================
// RAG KNOWLEDGE BASE SYSTEM
// ============================================
// Separate from legacy ElevenLabs KB - stores chunks with embeddings locally
// Allows unlimited per-user storage without ElevenLabs 20MB limit

// User storage limits for RAG knowledge base
export const userKnowledgeStorageLimits = pgTable("user_knowledge_storage_limits", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }).unique(),
  maxStorageBytes: integer("max_storage_bytes").notNull().default(20971520), // 20MB default per user
  usedStorageBytes: integer("used_storage_bytes").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Knowledge chunks with embeddings for RAG retrieval
export const knowledgeChunks = pgTable("knowledge_chunks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  knowledgeBaseId: varchar("knowledge_base_id").notNull().references(() => knowledgeBase.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  chunkIndex: integer("chunk_index").notNull(), // Order within the document
  chunkText: text("chunk_text").notNull(), // The actual text content
  embedding: jsonb("embedding"), // Vector embedding as JSON array of floats
  tokenCount: integer("token_count").notNull().default(0),
  metadata: jsonb("metadata"), // Page number, section, source info
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Processing queue for async embedding generation
export const knowledgeProcessingQueue = pgTable("knowledge_processing_queue", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  knowledgeBaseId: varchar("knowledge_base_id").notNull().references(() => knowledgeBase.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("pending"), // pending, processing, completed, failed
  errorMessage: text("error_message"),
  totalChunks: integer("total_chunks").default(0),
  processedChunks: integer("processed_chunks").default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertUserKnowledgeStorageLimitSchema = createInsertSchema(userKnowledgeStorageLimits).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertKnowledgeChunkSchema = createInsertSchema(knowledgeChunks).omit({
  id: true,
  createdAt: true,
});

export const insertKnowledgeProcessingQueueSchema = createInsertSchema(knowledgeProcessingQueue).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type UserKnowledgeStorageLimit = typeof userKnowledgeStorageLimits.$inferSelect;
export type InsertUserKnowledgeStorageLimit = z.infer<typeof insertUserKnowledgeStorageLimitSchema>;
export type KnowledgeChunk = typeof knowledgeChunks.$inferSelect;
export type InsertKnowledgeChunk = z.infer<typeof insertKnowledgeChunkSchema>;
export type KnowledgeProcessingQueue = typeof knowledgeProcessingQueue.$inferSelect;
export type InsertKnowledgeProcessingQueue = z.infer<typeof insertKnowledgeProcessingQueueSchema>;

export type User = typeof users.$inferSelect;
export type InsertUser = z.infer<typeof insertUserSchema>;
export type ElevenLabsCredential = typeof elevenLabsCredentials.$inferSelect;
export type InsertElevenLabsCredential = z.infer<typeof insertElevenLabsCredentialSchema>;
export type SyncedVoice = typeof syncedVoices.$inferSelect;
export type InsertSyncedVoice = z.infer<typeof insertSyncedVoiceSchema>;
export type Agent = typeof agents.$inferSelect;
export type InsertAgent = z.infer<typeof insertAgentSchema>;
export type KnowledgeBase = typeof knowledgeBase.$inferSelect;
export type InsertKnowledgeBase = z.infer<typeof insertKnowledgeBaseSchema>;
export type IncomingAgent = typeof incomingAgents.$inferSelect;
export type InsertIncomingAgent = z.infer<typeof insertIncomingAgentSchema>;
export type IncomingConnection = typeof incomingConnections.$inferSelect;
export type InsertIncomingConnection = z.infer<typeof insertIncomingConnectionSchema>;
export type Campaign = typeof campaigns.$inferSelect;
export type InsertCampaign = z.infer<typeof insertCampaignSchema>;
export type Contact = typeof contacts.$inferSelect;
export type InsertContact = z.infer<typeof insertContactSchema>;
export type Call = typeof calls.$inferSelect;
export type InsertCall = z.infer<typeof insertCallSchema>;
export type CreditTransaction = typeof creditTransactions.$inferSelect;
export type InsertCreditTransaction = z.infer<typeof insertCreditTransactionSchema>;
export type Tool = typeof tools.$inferSelect;
export type InsertTool = z.infer<typeof insertToolSchema>;
export type Voice = typeof voices.$inferSelect;
export type InsertVoice = z.infer<typeof insertVoiceSchema>;
export type Plan = typeof plans.$inferSelect;
export type InsertPlan = z.infer<typeof insertPlanSchema>;
export type GlobalSettings = typeof globalSettings.$inferSelect;
export type InsertGlobalSettings = z.infer<typeof insertGlobalSettingsSchema>;
export type LlmModel = typeof llmModels.$inferSelect;
export type InsertLlmModel = z.infer<typeof insertLlmModelSchema>;
export type SupportedLanguage = typeof supportedLanguages.$inferSelect;
export type InsertSupportedLanguage = z.infer<typeof insertSupportedLanguageSchema>;
export type PlatformLanguage = typeof platformLanguages.$inferSelect;
export type InsertPlatformLanguage = z.infer<typeof insertPlatformLanguageSchema>;
export type CreditPackage = typeof creditPackages.$inferSelect;
export type InsertCreditPackage = z.infer<typeof insertCreditPackageSchema>;
export type UserSubscription = typeof userSubscriptions.$inferSelect;
export type InsertUserSubscription = z.infer<typeof insertUserSubscriptionSchema>;
export type PhoneNumber = typeof phoneNumbers.$inferSelect;
export type InsertPhoneNumber = z.infer<typeof insertPhoneNumberSchema>;
export type UsageRecord = typeof usageRecords.$inferSelect;
export type InsertUsageRecord = z.infer<typeof insertUsageRecordSchema>;
// Legacy webhook types - DEPRECATED: Use Webhook/WebhookLog from flow-automation
export type LegacyWebhook = typeof legacyWebhooks.$inferSelect;
export type InsertLegacyWebhook = z.infer<typeof insertLegacyWebhookSchema>;
export type LegacyWebhookDelivery = typeof legacyWebhookDeliveries.$inferSelect;
export type InsertLegacyWebhookDelivery = z.infer<typeof insertLegacyWebhookDeliverySchema>;
export type PhoneNumberRental = typeof phoneNumberRentals.$inferSelect;
export type InsertPhoneNumberRental = z.infer<typeof insertPhoneNumberRentalSchema>;
export type Notification = typeof notifications.$inferSelect;
export type InsertNotification = z.infer<typeof insertNotificationSchema>;
export type EmailTemplate = typeof emailTemplates.$inferSelect;
export type InsertEmailTemplate = z.infer<typeof insertEmailTemplateSchema>;
export type PromptTemplate = typeof promptTemplates.$inferSelect;
export type InsertPromptTemplate = z.infer<typeof insertPromptTemplateSchema>;

export type AgentVersion = typeof agentVersions.$inferSelect;
export type InsertAgentVersion = z.infer<typeof insertAgentVersionSchema>;

// ============================================
// AGENT CONFIG INTERFACE (for agents.config JSONB field)
// ============================================

/**
 * AgentConfig represents the JSONB config stored on agents table.
 * Contains ElevenLabs-specific configuration and transfer rules.
 */
export interface AgentConfig {
  elevenLabsVoiceId?: string;
  model?: string;
  firstMessage?: string;
  temperature?: number;
  transferRules?: TransferRule[];
  knowledgeBaseIds?: string[];
}

/**
 * Transfer rule configuration for call transfers
 */
export interface TransferRule {
  transfer_type: "conference" | "warm_transfer" | "cold_transfer" | "sip_refer";
  number_type: "phone" | "sip_uri";
  destination: string;
  condition?: string;
  customer_message?: string;
  operator_message?: string;
}

/**
 * CallMetadata represents the JSONB metadata stored on calls table.
 * Contains call-specific metadata and tracking information.
 */
export interface CallMetadata {
  elevenLabsNative?: boolean;
  conversationId?: string;
  error?: string;
  [key: string]: unknown; // Allow additional metadata fields
}

// ============================================
// FLOW AUTOMATION TABLES
// ============================================

// Flow node types
export type FlowNodeType = 
  | "message"      // AI speaks text
  | "question"     // AI asks and waits for response
  | "condition"    // Branch based on response
  | "appointment"  // Book appointment
  | "form"         // Collect form data
  | "webhook"      // Fire webhook
  | "transfer"     // Transfer call
  | "delay"        // Pause conversation
  | "play_audio"   // Play audio file
  | "end";         // End call

export interface FlowNode {
  id: string;
  type: FlowNodeType;
  position: { x: number; y: number };
  data: {
    label: string;
    config: NodeConfig;
  };
}

export interface FlowEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  sourceHandle?: string;
  targetHandle?: string;
}

// Node-specific configurations
export type NodeConfig = 
  | MessageNodeConfig
  | QuestionNodeConfig
  | ConditionNodeConfig
  | AppointmentNodeConfig
  | FormNodeConfig
  | WebhookNodeConfig
  | TransferNodeConfig
  | DelayNodeConfig
  | PlayAudioNodeConfig
  | EndNodeConfig;

export interface MessageNodeConfig {
  type: "message";
  message: string;
  waitForResponse?: boolean; // Default: false - proceed immediately after speaking
}

export interface QuestionNodeConfig {
  type: "question";
  question: string;
  variableName: string;
  expectedResponseType?: "text" | "number" | "yes_no";
  waitForResponse?: boolean; // Default: true - wait for user answer before proceeding
}

export interface ConditionNodeConfig {
  type: "condition";
  conditions: {
    type: "keyword" | "sentiment" | "yes_no";
    value: string;
    targetNodeId: string;
    label: string;
  }[];
  defaultTargetNodeId?: string;
}

export interface AppointmentNodeConfig {
  type: "appointment";
  confirmMessage: string;
  serviceName?: string;
  duration: number;
  waitForResponse?: boolean; // Default: true - wait for data collection to complete
}

export interface FormNodeConfig {
  type: "form";
  formId: string;
  waitForResponse?: boolean; // Default: true - wait for form data collection to complete
}

export interface WebhookNodeConfig {
  type: "webhook";
  url: string;
  method: "POST" | "PUT" | "PATCH";
  headers?: Record<string, string>;
  payload: Record<string, any>;
}

export interface TransferNodeConfig {
  type: "transfer";
  transferNumber: string;
  message: string;
}

export interface DelayNodeConfig {
  type: "delay";
  seconds: number;
  waitForResponse?: boolean; // Default: false - proceed after delay
}

export interface PlayAudioNodeConfig {
  type: "play_audio";
  audioUrl: string;           // Server URL after upload (e.g., /audio/uuid.mp3)
  audioFileName?: string;     // Original filename for display
  interruptible?: boolean;    // Allow user to interrupt playback (default: false)
  waitForComplete?: boolean;  // Wait for audio to finish before continuing (default: true)
}

export interface EndNodeConfig {
  type: "end";
  message?: string;
  waitForResponse?: boolean; // Not used for end nodes, included for consistency
}

// Voice & Execution Settings
export interface VoiceSettings {
  stability?: number;
  similarityBoost?: number;
  speakingRate?: number;
  pitch?: number;
  style?: number;
}

export interface ExecutionConfig {
  enableRecording?: boolean;
  maxDuration?: number;
  timeoutBehavior?: "end" | "repeat_last";
  noInputRetries?: number;
  enableTranscript?: boolean;
}

// Compiled OpenAI Voice Agent types for flows
export interface CompiledConversationState {
  id: string;
  description: string;
  instructions: string[];
  examples?: string[];
  transitions: Array<{ next_step: string; condition: string }>;
}

export interface CompiledFunctionTool {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: {
      type: "object";
      properties: Record<string, { type: string; description: string; enum?: string[] }>;
      required?: string[];
    };
  };
}

// Flows table
export const flows = pgTable("flows", {
  id: varchar("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description"),
  nodes: jsonb("nodes").notNull().$type<FlowNode[]>(),
  edges: jsonb("edges").notNull().$type<FlowEdge[]>(),
  agentId: varchar("agent_id"),
  voiceSettings: jsonb("voice_settings").$type<VoiceSettings>(),
  executionConfig: jsonb("execution_config").$type<ExecutionConfig>(),
  isActive: boolean("is_active").default(true).notNull(),
  isTemplate: boolean("is_template").default(false).notNull(),
  compiledSystemPrompt: text("compiled_system_prompt"),
  compiledFirstMessage: text("compiled_first_message"),
  compiledStates: jsonb("compiled_states").$type<CompiledConversationState[]>(),
  compiledTools: jsonb("compiled_tools").$type<CompiledFunctionTool[]>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertFlowSchema = createInsertSchema(flows).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  compiledSystemPrompt: true,
  compiledFirstMessage: true,
  compiledStates: true,
  compiledTools: true,
});
export const createFlowSchema = insertFlowSchema.omit({ userId: true });
export type InsertFlow = z.infer<typeof insertFlowSchema>;
export type CreateFlow = z.infer<typeof createFlowSchema>;
export type Flow = typeof flows.$inferSelect;

// Flow Executions table
export const flowExecutions = pgTable("flow_executions", {
  id: varchar("id").primaryKey(),
  callId: varchar("call_id").notNull(),
  flowId: varchar("flow_id").notNull().references(() => flows.id),
  currentNodeId: varchar("current_node_id"),
  status: varchar("status", { length: 50 }).notNull(),
  variables: jsonb("variables").default({}).$type<Record<string, any>>(),
  pathTaken: jsonb("path_taken").default([]).$type<string[]>(),
  metadata: jsonb("metadata").$type<Record<string, any>>(),
  error: text("error"),
  startedAt: timestamp("started_at").defaultNow().notNull(),
  completedAt: timestamp("completed_at"),
});

export const insertFlowExecutionSchema = createInsertSchema(flowExecutions).omit({
  id: true,
  startedAt: true,
});
export type InsertFlowExecution = z.infer<typeof insertFlowExecutionSchema>;
export type FlowExecution = typeof flowExecutions.$inferSelect;

// Webhook Subscriptions table
export const webhookSubscriptions = pgTable("webhook_subscriptions", {
  id: varchar("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description"),
  url: text("url").notNull(),
  method: varchar("method", { length: 10 }).default("POST").notNull(),
  headers: jsonb("headers").$type<Record<string, string>>(),
  secret: varchar("secret", { length: 64 }).notNull(),
  authType: varchar("auth_type", { length: 50 }),
  authCredentials: jsonb("auth_credentials").$type<Record<string, string>>(),
  // Optional JSON template rendered against the event payload before delivery. Destinations
  // that expect their own flat field names (most CRM endpoints) can be fed without asking the
  // receiving side to parse our envelope. Null = send the envelope verbatim, as before.
  payloadTemplate: text("payload_template"),
  events: jsonb("events").notNull().$type<string[]>(),
  campaignIds: jsonb("campaign_ids").$type<string[] | null>(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Alias for backward compatibility
export const webhooks = webhookSubscriptions;

export const insertWebhookSchema = createInsertSchema(webhooks).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export const createWebhookSchema = insertWebhookSchema.omit({ userId: true });
/** An edit: the fields a webhook is created with — never its account or id (it would receive another account's events). */
export const updateWebhookSchema = createWebhookSchema.partial();
export type InsertWebhook = z.infer<typeof insertWebhookSchema>;
export type CreateWebhook = z.infer<typeof createWebhookSchema>;
export type Webhook = typeof webhooks.$inferSelect;

// Webhook Delivery Logs table
export const webhookDeliveryLogs = pgTable("webhook_logs", {
  id: serial("id").primaryKey(),
  webhookId: varchar("webhook_id").references(() => webhookSubscriptions.id, { onDelete: "cascade" }),
  event: varchar("event", { length: 100 }).notNull(),
  payload: jsonb("payload").notNull(),
  success: boolean("success").notNull(),
  httpStatus: integer("status_code"),
  responseBody: text("response_body"),
  responseTime: integer("response_time"),
  error: text("error"),
  attemptNumber: integer("attempt").default(1).notNull(),
  maxAttempts: integer("max_attempts").default(3),
  nextRetryAt: timestamp("next_retry_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const webhookLogs = webhookDeliveryLogs;

export const insertWebhookLogSchema = createInsertSchema(webhookLogs).omit({
  id: true,
  createdAt: true,
});
export type InsertWebhookLog = z.infer<typeof insertWebhookLogSchema>;
export type WebhookLog = typeof webhookLogs.$inferSelect;

// Appointments table
export const appointments = pgTable("appointments", {
  id: varchar("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  callId: varchar("call_id"),
  flowId: varchar("flow_id").references(() => flows.id),
  contactName: varchar("contact_name", { length: 255 }).notNull(),
  contactPhone: varchar("contact_phone", { length: 50 }).notNull(),
  contactEmail: varchar("contact_email", { length: 255 }),
  appointmentDate: date("appointment_date").notNull(),
  appointmentTime: time("appointment_time").notNull(),
  duration: integer("duration").notNull(),
  serviceName: varchar("service_name", { length: 255 }),
  notes: text("notes"),
  status: varchar("status", { length: 50 }).default("scheduled").notNull(),
  metadata: jsonb("metadata").$type<Record<string, any>>(),
  // PLT-05: the person this row belongs to (set by the database, see migrations/0002_global_contacts_linking.sql).
  globalContactId: varchar("global_contact_id").references(() => globalContacts.id, { onDelete: "set null" }),
  // When the booking was put on the person's lead (pipeline stage, timeline); null = not yet (server/appointments/lead-sync.ts).
  leadSyncedAt: timestamp("lead_synced_at"),
  // INB-10: the staff calendar it is in (two-way), the guest's private reschedule / cancel link, no-show
  calendarConnectionId: varchar("calendar_connection_id"),
  calendarEventId: text("calendar_event_id"),
  calendarSyncedAt: timestamp("calendar_synced_at"),
  calendarError: text("calendar_error"),
  manageToken: text("manage_token").unique(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  globalContactIdx: index("idx_appointments_global_contact_id").on(table.globalContactId),
}));

export const insertAppointmentSchema = createInsertSchema(appointments).omit({
  globalContactId: true,
  calendarConnectionId: true,
  calendarEventId: true,
  calendarSyncedAt: true,
  calendarError: true,
  manageToken: true,
  id: true,
  createdAt: true,
  updatedAt: true,
});
export const createAppointmentSchema = insertAppointmentSchema.omit({ userId: true });
/** An edit: the booking's own fields only — never its account, id, guest link or calendar sync state. */
export const updateAppointmentSchema = createAppointmentSchema.partial().extend({
  appointmentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be a date (YYYY-MM-DD)").optional(),
  appointmentTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, "must be a time (HH:MM)").optional(),
  duration: z.number().int().min(5).max(1440).optional(),
});
export type InsertAppointment = z.infer<typeof insertAppointmentSchema>;
export type CreateAppointment = z.infer<typeof createAppointmentSchema>;
export type Appointment = typeof appointments.$inferSelect;

// Appointment Settings table
export const appointmentSettings = pgTable("appointment_settings", {
  id: varchar("id").primaryKey(),
  userId: varchar("user_id").notNull().unique(),
  allowOverlapping: boolean("allow_overlapping").default(false).notNull(),
  bufferMinutes: integer("buffer_minutes").default(0).notNull(),
  maxPerDay: integer("max_per_day"),
  workingHours: jsonb("working_hours").notNull().$type<{
    monday: { start: string; end: string; enabled: boolean };
    tuesday: { start: string; end: string; enabled: boolean };
    wednesday: { start: string; end: string; enabled: boolean };
    thursday: { start: string; end: string; enabled: boolean };
    friday: { start: string; end: string; enabled: boolean };
    saturday: { start: string; end: string; enabled: boolean };
    sunday: { start: string; end: string; enabled: boolean };
  }>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertAppointmentSettingsSchema = createInsertSchema(appointmentSettings).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export const createAppointmentSettingsSchema = insertAppointmentSettingsSchema.omit({ userId: true });
export type InsertAppointmentSettings = z.infer<typeof insertAppointmentSettingsSchema>;
export type CreateAppointmentSettings = z.infer<typeof createAppointmentSettingsSchema>;
export type AppointmentSettings = typeof appointmentSettings.$inferSelect;

// Forms table
export const forms = pgTable("forms", {
  id: varchar("id").primaryKey(),
  userId: varchar("user_id").notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description"),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const insertFormSchema = createInsertSchema(forms).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export const createFormSchema = insertFormSchema.omit({ userId: true });
export type InsertForm = z.infer<typeof insertFormSchema>;
export type CreateForm = z.infer<typeof createFormSchema>;
export type Form = typeof forms.$inferSelect;

// Form Fields table
export const formFields = pgTable("form_fields", {
  id: varchar("id").primaryKey(),
  formId: varchar("form_id").notNull().references(() => forms.id, { onDelete: "cascade" }),
  question: text("question").notNull(),
  fieldType: varchar("field_type", { length: 50 }).notNull(),
  options: jsonb("options").$type<string[]>(),
  isRequired: boolean("is_required").default(true).notNull(),
  order: integer("order").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertFormFieldSchema = createInsertSchema(formFields).omit({
  id: true,
  createdAt: true,
});
export type InsertFormField = z.infer<typeof insertFormFieldSchema>;
export type FormField = typeof formFields.$inferSelect;

// Form Submissions table
export const formSubmissions = pgTable("form_submissions", {
  id: varchar("id").primaryKey(),
  formId: varchar("form_id").notNull().references(() => forms.id),
  callId: varchar("call_id"),
  flowExecutionId: varchar("flow_execution_id").references(() => flowExecutions.id),
  contactName: varchar("contact_name", { length: 255 }),
  contactPhone: varchar("contact_phone", { length: 50 }),
  responses: jsonb("responses").notNull().$type<{
    fieldId: string;
    question: string;
    answer: string;
  }[]>(),
  // PLT-05: the person this row belongs to (set by the database, see migrations/0002_global_contacts_linking.sql).
  globalContactId: varchar("global_contact_id").references(() => globalContacts.id, { onDelete: "set null" }),
  submittedAt: timestamp("submitted_at").defaultNow().notNull(),
}, (table) => ({
  globalContactIdx: index("idx_form_submissions_global_contact_id").on(table.globalContactId),
}));

export const insertFormSubmissionSchema = createInsertSchema(formSubmissions).omit({
  globalContactId: true,
  id: true,
  submittedAt: true,
});
export type InsertFormSubmission = z.infer<typeof insertFormSubmissionSchema>;
export type FormSubmission = typeof formSubmissions.$inferSelect;

// SEO Settings table - Platform-wide SEO configuration
export interface SitemapUrl {
  url: string;
  changefreq: "always" | "hourly" | "daily" | "weekly" | "monthly" | "yearly" | "never";
  priority: number;
  lastmod?: string;
}

export interface RobotsRule {
  userAgent: string;
  allow: string[];
  disallow: string[];
}

export interface StructuredDataConfig {
  organizationName: string;
  organizationUrl: string;
  organizationLogo: string;
  organizationDescription: string;
  socialProfiles: string[];
  contactEmail: string;
  contactPhone: string;
}

// FAQ structured data for Google FAQ rich snippets
export interface FaqItem {
  question: string;
  answer: string;
}

// Product structured data for Google Product rich snippets
export interface ProductStructuredData {
  name: string;
  description: string;
  image: string;
  brand: string;
  sku: string;
  price: string;
  priceCurrency: string;
  availability: "InStock" | "OutOfStock" | "PreOrder" | "Discontinued";
  url: string;
  ratingValue?: string;
  ratingCount?: string;
}

export const seoSettings = pgTable("seo_settings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  
  // Meta Tags - Default values for pages without specific SEO
  defaultTitle: text("default_title").default("AI Calling Platform"),
  defaultDescription: text("default_description").default("Enterprise AI-powered bulk calling platform with voice agents, Twilio integration, and intelligent lead classification."),
  defaultKeywords: text("default_keywords").array().default(sql`ARRAY[]::text[]`),
  defaultOgImage: text("default_og_image").default("/og-image.png"),
  
  // Sitemap Configuration
  sitemapEnabled: boolean("sitemap_enabled").default(true),
  sitemapUrls: jsonb("sitemap_urls").$type<SitemapUrl[]>().default([]),
  sitemapAutoGenerate: boolean("sitemap_auto_generate").default(true),
  
  // Robots.txt Configuration
  robotsEnabled: boolean("robots_enabled").default(true),
  robotsRules: jsonb("robots_rules").$type<RobotsRule[]>().default([
    {
      userAgent: "*",
      allow: ["/", "/pricing", "/features", "/use-cases", "/integrations", "/blog", "/contact", "/about", "/privacy", "/terms"],
      disallow: ["/app/", "/admin/", "/api/"]
    }
  ]),
  robotsCrawlDelay: integer("robots_crawl_delay").default(0),
  
  // Structured Data / Schema.org
  structuredDataEnabled: boolean("structured_data_enabled").default(true),
  structuredData: jsonb("structured_data").$type<StructuredDataConfig>().default({
    organizationName: "",
    organizationUrl: "",
    organizationLogo: "/logo.png",
    organizationDescription: "AI-powered voice agents for automated calling",
    socialProfiles: [],
    contactEmail: "",
    contactPhone: ""
  }),
  
  // FAQ Structured Data for rich snippets
  structuredDataFaq: jsonb("structured_data_faq").$type<FaqItem[]>().default([]),
  structuredDataFaqEnabled: boolean("structured_data_faq_enabled").default(false),
  
  // Product Structured Data for rich snippets
  structuredDataProduct: jsonb("structured_data_product").$type<ProductStructuredData | null>().default(null),
  structuredDataProductEnabled: boolean("structured_data_product_enabled").default(false),
  
  // Social Media Meta Tags
  twitterHandle: text("twitter_handle"),
  facebookAppId: text("facebook_app_id"),
  
  // Advanced Settings
  canonicalBaseUrl: text("canonical_base_url"),
  googleVerification: text("google_verification"),
  bingVerification: text("bing_verification"),
  
  // Audit
  updatedBy: varchar("updated_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertSeoSettingsSchema = createInsertSchema(seoSettings).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertSeoSettings = z.infer<typeof insertSeoSettingsSchema>;
export type SeoSettings = typeof seoSettings.$inferSelect;

// ============================================================
// ANALYTICS & TRACKING SCRIPTS
// ============================================================

// Analytics Scripts - Admin-configurable tracking scripts (GTM, GA4, Facebook Pixel, etc.)
export const analyticsScripts = pgTable("analytics_scripts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  
  // Script Identity
  name: text("name").notNull(), // Display name (e.g., "Google Tag Manager", "Facebook Pixel")
  type: text("type").notNull().default("custom"), // 'gtm', 'ga4', 'facebook_pixel', 'linkedin', 'twitter', 'tiktok', 'hotjar', 'clarity', 'custom'
  
  // Script Content
  code: text("code").notNull(), // Legacy single code field (for backward compatibility)
  headCode: text("head_code"), // Code to inject in <head> section
  bodyCode: text("body_code"), // Code to inject after <body> tag (e.g., GTM noscript)
  
  // Placement Configuration - Array supports multiple placements (e.g., both head and body for some scripts like GTM)
  placement: text("placement").array().notNull().default(sql`ARRAY['head']::text[]`), // Array of 'head' and/or 'body' - where to inject the script
  loadPriority: integer("load_priority").notNull().default(0), // Higher priority = loads first (within placement group)
  
  // Script Attributes (for <script> tag configuration)
  async: boolean("async").default(false), // Add async attribute
  defer: boolean("defer").default(false), // Add defer attribute
  
  // Status
  enabled: boolean("enabled").notNull().default(true),
  
  // Page Scope - Control where scripts are injected
  hideOnInternalPages: boolean("hide_on_internal_pages").notNull().default(false), // Hide on admin/user dashboard pages
  
  // Notes for admin reference
  description: text("description"),
  
  // Audit
  updatedBy: varchar("updated_by").references(() => users.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertAnalyticsScriptSchema = createInsertSchema(analyticsScripts).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertAnalyticsScript = z.infer<typeof insertAnalyticsScriptSchema>;
export type AnalyticsScript = typeof analyticsScripts.$inferSelect;

// ============================================================
// PAYMENT TRANSACTIONS & INVOICING SYSTEM
// ============================================================

// Payment Transactions - Unified log of all payments (plans + credits) across all gateways
export const paymentTransactions = pgTable("payment_transactions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  
  // Transaction Type
  type: text("type").notNull(), // 'subscription' or 'credits'
  
  // Gateway Information
  gateway: text("gateway").notNull(), // 'stripe', 'razorpay', 'paypal', 'paystack', 'mercadopago'
  gatewayTransactionId: text("gateway_transaction_id"), // Payment intent ID, order ID, etc.
  gatewaySubscriptionId: text("gateway_subscription_id"), // For subscription payments
  
  // Amount & Currency
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  currency: text("currency").notNull().default("USD"),
  
  // Related Records
  planId: varchar("plan_id").references(() => plans.id, { onDelete: "set null" }),
  creditPackageId: varchar("credit_package_id").references(() => creditPackages.id, { onDelete: "set null" }),
  subscriptionId: varchar("subscription_id").references(() => userSubscriptions.id, { onDelete: "set null" }),
  
  // Transaction Details
  description: text("description").notNull(),
  billingPeriod: text("billing_period"), // 'monthly', 'yearly' for subscriptions
  creditsAwarded: integer("credits_awarded"), // For credit purchases
  
  // Status
  status: text("status").notNull().default("pending"), // 'pending', 'completed', 'failed', 'refunded', 'partially_refunded'
  
  // Invoice Reference
  invoiceId: varchar("invoice_id"), // Will be linked after invoice generation
  
  // Metadata
  metadata: jsonb("metadata"), // Additional gateway-specific data
  
  // Timestamps
  completedAt: timestamp("completed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertPaymentTransactionSchema = createInsertSchema(paymentTransactions).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertPaymentTransaction = z.infer<typeof insertPaymentTransactionSchema>;
export type PaymentTransaction = typeof paymentTransactions.$inferSelect;

// Refunds - Track all refunds across gateways
export const refunds = pgTable("refunds", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  transactionId: varchar("transaction_id").notNull().references(() => paymentTransactions.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  
  // Refund Details
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  currency: text("currency").notNull().default("USD"),
  
  // Gateway Information
  gateway: text("gateway").notNull(), // Same as original transaction
  gatewayRefundId: text("gateway_refund_id"), // Refund ID from gateway
  
  // Refund Type
  reason: text("reason").notNull(), // 'admin_request', 'chargeback', 'customer_request', 'duplicate', 'fraudulent'
  initiatedBy: text("initiated_by").notNull(), // 'admin', 'customer', 'gateway' (for chargebacks)
  adminId: varchar("admin_id").references(() => users.id, { onDelete: "set null" }), // Admin who processed refund
  
  // Status
  status: text("status").notNull().default("pending"), // 'pending', 'processing', 'completed', 'failed'
  
  // Credits Reversal
  creditsReversed: integer("credits_reversed"), // Credits taken back
  
  // User Suspension (for chargebacks)
  userSuspended: boolean("user_suspended").notNull().default(false),
  
  // Notes
  adminNote: text("admin_note"), // Internal note from admin
  customerNote: text("customer_note"), // Note visible to customer
  
  // Metadata
  metadata: jsonb("metadata"), // Gateway-specific refund data
  
  // Refund Note PDF
  refundNoteNumber: text("refund_note_number"), // e.g., RN-2024-0001
  pdfUrl: text("pdf_url"), // URL to stored refund note PDF
  pdfGeneratedAt: timestamp("pdf_generated_at"),
  
  // Timestamps
  processedAt: timestamp("processed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertRefundSchema = createInsertSchema(refunds).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertRefund = z.infer<typeof insertRefundSchema>;
export type Refund = typeof refunds.$inferSelect;

// Invoices - PDF invoices for all transactions
export const invoices = pgTable("invoices", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  transactionId: varchar("transaction_id").notNull().references(() => paymentTransactions.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  
  // Invoice Number (human-readable)
  invoiceNumber: text("invoice_number").notNull().unique(), // e.g., INV-2024-00001
  
  // Customer Details (snapshot at time of invoice)
  customerName: text("customer_name").notNull(),
  customerEmail: text("customer_email").notNull(),
  customerAddress: text("customer_address"),
  
  // Invoice Details
  description: text("description").notNull(),
  lineItems: jsonb("line_items").notNull().$type<{
    description: string;
    quantity: number;
    unitPrice: number;
    total: number;
  }[]>(),
  
  // Amounts
  subtotal: decimal("subtotal", { precision: 10, scale: 2 }).notNull(),
  tax: decimal("tax", { precision: 10, scale: 2 }).default("0.00"),
  total: decimal("total", { precision: 10, scale: 2 }).notNull(),
  currency: text("currency").notNull().default("USD"),
  
  // Gateway & Payment Info
  gateway: text("gateway").notNull(),
  paymentMethod: text("payment_method"), // 'card', 'bank_transfer', etc.
  
  // PDF Storage
  pdfUrl: text("pdf_url"), // URL to stored PDF
  pdfGeneratedAt: timestamp("pdf_generated_at"),
  
  // Status
  status: text("status").notNull().default("draft"), // 'draft', 'sent', 'paid', 'void'
  
  // Email Delivery
  emailSentAt: timestamp("email_sent_at"),
  emailSentTo: text("email_sent_to"),
  
  // Timestamps
  issuedAt: timestamp("issued_at").notNull().defaultNow(),
  dueAt: timestamp("due_at"),
  paidAt: timestamp("paid_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertInvoiceSchema = createInsertSchema(invoices).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertInvoice = z.infer<typeof insertInvoiceSchema>;
export type Invoice = typeof invoices.$inferSelect;

// Payment Webhook Queue - For retry logic on failed webhook processing
export const paymentWebhookQueue = pgTable("payment_webhook_queue", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  
  // Webhook Source
  gateway: text("gateway").notNull(), // 'stripe', 'razorpay', 'paypal', 'paystack', 'mercadopago'
  eventType: text("event_type").notNull(), // e.g., 'payment_intent.succeeded', 'subscription.created'
  eventId: text("event_id").notNull(), // Gateway's event ID for idempotency
  
  // Payload
  payload: jsonb("payload").notNull(), // Full webhook payload
  
  // Processing Status
  status: text("status").notNull().default("pending"), // 'pending', 'processing', 'completed', 'failed', 'expired'
  
  // Retry Information
  attemptCount: integer("attempt_count").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull().default(5),
  lastAttemptAt: timestamp("last_attempt_at"),
  nextRetryAt: timestamp("next_retry_at"),
  
  // Error Tracking
  lastError: text("last_error"),
  errorHistory: jsonb("error_history").$type<{
    attempt: number;
    error: string;
    timestamp: string;
  }[]>(),
  
  // Related Records (if known)
  userId: varchar("user_id").references(() => users.id, { onDelete: "set null" }),
  transactionId: varchar("transaction_id").references(() => paymentTransactions.id, { onDelete: "set null" }),
  
  // Timestamps
  receivedAt: timestamp("received_at").notNull().defaultNow(),
  processedAt: timestamp("processed_at"),
  expiresAt: timestamp("expires_at").notNull(), // 24 hours from receivedAt
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertPaymentWebhookQueueSchema = createInsertSchema(paymentWebhookQueue).omit({
  id: true,
  createdAt: true,
});
export type InsertPaymentWebhookQueue = z.infer<typeof insertPaymentWebhookQueueSchema>;
export type PaymentWebhookQueue = typeof paymentWebhookQueue.$inferSelect;

// Email Notification Settings - Admin-configurable email types
export const emailNotificationSettings = pgTable("email_notification_settings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  
  // Email Type
  eventType: text("event_type").notNull().unique(), // 'welcome', 'purchase_confirmation', 'low_credits', 'campaign_completed', etc.
  displayName: text("display_name").notNull(), // Human-readable name
  description: text("description"), // Description of when this email is sent
  
  // Settings
  isEnabled: boolean("is_enabled").notNull().default(true),
  
  // Template Reference (optional - for custom templates)
  templateId: varchar("template_id").references(() => emailTemplates.id, { onDelete: "set null" }),
  
  // Thresholds (for certain event types)
  thresholdValue: integer("threshold_value"), // e.g., credit count for low_credits alert
  
  // Metadata
  category: text("category").notNull().default("general"), // 'authentication', 'billing', 'campaigns', 'account', 'general'
  
  // Audit
  updatedBy: varchar("updated_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertEmailNotificationSettingsSchema = createInsertSchema(emailNotificationSettings).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertEmailNotificationSettings = z.infer<typeof insertEmailNotificationSettingsSchema>;
export type EmailNotificationSettings = typeof emailNotificationSettings.$inferSelect;

// Banned Words - Admin-configurable list of prohibited words/phrases for call monitoring
export const bannedWords = pgTable("banned_words", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  word: text("word").notNull(), // The banned word or phrase
  category: text("category").notNull().default("general"), // 'profanity', 'harassment', 'hate_speech', 'threats', 'general'
  severity: text("severity").notNull().default("medium"), // 'low', 'medium', 'high', 'critical'
  isActive: boolean("is_active").notNull().default(true),
  autoBlock: boolean("auto_block").notNull().default(false), // Auto-block user when detected
  createdBy: varchar("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertBannedWordSchema = createInsertSchema(bannedWords).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertBannedWord = z.infer<typeof insertBannedWordSchema>;
export type BannedWord = typeof bannedWords.$inferSelect;

// Content Violations - Log of detected banned words in calls
export const contentViolations = pgTable("content_violations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  callId: varchar("call_id").notNull().references(() => calls.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  bannedWordId: varchar("banned_word_id").references(() => bannedWords.id, { onDelete: "set null" }),
  detectedWord: text("detected_word").notNull(), // The actual word detected
  context: text("context"), // Surrounding text for context
  severity: text("severity").notNull().default("medium"), // 'low', 'medium', 'high', 'critical'
  status: text("status").notNull().default("pending"), // 'pending', 'reviewed', 'dismissed', 'actioned'
  reviewedBy: varchar("reviewed_by").references(() => users.id, { onDelete: "set null" }),
  reviewedAt: timestamp("reviewed_at"),
  actionTaken: text("action_taken"), // 'warning', 'blocked', 'dismissed', etc.
  notes: text("notes"), // Admin notes
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertContentViolationSchema = createInsertSchema(contentViolations).omit({
  id: true,
  createdAt: true,
});
export type InsertContentViolation = z.infer<typeof insertContentViolationSchema>;
export type ContentViolation = typeof contentViolations.$inferSelect;

// ============================================================
// PLIVO + OPENAI REALTIME ENGINE TABLES
// Alternative voice AI engine using Plivo for telephony and OpenAI Realtime API
// ============================================================

// OpenAI API Key Pool - Similar to ElevenLabs pool with model tier support
export const openaiCredentials = pgTable("openai_credentials", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  apiKey: secretText("api_key").notNull(), // stored encrypted (shared/secret-column.ts)
  modelTier: text("model_tier").notNull().default("free"), // 'free' (gpt-realtime-mini) or 'pro' (gpt-realtime-1.5)
  isActive: boolean("is_active").notNull().default(true),
  maxConcurrency: integer("max_concurrency").notNull().default(50),
  currentLoad: integer("current_load").notNull().default(0),
  totalAssignedAgents: integer("total_assigned_agents").notNull().default(0),
  totalAssignedUsers: integer("total_assigned_users").notNull().default(0),
  maxAgentsThreshold: integer("max_agents_threshold").notNull().default(100),
  lastHealthCheck: timestamp("last_health_check"),
  healthStatus: text("health_status").notNull().default("healthy"), // healthy, degraded, unhealthy
  metadata: jsonb("metadata"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertOpenaiCredentialSchema = createInsertSchema(openaiCredentials, { apiKey: z.string().min(1) }).omit({
  id: true,
  currentLoad: true,
  totalAssignedAgents: true,
  totalAssignedUsers: true,
  lastHealthCheck: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertOpenaiCredential = z.infer<typeof insertOpenaiCredentialSchema>;
export type OpenaiCredential = typeof openaiCredentials.$inferSelect;

// Plivo Credentials - Account credentials for Plivo telephony
export const plivoCredentials = pgTable("plivo_credentials", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  authId: text("auth_id").notNull(),
  authToken: text("auth_token").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  isPrimary: boolean("is_primary").notNull().default(false),
  metadata: jsonb("metadata"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertPlivoCredentialSchema = createInsertSchema(plivoCredentials).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertPlivoCredential = z.infer<typeof insertPlivoCredentialSchema>;
export type PlivoCredential = typeof plivoCredentials.$inferSelect;

// Plivo Phone Numbers
export const plivoPhoneNumbers = pgTable("plivo_phone_numbers", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id, { onDelete: "cascade" }),
  plivoCredentialId: varchar("plivo_credential_id").references(() => plivoCredentials.id, { onDelete: "set null" }),
  openaiCredentialId: varchar("openai_credential_id").references(() => openaiCredentials.id, { onDelete: "set null" }),
  phoneNumber: text("phone_number").notNull().unique(),
  plivoNumberId: text("plivo_number_id").notNull().unique(),
  friendlyName: text("friendly_name"),
  country: text("country").notNull(),
  region: text("region"),
  numberType: text("number_type").default("local"), // local, toll_free, national
  capabilities: jsonb("capabilities"), // { voice: true, sms: true }
  status: text("status").notNull().default("active"), // active, pending, released, suspended
  
  // Pricing (admin-configured credits)
  purchaseCredits: integer("purchase_credits").notNull().default(0),
  monthlyCredits: integer("monthly_credits").notNull().default(0),
  nextBillingDate: timestamp("next_billing_date"),
  
  // Incoming agent connection
  assignedAgentId: varchar("assigned_agent_id").references(() => agents.id, { onDelete: "set null" }),
  
  purchasedAt: timestamp("purchased_at").notNull().defaultNow(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertPlivoPhoneNumberSchema = createInsertSchema(plivoPhoneNumbers).omit({
  id: true,
  purchasedAt: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertPlivoPhoneNumber = z.infer<typeof insertPlivoPhoneNumberSchema>;
export type PlivoPhoneNumber = typeof plivoPhoneNumbers.$inferSelect;

// Plivo Calls - Call records with transcripts and AI summaries
export const plivoCalls = pgTable("plivo_calls", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id, { onDelete: "cascade" }),
  campaignId: varchar("campaign_id").references(() => campaigns.id, { onDelete: "cascade" }),
  contactId: varchar("contact_id").references(() => contacts.id, { onDelete: "cascade" }),
  agentId: varchar("agent_id").references(() => agents.id, { onDelete: "set null" }),
  plivoPhoneNumberId: varchar("plivo_phone_number_id").references(() => plivoPhoneNumbers.id, { onDelete: "set null" }),
  openaiCredentialId: varchar("openai_credential_id").references(() => openaiCredentials.id, { onDelete: "set null" }),
  
  // Plivo identifiers
  plivoCallUuid: text("plivo_call_uuid").unique(),
  fromNumber: text("from_number").notNull(),
  toNumber: text("to_number").notNull(),
  
  // OpenAI session
  openaiSessionId: text("openai_session_id"),
  openaiVoice: text("openai_voice").default("alloy"),
  openaiModel: text("openai_model").default("gpt-realtime-1.5"),
  
  // Call status
  status: text("status").notNull().default("pending"), // pending, initiated, ringing, in-progress, completed, busy, failed, no-answer, canceled
  callDirection: text("call_direction").notNull().default("outbound"), // inbound, outbound
  duration: integer("duration"), // seconds
  
  // Recording
  recordingId: text("recording_id"),
  recordingUrl: text("recording_url"),
  recordingDuration: integer("recording_duration"),
  
  // AI analysis
  transcript: text("transcript"),
  aiSummary: text("ai_summary"),
  leadQualityScore: integer("lead_quality_score"), // 1-100
  sentiment: text("sentiment"), // positive, neutral, negative
  classification: text("classification"), // hot, warm, cold, lost
  keyPoints: jsonb("key_points"), // string[]
  nextActions: jsonb("next_actions"), // string[]
  
  // Call transfer
  wasTransferred: boolean("was_transferred").default(false),
  transferredTo: text("transferred_to"),
  transferredAt: timestamp("transferred_at"),
  
  // Timestamps
  startedAt: timestamp("started_at"),
  answeredAt: timestamp("answered_at"),
  endedAt: timestamp("ended_at"),
  metadata: jsonb("metadata"),
  // PLT-05: the person this row belongs to (set by the database, see migrations/0002_global_contacts_linking.sql).
  globalContactId: varchar("global_contact_id").references(() => globalContacts.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  globalContactIdx: index("idx_plivo_calls_global_contact_id").on(table.globalContactId),
}));

export const insertPlivoCallSchema = createInsertSchema(plivoCalls).omit({
  globalContactId: true,
  id: true,
  createdAt: true,
});
export type InsertPlivoCall = z.infer<typeof insertPlivoCallSchema>;
export type PlivoCall = typeof plivoCalls.$inferSelect;

// Campaign Jobs - For tracking individual call jobs in campaigns
export const campaignJobs = pgTable("campaign_jobs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  campaignId: varchar("campaign_id").notNull(),
  contactId: varchar("contact_id").notNull(),
  engine: text("engine").notNull().default("plivo"), // 'plivo' or 'twilio'
  status: text("status").notNull().default("pending"), // pending, processing, completed, failed
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error"),
  workerId: text("worker_id"), // For distributed processing
  createdAt: timestamp("created_at").notNull().defaultNow(),
  processedAt: timestamp("processed_at"),
  completedAt: timestamp("completed_at"),
});

export const insertCampaignJobSchema = createInsertSchema(campaignJobs).omit({
  id: true,
  createdAt: true,
});

export type InsertCampaignJob = z.infer<typeof insertCampaignJobSchema>;
export type CampaignJob = typeof campaignJobs.$inferSelect;

// Plivo Phone Pricing - Admin-configured pricing per country
export const plivoPhonePricing = pgTable("plivo_phone_pricing", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  countryCode: text("country_code").notNull().unique(), // ISO 2-letter country code
  countryName: text("country_name").notNull(),
  purchaseCredits: integer("purchase_credits").notNull().default(100),
  monthlyCredits: integer("monthly_credits").notNull().default(50),
  kycRequired: boolean("kyc_required").notNull().default(false), // Whether KYC verification is required for this country
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertPlivoPhonePricingSchema = createInsertSchema(plivoPhonePricing).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertPlivoPhonePricing = z.infer<typeof insertPlivoPhonePricingSchema>;
export type PlivoPhonePricing = typeof plivoPhonePricing.$inferSelect;

// ============================================================
// User KYC Documents - For phone number purchase verification
// ============================================================
export const userKycDocuments = pgTable("user_kyc_documents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  documentType: text("document_type").notNull(), // photo, company_registration, gst_certificate, authorization_letter
  fileName: text("file_name").notNull(),
  filePath: text("file_path").notNull(),
  mimeType: text("mime_type").notNull(),
  fileSize: integer("file_size"),
  uploadedAt: timestamp("uploaded_at").notNull().defaultNow(),
});

export const insertUserKycDocumentSchema = createInsertSchema(userKycDocuments).omit({
  id: true,
  uploadedAt: true,
});
export type InsertUserKycDocument = z.infer<typeof insertUserKycDocumentSchema>;
export type UserKycDocument = typeof userKycDocuments.$inferSelect;

// ============================================================
// Twilio + OpenAI Realtime Engine - Isolated Call Records
// Separate from Plivo+OpenAI and Twilio+ElevenLabs integrations
// ============================================================
export const twilioOpenaiCalls = pgTable("twilio_openai_calls", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id, { onDelete: "cascade" }),
  campaignId: varchar("campaign_id").references(() => campaigns.id, { onDelete: "cascade" }),
  contactId: varchar("contact_id").references(() => contacts.id, { onDelete: "cascade" }),
  agentId: varchar("agent_id").references(() => agents.id, { onDelete: "set null" }),
  twilioPhoneNumberId: varchar("twilio_phone_number_id").references(() => phoneNumbers.id, { onDelete: "set null" }),
  openaiCredentialId: varchar("openai_credential_id").references(() => openaiCredentials.id, { onDelete: "set null" }),
  
  twilioCallSid: text("twilio_call_sid").unique(),
  fromNumber: text("from_number").notNull(),
  toNumber: text("to_number").notNull(),
  
  openaiSessionId: text("openai_session_id"),
  openaiVoice: text("openai_voice").default("alloy"),
  openaiModel: text("openai_model").default("gpt-realtime-1.5"),
  
  status: text("status").notNull().default("pending"),
  callDirection: text("call_direction").notNull().default("outbound"),
  duration: integer("duration"),
  
  recordingUrl: text("recording_url"),
  recordingDuration: integer("recording_duration"),
  
  transcript: text("transcript"),
  aiSummary: text("ai_summary"),
  leadQualityScore: integer("lead_quality_score"),
  sentiment: text("sentiment"),
  classification: text("classification"),
  keyPoints: jsonb("key_points"),
  nextActions: jsonb("next_actions"),
  
  wasTransferred: boolean("was_transferred").default(false),
  transferredTo: text("transferred_to"),
  transferredAt: timestamp("transferred_at"),
  
  startedAt: timestamp("started_at"),
  answeredAt: timestamp("answered_at"),
  endedAt: timestamp("ended_at"),
  metadata: jsonb("metadata"),
  // PLT-05: the person this row belongs to (set by the database, see migrations/0002_global_contacts_linking.sql).
  globalContactId: varchar("global_contact_id").references(() => globalContacts.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  globalContactIdx: index("idx_twilio_openai_calls_global_contact_id").on(table.globalContactId),
}));

export const insertTwilioOpenaiCallSchema = createInsertSchema(twilioOpenaiCalls).omit({
  globalContactId: true,
  id: true,
  createdAt: true,
});
export type InsertTwilioOpenaiCall = z.infer<typeof insertTwilioOpenaiCallSchema>;
export type TwilioOpenaiCall = typeof twilioOpenaiCalls.$inferSelect;

// ============================================================
// Demo Call Sessions - Browser-based demo calls for visitors
// ============================================================
export const demoSessions = pgTable("demo_sessions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  sessionToken: text("session_token").notNull().unique(),
  visitorIp: text("visitor_ip"),
  visitorFingerprint: text("visitor_fingerprint"),
  language: text("language").notNull().default("en"),
  voice: text("voice").notNull().default("alloy"),
  status: text("status").notNull().default("pending"),
  duration: integer("duration"),
  maxDuration: integer("max_duration").notNull().default(60),
  transcript: text("transcript"),
  openaiSessionId: text("openai_session_id"),
  openaiCredentialId: varchar("openai_credential_id").references(() => openaiCredentials.id, { onDelete: "set null" }),
  metadata: jsonb("metadata").$type<Record<string, unknown>>(),
  startedAt: timestamp("started_at"),
  endedAt: timestamp("ended_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertDemoSessionSchema = createInsertSchema(demoSessions).omit({
  id: true,
  createdAt: true,
});
export type InsertDemoSession = z.infer<typeof insertDemoSessionSchema>;
export type DemoSession = typeof demoSessions.$inferSelect;

// ============================================================
// CRM Module - Lead Management System
// Isolated module for managing leads from campaigns and incoming calls
// ============================================================

// Lead Stages - User-customizable pipeline stages
/** IND-02: a lead pipeline (e.g. buyers vs owners), each with its own stages. Every account has a default one. */
export const pipelines = pgTable("pipelines", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  isDefault: boolean("is_default").notNull().default(false),
  position: integer("position").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userIdx: index("idx_pipelines_user").on(table.userId, table.position),
  oneDefault: uniqueIndex("uq_pipelines_default").on(table.userId).where(sql`is_default`),
}));

// DSH-01: each person's command-dashboard layout (owner = "owner", a team member = their id): widget names in order.
export const dashboardLayouts = pgTable("dashboard_layouts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  memberKey: text("member_key").notNull().default("owner"),
  widgets: jsonb("widgets").notNull().default(sql`'[]'::jsonb`),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  person: uniqueIndex("uq_dashboard_layouts_person").on(table.userId, table.memberKey),
}));

export const leadStages = pgTable("lead_stages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  pipelineId: varchar("pipeline_id").references(() => pipelines.id, { onDelete: "cascade" }), // IND-02
  name: text("name").notNull(),
  color: text("color").notNull().default("#6B7280"), // Hex color for stage header
  order: integer("order").notNull().default(0), // Display order in Kanban
  isDefault: boolean("is_default").notNull().default(false), // System default stages can't be deleted
  isCustom: boolean("is_custom").notNull().default(true), // User-created stages
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertLeadStageSchema = createInsertSchema(leadStages).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertLeadStage = z.infer<typeof insertLeadStageSchema>;
export type LeadStage = typeof leadStages.$inferSelect;

// Leads - Main CRM leads table
export const leads = pgTable("leads", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  
  // Source - Either from a campaign or incoming connection
  sourceType: text("source_type").notNull(), // 'campaign' | 'incoming'
  campaignId: varchar("campaign_id").references(() => campaigns.id, { onDelete: "cascade" }),
  incomingConnectionId: varchar("incoming_connection_id").references(() => incomingConnections.id, { onDelete: "cascade" }),
  
  // Contact Information
  firstName: text("first_name"),
  lastName: text("last_name"),
  phone: text("phone").notNull(),
  email: text("email"),
  company: text("company"),
  customFields: jsonb("custom_fields").$type<Record<string, unknown>>(),
  
  // Pipeline Status
  pipelineId: varchar("pipeline_id").references(() => pipelines.id, { onDelete: "set null" }), // IND-02
  stageId: varchar("stage_id").references(() => leadStages.id, { onDelete: "set null" }),
  stage: text("stage").notNull().default("new"), // Fallback stage name: new, hot, appointment, form_submitted, follow_up, not_interested, no_answer
  
  // AI-Generated Insights
  leadScore: integer("lead_score"), // 1-100 AI-generated score
  aiSummary: text("ai_summary"), // AI-generated call summary
  aiNextAction: text("ai_next_action"), // Suggested next action
  sentiment: text("sentiment"), // positive, neutral, negative
  aiCategory: text("ai_category"), // AI-assigned category: 'warm' | 'hot' | 'appointment_booked' | 'form_submitted' | 'call_transfer' | 'need_follow_up' | null (uncategorized)
  
  // Tool Execution Flags - Show badges on lead card
  hasAppointment: boolean("has_appointment").notNull().default(false),
  hasFormSubmission: boolean("has_form_submission").notNull().default(false),
  hasTransfer: boolean("has_transfer").notNull().default(false),
  hasCallback: boolean("has_callback").notNull().default(false),
  
  // Appointment Details (if hasAppointment)
  appointmentDate: timestamp("appointment_date"),
  appointmentDetails: jsonb("appointment_details").$type<Record<string, unknown>>(),
  
  // Form Submission Details (if hasFormSubmission)
  formData: jsonb("form_data").$type<Record<string, unknown>>(),
  
  // Transfer Details (if hasTransfer)
  transferredTo: text("transferred_to"),
  transferredAt: timestamp("transferred_at"),
  
  // Callback/Follow-up Scheduling
  callbackScheduled: timestamp("callback_scheduled"),
  callbackCompleted: boolean("callback_completed").notNull().default(false),
  
  // Call Reference - Link to the call record
  callId: varchar("call_id").references(() => calls.id, { onDelete: "set null" }),
  plivoCallId: varchar("plivo_call_id").references(() => plivoCalls.id, { onDelete: "set null" }),
  twilioOpenaiCallId: varchar("twilio_openai_call_id").references(() => twilioOpenaiCalls.id, { onDelete: "set null" }),
  
  // Total calls made to this lead (for follow-ups)
  totalCalls: integer("total_calls").notNull().default(1),
  lastCallAt: timestamp("last_call_at"),
  
  // Tags for organization
  tags: text("tags").array(),
  
  // Assignment for team accounts
  assignedUserId: varchar("assigned_user_id").references(() => users.id, { onDelete: "set null" }),
  
  // PLT-05: the person this row belongs to (set by the database, see migrations/0002_global_contacts_linking.sql).
  globalContactId: varchar("global_contact_id").references(() => globalContacts.id, { onDelete: "set null" }),

  // INB-01 / INB-02: where an inbound lead came from (server/inbound/). sourceType: api | webhook | website_form | chat
  sourceId: varchar("source_id"), // lead_sources.id
  sourceLabel: text("source_label"), // "Facebook ad", "Website form" …
  attribution: jsonb("attribution").$type<Record<string, unknown>>(), // { utm: {source, medium, campaign, term, content}, formName, pageUrl, referrer }
  externalRef: text("external_ref"), // the sender's own id (or "chat_lead:<id>"): the same lead is never imported twice
  conversationId: varchar("conversation_id"), // INB-02: the chat transcript
  language: text("language"),
  country: text("country"),
  product: text("product"),
  dealValue: decimal("deal_value", { precision: 14, scale: 2 }),
  // INB-05: the first answer the lead got
  firstResponseAt: timestamp("first_response_at"),
  firstResponseChannel: text("first_response_channel"),
  responseSeconds: integer("response_seconds"),
  // INB-07: the sales rep (owner or team member) and the SLA
  assignedRepId: varchar("assigned_rep_id"), // sales_reps.id
  assignedAt: timestamp("assigned_at"),
  contactedAt: timestamp("contacted_at"),
  reassignments: integer("reassignments").notNull().default(0),
  // INB-06: answers to the account's criteria ({ answers: { key: { value, source, evidence, at } }, reasons }), score and status by the rules
  qualification: jsonb("qualification").$type<Record<string, unknown>>(),
  qualificationStatus: text("qualification_status"), // qualified | nurture | disqualified | pending
  qualificationScore: integer("qualification_score"),
  qualificationCheckedAt: timestamp("qualification_checked_at"),
  // INB-09: why the lead was closed (e.g. no_response after the follow-ups)
  lostReason: text("lost_reason"),
  // CAL-07: the outcome of the latest call with this lead
  lastCallOutcome: text("last_call_outcome"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  externalRefUnique: uniqueIndex("uq_leads_external_ref").on(table.userId, table.externalRef),
  assignedRepIdx: index("idx_leads_assigned_rep").on(table.assignedRepId, table.contactedAt),
  // The CRM's primary query surface (kanban, ai-kanban, category-counts, leads list) filters
  // by userId combined with stage/sourceType/campaignId - none of these were indexed.
  userIdStageIdx: index("leads_user_id_stage_idx").on(table.userId, table.stage),
  userIdSourceTypeIdx: index("leads_user_id_source_type_idx").on(table.userId, table.sourceType),
  campaignIdIdx: index("leads_campaign_id_idx").on(table.campaignId),
  globalContactIdx: index("idx_leads_global_contact_id").on(table.globalContactId),
}));

export const insertLeadSchema = createInsertSchema(leads).omit({
  globalContactId: true,
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertLead = z.infer<typeof insertLeadSchema>;
export type Lead = typeof leads.$inferSelect;

// AI Category Types for Lead Qualification
export const AI_LEAD_CATEGORIES = {
  WARM: "warm",
  HOT: "hot",
  APPOINTMENT_BOOKED: "appointment_booked",
  FORM_SUBMITTED: "form_submitted",
  CALL_TRANSFER: "call_transfer",
  NEED_FOLLOW_UP: "need_follow_up",
} as const;

export type AILeadCategory = typeof AI_LEAD_CATEGORIES[keyof typeof AI_LEAD_CATEGORIES];

export const AI_CATEGORY_LABELS: Record<AILeadCategory, string> = {
  [AI_LEAD_CATEGORIES.WARM]: "Warm Lead",
  [AI_LEAD_CATEGORIES.HOT]: "Hot Lead",
  [AI_LEAD_CATEGORIES.APPOINTMENT_BOOKED]: "Appointment Booked",
  [AI_LEAD_CATEGORIES.FORM_SUBMITTED]: "Form Submitted",
  [AI_LEAD_CATEGORIES.CALL_TRANSFER]: "Call Transfer",
  [AI_LEAD_CATEGORIES.NEED_FOLLOW_UP]: "Need Follow Up",
};

export const AI_CATEGORY_COLORS: Record<AILeadCategory, string> = {
  [AI_LEAD_CATEGORIES.WARM]: "#F59E0B",
  [AI_LEAD_CATEGORIES.HOT]: "#EF4444",
  [AI_LEAD_CATEGORIES.APPOINTMENT_BOOKED]: "#10B981",
  [AI_LEAD_CATEGORIES.FORM_SUBMITTED]: "#3B82F6",
  [AI_LEAD_CATEGORIES.CALL_TRANSFER]: "#8B5CF6",
  [AI_LEAD_CATEGORIES.NEED_FOLLOW_UP]: "#F97316",
};

// Priority order for category assignment (first match wins)
// Actions > Follow-up > Score-based categories
export const AI_CATEGORY_PRIORITY: AILeadCategory[] = [
  AI_LEAD_CATEGORIES.APPOINTMENT_BOOKED,
  AI_LEAD_CATEGORIES.FORM_SUBMITTED,
  AI_LEAD_CATEGORIES.CALL_TRANSFER,
  AI_LEAD_CATEGORIES.NEED_FOLLOW_UP,
  AI_LEAD_CATEGORIES.HOT,
  AI_LEAD_CATEGORIES.WARM,
];

// The CRM board's columns: New (leads not categorised yet, see shared/crm-board.ts), then the AI categories.
export { NEW_LEADS_COLUMN };
export type BoardColumn = AILeadCategory | typeof NEW_LEADS_COLUMN;
export const BOARD_COLUMNS: BoardColumn[] = [NEW_LEADS_COLUMN, ...AI_CATEGORY_PRIORITY];

/** A board column from a request (a category, or "new"); anything else null. */
export function boardColumnOf(value: unknown): BoardColumn | null {
  return (BOARD_COLUMNS as unknown[]).includes(value) ? (value as BoardColumn) : null;
}

/** The category a lead gets in this column: "new" clears it. */
export const categoryOfColumn = (column: BoardColumn): AILeadCategory | null => (column === NEW_LEADS_COLUMN ? null : column);

export const boardColumnLabel = (column: BoardColumn): string => (column === NEW_LEADS_COLUMN ? NEW_LEADS_LABEL : AI_CATEGORY_LABELS[column]);
export const boardColumnColor = (column: BoardColumn): string => (column === NEW_LEADS_COLUMN ? NEW_LEADS_COLOR : AI_CATEGORY_COLORS[column]);

// Auto-categorization function - determines the AI category for a lead
export function determineAICategory(lead: {
  hasAppointment?: boolean;
  hasFormSubmission?: boolean;
  hasTransfer?: boolean;
  hasCallback?: boolean;
  callbackScheduled?: Date | string | null;
  leadScore?: number | null;
  sentiment?: string | null;
}): AILeadCategory | null {
  // Priority 1: Action-based categories (concrete actions taken during call)
  if (lead.hasAppointment) return AI_LEAD_CATEGORIES.APPOINTMENT_BOOKED;
  if (lead.hasFormSubmission) return AI_LEAD_CATEGORIES.FORM_SUBMITTED;
  if (lead.hasTransfer) return AI_LEAD_CATEGORIES.CALL_TRANSFER;
  
  // Priority 2: Follow-up needed (callback requested or scheduled)
  if (lead.hasCallback || lead.callbackScheduled) return AI_LEAD_CATEGORIES.NEED_FOLLOW_UP;
  
  // Priority 3: Score-based categories (AI-analyzed lead quality)
  if (lead.leadScore !== null && lead.leadScore !== undefined) {
    if (lead.leadScore >= 70) return AI_LEAD_CATEGORIES.HOT;
    if (lead.leadScore >= 40) return AI_LEAD_CATEGORIES.WARM;
  }
  
  // Priority 4: Sentiment-based fallback for unscored leads
  if (lead.sentiment === "positive") return AI_LEAD_CATEGORIES.WARM;
  
  // No category - lead doesn't qualify for CRM display
  return null;
}

// Lead Notes - Manual notes added by users
export const leadNotes = pgTable("lead_notes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leadId: varchar("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  content: text("content").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertLeadNoteSchema = createInsertSchema(leadNotes).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertLeadNote = z.infer<typeof insertLeadNoteSchema>;
export type LeadNote = typeof leadNotes.$inferSelect;

// Lead Activities - Activity timeline for each lead
export const leadActivities = pgTable("lead_activities", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  leadId: varchar("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  
  // Activity type: 'call' | 'note' | 'stage_change' | 'tag_added' | 'tag_removed' | 'created' | 'updated' | 'transfer' | 'appointment' | 'form_submission'
  activityType: text("activity_type").notNull(),
  
  // Activity details
  title: text("title").notNull(), // Short description: "Stage changed to Hot Lead"
  description: text("description"), // Longer description if needed
  
  // Metadata for different activity types
  metadata: jsonb("metadata").$type<{
    // For stage_change
    fromStage?: string;
    toStage?: string;
    fromStageName?: string;
    toStageName?: string;
    // For call
    callId?: string;
    callDuration?: number;
    callStatus?: string;
    // For note
    noteId?: string;
    noteContent?: string;
    // For tag changes
    tagName?: string;
    // For appointment
    appointmentDate?: string;
    // For transfer
    transferredTo?: string;
  }>(),
  
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertLeadActivitySchema = createInsertSchema(leadActivities).omit({
  id: true,
  createdAt: true,
});
export type InsertLeadActivity = z.infer<typeof insertLeadActivitySchema>;
export type LeadActivity = typeof leadActivities.$inferSelect;

// ============================================================
// CRM Category Preferences - User customization for AI Kanban
// Stores color overrides and column ordering per user
// ============================================================

export const crmCategoryPreferences = pgTable("crm_category_preferences", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  
  // Column order - array of category IDs in display order
  columnOrder: text("column_order").array().notNull().default(sql`ARRAY['warm', 'hot', 'appointment_booked', 'form_submitted', 'call_transfer', 'need_follow_up']::text[]`),
  
  // Color overrides - JSON object mapping category ID to hex color
  colorOverrides: jsonb("color_overrides").$type<Record<string, string>>().default({}),
  
  // Per-column sort preferences - JSON object mapping category ID to sort preference
  columnSortPreferences: jsonb("column_sort_preferences").$type<Record<string, "newest" | "oldest" | "score-high" | "score-low">>().default({}),
  
  // Filtering Settings
  hideLeadsWithoutPhone: boolean("hide_leads_without_phone").notNull().default(false),
  
  // Pipeline stage mappings - which AI categories go to which pipeline stage
  // Maps aiCategory (hot/warm/cold) to pipeline stage id or name
  categoryPipelineMappings: jsonb("category_pipeline_mappings").$type<Record<string, string>>().default({}),
  
  // Score thresholds for lead classification
  // hot: score >= hotThreshold, warm: score >= warmThreshold, cold: score < warmThreshold
  hotScoreThreshold: integer("hot_score_threshold").default(80),
  warmScoreThreshold: integer("warm_score_threshold").default(50),
  
  // Hide specific classifications from view
  hiddenCategories: text("hidden_categories").array().default(sql`ARRAY[]::text[]`),
  
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertCrmCategoryPreferencesSchema = createInsertSchema(crmCategoryPreferences).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertCrmCategoryPreferences = z.infer<typeof insertCrmCategoryPreferencesSchema>;
export type CrmCategoryPreferences = typeof crmCategoryPreferences.$inferSelect;

// ============================================================
// Website Widget Module - Embeddable Voice Widgets
// Isolated module for creating branded voice widgets for customer websites
// ============================================================

export const websiteWidgets = pgTable("website_widgets", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  
  // Basic Info
  name: text("name").notNull(),
  description: text("description"),
  status: text("status").notNull().default("active"), // active, paused, disabled
  
  // Agent Configuration - which AI agent powers this widget
  agentId: varchar("agent_id").references(() => agents.id, { onDelete: "set null" }),
  agentType: text("agent_type").notNull().default("natural"), // natural, flow
  
  // Branding
  iconUrl: text("icon_url"), // Custom icon for the chat bubble
  iconPath: text("icon_path"), // File path for uploaded icon
  brandName: text("brand_name"), // Display name shown in widget
  buttonLabel: text("button_label").notNull().default("VOICE CHAT"), // Customizable button text
  primaryColor: text("primary_color").notNull().default("#3B82F6"), // Main color
  accentColor: text("accent_color").notNull().default("#1E40AF"), // Secondary color
  backgroundColor: text("background_color").notNull().default("#FFFFFF"), // Widget background
  textColor: text("text_color").notNull().default("#1F2937"), // Text color
  
  // Terms & Conditions
  requireTermsAcceptance: boolean("require_terms_acceptance").notNull().default(false), // Show terms checkbox before call
  
  // Widget Text Content
  welcomeMessage: text("welcome_message").notNull().default("Hi! Click to start a voice conversation."),
  launcherText: text("launcher_text").notNull().default("Talk to us"),
  offlineMessage: text("offline_message").notNull().default("We're currently unavailable. Please try again later."),
  lowCreditsMessage: text("low_credits_message").notNull().default("Service temporarily unavailable."),
  
  // Domain Whitelisting
  allowedDomains: text("allowed_domains").array().notNull().default(sql`ARRAY[]::text[]`), // Empty = allow all
  
  // Business Hours
  businessHoursEnabled: boolean("business_hours_enabled").notNull().default(false),
  businessHoursStart: text("business_hours_start").default("09:00"), // HH:MM format
  businessHoursEnd: text("business_hours_end").default("17:00"), // HH:MM format
  businessDays: text("business_days").array().default(sql`ARRAY['monday', 'tuesday', 'wednesday', 'thursday', 'friday']::text[]`),
  businessTimezone: text("business_timezone").default("America/New_York"),
  
  // Call Limits & Abuse Prevention
  maxConcurrentCalls: integer("max_concurrent_calls").notNull().default(5),
  maxCallDuration: integer("max_call_duration").notNull().default(300), // seconds (5 minutes default)
  cooldownMinutes: integer("cooldown_minutes").notNull().default(0), // minutes between calls per IP (0 = no cooldown)
  
  // Appointment Booking
  appointmentBookingEnabled: boolean("appointment_booking_enabled").notNull().default(false),
  
  // Embed Token - used to identify widget in public API
  embedToken: text("embed_token").notNull().unique(),
  
  // Analytics
  totalCalls: integer("total_calls").notNull().default(0),
  totalMinutes: integer("total_minutes").notNull().default(0),
  
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertWebsiteWidgetSchema = createInsertSchema(websiteWidgets).omit({
  id: true,
  totalCalls: true,
  totalMinutes: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertWebsiteWidget = z.infer<typeof insertWebsiteWidgetSchema>;
export type WebsiteWidget = typeof websiteWidgets.$inferSelect;

// Widget Call Sessions - Track active/completed widget calls
export const widgetCallSessions = pgTable("widget_call_sessions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  widgetId: varchar("widget_id").notNull().references(() => websiteWidgets.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  
  // Session Info
  sessionToken: text("session_token").notNull().unique(),
  visitorIp: text("visitor_ip"),
  visitorDomain: text("visitor_domain"), // Domain where widget is embedded
  
  // Call State
  status: text("status").notNull().default("pending"), // pending, connecting, active, completed, failed
  duration: integer("duration"), // seconds
  creditsUsed: integer("credits_used").default(0),
  
  // Recording & Transcript
  recordingUrl: text("recording_url"),
  transcript: text("transcript"),
  aiSummary: text("ai_summary"),
  sentiment: text("sentiment"),
  
  // OpenAI Realtime connection
  openaiSessionId: text("openai_session_id"),
  openaiCredentialId: varchar("openai_credential_id"),
  
  startedAt: timestamp("started_at"),
  endedAt: timestamp("ended_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertWidgetCallSessionSchema = createInsertSchema(widgetCallSessions).omit({
  id: true,
  createdAt: true,
});
export type InsertWidgetCallSession = z.infer<typeof insertWidgetCallSessionSchema>;
export type WidgetCallSession = typeof widgetCallSessions.$inferSelect;

// ============================================================
// REST API Plugin - API Keys and Audit Logs
// Enables external system integration via authenticated REST API
// ============================================================

// API Scopes - Define what each API key can access
export const API_SCOPES = {
  // Read scopes
  "calls:read": "View call history and details",
  "campaigns:read": "View campaigns",
  "agents:read": "View agents",
  "contacts:read": "View contacts",
  "knowledge:read": "View knowledge bases",
  "phone-numbers:read": "View phone numbers",
  "webhooks:read": "View webhook subscriptions",
  "credits:read": "View credit balance and usage",
  "analytics:read": "View analytics data",
  "flows:read": "View Flow Builder conversation flows",
  "appointments:read": "View booked appointments",
  "forms:read": "View forms and their submissions",
  "tasks:read": "View tasks and field staff",
  "maintenance:read": "View maintenance tickets, suppliers and quotes",
  "properties:read": "View properties, bookings and supplies",
  "finance:read": "View the ledger, reports and finance checks",
  "conversations:read": "View inbox conversations",
  "dashboard:read": "View the briefing, campaign results, what needs attention and search",
  "leads:write": "Send new leads in (POST /api/v1/leads)",

  // Write scopes
  "calls:write": "Trigger and manage calls",
  "campaigns:write": "Create and manage campaigns",
  "agents:write": "Create and manage agents",
  "contacts:write": "Create and manage contacts",
  "knowledge:write": "Upload knowledge base documents",
  "phone-numbers:write": "Purchase and assign phone numbers",
  "webhooks:write": "Manage webhook subscriptions",
  "flows:write": "Create and manage Flow Builder conversation flows",
  "forms:write": "Create and manage forms",
  "tasks:write": "Create and update tasks",
  "maintenance:write": "Open tickets, ask for quotes, book suppliers",
  "properties:write": "Manage bookings and supplies",
  "finance:write": "Record money and resolve finance checks",
  "conversations:write": "Send messages to customers and guests",

  // Admin scopes
  "admin": "Full administrative access",
} as const;

export type ApiScope = keyof typeof API_SCOPES;

// API Keys - User-generated keys for REST API access
export const apiKeys = pgTable("api_keys", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  
  // Key identification
  name: text("name").notNull(), // User-friendly name: "Production Key", "CRM Integration"
  keyPrefix: text("key_prefix").notNull(), // First 8 chars of key for identification: "agl_1234..."
  hashedSecret: text("hashed_secret").notNull(), // bcrypt hash of the secret key
  
  // Permissions
  scopes: text("scopes").array().notNull().default(sql`ARRAY['calls:read', 'calls:write', 'campaigns:read', 'contacts:read']::text[]`),
  
  // Rate limiting
  rateLimit: integer("rate_limit").notNull().default(100), // Requests per minute
  rateLimitWindow: integer("rate_limit_window").notNull().default(60), // Window in seconds
  
  // Security
  ipWhitelist: text("ip_whitelist").array().default(sql`ARRAY[]::text[]`), // Empty = allow all
  expiresAt: timestamp("expires_at"), // Optional expiration
  
  // Status
  isActive: boolean("is_active").notNull().default(true),
  lastUsedAt: timestamp("last_used_at"),
  lastUsedIp: text("last_used_ip"),
  totalRequests: integer("total_requests").notNull().default(0),
  
  // Metadata
  description: text("description"),
  metadata: jsonb("metadata"),
  
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  // These indexes already exist in the live database (created outside Drizzle's tracking) -
  // declared here so `drizzle-kit push` recognizes them as intentional instead of proposing
  // to drop them to "match" the schema file.
  userIdIdx: index("idx_api_keys_user_id").on(table.userId),
  keyPrefixIdx: index("idx_api_keys_key_prefix").on(table.keyPrefix),
  isActiveIdx: index("idx_api_keys_is_active").on(table.isActive),
}));

export const insertApiKeySchema = createInsertSchema(apiKeys).omit({
  id: true,
  lastUsedAt: true,
  lastUsedIp: true,
  totalRequests: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertApiKey = z.infer<typeof insertApiKeySchema>;
export type ApiKey = typeof apiKeys.$inferSelect;

// API Audit Logs - Track all API requests for security and debugging
export const apiAuditLogs = pgTable("api_audit_logs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  apiKeyId: varchar("api_key_id").references(() => apiKeys.id, { onDelete: "set null" }),
  
  // Request details
  method: text("method").notNull(), // GET, POST, PUT, DELETE
  endpoint: text("endpoint").notNull(), // /v1/calls, /v1/campaigns/:id
  path: text("path").notNull(), // Full path with params: /v1/campaigns/abc-123
  
  // Request info
  requestBody: jsonb("request_body"), // Sanitized request body (no secrets)
  queryParams: jsonb("query_params"),
  
  // Response info
  statusCode: integer("status_code").notNull(),
  responseTime: integer("response_time"), // Milliseconds
  errorMessage: text("error_message"),
  
  // Client info
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  
  // Correlation
  requestId: text("request_id").notNull(), // Unique ID for request tracing

  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  // Already exist in the live database - see comment on apiKeys' indexes above.
  userIdIdx: index("idx_api_audit_logs_user_id").on(table.userId),
  apiKeyIdIdx: index("idx_api_audit_logs_api_key_id").on(table.apiKeyId),
  createdAtIdx: index("idx_api_audit_logs_created_at").on(table.createdAt),
  requestIdIdx: index("idx_api_audit_logs_request_id").on(table.requestId),
}));

export const insertApiAuditLogSchema = createInsertSchema(apiAuditLogs).omit({
  id: true,
  createdAt: true,
});
export type InsertApiAuditLog = z.infer<typeof insertApiAuditLogSchema>;
export type ApiAuditLog = typeof apiAuditLogs.$inferSelect;

// API Rate Limit Tracking - Sliding window rate limiting
export const apiRateLimits = pgTable("api_rate_limits", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  apiKeyId: varchar("api_key_id").notNull().references(() => apiKeys.id, { onDelete: "cascade" }),
  windowStart: timestamp("window_start").notNull(),
  requestCount: integer("request_count").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  // Already exist in the live database - see comment on apiKeys' indexes above.
  apiKeyIdIdx: index("idx_api_rate_limits_api_key_id").on(table.apiKeyId),
  windowStartIdx: index("idx_api_rate_limits_window_start").on(table.windowStart),
}));

export type ApiRateLimit = typeof apiRateLimits.$inferSelect;

// ============================================================
// SIP Engine Plugin Tables
// ============================================================

// SIP Trunks - User's SIP trunk configurations
export const sipTrunks = pgTable("sip_trunks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  engine: text("engine").notNull(), // 'elevenlabs-sip' | 'openai-sip'
  provider: text("provider").notNull().default("generic"), // SIP provider: twilio, plivo, telnyx, vonage, exotel, bandwidth, didww, zadarma, cloudonix, ringcentral, sinch, infobip, generic
  sipHost: text("sip_host").notNull(),
  sipPort: integer("sip_port").notNull().default(5060),
  transport: text("transport").notNull().default("tls"), // 'udp' | 'tcp' | 'tls' - used for OUTBOUND
  mediaEncryption: text("media_encryption").notNull().default("require"), // 'require' | 'prefer' | 'none'
  // Inbound-specific settings (for receiving calls from provider to ElevenLabs)
  // These can differ from outbound settings - e.g., Twilio uses TCP:5060 for inbound but TLS:5061 for outbound
  inboundTransport: text("inbound_transport").default("tcp"), // 'udp' | 'tcp' | 'tls' - used for INBOUND
  inboundPort: integer("inbound_port").default(5060), // Port for inbound SIP (ElevenLabs listens on this)
  codecsAllowed: text("codecs_allowed").array().default(sql`ARRAY['PCMU', 'PCMA']::text[]`),
  username: text("username"),
  password: text("password"), // Stored encrypted at application layer
  realm: text("realm"),
  registrarHost: text("registrar_host"),
  externalElevenLabsId: text("external_elevenlabs_id"),
  isActive: boolean("is_active").notNull().default(true),
  healthStatus: text("health_status").notNull().default("unknown"),
  lastHealthCheck: timestamp("last_health_check"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  // Already exist in the live database - see comment on apiKeys' indexes above.
  userIdIdx: index("idx_sip_trunks_user_id").on(table.userId),
  engineIdx: index("idx_sip_trunks_engine").on(table.engine),
  providerIdx: index("idx_sip_trunks_provider").on(table.provider),
}));

export const insertSipTrunkSchema = createInsertSchema(sipTrunks).omit({
  id: true,
  healthStatus: true,
  lastHealthCheck: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertSipTrunk = z.infer<typeof insertSipTrunkSchema>;
export type SipTrunk = typeof sipTrunks.$inferSelect;

// SIP Phone Numbers - Phone numbers imported from SIP trunks
export const sipPhoneNumbers = pgTable("sip_phone_numbers", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  sipTrunkId: varchar("sip_trunk_id").notNull().references(() => sipTrunks.id, { onDelete: "cascade" }),
  // Legacy column from before the trunk_id -> sip_trunk_id rename. Unused, but it exists in
  // production (server/seed-all.ts still adds it), so it is declared here: without it a schema
  // sync would DROP it. Do not read or write it; use sipTrunkId.
  trunkId: varchar("trunk_id"),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  phoneNumber: text("phone_number").notNull(),
  label: text("label"),
  engine: text("engine").notNull(), // Inherited from trunk: 'elevenlabs-sip' | 'openai-sip'
  agentId: varchar("agent_id").references(() => agents.id, { onDelete: "set null" }),
  inboundEnabled: boolean("inbound_enabled").notNull().default(true),
  outboundEnabled: boolean("outbound_enabled").notNull().default(true),
  externalElevenLabsPhoneId: text("external_elevenlabs_phone_id"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  // Already exist in the live database - see comment on apiKeys' indexes above. The DB index
  // name still says "trunk_id" (legacy, from before the trunk_id -> sip_trunk_id rename) but
  // indexes the current sip_trunk_id column - kept as-is to match what's actually there.
  userIdIdx: index("idx_sip_phone_numbers_user_id").on(table.userId),
  agentIdIdx: index("idx_sip_phone_numbers_agent_id").on(table.agentId),
  trunkIdIdx: index("idx_sip_phone_numbers_trunk_id").on(table.sipTrunkId),
  // Name as created by seed-all.ts (PostgreSQL's default), so migrations match production.
  legacyTrunkFk: foreignKey({ columns: [table.trunkId], foreignColumns: [sipTrunks.id], name: "sip_phone_numbers_trunk_id_fkey" }).onDelete("cascade"),
}));

export const insertSipPhoneNumberSchema = createInsertSchema(sipPhoneNumbers).omit({
  id: true,
  trunkId: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertSipPhoneNumber = z.infer<typeof insertSipPhoneNumberSchema>;
export type SipPhoneNumber = typeof sipPhoneNumbers.$inferSelect;

// SIP Calls - Call records for SIP engine calls
// Note: Column names match SQL migration (001_sip_tables.sql)
export const sipCalls = pgTable("sip_calls", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  agentId: varchar("agent_id").references(() => agents.id),
  campaignId: varchar("campaign_id").references(() => campaigns.id),
  contactId: varchar("contact_id").references(() => contacts.id),
  sipTrunkId: varchar("sip_trunk_id").references(() => sipTrunks.id),
  sipPhoneNumberId: varchar("sip_phone_number_id").references(() => sipPhoneNumbers.id),
  engine: varchar("engine", { length: 50 }).notNull(), // 'elevenlabs-sip' | 'openai-sip'
  externalCallId: varchar("external_call_id", { length: 255 }),
  openaiCallId: varchar("openai_call_id", { length: 255 }),
  elevenlabsConversationId: varchar("elevenlabs_conversation_id", { length: 255 }),
  fromNumber: varchar("from_number", { length: 50 }),
  toNumber: varchar("to_number", { length: 50 }),
  direction: varchar("direction", { length: 20 }).notNull(), // 'inbound' | 'outbound'
  status: varchar("status", { length: 50 }).default("initiated"),
  durationSeconds: integer("duration_seconds").default(0),
  creditsUsed: decimal("credits_used", { precision: 10, scale: 2 }).default("0"),
  recordingUrl: text("recording_url"),
  transcript: jsonb("transcript"), // Matches SQL migration column name
  aiSummary: text("ai_summary"),
  sentiment: varchar("sentiment", { length: 50 }),
  classification: varchar("classification", { length: 50 }),
  sipHeaders: jsonb("sip_headers"),
  metadata: jsonb("metadata"), // Matches SQL migration column name
  startedAt: timestamp("started_at"),
  answeredAt: timestamp("answered_at"),
  endedAt: timestamp("ended_at"),
  // PLT-05: the person this row belongs to (set by the database, see migrations/0002_global_contacts_linking.sql).
  globalContactId: varchar("global_contact_id").references(() => globalContacts.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  // Already exist in the live database - see comment on apiKeys' indexes above.
  userIdIdx: index("idx_sip_calls_user_id").on(table.userId),
  campaignIdIdx: index("idx_sip_calls_campaign_id").on(table.campaignId),
  statusIdx: index("idx_sip_calls_status").on(table.status),
  engineIdx: index("idx_sip_calls_engine").on(table.engine),
  createdAtIdx: index("idx_sip_calls_created_at").on(table.createdAt),
  globalContactIdx: index("idx_sip_calls_global_contact_id").on(table.globalContactId),
}));

export const insertSipCallSchema = createInsertSchema(sipCalls).omit({
  globalContactId: true,
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertSipCall = z.infer<typeof insertSipCallSchema>;
export type SipCall = typeof sipCalls.$inferSelect;

// User Addresses - Addresses submitted by users for phone number regulatory compliance
export const userAddresses = pgTable("user_addresses", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  // Address details
  customerName: text("customer_name").notNull(),
  street: text("street").notNull(),
  city: text("city").notNull(),
  region: text("region").notNull(), // State/Province
  postalCode: text("postal_code").notNull(),
  isoCountry: text("iso_country").notNull(), // ISO 3166-1 alpha-2 country code (e.g., AU, GB, DE)
  // Twilio integration
  twilioAddressSid: text("twilio_address_sid"), // Twilio Address SID after creation
  // Status tracking
  status: text("status").notNull().default("pending"), // pending, submitted, verified, rejected
  verificationStatus: text("verification_status"), // Twilio's verification status
  validationStatus: text("validation_status"), // Twilio's validation status
  rejectionReason: text("rejection_reason"), // Reason if rejected
  // Timestamps
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertUserAddressSchema = createInsertSchema(userAddresses).omit({
  id: true,
  twilioAddressSid: true,
  status: true,
  verificationStatus: true,
  validationStatus: true,
  rejectionReason: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertUserAddress = z.infer<typeof insertUserAddressSchema>;
export type UserAddress = typeof userAddresses.$inferSelect;

// ============================================================
// User Feedback System
// ============================================================
export const userFeedback = pgTable("user_feedback", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: text("type").notNull(), // 'bug' | 'feature' | 'improvement' | 'other'
  subject: text("subject").notNull(),
  description: text("description").notNull(),
  status: text("status").notNull().default("open"), // 'open' | 'in_progress' | 'resolved' | 'closed'
  priority: text("priority").default("medium"), // 'low' | 'medium' | 'high' | 'critical'
  adminResponse: text("admin_response"),
  respondedBy: varchar("responded_by").references(() => users.id),
  respondedAt: timestamp("responded_at"),
  pageUrl: text("page_url"), // Where the feedback was submitted from
  userAgent: text("user_agent"), // Browser/device info for bug reports
  screenshot: text("screenshot"), // Optional base64 screenshot
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const insertUserFeedbackSchema = createInsertSchema(userFeedback).omit({
  id: true,
  status: true,
  priority: true,
  adminResponse: true,
  respondedBy: true,
  respondedAt: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertUserFeedback = z.infer<typeof insertUserFeedbackSchema>;
export type UserFeedback = typeof userFeedback.$inferSelect;

// ============================================================
// Team Management Plugin Tables (data-preservation only)
// ============================================================
// The "team-management" plugin that owns these tables is not present in this package
// (server/plugins only ships "rest-api" - see server/plugins/team-management-adapter.ts,
// which degrades gracefully when the plugin is absent). These tables exist in the live
// database with real data from when the plugin was installed. They're declared here purely
// so `drizzle-kit push` recognizes them as intentional instead of proposing to drop them -
// no application code in this package reads/writes these tables. If the team-management
// plugin is reinstalled, these definitions should be reconciled with its own schema.

export const teams = pgTable("teams", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 255 }).notNull().default("My Team"),
  description: text("description"),
  settings: jsonb("settings").notNull().default(sql`'{"maxMembers": 10, "allowCustomRoles": true, "sessionExpiryHours": 24, "requireEmailVerification": false}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
}, (table) => ({
  userIdIdx: index("idx_teams_user_id").on(table.userId),
  uniqueUserTeam: unique("unique_user_team").on(table.userId),
}));

export const teamRoles = pgTable("team_roles", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 100 }).notNull(),
  displayName: varchar("display_name", { length: 255 }).notNull(),
  description: text("description"),
  isSystem: boolean("is_system").notNull().default(false),
  isDefault: boolean("is_default").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
}, (table) => ({
  teamIdIdx: index("idx_team_roles_team_id").on(table.teamId),
  uniqueTeamRoleName: unique("unique_team_role_name").on(table.teamId, table.name),
}));

export const teamMembers = pgTable("team_members", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
  email: varchar("email", { length: 255 }).notNull(),
  passwordHash: varchar("password_hash", { length: 255 }).notNull(),
  firstName: varchar("first_name", { length: 100 }),
  lastName: varchar("last_name", { length: 100 }),
  roleId: uuid("role_id").notNull().references((): any => teamRoles.id, { onDelete: "restrict" }),
  status: varchar("status", { length: 50 }).notNull().default("active"),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  invitedBy: uuid("invited_by"),
  invitedAt: timestamp("invited_at", { withTimezone: true }),
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
}, (table) => ({
  emailIdx: index("idx_team_members_email").on(table.email),
  statusIdx: index("idx_team_members_status").on(table.status),
  teamIdIdx: index("idx_team_members_team_id").on(table.teamId),
  uniqueTeamMemberEmail: unique("unique_team_member_email").on(table.teamId, table.email),
  statusCheck: check("team_members_status_check", sql`${table.status} IN ('active', 'invited', 'suspended', 'deactivated')`),
}));

export const teamPermissions = pgTable("team_permissions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  roleId: uuid("role_id").notNull().references(() => teamRoles.id, { onDelete: "cascade" }),
  section: varchar("section", { length: 100 }).notNull(),
  subsection: varchar("subsection", { length: 100 }).notNull(),
  canCreate: boolean("can_create").notNull().default(false),
  canRead: boolean("can_read").notNull().default(false),
  canUpdate: boolean("can_update").notNull().default(false),
  canDelete: boolean("can_delete").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
}, (table) => ({
  roleIdIdx: index("idx_team_permissions_role_id").on(table.roleId),
  uniqueRolePermission: unique("unique_role_permission").on(table.roleId, table.section, table.subsection),
}));

export const teamMemberSessions = pgTable("team_member_sessions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  memberId: uuid("member_id").notNull().references(() => teamMembers.id, { onDelete: "cascade" }),
  teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
  token: varchar("token", { length: 512 }).notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  lastActivityAt: timestamp("last_activity_at", { withTimezone: true }).defaultNow(),
  userAgent: text("user_agent"),
  ipAddress: varchar("ip_address", { length: 45 }),
}, (table) => ({
  expiresAtIdx: index("idx_team_member_sessions_expires_at").on(table.expiresAt),
  memberIdIdx: index("idx_team_member_sessions_member_id").on(table.memberId),
  tokenIdx: index("idx_team_member_sessions_token").on(table.token),
  uniqueMemberToken: unique("unique_member_token").on(table.memberId, table.token),
}));

export const teamActivityLogs = pgTable("team_activity_logs", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
  memberId: uuid("member_id").references(() => teamMembers.id, { onDelete: "set null" }),
  action: varchar("action", { length: 100 }).notNull(),
  targetType: varchar("target_type", { length: 100 }),
  targetId: uuid("target_id"),
  metadata: jsonb("metadata"),
  ipAddress: varchar("ip_address", { length: 45 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (table) => ({
  createdAtIdx: index("idx_team_activity_logs_created_at").on(table.createdAt),
  teamIdIdx: index("idx_team_activity_logs_team_id").on(table.teamId),
}));

export const adminTeams = pgTable("admin_teams", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  name: varchar("name", { length: 255 }).notNull().default("Admin Team"),
  description: text("description"),
  settings: jsonb("settings").notNull().default(sql`'{"maxMembers": 50, "allowCustomRoles": true, "sessionExpiryHours": 24, "requireEmailVerification": false}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
});

export const adminTeamRoles = pgTable("admin_team_roles", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  adminTeamId: uuid("admin_team_id").notNull().references(() => adminTeams.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 100 }).notNull(),
  displayName: varchar("display_name", { length: 255 }).notNull(),
  description: text("description"),
  isSystem: boolean("is_system").notNull().default(false),
  isDefault: boolean("is_default").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
}, (table) => ({
  adminTeamIdIdx: index("idx_admin_team_roles_admin_team_id").on(table.adminTeamId),
  uniqueAdminTeamRoleName: unique("unique_admin_team_role_name").on(table.adminTeamId, table.name),
}));

export const adminTeamMembers = pgTable("admin_team_members", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  adminTeamId: uuid("admin_team_id").notNull().references(() => adminTeams.id, { onDelete: "cascade" }),
  email: varchar("email", { length: 255 }).notNull(),
  passwordHash: varchar("password_hash", { length: 255 }).notNull(),
  firstName: varchar("first_name", { length: 100 }),
  lastName: varchar("last_name", { length: 100 }),
  roleId: uuid("role_id").notNull().references((): any => adminTeamRoles.id, { onDelete: "restrict" }),
  status: varchar("status", { length: 50 }).notNull().default("active"),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  invitedBy: uuid("invited_by"),
  invitedAt: timestamp("invited_at", { withTimezone: true }),
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
}, (table) => ({
  adminTeamIdIdx: index("idx_admin_team_members_admin_team_id").on(table.adminTeamId),
  emailIdx: index("idx_admin_team_members_email").on(table.email),
  statusIdx: index("idx_admin_team_members_status").on(table.status),
  uniqueAdminTeamMemberEmail: unique("unique_admin_team_member_email").on(table.adminTeamId, table.email),
  statusCheck: check("admin_team_members_status_check", sql`${table.status} IN ('active', 'invited', 'suspended', 'deactivated')`),
}));

export const adminTeamPermissions = pgTable("admin_team_permissions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  roleId: uuid("role_id").notNull().references(() => adminTeamRoles.id, { onDelete: "cascade" }),
  section: varchar("section", { length: 100 }).notNull(),
  subsection: varchar("subsection", { length: 100 }).notNull(),
  canCreate: boolean("can_create").notNull().default(false),
  canRead: boolean("can_read").notNull().default(false),
  canUpdate: boolean("can_update").notNull().default(false),
  canDelete: boolean("can_delete").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
}, (table) => ({
  roleIdIdx: index("idx_admin_team_permissions_role_id").on(table.roleId),
  uniqueAdminRolePermission: unique("unique_admin_role_permission").on(table.roleId, table.section, table.subsection),
}));

export const adminTeamSessions = pgTable("admin_team_sessions", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  memberId: uuid("member_id").notNull().references(() => adminTeamMembers.id, { onDelete: "cascade" }),
  adminTeamId: uuid("admin_team_id").notNull().references(() => adminTeams.id, { onDelete: "cascade" }),
  token: varchar("token", { length: 512 }).notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  lastActivityAt: timestamp("last_activity_at", { withTimezone: true }).defaultNow(),
  userAgent: text("user_agent"),
  ipAddress: varchar("ip_address", { length: 45 }),
}, (table) => ({
  expiresAtIdx: index("idx_admin_team_sessions_expires_at").on(table.expiresAt),
  memberIdIdx: index("idx_admin_team_sessions_member_id").on(table.memberId),
  tokenIdx: index("idx_admin_team_sessions_token").on(table.token),
  uniqueAdminMemberToken: unique("unique_admin_member_token").on(table.memberId, table.token),
}));

export const adminTeamActivityLogs = pgTable("admin_team_activity_logs", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  adminTeamId: uuid("admin_team_id").notNull().references(() => adminTeams.id, { onDelete: "cascade" }),
  memberId: uuid("member_id").references(() => adminTeamMembers.id, { onDelete: "set null" }),
  action: varchar("action", { length: 100 }).notNull(),
  targetType: varchar("target_type", { length: 100 }),
  targetId: uuid("target_id"),
  metadata: jsonb("metadata"),
  ipAddress: varchar("ip_address", { length: 45 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
}, (table) => ({
  adminTeamIdIdx: index("idx_admin_team_activity_logs_admin_team_id").on(table.adminTeamId),
  createdAtIdx: index("idx_admin_team_activity_logs_created_at").on(table.createdAt),
}));

// ============================================
// CHAT PLATFORM (merged from PaiChat)
// ============================================
// IDs are kept from PaiChat so existing widget embeds, public chatbot links and API keys keep working.

export const chatChatbots = pgTable("chat_chatbots", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  systemPrompt: text("system_prompt"),
  model: text("model").default("gpt-4o-mini"),
  temperature: real("temperature").default(0.2),
  maxTokens: integer("max_tokens").default(1024),
  chatbotType: text("chatbot_type").default("knowledge"), // 'knowledge' | 'simple'
  status: boolean("status").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  userIdIdx: index("idx_chat_chatbots_user_id").on(table.userId),
}));

export const chatChatbotSettings = pgTable("chat_chatbot_settings", {
  chatbotId: varchar("chatbot_id").primaryKey().references(() => chatChatbots.id, { onDelete: "cascade" }),
  welcomeMessage: text("welcome_message").default("Hi! How can I help?"),
  primaryColor: text("primary_color").default("#0f766e"),
  isPublic: boolean("is_public").notNull().default(true),
  embedEnabled: boolean("embed_enabled").notNull().default(true),
  bubbleStyle: text("bubble_style").default("rounded"),
  leadCaptureEnabled: boolean("lead_capture_enabled").default(false),
  /** CHT-06: the actions this chatbot may take (server/chat-tools), e.g. ["book_appointment", "handover_to_human"]. */
  tools: jsonb("tools").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  avatarUrl: text("avatar_url"),
  appearance: jsonb("appearance").notNull().default(sql`'{}'::jsonb`),
  /** CHT-08: proactive message, uploads, consent notice, language (shared/chat-widget.ts). */
  widget: jsonb("widget").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const chatKnowledgeBase = pgTable("chat_knowledge_base", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  chatbotId: varchar("chatbot_id").references(() => chatChatbots.id, { onDelete: "set null" }),
  fileName: text("file_name").notNull(),
  fileType: text("file_type").notNull(),
  fileUrl: text("file_url"),
  sourceContent: text("source_content"),
  status: text("status").default("pending"), // 'pending' | 'processing' | 'ready' | 'error'
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  // AGT-04: one library for every agent and channel (shared/knowledge.ts)
  kind: text("kind").notNull().default("document"), // document | website | text | faq | catalog | hours | policy
  structured: jsonb("structured").$type<Record<string, unknown>>(), // FAQ / catalogue / hours entries
  sourceUrl: text("source_url"),
  refresh: text("refresh").notNull().default("off"), // website re-crawl: off | daily | weekly
  refreshedAt: timestamp("refreshed_at", { withTimezone: true }),
  contentHash: text("content_hash"),
  legacyVoiceId: varchar("legacy_voice_id"), // the knowledge_base row it was migrated from
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  legacyVoiceUnique: uniqueIndex("uq_chat_knowledge_legacy_voice").on(table.legacyVoiceId),
  userIdIdx: index("idx_chat_knowledge_base_user_id").on(table.userId),
}));

export const chatChatbotKnowledge = pgTable("chat_chatbot_knowledge", {
  chatbotId: varchar("chatbot_id").notNull().references(() => chatChatbots.id, { onDelete: "cascade" }),
  knowledgeId: varchar("knowledge_id").notNull().references(() => chatKnowledgeBase.id, { onDelete: "cascade" }),
}, (table) => ({
  pk: primaryKey({ columns: [table.chatbotId, table.knowledgeId] }),
}));

export const chatKnowledgeChunks = pgTable("chat_knowledge_chunks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  knowledgeId: varchar("knowledge_id").notNull().references(() => chatKnowledgeBase.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  content: text("content").notNull(),
  chunkIndex: integer("chunk_index").notNull().default(0),
  tokenCount: integer("token_count"),
  embedding: vector("embedding", { dimensions: 1536 }), // OpenAI text-embedding-3-small
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  knowledgeIdIdx: index("idx_chat_knowledge_chunks_knowledge_id").on(table.knowledgeId),
  embeddingIdx: index("idx_chat_knowledge_chunks_embedding").using("hnsw", table.embedding.op("vector_cosine_ops")),
}));

export const chatChatbotProducts = pgTable("chat_chatbot_products", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  chatbotId: varchar("chatbot_id").notNull().references(() => chatChatbots.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  price: text("price"),
  url: text("url"),
  imageUrl: text("image_url"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const chatMessages = pgTable("chat_messages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  chatbotId: varchar("chatbot_id").notNull().references(() => chatChatbots.id, { onDelete: "cascade" }),
  userId: varchar("user_id").references(() => users.id, { onDelete: "set null" }),
  sessionId: text("session_id"),
  role: text("role").notNull(), // 'user' | 'assistant'
  content: text("content").notNull(),
  sources: jsonb("sources").default(sql`'[]'::jsonb`),
  /** CHT-08: files the visitor sent with this message [{ type, url, name, mimeType, size }]. */
  attachments: jsonb("attachments").$type<Array<Record<string, unknown>>>().notNull().default(sql`'[]'::jsonb`),
  feedback: text("feedback"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  chatbotIdIdx: index("idx_chat_messages_chatbot_id").on(table.chatbotId),
  sessionIdx: index("idx_chat_messages_session").on(table.chatbotId, table.sessionId),
}));

export const chatLeads = pgTable("chat_leads", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  chatbotId: varchar("chatbot_id").notNull().references(() => chatChatbots.id, { onDelete: "cascade" }),
  name: text("name"),
  email: text("email").notNull(),
  phone: text("phone"), // PLT-05: optional, lets a website chat and a later call land on one contact
  sessionId: text("session_id"), // PLT-05: the chat session the lead came from (chat_messages.session_id)
  // PLT-05: the person this row belongs to (set by the database, see migrations/0002_global_contacts_linking.sql).
  globalContactId: varchar("global_contact_id").references(() => globalContacts.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  chatbotIdx: index("idx_chat_leads_chatbot").on(table.chatbotId),
  createdIdx: index("idx_chat_leads_created").on(table.createdAt),
  globalContactIdx: index("idx_chat_leads_global_contact_id").on(table.globalContactId),
  sessionIdx: index("idx_chat_leads_session").on(table.chatbotId, table.sessionId), // PLT-06: chat conversation → lead
}));

export const chatUsage = pgTable("chat_usage", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  chatbotId: varchar("chatbot_id").references(() => chatChatbots.id, { onDelete: "set null" }),
  date: date("date").notNull().default(sql`CURRENT_DATE`),
  messagesUsed: integer("messages_used").notNull().default(0),
}, (table) => ({
  uniqueUserChatbotDate: unique("chat_usage_user_chatbot_date_key").on(table.userId, table.chatbotId, table.date),
}));

// Keys for the public chat API (POST /v1/chat). Separate from PaiCall api_keys: different format and hash.
export const chatApiKeys = pgTable("chat_api_keys", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull().default("Default"),
  keyPrefix: text("key_prefix").notNull(),
  keyHash: text("key_hash").notNull(), // sha256 hex
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revoked: boolean("revoked").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  keyHashIdx: index("idx_chat_api_keys_hash").on(table.keyHash),
}));

export type ChatChatbot = typeof chatChatbots.$inferSelect;
export type ChatChatbotSettings = typeof chatChatbotSettings.$inferSelect;
export type ChatKnowledge = typeof chatKnowledgeBase.$inferSelect;
export type ChatKnowledgeChunk = typeof chatKnowledgeChunks.$inferSelect;
export type ChatMessage = typeof chatMessages.$inferSelect;
export type ChatLead = typeof chatLeads.$inferSelect;
export type ChatApiKey = typeof chatApiKeys.$inferSelect;

// Feedback sent to POST /api/feedback without signing in (PaiChat allowed it; user_feedback requires a user).
export const chatAnonymousFeedback = pgTable("chat_anonymous_feedback", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  email: text("email"),
  message: text("message").notNull(),
  rating: integer("rating"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ── DSH-02: the AI assistant in the dashboard (server/assistant/) ────────────────────────

/** One chat with the assistant, per person (the owner: member_id null, or a team member). */
export const assistantConversations = pgTable("assistant_conversations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  memberId: varchar("member_id"),
  title: text("title").notNull().default("New chat"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  personIdx: index("idx_assistant_conversations_person").on(table.userId, table.memberId, table.updatedAt),
}));

/** The chat as the model sees it: user, assistant (with tool calls) and tool messages, in order. */
export const assistantMessages = pgTable("assistant_messages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  conversationId: varchar("conversation_id").notNull().references(() => assistantConversations.id, { onDelete: "cascade" }),
  role: text("role").notNull(), // user | assistant | tool
  content: text("content"),
  toolCalls: jsonb("tool_calls").$type<Array<Record<string, unknown>>>(),
  toolCallId: text("tool_call_id"),
  actionId: varchar("action_id"), // an action waiting for confirmation, shown under this message
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  conversationIdx: index("idx_assistant_messages_conversation").on(table.conversationId, table.createdAt),
}));

/** A change the assistant proposed; it runs only when the person confirms it. */
export const assistantActions = pgTable("assistant_actions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  conversationId: varchar("conversation_id").notNull().references(() => assistantConversations.id, { onDelete: "cascade" }),
  memberId: varchar("member_id"),
  tool: text("tool").notNull(),
  args: jsonb("args").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  title: text("title").notNull(), // the tool's own title (from the platform, not the model)
  summary: text("summary"), // the model's one-line description, shown as such
  details: jsonb("details").$type<Array<{ label: string; value: string; ok: boolean }>>(), // ids resolved by name in the account
  risk: text("risk").notNull(), // medium | high
  status: text("status").notNull().default("pending"), // pending | running | done | failed | cancelled | awaiting_approval | refused
  result: text("result"),
  approvalRequestId: varchar("approval_request_id"),
  // The step of a longer plan: once confirmed and done, the assistant goes on with the next step by itself.
  continueAfter: boolean("continue_after").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  decidedAt: timestamp("decided_at"),
}, (table) => ({
  conversationIdx: index("idx_assistant_actions_conversation").on(table.conversationId),
}));

// ── DSH-05: notifications on the channels each person chose (server/notifications/) ──────

/** One email / WhatsApp / SMS / push for a notification, sent when due (quiet hours, digest). */
export const notificationDeliveries = pgTable("notification_deliveries", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  title: text("title").notNull(),
  message: text("message").notNull(),
  link: text("link"),
  channel: text("channel").notNull(), // email | whatsapp | sms | push
  // INB-08: to one person (a sales rep) instead of the account's alert email / phone / browsers
  recipientEmail: text("recipient_email"),
  recipientPhone: text("recipient_phone"),
  recipientMemberKey: text("recipient_member_key"), // push: "" = the owner's browsers, else a team member id
  digest: boolean("digest").notNull().default(false),
  critical: boolean("critical").notNull().default(false),
  sendAfter: timestamp("send_after").notNull().defaultNow(),
  status: text("status").notNull().default("pending"), // pending | sent | failed | skipped
  attempts: integer("attempts").notNull().default(0),
  error: text("error"),
  sentAt: timestamp("sent_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  dueIdx: index("idx_notification_deliveries_due").on(table.status, table.sendAfter),
  userIdx: index("idx_notification_deliveries_user").on(table.userId, table.createdAt),
}));

/** Browsers of the owner / team members that turned on push notifications in the dashboard. */
export const userPushSubscriptions = pgTable("user_push_subscriptions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  memberId: varchar("member_id"),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  lastSuccessAt: timestamp("last_success_at"),
}, (table) => ({
  userIdx: index("idx_user_push_subscriptions_user").on(table.userId),
}));

// ── DSH-07: global search — the records each person opened recently ─────────────────────

export const searchRecent = pgTable("search_recent", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  memberKey: text("member_key").notNull().default(""), // "" = the owner, else the team member id
  kind: text("kind").notNull(),
  recordId: text("record_id").notNull(),
  title: text("title").notNull(),
  subtitle: text("subtitle"),
  link: text("link").notNull(),
  openedAt: timestamp("opened_at").notNull().defaultNow(),
}, (table) => ({
  recordUnique: uniqueIndex("uq_search_recent_record").on(table.userId, table.memberKey, table.kind, table.recordId),
  personIdx: index("idx_search_recent_person").on(table.userId, table.memberKey, table.openedAt),
}));

// ── INB-01 / INB-02 / INB-05 / INB-07: inbound leads (server/inbound/) ───────────────────

/** Where leads come in from: the API, a webhook URL (Zapier, Make, ad platforms), a website form, the chatbot. */
export const leadSources = pgTable("lead_sources", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  kind: text("kind").notNull(), // api | webhook | website_form | chat | meta_lead_ads
  token: text("token").notNull().unique(), // in the webhook / form URL
  sourceLabel: text("source_label").notNull(), // stored on each lead as its source
  fieldMapping: jsonb("field_mapping").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`), // lead field → path in the payload
  formConfig: jsonb("form_config").$type<Record<string, unknown>>(), // website_form: fields, texts, redirect
  allowedOrigins: text("allowed_origins").array().notNull().default(sql`'{}'::text[]`), // website_form: sites that may post
  captcha: jsonb("captcha").$type<Record<string, unknown>>(), // { provider: "turnstile", siteKey, secretEnc }
  // INB-04: ad platforms' secrets, encrypted JSON (Google Ads key, TikTok secret, LinkedIn client secret / access token).
  secretsEnc: text("secrets_enc"),
  enabled: boolean("enabled").notNull().default(true),
  receivedCount: integer("received_count").notNull().default(0),
  lastReceivedAt: timestamp("last_received_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userIdx: index("idx_lead_sources_user").on(table.userId),
}));

/** Every submission of a lead (also repeats of an existing lead), with its attribution. */
export const leadTouches = pgTable("lead_touches", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  leadId: varchar("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  sourceId: varchar("source_id"),
  sourceLabel: text("source_label").notNull(),
  attribution: jsonb("attribution").$type<Record<string, unknown>>(),
  payload: jsonb("payload").$type<Record<string, unknown>>(),
  isNew: boolean("is_new").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  leadIdx: index("idx_lead_touches_lead").on(table.leadId, table.createdAt),
}));

/** INB-05: the instant response to one new lead — the channels to try, in order, and where it is. */
export const leadResponseRuns = pgTable("lead_response_runs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  leadId: varchar("lead_id").notNull().unique().references(() => leads.id, { onDelete: "cascade" }),
  flow: text("flow").notNull(), // in_hours | after_hours
  channels: text("channels").array().notNull(),
  step: integer("step").notNull().default(0),
  status: text("status").notNull().default("pending"), // pending | checking_call | done | exhausted | cancelled
  dueAt: timestamp("due_at").notNull(),
  retries: integer("retries").notNull().default(0),
  callId: varchar("call_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  dueIdx: index("idx_lead_response_runs_due").on(table.status, table.dueAt),
}));

/** INB-05: each channel tried for a lead, and what happened. */
export const leadResponseAttempts = pgTable("lead_response_attempts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  runId: varchar("run_id").notNull().references(() => leadResponseRuns.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  leadId: varchar("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  channel: text("channel").notNull(), // call | whatsapp | sms | email
  outcome: text("outcome").notNull(), // sent | skipped | failed | no_answer
  detail: text("detail"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  leadIdx: index("idx_lead_response_attempts_lead").on(table.leadId, table.createdAt),
}));

/** INB-07: people who receive leads (the owner or a team member) and when / what they take. */
export const salesReps = pgTable("sales_reps", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  assigneeType: text("assignee_type").notNull(), // user | team_member
  assigneeId: varchar("assignee_id").notNull(),
  active: boolean("active").notNull().default(true),
  away: boolean("away").notNull().default(false), // out of office: skipped
  languages: text("languages").array().notNull().default(sql`'{}'::text[]`),
  countries: text("countries").array().notNull().default(sql`'{}'::text[]`),
  products: text("products").array().notNull().default(sql`'{}'::text[]`),
  workingHours: jsonb("working_hours").$type<{ days: number[]; start: string; end: string }>(),
  maxOpenLeads: integer("max_open_leads"),
  // INB-08: how this person is alerted ({ inApp, email, whatsapp, sms, push, phone, quietHours })
  alertSettings: jsonb("alert_settings").$type<Record<string, unknown>>(),
  // INB-10: the calendar their bookings go into and whose busy times count
  calendarConnectionId: varchar("calendar_connection_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  personUnique: uniqueIndex("uq_sales_reps_person").on(table.userId, table.assigneeType, table.assigneeId),
}));

/** INB-07: which leads go to which reps, first matching rule wins. */
export const leadRoutingRules = pgTable("lead_routing_rules", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  position: integer("position").notNull().default(0),
  enabled: boolean("enabled").notNull().default(true),
  match: jsonb("match").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`), // { sources, languages, countries, products, minValue, maxValue }
  strategy: text("strategy").notNull().default("round_robin"), // round_robin | least_open
  repIds: text("rep_ids").array().notNull().default(sql`'{}'::text[]`),
  cursor: integer("cursor").notNull().default(0), // round robin position
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userIdx: index("idx_lead_routing_rules_user").on(table.userId, table.position),
}));

/** INB-07: assignment history (rule, SLA reassignment, manual). */
export const leadAssignments = pgTable("lead_assignments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  leadId: varchar("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  repId: varchar("rep_id"),
  ruleId: varchar("rule_id"),
  reason: text("reason").notNull(), // rule | sla | manual | owner | waiting | escalated
  detail: text("detail"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  leadIdx: index("idx_lead_assignments_lead").on(table.leadId, table.createdAt),
}));

/** INB-08: alerts sent about a lead (one per rule per day, so a lead never floods anyone). */
export const leadAlerts = pgTable("lead_alerts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  leadId: varchar("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  rule: text("rule").notNull(), // human_request | complaint | high_score | vip | large_deal | qualified
  day: text("day").notNull(), // YYYY-MM-DD (UTC): repeats of the same rule wait for the next day
  repId: varchar("rep_id"),
  summary: text("summary").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  onePerDay: uniqueIndex("uq_lead_alerts_rule_day").on(table.leadId, table.rule, table.day),
}));

/** INB-03: Facebook / Instagram pages of a Meta Lead Ads connection (page tokens encrypted). */
export const metaLeadPages = pgTable("meta_lead_pages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  connectionId: varchar("connection_id").notNull().references(() => integrationConnections.id, { onDelete: "cascade" }),
  pageId: text("page_id").notNull(),
  pageName: text("page_name").notNull(),
  accessTokenEnc: text("access_token_enc"),
  /** Subscribed to the page's webhook (leadgen for enabled forms, messages when messaging is on). */
  subscribed: boolean("subscribed").notNull().default(false),
  /** CHT-03: Messenger and Instagram DMs of this page go to the Inbox (and the AI). */
  messagingEnabled: boolean("messaging_enabled").notNull().default(false),
  igAccountId: text("ig_account_id"),
  igUsername: text("ig_username"),
  lastError: text("last_error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  onePage: uniqueIndex("uq_meta_lead_pages_user_page").on(table.userId, table.pageId),
  igIdx: index("idx_meta_lead_pages_ig").on(table.igAccountId),
  pageIdx: index("idx_meta_lead_pages_page").on(table.pageId),
}));

/**
 * Instagram accounts connected with "Connect Instagram" (Meta's Unified Login, provider "instagram_login"): no Facebook
 * Page needed. One connection (the client's business) can share several accounts; the token is the connection's. DMs
 * to an account arrive through the Meta webhook (object "instagram", entry id = igUserId).
 */
export const instagramAccounts = pgTable("instagram_accounts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  connectionId: varchar("connection_id").notNull().references(() => integrationConnections.id, { onDelete: "cascade" }),
  /** The Instagram professional account ID (the webhook's entry id). */
  igUserId: text("ig_user_id").notNull(),
  username: text("username"),
  /** DMs go to the Inbox (and the AI); the account is subscribed to `messages` while on. */
  messagingEnabled: boolean("messaging_enabled").notNull().default(true),
  subscribed: boolean("subscribed").notNull().default(false),
  lastError: text("last_error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  oneAccount: uniqueIndex("uq_instagram_accounts_user_ig").on(table.userId, table.igUserId),
  igIdx: index("idx_instagram_accounts_ig").on(table.igUserId),
}));

/** INB-03: lead forms of those pages. An enabled form feeds its own lead source (with that source's field mapping). */
export const metaLeadForms = pgTable("meta_lead_forms", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  pageRowId: varchar("page_row_id").notNull().references(() => metaLeadPages.id, { onDelete: "cascade" }),
  formId: text("form_id").notNull(),
  formName: text("form_name").notNull(),
  metaStatus: text("meta_status"), // ACTIVE | ARCHIVED … (Meta)
  questions: jsonb("questions").$type<Array<{ key: string; label: string; type: string }>>().notNull().default(sql`'[]'::jsonb`),
  enabled: boolean("enabled").notNull().default(false),
  sourceId: varchar("source_id").references(() => leadSources.id, { onDelete: "set null" }),
  leadsReceived: integer("leads_received").notNull().default(0),
  lastLeadAt: timestamp("last_lead_at"),
  /** Leads created before this were imported once (backfill); the webhook delivers the rest. */
  backfilledAt: timestamp("backfilled_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  oneForm: uniqueIndex("uq_meta_lead_forms_user_form").on(table.userId, table.formId),
  formIdx: index("idx_meta_lead_forms_form").on(table.formId),
}));

/** CHT-07: a rolling summary of everything a contact discussed (all channels), for the AI's context. */
export const contactMemories = pgTable("contact_memories", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  globalContactId: varchar("global_contact_id").notNull().references(() => globalContacts.id, { onDelete: "cascade" }),
  summary: text("summary").notNull(),
  lastChannel: text("last_channel"),
  /** The newest message the summary covers. */
  lastMessageAt: timestamp("last_message_at"),
  messageCount: integer("message_count").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  oneEach: uniqueIndex("uq_contact_memories_contact").on(table.userId, table.globalContactId),
}));

/** INB-12: a connected mailbox (Gmail, Microsoft 365 or IMAP) and how its email is answered. */
export const mailboxes = pgTable("mailboxes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  connectionId: varchar("connection_id").notNull().references(() => integrationConnections.id, { onDelete: "cascade" }),
  address: text("address").notNull(),
  displayName: text("display_name"),
  /** off: only the Inbox · draft: the AI drafts, staff send with one click · auto: the AI replies. */
  replyMode: text("reply_mode").notNull().default("draft"),
  chatbotId: varchar("chatbot_id"),
  signature: text("signature"),
  createLeads: boolean("create_leads").notNull().default(true),
  sourceId: varchar("source_id").references(() => leadSources.id, { onDelete: "set null" }),
  lastCheckedAt: timestamp("last_checked_at"),
  lastError: text("last_error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  oneConnection: uniqueIndex("uq_mailboxes_connection").on(table.connectionId),
}));

/** INB-12: files attached to messages (email attachments), served to signed-in staff only. */
export const messageFiles = pgTable("message_files", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  path: text("path").notNull(),
  name: text("name").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  userIdx: index("idx_message_files_user").on(table.userId),
}));

/** CHT-02: every SMS sent or received, with its segments and cost (metered per workspace). */
export const smsUsage = pgTable("sms_usage", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  direction: text("direction").notNull(), // inbound | outbound
  provider: text("provider").notNull(), // twilio | plivo
  providerMessageId: text("provider_message_id").notNull(),
  ourNumber: text("our_number").notNull(),
  otherNumber: text("other_number").notNull(),
  segments: integer("segments").notNull(),
  encoding: text("encoding").notNull(), // gsm7 | ucs2
  unitCost: decimal("unit_cost", { precision: 10, scale: 5 }).notNull(),
  cost: decimal("cost", { precision: 12, scale: 5 }).notNull(),
  category: text("category"), // marketing | transactional | conversation
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  oneMessage: uniqueIndex("uq_sms_usage_message").on(table.provider, table.providerMessageId),
  userMonth: index("idx_sms_usage_user_created").on(table.userId, table.createdAt),
}));

/** INB-10: confirmation and reminders of an appointment (one row each), sent when due. */
export const appointmentReminders = pgTable("appointment_reminders", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  appointmentId: varchar("appointment_id").notNull().references(() => appointments.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // confirmation | before:1440 | before:60 …
  dueAt: timestamp("due_at").notNull(),
  /** The appointment start this reminder was planned for: a different start means it was moved. */
  plannedFor: timestamp("planned_for"),
  status: text("status").notNull().default("pending"), // pending | sent | skipped | failed | cancelled
  channel: text("channel"),
  detail: text("detail"),
  sentAt: timestamp("sent_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  oneEach: uniqueIndex("uq_appointment_reminders_kind").on(table.appointmentId, table.kind),
  dueIdx: index("idx_appointment_reminders_due").on(table.status, table.dueAt),
}));

/** CMP-05: an inbound reply to a campaign (automation) message, what the AI made of it and what was done. */
export const campaignReplies = pgTable("campaign_replies", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  messageId: varchar("message_id").notNull().references(() => conversationMessages.id, { onDelete: "cascade" }),
  conversationId: varchar("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  globalContactId: varchar("global_contact_id").references(() => globalContacts.id, { onDelete: "cascade" }),
  automationId: varchar("automation_id").references(() => automations.id, { onDelete: "set null" }),
  runId: varchar("run_id"),
  channel: text("channel").notNull(),
  intent: text("intent"), // shared/replies.ts REPLY_INTENTS
  confidence: integer("confidence"),
  autoReply: boolean("auto_reply").notNull().default(false),
  summary: text("summary"),
  leadId: varchar("lead_id").references(() => leads.id, { onDelete: "set null" }),
  actions: jsonb("actions").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  status: text("status").notNull().default("pending"), // pending | done | failed
  error: text("error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  processedAt: timestamp("processed_at"),
}, (table) => ({
  oneEach: uniqueIndex("uq_campaign_replies_message").on(table.messageId),
  userCreated: index("idx_campaign_replies_user").on(table.userId, table.createdAt),
  pending: index("idx_campaign_replies_pending").on(table.status, table.createdAt),
}));

/**
 * AGT-01: one AI employee — who it is and what it knows — working on several channels. The channel rows
 * (a voice agent, a chatbot, a legacy incoming agent) keep running the calls and chats; their instructions are
 * written from here (server/ai-employees/service.ts).
 */
export const aiEmployees = pgTable("ai_employees", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  role: text("role"),
  department: text("department"),
  objectives: text("objectives"),
  instructions: text("instructions").notNull().default(""),
  tone: text("tone"),
  languages: text("languages").array().notNull().default(sql`'{}'::text[]`),
  knowledgeIds: text("knowledge_ids").array().notNull().default(sql`'{}'::text[]`), // chat_knowledge_base ids
  tools: text("tools").array().notNull().default(sql`'{}'::text[]`), // shared/ai-employees.ts EMPLOYEE_TOOLS
  channelSettings: jsonb("channel_settings").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  playbook: jsonb("playbook").$type<Record<string, unknown>>(), // AGT-02 (shared/playbook.ts)
  agentId: varchar("agent_id").references(() => agents.id, { onDelete: "set null" }),
  chatbotId: varchar("chatbot_id").references(() => chatChatbots.id, { onDelete: "set null" }),
  incomingAgentId: varchar("incoming_agent_id").references(() => incomingAgents.id, { onDelete: "set null" }),
  status: text("status").notNull().default("active"), // active | paused
  origin: text("origin").notNull().default("created"), // created | migrated
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userIdx: index("idx_ai_employees_user").on(table.userId),
  agentUnique: uniqueIndex("uq_ai_employees_agent").on(table.agentId),
  chatbotUnique: uniqueIndex("uq_ai_employees_chatbot").on(table.chatbotId),
  incomingUnique: uniqueIndex("uq_ai_employees_incoming").on(table.incomingAgentId),
}));

/**
 * AI employees that also answer a messaging channel (whatsapp | sms | email | messenger), ticked in Settings → Messaging.
 * The channel's own setting keeps its main employee; with others ticked here, each new conversation goes to the one
 * whose role and documents fit it (server/conversations-ai/routing.ts).
 */
export const aiChannelTeams = pgTable("ai_channel_teams", {
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  channel: text("channel").notNull(),
  chatbotId: varchar("chatbot_id").notNull().references(() => chatChatbots.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  pk: primaryKey({ columns: [table.userId, table.channel, table.chatbotId] }),
}));

/** INB-11: the two-way sync with an external CRM connection (HubSpot): settings and cursors. */
export const crmSyncStates = pgTable("crm_sync_states", {
  connectionId: varchar("connection_id").primaryKey().references(() => integrationConnections.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`), // shared/crm-sync.ts
  pullCursor: timestamp("pull_cursor"), // the CRM's last-modified time already read
  activityCursor: timestamp("activity_cursor"), // calls / messages logged up to here
  lastPushAt: timestamp("last_push_at"),
  lastPullAt: timestamp("last_pull_at"),
  lastError: text("last_error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** INB-11: which local record is which record in the external CRM (and what was last sent, to skip repeats). */
export const crmLinks = pgTable("crm_links", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  connectionId: varchar("connection_id").notNull().references(() => integrationConnections.id, { onDelete: "cascade" }),
  localType: text("local_type").notNull(), // lead | call | conversation
  localId: varchar("local_id").notNull(),
  remoteType: text("remote_type").notNull(), // contact | call | note | deal
  remoteId: text("remote_id").notNull(),
  pushedHash: text("pushed_hash"),
  remoteUpdatedAt: timestamp("remote_updated_at"),
  syncedAt: timestamp("synced_at").notNull().defaultNow(),
}, (table) => ({
  local: uniqueIndex("uq_crm_links_local").on(table.connectionId, table.localType, table.localId, table.remoteType),
  remote: index("idx_crm_links_remote").on(table.connectionId, table.remoteType, table.remoteId),
}));

/** FIN-06: a finance sync per Xero / QuickBooks / Google Sheets connection (settings: shared/finance-sync.ts). */
export const financeSyncStates = pgTable("finance_sync_states", {
  connectionId: varchar("connection_id").primaryKey().references(() => integrationConnections.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  lastPushAt: timestamp("last_push_at"), // Sheets: the records were written as of this time
  lastRunAt: timestamp("last_run_at"),
  lastError: text("last_error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** FIN-06: which finance record (bill) or supplier (contact / vendor) is which in the accounting tool, and what was sent. */
export const financeSyncLinks = pgTable("finance_sync_links", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  connectionId: varchar("connection_id").notNull().references(() => integrationConnections.id, { onDelete: "cascade" }),
  localType: text("local_type").notNull(), // bill (a finance record) | supplier
  localId: varchar("local_id").notNull(),
  remoteId: text("remote_id"), // null: not sent yet (last_error says why)
  remoteUrl: text("remote_url"),
  pushedHash: text("pushed_hash"),
  attachments: text("attachments").array().notNull().default(sql`'{}'::text[]`), // finance file ids already attached
  lastError: text("last_error"),
  syncedAt: timestamp("synced_at").notNull().defaultNow(),
}, (table) => ({
  local: uniqueIndex("uq_finance_sync_links_local").on(table.connectionId, table.localType, table.localId),
  user: index("idx_finance_sync_links_user").on(table.userId, table.localType, table.localId),
}));

/** CAL-07: the one outcome of each completed call (every engine), and what it set off. */
export const callOutcomes = pgTable("call_outcomes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  callTable: text("call_table").notNull(), // calls | plivo_calls | twilio_openai_calls | sip_calls
  callId: varchar("call_id").notNull(),
  messageId: varchar("message_id").references(() => conversationMessages.id, { onDelete: "set null" }), // the call in the Inbox
  campaignId: varchar("campaign_id"),
  agentId: varchar("agent_id"),
  globalContactId: varchar("global_contact_id").references(() => globalContacts.id, { onDelete: "cascade" }),
  leadId: varchar("lead_id").references(() => leads.id, { onDelete: "set null" }),
  outcome: text("outcome"), // shared/call-outcomes.ts key; null until decided
  source: text("source"), // agent | ai | legacy | staff | fallback
  confidence: integer("confidence"),
  note: text("note"),
  summary: text("summary"),
  actions: jsonb("actions").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  wrappedAt: timestamp("wrapped_at"), // the after-call work is done
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  oneEach: uniqueIndex("uq_call_outcomes_call").on(table.callTable, table.callId),
  userOutcome: index("idx_call_outcomes_user").on(table.userId, table.outcome, table.createdAt),
  campaignIdx: index("idx_call_outcomes_campaign").on(table.campaignId, table.outcome),
}));

/** CAL-08: a callback the person asked for, dialled at the agreed time with the same agent and a summary. */
export const callbacks = pgTable("callbacks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  globalContactId: varchar("global_contact_id").references(() => globalContacts.id, { onDelete: "cascade" }),
  leadId: varchar("lead_id").references(() => leads.id, { onDelete: "set null" }),
  agentId: varchar("agent_id").references(() => agents.id, { onDelete: "set null" }),
  phone: text("phone").notNull(),
  timezone: text("timezone"),
  dueAt: timestamp("due_at").notNull(),
  reason: text("reason"),
  summary: text("summary"), // what was said last time (the callback opens with it)
  sourceCallTable: text("source_call_table"),
  sourceCallId: varchar("source_call_id"),
  requestedAt: timestamp("requested_at").notNull().defaultNow(),
  requestedBy: text("requested_by").notNull().default("agent"), // agent | ai | staff
  status: text("status").notNull().default("scheduled"), // scheduled | dialing | placed | failed | blocked | cancelled
  attempts: integer("attempts").notNull().default(0),
  resultCallTable: text("result_call_table"),
  resultCallId: varchar("result_call_id"),
  detail: text("detail"),
  lockedUntil: timestamp("locked_until"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  dueIdx: index("idx_callbacks_due").on(table.status, table.dueAt),
  userIdx: index("idx_callbacks_user").on(table.userId, table.dueAt),
  oneFromCall: uniqueIndex("uq_callbacks_source_call").on(table.sourceCallTable, table.sourceCallId),
}));

/** AGT-02: saved versions of an AI employee (instructions + playbook), for rollback. */
export const aiEmployeeVersions = pgTable("ai_employee_versions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  employeeId: varchar("employee_id").notNull().references(() => aiEmployees.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
  createdBy: varchar("created_by"),
  note: text("note"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  oneEach: uniqueIndex("uq_ai_employee_versions").on(table.employeeId, table.version),
}));

/** CAL-05: each finished campaign call — the attempt history per contact, and what was decided after it. */
export const campaignCallResults = pgTable("campaign_call_results", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  campaignId: varchar("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  contactId: varchar("contact_id").notNull().references(() => contacts.id, { onDelete: "cascade" }),
  callTable: text("call_table").notNull(),
  callId: varchar("call_id").notNull(),
  attempt: integer("attempt").notNull(),
  result: text("result").notNull(), // shared/campaign-dialing.ts CALL_RESULTS
  callStartedAt: timestamp("call_started_at"),
  decision: text("decision").notNull(), // retry | final
  retryAt: timestamp("retry_at"),
  detail: text("detail"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  oneEach: uniqueIndex("uq_campaign_call_results_call").on(table.callTable, table.callId),
  contactIdx: index("idx_campaign_call_results_contact").on(table.contactId, table.attempt),
  campaignIdx: index("idx_campaign_call_results_campaign").on(table.campaignId, table.createdAt),
}));

/** CMP-03: a messaging campaign (email / SMS / WhatsApp sequence) built in the campaign builder; runs as an automation. */
export const messagingCampaigns = pgTable("messaging_campaigns", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  // draft | pending_approval | scheduled | running | paused | completed | cancelled
  status: text("status").notNull().default("draft"),
  objective: text("objective"),
  offer: text("offer"),
  audience: jsonb("audience").$type<{ include: string[]; exclude: string[] }>().notNull(),
  steps: jsonb("steps").$type<Array<Record<string, unknown>>>().notNull(),
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull(),
  scheduleAt: timestamp("schedule_at"),
  automationId: varchar("automation_id").references(() => automations.id, { onDelete: "set null" }),
  approvalRequestId: varchar("approval_request_id"),
  approvalNote: text("approval_note"),
  enrolled: integer("enrolled").notNull().default(0),
  // PRO-06: a prospect campaign reaches the approved prospects of this search, at most daily_cap new people a day.
  prospectSearchId: varchar("prospect_search_id").references(() => prospectSearches.id, { onDelete: "set null" }),
  dailyCap: integer("daily_cap"),
  launchedAt: timestamp("launched_at"),
  completedAt: timestamp("completed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userIdx: index("idx_messaging_campaigns_user").on(table.userId, table.createdAt),
}));

/** PRO-06: the prospects a prospect campaign has started (one row each; the daily cap counts these). */
export const prospectEnrollments = pgTable("prospect_enrollments", {
  campaignId: varchar("campaign_id").notNull().references(() => messagingCampaigns.id, { onDelete: "cascade" }),
  prospectId: varchar("prospect_id").notNull().references(() => prospects.id, { onDelete: "cascade" }),
  contactId: varchar("contact_id").references(() => globalContacts.id, { onDelete: "set null" }),
  runId: varchar("run_id"),
  // enrolled | skipped (blocked by consent / suppression, or not reachable on the campaign's channels)
  status: text("status").notNull().default("enrolled"),
  detail: text("detail"),
  enrolledAt: timestamp("enrolled_at").notNull().defaultNow(),
}, (table) => ({
  pk: primaryKey({ columns: [table.campaignId, table.prospectId] }),
  dayIdx: index("idx_prospect_enrollments_day").on(table.campaignId, table.enrolledAt),
  contactIdx: index("idx_prospect_enrollments_contact").on(table.contactId),
}));

/** CMP-06: what happened to a campaign message (opened, clicked, delivered, bounced, complained, failed). */
export const messageEvents = pgTable("message_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  automationId: varchar("automation_id"),
  runId: varchar("run_id"),
  nodeId: text("node_id"),
  globalContactId: varchar("global_contact_id"),
  channel: text("channel").notNull(), // email | sms | whatsapp
  type: text("type").notNull(), // opened | clicked | delivered | bounced | complained | failed | read
  url: text("url"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  runIdx: index("idx_message_events_run").on(table.runId),
  stepIdx: index("idx_message_events_step").on(table.automationId, table.nodeId, table.type),
}));

/** CMP-07: marketing messages sent per workspace per hour / day (atomic counters for the plan's caps). */
export const messagingQuotaUsage = pgTable("messaging_quota_usage", {
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  window: text("window").notNull(), // hour | day
  windowStart: timestamp("window_start").notNull(),
  count: integer("count").notNull().default(0),
}, (table) => ({
  pk: primaryKey({ columns: [table.userId, table.window, table.windowStart] }),
}));

/** AGT-06: an account's own test scenario (besides the built-in ones in shared/agent-scenarios.ts). */
export const agentTestScenarios = pgTable("agent_test_scenarios", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  persona: text("persona").notNull(), // who the simulated customer is and what they want
  opening: text("opening"), // their first words
  expectations: text("expectations").array().notNull(), // what the agent must do, judged by the evaluator
  expectedTools: text("expected_tools").array().notNull().default(sql`'{}'::text[]`), // one of these must be used
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  userIdx: index("idx_agent_test_scenarios_user").on(table.userId),
}));

/** AGT-06: one scenario run against an agent (the conversation, the checks and the verdict). */
export const agentTestRuns = pgTable("agent_test_runs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  agentId: varchar("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  agentVersion: integer("agent_version"), // agent_versions.version_number when it ran
  scenarioKey: text("scenario_key").notNull(), // built-in key or custom:<id>
  scenarioName: text("scenario_name").notNull(),
  trigger: text("trigger").notNull().default("manual"), // manual | change
  status: text("status").notNull().default("running"), // running | passed | failed | error
  checks: jsonb("checks").$type<Array<{ check: string; pass: boolean; reason: string }>>(),
  summary: text("summary"),
  transcript: jsonb("transcript").$type<Array<{ role: string; text: string }>>(),
  toolCalls: jsonb("tool_calls").$type<Array<{ name: string; args: unknown }>>(),
  error: text("error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  finishedAt: timestamp("finished_at"),
}, (table) => ({
  agentIdx: index("idx_agent_test_runs_agent").on(table.agentId, table.createdAt),
}));

/** AGT-06: per agent, whether every scenario runs again after each change. */
export const agentTestSettings = pgTable("agent_test_settings", {
  agentId: varchar("agent_id").primaryKey().references(() => agents.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  autoRun: boolean("auto_run").notNull().default(true),
  // Which built-in scenarios test this agent (shared/agent-scenarios.ts SCENARIO_SETS); null = chosen automatically.
  scenarioSet: text("scenario_set"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** CAL-13: a number's answer rate over the last days against the account's average; flagged when far lower. */
export const numberHealth = pgTable("number_health", {
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  phone: text("phone").notNull(),
  dialed: integer("dialed").notNull().default(0),
  answered: integer("answered").notNull().default(0),
  averageRate: decimal("average_rate", { precision: 5, scale: 4 }),
  flagged: boolean("flagged").notNull().default(false),
  reason: text("reason"),
  flaggedAt: timestamp("flagged_at"),
  clearedAt: timestamp("cleared_at"),
  checkedAt: timestamp("checked_at").notNull().defaultNow(),
}, (table) => ({
  pk: primaryKey({ columns: [table.userId, table.phone] }),
}));

/** CAL-12: an A/B variant of a campaign — another agent and/or script, with its share of the contacts. */
export const campaignVariants = pgTable("campaign_variants", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  campaignId: varchar("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  agentId: varchar("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  firstMessage: text("first_message"), // replaces the agent's first message for this variant
  instructions: text("instructions"), // added to the agent's prompt for this variant (the "script")
  weight: integer("weight").notNull().default(50), // share of the contacts, relative to the other variants
  status: text("status").notNull().default("active"), // active | stopped | winner
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  campaignIdx: index("idx_campaign_variants_campaign").on(table.campaignId),
}));

/** CAL-10: a warm transfer — the team members rung, who took it, or the callback booked instead. */
export const callTransfers = pgTable("call_transfers", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  engine: text("engine").notNull(), // twilio-openai | plivo
  callTable: text("call_table").notNull(),
  callId: varchar("call_id").notNull(),
  callKey: text("call_key").notNull(), // Twilio CallSid / Plivo CallUUID of the prospect's call
  campaignId: varchar("campaign_id"),
  prospectName: text("prospect_name"),
  prospectPhone: text("prospect_phone"),
  fromNumber: text("from_number").notNull(),
  summary: text("summary").notNull(),
  token: text("token").notNull(), // in the webhook URLs of this transfer
  status: text("status").notNull().default("ringing"), // ringing | connected | no_answer | failed
  reps: jsonb("reps").$type<Array<{ repId: string; name: string; phone: string; legId: string | null; state: string }>>().notNull(),
  acceptedRepId: varchar("accepted_rep_id"),
  requestedBy: text("requested_by").notNull().default("ai"), // ai | supervisor
  callbackId: varchar("callback_id"),
  detail: text("detail"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  connectedAt: timestamp("connected_at"),
  endedAt: timestamp("ended_at"),
}, (table) => ({
  callIdx: index("idx_call_transfers_call").on(table.callTable, table.callId),
  userIdx: index("idx_call_transfers_user").on(table.userId, table.createdAt),
}));

/** CAL-11: one scheduled campaign report sent per account and period. */
export const campaignReportSends = pgTable("campaign_report_sends", {
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  period: text("period").notNull(), // "2026-W45" or "2026-11-06"
  result: text("result"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  pk: primaryKey({ columns: [table.userId, table.period] }),
}));

/** CAL-03: an uploaded spreadsheet waiting to be mapped and imported (kept 7 days), then its report. */
export const contactImports = pgTable("contact_imports", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  fileName: text("file_name").notNull(),
  sheets: jsonb("sheets").$type<Array<{ name: string; rows: string[][] }>>().notNull(),
  settings: jsonb("settings").$type<Record<string, unknown>>(), // sheet, header row, mapping, default country, target
  status: text("status").notNull().default("uploaded"), // uploaded | imported
  report: jsonb("report").$type<Record<string, unknown>>(), // counts and per-row results
  createdAt: timestamp("created_at").notNull().defaultNow(),
  importedAt: timestamp("imported_at"),
}, (table) => ({
  userIdx: index("idx_contact_imports_user").on(table.userId, table.createdAt),
}));

/** CAL-03: a column mapping remembered for a set of headers, re-applied to the next file with the same headers. */
export const importMappings = pgTable("import_mappings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  headerKey: text("header_key").notNull(),
  headers: text("headers").array().notNull(),
  mapping: jsonb("mapping").$type<Record<string, string>>().notNull(),
  defaultCountry: text("default_country"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  oneEach: uniqueIndex("uq_import_mappings_headers").on(table.userId, table.headerKey),
}));

/** CAL-04: a contact list — static (members) or a segment (a saved filter, shared/segments.ts). */
export const contactLists = pgTable("contact_lists", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  kind: text("kind").notNull().default("static"), // static | segment
  filter: jsonb("filter").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userIdx: index("idx_contact_lists_user").on(table.userId),
}));

export const contactListMembers = pgTable("contact_list_members", {
  listId: varchar("list_id").notNull().references(() => contactLists.id, { onDelete: "cascade" }),
  globalContactId: varchar("global_contact_id").notNull().references(() => globalContacts.id, { onDelete: "cascade" }),
  addedAt: timestamp("added_at").notNull().defaultNow(),
}, (table) => ({
  pk: primaryKey({ columns: [table.listId, table.globalContactId] }),
  contactIdx: index("idx_contact_list_members_contact").on(table.globalContactId),
}));

/**
 * PLT-13: errors from the server and the browser (docs/PLT-13_OBSERVABILITY.md). Grouped by
 * fingerprint (message + first stack frame); kept 30 days. No foreign key on user_id, so an error
 * stays readable after its user is deleted.
 */
export const monitoringErrorEvents = pgTable("monitoring_error_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  source: text("source").notNull(), // server | client
  fingerprint: text("fingerprint").notNull(),
  message: text("message").notNull(),
  stack: text("stack"),
  route: text("route"), // API path (server) or page URL (client)
  method: text("method"),
  status: integer("status"),
  userId: varchar("user_id"),
  correlationId: text("correlation_id"),
  release: text("release"),
  userAgent: text("user_agent"),
  context: jsonb("context").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  groupIdx: index("idx_monitoring_error_events_group").on(table.fingerprint, table.createdAt.desc()),
  timeIdx: index("idx_monitoring_error_events_time").on(table.createdAt),
}));

/** PLT-13: one value per metric per minute (calls, queues, deliveries, provider latency…); kept 14 days. */
export const monitoringMetricSamples = pgTable("monitoring_metric_samples", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  value: doublePrecision("value").notNull(),
  sampledAt: timestamp("sampled_at").notNull().defaultNow(),
}, (table) => ({
  nameTimeIdx: index("idx_monitoring_metric_samples_name_time").on(table.name, table.sampledAt.desc()),
}));

/** PLT-13: alert history. At most one firing alert per rule; resolved ones are kept 180 days. */
export const monitoringAlerts = pgTable("monitoring_alerts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  rule: text("rule").notNull(),
  status: text("status").notNull().default("firing"), // firing | resolved
  message: text("message").notNull(),
  value: doublePrecision("value"),
  threshold: doublePrecision("threshold"),
  startedAt: timestamp("started_at").notNull().defaultNow(),
  resolvedAt: timestamp("resolved_at"),
  notifiedAt: timestamp("notified_at"),
}, (table) => ({
  oneFiring: uniqueIndex("uq_monitoring_alerts_firing").on(table.rule).where(sql`status = 'firing'`),
  timeIdx: index("idx_monitoring_alerts_started").on(table.startedAt.desc()),
}));
