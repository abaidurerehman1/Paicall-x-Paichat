// In the browser — Messaging campaigns → delete: the bin on a draft's row asks first ("Keep it" keeps it, "Delete"
// removes the row); a running campaign's bin is greyed out ("Cancel the campaign first"); on a cancelled campaign's
// own page, Delete removes it and goes back to the list. Nothing is sent (states are set in the database).
import { B, browserSession, call, crashed, dropUsers, finish, login, makeUser, ok, one, sql } from "../lib.mjs";

const EMAIL = "e2e-uicmp@local.test", PW = "UiCampaign!x12";
const U = makeUser(EMAIL, PW);
let browser;
try {
  const T = await login(EMAIL, PW);
  const make = async (name, status) => {
    const id = (await call("POST", "/api/messaging-campaigns", T, { name })).d.data.id;
    if (status !== "draft") sql(`UPDATE messaging_campaigns SET status = '${status}' WHERE id = '${id}'`);
    return id;
  };
  const DRAFT = await make("Draft to delete", "draft");
  const RUNNING = await make("Running campaign", "running");
  const CANCELLED = await make("Cancelled campaign", "cancelled");
  const s = await browserSession(EMAIL, PW);
  browser = s.browser;
  const { page, errors } = s;
  const left = (id) => one(`SELECT count(*) FROM messaging_campaigns WHERE id = '${id}' AND user_id = '${U}'`);

  await page.goto(`${B}/app/messaging-campaigns`);
  await page.getByTestId(`messaging-campaign-${DRAFT}`).waitFor({ timeout: 20000 });
  ok(await page.getByTestId(`button-delete-messaging-campaign-${RUNNING}`).isDisabled(), "a running campaign's bin is greyed out");
  ok(await page.getByTestId(`button-delete-messaging-campaign-${RUNNING}`).getAttribute("title") === "Cancel the campaign first", "with the reason");

  await page.getByTestId(`button-delete-messaging-campaign-${DRAFT}`).click();
  await page.getByText('Delete "Draft to delete"?').waitFor({ timeout: 10000 });
  ok(/\/app\/messaging-campaigns$/.test(page.url()), "the bin asks first (and doesn't open the campaign)");
  await page.getByRole("button", { name: "Keep it" }).click();
  ok(left(DRAFT) === "1", "Keep it keeps it");
  await page.getByTestId(`button-delete-messaging-campaign-${DRAFT}`).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByTestId(`messaging-campaign-${DRAFT}`).waitFor({ state: "detached", timeout: 15000 });
  ok(left(DRAFT) === "0", "Delete removes the draft from the list");

  await page.goto(`${B}/app/messaging-campaigns/${CANCELLED}`);
  await page.getByTestId(`button-delete-messaging-campaign-${CANCELLED}`).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.waitForURL(/\/app\/messaging-campaigns$/, { timeout: 15000 });
  ok(left(CANCELLED) === "0" && left(RUNNING) === "1", "on a cancelled campaign's page, Delete removes it and goes back to the list");

  ok(errors.length === 0, "no page errors", errors);
} catch (e) {
  crashed(e);
} finally {
  await browser?.close();
  dropUsers(EMAIL);
  finish();
}
