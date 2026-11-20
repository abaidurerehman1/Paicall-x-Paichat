import { execFileSync } from "child_process";
import path from "path";
import { describe, expect, it } from "vitest";
import { MAIL_COMPOSER_MODULE } from "../mail/transports";

// Replies from a connected mailbox (Inbox → Email) failed on production with ERR_UNSUPPORTED_DIR_IMPORT: the server
// bundle is an ES module run by plain Node, which doesn't resolve "nodemailer/lib/mail-composer" (a directory), while
// tests and the dev server (tsx) do. So this imports the composer the way production does: plain Node, as ES module.
const APP = path.resolve(__dirname, "../..");
const nodeEsm = (code: string) => execFileSync(process.execPath, ["--input-type=module", "-e", code], { cwd: APP, encoding: "utf8", stdio: "pipe" });

describe("nodemailer's composer, as production loads it", () => {
  it("imports in plain Node as an ES module and builds a reply", () => {
    const out = nodeEsm(`
      const { default: MailComposer } = await import(${JSON.stringify(MAIL_COMPOSER_MODULE)});
      new MailComposer({ from: "team@example.test", to: "owner@hotel.test", subject: "Re: hello", text: "Friday works.", inReplyTo: "<a@b>" })
        .compile().build((err, msg) => { if (err) throw err; process.stdout.write(msg.toString()); });`);
    expect(out).toContain("Subject: Re: hello");
    expect(out).toContain("In-Reply-To: <a@b>");
    expect(out).toContain("Friday works.");
  });

  it("the directory path is what failed in production", () => {
    expect(() => nodeEsm(`await import("nodemailer/lib/mail-composer");`)).toThrow(/ERR_UNSUPPORTED_DIR_IMPORT/);
  });
});
