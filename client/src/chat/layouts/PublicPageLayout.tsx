import Navbar from "@/chat/components/landing/Navbar";
import Footer from "@/chat/components/landing/Footer";

const PublicPageLayout = ({ children }: { children: React.ReactNode }) => (
  <div className="min-h-screen bg-background text-foreground">
    <Navbar />
    <main className="pt-24 pb-16">{children}</main>
    <Footer />
  </div>
);

export default PublicPageLayout;
