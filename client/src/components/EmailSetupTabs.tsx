/**
 * The Email Setup section: one menu item, two tabs — Email setup (/app/email-sending) and Unsubscribes & consent
 * (/app/messaging-consent). Each tab keeps its own address, so bookmarks and help links still open the right one.
 * Consent covers SMS and WhatsApp too, so with the email module off the consent page stands alone (no tab bar).
 */
import { Link } from "wouter";
import { Mail, UserX } from "lucide-react";
import { cn } from "@/lib/utils";
import { useModules } from "@/hooks/use-modules";

export type EmailSetupTab = "sending" | "consent";

const TABS: Array<{ key: EmailSetupTab; label: string; href: string; icon: typeof Mail; navKey?: string }> = [
  { key: "sending", label: "Email setup", href: "/app/email-sending", icon: Mail, navKey: "email-sending" },
  { key: "consent", label: "Unsubscribes & consent", href: "/app/messaging-consent", icon: UserX },
];

export function EmailSetupTabs({ active }: { active: EmailSetupTab }) {
  const { isNavVisible } = useModules();
  const tabs = TABS.filter((t) => !t.navKey || isNavVisible(t.navKey));
  if (tabs.length < 2) return null;
  return (
    <nav aria-label="Email setup" className="inline-flex h-10 max-w-full items-center overflow-x-auto rounded-md bg-muted p-1 text-muted-foreground" data-testid="email-setup-tabs">
      {tabs.map((tab) => {
        const on = tab.key === active;
        return (
          <Link
            key={tab.key}
            href={tab.href}
            aria-current={on ? "page" : undefined}
            className={cn(
              "inline-flex items-center gap-1.5 whitespace-nowrap rounded-sm px-3 py-1.5 text-sm font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              on ? "bg-background text-foreground shadow-sm" : "hover:text-foreground",
            )}
            data-testid={`email-setup-tab-${tab.key}`}
          >
            <tab.icon className="h-4 w-4" />
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
