/** OPS-02 / OPS-03: client types for field staff, availability, suggestions and dispatch settings. */
import { queryClient } from "@/lib/queryClient";
import type { DispatchSettings, WorkingHours } from "@shared/staff";

export const STAFF = "/api/staff";

export type FieldStaff = {
  id: string; name: string; role: string; phone: string | null; channel: "whatsapp" | "sms"; email: string | null;
  languages: string[]; skills: string[]; areas: string[]; workingHours: WorkingHours | null;
  costRate: number | null; costUnit: string | null; notes: string | null; archivedAt: string | null; openTasks: number;
};

export type AvailabilityDay = { date: string; state: "working" | "off" | "leave"; leaveId: string | null; reason: string | null; tasks: number };
export type Availability = { dates: string[]; staff: Array<{ id: string; name: string; role: string; days: AvailabilityDay[] }> };

export type Suggestion = {
  type: "staff" | "user" | "team_member"; id: string; name: string; role: string | null; score: number;
  reasons: { skill: string; skillOk: boolean; area: string; areaOk: boolean; availability: string; available: boolean; tasksThatDay: number };
};
export type Suggestions = { neededSkills: string[]; suggestions: Suggestion[] };

export type { DispatchSettings };

export const refreshStaff = () => queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(staff|tasks)/.test(String(q.queryKey[0])) });

export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
