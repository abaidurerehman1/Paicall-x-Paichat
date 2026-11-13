/**
 * Setup mistakes caught before an agent or AI employee is created from the assistant: instructions that promise
 * bookings while the booking tool is off make an agent claim "I've booked you" with nothing booked. Pure; unit-tested
 * in server/tests/agent-ground-rules.test.ts.
 */

/** Words that mean the agent is expected to book (not "schedule a callback", which the call tools already cover). */
const BOOKING = /\b(book|books|booked|booking|bookings|appointments?|reschedul\w*|reservations?|viewings?)\b/i;

export const mentionsBooking = (...texts: Array<string | null | undefined>) => texts.some((t) => BOOKING.test(String(t ?? "")));

/** A voice agent (create_agent): its prompt or greeting talks about booking, but appointment booking is not switched on. */
export function agentBookingProblem(args: { systemPrompt?: unknown; firstMessage?: unknown; appointmentBookingEnabled?: unknown }): string | null {
  if (args.appointmentBookingEnabled === true) return null;
  if (!mentionsBooking(String(args.systemPrompt ?? ""), String(args.firstMessage ?? ""))) return null;
  return "The instructions talk about booking, but appointmentBookingEnabled is not true: set appointmentBookingEnabled: true so the agent can really book (or take booking out of the instructions)";
}

/** An AI employee (create_ai_employee): its role or instructions talk about booking, but the book_appointment tool is missing. */
export function employeeBookingProblem(args: { role?: unknown; objectives?: unknown; instructions?: unknown; tools?: unknown }): string | null {
  const tools = Array.isArray(args.tools) ? args.tools.map(String) : [];
  if (tools.includes("book_appointment")) return null;
  if (!mentionsBooking(String(args.role ?? ""), String(args.objectives ?? ""), String(args.instructions ?? ""))) return null;
  return "The employee is meant to book, but tools has no \"book_appointment\": add it so it can really book (or take booking out of its role and instructions)";
}
