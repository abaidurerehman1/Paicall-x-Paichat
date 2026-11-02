/**
 * HHO-07: troubleshooting steps the guest can try before anyone is sent, built from the
 * property's own details (Wi-Fi name and password, the AC's notes). Only for problems a guest
 * can usually fix in a minute (Wi-Fi, AC); everything else goes straight to a ticket.
 */
import type { IssueCategory } from "./classify";

type PropertyFacts = {
  wifiName: string | null;
  wifiPassword: string | null;
  appliances: Array<{ name: string; brand?: string | null; model?: string | null; notes?: string | null }>;
};

function applianceNotes(facts: PropertyFacts, match: RegExp) {
  const a = facts.appliances.find((x) => match.test(`${x.name} ${x.brand ?? ""} ${x.model ?? ""}`.toLowerCase()));
  return a?.notes?.trim() || null;
}

export function troubleshootingSteps(category: IssueCategory, facts: PropertyFacts): string {
  if (category === "wifi") {
    const lines = [
      "Sorry about the Wi-Fi! Could you try these quick steps?",
      `1. Check you are connected to the right network${facts.wifiName ? `: "${facts.wifiName}"` : ""}${facts.wifiPassword ? ` (password: ${facts.wifiPassword})` : ""}.`,
      "2. Unplug the router from the power, wait 30 seconds and plug it back in. It takes about 2 minutes to come back.",
      "3. Turn Wi-Fi off and on again on your device, or forget the network and join it again.",
    ];
    const notes = applianceNotes(facts, /router|modem|wi-?fi/);
    if (notes) lines.push(`Note: ${notes}`);
    lines.push("Let me know if it works now. If not, I'll arrange a technician.");
    return lines.join("\n");
  }
  if (category === "ac") {
    const lines = [
      "Sorry it's uncomfortable! Could you try these quick steps?",
      "1. Check the remote is on COOL (snowflake) or HEAT (sun) mode, not FAN or DRY, and set the temperature a few degrees away from the room temperature.",
      "2. Make sure windows and doors are closed.",
      "3. Turn the unit off, wait 3 minutes and turn it on again. It can take 5 minutes to start cooling.",
    ];
    const notes = applianceNotes(facts, /air ?con|a\/?c\b|aircon|heater|thermostat|climate/);
    if (notes) lines.push(`Note: ${notes}`);
    lines.push("Let me know if it works now. If not, I'll arrange a technician.");
    return lines.join("\n");
  }
  return "";
}
