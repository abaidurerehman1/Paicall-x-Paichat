/** Routes that use the dark marketing layout (same shell as the home landing page). */
const MARKETING_PATHS = new Set([
  "/",
  // Product
  "/product",
  "/product/voice-agent",
  "/product/chat-agent",
  "/product/sms-agent",
  "/product/api",
  "/integrations",
  "/pricing",
  // For Business
  "/for-business",
  "/for-business/healthcare",
  "/for-business/insurance",
  "/for-business/real-estate",
  "/for-business/financial-services",
  "/for-business/ecommerce",
  "/for-business/automotive",
  // Resources
  "/resources",
  "/docs",
  "/api-reference",
  "/blog",
  "/case-studies",
  "/changelog",
  "/status",
  // Company
  "/company",
  "/about",
  "/careers",
  "/contact",
  "/partners",
  "/security",
  "/contact-sales",
]);

export function isMarketingLayoutPath(path: string): boolean {
  const p = path.split("?")[0]?.replace(/\/+$/, "") || "/";
  return MARKETING_PATHS.has(p);
}
