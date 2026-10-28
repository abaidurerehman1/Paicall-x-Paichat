import { useState, useMemo } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Loader2 } from "lucide-react";
import { MarketingPageShell } from "@/components/landing/MarketingPageShell";
import { MarketingPageHero } from "@/components/landing/MarketingPageHero";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "react-i18next";

function buildSchema(t: (k: string) => string) {
  return z.object({
    name: z.string().min(2, t("landing.contactSalesPage.validation.name")),
    email: z.string().email(t("landing.contactSalesPage.validation.email")),
    company: z.string().optional(),
    phone: z.string().optional(),
    message: z.string().min(10, t("landing.contactSalesPage.validation.message")),
  });
}

type FormValues = z.infer<ReturnType<typeof buildSchema>>;

export default function ContactSalesPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [submitted, setSubmitted] = useState(false);

  const resolver = useMemo(() => zodResolver(buildSchema(t)), [t]);

  const form = useForm<FormValues>({
    resolver,
    defaultValues: {
      name: "",
      email: "",
      company: "",
      phone: "",
      message: "",
    },
  });

  async function onSubmit(values: FormValues) {
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: values.name.trim(),
          email: values.email.trim(),
          company: values.company?.trim() || undefined,
          phone: values.phone?.trim() || undefined,
          message: values.message.trim(),
        }),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        toast({
          variant: "destructive",
          title: t("landing.contactSalesPage.errorTitle"),
          description: typeof data.error === "string" ? data.error : t("landing.contactSalesPage.errorGeneric"),
        });
        return;
      }

      setSubmitted(true);
      toast({
        title: t("landing.contactSalesPage.successTitle"),
        description: t("landing.contactSalesPage.successDescription"),
      });
      form.reset();
    } catch {
      toast({
        variant: "destructive",
        title: t("landing.contactSalesPage.errorTitle"),
        description: t("landing.contactSalesPage.errorGeneric"),
      });
    }
  }

  const inputClass =
    "border-border bg-background text-hero-foreground placeholder:text-muted-foreground focus-visible:ring-blue-500/30";

  return (
    <MarketingPageShell
      title={t("landing.contactSalesPage.seoTitle")}
      description={t("landing.contactSalesPage.seoDescription")}
    >
      <MarketingPageHero
        eyebrow={t("landing.contactSalesPage.eyebrow")}
        title={t("landing.contactSalesPage.title")}
        subtitle={t("landing.contactSalesPage.subtitle")}
      />

      <div className="mx-auto max-w-lg px-5 pb-20 sm:px-6 lg:pb-28">
        {submitted ? (
          <div
            className="rounded-2xl border border-blue-400/20 bg-card px-6 py-10 text-center backdrop-blur-sm"
            data-testid="contact-sales-thanks"
          >
            <p className="font-heading text-lg text-hero-foreground">{t("landing.contactSalesPage.successTitle")}</p>
            <p className="font-body mt-2 text-sm text-hero-muted">{t("landing.contactSalesPage.successDescription")}</p>
            <Button
              type="button"
              variant="hero-outline"
              className="mt-6 rounded-full"
              onClick={() => setSubmitted(false)}
            >
              {t("landing.contactSalesPage.sendAnother")}
            </Button>
          </div>
        ) : (
          <Form {...form}>
            <form
              onSubmit={form.handleSubmit(onSubmit)}
              className="rounded-2xl border border-border bg-card p-6 shadow-[0_8px_40px_rgba(0,0,0,0.08)] backdrop-blur-sm sm:p-8"
              data-testid="contact-sales-form"
            >
              <div className="space-y-5">
                <FormField
                  control={form.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-hero-foreground">{t("landing.contactSalesPage.nameLabel")}</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          autoComplete="name"
                          className={inputClass}
                          placeholder={t("landing.contactSalesPage.namePlaceholder")}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="email"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-hero-foreground">{t("landing.contactSalesPage.emailLabel")}</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          type="email"
                          autoComplete="email"
                          className={inputClass}
                          placeholder={t("landing.contactSalesPage.emailPlaceholder")}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="company"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-hero-foreground">
                        {t("landing.contactSalesPage.companyLabel")}
                        <span className="ml-1 font-normal text-hero-muted">({t("landing.contactSalesPage.optional")})</span>
                      </FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          autoComplete="organization"
                          className={inputClass}
                          placeholder={t("landing.contactSalesPage.companyPlaceholder")}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="phone"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-hero-foreground">
                        {t("landing.contactSalesPage.phoneLabel")}
                        <span className="ml-1 font-normal text-hero-muted">({t("landing.contactSalesPage.optional")})</span>
                      </FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          type="tel"
                          autoComplete="tel"
                          className={inputClass}
                          placeholder={t("landing.contactSalesPage.phonePlaceholder")}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="message"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-hero-foreground">{t("landing.contactSalesPage.messageLabel")}</FormLabel>
                      <FormControl>
                        <Textarea
                          {...field}
                          rows={5}
                          className={`min-h-[120px] resize-y ${inputClass}`}
                          placeholder={t("landing.contactSalesPage.messagePlaceholder")}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <Button
                type="submit"
                variant="hero"
                className="mt-8 w-full rounded-full"
                disabled={form.formState.isSubmitting}
                data-testid="button-contact-sales-submit"
              >
                {form.formState.isSubmitting ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    {t("landing.contactSalesPage.submitting")}
                  </>
                ) : (
                  t("landing.contactSalesPage.submit")
                )}
              </Button>

              <p className="font-body mt-4 text-center text-xs text-hero-muted">{t("landing.contactSalesPage.disclaimer")}</p>
            </form>
          </Form>
        )}
      </div>
    </MarketingPageShell>
  );
}
