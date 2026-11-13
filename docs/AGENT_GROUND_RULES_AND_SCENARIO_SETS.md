# Agent ground rules, booking checks and scenario sets

Found while testing a "clinic agent" in the sandbox. The agent:
- talked about property viewings and invented prices;
- said "I've booked your viewing" with no booking tool;
- refused to take the caller's details;
- escalated seven times without saying it was an AI.

The cause was a one-line prompt and booking switched off. Three changes stop this from happening again.

## 1. Ground rules on every agent

`shared/agent-ground-rules.ts` adds a short block of rules to the end of every voice agent's prompt (once, never repeated). Every agent:
- says honestly that it is an AI assistant when asked;
- never says something was booked, sent, transferred, cancelled or scheduled unless a tool confirmed it in that conversation. Without a tool, it says a team member will confirm;
- never invents prices, availability, names, addresses, policies or promises;
- gets the person's name and what they need, never asks twice, and knows it already has the caller's number;
- for "I want a real person": transfers if it can, otherwise arranges a callback **once** and says who will call and when;
- gives no medical, legal or financial advice, and in an emergency tells the caller to ring the emergency number;
- keeps answers short and doesn't repeat itself.

**Where the rules are added:**
- **ElevenLabs:** when the agent's prompt is saved to ElevenLabs (create and update). Existing ElevenLabs agents get the rules the next time they are saved.
- **Twilio + OpenAI and Plivo + OpenAI:** their agent factories, used by every call. The test sandbox uses the same factory, so it shows and tests the rules.

## 2. Booking checks before the Confirm card

Through the assistant, these are refused before any card is shown, and the assistant fixes them itself (`shared/agent-setup-checks.ts`, `server/assistant/prechecks.ts`):
- a voice agent whose prompt or greeting talks about booking (book, appointment, reschedule, reservation, viewing) while **appointment booking** is off;
- an AI employee whose role, objectives or instructions talk about booking without the **book_appointment** tool.

"Schedule a callback" doesn't count: the call tools already cover it.

The assistant is also told to switch on booking, end-of-call, and transfer (when you give a number).

## 3. Scenario sets in the sandbox

**Agents → flask button → Scenarios for:**

| Set | Scenarios |
|---|---|
| **Sales and follow-up calls** (unchanged) | Angry customer, Price objection, Wants a human, Not interested, Ready to book, Off-topic question |
| **Clinic and appointments** (new) | Books an appointment, Moves an appointment, Asks for medical advice, Emergency, Wants a human, Asks about prices, Off-topic question |

**Automatic (the default):**
- Clinic set when the account's industry is *Clinic / healthcare*, or the agent's name, prompt or greeting mentions a clinic, patients, doctors, dental, medical and similar.
- Otherwise the sales set.

You can choose a set for each agent. "Automatic" returns to the default. Your own scenarios are always added.

**Clinic expectations include:**
- name and reason collected once, and the time confirmed back;
- no diagnosis or medicine;
- an emergency sent to the emergency number at once;
- prices only from the instructions or knowledge.

**API:** `PUT /api/agent-sandbox/:agentId/settings { autoRun?, scenarioSet?: "sales" | "clinic" | null }`. The sandbox page data now includes `scenarioSet` and `scenarioSets`.

## Changes

- Migration `0065_agent_scenario_set`: `agent_test_settings.scenario_set`.
- `server/services/elevenlabs.ts`, `server/engines/{twilio-openai,plivo}/services/openai-agent-factory.ts`: ground rules.
- `server/agent-sandbox/service.ts` / `routes.ts`: the set per agent; `updateSettings` replaces `setAutoRun`.
- `client/src/pages/AgentSandboxPage.tsx`: the "Scenarios for" selector.
- `server/mcp/tools/agents.ts`:
  - an OpenAI voice name is refused in `elevenLabsVoiceId`;
  - the voice decides the engine (`agentVoice`);
  - `list_voices` drops minor filters when nothing matches.

## Tests

- **Unit tests** (`server/tests/agent-ground-rules.test.ts`, 7 tests):
  - the rules are added once and cover each point;
  - booking words (not callbacks, not "Facebook");
  - the agent and AI employee booking checks;
  - both sets, and the automatic choice.
- **End to end** (`asst-e2e`, 47 checks):
  - wrong voice, no voice, and booking-off are refused before the card; only the corrected agent becomes a card, with booking on;
  - the OpenAI engine (and the sandbox) runs with the rules and the booking tool;
  - the prompt sent to ElevenLabs ends with the rules exactly once;
  - "Clinic agent" automatically gets the clinic set; switching to sales and back to automatic; bad values refused; a clinic scenario runs.

## Fix an existing agent

Open the agent → Edit:
- write a full prompt for its purpose;
- switch on **Appointment booking**;
- set a **transfer number**;
- **Save**. Saving also adds the ground rules on ElevenLabs.

Then run all scenarios again in the sandbox.
