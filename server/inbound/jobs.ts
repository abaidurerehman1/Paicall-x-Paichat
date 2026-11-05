/**
 * INB-05 / INB-07 background work:
 *   every INBOUND_JOB_MS (2 s)    the instant responses that are due (new leads are answered within seconds)
 *   every 30 s                    leads waiting for a rep, and SLA checks (not contacted in time → next rep / alert)
 *   every 5 s                     INB-08 alerts (new customer messages, changed leads); INB-06 qualification (new answers)
 */
import { runLeadResponses } from "./response";
import { runRoutingChecks } from "./routing";
import { runQualificationChecks } from "./qualification";
import { runAlertChecks } from "./alerts";

let started = false;

export function startInboundJobs() {
  if (started) return;
  started = true;
  const every = Math.max(Number(process.env.INBOUND_JOB_MS) || 2000, 500);
  const routingEvery = Math.max(Number(process.env.ROUTING_JOB_MS) || 30_000, 1000);
  let responding = false, routing = false;
  setInterval(async () => {
    if (responding) return;
    responding = true;
    try { while ((await runLeadResponses()) > 0) { /* drain what is due */ } } catch (e) { console.error("[Speed to lead]", e); } finally { responding = false; }
  }, every).unref?.();
  // INB-06 / INB-08: new customer messages and changed leads (alerts within seconds; qualification once a conversation settles).
  const alertsEvery = Math.max(Number(process.env.ALERT_JOB_MS) || 5000, 500);
  let checking = false;
  setInterval(async () => {
    if (checking) return;
    checking = true;
    try { await runAlertChecks(); await runQualificationChecks(); } catch (e) { console.error("[Lead checks]", e); } finally { checking = false; }
  }, alertsEvery).unref?.();
  setInterval(async () => {
    if (routing) return;
    routing = true;
    try { await runRoutingChecks(); } catch (e) { console.error("[Lead routing]", e); } finally { routing = false; }
  }, routingEvery).unref?.();
}
