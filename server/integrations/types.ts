/**
 * PLT-08: the contract for one provider adapter (one file in ./providers).
 *
 * The framework (service.ts, sync.ts, routes.ts) does everything generic: OAuth2 with PKCE and
 * state (or an API-key connection, see CredentialsAuth), token encryption, refresh before expiry, health status, notifying the owner,
 * scheduled sync with retries and backoff, revoke on disconnect, webhook routing and logs.
 * An adapter only describes the provider and implements what is specific to it.
 *
 * To add a provider: write providers/<name>.ts exporting an IntegrationProvider and add it to
 * registry.ts. See docs/PLT-08_INTEGRATIONS.md.
 */
import type { Request } from "express";

export type ProviderCategory = "calendar" | "email" | "crm" | "ads" | "pms" | "accounting" | "other";

export interface OAuth2Config {
  authorizeUrl: string;
  tokenUrl: string;
  /** Optional: called on disconnect with the token (RFC 7009 style, form-encoded `token`). */
  revokeUrl?: string;
  /** Empty: no `scope` is sent (e.g. Facebook Login for Business, where the configuration (config_id) sets them). */
  scopes: string[];
  /**
   * Extra query parameters for the authorize URL (e.g. Google's access_type=offline). A function is read at connect
   * time, for values from the platform's settings (e.g. a login configuration ID).
   */
  authorizeParams?: Record<string, string> | (() => Record<string, string>);
  /** Send client credentials as HTTP Basic instead of form fields. */
  clientAuth?: "body" | "basic";
  /** Platform credentials: from the admin's Integrations settings, else these env vars. */
  clientIdEnv: string;
  clientSecretEnv: string;
  /** Other platform settings the provider can't connect without (env var names), e.g. a login configuration ID. */
  requiredEnv?: string[];
  /** false: the provider doesn't take PKCE (no code_challenge / code_verifier is sent). Default true. */
  pkce?: boolean;
}

/**
 * For providers that connect with an API key / account id instead of OAuth (e.g. Hostaway's
 * client-credentials grant). The fields are stored encrypted and exchanged again for a new
 * access token when the old one expires.
 */
export interface CredentialsAuth {
  fields: { key: string; label: string; secret?: boolean; placeholder?: string; help?: string }[];
  /** Where the owner finds these values (shown in the connect dialog). */
  instructions?: string;
  /** Fields → access token and the account it belongs to. Throw CredentialsRejectedError when the provider refuses them. */
  exchange(fields: Record<string, string>): Promise<{ accessToken: string; expiresIn?: number; account: { externalAccountId: string; label: string } }>;
  /** Optional: invalidate the token at the provider on disconnect. */
  revoke?(accessToken: string, fields: Record<string, string>): Promise<boolean>;
}

/**
 * For a provider whose website we use on the owner's behalf (no API): the owner signs in on the provider's own site in
 * a live browser window inside the app (./browser), and the signed-in session (cookies, local storage) is stored
 * encrypted as the connection's token. The owner completes every sign-in step and check themselves; nothing is
 * bypassed. These providers are off until the platform admin switches them on.
 */
export interface BrowserSessionAuth {
  /** Where the live window opens. */
  loginUrl: string;
  /** The window only goes to these sites (and their subdomains); other pages are refused. */
  allowedHosts: string[];
  /**
   * Optional proxy for every window and session of this provider (browser/proxy.ts platformProxy: "tunnel" or a
   * provider's address); absent = direct. May be a getter, read on each use. The local real-Chrome sign-in
   * (desktop-login.ts) doesn't use it.
   */
  readonly proxyId?: string;
  /** Shown above the live window. */
  instructions?: string;
  /** In the signed-in window, or a session's page: which account is this? null = not signed in. */
  identify(page: import("playwright-core").Page): Promise<{ externalAccountId: string; label: string } | null>;
  /** Optional: after identify() said "not signed in", what the owner should know (signed out, or a check to complete). */
  signedOutReason?(page: import("playwright-core").Page): string;
}

/** What the framework gives an adapter while it runs. */
export interface ProviderContext {
  connectionId: string;
  userId: string;
  externalAccountId: string;
  /** A valid access token (refreshed first if it expires within 5 minutes). */
  getAccessToken(): Promise<string>;
  /** fetch() with "Authorization: Bearer <token>"; retries once after a refresh on 401. */
  authorizedFetch(url: string, init?: RequestInit): Promise<Response>;
  log(level: "info" | "warn" | "error", event: string, message: string, details?: Record<string, unknown>): Promise<void>;
  /** During a sync: aborted when the run passes its time limit, so long work (a browser session) can stop. */
  signal?: AbortSignal;
}

export interface SyncResult {
  /** Opaque state stored for the next incremental sync (e.g. Google's syncToken). */
  cursor?: Record<string, unknown> | null;
  /** Counts shown in the logs, e.g. { events: 12 }. */
  stats?: Record<string, number>;
  /** Nothing happened worth a log line (a frequent sync that found nothing new): the run isn't logged. */
  quiet?: boolean;
}

/** Thrown by adapters when the connection itself is broken (revoked access, missing scope). */
export class ConnectionBrokenError extends Error {}

/**
 * The provider or the network couldn't be reached, or was too slow: a page that didn't load, a dropped connection, a
 * run past its time limit. It says nothing about the connection itself, so it's retried with the usual backoff and
 * never marks the connection broken, however often it happens; the owner sees the reason on the Integrations page.
 */
export class TemporarySyncError extends Error {}

/** Thrown by CredentialsAuth.exchange when the provider refuses the account id / key. */
export class CredentialsRejectedError extends Error {}

/** INB-10: an event the platform puts in a staff calendar for an appointment. */
export interface CalendarEventInput {
  appointmentId: string;
  title: string;
  description: string;
  start: Date;
  end: Date;
  /** The guest, invited when known. */
  attendeeEmail?: string | null;
}

/** INB-10: what a calendar provider can do for bookings (free/busy and the booking's own event). */
export interface CalendarApi {
  /** Busy intervals between from and to. */
  freeBusy(ctx: ProviderContext, from: Date, to: Date): Promise<Array<{ start: Date; end: Date }>>;
  createEvent(ctx: ProviderContext, e: CalendarEventInput): Promise<string>;
  updateEvent(ctx: ProviderContext, eventId: string, e: CalendarEventInput): Promise<void>;
  deleteEvent(ctx: ProviderContext, eventId: string): Promise<void>;
  /** The event as it is now in the calendar (null: deleted). */
  getEvent(ctx: ProviderContext, eventId: string): Promise<{ start: Date; end: Date; cancelled: boolean } | null>;
}

export interface IntegrationProvider {
  /** Stable id used in URLs and the database, e.g. "google_calendar". */
  id: string;
  name: string;
  description: string;
  category: ProviderCategory;
  /** Help text for the admin registering the OAuth app (redirect URL is shown by the UI). */
  setupHint?: string;
  /** Where the browser returns after connecting (default: the Integrations page), e.g. "/app/settings?tab=messaging". */
  returnPath?: string;
  /** Exactly one of oauth / credentials / browserSession. */
  oauth?: OAuth2Config;
  credentials?: CredentialsAuth;
  browserSession?: BrowserSessionAuth;

  /**
   * Called right after connecting: who is this account? `callback` holds the OAuth redirect's other query parameters
   * (e.g. QuickBooks sends the company as `realmId`).
   */
  getAccountInfo(ctx: ProviderContext, callback?: Record<string, string>): Promise<{ externalAccountId: string; label: string }>;

  /** Optional periodic sync. "full" when there is no cursor or the user asks; else "incremental". */
  sync?(ctx: ProviderContext, mode: "full" | "incremental", cursor: Record<string, unknown> | null): Promise<SyncResult>;
  /** Minutes between scheduled syncs (default 15). */
  syncIntervalMinutes?: number;
  /** Seconds between scheduled syncs, for providers that must feel live (mailboxes); wins over the minutes. */
  syncIntervalSeconds?: number;
  /** Longest one sync may run before it is stopped and retried (time-limit.ts; default 15 minutes). */
  syncTimeoutMinutes?: number;

  /** Optional: after (re)connecting, e.g. register webhooks at the provider. Failures are logged, not fatal. */
  onConnected?(ctx: ProviderContext): Promise<void>;
  /** Optional: before disconnecting, while the token still works, e.g. remove those webhooks. */
  onDisconnect?(ctx: ProviderContext): Promise<void>;

  /** INB-10: optional calendar operations for bookings. */
  calendar?: CalendarApi;

  /** Optional inbound webhooks at POST /api/integrations/webhooks/<id>. */
  webhook?: {
    /** Return the connection id the request belongs to, or null if it is not genuine. */
    verify(req: Request & { rawBody?: unknown }): Promise<string | null>;
    handle(ctx: ProviderContext, req: Request): Promise<void>;
  };
}
