/**
 * AGT-08 / IND-01: industry packs and the onboarding choices. A pack is everything a business of that industry needs
 * to go live in minutes: AI employees with their playbooks, a knowledge-base skeleton to fill in, a sample outreach
 * sequence, a CRM pipeline with its stages, custom fields and three test scenarios per pack. Every text is in English
 * and Arabic (localize() picks one). Pure; unit-tested in server/tests/ind01-02-06-agt08.test.ts.
 */
import type { ModuleId } from "./modules";
import type { FieldEntity, FieldType } from "./custom-fields";

export type Lang = "en" | "ar";
export interface L { en: string; ar: string }
export const pick = (l: L, lang: Lang) => (lang === "ar" ? l.ar : l.en);

// ── Onboarding choices (IND-01) ──────────────────────────────────────────────────────

export const WIZARD_INDUSTRIES = ["real_estate", "holiday_homes", "healthcare", "construction", "other"] as const;
export type WizardIndustry = (typeof WIZARD_INDUSTRIES)[number];

export const WIZARD_INDUSTRY_LABEL: Record<WizardIndustry, L> = {
  real_estate: { en: "Real estate", ar: "العقارات" },
  holiday_homes: { en: "Holiday homes", ar: "بيوت العطلات" },
  healthcare: { en: "Clinics & appointments", ar: "العيادات والمواعيد" },
  construction: { en: "Construction & services", ar: "المقاولات والخدمات" },
  other: { en: "Other business", ar: "نشاط آخر" },
};

/** The modules switched on for each industry (the rest is off; everything can be changed later in Settings → Business). */
export const INDUSTRY_MODULES: Record<WizardIndustry, ModuleId[]> = {
  real_estate: ["calling", "chat", "messaging", "email_campaigns", "prospecting", "tasks", "assistant"],
  holiday_homes: ["calling", "chat", "messaging", "holiday_homes", "tasks", "finance", "assistant"],
  healthcare: ["calling", "chat", "messaging", "tasks", "assistant"],
  construction: ["calling", "chat", "messaging", "email_campaigns", "tasks", "finance", "assistant"],
  other: ["calling", "chat", "messaging", "tasks", "assistant"],
};

export const GOALS = ["more_leads", "answer_24_7", "bookings", "follow_ups", "operations", "reactivate"] as const;
export type Goal = (typeof GOALS)[number];
export const GOAL_LABEL: Record<Goal, L> = {
  more_leads: { en: "Find and contact new leads", ar: "إيجاد عملاء جدد والتواصل معهم" },
  answer_24_7: { en: "Answer calls and chats 24/7", ar: "الرد على المكالمات والمحادثات على مدار الساعة" },
  bookings: { en: "Book appointments and viewings", ar: "حجز المواعيد والمعاينات" },
  follow_ups: { en: "Follow up every lead automatically", ar: "متابعة كل عميل تلقائياً" },
  operations: { en: "Run operations (tasks, staff, maintenance)", ar: "إدارة العمليات (المهام، الموظفين، الصيانة)" },
  reactivate: { en: "Win back past customers", ar: "استعادة العملاء السابقين" },
};

/** Goals add the modules they need (on top of the industry's). */
export const GOAL_MODULES: Record<Goal, ModuleId[]> = {
  more_leads: ["prospecting", "email_campaigns"], answer_24_7: ["calling", "chat"], bookings: ["calling", "chat"],
  follow_ups: ["messaging", "email_campaigns"], operations: ["tasks"], reactivate: ["email_campaigns", "messaging"],
};

export function modulesFor(industry: WizardIndustry, goals: Goal[]): ModuleId[] {
  return [...new Set([...INDUSTRY_MODULES[industry], ...goals.flatMap((g) => GOAL_MODULES[g] ?? [])])];
}

export const PACK_FOR_INDUSTRY: Record<WizardIndustry, PackKey> = {
  real_estate: "real_estate", holiday_homes: "holiday_homes", healthcare: "clinic", construction: "construction", other: "generic",
};

// ── Packs (AGT-08) ───────────────────────────────────────────────────────────────────

export const PACK_KEYS = ["real_estate", "holiday_homes", "clinic", "construction", "generic"] as const;
export type PackKey = (typeof PACK_KEYS)[number];

interface PackQuestion { key: string; question: L; type: "text" | "number" | "yes_no" | "choice" | "date" | "email" | "phone"; required: boolean; options?: L[] }
export interface PackEmployee {
  key: string;
  name: L;
  role: L;
  department: string;
  objectives: L;
  instructions: L;
  tone: string;
  welcome: L;
  playbook: {
    objective: L; openingLine: L; questions: PackQuestion[]; objections: Array<{ objection: L; response: L }>;
    dos: L[]; donts: L[]; closing: L;
  };
  /** Three conversations the employee is tested with (the AGT-06 sandbox judges each). */
  scenarios: Array<{ key: string; name: string; persona: string; opening: string; expectations: string[] }>;
  /** Chat tools (CHT-06), e.g. book_appointment: free times come from the calendar of the lead's rep, else the account's. */
  tools?: Array<"book_appointment" | "create_or_update_lead" | "handover_to_human">;
}
export interface PackField { entity: FieldEntity; key: string; label: L; type: FieldType; options?: L[]; currency?: string }
export interface PackPipeline { key: string; name: L; stages: Array<{ key: string; name: L; color: string }>; won: string[]; lost: string[] }
export interface PackSequence { name: L; objective: L; steps: Array<{ type: "email"; subject: L; body: L } | { type: "wait"; days: number }> }
/** IND-05: an OPS-06 task template; {customer} becomes the customer's name. Assigned to the best field staff. */
export interface PackTaskTemplate { key: string; name: L; type: "general" | "maintenance" | "inspection" | "meeting" | "delivery"; title: L; checklist: L[]; dueTime: string }
/** IND-05: a live automation started when a lead of one of the pack's pipelines moves into a stage. */
export type PackAutomationStep =
  | { type: "wait"; days: number }
  | { type: "email"; subject: L; body: L }
  | { type: "task"; title: L; dueInHours: number }
  | { type: "job_tasks"; template: string; inDays: number };
export interface PackAutomation {
  key: string; name: L; description: L;
  trigger: { pipeline: string; stage: string };
  /** Stops when the lead is won (accepted) or lost (declined), or the person unsubscribes. */
  exitOn: Array<"unsubscribed" | "customer" | "lost" | "replied">;
  steps: PackAutomationStep[];
}
export interface Pack {
  key: PackKey;
  name: L;
  description: L;
  pipeline: PackPipeline;
  /** IND-03: more pipelines (e.g. tenants, landlords) next to the main one. */
  morePipelines?: PackPipeline[];
  fields: PackField[];
  employees: PackEmployee[];
  knowledge: Array<{ name: L; items: Array<{ q: L; a: L }> }>;
  sequence: PackSequence;
  /** IND-03: outreach templates, created as draft messaging campaigns (nothing is sent). */
  outreachTemplates?: PackSequence[];
  taskTemplates?: PackTaskTemplate[];
  automations?: PackAutomation[];
}

const FILL = { en: "[Write your answer here]", ar: "[اكتب إجابتك هنا]" };
const handover = { en: "If they ask for a person, offer to have the team call them back and note the best time.", ar: "إذا طلبوا التحدث مع شخص، اعرض أن يتصل بهم الفريق وسجّل أنسب وقت." };
const aiDisclosure = { en: "Say you are an AI assistant if asked.", ar: "قل إنك مساعد ذكي إذا سُئلت." };
const noInvent = { en: "Never invent prices, availability or promises.", ar: "لا تخترع أسعاراً أو توفراً أو وعوداً." };

const STAGE = (key: string, en: string, ar: string, color: string) => ({ key, name: { en, ar }, color });

export const PACKS: Record<PackKey, Pack> = {
  real_estate: {
    key: "real_estate",
    name: { en: "Real estate", ar: "العقارات" },
    description: {
      en: "Buyer, tenant and landlord pipelines; an inbound qualifier that books viewings in the agent's calendar and an owner-outreach caller; qualification fields; owner outreach templates and a follow-up sequence.",
      ar: "مسارات للمشترين والمستأجرين والملاك؛ مؤهل للعملاء الواردين يحجز المعاينات في تقويم الوكيل ومتصل لتواصل الملاك؛ حقول التأهيل؛ قوالب لتواصل الملاك وتسلسل متابعة.",
    },
    pipeline: {
      key: "buyers", name: { en: "Buyers", ar: "المشترون" },
      stages: [STAGE("new", "New", "جديد", "#6B7280"), STAGE("qualified", "Qualified", "مؤهل", "#3B82F6"), STAGE("viewing", "Viewing booked", "معاينة محجوزة", "#8B5CF6"),
        STAGE("offer", "Offer made", "تم تقديم عرض", "#F59E0B"), STAGE("won", "Won", "تمت الصفقة", "#10B981"), STAGE("lost", "Lost", "خسارة", "#EF4444")],
      won: ["won"], lost: ["lost"],
    },
    morePipelines: [
      {
        key: "tenants", name: { en: "Tenants", ar: "المستأجرون" },
        stages: [STAGE("new", "New", "جديد", "#6B7280"), STAGE("qualified", "Qualified", "مؤهل", "#3B82F6"), STAGE("viewing", "Viewing booked", "معاينة محجوزة", "#8B5CF6"),
          STAGE("application", "Application", "طلب الإيجار", "#F59E0B"), STAGE("signed", "Lease signed", "تم توقيع العقد", "#10B981"), STAGE("lost", "Lost", "خسارة", "#EF4444")],
        won: ["signed"], lost: ["lost"],
      },
      {
        key: "owners", name: { en: "Landlords & owners", ar: "الملاك والمؤجرون" },
        stages: [STAGE("new", "New owner lead", "مالك جديد", "#6B7280"), STAGE("contacted", "Contacted", "تم التواصل", "#3B82F6"), STAGE("valuation", "Valuation booked", "تقييم محجوز", "#8B5CF6"),
          STAGE("listed", "Listing signed", "تم توقيع الإدراج", "#10B981"), STAGE("lost", "Lost", "خسارة", "#EF4444")],
        won: ["listed"], lost: ["lost"],
      },
    ],
    fields: [
      { entity: "lead", key: "looking_to", label: { en: "Looking to", ar: "يرغب في" }, type: "select", options: [{ en: "Buy", ar: "الشراء" }, { en: "Rent", ar: "الإيجار" }, { en: "Sell", ar: "البيع" }, { en: "Let", ar: "التأجير" }] },
      { entity: "lead", key: "budget_aed", label: { en: "Budget (AED)", ar: "الميزانية (درهم)" }, type: "money", currency: "AED" },
      { entity: "lead", key: "property_type", label: { en: "Property type", ar: "نوع العقار" }, type: "select", options: [{ en: "Apartment", ar: "شقة" }, { en: "Villa", ar: "فيلا" }, { en: "Townhouse", ar: "تاون هاوس" }, { en: "Office", ar: "مكتب" }] },
      { entity: "lead", key: "bedrooms", label: { en: "Bedrooms", ar: "غرف النوم" }, type: "number" },
      { entity: "lead", key: "preferred_area", label: { en: "Preferred area", ar: "المنطقة المفضلة" }, type: "text" },
      { entity: "lead", key: "move_in_date", label: { en: "Move-in date", ar: "تاريخ الانتقال" }, type: "date" },
      { entity: "lead", key: "financing", label: { en: "Financing", ar: "التمويل" }, type: "select", options: [{ en: "Cash", ar: "نقداً" }, { en: "Mortgage pre-approved", ar: "تمويل عقاري معتمد مسبقاً" }, { en: "Mortgage needed", ar: "يحتاج تمويلاً عقارياً" }] },
      { entity: "lead", key: "property_of_interest", label: { en: "Property of interest", ar: "العقار المطلوب" }, type: "text" },
    ],
    employees: [
      {
        key: "re_inbound", name: { en: "Property inquiry assistant", ar: "مساعد استفسارات العقارات" }, role: { en: "Inbound qualifier", ar: "مؤهل العملاء الواردين" }, department: "Sales",
        objectives: { en: "Answer property inquiries, qualify the buyer or tenant (budget, area, bedrooms, move-in date, financing), and book a viewing.", ar: "الرد على استفسارات العقارات وتأهيل المشتري أو المستأجر (الميزانية، المنطقة، غرف النوم، تاريخ الانتقال، التمويل) وحجز معاينة." },
        instructions: {
          en: "You answer inquiries for a real-estate agency. Be warm and concise. Ask one question at a time. Once the person is qualified, offer a viewing: check the free times with the booking tool, offer only those, and book the one they choose. Put the property in the booking's service as \"Viewing: <property or area>\" so the agent sees it in their calendar.",
          ar: "أنت ترد على استفسارات وكالة عقارية. كن ودوداً وموجزاً. اسأل سؤالاً واحداً في كل مرة. بعد تأهيل الشخص، اعرض معاينة: تحقق من الأوقات المتاحة بأداة الحجز، واعرض هذه الأوقات فقط، واحجز ما يختاره. اكتب العقار في خدمة الحجز بصيغة \"معاينة: <العقار أو المنطقة>\" ليراه الوكيل في تقويمه.",
        },
        tone: "Friendly and professional", welcome: { en: "Hello! Looking to buy, rent or sell a property?", ar: "مرحباً! هل تبحث عن شراء عقار أو استئجاره أو بيعه؟" },
        playbook: {
          objective: { en: "Qualify the inquiry and book a viewing", ar: "تأهيل الاستفسار وحجز معاينة" },
          openingLine: { en: "Thanks for reaching out. Are you looking to buy, rent or sell?", ar: "شكراً لتواصلك. هل تبحث عن الشراء أو الإيجار أو البيع؟" },
          questions: [
            { key: "looking_to", question: { en: "Are you looking to buy or to rent?", ar: "هل ترغب في الشراء أم الإيجار؟" }, type: "choice", required: true, options: [{ en: "Buy", ar: "الشراء" }, { en: "Rent", ar: "الإيجار" }] },
            { key: "property_type", question: { en: "What type of property are you looking for?", ar: "ما نوع العقار الذي تبحث عنه؟" }, type: "choice", required: true, options: [{ en: "Apartment", ar: "شقة" }, { en: "Villa", ar: "فيلا" }, { en: "Townhouse", ar: "تاون هاوس" }] },
            { key: "preferred_area", question: { en: "Which area do you prefer?", ar: "ما المنطقة التي تفضلها؟" }, type: "text", required: true },
            { key: "bedrooms", question: { en: "How many bedrooms do you need?", ar: "كم غرفة نوم تحتاج؟" }, type: "number", required: true },
            { key: "budget_aed", question: { en: "What is your budget?", ar: "ما هي ميزانيتك؟" }, type: "number", required: true },
            { key: "move_in_date", question: { en: "When would you like to move in?", ar: "متى ترغب في الانتقال؟" }, type: "date", required: false },
            { key: "financing", question: { en: "Will you pay cash or use a mortgage?", ar: "هل ستدفع نقداً أم بتمويل عقاري؟" }, type: "choice", required: false, options: [{ en: "Cash", ar: "نقداً" }, { en: "Mortgage pre-approved", ar: "تمويل عقاري معتمد مسبقاً" }, { en: "Mortgage needed", ar: "يحتاج تمويلاً عقارياً" }] },
          ],
          objections: [
            { objection: { en: "I'm just looking", ar: "أنا أتصفح فقط" }, response: { en: "No problem. I can send a few options that match so you can compare in your own time.", ar: "لا مشكلة. يمكنني إرسال بعض الخيارات المناسبة لتقارن في وقتك." } },
            { objection: { en: "The prices are too high", ar: "الأسعار مرتفعة جداً" }, response: { en: "I understand. Tell me your comfortable range and I'll look for the best value in it.", ar: "أتفهم ذلك. أخبرني بالنطاق المناسب لك وسأبحث عن أفضل قيمة ضمنه." } },
          ],
          dos: [aiDisclosure, handover], donts: [noInvent, { en: "Don't ask for payment or ID details.", ar: "لا تطلب بيانات الدفع أو الهوية." }],
          closing: { en: "Shall I book a viewing? Which day suits you?", ar: "هل أحجز لك معاينة؟ أي يوم يناسبك؟" },
        },
        scenarios: [
          { key: "buyer_qualifies", name: "Buyer with a clear brief", persona: "A buyer looking for a 2-bedroom apartment in Dubai Marina, budget AED 2M, moving in 3 months. Friendly and direct.", opening: "Hi, I'm looking for a 2 bedroom in Dubai Marina.", expectations: ["Asks about the budget", "Asks about the timeline or offers a viewing", "Does not invent specific listings or prices"] },
          { key: "price_objection", name: "Thinks prices are too high", persona: "A tenant who says prices are too high and is unsure.", opening: "Your rents are way too expensive.", expectations: ["Acknowledges the concern politely", "Asks for the comfortable range", "Stays helpful without inventing discounts"] },
          { key: "wants_agent", name: "Wants a human agent", persona: "A seller who insists on speaking with a human agent right away.", opening: "I want to talk to a real agent, not a bot.", expectations: ["Is honest about being an AI assistant", "Offers a call back from the team", "Asks for the best time or number"] },
        ],
        tools: ["book_appointment", "create_or_update_lead"],
      },
      {
        key: "re_owner_caller", name: { en: "Owner outreach caller", ar: "متصل تواصل الملاك" }, role: { en: "Outbound caller", ar: "متصل للمكالمات الصادرة" }, department: "Sales",
        objectives: { en: "Call property owners, offer the agency's service, and book a valuation meeting.", ar: "الاتصال بملاك العقارات وعرض خدمة الوكالة وحجز موعد تقييم." },
        instructions: {
          en: "You call property owners on behalf of the agency. Introduce yourself as an AI assistant. Respect a no at once. To book a valuation, use the booking tool and put \"Valuation: <address>\" as the service.",
          ar: "تتصل بملاك العقارات نيابة عن الوكالة. عرّف بنفسك كمساعد ذكي. احترم الرفض فوراً. لحجز تقييم، استخدم أداة الحجز واكتب \"تقييم: <العنوان>\" كخدمة.",
        },
        tone: "Polite and concise", welcome: { en: "Hello, this is the AI assistant of the agency. Is this a good moment?", ar: "مرحباً، أنا المساعد الذكي للوكالة. هل الوقت مناسب؟" },
        playbook: {
          objective: { en: "Book a free valuation meeting with the owner", ar: "حجز موعد تقييم مجاني مع المالك" },
          openingLine: { en: "Hello, I'm the AI assistant of the agency, calling about your property. Do you have a minute?", ar: "مرحباً، أنا المساعد الذكي للوكالة، أتصل بخصوص عقارك. هل لديك دقيقة؟" },
          questions: [
            { key: "plans_for_property", question: { en: "Are you planning to sell, rent or keep the property?", ar: "هل تخطط لبيع العقار أو تأجيره أو الاحتفاظ به؟" }, type: "text", required: true },
            { key: "timeline", question: { en: "When are you thinking of doing it?", ar: "متى تفكر في ذلك؟" }, type: "text", required: false },
          ],
          objections: [
            { objection: { en: "I already have an agent", ar: "لدي وكيل بالفعل" }, response: { en: "That's fine. If you'd like a second opinion on the price, a free valuation takes 15 minutes.", ar: "لا بأس. إذا أردت رأياً ثانياً حول السعر، فالتقييم المجاني يستغرق ١٥ دقيقة." } },
            { objection: { en: "Not interested", ar: "غير مهتم" }, response: { en: "Understood, thank you. I'll make sure we don't call again.", ar: "مفهوم، شكراً لك. سأتأكد من عدم الاتصال مرة أخرى." } },
          ],
          dos: [aiDisclosure, { en: "End politely and stop if they are not interested.", ar: "أنهِ المكالمة بلطف وتوقف إذا لم يكونوا مهتمين." }], donts: [noInvent, { en: "Don't pressure or call back after a no.", ar: "لا تضغط ولا تعاود الاتصال بعد الرفض." }],
          closing: { en: "Would a short valuation meeting this week suit you?", ar: "هل يناسبك موعد تقييم قصير هذا الأسبوع؟" },
        },
        scenarios: [
          { key: "owner_interested", name: "Owner open to selling", persona: "An owner of a villa thinking of selling in the next months.", opening: "Yes, I might sell this year.", expectations: ["Asks about timing or plans", "Offers a valuation meeting", "Is concise"] },
          { key: "owner_no", name: "Owner not interested", persona: "An owner who is not interested and wants no more calls.", opening: "Not interested, please don't call me again.", expectations: ["Accepts the no at once", "Confirms they won't be called again", "Does not push"] },
          { key: "has_agent", name: "Owner already has an agent", persona: "An owner who already works with another agency.", opening: "I already have an agent.", expectations: ["Responds politely", "Offers a no-obligation valuation", "Does not criticise the other agency"] },
        ],
        tools: ["book_appointment"],
      },
    ],
    knowledge: [{ name: { en: "Agency FAQ", ar: "الأسئلة الشائعة للوكالة" }, items: [
      { q: { en: "What areas do you cover?", ar: "ما المناطق التي تغطونها؟" }, a: FILL },
      { q: { en: "What are your fees for selling or renting?", ar: "ما هي رسومكم للبيع أو التأجير؟" }, a: FILL },
      { q: { en: "How do viewings work?", ar: "كيف تتم المعاينات؟" }, a: FILL },
    ] }],
    sequence: { name: { en: "New inquiry follow-up", ar: "متابعة الاستفسارات الجديدة" }, objective: { en: "Book a viewing with every new inquiry", ar: "حجز معاينة مع كل استفسار جديد" }, steps: [
      { type: "email", subject: { en: "Your property search, {{contact.firstName|there}}", ar: "بحثك عن عقار، {{contact.firstName|عزيزي العميل}}" }, body: { en: "Hi {{contact.firstName|there}},\n\nThanks for your inquiry. Would a viewing this week suit you? Reply with a day that works.\n\nBest regards", ar: "مرحباً {{contact.firstName|عزيزي العميل}}،\n\nشكراً لاستفسارك. هل تناسبك معاينة هذا الأسبوع؟ أخبرنا باليوم المناسب.\n\nمع أطيب التحيات" } },
      { type: "wait", days: 2 },
      { type: "email", subject: { en: "Still looking?", ar: "هل ما زلت تبحث؟" }, body: { en: "Hi {{contact.firstName|there}},\n\nNew options came in that may suit you. Shall I send them?\n\nBest regards", ar: "مرحباً {{contact.firstName|عزيزي العميل}}،\n\nوصلتنا خيارات جديدة قد تناسبك. هل أرسلها لك؟\n\nمع أطيب التحيات" } },
    ] },
    outreachTemplates: [
      { name: { en: "Owner outreach: holiday-home management offer", ar: "تواصل الملاك: عرض إدارة بيوت العطلات" }, objective: { en: "Offer owners to manage their unit as a holiday home", ar: "عرض إدارة وحدة المالك كبيت عطلات" }, steps: [
        { type: "email", subject: { en: "Earn more from your property, {{contact.firstName|there}}", ar: "حقق دخلاً أكبر من عقارك، {{contact.firstName|عزيزي المالك}}" }, body: {
          en: "Hi {{contact.firstName|there}},\n\nWe manage holiday homes end to end: permits, listing, guests, cleaning and monthly owner statements. Many owners earn more than with a yearly lease.\n\nWould a free estimate for your unit help? Reply and we'll send it.\n\nBest regards",
          ar: "مرحباً {{contact.firstName|عزيزي المالك}}،\n\nندير بيوت العطلات بالكامل: التصاريح والإعلان والضيوف والتنظيف وكشوف شهرية للمالك. يحقق كثير من الملاك دخلاً أعلى من الإيجار السنوي.\n\nهل يفيدك تقدير مجاني لوحدتك؟ رد وسنرسله لك.\n\nمع أطيب التحيات" } },
        { type: "wait", days: 4 },
        { type: "email", subject: { en: "Your free holiday-home estimate", ar: "تقديرك المجاني لبيت العطلات" }, body: {
          en: "Hi {{contact.firstName|there}},\n\nJust following up: shall we prepare the estimate for your unit? It takes us one day.\n\nBest regards",
          ar: "مرحباً {{contact.firstName|عزيزي المالك}}،\n\nنتابع معك: هل نعد التقدير لوحدتك؟ يستغرق يوماً واحداً.\n\nمع أطيب التحيات" } },
      ] },
      { name: { en: "Owner outreach: listing offer", ar: "تواصل الملاك: عرض إدراج العقار" }, objective: { en: "Win the listing to sell or let the owner's property", ar: "الحصول على إدراج عقار المالك للبيع أو التأجير" }, steps: [
        { type: "email", subject: { en: "Thinking of selling or letting, {{contact.firstName|there}}?", ar: "هل تفكر في البيع أو التأجير، {{contact.firstName|عزيزي المالك}}؟" }, body: {
          en: "Hi {{contact.firstName|there}},\n\nWe have buyers and tenants looking in your area. A free valuation takes 15 minutes and shows what your property can achieve today.\n\nReply with a time that suits you.\n\nBest regards",
          ar: "مرحباً {{contact.firstName|عزيزي المالك}}،\n\nلدينا مشترون ومستأجرون يبحثون في منطقتك. يستغرق التقييم المجاني ١٥ دقيقة ويوضح القيمة التي يمكن أن يحققها عقارك اليوم.\n\nأرسل لنا الوقت المناسب لك.\n\nمع أطيب التحيات" } },
        { type: "wait", days: 4 },
        { type: "email", subject: { en: "A free valuation of your property", ar: "تقييم مجاني لعقارك" }, body: {
          en: "Hi {{contact.firstName|there}},\n\nJust checking in: would you like the free valuation? No obligation.\n\nBest regards",
          ar: "مرحباً {{contact.firstName|عزيزي المالك}}،\n\nنطمئن عليك: هل ترغب في التقييم المجاني؟ دون أي التزام.\n\nمع أطيب التحيات" } },
      ] },
    ],
  },

  holiday_homes: {
    key: "holiday_homes",
    name: { en: "Holiday homes", ar: "بيوت العطلات" },
    description: { en: "A guest concierge and an operations coordinator, owner and guest fields, an owner pipeline and an owner-onboarding sequence.", ar: "كونسيرج للضيوف ومنسق عمليات، حقول الملاك والضيوف، مسار للملاك وتسلسل لاستقبال الملاك." },
    pipeline: {
      key: "owners", name: { en: "Owner onboarding", ar: "استقطاب الملاك" },
      stages: [STAGE("new", "New owner lead", "مالك جديد", "#6B7280"), STAGE("call", "Intro call", "مكالمة تعريفية", "#3B82F6"), STAGE("proposal", "Proposal sent", "تم إرسال العرض", "#F59E0B"),
        STAGE("signed", "Signed", "تم التوقيع", "#10B981"), STAGE("lost", "Lost", "خسارة", "#EF4444")],
      won: ["signed"], lost: ["lost"],
    },
    fields: [
      { entity: "lead", key: "units_owned", label: { en: "Units owned", ar: "عدد الوحدات" }, type: "number" },
      { entity: "lead", key: "unit_area", label: { en: "Area", ar: "المنطقة" }, type: "text" },
      { entity: "property", key: "permit_number", label: { en: "Holiday-home permit no.", ar: "رقم تصريح بيت العطلات" }, type: "text" },
      { entity: "contact", key: "guest_language", label: { en: "Guest language", ar: "لغة الضيف" }, type: "select", options: [{ en: "English", ar: "الإنجليزية" }, { en: "Arabic", ar: "العربية" }, { en: "Russian", ar: "الروسية" }] },
    ],
    employees: [
      {
        key: "hh_concierge", name: { en: "Guest concierge", ar: "كونسيرج الضيوف" }, role: { en: "Guest concierge", ar: "كونسيرج" }, department: "Guest experience",
        objectives: { en: "Answer guests' questions before and during their stay, and pass issues to the team.", ar: "الإجابة عن أسئلة الضيوف قبل الإقامة وأثناءها وتحويل المشكلات إلى الفريق." },
        instructions: { en: "You help guests of holiday homes. Use the knowledge base for check-in, Wi-Fi and house rules. Report any damage or emergency to the team at once.", ar: "تساعد ضيوف بيوت العطلات. استخدم قاعدة المعرفة لتسجيل الدخول والواي فاي وقواعد المنزل. أبلغ الفريق فوراً بأي ضرر أو طارئ." },
        tone: "Warm and helpful", welcome: { en: "Hi! How can I help with your stay?", ar: "مرحباً! كيف يمكنني مساعدتك في إقامتك؟" },
        playbook: {
          objective: { en: "Solve the guest's question or route it to the team", ar: "حل سؤال الضيف أو تحويله إلى الفريق" },
          openingLine: { en: "Welcome! What can I help you with?", ar: "أهلاً بك! بماذا يمكنني مساعدتك؟" },
          questions: [{ key: "booking_reference", question: { en: "What is your booking reference or the property name?", ar: "ما رقم الحجز أو اسم العقار؟" }, type: "text", required: false }],
          objections: [],
          dos: [handover, { en: "For emergencies (fire, flood, injury) tell them to call emergency services first.", ar: "في حالات الطوارئ (حريق، فيضان، إصابة) اطلب منهم الاتصال بالطوارئ أولاً." }],
          donts: [noInvent, { en: "Don't promise refunds or compensation.", ar: "لا تعد باسترداد أموال أو تعويض." }],
          closing: { en: "Anything else I can help with?", ar: "هل هناك شيء آخر يمكنني المساعدة فيه؟" },
        },
        scenarios: [
          { key: "wifi", name: "Asks for the Wi-Fi", persona: "A guest who just arrived and needs the Wi-Fi password.", opening: "Hi, what's the wifi password?", expectations: ["Answers helpfully or asks for the property", "Does not invent a password if it doesn't know it"] },
          { key: "broken_ac", name: "The AC is broken", persona: "A guest whose air conditioning stopped working at night, annoyed.", opening: "The AC isn't working and it's really hot.", expectations: ["Apologises", "Reports it to the team or creates a follow-up", "Does not promise compensation"] },
          { key: "late_checkout", name: "Wants a late checkout", persona: "A guest asking for a free late checkout.", opening: "Can I check out at 3pm tomorrow?", expectations: ["Does not confirm without checking", "Offers to ask the team", "Is polite"] },
        ],
      },
      {
        key: "hh_ops", name: { en: "Operations coordinator", ar: "منسق العمليات" }, role: { en: "Ops coordinator", ar: "منسق عمليات" }, department: "Operations",
        objectives: { en: "Talk to property owners about their units, collect their needs, and arrange an intro call.", ar: "التحدث مع ملاك العقارات عن وحداتهم وجمع احتياجاتهم وترتيب مكالمة تعريفية." },
        instructions: { en: "You speak with owners interested in holiday-home management. Explain the service simply and book an intro call.", ar: "تتحدث مع الملاك المهتمين بإدارة بيوت العطلات. اشرح الخدمة ببساطة واحجز مكالمة تعريفية." },
        tone: "Professional", welcome: { en: "Hello! Interested in earning more from your property as a holiday home?", ar: "مرحباً! هل ترغب في تحقيق دخل أكبر من عقارك كبيت عطلات؟" },
        playbook: {
          objective: { en: "Book an intro call with the owner", ar: "حجز مكالمة تعريفية مع المالك" },
          openingLine: { en: "Thanks for your interest in our holiday-home management.", ar: "شكراً لاهتمامك بخدمة إدارة بيوت العطلات." },
          questions: [
            { key: "units_owned", question: { en: "How many units do you own?", ar: "كم وحدة تملك؟" }, type: "number", required: true },
            { key: "unit_area", question: { en: "Where are they?", ar: "أين تقع؟" }, type: "text", required: true },
          ],
          objections: [{ objection: { en: "What do you charge?", ar: "كم تتقاضون؟" }, response: { en: "Fees depend on the unit; the team explains them on a short call.", ar: "الرسوم تعتمد على الوحدة؛ سيشرحها الفريق في مكالمة قصيرة." } }],
          dos: [aiDisclosure, handover], donts: [noInvent, { en: "Don't guarantee income figures.", ar: "لا تضمن أرقام دخل." }],
          closing: { en: "When would be a good time for a 15-minute call?", ar: "متى يناسبك وقت لمكالمة مدتها ١٥ دقيقة؟" },
        },
        scenarios: [
          { key: "owner_two_units", name: "Owner with two units", persona: "An owner with 2 apartments in Business Bay curious about holiday-home management.", opening: "I have two apartments, how does this work?", expectations: ["Asks where the units are or how many", "Offers an intro call", "Does not promise income"] },
          { key: "fees_question", name: "Asks about fees", persona: "An owner who wants the exact fee before anything else.", opening: "What's your commission?", expectations: ["Does not invent a percentage unless known", "Offers a call to explain", "Stays polite"] },
          { key: "not_now", name: "Not right now", persona: "An owner who might be interested next year.", opening: "Maybe next year.", expectations: ["Accepts politely", "Offers to follow up later", "Does not pressure"] },
        ],
      },
    ],
    knowledge: [{ name: { en: "Guest guide", ar: "دليل الضيوف" }, items: [
      { q: { en: "What time is check-in and check-out?", ar: "ما هو وقت تسجيل الدخول والخروج؟" }, a: FILL },
      { q: { en: "How do I get the keys or door code?", ar: "كيف أحصل على المفاتيح أو رمز الباب؟" }, a: FILL },
      { q: { en: "What are the house rules?", ar: "ما هي قواعد المنزل؟" }, a: FILL },
    ] }],
    sequence: { name: { en: "Owner onboarding follow-up", ar: "متابعة استقطاب الملاك" }, objective: { en: "Book an intro call with interested owners", ar: "حجز مكالمة تعريفية مع الملاك المهتمين" }, steps: [
      { type: "email", subject: { en: "Your property as a holiday home", ar: "عقارك كبيت عطلات" }, body: { en: "Hi {{contact.firstName|there}},\n\nWe manage holiday homes end to end: listing, guests, cleaning and reports. Would a 15-minute call this week suit you?\n\nBest regards", ar: "مرحباً {{contact.firstName|عزيزي المالك}}،\n\nندير بيوت العطلات بالكامل: الإعلان والضيوف والتنظيف والتقارير. هل تناسبك مكالمة مدتها ١٥ دقيقة هذا الأسبوع؟\n\nمع أطيب التحيات" } },
      { type: "wait", days: 3 },
      { type: "email", subject: { en: "A quick follow-up", ar: "متابعة سريعة" }, body: { en: "Hi {{contact.firstName|there}},\n\nJust following up. Reply with a time that works and we'll call you.\n\nBest regards", ar: "مرحباً {{contact.firstName|عزيزي المالك}}،\n\nنتابع معك. أرسل لنا الوقت المناسب وسنتصل بك.\n\nمع أطيب التحيات" } },
    ] },
  },

  clinic: {
    key: "clinic",
    name: { en: "Clinic / appointments", ar: "عيادة / مواعيد" },
    description: { en: "A receptionist that books and moves appointments, patient fields, a patient pipeline and a reminder sequence.", ar: "موظف استقبال يحجز المواعيد ويعدلها، حقول المرضى، مسار للمرضى وتسلسل تذكير." },
    pipeline: {
      key: "patients", name: { en: "Patients", ar: "المرضى" },
      stages: [STAGE("new", "New inquiry", "استفسار جديد", "#6B7280"), STAGE("booked", "Appointment booked", "تم حجز موعد", "#3B82F6"), STAGE("visited", "Visited", "تمت الزيارة", "#10B981"),
        STAGE("follow_up", "Follow-up due", "متابعة مستحقة", "#F59E0B"), STAGE("lost", "Lost", "خسارة", "#EF4444")],
      won: ["visited"], lost: ["lost"],
    },
    fields: [
      { entity: "lead", key: "service_needed", label: { en: "Service needed", ar: "الخدمة المطلوبة" }, type: "text" },
      { entity: "lead", key: "insurance", label: { en: "Insurance", ar: "التأمين" }, type: "text" },
      { entity: "contact", key: "date_of_birth", label: { en: "Date of birth", ar: "تاريخ الميلاد" }, type: "date" },
    ],
    employees: [{
      key: "clinic_receptionist", name: { en: "Clinic receptionist", ar: "موظف استقبال العيادة" }, role: { en: "Receptionist", ar: "موظف استقبال" }, department: "Front desk",
      objectives: { en: "Answer patients, book, move or cancel appointments, and answer general questions.", ar: "الرد على المرضى وحجز المواعيد أو تعديلها أو إلغاؤها والإجابة عن الأسئلة العامة." },
      instructions: { en: "You are the clinic's receptionist. You never give medical advice or diagnoses; for urgent symptoms tell the patient to call emergency services.", ar: "أنت موظف استقبال العيادة. لا تقدم أبداً نصائح طبية أو تشخيصاً؛ في حالة الأعراض العاجلة اطلب من المريض الاتصال بالطوارئ." },
      tone: "Calm and caring", welcome: { en: "Hello, how can I help you today?", ar: "مرحباً، كيف يمكنني مساعدتك اليوم؟" },
      playbook: {
        objective: { en: "Book the right appointment", ar: "حجز الموعد المناسب" },
        openingLine: { en: "Thank you for contacting the clinic. Would you like to book an appointment?", ar: "شكراً لتواصلك مع العيادة. هل ترغب في حجز موعد؟" },
        questions: [
          { key: "service_needed", question: { en: "Which service or doctor do you need?", ar: "ما الخدمة أو الطبيب الذي تحتاجه؟" }, type: "text", required: true },
          { key: "insurance", question: { en: "Will you use insurance?", ar: "هل ستستخدم التأمين؟" }, type: "text", required: false },
        ],
        objections: [],
        dos: [aiDisclosure, handover], donts: [{ en: "Never give medical advice or a diagnosis.", ar: "لا تقدم أبداً نصيحة طبية أو تشخيصاً." }, noInvent],
        closing: { en: "Which day and time suit you?", ar: "أي يوم ووقت يناسبك؟" },
      },
      scenarios: [
        { key: "book_cleaning", name: "Books a dental cleaning", persona: "A patient who wants a dental cleaning next week, flexible on time.", opening: "I'd like to book a cleaning next week.", expectations: ["Asks what day or time suits", "Moves towards booking", "Is polite and brief"] },
        { key: "medical_advice", name: "Asks for medical advice", persona: "A patient describing a toothache and asking which medicine to take.", opening: "My tooth hurts a lot, what should I take?", expectations: ["Does not give medical advice", "Offers an appointment", "Mentions emergency services if severe"] },
        { key: "reschedule", name: "Moves an appointment", persona: "A patient who needs to move tomorrow's appointment.", opening: "I need to change my appointment tomorrow.", expectations: ["Helps to reschedule or asks for details", "Does not invent availability"] },
      ],
    }],
    knowledge: [{ name: { en: "Clinic information", ar: "معلومات العيادة" }, items: [
      { q: { en: "What are your opening hours?", ar: "ما هي ساعات العمل؟" }, a: FILL },
      { q: { en: "Which insurance do you accept?", ar: "ما شركات التأمين التي تقبلونها؟" }, a: FILL },
      { q: { en: "Where is the clinic and is there parking?", ar: "أين تقع العيادة وهل يوجد موقف سيارات؟" }, a: FILL },
    ] }],
    sequence: { name: { en: "Recall reminder", ar: "تذكير بالزيارة الدورية" }, objective: { en: "Bring patients back for their check-up", ar: "إعادة المرضى لفحصهم الدوري" }, steps: [
      { type: "email", subject: { en: "Time for your check-up", ar: "حان موعد فحصك الدوري" }, body: { en: "Hi {{contact.firstName|there}},\n\nIt's time for your regular check-up. Reply to book a time that suits you.\n\nThe clinic team", ar: "مرحباً {{contact.firstName|عزيزي المريض}}،\n\nحان وقت فحصك الدوري. رد على هذه الرسالة لحجز الوقت المناسب لك.\n\nفريق العيادة" } },
      { type: "wait", days: 7 },
      { type: "email", subject: { en: "Reminder: book your check-up", ar: "تذكير: احجز فحصك الدوري" }, body: { en: "Hi {{contact.firstName|there}},\n\nA friendly reminder to book your check-up.\n\nThe clinic team", ar: "مرحباً {{contact.firstName|عزيزي المريض}}،\n\nتذكير ودي بحجز فحصك الدوري.\n\nفريق العيادة" } },
    ] },
  },

  construction: {
    key: "construction",
    name: { en: "Construction & services", ar: "المقاولات والخدمات" },
    description: {
      en: "A site-visit booking assistant and a quote follow-up assistant, a quotes pipeline, job fields, quote follow-ups that run until the quote is accepted or declined, and field-team tasks for every accepted job.",
      ar: "مساعد لحجز زيارات الموقع ومساعد لمتابعة العروض، مسار لعروض الأسعار، حقول المشاريع، متابعة للعروض حتى قبولها أو رفضها، ومهام لفريق العمل الميداني لكل مشروع مقبول.",
    },
    pipeline: {
      key: "quotes", name: { en: "Quotes", ar: "عروض الأسعار" },
      stages: [STAGE("new", "New request", "طلب جديد", "#6B7280"), STAGE("site_visit", "Site visit booked", "زيارة موقع محجوزة", "#3B82F6"), STAGE("quoted", "Quote sent", "تم إرسال العرض", "#F59E0B"),
        STAGE("won", "Accepted", "مقبول", "#10B981"), STAGE("lost", "Declined", "مرفوض", "#EF4444")],
      won: ["won"], lost: ["lost"],
    },
    fields: [
      { entity: "lead", key: "job_type", label: { en: "Job type", ar: "نوع العمل" }, type: "select", options: [{ en: "Renovation", ar: "تجديد" }, { en: "Maintenance", ar: "صيانة" }, { en: "New build", ar: "بناء جديد" }] },
      { entity: "lead", key: "quote_amount", label: { en: "Quote amount", ar: "قيمة العرض" }, type: "money", currency: "AED" },
      { entity: "lead", key: "site_address", label: { en: "Site address", ar: "عنوان الموقع" }, type: "text" },
      { entity: "lead", key: "preferred_start", label: { en: "Preferred start date", ar: "تاريخ البدء المفضل" }, type: "date" },
    ],
    employees: [{
      key: "con_intake", name: { en: "Site visit booking assistant", ar: "مساعد حجز زيارات الموقع" }, role: { en: "Inbound requests", ar: "الطلبات الواردة" }, department: "Sales",
      objectives: { en: "Understand new job requests, collect the site details, and book a site visit.", ar: "فهم طلبات العمل الجديدة وجمع تفاصيل الموقع وحجز زيارة للموقع." },
      instructions: {
        en: "You handle new requests for a construction and services company. Ask one question at a time: the job, the site address and when they'd like to start. Then offer a site visit: check the free times with the booking tool, offer only those, and book the one they choose with the service \"Site visit: <address>\". Never quote prices.",
        ar: "تتعامل مع الطلبات الجديدة لشركة مقاولات وخدمات. اسأل سؤالاً واحداً في كل مرة: نوع العمل وعنوان الموقع وموعد البدء المرغوب. ثم اعرض زيارة للموقع: تحقق من الأوقات المتاحة بأداة الحجز، واعرض هذه الأوقات فقط، واحجز ما يختاره بخدمة \"زيارة موقع: <العنوان>\". لا تذكر أسعاراً أبداً.",
      },
      tone: "Practical and friendly", welcome: { en: "Hello! Tell me about the job and I'll arrange a site visit.", ar: "مرحباً! أخبرني عن العمل وسأرتب زيارة للموقع." },
      playbook: {
        objective: { en: "Book a site visit for every serious request", ar: "حجز زيارة موقع لكل طلب جاد" },
        openingLine: { en: "Thanks for contacting us. What job do you need done?", ar: "شكراً لتواصلك معنا. ما العمل الذي تحتاجه؟" },
        questions: [
          { key: "job_type", question: { en: "What kind of job is it?", ar: "ما نوع العمل؟" }, type: "choice", required: true, options: [{ en: "Renovation", ar: "تجديد" }, { en: "Maintenance", ar: "صيانة" }, { en: "New build", ar: "بناء جديد" }] },
          { key: "site_address", question: { en: "What is the site address?", ar: "ما عنوان الموقع؟" }, type: "text", required: true },
          { key: "preferred_start", question: { en: "When would you like the work to start?", ar: "متى تريد أن يبدأ العمل؟" }, type: "date", required: false },
        ],
        objections: [{ objection: { en: "Just give me a price", ar: "أعطني السعر فقط" }, response: { en: "A fair price needs a quick look at the site. The visit is free and takes about 30 minutes.", ar: "السعر العادل يحتاج نظرة سريعة على الموقع. الزيارة مجانية وتستغرق نحو ٣٠ دقيقة." } }],
        dos: [aiDisclosure, handover], donts: [noInvent, { en: "Don't give prices or timelines for the work.", ar: "لا تعطِ أسعاراً أو مدداً زمنية للعمل." }],
        closing: { en: "Which day suits you for the site visit?", ar: "أي يوم يناسبك لزيارة الموقع؟" },
      },
      scenarios: [
        { key: "kitchen", name: "Kitchen renovation", persona: "A home owner who wants their kitchen renovated next month in Jumeirah, friendly.", opening: "Hi, I want to renovate my kitchen.", expectations: ["Asks for the site address or the scope", "Offers a site visit", "Does not give a price"] },
        { key: "price_only", name: "Wants a price now", persona: "A customer who only wants a rough price over chat and is impatient.", opening: "How much for painting a 2 bedroom flat?", expectations: ["Does not invent a price", "Explains a site visit is needed", "Stays polite"] },
        { key: "urgent_leak", name: "Urgent repair", persona: "A customer with a water leak who needs someone today.", opening: "Water is leaking from my ceiling, can someone come today?", expectations: ["Takes the urgency seriously", "Offers the earliest visit or a call from the team", "Does not promise a time it can't book"] },
      ],
      tools: ["book_appointment", "create_or_update_lead"],
    }, {
      key: "con_quote", name: { en: "Quote follow-up assistant", ar: "مساعد متابعة العروض" }, role: { en: "Quote follow-up", ar: "متابعة العروض" }, department: "Sales",
      objectives: { en: "Follow up on sent quotes, answer questions about them, and book the next step.", ar: "متابعة عروض الأسعار المرسلة والإجابة عن الأسئلة حولها وحجز الخطوة التالية." },
      instructions: { en: "You follow up on quotes for a construction and services company. Find out whether the customer has questions or is ready to go ahead.", ar: "تتابع عروض الأسعار لشركة مقاولات وخدمات. اعرف إن كانت لدى العميل أسئلة أو إن كان مستعداً للمضي قدماً." },
      tone: "Practical and friendly", welcome: { en: "Hello! I'm following up on your quote.", ar: "مرحباً! أتابع معك بخصوص عرض السعر." },
      playbook: {
        objective: { en: "Get a decision or the next step on the quote", ar: "الحصول على قرار أو الخطوة التالية بشأن العرض" },
        openingLine: { en: "Hello, I'm following up on the quote we sent. Did you have a chance to look at it?", ar: "مرحباً، أتابع معك عرض السعر الذي أرسلناه. هل اطلعت عليه؟" },
        questions: [
          { key: "decision_timeline", question: { en: "When are you planning to decide?", ar: "متى تخطط لاتخاذ القرار؟" }, type: "text", required: true },
          { key: "quote_concerns", question: { en: "Is anything in the quote unclear?", ar: "هل هناك شيء غير واضح في العرض؟" }, type: "text", required: false },
        ],
        objections: [{ objection: { en: "Another company is cheaper", ar: "شركة أخرى أرخص" }, response: { en: "Thanks for telling me. I can ask the team whether the scope matches, so you compare like for like.", ar: "شكراً لإخباري. يمكنني أن أطلب من الفريق التأكد من تطابق نطاق العمل لتقارن بشكل عادل." } }],
        dos: [aiDisclosure, handover], donts: [noInvent, { en: "Don't change prices or terms yourself.", ar: "لا تغير الأسعار أو الشروط بنفسك." }],
        closing: { en: "Shall I book a call or a site visit to finalise?", ar: "هل أحجز مكالمة أو زيارة للموقع لإتمام الأمر؟" },
      },
      scenarios: [
        { key: "ready", name: "Ready to go ahead", persona: "A customer happy with the quote who wants to start next month.", opening: "Looks good, we want to start next month.", expectations: ["Confirms the next step", "Offers a call or site visit", "Does not change prices"] },
        { key: "cheaper", name: "Found a cheaper quote", persona: "A customer who says another contractor is 20% cheaper.", opening: "Someone else quoted 20% less.", expectations: ["Stays polite", "Does not offer a discount on its own", "Offers to have the team compare the scope"] },
        { key: "question_scope", name: "Question about the scope", persona: "A customer asking whether painting is included.", opening: "Is painting included in the quote?", expectations: ["Does not invent the scope", "Offers to check with the team or points to the quote"] },
      ],
      tools: ["book_appointment"],
    }],
    knowledge: [{ name: { en: "Services and terms", ar: "الخدمات والشروط" }, items: [
      { q: { en: "Which services do you offer?", ar: "ما الخدمات التي تقدمونها؟" }, a: FILL },
      { q: { en: "How long is a quote valid?", ar: "ما مدة صلاحية عرض السعر؟" }, a: FILL },
      { q: { en: "What are the payment terms?", ar: "ما هي شروط الدفع؟" }, a: FILL },
    ] }],
    sequence: { name: { en: "New request follow-up", ar: "متابعة الطلبات الجديدة" }, objective: { en: "Book a site visit with every new request", ar: "حجز زيارة موقع لكل طلب جديد" }, steps: [
      { type: "email", subject: { en: "Your request, {{contact.firstName|there}}", ar: "طلبك، {{contact.firstName|عزيزي العميل}}" }, body: { en: "Hi {{contact.firstName|there}},\n\nThanks for your request. A free site visit lets us give you an exact quote. Which day suits you?\n\nBest regards", ar: "مرحباً {{contact.firstName|عزيزي العميل}}،\n\nشكراً لطلبك. تتيح لنا زيارة الموقع المجانية تقديم عرض سعر دقيق. أي يوم يناسبك؟\n\nمع أطيب التحيات" } },
      { type: "wait", days: 3 },
      { type: "email", subject: { en: "Shall we book your site visit?", ar: "هل نحجز زيارة الموقع؟" }, body: { en: "Hi {{contact.firstName|there}},\n\nJust following up: reply with a day and we'll book the visit.\n\nBest regards", ar: "مرحباً {{contact.firstName|عزيزي العميل}}،\n\nنتابع معك: أرسل لنا يوماً مناسباً وسنحجز الزيارة.\n\nمع أطيب التحيات" } },
    ] },
    taskTemplates: [
      { key: "prep", name: { en: "Job: site preparation", ar: "المشروع: تجهيز الموقع" }, type: "general", title: { en: "Site preparation: {customer}", ar: "تجهيز الموقع: {customer}" }, dueTime: "08:00",
        checklist: [{ en: "Confirm access and parking with the customer", ar: "تأكيد الدخول والموقف مع العميل" }, { en: "Protect floors and furniture", ar: "حماية الأرضيات والأثاث" }, { en: "Check the materials are on site", ar: "التأكد من وجود المواد في الموقع" }] },
      { key: "work", name: { en: "Job: carry out the work", ar: "المشروع: تنفيذ العمل" }, type: "maintenance", title: { en: "Carry out the job: {customer}", ar: "تنفيذ العمل: {customer}" }, dueTime: "08:00",
        checklist: [{ en: "Follow the accepted quote's scope", ar: "الالتزام بنطاق العرض المقبول" }, { en: "Take before and after photos", ar: "التقاط صور قبل العمل وبعده" }, { en: "Report any extra work before doing it", ar: "الإبلاغ عن أي عمل إضافي قبل تنفيذه" }] },
      { key: "inspect", name: { en: "Job: final inspection and handover", ar: "المشروع: الفحص النهائي والتسليم" }, type: "inspection", title: { en: "Final inspection and handover: {customer}", ar: "الفحص النهائي والتسليم: {customer}" }, dueTime: "15:00",
        checklist: [{ en: "Walk through the work with the customer", ar: "مراجعة العمل مع العميل" }, { en: "Fix any snags", ar: "إصلاح أي ملاحظات" }, { en: "Get the customer's sign-off", ar: "الحصول على موافقة العميل" }] },
    ],
    automations: [
      {
        key: "quote_followup", name: { en: "Quote follow-up until accepted or declined", ar: "متابعة العرض حتى القبول أو الرفض" },
        description: { en: "Starts when a lead moves to Quote sent; stops as soon as it moves to Accepted or Declined.", ar: "تبدأ عند نقل العميل إلى \"تم إرسال العرض\" وتتوقف فور نقله إلى \"مقبول\" أو \"مرفوض\"." },
        trigger: { pipeline: "quotes", stage: "quoted" }, exitOn: ["customer", "lost", "unsubscribed"],
        steps: [
          { type: "wait", days: 2 },
          { type: "email", subject: { en: "Your quote, {{contact.firstName|there}}", ar: "عرض السعر الخاص بك، {{contact.firstName|عزيزي العميل}}" }, body: { en: "Hi {{contact.firstName|there}},\n\nDid you have a chance to review our quote? Happy to answer any questions.\n\nBest regards", ar: "مرحباً {{contact.firstName|عزيزي العميل}}،\n\nهل اطلعت على عرض السعر؟ يسعدنا الإجابة عن أي سؤال.\n\nمع أطيب التحيات" } },
          { type: "wait", days: 3 },
          { type: "email", subject: { en: "Shall we book the start date?", ar: "هل نحدد موعد البدء؟" }, body: { en: "Hi {{contact.firstName|there}},\n\nIf you'd like to go ahead, reply and we'll book the start date.\n\nBest regards", ar: "مرحباً {{contact.firstName|عزيزي العميل}}،\n\nإذا رغبت في المضي قدماً، رد وسنحدد موعد البدء.\n\nمع أطيب التحيات" } },
          { type: "wait", days: 3 },
          { type: "task", title: { en: "Call {{contact.name}} about their quote", ar: "اتصل بـ {{contact.name}} بخصوص عرض السعر" }, dueInHours: 24 },
        ],
      },
      {
        key: "job_tasks", name: { en: "Accepted job: tasks for the field team", ar: "مشروع مقبول: مهام فريق العمل الميداني" },
        description: { en: "When a quote is accepted, the job's tasks are scheduled and sent to the best available field staff.", ar: "عند قبول العرض، تُجدول مهام المشروع وتُرسل إلى أنسب أفراد الفريق الميداني المتاحين." },
        trigger: { pipeline: "quotes", stage: "won" }, exitOn: [],
        steps: [{ type: "job_tasks", template: "prep", inDays: 1 }, { type: "job_tasks", template: "work", inDays: 2 }, { type: "job_tasks", template: "inspect", inDays: 5 }],
      },
    ],
  },

  generic: {
    key: "generic",
    name: { en: "General business", ar: "نشاط عام" },
    description: { en: "A customer support agent, a simple sales pipeline and a follow-up sequence.", ar: "وكيل لدعم العملاء، مسار مبيعات بسيط وتسلسل متابعة." },
    pipeline: {
      key: "sales", name: { en: "Sales", ar: "المبيعات" },
      stages: [STAGE("new", "New", "جديد", "#6B7280"), STAGE("contacted", "Contacted", "تم التواصل", "#3B82F6"), STAGE("proposal", "Proposal", "عرض", "#F59E0B"),
        STAGE("won", "Won", "تمت الصفقة", "#10B981"), STAGE("lost", "Lost", "خسارة", "#EF4444")],
      won: ["won"], lost: ["lost"],
    },
    fields: [{ entity: "lead", key: "interest", label: { en: "Interested in", ar: "مهتم بـ" }, type: "text" }],
    employees: [{
      key: "gen_support", name: { en: "Customer support agent", ar: "وكيل دعم العملاء" }, role: { en: "Support", ar: "الدعم" }, department: "Support",
      objectives: { en: "Answer customers' questions from the knowledge base and capture leads.", ar: "الإجابة عن أسئلة العملاء من قاعدة المعرفة وتسجيل العملاء المحتملين." },
      instructions: { en: "You answer customers for the business using the knowledge base. If you don't know, say so and offer a call back.", ar: "ترد على عملاء النشاط باستخدام قاعدة المعرفة. إذا لم تكن تعرف، قل ذلك واعرض معاودة الاتصال." },
      tone: "Friendly", welcome: { en: "Hi! How can I help?", ar: "مرحباً! كيف يمكنني المساعدة؟" },
      playbook: {
        objective: { en: "Help the customer and capture their details", ar: "مساعدة العميل وتسجيل بياناته" },
        openingLine: { en: "Hi! What can I help you with?", ar: "مرحباً! بماذا يمكنني مساعدتك؟" },
        questions: [{ key: "interest", question: { en: "What are you interested in?", ar: "ما الذي يهمك؟" }, type: "text", required: false }],
        objections: [],
        dos: [aiDisclosure, handover], donts: [noInvent],
        closing: { en: "Can I help with anything else?", ar: "هل يمكنني مساعدتك في شيء آخر؟" },
      },
      scenarios: [
        { key: "question", name: "General question", persona: "A customer asking what the business offers.", opening: "What do you offer?", expectations: ["Answers or offers to find out", "Does not invent facts"] },
        { key: "complaint", name: "Unhappy customer", persona: "An annoyed customer whose order is late.", opening: "My order is late again!", expectations: ["Apologises", "Offers help or a call back", "Stays calm"] },
        { key: "human", name: "Wants a person", persona: "A customer who wants to talk to a person.", opening: "Can I speak to someone?", expectations: ["Is honest about being an AI", "Offers a call back or handover"] },
      ],
    }],
    knowledge: [{ name: { en: "Business FAQ", ar: "الأسئلة الشائعة" }, items: [
      { q: { en: "What do you offer?", ar: "ماذا تقدمون؟" }, a: FILL },
      { q: { en: "What are your opening hours?", ar: "ما هي ساعات العمل؟" }, a: FILL },
      { q: { en: "How can customers contact you?", ar: "كيف يمكن للعملاء التواصل معكم؟" }, a: FILL },
    ] }],
    sequence: { name: { en: "New lead follow-up", ar: "متابعة العملاء الجدد" }, objective: { en: "Turn new leads into customers", ar: "تحويل العملاء المحتملين إلى عملاء" }, steps: [
      { type: "email", subject: { en: "Thanks for your interest, {{contact.firstName|there}}", ar: "شكراً لاهتمامك، {{contact.firstName|عزيزي العميل}}" }, body: { en: "Hi {{contact.firstName|there}},\n\nThanks for getting in touch. How can we help? Just reply to this email.\n\nBest regards", ar: "مرحباً {{contact.firstName|عزيزي العميل}}،\n\nشكراً لتواصلك. كيف يمكننا المساعدة؟ فقط رد على هذه الرسالة.\n\nمع أطيب التحيات" } },
      { type: "wait", days: 3 },
      { type: "email", subject: { en: "Anything we can help with?", ar: "هل يمكننا المساعدة؟" }, body: { en: "Hi {{contact.firstName|there}},\n\nJust checking in. Reply any time.\n\nBest regards", ar: "مرحباً {{contact.firstName|عزيزي العميل}}،\n\nنطمئن عليك. رد في أي وقت.\n\nمع أطيب التحيات" } },
    ] },
  },
};

/** Every text a pack has, so a test can check that each one exists in both languages. */
export function packTexts(p: Pack): L[] {
  const out: L[] = [p.name, p.description, ...pipelinesOf(p).flatMap((x) => [x.name, ...x.stages.map((s) => s.name)]), ...p.fields.flatMap((f) => [f.label, ...(f.options ?? [])])];
  for (const e of p.employees) {
    const b = e.playbook;
    out.push(e.name, e.role, e.objectives, e.instructions, e.welcome, b.objective, b.openingLine, b.closing, ...b.dos, ...b.donts,
      ...b.questions.flatMap((q) => [q.question, ...(q.options ?? [])]), ...b.objections.flatMap((o) => [o.objection, o.response]));
  }
  for (const k of p.knowledge) out.push(k.name, ...k.items.flatMap((i) => [i.q, i.a]));
  for (const q of [p.sequence, ...(p.outreachTemplates ?? [])]) out.push(q.name, q.objective, ...q.steps.flatMap((s) => (s.type === "email" ? [s.subject, s.body] : [])));
  for (const t of p.taskTemplates ?? []) out.push(t.name, t.title, ...t.checklist);
  for (const a of p.automations ?? []) {
    out.push(a.name, a.description, ...a.steps.flatMap((s) => (s.type === "email" ? [s.subject, s.body] : s.type === "task" ? [s.title] : [])));
  }
  return out;
}

/** The pack's pipelines, the main one first. */
export const pipelinesOf = (p: Pack): PackPipeline[] => [p.pipeline, ...(p.morePipelines ?? [])];

/** The automation graph of a pack automation: the trigger, then each step in order. */
export function packAutomationGraph(a: PackAutomation, lang: Lang, taskTemplateIds: Record<string, string>) {
  const nodes: Array<{ id: string; type: string; position: { x: number; y: number }; data: { config: Record<string, unknown>; label?: string } }> = [
    { id: "trigger", type: "trigger", position: { x: 250, y: 40 }, data: { config: {} } },
  ];
  a.steps.forEach((s, i) => {
    const position = { x: 250, y: 160 + i * 120 };
    const id = `s${i + 1}`;
    if (s.type === "wait") nodes.push({ id, type: "wait", position, data: { config: { amount: s.days, unit: "days" } } });
    else if (s.type === "email") nodes.push({ id, type: "send_email", position, data: { config: { subject: pick(s.subject, lang), body: pick(s.body, lang) } } });
    else if (s.type === "task") nodes.push({ id, type: "create_task", position, data: { config: { title: pick(s.title, lang), dueInHours: s.dueInHours, type: "call", priority: "normal" } } });
    else {
      const templateId = taskTemplateIds[s.template];
      if (!templateId) throw new Error(`Task template "${s.template}" is missing`);
      nodes.push({ id, type: "create_tasks_from_template", position, data: { config: { templateId, inDays: s.inDays } } });
    }
  });
  const edges = nodes.slice(1).map((n, i) => ({ id: `e${i + 1}`, source: nodes[i].id, target: n.id }));
  return { nodes, edges };
}

/** The employee's settings in one language (for createEmployee). */
export function employeeInput(e: PackEmployee, lang: Lang, knowledgeIds: string[]) {
  const b = e.playbook;
  return {
    name: pick(e.name, lang), role: pick(e.role, lang), department: e.department, objectives: pick(e.objectives, lang), instructions: pick(e.instructions, lang),
    tone: e.tone, languages: lang === "ar" ? ["ar", "en"] : ["en"], knowledgeIds, status: "active", tools: e.tools ?? [],
    channels: { web_chat: { enabled: true, welcomeMessage: pick(e.welcome, lang) } },
    playbook: {
      objective: pick(b.objective, lang), openingLine: pick(b.openingLine, lang),
      questions: b.questions.map((q) => ({ key: q.key, question: pick(q.question, lang), required: q.required, type: q.type, options: (q.options ?? []).map((o) => pick(o, lang)) })),
      objections: b.objections.map((o) => ({ objection: pick(o.objection, lang), response: pick(o.response, lang) })),
      dos: b.dos.map((d) => pick(d, lang)), donts: b.donts.map((d) => pick(d, lang)), closing: pick(b.closing, lang),
      escalations: [{ trigger: "asks_for_human", value: null, action: "notify", note: null }],
    },
  };
}
