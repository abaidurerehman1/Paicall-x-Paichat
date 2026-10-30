# PLT-04 — Business profile and module switches

## For users

- **Settings → Business:** legal name, industry, country, currency, default language and timezone. The timezone is the account timezone, the same value as on the Profile tab.
- **Modules** (same page): switch off what the business does not use. It disappears from the menu, its pages show "switched off", and its API answers `403 MODULE_DISABLED`.
- A module the plan does not include shows **Not in your plan** with an **Upgrade** button. Its API answers `403 MODULE_NOT_IN_PLAN`.

## For admins

- **Plans → Included modules:** "All modules" (the default) or a selection. Changes apply to every account at once.
- **Users → ⋯ → Modules:** per-account override. *Force on* unlocks a module the plan lacks. *Force off* blocks it whatever the plan or the owner says.

## Rules

A module is on unless: an admin forced it off, **or** the plan does not include it (and no admin "force on"), **or** the owner switched it off. See `resolveModuleStates` in `shared/modules.ts`, which has unit tests in `server/tests/modules.test.ts`.

Existing accounts: every account got a workspace with every module on, and plans have no module list (= all modules). Nothing disappeared.

Never blocked: provider webhooks, the public chat widget and chatbot pages, `/api/v1/chat`, MCP (API keys), auth, the dashboard and contacts. The gate (`server/middleware/module-gate.ts`) acts only on signed-in user API calls that match a module's `apiPrefixes`. If the check itself fails, the request goes through.

## Adding a new module (CMP, PRO, HHO, OPS, FIN, DSH cards)

1. In `shared/modules.ts`, set the module's `status: "live"` and fill in `navKeys` (keys in `client/src/config/navigation.tsx`), `routes` (client paths) and `apiPrefixes` (API paths).
2. That's all for hiding and blocking: the menu, page guard (`ModuleGuard`) and API gate read that list.
3. **Use the business currency and timezone**, never your own setting:
   ```ts
   import { getWorkspaceSettings } from "../services/workspace";
   const { currency, timezone, language, country } = await getWorkspaceSettings(userId);
   ```
   In the browser: `GET /api/workspace` → `data.profile`.
