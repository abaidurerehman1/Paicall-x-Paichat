# CAL-09, CAL-10, CAL-11, CAL-12: voicemail, live calls & warm transfer, campaign analytics, A/B testing

| Card | What it does | Where |
|---|---|---|
| CAL-09 | When an answering machine picks up: hang up, leave a recorded message, leave a personal message written by AI in the agent's voice, or try again later. | Campaign → Recipients → Retries and pacing → **When a machine answers** |
| CAL-10 | Every call on the line now, with its live transcript. A supervisor can listen in the browser, whisper to the AI, take the call over with their microphone, transfer it warm to a team member, or end it. | **Live calls** (menu, under Conversations) |
| CAL-11 | Funnel (dialed → connected → over 30 s → interested → appointment), best hours heatmap, breakdowns, cost per result, the call-by-call CSV, campaigns compared, and a scheduled email report. | Campaign → **Analytics** |
| CAL-12 | 2–4 variants per campaign (another agent and/or first message and script) with a share of the contacts, results side by side with a significance hint, and the winner applied to the rest. | Campaign → **A/B test** |

**Engines.** Voicemail handling, listening, takeover, whisper, warm transfer and A/B testing work on **Plivo** and **Twilio + OpenAI** agents: our server carries their audio. ElevenLabs places its calls on its own side. Its campaigns show the calls (live board, analytics), and the screens explain the rest isn't available for them.

## CAL-09: when a machine answers

| Choice | What happens | The attempt (CAL-05) |
|---|---|---|
| Don't detect (default) | Nothing changes: no detection, the agent talks as it does today. | As before |
| Hang up | The call ends at once. | Voicemail; the contact is done |
| Leave a recorded message | After the beep, the recording plays (upload an MP3 / WAV, or **generate it from text in the agent's voice**). Without a recording, the text is read. Then the call ends. | Voicemail, **"Voicemail left"**; the contact is done |
| Leave a personal message written by AI | For each person, AI writes a 25–60 word message from the campaign's brief, with the person's name and details. It is spoken in the agent's voice after the beep. | Voicemail left; the contact is done |
| Hang up and try again later | The call ends and the contact goes back into the **retry queue**, using the retry rules (attempts and gap). | Voicemail, retry |

**How it is detected.**
- **Twilio:** machine detection with `DetectMessageEnd`, asynchronously. The agent talks as usual, and Twilio calls back after the greeting's beep (or silence) with `AnsweredBy`. The call is then given new TwiML: `<Play>` (or `<Say>`), then `<Hangup/>`.
- **Plivo:** `machine_detection` with a callback, early in the greeting. The call is moved off the AI stream to XML that waits for the beep (`<Wait beep="true"/>`) while the AI message is prepared, then plays it.
- Detection is requested only when the campaign isn't set to "Don't detect". The voicemail setting also controls the "Voicemail" retry box.

**Marking the call.**
- `metadata.answeredBy` holds the provider's result (for example "human" or "machine_end_beep").
- `metadata.voicemail` holds `{ action, left, at, detail }`, where `detail` is what was said.

**The AI message.**
- It is written by `VOICEMAIL_MODEL` (default gpt-4o-mini, 6 s timeout) and spoken by `VOICEMAIL_TTS_MODEL` (default gpt-4o-mini-tts) in the agent's OpenAI voice.
- If either fails, the brief is used with its `{{variables}}` filled in, and it is read instead.
- Audio is stored in `public/audio` (served at `/audio`). Per-call files (`vmc-…`) are removed after 2 days.

## CAL-10: live calls, listening, warm transfer

| | |
|---|---|
| **Board** | Calls of the workspace that are ringing or connected (all engines, from the database). For each: caller, campaign, agent, engine, time on the line, state, taken over, and transfer state. Refreshes every 3 s. |
| **Transcript** | Live from the call (both sides), or the saved one. |
| **Listen** | The browser receives both sides of the call (μ-law 8 kHz) over `/ws/live-calls` and plays them. |
| **Whisper** | Guidance for the AI only. The caller doesn't hear it, and the AI follows it from its next answer. |
| **Take over** | The supervisor's microphone goes to the caller. The AI is interrupted and neither hears nor speaks. **Hand back** returns the call to the AI, which is told a person spoke with the caller. One supervisor at a time. |
| **Warm transfer** | From the board (to whoever is available, or a chosen person), or by the AI's own transfer tool when the workspace switches it on. |
| **End** | Hangs up the call. |

**Warm transfer, step by step.**
1. Available team members are found. They are INB-07 sales reps who are active, not away, within working hours, have a phone in their alert settings, and aren't on another transfer. Those with the fewest open leads come first, up to "rung at once" (default 3).
2. They are rung at the same time from the call's number. The AI keeps the caller company meanwhile.
3. Whoever answers hears **a short summary** ("Incoming transfer from your AI assistant. Omar wants a viewing of a 3-bed villa this week. Press 1 to talk to Omar now.").
   - The summary is written by AI from the live transcript (`TRANSFER_SUMMARY_MODEL`, 5 s timeout). If that fails, it says who is calling and gives the caller's last words.
4. The first to **press 1** gets the call. The caller and that person are put in a conference, the AI's stream ends, and the other phones stop ringing. A second person pressing 1 is told it has been taken.
5. **If nobody answers within the ring time (30 s by default):**
   - the phones stop;
   - a **callback** (CAL-08) is booked for "call back after" (default 60 min);
   - the AI tells the caller a colleague will call back at that time.
   - The same happens at once when everyone rung declines, or when nobody is free.

**Settings** (Live calls → Warm transfer): on/off, ring for 10–60 s, 1–5 people at once, and callback after N minutes. The agent needs **Transfer** switched on: its number is still used when warm transfer is off.

**Recorded** in `call_transfers`:
- who was rung and what each did;
- who took it, the summary, and the booked callback;
- the call row gets `was_transferred` / `transferred_to`.

**One server process.** Listening, takeover and the transfer timers live in the process that carries the call's audio, which is how the app is deployed today. The list itself comes from the database. A transfer left ringing by a restart is closed by a sweep after 5 minutes.

## CAL-11: campaign analytics

**One row per call.** Everything is computed from one "call fact" per call the campaign placed. These come from the raw call records of every engine (`calls`, `plivo_calls`, `twilio_openai_calls`), joined with:
- the CAL-07 outcome;
- any appointment booked on the call;
- the credits charged for it (`credit_transactions`, else `calls.credits_used`);
- the CAL-12 variant it was placed with.

| Stage | Definition |
|---|---|
| Dialed | Every call placed (live calls included; ElevenLabs rows not dialed yet are not counted) |
| Connected | Answered by a person: not voicemail, busy, no answer or failed |
| Conversation > 30 s | Connected and longer than 30 s |
| Interested | Connected and the outcome is "Interested" or "Appointment booked", or an appointment was booked |
| Appointment | An appointment was booked on the call |

- **Reconciles with the records:** **Calls (CSV)** downloads one row per call with a 0/1 column per stage and the credits. The column sums are exactly the funnel and the cost.
- **Cost:** credits spent, per connected call, per interested lead, and **per appointment**.
- **Best hours:** a weekday × hour heatmap of the share of calls answered, in the campaign's time zone (else the account's). The three best hours are listed (hours with at least 5 calls, or a tenth of the busiest hour).
- **Breakdowns:** by outcome, hour, day, agent, A/B variant and caller ID.
- **Date range:** from / to.
- **Compare campaigns:** up to 10 side by side.
- **Email report:**
  - daily (yesterday) or weekly (last Monday to Sunday), from 08:00 in the account's time zone;
  - sent once per period (`campaign_report_sends`);
  - covers every campaign with calls in the period;
  - **Send now** sends it at once to check.

## CAL-12: A/B testing

| | |
|---|---|
| **Variants** | 2–4. Each has an agent (same engine as the campaign's), an optional first message, an optional script (added to the agent's instructions), and a share (1–100). |
| **Split** | Every contact gets a variant (`contacts.variant_id`), so that all contacts together follow the shares exactly (70/30 of 100 = 70 and 30). Contacts not called yet are re-split when the variants change. New contacts (import, lists, launch, or when first dialed) keep the overall ratio. |
| **Dialing** | The Plivo / Twilio + OpenAI runs call each contact with its variant's agent, first message and script, and record `metadata.variantId` on the call. |
| **Results** | Per variant, side by side: contacts, dialed, connected, interested, appointments, credits and credits per appointment. |
| **Significance hint** | A two-proportion z-test on *interested per connected call*: "B is better: 40% vs 10% (99.9% confident)", or "Too early to tell: B leads, about N more calls per variant are needed". A winner needs ≥ 30 connected calls per variant and 95% confidence. |
| **Winner** | **Use for the rest:** every contact not finished yet moves to the winner, and the other variants stop. Calls already made keep their variant. |
| **End test** | Everyone not called yet goes back to the campaign's agent. Results are kept. |

## API

| Area | Endpoints |
|---|---|
| `/api/campaigns/:id` | `PUT /dial-rules` (now with `voicemail: { action, audioUrl, text }`) · `POST /voicemail/recording { text }` · `GET /analytics?from&to` · `GET /analytics/calls.csv` · `GET PUT /variants` · `GET /variants/results` · `POST /variants/winner { variantId }` · `POST /variants/stop` |
| `/api/campaign-analytics` | `GET /compare?ids=a,b` · `GET PUT /schedule { enabled, recipients, frequency }` · `POST /schedule/send-now` |
| `/api/live-calls` | `GET /` (calls and latest transfers) · `GET /targets` · `GET PUT /settings` · `GET /:table/:id/transcript` · `POST /:table/:id/whisper { text }` · `POST /:table/:id/transfer { repId? }` · `POST /:table/:id/hangup` |
| WebSocket | `/ws/live-calls?token=…`: `listen`, `leave`, `takeover`, `release`, `mic` → `audio`, `clear`, `transcript`, `takeover`, `ended` |
| Provider webhooks (public, signed or tokenised URLs) | `/api/voicemail/twilio/:campaignId` · `/api/voicemail/plivo/:callId` (+ `/wait`, `/message`) · `/api/live-transfer/:id/rep/:i` · `/accept/:i` · `/rep/:i/status` · `/conference` |

## Data (migration `0056`)

| Table / column | Purpose |
|---|---|
| `campaigns.dial_rules.voicemail` | CAL-09 setting (no new column) |
| `call_transfers` | CAL-10 warm transfers |
| `workspaces.live_call_settings` | CAL-10 warm transfer settings |
| `workspaces.campaign_report_schedule`, `campaign_report_sends` | CAL-11 email report |
| `campaign_variants`, `contacts.variant_id` | CAL-12 |

## Settings (env, all optional)

| Variable | Default | Purpose |
|---|---|---|
| `VOICEMAIL_MODEL` / `VOICEMAIL_TTS_MODEL` | gpt-4o-mini / gpt-4o-mini-tts | Writing and speaking the AI voicemail |
| `TRANSFER_SUMMARY_MODEL` | gpt-4o-mini | The summary a team member hears |
| `CAMPAIGN_REPORT_JOB_MS` | 15 min | How often the report schedule is checked |
| `TWILIO_API_BASE` / `PLIVO_API_BASE` | the providers | Only for tests (a mock server) |

## Code

| File | Contents |
|---|---|
| `server/voicemail/`, `shared/voicemail.ts`, `shared/campaign-dialing.ts` (voicemail rules) | CAL-09. Detection is requested in `twilio-openai-call.service.ts` / `plivo-call.service.ts` |
| `server/live-calls/` (`hub.ts`, `realtime.ts`, `warm-transfer.ts`, `service.ts`, `settings.ts`, `routes.ts`), `shared/live-calls.ts`, `client/src/lib/live-audio.ts` | CAL-10. Hooks in both `audio-bridge.service.ts` files (register, audio taps, takeover gate, warm transfer before the old transfer) |
| `server/telephony/rest.ts` | Twilio / Plivo REST for live calls, signed URLs, markup |
| `server/campaign-analytics/` (`service.ts`, `report-job.ts`, `period.ts`, `routes.ts`), `shared/campaign-analytics.ts` | CAL-11 |
| `server/campaign-variants/service.ts`, `shared/ab-testing.ts` | CAL-12. Used in both batch services' `initiateCallForContact` |
| UI | `components/campaigns/CampaignDialing.tsx` (voicemail), `CampaignAnalytics.tsx`, `CampaignVariants.tsx`, `pages/LiveCallsPage.tsx` |
| Tests | `server/tests/cal09-12.test.ts` (20 unit tests, including the live hub); end to end (75 checks, with a mock Twilio / Plivo / OpenAI); browser (13 checks) |
