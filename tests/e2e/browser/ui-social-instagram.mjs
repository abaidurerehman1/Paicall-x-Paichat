// In the browser — Settings → Messaging → Messenger & Instagram: what a user needs for Instagram DMs, in the app itself.
//   Not connected   a checklist for Instagram before connecting (professional account, linked to the page, messages allowed)
//   No Instagram    a page without one says so, with "How to add Instagram": the steps, then "Check again"
//   Messages off    a page whose Instagram refused messages shows why, with the steps already open
//   Check again     the pages are read again from Facebook (no reconnecting): the newly linked @account appears and the
//                   message error clears
//   Instagram Login "Connect Instagram" (no Facebook Page); back from Instagram it says so and tidies the address; the
//                   account shows with its DMs switch and how to allow messages when Instagram refused them
// Fakes: Meta Graph (7811, as the test server is set up). Nothing is sent to Meta.
import http from "http";
import { B, browserSession, crashed, dropUsers, finish, makeUser, ok, one, runHelper, sql } from "../lib.mjs";

const EMAIL = "e2e-uisocialig@local.test", PW = "UiSocialIg!x12";
const U = makeUser(EMAIL, PW);
const MESSAGES_OFF = runHelper("shared-value", ["instagram-messaging", "INSTAGRAM_MESSAGES_OFF"]).value;
const token = (t) => runHelper("encrypt", [t]).value;

// Facebook: two pages; "Palm Homes" gets its Instagram linked once the user has done the steps.
let homesLinked = false;
const fakeGraph = http.createServer((rq, rs) => {
  const url = new URL(rq.url, "http://x");
  const send = (j) => { rs.writeHead(200, { "Content-Type": "application/json" }); rs.end(JSON.stringify(j)); };
  if (url.pathname.endsWith("/me/accounts")) {
    return send({ data: [
      { id: "pg-homes", name: "Palm Homes", access_token: "page-token-homes", ...(homesLinked ? { instagram_business_account: { id: "ig-homes", username: "palmhomes" } } : {}) },
      { id: "pg-rentals", name: "Palm Rentals", access_token: "page-token-rentals", instagram_business_account: { id: "ig-rentals", username: "palmrentals" } },
    ] });
  }
  if (url.pathname.endsWith("/leadgen_forms")) return send({ data: [] });
  rs.writeHead(404); rs.end("{}");
});
await new Promise((r) => fakeGraph.listen(7811, r));

let browser;
try {
  const s = await browserSession(EMAIL, PW);
  browser = s.browser;
  const { page, errors } = s;
  const card = page.getByTestId("social-channel");

  // ══ Not connected ══
  await page.goto(`${B}/app/settings?tab=messaging`);
  const checklist = page.getByTestId("instagram-checklist");
  await checklist.waitFor({ timeout: 20000 });
  const items = await checklist.locator("li").allInnerTexts();
  ok(items.length === 3 && /professional account/.test(items[0]) && /Facebook Page/.test(items[1]) && /messages/.test(items[2]),
    "before connecting: a checklist for Instagram (professional account, linked to the page, messages allowed)", items);

  // ══ Connected: one page without Instagram, one whose Instagram refused messages ══
  const CONN = one(`INSERT INTO integration_connections (user_id, provider, external_account_id, account_label, status, access_token_enc)
    VALUES ('${U}', 'meta_lead_ads', 'fb-e2e', 'Palm (Facebook)', 'connected', '${token("user-token")}') RETURNING id`);
  sql(`INSERT INTO meta_lead_pages (user_id, connection_id, page_id, page_name, access_token_enc) VALUES ('${U}', '${CONN}', 'pg-homes', 'Palm Homes', '${token("page-token-homes")}')`);
  sql(`INSERT INTO meta_lead_pages (user_id, connection_id, page_id, page_name, access_token_enc, ig_account_id, ig_username, last_error)
    VALUES ('${U}', '${CONN}', 'pg-rentals', 'Palm Rentals', '${token("page-token-rentals")}', 'ig-rentals', 'palmrentals', '${MESSAGES_OFF.replace(/'/g, "''")}')`);
  await page.reload();
  const homes = page.getByTestId("social-page-pg-homes"), rentals = page.getByTestId("social-page-pg-rentals");
  await homes.waitFor({ timeout: 20000 });
  ok(await checklist.count() === 0, "once connected the checklist goes");
  ok(/No Instagram account linked to this page/.test(await homes.innerText()) && await homes.getByTestId("instagram-setup").count() === 0,
    "a page without Instagram says so (steps closed)");
  await page.getByTestId("button-instagram-help-pg-homes").click();
  const steps = await homes.getByTestId("instagram-setup").locator("li").allInnerTexts();
  ok(steps.length === 4 && /Settings → Account type and tools/.test(steps[0]) && /Linked accounts/.test(steps[1])
    && /Allow access to messages/.test(steps[2]) && /Check again/.test(steps[3]), "How to add Instagram: the 4 steps, where to find each", steps);

  ok((await rentals.getByTestId("social-page-error-pg-rentals").innerText()).includes("Allow access to messages")
    && await rentals.getByTestId("instagram-setup").count() === 1, "a page whose Instagram refused messages shows why, with the steps open");
  await page.getByTestId("button-instagram-help-pg-rentals").click();
  ok(await rentals.getByTestId("instagram-setup").count() === 0, "and they can be closed");

  // ══ Check again ══
  homesLinked = true;
  await homes.getByTestId("button-instagram-check").click();
  await homes.getByText("@palmhomes").waitFor({ timeout: 15000 });
  ok(await homes.getByText("No Instagram account linked").count() === 0, "Check again: the newly linked @palmhomes appears, without reconnecting");
  await card.getByText("Instagram is linked").first().waitFor({ timeout: 10000 }).catch(() => {});
  ok(await rentals.getByTestId("social-page-error-pg-rentals").count() === 0
    && one(`SELECT coalesce(last_error, 'none') FROM meta_lead_pages WHERE user_id = '${U}' AND page_id = 'pg-rentals'`) === "none",
    "and the message error clears (Facebook answered for the page again)");
  ok(await page.getByTestId("button-social-recheck").isVisible(), "Check again stays available above the pages");

  // ══ Instagram Login (no Facebook Page) ══
  const direct = page.getByTestId("instagram-direct");
  ok((await page.getByTestId("button-instagram-connect").innerText()).includes("Connect Instagram") && /no Facebook Page or linking needed/.test(await direct.innerText()),
    "Connect Instagram is offered: no Facebook Page or linking needed");
  const IG_CONN = one(`INSERT INTO integration_connections (user_id, provider, external_account_id, account_label, status, access_token_enc, token_expires_at)
    VALUES ('${U}', 'instagram_login', '17841400000000009', '@palmvillas (Instagram)', 'connected', '${token("ig-long")}', now() + interval '50 days') RETURNING id`);
  sql(`INSERT INTO instagram_accounts (user_id, connection_id, ig_user_id, username, subscribed, last_error) VALUES ('${U}', '${IG_CONN}', '17841400000000009', 'palmvillas', true, '${MESSAGES_OFF.replace(/'/g, "''")}')`);
  // Back from Instagram's login page.
  await page.goto(`${B}/app/settings?tab=messaging&provider=instagram_login&result=connected`);
  const acct = page.getByTestId("instagram-account-17841400000000009");
  await acct.waitFor({ timeout: 20000 });
  await page.getByText("Instagram connected").first().waitFor({ timeout: 10000 });
  ok(!/provider=|result=/.test(page.url()) && page.url().includes("tab=messaging"), "returning from Instagram says it's connected, and the address is tidied", page.url());
  ok((await acct.innerText()).includes("@palmvillas") && await page.getByTestId("switch-instagram-account-17841400000000009").getAttribute("data-state") === "checked",
    "the account shows with its DMs on");
  ok(/Allow access to messages/.test(await page.getByTestId("instagram-account-error-17841400000000009").innerText()), "and says how to allow messages when Instagram refused them");
  ok((await page.getByTestId("button-instagram-connect").innerText()).includes("Connect another"), "another account can be connected");

  ok(errors.length === 0, "no page errors", errors);
} catch (e) {
  crashed(e);
} finally {
  await browser?.close();
  dropUsers(EMAIL);
  fakeGraph.close();
  finish();
}
