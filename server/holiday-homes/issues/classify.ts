/**
 * HHO-07: is a guest's message reporting a problem, and how urgent is it?
 *
 * Rule based on purpose: the same words always give the same result, it costs nothing per message,
 * and every rule is covered by server/tests/guest-issues.test.ts. A question ("how do I use the
 * washing machine?") is not a problem; a problem needs a fault word ("broken", "not working",
 * "leaking") unless the words are a problem on their own ("locked out", "cockroach").
 */

export const ISSUE_CATEGORIES = ["ac", "wifi", "plumbing", "electrical", "appliance", "lock_access", "cleaning", "pest", "other"] as const;
export type IssueCategory = (typeof ISSUE_CATEGORIES)[number];
export const URGENCIES = ["emergency", "same_day", "can_wait"] as const;
export type Urgency = (typeof URGENCIES)[number];

export const CATEGORY_LABEL: Record<IssueCategory, string> = {
  ac: "air conditioning / heating", wifi: "Wi-Fi", plumbing: "plumbing", electrical: "electricity", appliance: "appliance",
  lock_access: "door / access", cleaning: "cleaning", pest: "pest", other: "other",
};

export const SAFETY_LABEL: Record<string, string> = {
  gas: "gas smell", fire: "fire or smoke", electrical_hazard: "sparks or electric shock", water_leak: "water leak",
  carbon_monoxide: "carbon monoxide", injury: "someone is hurt", lockout_night: "locked out at night",
};

export type Classification =
  | { isIssue: false }
  | {
      isIssue: true;
      category: IssueCategory;
      urgency: Urgency;
      safetyFlags: string[];
      /** The appliance named in the message (e.g. "washing machine"), when it is about one. */
      appliance: string | null;
      /** Wi-Fi and AC problems get troubleshooting steps before a ticket. */
      troubleshootFirst: boolean;
    };

const SAFETY: Array<[string, RegExp]> = [
  ["gas", /\b(smell(s|ing)? (of |like )?gas|gas (leak|smell)|leaking gas)\b/],
  ["fire", /\b(on fire|fire (in|in the|started)|there'?s (a )?fire|smoke (is )?(coming|everywhere)|burning smell|smells? (of )?burning)\b/],
  ["electrical_hazard", /\b(spark(s|ing|ed)?|electric(al)? shock|got shocked|shocked me|exposed wires?)\b/],
  ["water_leak", /\b(leak(s|ing|ed)?|flood(s|ed|ing)?|burst (pipe|pipes)|pipe (burst|has burst)|water (is )?(everywhere|pouring|coming (in|through|from the ceiling)|all over))\b/],
  ["carbon_monoxide", /\b(carbon monoxide|co alarm|co detector)\b/],
  ["injury", /\b(injur(ed|y)|bleeding|broke (my|his|her) (arm|leg)|hurt (myself|himself|herself)|fell (down|over))\b/],
];

/** A fault, failure or complaint. */
const PROBLEM = new RegExp([
  "\\b(is|are|was|has|have|got|seems?)( been)? (broken|faulty|dead|stuck|jammed|blocked|clogged)",
  "\\bbroken\\b", "\\bbroke\\b", "\\bstopped\\b", "\\bout of order\\b", "\\bfaulty\\b", "\\bmalfunction",
  "\\b(not|isn'?t|aren'?t|doesn'?t|don'?t|didn'?t|won'?t|can'?t|cannot|couldn'?t|never|no longer)( be)? (work|working|turn|turning|start|starting|open|opening|close|closing|connect|connecting|cool|cooling|heat|heating|drain|draining|flush|flushing|lock|locking|unlock|charging|spin|spinning|load|loading|accept|accepting)",
  "\\bnot (working|cold|hot|warm|cool)\\b", "\\bkeeps? (beeping|stopping|turning off|dropping|disconnecting|tripping|leaking)",
  "\\b(error|fault) (code|message|light)\\b", "\\bshows? (an )?error\\b", "\\b(no|without) (hot water|water|power|electricity|internet|signal|connection|lights?)\\b",
  "\\btoo (hot|cold|warm|slow|weak|loud)\\b", "\\bvery (slow|weak)\\b", "\\bproblem\\b", "\\bissue\\b",
  "\\bleak", "\\bdripping\\b", "\\boverflow", "\\bsmells?\\b", "\\bstinks?\\b", "\\bmaking (a )?(loud |strange |weird )?noise",
].join("|"));

const LOCKOUT = /\b(locked out|lock(ed)? ourselves out|can'?t get in|cannot get in|can'?t (get|open) (into |the )?(the )?(door|apartment|villa|house|flat)|door (won'?t|will not|doesn'?t) open|lost (the |my |our )?keys?|keys? (is |are )?(lost|missing)|left (the |my |our )?keys? inside)\b/;

const APPLIANCES = [
  "washing machine", "washer", "tumble dryer", "dryer", "dishwasher", "fridge", "refrigerator", "freezer", "oven", "stove", "cooker", "hob",
  "microwave", "kettle", "coffee machine", "coffee maker", "toaster", "tv", "television", "iron", "vacuum", "hair dryer", "extractor", "water dispenser",
];
const URGENT_APPLIANCES = new Set(["fridge", "refrigerator", "freezer"]);

// Subjects per category, most specific first (a named appliance beats "water", "power" …).
const SUBJECTS: Array<[IssueCategory, RegExp, RegExp | null]> = [
  // [category, subject, words that are a problem by themselves]
  ["lock_access", /\b(lock ?box|key ?(box|safe)|smart ?lock|door (code|lock)|access code|keypad|keys?|locked out|front door|gate (code)?)\b/, LOCKOUT],
  ["pest", /\b(cockroach(es)?|roach(es)?|bed ?bugs?|ants|mice|mouse|rats?|insects|bugs|termites|fleas|mosquito(es)?)\b/, /\b(cockroach(es)?|roach(es)?|bed ?bugs?|ants|mice|mouse|rats?|termites|fleas)\b/],
  ["wifi", /\b(wi-?fi|wireless|internet|router|modem|network|no signal|wlan)\b/, null],
  ["ac", /\b(a\/?c|air ?con(dition(ing|er))?|aircon|cooling|heating|heater|thermostat|radiator|too (hot|cold)|freezing)\b/, /\btoo (hot|cold) in (the |my )?(room|apartment|villa|house|flat|bedroom)\b/],
  ["plumbing", /\b(toilet|loo|shower|sink|tap|faucet|drain|pipes?|plumbing|hot water|no water|water heater|boiler|geyser|flush|bath(tub)?|water pressure|water)\b/, /\b(no (hot )?water|toilet (is )?(blocked|clogged|overflowing)|blocked (toilet|drain|sink)|clogged (toilet|drain|sink)|leak(s|ing)?|burst pipe)\b/],
  ["electrical", /\b(power|electricity|socket|outlet|plug|fuse|breaker|lights?|bulbs?|light switch|switch(es)?)\b/, /\b(no (power|electricity)|power (cut|outage|is out|went out)|blackout|outage|lights? (went|are|is) out|tripped)\b/],
  ["cleaning", /\b(dirty|not clean|unclean|filthy|stain(s|ed)?|dust(y)?|hair (in|on)|trash|garbage|rubbish|towels?|sheets?|bed ?linen|mould|mold)\b/, /\b(dirty|not clean|unclean|filthy|stain(s|ed)?|dusty|mould|mold|hair (in|on) the)\b/],
];

function normalize(text: string) {
  return ` ${String(text ?? "").toLowerCase().replace(/[’`´]/g, "'").replace(/\s+/g, " ").trim()} `;
}

function isNight(hour: number | null | undefined) {
  return hour != null && (hour >= 22 || hour < 7);
}

/**
 * @param text       the guest's message
 * @param opts.applianceNames  the property's own appliances (so "the Smeg" or "Nespresso" are recognised)
 * @param opts.localHour       hour of day at the property (for "locked out at night")
 */
export function classifyIssue(text: string, opts: { applianceNames?: string[]; localHour?: number | null } = {}): Classification {
  const t = normalize(text);
  if (t.trim().length < 3) return { isIssue: false };
  // A question about how something works is not a fault report.
  const howTo = /\b(how (do|can|to|does)|where (is|are|can)|what('?s| is) the|is there|are there|can i use|do you have)\b/.test(t);

  const safetyFlags = SAFETY.filter(([, re]) => re.test(t)).map(([k]) => k);
  const problem = PROBLEM.test(t);
  const lockout = LOCKOUT.test(t);

  const own = (opts.applianceNames ?? []).map((n) => n.toLowerCase().trim()).filter((n) => n.length >= 3);
  const appliance = [...own, ...APPLIANCES].find((a) => new RegExp(`\\b${a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}s?\\b`).test(t)) ?? null;

  let category: IssueCategory | null = null;
  if (lockout) category = "lock_access";
  else if (appliance && (problem || safetyFlags.length)) category = "appliance";
  else {
    for (const [cat, subject, inherent] of SUBJECTS) {
      if (inherent?.test(t) || (subject.test(t) && (problem || safetyFlags.length))) { category = cat; break; }
    }
  }
  if (!category && safetyFlags.length) category = safetyFlags.includes("water_leak") ? "plumbing" : safetyFlags.includes("electrical_hazard") ? "electrical" : "other";
  if (!category) return { isIssue: false };
  // "How do I unlock the door?" / "Where is the router?" with no fault word: a question, not a fault.
  if (howTo && !problem && !lockout && !safetyFlags.length && category !== "pest" && category !== "cleaning") return { isIssue: false };

  if (category === "lock_access" && lockout && isNight(opts.localHour)) safetyFlags.push("lockout_night");

  let urgency: Urgency;
  if (safetyFlags.length) urgency = "emergency";
  else if (category === "appliance") urgency = appliance && URGENT_APPLIANCES.has(appliance) ? "same_day" : "can_wait";
  else if (category === "other") urgency = "can_wait";
  else urgency = "same_day";

  return {
    isIssue: true,
    category,
    urgency,
    safetyFlags,
    appliance: category === "appliance" ? appliance : null,
    troubleshootFirst: (category === "wifi" || category === "ac") && !safetyFlags.length,
  };
}

/** After troubleshooting steps: did they help? */
export function classifyFollowUp(text: string): "fixed" | "failed" | "unclear" {
  const t = normalize(text);
  const failed = /\b(still( not| doesn'?t| isn'?t| no| the same)?|(not|isn'?t|doesn'?t|didn'?t|did not|won'?t) (work|working|help|connect|cool|heat|fix)|no luck|same problem|nothing (changed|happened|works)|tried (that|it|everything|already)|already tried|not fixed|didn'?t help)\b/;
  const fixed = /\b((it'?s |it is |all )?(working|works|fine|good|ok|okay) now|(that|it) (worked|helped|fixed it)|fixed( now)?|sorted|solved|connected now|back on|all good|perfect,? thanks|great,? (it )?works)\b/;
  if (failed.test(t)) return "failed";
  if (fixed.test(t)) return "fixed";
  return "unclear";
}
