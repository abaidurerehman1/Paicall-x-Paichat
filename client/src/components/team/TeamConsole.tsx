/**
 * Team members, roles/permissions and activity, backed by the Team Management plugin.
 * Used twice:
 *   - Settings → Team (account owner's team, apiBase "/api/team")
 *   - Admin → Admin Team (platform staff, apiBase "/api/admin/team")
 */
import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Activity, Copy, KeyRound, Loader2, Lock, Pencil, Plus, ShieldCheck, Trash2, UserPlus, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { DataCard } from "@/components/layout/DataCard";
import { EmptyState } from "@/components/layout/EmptyState";
import { LoadingState } from "@/components/layout/LoadingState";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

type Flags = { canCreate: boolean; canRead: boolean; canUpdate: boolean; canDelete: boolean };
type PermissionMap = Record<string, Record<string, Flags>>;
type Catalog = { id: string; label: string; subsections: { id: string; label: string }[] }[];
type Role = { id: string; key: string; name: string; description?: string | null; isSystem: boolean; isDefault: boolean; memberCount: number; editable: boolean; permissions: PermissionMap };
type Member = { id: string; email: string; name: string; firstName?: string | null; lastName?: string | null; status: string; role?: { id: string; name: string; key: string }; lastLoginAt?: string | null; createdAt: string };
type ActivityRow = { id: string; action: string; targetType?: string | null; metadata?: any; createdAt: string; actor: { type: string; email?: string; name?: string } };
type Summary = {
  team: { id: string; name: string };
  catalog: Catalog;
  limits?: { enabled: boolean; planDisplayName: string; maxMembers: number; maxCustomRoles: number; usedMembers: number; usedCustomRoles: number };
};

export type TeamConsoleProps = {
  apiBase: "/api/team" | "/api/admin/team";
  loginPath: "/team/login" | "/admin/team/login";
  /** Who "no member" actions are attributed to in the activity list. */
  ownerLabel: string;
  intro: string;
};

const ACTIONS: { key: keyof Flags; label: string }[] = [
  { key: "canRead", label: "View" },
  { key: "canCreate", label: "Create" },
  { key: "canUpdate", label: "Edit" },
  { key: "canDelete", label: "Delete" },
];

const STATUS_VARIANT: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  active: "default",
  suspended: "destructive",
  deactivated: "secondary",
  invited: "outline",
};

function errorMessage(e: unknown) {
  return e instanceof Error ? e.message : "Something went wrong";
}

function emptyPermissions(catalog: Catalog): PermissionMap {
  const map: PermissionMap = {};
  for (const s of catalog) {
    map[s.id] = {};
    for (const sub of s.subsections) map[s.id][sub.id] = { canCreate: false, canRead: false, canUpdate: false, canDelete: false };
  }
  return map;
}

function formatDate(v?: string | null) {
  if (!v) return "Never";
  return new Date(v).toLocaleString();
}

const ACTION_LABELS: Record<string, string> = {
  "auth.login": "Signed in",
  "member.created": "Added a member",
  "member.updated": "Updated a member",
  "member.removed": "Removed a member",
  "role.created": "Created a role",
  "role.updated": "Updated a role",
  "role.deleted": "Deleted a role",
};

// ── Permission grid ──────────────────────────────────────────────────────────

export function PermissionGrid({ catalog, value, onChange, disabled }: { catalog: Catalog; value: PermissionMap; onChange: (v: PermissionMap) => void; disabled?: boolean }) {
  const set = (section: string, sub: string, key: keyof Flags, checked: boolean) => {
    const next: PermissionMap = JSON.parse(JSON.stringify(value));
    const flags = next[section]?.[sub] ?? { canCreate: false, canRead: false, canUpdate: false, canDelete: false };
    flags[key] = checked;
    // Anything beyond viewing needs view; removing view removes everything.
    if (key !== "canRead" && checked) flags.canRead = true;
    if (key === "canRead" && !checked) flags.canCreate = flags.canUpdate = flags.canDelete = false;
    next[section] = { ...(next[section] || {}), [sub]: flags };
    onChange(next);
  };
  const setRow = (section: string, sub: string, checked: boolean) => {
    const next: PermissionMap = JSON.parse(JSON.stringify(value));
    next[section] = { ...(next[section] || {}), [sub]: { canCreate: checked, canRead: checked, canUpdate: checked, canDelete: checked } };
    onChange(next);
  };

  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full min-w-[520px] text-sm">
        <thead className="bg-muted/50 text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 text-left font-medium">Area</th>
            {ACTIONS.map((a) => (
              <th key={a.key} className="px-2 py-2 text-center font-medium">{a.label}</th>
            ))}
            <th className="px-2 py-2 text-center font-medium">All</th>
          </tr>
        </thead>
        <tbody>
          {catalog.map((section) =>
            section.subsections.map((sub, i) => {
              const flags = value?.[section.id]?.[sub.id];
              const all = Boolean(flags && flags.canCreate && flags.canRead && flags.canUpdate && flags.canDelete);
              return (
                <tr key={`${section.id}.${sub.id}`} className="border-t border-border">
                  <td className="px-3 py-2">
                    {i === 0 && <div className="font-medium">{section.label}</div>}
                    {(section.subsections.length > 1 || sub.label !== section.label) && (
                      <div className={i === 0 ? "text-xs text-muted-foreground" : "text-xs text-muted-foreground"}>{sub.label}</div>
                    )}
                  </td>
                  {ACTIONS.map((a) => (
                    <td key={a.key} className="px-2 py-2 text-center">
                      <Checkbox
                        checked={Boolean(flags?.[a.key])}
                        disabled={disabled}
                        onCheckedChange={(c) => set(section.id, sub.id, a.key, c === true)}
                        aria-label={`${section.label} ${sub.label}: ${a.label}`}
                        data-testid={`perm-${section.id}-${sub.id}-${a.key}`}
                      />
                    </td>
                  ))}
                  <td className="px-2 py-2 text-center">
                    <Checkbox checked={all} disabled={disabled} onCheckedChange={(c) => setRow(section.id, sub.id, c === true)} aria-label={`${section.label} ${sub.label}: all`} />
                  </td>
                </tr>
              );
            }),
          )}
        </tbody>
      </table>
    </div>
  );
}

// ── Console ──────────────────────────────────────────────────────────────────

export function TeamConsole({ apiBase, loginPath, ownerLabel, intro }: TeamConsoleProps) {
  const { toast } = useToast();
  const summaryQ = useQuery<Summary>({ queryKey: [apiBase] });
  const membersQ = useQuery<Member[]>({ queryKey: [`${apiBase}/members`] });
  const rolesQ = useQuery<Role[]>({ queryKey: [`${apiBase}/roles`] });
  const activityQ = useQuery<ActivityRow[]>({ queryKey: [`${apiBase}/activity`] });

  const [memberDialog, setMemberDialog] = useState<{ mode: "create" } | { mode: "edit"; member: Member } | null>(null);
  const [roleDialog, setRoleDialog] = useState<{ mode: "create" } | { mode: "edit"; role: Role } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ kind: "member"; item: Member } | { kind: "role"; item: Role } | null>(null);

  const refresh = () => {
    for (const k of [apiBase, `${apiBase}/members`, `${apiBase}/roles`, `${apiBase}/activity`]) {
      queryClient.invalidateQueries({ queryKey: [k] });
    }
  };

  const mutate = useMutation({
    mutationFn: async (args: { method: string; url: string; body?: unknown; success: string }) => {
      const res = await apiRequest(args.method, args.url, args.body);
      return { data: await res.json().catch(() => ({})), success: args.success };
    },
    onSuccess: ({ success }) => {
      toast({ title: success });
      refresh();
    },
    onError: (e) => toast({ title: "Could not save", description: errorMessage(e), variant: "destructive" }),
  });

  const summary = summaryQ.data;
  const roles = rolesQ.data ?? [];
  const members = membersQ.data ?? [];
  const limits = summary?.limits;
  const isUserTeam = apiBase === "/api/team";
  const loginUrl = typeof window !== "undefined" ? `${window.location.origin}${loginPath}` : loginPath;

  if (summaryQ.isLoading || membersQ.isLoading || rolesQ.isLoading) return <LoadingState />;
  if (summaryQ.error) {
    return (
      <DataCard icon={Users} title="Team">
        <p className="text-sm text-destructive">{errorMessage(summaryQ.error)}</p>
      </DataCard>
    );
  }
  if (!summary) return null;

  if (isUserTeam && limits && !limits.enabled) {
    return (
      <DataCard icon={Users} title="Team">
        <EmptyState
          icon={Lock}
          title="Your plan does not include team members"
          description={`Upgrade from ${limits.planDisplayName} to invite teammates with their own login and role-based access to your account.`}
          action={
            <Button asChild data-testid="button-team-upgrade">
              <Link href="/app/billing?tab=plans">See plans</Link>
            </Button>
          }
        />
      </DataCard>
    );
  }

  const memberLimitReached = Boolean(limits && limits.usedMembers >= limits.maxMembers);
  const roleLimitReached = Boolean(limits && limits.usedCustomRoles >= limits.maxCustomRoles);

  return (
    <div className="space-y-6" data-testid={`team-console-${isUserTeam ? "user" : "admin"}`}>
      <DataCard
        icon={Users}
        title={isUserTeam ? "Team members" : "Admin team members"}
        description={intro}
        actions={
          <Button onClick={() => setMemberDialog({ mode: "create" })} disabled={memberLimitReached} data-testid="button-add-member">
            <UserPlus className="mr-2 h-4 w-4" />
            Add member
          </Button>
        }
      >
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm">
          <span className="text-muted-foreground">Members sign in at</span>
          <code className="rounded bg-background px-1.5 py-0.5 text-xs" data-testid="text-team-login-url">{loginUrl}</code>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              navigator.clipboard?.writeText(loginUrl).then(() => toast({ title: "Login link copied" }), () => {});
            }}
          >
            <Copy className="mr-1 h-3.5 w-3.5" />
            Copy
          </Button>
          {limits && (
            <span className="ml-auto text-xs text-muted-foreground" data-testid="text-member-usage">
              {limits.usedMembers} of {limits.maxMembers} members on {limits.planDisplayName}
            </span>
          )}
        </div>

        {members.length === 0 ? (
          <EmptyState icon={UserPlus} title="No members yet" description="Add a member, then share the login link and their password with them." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="py-2 pr-3 text-left font-medium">Member</th>
                  <th className="py-2 pr-3 text-left font-medium">Role</th>
                  <th className="py-2 pr-3 text-left font-medium">Status</th>
                  <th className="py-2 pr-3 text-left font-medium">Last sign-in</th>
                  <th className="py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.id} className="border-b border-border last:border-0" data-testid={`row-member-${m.email}`}>
                    <td className="py-2 pr-3">
                      <div className="font-medium">{m.name}</div>
                      <div className="text-xs text-muted-foreground">{m.email}</div>
                    </td>
                    <td className="py-2 pr-3">{m.role?.name ?? "—"}</td>
                    <td className="py-2 pr-3">
                      <Badge variant={STATUS_VARIANT[m.status] ?? "outline"} className="capitalize">{m.status}</Badge>
                    </td>
                    <td className="py-2 pr-3 text-xs text-muted-foreground">{formatDate(m.lastLoginAt)}</td>
                    <td className="py-2 text-right">
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" size="sm" onClick={() => setMemberDialog({ mode: "edit", member: m })} data-testid={`button-edit-member-${m.email}`}>
                          <Pencil className="h-4 w-4" />
                          <span className="sr-only">Edit</span>
                        </Button>
                        {m.status === "active" ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => mutate.mutate({ method: "PATCH", url: `${apiBase}/members/${m.id}`, body: { status: "suspended" }, success: `${m.name} suspended` })}
                          >
                            Suspend
                          </Button>
                        ) : (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => mutate.mutate({ method: "PATCH", url: `${apiBase}/members/${m.id}`, body: { status: "active" }, success: `${m.name} reactivated` })}
                          >
                            Activate
                          </Button>
                        )}
                        <Button variant="ghost" size="sm" onClick={() => setConfirmDelete({ kind: "member", item: m })} data-testid={`button-remove-member-${m.email}`}>
                          <Trash2 className="h-4 w-4 text-destructive" />
                          <span className="sr-only">Remove</span>
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DataCard>

      <DataCard
        icon={ShieldCheck}
        title="Roles & permissions"
        description="A role decides which parts of the account its members can view, create, edit or delete."
        actions={
          <Button
            variant="outline"
            onClick={() => setRoleDialog({ mode: "create" })}
            disabled={Boolean(limits && (limits.maxCustomRoles <= 0 || roleLimitReached))}
            data-testid="button-add-role"
          >
            <Plus className="mr-2 h-4 w-4" />
            Custom role
          </Button>
        }
      >
        {limits && limits.maxCustomRoles <= 0 && (
          <p className="mb-3 text-xs text-muted-foreground">Your plan includes the built-in roles. Custom roles are available on higher plans.</p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          {roles.map((r) => (
            <div key={r.id} className="flex items-start justify-between gap-3 rounded-lg border border-border p-3" data-testid={`card-role-${r.key}`}>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{r.name}</span>
                  {r.isSystem ? <Badge variant="secondary">Built-in</Badge> : <Badge variant="outline">Custom</Badge>}
                  {r.isDefault && <Badge variant="outline">Default</Badge>}
                </div>
                {r.description && <p className="mt-1 text-xs text-muted-foreground">{r.description}</p>}
                <p className="mt-1 text-xs text-muted-foreground">{r.memberCount} member(s)</p>
              </div>
              <div className="flex shrink-0 gap-1">
                <Button variant="ghost" size="sm" onClick={() => setRoleDialog({ mode: "edit", role: r })} data-testid={`button-edit-role-${r.key}`}>
                  {r.editable ? <Pencil className="h-4 w-4" /> : <span className="text-xs">View</span>}
                </Button>
                {!r.isSystem && (
                  <Button variant="ghost" size="sm" onClick={() => setConfirmDelete({ kind: "role", item: r })}>
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      </DataCard>

      <DataCard icon={Activity} title="Recent activity">
        {(activityQ.data ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">No activity yet.</p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {(activityQ.data ?? []).slice(0, 25).map((a) => (
              <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <span>
                  <span className="font-medium">{a.actor.type === "member" ? a.actor.name || a.actor.email : ownerLabel}</span>{" "}
                  <span className="text-muted-foreground">
                    {ACTION_LABELS[a.action] ?? a.action.replace(/[._]/g, " ")}
                    {a.metadata?.email ? ` · ${a.metadata.email}` : a.metadata?.name ? ` · ${a.metadata.name}` : ""}
                  </span>
                </span>
                <span className="text-xs text-muted-foreground">{formatDate(a.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </DataCard>

      {memberDialog && (
        <MemberDialog
          key={memberDialog.mode === "edit" ? memberDialog.member.id : "new"}
          state={memberDialog}
          roles={roles}
          saving={mutate.isPending}
          onClose={() => setMemberDialog(null)}
          onSave={(body) =>
            mutate.mutate(
              memberDialog.mode === "create"
                ? { method: "POST", url: `${apiBase}/members`, body, success: "Member added" }
                : { method: "PATCH", url: `${apiBase}/members/${memberDialog.member.id}`, body, success: "Member updated" },
              { onSuccess: () => setMemberDialog(null) },
            )
          }
        />
      )}

      {roleDialog && (
        <RoleDialog
          key={roleDialog.mode === "edit" ? roleDialog.role.id : "new"}
          state={roleDialog}
          catalog={summary.catalog}
          saving={mutate.isPending}
          onClose={() => setRoleDialog(null)}
          onSave={(body) =>
            mutate.mutate(
              roleDialog.mode === "create"
                ? { method: "POST", url: `${apiBase}/roles`, body, success: "Role created" }
                : { method: "PATCH", url: `${apiBase}/roles/${roleDialog.role.id}`, body, success: "Role updated" },
              { onSuccess: () => setRoleDialog(null) },
            )
          }
        />
      )}

      <Dialog open={Boolean(confirmDelete)} onOpenChange={(o) => !o && setConfirmDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{confirmDelete?.kind === "member" ? "Remove member?" : "Delete role?"}</DialogTitle>
            <DialogDescription>
              {confirmDelete?.kind === "member"
                ? `${confirmDelete.item.name} will be signed out and can no longer log in. Their past activity stays in the log.`
                : `The role "${confirmDelete?.item.name}" will be deleted.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(null)}>Cancel</Button>
            <Button
              variant="destructive"
              disabled={mutate.isPending}
              data-testid="button-confirm-delete"
              onClick={() => {
                if (!confirmDelete) return;
                const url = confirmDelete.kind === "member" ? `${apiBase}/members/${confirmDelete.item.id}` : `${apiBase}/roles/${confirmDelete.item.id}`;
                mutate.mutate({ method: "DELETE", url, success: confirmDelete.kind === "member" ? "Member removed" : "Role deleted" }, { onSuccess: () => setConfirmDelete(null) });
              }}
            >
              {mutate.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {confirmDelete?.kind === "member" ? "Remove" : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── Dialogs ──────────────────────────────────────────────────────────────────

function MemberDialog({
  state,
  roles,
  saving,
  onClose,
  onSave,
}: {
  state: { mode: "create" } | { mode: "edit"; member: Member };
  roles: Role[];
  saving: boolean;
  onClose: () => void;
  onSave: (body: Record<string, unknown>) => void;
}) {
  const editing = state.mode === "edit" ? state.member : null;
  const defaultRole = roles.find((r) => r.isDefault) ?? roles[roles.length - 1];
  const [firstName, setFirstName] = useState(editing?.firstName ?? "");
  const [lastName, setLastName] = useState(editing?.lastName ?? "");
  const [email, setEmail] = useState(editing?.email ?? "");
  const [password, setPassword] = useState("");
  const [roleId, setRoleId] = useState(editing?.role?.id ?? defaultRole?.id ?? "");

  const generate = () => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
    const bytes = new Uint32Array(14);
    crypto.getRandomValues(bytes);
    setPassword(Array.from(bytes, (b) => chars[b % chars.length]).join(""));
  };

  const passwordOk = editing ? password === "" || password.length >= 8 : password.length >= 8;
  const valid = (editing || /\S+@\S+\.\S+/.test(email)) && passwordOk && roleId;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? `Edit ${editing.name}` : "Add team member"}</DialogTitle>
          <DialogDescription>
            {editing ? "Changing the role or password signs this member out." : "Share the login link and this password with the new member. They can change it after signing in."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="tm-first">First name</Label>
              <Input id="tm-first" value={firstName} onChange={(e) => setFirstName(e.target.value)} data-testid="input-member-first-name" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tm-last">Last name</Label>
              <Input id="tm-last" value={lastName} onChange={(e) => setLastName(e.target.value)} data-testid="input-member-last-name" />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tm-email">Email</Label>
            <Input id="tm-email" type="email" value={email} disabled={Boolean(editing)} onChange={(e) => setEmail(e.target.value)} data-testid="input-member-email" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tm-password">{editing ? "New password (leave empty to keep)" : "Password"}</Label>
            <div className="flex gap-2">
              <Input id="tm-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" autoComplete="new-password" data-testid="input-member-password" />
              <Button type="button" variant="outline" onClick={generate} title="Generate a password">
                <KeyRound className="h-4 w-4" />
              </Button>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Role</Label>
            <Select value={roleId} onValueChange={setRoleId}>
              <SelectTrigger data-testid="select-member-role">
                <SelectValue placeholder="Choose a role" />
              </SelectTrigger>
              <SelectContent>
                {roles.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {roles.find((r) => r.id === roleId)?.description && (
              <p className="text-xs text-muted-foreground">{roles.find((r) => r.id === roleId)?.description}</p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button
            disabled={!valid || saving}
            data-testid="button-save-member"
            onClick={() =>
              onSave(
                editing
                  ? { firstName, lastName, roleId, ...(password ? { password } : {}) }
                  : { firstName, lastName, email, password, roleId },
              )
            }
          >
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {editing ? "Save" : "Add member"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RoleDialog({
  state,
  catalog,
  saving,
  onClose,
  onSave,
}: {
  state: { mode: "create" } | { mode: "edit"; role: Role };
  catalog: Catalog;
  saving: boolean;
  onClose: () => void;
  onSave: (body: Record<string, unknown>) => void;
}) {
  const role = state.mode === "edit" ? state.role : null;
  const initial = useMemo(() => ({ ...emptyPermissions(catalog), ...(role?.permissions ?? {}) }), [catalog, role]);
  const [name, setName] = useState(role?.name ?? "");
  const [description, setDescription] = useState(role?.description ?? "");
  const [permissions, setPermissions] = useState<PermissionMap>(initial);
  const readOnly = Boolean(role && !role.editable);
  const nameLocked = Boolean(role?.isSystem);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{role ? (readOnly ? role.name : `Edit ${role.name}`) : "New custom role"}</DialogTitle>
          <DialogDescription>
            {readOnly ? "This role always has full access and cannot be changed." : "Changes apply to everyone with this role on their next action."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="role-name">Name</Label>
              <Input id="role-name" value={name} disabled={nameLocked || readOnly} onChange={(e) => setName(e.target.value)} data-testid="input-role-name" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="role-desc">Description</Label>
              <Textarea id="role-desc" rows={1} value={description} disabled={nameLocked || readOnly} onChange={(e) => setDescription(e.target.value)} />
            </div>
          </div>
          <PermissionGrid catalog={catalog} value={permissions} onChange={setPermissions} disabled={readOnly} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{readOnly ? "Close" : "Cancel"}</Button>
          {!readOnly && (
            <Button
              disabled={saving || (!role && !name.trim())}
              data-testid="button-save-role"
              onClick={() => onSave(nameLocked ? { permissions } : { name, description, permissions })}
            >
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save role
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
