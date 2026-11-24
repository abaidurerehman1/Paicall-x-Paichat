// In the browser — Briefing → Morning briefing → Send now sends what's on screen: with unsaved changes the button
// reads "Save & send now" and saves them first; email switched off is never used; with no WhatsApp number the toast
// says where to add one; with both channels off the button is disabled. Nothing is sent (the account has no number).
import { B, browserSession, call, crashed, dropUsers, finish, login, makeUser, ok } from "../lib.mjs";

const EMAIL = "e2e-uibrief@local.test", PW = "UiBrief!x12";
makeUser(EMAIL, PW);
let browser;
try {
  const s = await browserSession(EMAIL, PW);
  browser = s.browser;
  const { page, errors } = s;
  const send = page.getByTestId("button-briefing-send");

  await page.goto(`${B}/app/briefing`);
  await page.getByTestId("briefing-schedule").waitFor({ timeout: 20000 });
  ok((await send.innerText()).trim() === "Send now", "with nothing changed the button reads Send now");

  await page.getByTestId("switch-briefing-email").click(); // default is email on → off
  await page.getByTestId("switch-briefing-whatsapp").click();
  ok((await send.innerText()).trim() === "Save & send now", "after switching email off and WhatsApp on it reads Save & send now");
  await send.click();
  const toast = page.getByText(/WhatsApp: no number \(add one in Settings → Notifications\)/).first();
  await toast.waitFor({ timeout: 20000 });
  ok(await toast.isVisible(), "with no WhatsApp number the message says where to add it");
  const saved = (await call("GET", "/api/briefing/schedule", await login(EMAIL, PW))).d.data;
  ok(saved.channels.email === false && saved.channels.whatsapp === true, "the changes were saved before sending (email off, WhatsApp on)", saved.channels);
  ok((await send.innerText()).trim() === "Send now", "and the button reads Send now again");

  await page.getByTestId("switch-briefing-whatsapp").click();
  ok(await send.isDisabled(), "with email and WhatsApp both off Send now is disabled");

  ok(errors.length === 0, "no page errors", errors);
} catch (e) {
  crashed(e);
} finally {
  await browser?.close();
  dropUsers(EMAIL);
  finish();
}
