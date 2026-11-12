# AGT-07, CHT-08, FIN-06: voice choice and pronunciation, the website chat widget, accounting and Google Sheets sync

| Card | What it does | Where |
|---|---|---|
| AGT-07 | Voices can be filtered by language, accent, gender, age and use case and previewed before choosing. Custom pronunciations are used on every call. A multilingual agent speaks with a chosen voice per language | **Voices** (Library / My voices / **Pronunciation** tab); **Agents → edit → Voice** step (**Voice per language**) |
| CHT-08 | The website widget shows a proactive message on chosen pages. Visitors can attach a photo or PDF, which reaches the conversation. The widget meets WCAG AA basics (keyboard, screen reader, contrast), is shown in English or Arabic (right to left), and can show a consent notice | **Chatbots → edit → Widget** tab |
| FIN-06 | Supplier invoices (approved expenses that were invoiced, or cost invoices) go to Xero or QuickBooks Online as bills, with the invoice file attached. A Google Sheet "Finance records" is kept up to date (within a minute by default) | **Integrations → Accounting** → Connect → **Sync settings**; the record's **Accounting** box in **Finance** |

## AGT-07: voices, pronunciations, voice per language

**Choosing a voice:**
- The voice picker (agent wizard) and the **Voices** page have filters: **Language, Accent, Gender, Age, Use case**. The options come from the voices themselves, so only values that exist are offered.
- The **Library** (ElevenLabs shared voices) filters on the server, now including the use case.
- Every voice has **Preview**, which plays a sample before it is chosen.

**Pronunciations** (**Voices → Pronunciation**):
- A list of words and how to say them, for example *Hostaway* → *host away*, *JBR* → *J B R*. The list holds up to 200 entries and is used for the whole account.
- **ElevenLabs agents:** saving creates (or updates) a pronunciation dictionary on the account's ElevenLabs key and attaches it to every agent (`pronunciation_dictionary_locators`). New and edited agents get it too.
- **OpenAI realtime agents** (Twilio and Plivo engines): the words are added to the call's instructions ("Pronounce … as …").

**Voice per language** (**Agents → edit → Voice → Voice per language**):
- Choose a voice for each extra language the agent speaks, for example Arabic → a Gulf Arabic voice.
- **ElevenLabs:** saved as `language_presets`. When the caller's language is detected, the agent switches to that voice.
- **OpenAI realtime:** the call's language (from the number or the agent's setting) chooses the voice when the call starts.

## CHT-08: website chat widget

**Proactive message** (Widget tab → Proactive message):
- The text, and when it shows: after N seconds (0–600) and/or on exit intent (the mouse moves towards the browser bar, desktop only).
- **Pages:** rules of the form *contains*, *starts with* or *equals* the page address, up to 20. With no rules it shows on every page.
- It shows once per visit (per browser tab). Clicking it opens the chat with the message as the bot's greeting.

**Photos and files from visitors** (Widget tab → **Let visitors attach photos**):
- JPEG, PNG, WebP or PDF, up to 10 MB each and up to 4 per message.
- The file type is checked from the file's content, not its name. HTML and SVG are refused.
- Files are stored privately (`CHAT_VISITOR_FILES_DIR`). They are reachable only through a signed upload token, which is tied to that chatbot and visitor session and valid for 24 hours. Uploads are rate limited.
- The message and its files appear in **Inbox** in the conversation, where the photo shows inline (signed-in team members only). The AI is told the visitor sent a photo, so it can acknowledge it and hand over.

**Accessibility (WCAG AA basics):**
- **Launcher:** a real button with a label, `aria-expanded` and `aria-controls`, and a visible focus ring.
- **Chat window:** `role=dialog`. Messages are in `role=log` with `aria-live=polite`, so screen readers read new answers.
- **Labels:** every control has one (message box, attach, send, close).
- **Keyboard:** Enter sends and Escape closes, with focus returned to the launcher. Tab order is natural, and a hidden widget can't be reached by Tab.
- **Contrast:** text colours reach 4.5:1. The brand colour's text is switched to black or white, whichever reads better.
- **Motion:** respects reduced-motion settings.
- **Phones:** the launcher is hidden while the chat is open.

**Language:** *Auto* (the visitor's browser language), *English* or *Arabic*. In Arabic the widget is right to left and its texts are Arabic, and the AI answers in the visitor's language.

**Consent notice:** optional text plus a privacy-policy link, shown above the message box.

## FIN-06: accounting and Google Sheets sync

**Connect** (**Integrations → Accounting**): Xero, QuickBooks Online or Google Sheets (OAuth). Then open **Sync settings**:

| Setting | |
|---|---|
| Send bills | on/off |
| Start date | only invoices recorded from this day are sent (default: the day of connecting) |
| Bills arrive as | **Draft** (for the accountant to review) or **Approved** |
| Accounts | the expense account per finance category (repairs, cleaning, utilities…), plus a default. The list comes from the accounting tool |
| Attach invoice files | on/off |

**What is sent:**
- Every supplier invoice on the cost side: an approved expense that was invoiced, or a cost invoice entered on its own.
- It is sent as a **bill for its supplier**. The contact (Xero) or vendor (QuickBooks) is found by name or created. Amounts, tax, dates and the reference are included, and the invoice file is attached.
- **Changes** are sent again (the bill is updated). Each invoice is linked to one bill, so it is never sent twice.
- A **voided** invoice voids its bill (Xero), or deletes it if voiding isn't allowed (QuickBooks).
- If a file is attached after the bill was sent, it is attached on the next run.

**Google Sheet:**
- The spreadsheet **Finance records** is created in the connected Google account, with the Drive scope limited to the app's own files.
- It has one row per finance record, with these columns: Number, Date, Type, Status, Cost / income, Description, Category, Supplier, Property, Currency, Amount, Tax, Total, Due date, Reference, Linked to, Attachments, Last change.
- It is rewritten when anything changed since the last push, so it never shows stale rows. It holds up to 20,000 rows.
- If the sheet is deleted, it is recreated.

**When:**
- The sync runs every `FINANCE_SYNC_MS` (default 60 s), so a change reaches the sheet within about a minute (the card's limit is 5 minutes).
- **Sync now** in the dialog runs it at once.
- One sync per connection runs at a time (advisory lock).

**On the record** (**Finance → a cost invoice**): the **Accounting** box shows where it went (Xero / QuickBooks), the bill number and status, the time it was sent, or the error.

## API

| Endpoint | |
|---|---|
| `GET /api/workspace/pronunciations` · `PUT { entries: [{ term, sayAs }] }` | the account's pronunciations (≤ 200) |
| `PUT /api/agents/:id/language-voices { voices: { ar: "<voiceId>", … } }` | voice per language |
| `PATCH /api/chatbots/:id { widget }` | widget settings (proactive, uploads, consent, language) |
| `GET /api/chatbots/:id` (public) | now includes `widget` |
| `POST /api/chat/uploads` (public, multipart `file`, `chatbotId`, `sessionId`) | returns an upload token. `POST /api/chat { attachments: [token], locale }` sends it |
| `GET /api/conversations/chat-files/:fileId` | a visitor's file (signed in, own account only) |
| `GET /api/finance-sync/:connectionId` · `PUT` · `POST …/sync` | sync settings, accounts, last result, sync now |
| `GET /api/finance-sync/records/:recordId` | where a record was sent |

## Setup

- **Migration `0063_agt07_cht08_fin06`:**
  - new tables `finance_sync_states` and `finance_sync_links`;
  - new columns: `agents.language_voices`, `chat_chatbot_settings.widget`, `chat_messages.attachments`, `workspaces.pronunciations`, `workspaces.pronunciation_dictionaries`;
  - the chat-to-conversation trigger now carries attachments.
- **Xero:** create an app at developer.xero.com (Web app), with the redirect `<APP_URL>/api/integrations/oauth/callback` (shown in Integrations). Set `XERO_CLIENT_ID` and `XERO_CLIENT_SECRET`. The scopes used are `offline_access`, `accounting.transactions`, `accounting.contacts`, `accounting.attachments` and `accounting.settings.read`.
- **QuickBooks Online:** create an app at developer.intuit.com, with the redirect `<APP_URL>/api/integrations/oauth/callback` (shown in Integrations). Set `QBO_CLIENT_ID` and `QBO_CLIENT_SECRET` (scope `com.intuit.quickbooks.accounting`; production keys need Intuit's app assessment). Use `QBO_SANDBOX=true` for the sandbox company, and leave it unset in production.
- **Google Sheets:**
  - use the existing Google OAuth client (`GOOGLE_OAUTH_CLIENT_ID` / `SECRET`);
  - enable the **Google Sheets API** in that Google Cloud project;
  - add the redirect `<APP_URL>/api/integrations/oauth/callback` (shown in Integrations);
  - add the scope `drive.file` to the OAuth consent screen.
- `FINANCE_SYNC_MS` (optional, default 60000).
- `CHAT_VISITOR_FILES_DIR`: a persistent, private folder (not under `public/`) for visitors' files. It must be backed up and must survive deploys.
- **ElevenLabs:** the account's API key needs access to pronunciation dictionaries. Agents pick up the dictionary on their next save, or when pronunciations are saved.
- **Accessibility:** the widget passed an automated WCAG AA basics check (roles, labels, contrast, keyboard, focus). A Lighthouse / axe audit on the live site is recommended before launch.

## Tests

- **Unit tests** (`server/tests/agt07-cht08-fin06.test.ts`, 13 tests):
  - voice facets and filters, pronunciation rules and instructions, presets per language;
  - widget settings validation, URL rules, contrast, file sniffing;
  - accounting settings, the bill built from an invoice, the sheet rows.
- **End to end over HTTP (49 checks), against fake Xero, QuickBooks, Google Sheets and ElevenLabs:**
  - pronunciations saved to a dictionary and attached to agents;
  - voice per language as ElevenLabs presets, and the voice and pronunciations an OpenAI call gets;
  - widget settings;
  - upload: the token, a wrong type refused, the file in the conversation;
  - Xero: a bill with its attachment, an update, a void, no duplicates, a file added later;
  - QuickBooks: a bill and a delete;
  - the Google Sheet created, updated within seconds, and recreated after it is deleted;
  - isolation between accounts.
- **Browser (30 checks):**
  - voice filters and preview;
  - the pronunciation editor;
  - voice per language;
  - the widget tab;
  - on a test website: the proactive message only on the chosen page, attaching a photo and seeing it in the Inbox, an accessibility check, Enter and Escape, Arabic right to left, and phone width;
  - accounting sync settings, and the Accounting box on a record.
