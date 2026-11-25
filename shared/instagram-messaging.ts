/**
 * Instagram DMs (Settings → Messaging → Messenger & Instagram): what Meta requires before an app may receive and answer
 * them, worded once for the settings card and the server's messages. Pure; unit-tested in
 * server/tests/instagram-messaging.test.ts.
 *
 * Meta's rules: only an Instagram professional (Business or Creator) account linked to a Facebook Page, with
 * "Allow access to messages" switched on in the Instagram app, can be reached through the Page's connection.
 */

export interface SetupStep { title: string; where: string }

/** The one-time Instagram setup, in order. The last step is done in this app. */
export const INSTAGRAM_SETUP_STEPS: SetupStep[] = [
  { title: "Make it a professional account (Business or Creator)", where: "Instagram app → Settings → Account type and tools → Switch to professional account" },
  { title: "Link it to your Facebook Page", where: "Facebook Page → Settings → Linked accounts → Instagram → Connect (or Meta Business Suite → Settings → Instagram accounts)" },
  { title: "Allow apps to read and answer its messages", where: "Instagram app → Settings → Messages and story replies → Message controls → Allow access to messages" },
  { title: "Come back here and press Check again", where: "The Instagram account then shows next to its page" },
];

/** Shown on the page (and as the error) when Instagram refused to deliver a reply for lack of message access. */
export const INSTAGRAM_MESSAGES_OFF =
  "Instagram didn't allow messages for this account. In the Instagram app, turn on Settings → Messages and story replies → Message controls → Allow access to messages, then press Check again (if it is already on, reconnect Facebook and allow Instagram messages).";

/**
 * Whether a Graph error on an Instagram reply means the account's messages aren't open to the app ("Allow access to
 * messages" off, or Instagram messaging not granted): permission errors #3, #200, #230 or Meta's own wording. The
 * 24-hour reply window (#10, "outside of allowed window") is something else and is not matched.
 */
export function isInstagramAccessError(message: string): boolean {
  if (/outside of (the )?allowed window|24 hour/i.test(message)) return false;
  return /\(#(3|200|230)\)|access to messages|connected tools|instagram_manage_messages/i.test(message);
}
