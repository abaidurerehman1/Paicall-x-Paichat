// In the browser — Integrations → Connect on a browser-session provider (the way Airbnb connects), against the fake
// sign-in site: the live window shows the site, "I'm signed in" too early explains what's missing, clicking and typing
// in the picture sign in, "I'm signed in" connects (Healthy card), and Cancel closes a window.
import { B, browserSession, crashed, dropUsers, finish, makeUser, ok, SHOTS, sql, until } from "../lib.mjs";
import { EMAIL_BOX, startFakeSignInSite } from "../helpers/fake-signin-site.mjs";

const EMAIL = "e2e-uilive@local.test", PW = "UiLive!x12";
makeUser(EMAIL, PW);
const site = await startFakeSignInSite();
let browser;
try {
  sql(`INSERT INTO integrations (provider, enabled) VALUES ('test_browser', true) ON CONFLICT (provider) DO UPDATE SET enabled = true`);
  const s = await browserSession(EMAIL, PW);
  browser = s.browser;
  const { page, errors } = s;

  await page.goto(`${B}/app/integrations`);
  await page.getByTestId("button-connect-test_browser").click();
  const dialog = page.getByTestId("dialog-live-login");
  const picture = page.getByTestId("img-live-login");
  await picture.waitFor({ timeout: 30000 });
  ok(await dialog.getByText("Sign in to the test site.").isVisible(), "Connect opens the live window with the provider's instructions");

  await page.getByTestId("button-live-login-finish").click();
  await page.getByTestId("text-live-login-notice").waitFor({ timeout: 20000 });
  ok(/not signed in/i.test(await page.getByTestId("text-live-login-notice").innerText()), "\"I'm signed in\" too early says what's missing");

  const box = await picture.boundingBox();
  await page.mouse.click(box.x + EMAIL_BOX.x * box.width, box.y + EMAIL_BOX.y * box.height);
  await page.keyboard.type("host@test");
  await page.keyboard.press("Enter");
  await until(() => site.sessions.size > 0, 20000);
  ok(site.sessions.size === 1, "clicking the picture and typing sign in on the site");
  ok(!(await page.getByTestId("text-live-login-notice").count()), "the earlier notice clears once the owner acts");
  await page.screenshot({ path: `${SHOTS}/ui-live-login-signed-in.png` });

  await page.getByTestId("button-live-login-finish").click();
  await dialog.waitFor({ state: "detached", timeout: 30000 });
  const card = page.getByTestId("card-integration-test_browser");
  await card.getByText("Test account host-42").waitFor({ timeout: 20000 });
  ok(await card.getByText("Healthy").isVisible(), "\"I'm signed in\" connects: the card shows the account, Healthy");

  await page.getByTestId("button-connect-test_browser").click();
  await picture.waitFor({ timeout: 30000 });
  await page.getByTestId("button-live-login-cancel").click();
  await dialog.waitFor({ state: "detached", timeout: 10000 });
  ok(true, "Cancel closes a window");

  ok(errors.length === 0, "no page errors", errors);
} catch (e) {
  crashed(e);
} finally {
  await browser?.close();
  sql(`DELETE FROM integrations WHERE provider = 'test_browser'`);
  dropUsers(EMAIL);
  site.close();
  finish();
}
