import PublicPageLayout from "@/chat/layouts/PublicPageLayout";
import PricingSection from "@/chat/components/landing/PricingSection";

const PricingPage = () => (
  <PublicPageLayout>
    <div className="container">
      <div className="text-center max-w-3xl mx-auto">
        <h1 className="text-4xl md:text-5xl font-display font-bold text-foreground mb-6">
          Simple, Transparent Pricing
        </h1>
        <p className="text-lg text-muted-foreground">
          Start free with one chatbot. Upgrade to publish it to your website, and scale up as you
          grow.
        </p>
      </div>
      {/* standalone={false}: this page has its own h1, and the section's own
          heading said the same thing directly underneath it. */}
      <PricingSection standalone={false} />
    </div>
  </PublicPageLayout>
);

export default PricingPage;
