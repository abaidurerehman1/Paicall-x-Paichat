/**
 * CAL-01 / CAL-02: Calling compliance. The do-not-call list, the workspace's calling rules
 * (local hours, consent policy, opening notice, call cap) and the log of calls the rules
 * stopped or postponed.
 */
import { useSearch, useLocation } from "wouter";
import { ShieldCheck } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/layout/PageHeader";
import { CallsTabs } from "@/components/calling/CallsTabs";
import { DncListPanel } from "@/components/calling/DncListPanel";
import { CallingRulesPanel } from "@/components/calling/CallingRulesPanel";
import { ComplianceLogPanel } from "@/components/calling/ComplianceLogPanel";

const TABS = ["dnc", "rules", "log"] as const;

export default function CallingCompliancePage() {
  const search = useSearch();
  const [, setLocation] = useLocation();
  const requested = new URLSearchParams(search).get("tab");
  const tab = TABS.includes(requested as any) ? (requested as (typeof TABS)[number]) : "dnc";

  return (
    <div className="space-y-6">
      <CallsTabs active="compliance" />
      <PageHeader
        title="Calling compliance"
        description="Who may be called, when, and what every call says first."
        icon={ShieldCheck}
      />
      <Tabs value={tab} onValueChange={(v) => setLocation(`/app/calling-compliance?tab=${v}`)}>
        <TabsList>
          <TabsTrigger value="dnc" data-testid="tab-dnc">Do-not-call list</TabsTrigger>
          <TabsTrigger value="rules" data-testid="tab-rules">Calling rules</TabsTrigger>
          <TabsTrigger value="log" data-testid="tab-log">Blocked &amp; postponed</TabsTrigger>
        </TabsList>
        <TabsContent value="dnc" className="mt-4"><DncListPanel /></TabsContent>
        <TabsContent value="rules" className="mt-4"><CallingRulesPanel /></TabsContent>
        <TabsContent value="log" className="mt-4"><ComplianceLogPanel /></TabsContent>
      </Tabs>
    </div>
  );
}
