import { Link } from "@/chat/lib/router";

const footerLinks = {
  Product: [
    { label: "Features", href: "/features" },
    { label: "Pricing", href: "/pricing" },
    { label: "Integrations", href: "/integrations" },
    { label: "Changelog", href: "/changelog" },
  ],
  Resources: [
    { label: "Documentation", href: "/docs" },
    { label: "API Reference", href: "/api-reference" },
    { label: "Blog", href: "/blog" },
    { label: "Community", href: "/community" },
  ],
  Company: [
    { label: "About", href: "/about" },
    { label: "Careers", href: "/careers" },
    { label: "Contact", href: "/contact" },
    { label: "Privacy Policy", href: "/privacy" },
  ],
};

const Footer = () => (
  <footer className="border-t border-[#141C25]/08 bg-[#EDEAF8] pt-12 pb-10 sm:pt-14 sm:pb-12">
    <div className="container px-4 sm:px-6">
      <div className="mb-10 grid gap-10 md:grid-cols-4 md:gap-12">
        <div>
          <Link
            to="/"
            className="mb-4 flex items-center gap-2.5 font-hero-display text-lg font-semibold text-[#141C25]"
          >
            <img src="/chat-assets/logo.png" alt="PaiChat" className="h-8 w-8 rounded-lg" />
            PaiChat
          </Link>
          <p className="font-hero-body text-sm leading-relaxed text-[#141C25]/55">
            Build, train, and deploy AI chatbots powered by your own data.
          </p>
        </div>
        {Object.entries(footerLinks).map(([title, links]) => (
          <div key={title}>
            <h4 className="mb-4 font-hero-display text-sm font-semibold text-[#141C25]">
              {title}
            </h4>
            <ul className="space-y-3">
              {links.map((link) => (
                <li key={link.label}>
                  <Link
                    to={link.href}
                    className="font-hero-body text-sm text-[#141C25]/55 transition-colors duration-200 hover:text-[#595EE5]"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="space-y-2 border-t border-[#141C25]/08 pt-8 text-center font-hero-body text-sm text-[#141C25]/45">
        <p>© {new Date().getFullYear()} PaiChat. All rights reserved.</p>
        <p>
          Powered by{" "}
          <a
            href="https://paisoltechnology.com"
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[#595EE5] hover:underline"
          >
            Paisol Technology
          </a>
        </p>
      </div>
    </div>
  </footer>
);

export default Footer;
