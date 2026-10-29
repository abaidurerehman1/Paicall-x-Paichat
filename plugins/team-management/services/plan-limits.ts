/**
 * Team limits from the account owner's plan (plans.team_management_enabled,
 * max_team_members, max_custom_roles).
 *
 * Same plan resolution as core's getUserPlanCapabilities: active subscription,
 * then users.plan_type with a valid expiry, then the free plan.
 */
import { queryOne } from "./db";

export type TeamLimits = {
  planName: string;
  planDisplayName: string;
  enabled: boolean;
  maxMembers: number;
  maxCustomRoles: number;
};

export async function getTeamLimits(userId: string): Promise<TeamLimits> {
  const row = await queryOne<any>(
    `SELECT p.name, p.display_name, p.team_management_enabled, p.max_team_members, p.max_custom_roles
     FROM plans p
     WHERE p.id = (
       SELECT s.plan_id FROM user_subscriptions s
       WHERE s.user_id = $1 AND s.status IN ('active', 'trialing', 'past_due') AND s.current_period_end > now()
       ORDER BY s.created_at DESC LIMIT 1
     )
     UNION ALL
     SELECT p.name, p.display_name, p.team_management_enabled, p.max_team_members, p.max_custom_roles
     FROM users u JOIN plans p ON p.name = u.plan_type
     WHERE u.id = $1 AND u.plan_type <> 'free' AND u.plan_expires_at > now()
     UNION ALL
     SELECT p.name, p.display_name, p.team_management_enabled, p.max_team_members, p.max_custom_roles
     FROM plans p WHERE p.name = 'free'
     LIMIT 1`,
    [userId],
  );
  return {
    planName: row?.name ?? "free",
    planDisplayName: row?.display_name ?? "Free",
    enabled: Boolean(row?.team_management_enabled),
    maxMembers: Number(row?.max_team_members ?? 0),
    maxCustomRoles: Number(row?.max_custom_roles ?? 0),
  };
}
