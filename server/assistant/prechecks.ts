/**
 * Checks a proposed change must pass before its Confirm card is shown. A problem goes back to the model (which fixes
 * the call or asks the person), so nobody confirms something that is bound to fail or to mislead callers:
 *   - an agent whose voice belongs to the other voice engine (ElevenLabs answers "voice_not_found" only after Confirm);
 *   - an agent or AI employee told to book while its booking tool is off (it would claim bookings that never happen).
 */
import { agentVoice } from "../mcp/tools/agents";
import { agentBookingProblem, employeeBookingProblem } from "@shared/agent-setup-checks";

type Precheck = (args: Record<string, unknown>) => string | null;

const PRECHECKS: Record<string, Precheck> = {
  create_agent: (args) => {
    const v = agentVoice(args);
    if ("problem" in v) return v.problem;
    return agentBookingProblem(args);
  },
  create_ai_employee: (args) => employeeBookingProblem(args),
};

/** The problem with this change, or null when it may be shown for Confirm. */
export function precheck(tool: string, args: Record<string, unknown>): string | null {
  return PRECHECKS[tool]?.(args) ?? null;
}
