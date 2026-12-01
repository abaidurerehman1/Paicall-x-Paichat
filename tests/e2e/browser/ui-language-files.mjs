// In the browser — translations load only when needed: in English no other language's file is downloaded; with German
// set as the platform's default language (Admin → Languages, with one custom translation), the German file is fetched
// and the sidebar is German, the custom translation on top of the file's.
import { B, browserSession, crashed, dropUsers, finish, makeUser, ok, sql, until } from "../lib.mjs";

const EMAIL = "e2e-uilangfiles@local.test", PW = "UiLangFiles!x12";
makeUser(EMAIL, PW);
const LOCALE_FILE = /locales\/(ar|de|es|fr|hi|it|ja|pl|pt|sv)[.-]/; // dev server (…/locales/de.json) or build (assets/de-….js)
let browser;
try {
  const s = await browserSession(EMAIL, PW);
  browser = s.browser;
  const { page, errors } = s;
  const fetched = [];
  page.on("request", (rq) => { if (LOCALE_FILE.test(rq.url()) || /\/assets\/(ar|de|es|fr|hi|it|ja|pl|pt|sv)-[\w-]+\.js/.test(rq.url())) fetched.push(rq.url()); });

  await page.goto(`${B}/app/campaigns`);
  const campaigns = page.locator('[data-sidebar="menu-button"]', { hasText: /^(Campaigns|Kampagnen)$/ }).first();
  await campaigns.waitFor({ timeout: 20000 });
  ok((await campaigns.innerText()).trim() === "Campaigns" && fetched.length === 0, "in English no other language's file is downloaded", fetched);

  sql(`INSERT INTO platform_languages (code, name, native_name, is_default, translations) VALUES ('de', 'German', 'Deutsch', true, '{"nav": {"campaigns": "Meine Kampagnen"}}')`);
  await page.evaluate(() => localStorage.removeItem("i18nextLng"));
  await page.reload();
  const custom = page.locator('[data-sidebar="menu-button"]', { hasText: "Meine Kampagnen" }).first();
  await custom.waitFor({ timeout: 20000 });
  ok(fetched.length === 1 && /de/.test(fetched[0]), "German as the default: only the German file is fetched", fetched);
  ok(await custom.isVisible(), "the custom translation shows (Campaigns → Meine Kampagnen, on top of the file's Kampagnen)");
  // The database's words show at once; the file's arrive when it is downloaded.
  ok(await until(async () => await page.locator('[data-sidebar="menu-button"]', { hasText: /^Startseite$/ }).count() > 0, 15000),
    "and the file's own words show too (Home → Startseite)");

  ok(errors.length === 0, "no page errors", errors);
} catch (e) {
  crashed(e);
} finally {
  await browser?.close();
  sql(`DELETE FROM platform_languages WHERE code = 'de' AND translations = '{"nav": {"campaigns": "Meine Kampagnen"}}'::jsonb`);
  dropUsers(EMAIL);
  finish();
}
