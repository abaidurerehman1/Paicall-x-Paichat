/** Admin → User Teams: read-only list of every account owner's team. */
import { useQuery } from "@tanstack/react-query";
import { Building2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { DataCard } from "@/components/layout/DataCard";
import { EmptyState } from "@/components/layout/EmptyState";
import { LoadingState } from "@/components/layout/LoadingState";

type UserTeam = {
  id: string;
  name: string;
  createdAt: string;
  owner: { id: string; email: string; name?: string | null; planType: string };
  members: number;
  activeMembers: number;
  lastMemberLogin?: string | null;
};

export function AdminUserTeams() {
  const { data, isLoading, error } = useQuery<UserTeam[]>({ queryKey: ["/api/admin/team/user-teams"] });

  if (isLoading) return <LoadingState />;
  return (
    <DataCard icon={Building2} title="User teams" description="Account owners who have set up a team, and how many members they have.">
      {error ? (
        <p className="text-sm text-destructive">{error instanceof Error ? error.message : "Could not load teams"}</p>
      ) : !data?.length ? (
        <EmptyState icon={Building2} title="No teams yet" description="Teams appear here once an account owner opens Settings → Team." />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] text-sm" data-testid="table-user-teams">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th className="py-2 pr-3 text-left font-medium">Owner</th>
                <th className="py-2 pr-3 text-left font-medium">Team</th>
                <th className="py-2 pr-3 text-left font-medium">Plan</th>
                <th className="py-2 pr-3 text-left font-medium">Members</th>
                <th className="py-2 text-left font-medium">Last member sign-in</th>
              </tr>
            </thead>
            <tbody>
              {data.map((t) => (
                <tr key={t.id} className="border-b border-border last:border-0">
                  <td className="py-2 pr-3">
                    <div className="font-medium">{t.owner.name || t.owner.email}</div>
                    <div className="text-xs text-muted-foreground">{t.owner.email}</div>
                  </td>
                  <td className="py-2 pr-3">{t.name}</td>
                  <td className="py-2 pr-3">
                    <Badge variant="outline" className="capitalize">{t.owner.planType}</Badge>
                  </td>
                  <td className="py-2 pr-3">
                    {t.members} <span className="text-xs text-muted-foreground">({t.activeMembers} active)</span>
                  </td>
                  <td className="py-2 text-xs text-muted-foreground">{t.lastMemberLogin ? new Date(t.lastMemberLogin).toLocaleString() : "Never"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </DataCard>
  );
}
