/**
 * AGT-08: Settings → Business → Industry packs. Install any pack in English or Arabic (only what's missing is added),
 * run its test scenarios, and open the setup wizard again (IND-01).
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Loader2, Package, PlayCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DataCard } from "@/components/layout/DataCard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";

type Tests = { passed: number; total: number; results: Array<{ employee: string; scenario: string; status: string; summary: string }> };
type Pack = { key: string; name: string; description: string; employees: Array<{ name: string }>; scenarios: number; installed: { language: string; at: string; tests: Tests | null; testedAt: string | null } | null };

export function IndustryPacks() {
  const { toast } = useToast();
  const [lang, setLang] = useState<"en" | "ar">("en");
  const key = `/api/industry-packs?lang=${lang}`;
  const { data, isLoading } = useQuery<{ data: Pack[] }>({ queryKey: [key] });
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/industry-packs") });
  const install = useMutation({
    mutationFn: async (k: string) => (await apiRequest("POST", `/api/industry-packs/${k}/install`, { language: lang })).json(),
    onSuccess: (r) => {
      refresh();
      const c = r.data.created;
      const note = c.skipped.length ? `Already there: ${c.skipped.length} item(s) kept as they were.` : "AI employees, pipeline, fields, knowledge and sequence added.";
      toast({ title: "Pack installed", description: c.warnings?.length ? `${note} ${c.warnings.join(" ")}` : note });
    },
    onError: (e) => toast({ title: "Not installed", description: errText(e), variant: "destructive" }),
  });
  const test = useMutation({
    mutationFn: async (k: string) => (await apiRequest("POST", `/api/industry-packs/${k}/test`)).json(),
    onSuccess: (r) => { refresh(); toast({ title: `Tests: ${r.data.passed} of ${r.data.total} passed` }); },
    onError: (e) => toast({ title: "Tests not run", description: errText(e), variant: "destructive" }),
  });
  return (
    <DataCard icon={Package} title="Industry packs" description="Ready-made AI employees, a pipeline, fields, a knowledge-base skeleton and a follow-up sequence for your industry, installed in one click."
      actions={<div className="flex items-center gap-2">
        <Select value={lang} onValueChange={(v) => setLang(v as "en" | "ar")}><SelectTrigger className="h-8 w-28" data-testid="packs-language"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="en">English</SelectItem><SelectItem value="ar">العربية</SelectItem></SelectContent></Select>
        <Link href="/app/onboarding"><Button size="sm" variant="outline" data-testid="button-open-wizard">Setup wizard</Button></Link>
      </div>}>
      {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : (
        <div className="space-y-3" data-testid="industry-packs">
          {(data?.data ?? []).map((p) => (
            <div key={p.key} className="rounded-md border p-3 text-sm" data-testid={`pack-${p.key}`} dir={lang === "ar" ? "rtl" : "ltr"}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{p.name}</span>
                {p.installed && <Badge variant="secondary">Installed ({p.installed.language.toUpperCase()})</Badge>}
                {p.installed?.tests && <Badge variant={p.installed.tests.passed === p.installed.tests.total ? "default" : "destructive"} data-testid={`pack-tests-${p.key}`}>Tests {p.installed.tests.passed}/{p.installed.tests.total}</Badge>}
                <span className="flex-1" />
                <Button size="sm" variant={p.installed ? "outline" : "default"} onClick={() => install.mutate(p.key)} disabled={install.isPending} data-testid={`install-${p.key}`}>{p.installed ? "Install again" : "Install"}</Button>
                {p.installed && <Button size="sm" variant="outline" onClick={() => test.mutate(p.key)} disabled={test.isPending} data-testid={`test-${p.key}`}>{test.isPending && test.variables === p.key ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <PlayCircle className="mr-1 h-4 w-4" />}Test ({p.scenarios})</Button>}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">{p.description}</div>
              {p.installed?.tests && (
                <ul className="mt-2 space-y-0.5 text-xs">
                  {p.installed.tests.results.map((r, i) => <li key={i}><Badge variant={r.status === "passed" ? "secondary" : r.status === "skipped" ? "outline" : "destructive"} className="mr-1">{r.status}</Badge>{r.employee}: {r.scenario}{r.summary ? ` — ${r.summary}` : ""}</li>)}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </DataCard>
  );
}
