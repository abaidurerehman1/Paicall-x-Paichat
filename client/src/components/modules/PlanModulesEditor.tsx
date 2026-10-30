/**
 * PLT-04: which modules a plan includes (plans.allowed_modules). null = every module, which is
 * how all plans start, so existing customers keep everything.
 */
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { MODULES } from "@shared/modules";

export function PlanModulesEditor({ value, onChange, idPrefix }: { value: string[] | null | undefined; onChange: (v: string[] | null) => void; idPrefix: string }) {
  const all = value == null;
  const selected = new Set(value ?? []);
  return (
    <div className="space-y-3 rounded-lg border border-border p-3" data-testid={`${idPrefix}-modules`}>
      <div className="flex items-center justify-between">
        <Label>Included modules</Label>
        <label className="flex items-center gap-2 text-sm">
          All modules
          <Switch
            checked={all}
            onCheckedChange={(on) => onChange(on ? null : MODULES.filter((m) => m.status === "live").map((m) => m.id))}
            data-testid={`${idPrefix}-modules-all`}
          />
        </label>
      </div>
      {!all && (
        <div className="grid gap-2 sm:grid-cols-2">
          {MODULES.map((m) => (
            <label key={m.id} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={selected.has(m.id)}
                onCheckedChange={(c) => {
                  const next = new Set(selected);
                  if (c === true) next.add(m.id);
                  else next.delete(m.id);
                  onChange(MODULES.map((x) => x.id).filter((id) => next.has(id)));
                }}
                data-testid={`${idPrefix}-module-${m.id}`}
              />
              {m.label}
              {m.status === "coming_soon" && <span className="text-xs text-muted-foreground">(coming soon)</span>}
            </label>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">Accounts on this plan see locked modules with an upgrade prompt.</p>
    </div>
  );
}
