"use strict";

// Centralized so all three auth middlewares (auth.ts, admin-auth.ts, hybrid-auth.ts) that
// verify/sign JWTs always agree on the same secret. Previously each file redeclared this
// identically - functionally consistent today, but a future edit to one copy without updating
// the others would silently desync token verification across middlewares.
export const JWT_SECRET = process.env.JWT_SECRET || (() => {
  if (process.env.NODE_ENV === "production") {
    throw new Error("JWT_SECRET environment variable must be set in production");
  }
  console.warn("⚠️  WARNING: Using insecure default JWT_SECRET in development. Set JWT_SECRET environment variable for production!");
  return "insecure-dev-secret-CHANGE-ME";
})();
