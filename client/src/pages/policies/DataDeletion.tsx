import { Link } from "wouter";
import { useBranding } from "@/components/BrandingProvider";
import { PolicyPageShell, usePolicyContactEmail } from "./PolicyPageShell";

/**
 * Public data deletion instructions. Meta requires this page (App settings → Basic → "User data deletion")
 * before an app that receives WhatsApp, Messenger, Instagram or lead-ad data can be published.
 */
export default function DataDeletion() {
  const { branding } = useBranding();
  const contactEmail = usePolicyContactEmail();
  const appName = branding.app_name || "our platform";

  return (
    <PolicyPageShell>
      <h1 className="text-4xl md:text-5xl font-bold mb-4">Data Deletion</h1>
      <p className="text-muted-foreground text-lg mb-12">Last updated: November 17, 2026</p>

      <section className="mb-12">
        <p className="text-lg leading-relaxed mb-4">
          You can ask us at any time to delete the personal data {appName} holds about you. This page explains what
          data that can be, how to ask, and what happens next.
        </p>
      </section>

      <section className="mb-12">
        <h2 className="text-3xl font-bold mb-4">Data this covers</h2>
        <ul className="list-disc pl-6 mb-4 space-y-2 text-lg">
          <li>Messages you exchanged with a business through WhatsApp, Facebook Messenger or Instagram</li>
          <li>Answers you gave in a Facebook or Instagram lead form</li>
          <li>Your name, phone number, email address and other contact details</li>
          <li>Recordings and transcripts of phone calls, and website chat conversations</li>
          <li>If you have an account with us: your account, its settings and its content</li>
        </ul>
      </section>

      <section className="mb-12" data-testid="section-how-to-request">
        <h2 className="text-3xl font-bold mb-4">How to request deletion</h2>

        <h3 className="text-2xl font-semibold mb-3 mt-6">If you have an account</h3>
        <p className="text-lg leading-relaxed mb-4">
          Sign in, open <strong>Settings → Account</strong> and choose <strong>Delete account</strong>. This deletes
          your account and the data in it.
        </p>

        <h3 className="text-2xl font-semibold mb-3 mt-6">Everyone else</h3>
        {contactEmail ? (
          <p className="text-lg leading-relaxed mb-4">
            Email{" "}
            <a
              href={`mailto:${contactEmail}?subject=${encodeURIComponent("Data deletion request")}`}
              className="text-primary underline"
              data-testid="link-deletion-email"
            >
              {contactEmail}
            </a>{" "}
            with the subject <strong>"Data deletion request"</strong>.
          </p>
        ) : (
          <p className="text-lg leading-relaxed mb-4">
            Send us a request through our{" "}
            <Link href="/contact" className="text-primary underline" data-testid="link-deletion-contact">
              contact page
            </Link>{" "}
            with the subject <strong>"Data deletion request"</strong>.
          </p>
        )}
        <p className="text-lg leading-relaxed mb-4">So that we can find your data, please include:</p>
        <ul className="list-disc pl-6 mb-4 space-y-2 text-lg">
          <li>The phone number or email address you used</li>
          <li>Your Facebook or Instagram name, if you contacted a business there</li>
          <li>The name of the business you were in contact with, if you know it</li>
        </ul>
        <p className="text-lg leading-relaxed mb-4">
          If you contacted a business that uses {appName}, you can also ask that business directly.
        </p>
      </section>

      <section className="mb-12">
        <h2 className="text-3xl font-bold mb-4">What happens next</h2>
        <ul className="list-disc pl-6 mb-4 space-y-2 text-lg">
          <li>We confirm that we received your request and may ask you to prove that the data is yours.</li>
          <li>We delete your data within 30 days and tell you when it is done.</li>
          <li>
            Records we must keep by law, such as invoices and payment records, are kept only for the time the law
            requires and are not used for anything else.
          </li>
        </ul>
      </section>

      <section className="mb-12">
        <h2 className="text-3xl font-bold mb-4">Remove our access in Facebook</h2>
        <p className="text-lg leading-relaxed mb-4">
          If you connected {appName} to your Facebook or Instagram account, you can remove its access at any time: in
          Facebook, open <strong>Settings &amp; privacy → Settings → Business integrations</strong>, select{" "}
          {appName} and choose <strong>Remove</strong>. This stops new data being shared with us; to delete data we
          already hold, also send a request as described above.
        </p>
      </section>

      <section className="mb-12">
        <h2 className="text-3xl font-bold mb-4">More information</h2>
        <p className="text-lg leading-relaxed mb-4">
          Our{" "}
          <Link href="/privacy" className="text-primary underline" data-testid="link-deletion-privacy">
            Privacy Policy
          </Link>{" "}
          explains what data we collect and how we use it.
        </p>
      </section>
    </PolicyPageShell>
  );
}
