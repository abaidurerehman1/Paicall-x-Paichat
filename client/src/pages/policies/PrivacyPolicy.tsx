import { Link } from "wouter";
import { useBranding } from "@/components/BrandingProvider";
import { PolicyPageShell, usePolicyContactEmail } from "./PolicyPageShell";

export default function PrivacyPolicy() {
  const { branding } = useBranding();
  const contactEmail = usePolicyContactEmail();

  return (
    <PolicyPageShell>
      <h1 className="text-4xl md:text-5xl font-bold mb-4">Privacy Policy</h1>
      <p className="text-muted-foreground text-lg mb-12">Last updated: November 17, 2026</p>

      <section className="mb-12">
        <h2 className="text-3xl font-bold mb-4">Introduction</h2>
        <p className="text-lg leading-relaxed mb-4">
          At {branding.app_name}, we take your privacy seriously. This Privacy Policy explains how we collect, use, disclose, and safeguard your information when you use our AI-powered calling platform.
        </p>
      </section>

      <section className="mb-12">
        <h2 className="text-3xl font-bold mb-4">Information We Collect</h2>
        <h3 className="text-2xl font-semibold mb-3 mt-6">Personal Information</h3>
        <p className="text-lg leading-relaxed mb-4">
          When you register for an account, we collect:
        </p>
        <ul className="list-disc pl-6 mb-4 space-y-2 text-lg">
          <li>Name and email address</li>
          <li>Phone number (if provided)</li>
          <li>Company information</li>
          <li>Payment information (processed securely through our payment partners)</li>
        </ul>

        <h3 className="text-2xl font-semibold mb-3 mt-6">Usage Data</h3>
        <p className="text-lg leading-relaxed mb-4">
          We automatically collect certain information when you use our platform:
        </p>
        <ul className="list-disc pl-6 mb-4 space-y-2 text-lg">
          <li>Call records and transcripts</li>
          <li>Campaign performance data</li>
          <li>Device and browser information</li>
          <li>IP addresses and log data</li>
        </ul>

        <h3 className="text-2xl font-semibold mb-3 mt-6">Call Recording and AI Processing</h3>
        <p className="text-lg leading-relaxed mb-4">
          When you use our AI calling services, we process the following data:
        </p>
        <ul className="list-disc pl-6 mb-4 space-y-2 text-lg">
          <li><strong>Voice Recordings:</strong> AI-generated and recipient audio during calls</li>
          <li><strong>Transcripts:</strong> Real-time speech-to-text conversion of conversations</li>
          <li><strong>AI Analysis:</strong> Automated summaries, sentiment analysis, and lead scoring</li>
          <li><strong>Call Metadata:</strong> Duration, timestamps, caller ID, and connection status</li>
        </ul>
      </section>

      <section className="mb-12" data-testid="section-meta-data">
        <h2 className="text-3xl font-bold mb-4">Data from WhatsApp, Messenger, Instagram and Facebook Lead Ads</h2>
        <p className="text-lg leading-relaxed mb-4">
          Businesses can connect their WhatsApp Business account, Facebook Page and Instagram account to {branding.app_name}.
          When they do, we receive from Meta:
        </p>
        <ul className="list-disc pl-6 mb-4 space-y-2 text-lg">
          <li><strong>Messages:</strong> messages people send to and receive from the business on WhatsApp, Messenger and Instagram, with their name or profile name and phone number</li>
          <li><strong>Lead forms:</strong> the answers people give in the business's Facebook and Instagram lead ads</li>
          <li><strong>Account details:</strong> the business's Pages, Instagram account, WhatsApp numbers and message templates</li>
        </ul>
        <p className="text-lg leading-relaxed mb-4">
          We use this data only to deliver the service to that business: showing conversations in its inbox, answering with
          its AI assistant, adding leads to its CRM and following up. We do not sell it, and we do not use it for advertising.
          You can ask for it to be deleted at any time; see our{" "}
          <Link href="/data-deletion" className="text-primary underline" data-testid="link-data-deletion">
            Data Deletion
          </Link>{" "}
          page.
        </p>
      </section>

      <section className="mb-12">
        <h2 className="text-3xl font-bold mb-4">How We Use Your Information</h2>
        <p className="text-lg leading-relaxed mb-4">
          We use the collected information for the following purposes:
        </p>
        <ul className="list-disc pl-6 mb-4 space-y-2 text-lg">
          <li><strong>Service Delivery:</strong> To provide and maintain our AI calling platform</li>
          <li><strong>Account Management:</strong> To manage your subscription and credits</li>
          <li><strong>Analytics:</strong> To improve our AI models and service quality</li>
          <li><strong>Communication:</strong> To send important updates and notifications</li>
          <li><strong>Support:</strong> To respond to your inquiries and resolve issues</li>
          <li><strong>Legal Compliance:</strong> To meet regulatory requirements</li>
        </ul>
      </section>

      <section className="mb-12">
        <h2 className="text-3xl font-bold mb-4">Data Storage and Security</h2>
        <p className="text-lg leading-relaxed mb-4">
          We implement industry-standard security measures to protect your data:
        </p>
        <ul className="list-disc pl-6 mb-4 space-y-2 text-lg">
          <li><strong>Encryption:</strong> All data is encrypted in transit (TLS) and at rest</li>
          <li><strong>Access Controls:</strong> Strict role-based access to sensitive data</li>
          <li><strong>Data Centers:</strong> Secure, SOC 2 compliant hosting facilities</li>
          <li><strong>Regular Audits:</strong> Periodic security assessments and penetration testing</li>
        </ul>
      </section>

      <section className="mb-12">
        <h2 className="text-3xl font-bold mb-4">Third-Party Services</h2>
        <p className="text-lg leading-relaxed mb-4">
          We integrate with trusted third-party services to provide our platform:
        </p>
        <ul className="list-disc pl-6 mb-4 space-y-2 text-lg">
          <li><strong>Telephony Providers:</strong> For phone number provisioning and call routing</li>
          <li><strong>AI Voice Services:</strong> For voice synthesis and speech processing</li>
          <li><strong>Payment Processors:</strong> For secure payment handling</li>
          <li><strong>Analytics Services:</strong> For platform performance monitoring</li>
        </ul>
        <p className="text-lg leading-relaxed mb-4">
          These providers are bound by strict data processing agreements and privacy standards.
        </p>
      </section>

      <section className="mb-12">
        <h2 className="text-3xl font-bold mb-4">Your Rights</h2>
        <p className="text-lg leading-relaxed mb-4">
          Depending on your location, you may have the following rights:
        </p>
        <ul className="list-disc pl-6 mb-4 space-y-2 text-lg">
          <li><strong>Access:</strong> Request a copy of your personal data</li>
          <li><strong>Correction:</strong> Update inaccurate or incomplete information</li>
          <li><strong>Deletion:</strong> Request removal of your personal data</li>
          <li><strong>Export:</strong> Receive your data in a portable format</li>
          <li><strong>Opt-Out:</strong> Unsubscribe from marketing communications</li>
        </ul>
        <p className="text-lg leading-relaxed mb-4">
          To exercise these rights, please contact us using the information below. How to have your data deleted is
          explained on our{" "}
          <Link href="/data-deletion" className="text-primary underline">
            Data Deletion
          </Link>{" "}
          page.
        </p>
      </section>

      <section className="mb-12">
        <h2 className="text-3xl font-bold mb-4">Data Retention</h2>
        <p className="text-lg leading-relaxed mb-4">
          We retain your data for as long as necessary to provide our services:
        </p>
        <ul className="list-disc pl-6 mb-4 space-y-2 text-lg">
          <li><strong>Account Data:</strong> Until you delete your account</li>
          <li><strong>Call Recordings:</strong> 90 days, or as required by your settings</li>
          <li><strong>Transcripts:</strong> Duration of your subscription plus 30 days</li>
          <li><strong>Payment Records:</strong> As required by financial regulations</li>
        </ul>
      </section>

      <section className="mb-12">
        <h2 className="text-3xl font-bold mb-4">Changes to This Policy</h2>
        <p className="text-lg leading-relaxed mb-4">
          We may update this Privacy Policy from time to time. We will notify you of any material changes by posting the new policy on this page and updating the "Last updated" date.
        </p>
      </section>

      <section className="mb-12">
        <h2 className="text-3xl font-bold mb-4">Contact Us</h2>
        <p className="text-lg leading-relaxed mb-4">
          If you have any questions about this Privacy Policy or our data practices,{" "}
          {contactEmail ? (
            <>
              email us at{" "}
              <a href={`mailto:${contactEmail}`} className="text-primary underline" data-testid="link-privacy-email">
                {contactEmail}
              </a>
              .
            </>
          ) : (
            <>
              please contact us through our{" "}
              <Link href="/contact" className="text-primary underline">
                contact page
              </Link>
              .
            </>
          )}
        </p>
      </section>
    </PolicyPageShell>
  );
}
