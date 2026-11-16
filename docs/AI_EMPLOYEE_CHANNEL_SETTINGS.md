# AI employee: full phone and website chat settings

Before this change, the employee form showed only an engine, a voice and a first message for the phone, and a welcome message for the website chat. Everything else meant going to the Agents page, the chatbot builder or Phone numbers.

Now the employee form uses **the same settings sections** as those pages. The code is shared, not copied, so a fix or a new option appears in every place.

## The prompt

The **Instructions** box ("the prompt for phone and chat") is the agent's prompt. It's combined with the role, objectives, tone, languages and playbook, then written to the phone agent and the chatbot.

**"Use a prompt template"** opens the Agents page's template library. Applying a template:
- fills the Instructions; existing text is only replaced after you confirm;
- fills the phone's first message;
- sets the suggested tone and personality, mapped to the Voice section's choices (e.g. "Friendly, efficient, organized" becomes *Friendly*). If nothing matches, they're left as they were.

## Phone card (when Phone is on)

A line at the top says where the rest is:
- the prompt is the Instructions;
- booking and transfer are the Tools;
- it's always an incoming agent. Flow agents follow a fixed flow without a prompt, so they're made on the Agents page.

| Tab | What it is | Shared with |
|---|---|---|
| Engine & voice | Engine cards (ElevenLabs + Twilio, OpenAI + Twilio, OpenAI + Plivo, and the SIP engines when the plugin allows them), voice with preview, tone, personality, ElevenLabs fine-tuning, response delay, expressive mode, voice per language (existing agents) | Agents wizard: Telephony and Voice steps |
| Language & AI | Spoken language (filtered by engine), AI model, temperature | Agents wizard: Language & AI step |
| First message | Opening line with the contact variables | Agents wizard: Prompt step |
| Call actions | Language detection, end the call, send email or WhatsApp from a template, and the transfer number | Agents wizard: Actions step |
| Phone number | The numbers connected to this agent, connect another, or remove one | The Incoming Connections page's APIs |

- **Booking and transfer** stay as the employee's **Tools**, so they apply on every channel. The Phone card doesn't repeat them.
- **The engine** can't be changed once the phone agent exists. The card shows it locked.
- **A number chosen for a new employee** is connected right after the first save.
- **Edits on the Agents page** show in the employee form, and saving the employee keeps them.
- **A "Test in sandbox" link** appears once the agent exists.

## Website chat card (when Website chat is on)

| Tab | What it is | Shared with |
|---|---|---|
| Appearance | Welcome message, colour, "Collect name & email before chat", voice | Chatbot builder: Appearance |
| Answers | Temperature | Chatbot builder: Config |
| Widget | Proactive message, visitor uploads, consent notice, widget language | Chatbot builder: Widget |

- The Website chat switch is the chatbot's "Public" setting.
- Turning voice on or off keeps the rest of the chatbot's stored appearance.
- A setting the employee never changed keeps the chatbot's own value.

## Old "Create chatbot" page

A new **"3. From your knowledge"** section has ticks for documents already in the knowledge library.
- **Linked, not copied:** deleting the bot keeps the documents.
- A bot can be made from ticked documents alone.
- **Add more content** shows the bot's documents ticked. Unticking one removes the link.
- **Checks:** document ids must be valid and belong to the account, at most 50.

## Code

| Part | File |
|---|---|
| Call settings sections and their data | `client/src/components/agents/CallSettingsSections.tsx`, used by `pages/Agents.tsx` and `pages/AiEmployeesPage.tsx` |
| Phone number picker | `client/src/components/agents/AgentPhoneNumbers.tsx` |
| Chatbot look fields | `client/src/chat/components/dashboard/ChatLookFields.tsx`, used by `ChatbotBuilderPage.tsx` and `AiEmployeesPage.tsx` |
| Employee settings | `shared/ai-employees.ts`: `channels.phone.call` (`PhoneCallSettings`, checked by `normalizeCallSettings`) and the chat look on `channels.web_chat` (`WebChatLook`) |
| Server | `server/ai-employees/service.ts` reads these from the agent and chatbot rows, and writes them through the agents and chat APIs (same checks as their pages) |
| Old create page | `POST /api/chat-platform/simple-bot` accepts `knowledge_ids` (JSON list) |

No database migration is needed.

## Tests

- **Unit:** `server/tests/employee-channel-settings.test.ts` (7 tests).
- **End to end:** 26 checks.
  - call settings to the agent and back;
  - Agents page edits kept;
  - chat look to the chatbot;
  - appearance kept;
  - refusals;
  - another account blocked;
  - library documents linked, not copied.
- **Browser:** 25 checks.
  - employee Phone and Website chat tabs, save and edit;
  - Agents wizard steps and save;
  - chatbot builder look;
  - create page ticks, and untick.
