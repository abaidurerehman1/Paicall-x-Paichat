/**
 * INB-04: leads from Google Ads, TikTok and LinkedIn lead forms, read into a flat lead payload (for ingestLead) with
 * the ad's attribution: platform, campaign, ad group, ad, form, click ID and whether it is a test lead.
 *   Google Ads   lead form webhook: { lead_id, user_column_data: [{ column_id, column_name, string_value }], form_id,
 *                campaign_id, adgroup_id, creative_id, gcl_id, google_key, is_test }
 *   TikTok       instant form leads sent by TikTok (Leads Center → CRM / webhook): fields as a list or an object, with
 *                lead / ad / ad group / campaign / form ids and names; the shapes TikTok uses are all accepted
 *   LinkedIn     Lead Sync API: a lead form response ({ id, formResponse.answers[{ questionId, answerDetails }],
 *                versionedLeadGenFormUrn, leadMetadata.sponsoredLeadMetadata.campaign, testLead }) and its form's
 *                questions (predefinedField FIRST_NAME, EMAIL …)
 * Pure; unit-tested in server/tests/pro05-07-cmp08-inb04.test.ts.
 */

export const AD_SOURCE_KINDS = ["google_ads", "tiktok_lead_ads", "linkedin_lead_gen"] as const;
export type AdSourceKind = (typeof AD_SOURCE_KINDS)[number];

export interface AdAttribution {
  platform: "google_ads" | "tiktok" | "linkedin";
  campaignId?: string; campaignName?: string; adGroupId?: string; adGroupName?: string; adId?: string; adName?: string;
  formId?: string; formName?: string; clickId?: string; test?: boolean;
}

export interface AdLead { externalId: string; fields: Record<string, string>; ad: AdAttribution }

export class AdLeadError extends Error {}

const s = (v: unknown, max = 500): string | undefined => {
  if (v === null || v === undefined || typeof v === "object") return undefined;
  const t = String(v).replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : undefined;
};
const key = (k: string) => k.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 60);
const compact = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "")) as T;

/** Standard question ids → the lead fields lead intake knows. */
const STANDARD: Record<string, string> = {
  full_name: "name", name: "name", first_name: "first_name", last_name: "last_name", given_name: "first_name", family_name: "last_name",
  email: "email", work_email: "email", email_address: "email", phone_number: "phone", phone: "phone", work_phone: "phone", mobile: "phone",
  company_name: "company", company: "company", job_title: "job_title", city: "city", region: "region", state: "region", country: "country",
  postal_code: "postal_code", zip_code: "postal_code", street_address: "street_address",
};

function put(fields: Record<string, string>, rawKey: string, value: unknown) {
  const v = s(value, 1000);
  if (!v) return;
  const k = STANDARD[key(rawKey)] ?? key(rawKey);
  if (!k) return;
  // A work email / phone only fills in when the personal one is missing.
  if (fields[k] === undefined) fields[k] = v;
}

export function parseGoogleAdsLead(body: any): AdLead & { key: string | null } {
  if (!body || typeof body !== "object") throw new AdLeadError("Expected a JSON body");
  const leadId = s(body.lead_id, 200);
  if (!leadId) throw new AdLeadError("lead_id is missing");
  const fields: Record<string, string> = {};
  for (const c of Array.isArray(body.user_column_data) ? body.user_column_data : []) {
    // Standard questions by their id (FULL_NAME, EMAIL …); custom questions by their name.
    const id = String(c?.column_id ?? "");
    put(fields, STANDARD[key(id)] ? id : String(c?.column_name ?? id), c?.string_value);
  }
  return {
    externalId: leadId, key: s(body.google_key, 500) ?? null, fields,
    ad: compact({
      platform: "google_ads" as const, campaignId: s(body.campaign_id), adGroupId: s(body.adgroup_id), adId: s(body.creative_id),
      formId: s(body.form_id), clickId: s(body.gcl_id), test: body.is_test === true || body.is_test === "true" ? true : undefined,
    }),
  };
}

export function parseTikTokLead(raw: any): AdLead {
  const body = raw && typeof raw === "object" ? (raw.lead && typeof raw.lead === "object" ? raw.lead : raw.data && typeof raw.data === "object" && !Array.isArray(raw.data) ? raw.data : raw) : null;
  if (!body) throw new AdLeadError("Expected a JSON body");
  const leadId = s(body.lead_id ?? body.leadId ?? body.id, 200);
  if (!leadId) throw new AdLeadError("lead_id is missing");
  const fields: Record<string, string> = {};
  const list = body.fields ?? body.answers ?? body.lead_data ?? body.user_info ?? body.field_data;
  if (Array.isArray(list)) {
    for (const f of list) put(fields, String(f?.name ?? f?.field_name ?? f?.key ?? f?.label ?? f?.question ?? ""), Array.isArray(f?.values) ? f.values[0] : f?.value ?? f?.answer);
  } else if (list && typeof list === "object") {
    for (const [k, v] of Object.entries(list)) put(fields, k, v);
  }
  return {
    externalId: leadId, fields,
    ad: compact({
      platform: "tiktok" as const, campaignId: s(body.campaign_id), campaignName: s(body.campaign_name), adGroupId: s(body.adgroup_id ?? body.ad_group_id),
      adGroupName: s(body.adgroup_name ?? body.ad_group_name), adId: s(body.ad_id), adName: s(body.ad_name), formId: s(body.form_id ?? body.page_id),
      formName: s(body.form_name ?? body.page_name), clickId: s(body.ttclid ?? body.click_id),
      test: body.is_test === true || body.test_lead === true || body.is_test === "true" ? true : undefined,
    }),
  };
}

/** The id at the end of a LinkedIn URN: "urn:li:sponsoredCampaign:123" → "123"; "(urn:li:leadGenForm:9,2)" → "9". */
export function urnId(urn: unknown): string | undefined {
  const v = s(urn, 300);
  if (!v) return undefined;
  const m = /urn:li:[a-zA-Z]+:([^,()]+)/.exec(v);
  return m ? m[1] : v;
}

export interface LinkedInQuestion { questionId: string | number; name?: string; predefinedField?: string; label?: string }

export function parseLinkedInLead(resp: any, questions: LinkedInQuestion[] = []): AdLead {
  if (!resp || typeof resp !== "object") throw new AdLeadError("Expected a lead form response");
  const id = s(resp.id ?? urnId(resp.leadGenFormResponse), 200);
  if (!id) throw new AdLeadError("The lead response has no id");
  const byId = new Map(questions.map((q) => [String(q.questionId), q]));
  const fields: Record<string, string> = {};
  for (const a of resp.formResponse?.answers ?? resp.answers ?? []) {
    const q = byId.get(String(a?.questionId));
    const d = a?.answerDetails ?? {};
    const value = d.textQuestionAnswer?.answer ?? d.multipleChoiceAnswer?.options?.join?.(", ") ?? a?.answer;
    put(fields, q?.predefinedField ?? q?.name ?? q?.label ?? `question_${a?.questionId}`, value);
  }
  const form = resp.versionedLeadGenFormUrn ?? resp.leadGenForm ?? resp.form;
  return {
    externalId: id, fields,
    ad: compact({
      platform: "linkedin" as const, campaignId: urnId(resp.leadMetadata?.sponsoredLeadMetadata?.campaign), formId: urnId(form),
      adId: urnId(resp.associatedEntity?.sponsoredCreative ?? resp.leadMetadata?.sponsoredLeadMetadata?.creative),
      test: resp.testLead === true || resp.leadType === "TEST" ? true : undefined,
    }),
  };
}

const MEDIUM: Record<AdAttribution["platform"], string> = { google_ads: "cpc", tiktok: "paid_social", linkedin: "paid_social" };
const SOURCE: Record<AdAttribution["platform"], string> = { google_ads: "google", tiktok: "tiktok", linkedin: "linkedin" };

/** The payload lead intake reads: the person's fields, UTM attribution from the ad, and the full ad attribution (_ad). */
export function toLeadPayload(lead: AdLead): Record<string, unknown> {
  const a = lead.ad;
  return {
    ...lead.fields,
    utm_source: SOURCE[a.platform], utm_medium: MEDIUM[a.platform],
    utm_campaign: a.campaignName ?? a.campaignId, utm_content: a.adName ?? a.adId, utm_term: a.adGroupName ?? a.adGroupId,
    form_name: a.formName ?? a.formId,
    ...(a.test ? { test_lead: "yes" } : {}),
    _ad: a,
  };
}
