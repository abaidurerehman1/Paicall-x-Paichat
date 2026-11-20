/**
 * PRO-03: a search from a brief in plain words. The AI's reading is shown as editable criteria, with the sources that
 * fit (only allowed and connected ones can be ticked, the others say why), before anything is saved or searched.
 */
import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Loader2, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { PROPERTY_TYPES, TARGETS, parseAreas, type BriefIntent, type ProspectCriteria, type SourceChoice } from "@shared/prospecting";
import { refreshProspects } from "./ProspectReview";

const TARGET_LABEL: Record<string, string> = { property_owners: "Property owners (listings)", businesses: "Businesses", companies: "Companies", people: "People at companies" };
export const EXAMPLE_BRIEF = "Find 1-bedroom apartments for rent in Business Bay and prepare a campaign offering owners our holiday-home management";

const numOrNull = (v: string) => (v.trim() === "" ? null : Number(v));

/** The criteria as a form (also used to edit a saved search). */
export function CriteriaForm({ value, onChange }: { value: ProspectCriteria; onChange: (c: ProspectCriteria) => void }) {
  const set = (patch: Partial<ProspectCriteria>) => onChange({ ...value, ...patch });
  // The areas as typed, so a separator being typed is not removed; it follows the criteria when they change elsewhere.
  const [areasText, setAreasText] = useState(() => value.locations.join("; "));
  useEffect(() => {
    if (parseAreas(areasText).join(";") !== value.locations.join(";")) setAreasText(value.locations.join("; "));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.locations]);
  const property = value.target === "property_owners";
  return (
    <div className="grid gap-3 sm:grid-cols-3" data-testid="criteria-form">
      <div className="space-y-1"><Label>Looking for</Label>
        <Select value={value.target} onValueChange={(v) => set({ target: v as ProspectCriteria["target"] })}>
          <SelectTrigger data-testid="criteria-target"><SelectValue /></SelectTrigger>
          <SelectContent>{TARGETS.map((t) => <SelectItem key={t} value={t}>{TARGET_LABEL[t]}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="space-y-1 sm:col-span-2"><Label>Locations (separate several with ;)</Label>
        <Input value={areasText} placeholder="Gulberg 3, Lahore; DHA Phase 5, Lahore" data-testid="criteria-locations"
          onChange={(e) => { setAreasText(e.target.value); set({ locations: parseAreas(e.target.value) }); }} /></div>
      <div className="space-y-1"><Label>Country (2 letters)</Label>
        <Input maxLength={2} value={value.country ?? ""} onChange={(e) => set({ country: e.target.value.toUpperCase() || null })} data-testid="criteria-country" /></div>
      {property ? (
        <>
          <div className="space-y-1"><Label>Property type</Label>
            <Select value={value.propertyType ?? "any"} onValueChange={(v) => set({ propertyType: v === "any" ? null : v })}>
              <SelectTrigger data-testid="criteria-property-type"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="any">Any</SelectItem>{PROPERTY_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label>Rent or sale</Label>
            <Select value={value.listingType ?? "any"} onValueChange={(v) => set({ listingType: v === "any" ? null : (v as "rent" | "sale") })}>
              <SelectTrigger data-testid="criteria-listing-type"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="any">Either</SelectItem><SelectItem value="rent">For rent</SelectItem><SelectItem value="sale">For sale</SelectItem></SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label>Bedrooms from / to</Label>
            <div className="flex gap-1">
              <Input type="number" min={0} value={value.bedroomsMin ?? ""} onChange={(e) => set({ bedroomsMin: numOrNull(e.target.value) })} data-testid="criteria-bedrooms-min" />
              <Input type="number" min={0} value={value.bedroomsMax ?? ""} onChange={(e) => set({ bedroomsMax: numOrNull(e.target.value) })} data-testid="criteria-bedrooms-max" />
            </div>
          </div>
          <div className="space-y-1"><Label>Price from / to</Label>
            <div className="flex gap-1">
              <Input type="number" min={0} value={value.priceMin ?? ""} onChange={(e) => set({ priceMin: numOrNull(e.target.value) })} data-testid="criteria-price-min" />
              <Input type="number" min={0} value={value.priceMax ?? ""} onChange={(e) => set({ priceMax: numOrNull(e.target.value) })} data-testid="criteria-price-max" />
            </div>
          </div>
          <div className="space-y-1"><Label>Currency</Label>
            <Input maxLength={3} value={value.currency ?? ""} onChange={(e) => set({ currency: e.target.value.toUpperCase() || null })} data-testid="criteria-currency" /></div>
        </>
      ) : (
        <div className="space-y-1 sm:col-span-2"><Label>Category / industry</Label>
          <Input value={value.category ?? ""} onChange={(e) => set({ category: e.target.value || null })} placeholder="e.g. dentists, property management" data-testid="criteria-category" /></div>
      )}
      <div className="space-y-1"><Label>Must also mention</Label>
        <Input value={value.keywords.join(", ")} onChange={(e) => set({ keywords: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) })} data-testid="criteria-keywords" /></div>
      <div className="space-y-1"><Label>Up to (per source)</Label>
        <Input type="number" min={1} max={500} value={value.limit} onChange={(e) => set({ limit: Math.max(1, Math.min(500, Number(e.target.value) || 1)) })} data-testid="criteria-limit" /></div>
    </div>
  );
}

export function SourcePicker({ sources, value, onChange }: { sources: SourceChoice[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="space-y-2" data-testid="source-picker">
      {sources.map((s) => (
        <label key={s.key} className={`flex items-start gap-3 rounded-md border p-2 text-sm ${s.available ? "" : "opacity-60"}`} data-testid={`source-${s.key}`}>
          <Checkbox disabled={!s.available} checked={value.includes(s.key)} onCheckedChange={(v) => onChange(v ? [...value, s.key] : value.filter((k) => k !== s.key))} data-testid={`pick-source-${s.key}`} />
          <span>
            <span className="font-medium">{s.name}</span> {s.recommended && <Badge variant="secondary">Recommended</Badge>} {!s.available && <Badge variant="outline">Not available</Badge>}
            <span className="block text-xs text-muted-foreground">{s.reason}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

type Interpretation = { brief: string; criteria: ProspectCriteria; description: string; intent: BriefIntent; via: "ai" | "rules"; sources: SourceChoice[] };

export function NewSearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const [brief, setBrief] = useState("");
  const [result, setResult] = useState<Interpretation | null>(null);
  const [criteria, setCriteria] = useState<ProspectCriteria | null>(null);
  const [sources, setSources] = useState<string[]>([]);
  const [name, setName] = useState("");

  const interpret = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/prospecting/briefs/interpret", { brief })).json(),
    onSuccess: (r) => {
      setResult(r.data);
      setCriteria(r.data.criteria);
      setSources(r.data.sources.filter((s: SourceChoice) => s.recommended).map((s: SourceChoice) => s.key));
      setName(r.data.description.slice(0, 120));
    },
    onError: (e) => toast({ title: "Couldn't read the brief", description: errText(e), variant: "destructive" }),
  });
  const create = useMutation({
    mutationFn: async (run: boolean) => (await apiRequest("POST", "/api/prospecting/searches", { name, brief: result?.brief, criteria, sourceKeys: sources, intent: result?.intent, run })).json(),
    onSuccess: (r) => { refreshProspects(); onClose(); navigate(`/app/prospecting/searches/${r.data.id}`); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const runnable = sources.some((k) => k !== "user_import");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto" data-testid="new-search-dialog">
        <DialogHeader>
          <DialogTitle>New prospect search</DialogTitle>
          <DialogDescription>Describe who you want to find and what you want to offer them. You check the criteria and sources before anything is searched, and nothing is sent until you approve the prospects and the campaign.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Textarea rows={3} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder={EXAMPLE_BRIEF} data-testid="input-brief" />
          <div className="flex gap-2">
            <Button onClick={() => interpret.mutate()} disabled={brief.trim().length < 5 || interpret.isPending} data-testid="button-interpret">
              {interpret.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Sparkles className="mr-1 h-4 w-4" />}Read my brief
            </Button>
            {!brief && <Button variant="ghost" onClick={() => setBrief(EXAMPLE_BRIEF)}>Use the example</Button>}
          </div>
        </div>
        {result && criteria && (
          <div className="space-y-4 border-t pt-4">
            <div>
              <h3 className="text-sm font-semibold">What we'll look for <span className="font-normal text-muted-foreground">({result.via === "ai" ? "read by AI" : "read by rules"}; change anything)</span></h3>
              <p className="text-sm text-muted-foreground" data-testid="criteria-summary">{result.description}</p>
            </div>
            <CriteriaForm value={criteria} onChange={setCriteria} />
            {(result.intent.offer || result.intent.objective) && (
              <p className="rounded-md bg-muted/40 p-2 text-sm" data-testid="brief-offer">Campaign: {result.intent.objective ?? result.intent.offer}. The draft campaign (agent, script, messages) is prepared on the search's Campaign tab.</p>
            )}
            <div>
              <h3 className="mb-1 text-sm font-semibold">Sources</h3>
              <SourcePicker sources={result.sources} value={sources} onChange={setSources} />
            </div>
            <div className="space-y-1"><Label>Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} data-testid="input-search-name" /></div>
          </div>
        )}
        <DialogFooter>
          {result && (
            <>
              <Button variant="outline" onClick={() => create.mutate(false)} disabled={!sources.length || create.isPending} data-testid="button-save-search">Save without running</Button>
              <Button onClick={() => create.mutate(true)} disabled={!runnable || create.isPending} data-testid="button-run-search">
                {create.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save and search
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
