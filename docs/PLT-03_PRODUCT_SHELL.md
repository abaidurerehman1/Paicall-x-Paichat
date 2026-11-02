# PLT-03 — One product shell

Voice and chat are one product: one login, one sidebar, one plan on one Billing page, and one marketing site.

## What changed

| | |
|---|---|
| **Login** | The chat section already uses the platform's login (`client/src/chat/contexts/AuthContext.tsx` reads PaiCall's token), so there is no second sign-in. This is now covered by the browser test. |
| **Sidebar** | `client/src/config/navigation.tsx` `NAV_GROUPS`: Home, then **AI Employees · Conversations · Campaigns · CRM · Operations · Finance · Settings**. Voice and chat items sit side by side, and the separate "Chat" block is gone. The team-member sidebar (`TeamMemberSidebar.tsx`) uses the same groups and labels. Item keys did not change, so module gating (`shared/modules.ts` navKeys) and the mobile bottom bar still work. |
| **Billing** | `/app/billing` has a **Your plan** card (`client/src/components/billing/PlanUsageCard.tsx`) with call credits and chat use (messages this month of the allowance, chatbots, widget and API). The plan is resolved once on the server for both. Data comes from `GET /api/chat-platform/usage` (`chatUsageSummary` in `server/modules/chat/chat-plans.ts`, the same count the quota uses). The chat-only billing page and its "Chat Plan & Usage" sidebar item are removed. |
| **Marketing** | PaiChat's copy of the site under `/chat/*` is removed, along with its 13 pages and the components only they used. Old URLs get a **301** to the remaining page. |
| **`npm run test:ui`** | It now also compiles the whole client, so every route's page must build. It checks the sidebar structure, that every sidebar link and redirect target is a registered route, that no public route is registered twice, the redirect map, and the plan usage card. |

## Redirects (`shared/legacy-routes.ts`)

These run on the server (`server/index.ts`, GET and HEAD only, query string kept). The client uses the same map for in-app links.

| Old | Now |
|---|---|
| `/chat`, `/chat/features`, `/features`, any other `/chat/*` | `/product/chat-agent` |
| `/chat/pricing`, `/chat/integrations`, `/chat/docs`, `/chat/api-reference`, `/chat/blog`, `/chat/changelog`, `/chat/about`, `/chat/careers`, `/chat/contact`, `/chat/privacy` | the same page without `/chat` |
| `/chat/community`, `/community` | `/resources` |
| `/dashboard/billing`, `/app/chat/billing` | `/app/billing?tab=plans` |
| `/dashboard/admin` | `/admin/chat` |
| `/dashboard/*` | `/app/chat/*` |
| `/onboarding` | `/app/chat/onboarding` |
| `/forgot-password`, `/reset-password` | `/login` |

`/chatbot/:id` (public chatbot links) is unchanged. In the sitemap and robots defaults, `/features` is replaced by `/product`.

## Tested

- **`npm run test:ui`:** 58 checks pass, and the full client builds (186 chunks).
- **Redirects with curl:** every old URL returns 301 to the right page, with the query string kept. Current pages return 200.
- **Browser, 17 / 17:**
  - the old marketing URL redirects;
  - one login opens chat;
  - the seven sidebar groups, with voice and chat together;
  - no Chat Plan item;
  - in-app `/app/chat/billing` goes to Billing;
  - billing shows the plan, call credits, chat messages and chatbots, matching the database;
  - an old `/dashboard/...` link works;
  - the mobile bar is unchanged.
- **Regressions:** vitest 137 / 137 and `tsc` clean.

## Not in this card

- **AGT-01 "AI employee":** Agents and Chatbots are still two lists inside AI Employees until AGT-01 exists.
- **Unused packages:** `wow.js` and `react-odometerjs`, used only by the removed chat marketing pages, are still in `package.json`. Removing them is a separate dependency cleanup.
- **Metered WhatsApp cost:** it stays on its own usage view (CHT-01) and is not charged to credits.
