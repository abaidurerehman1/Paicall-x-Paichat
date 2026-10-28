/**
 * One-off: create or update platform admin user (run: npx tsx scripts/ensure-admin-user.ts)
 * Credentials default from env ADMIN_EMAIL / ADMIN_PASSWORD or fallbacks below.
 */
import "dotenv/config";
import bcrypt from "bcrypt";
import { eq } from "drizzle-orm";
import { db } from "../server/db";
import { users } from "@shared/schema";

const email = process.env.ADMIN_EMAIL?.trim() || "admin@paicall.com";
const password = process.env.ADMIN_PASSWORD;

if (!password) {
  console.error(
    "ADMIN_PASSWORD environment variable must be set -- refusing to create/update the admin " +
    "account with a hardcoded default password. Run again with:\n" +
    "  ADMIN_PASSWORD='your-strong-password' npx tsx scripts/ensure-admin-user.ts"
  );
  process.exit(1);
}

async function main() {
  const hashedPassword = await bcrypt.hash(password, 10);
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);

  if (existing[0]) {
    await db
      .update(users)
      .set({
        password: hashedPassword,
        role: "admin",
        planType: "pro",
        credits: 10000,
        isActive: true,
        name: "Platform Admin",
      })
      .where(eq(users.email, email));
    console.log(`Updated existing user to admin: ${email}`);
  } else {
    await db.insert(users).values({
      email,
      password: hashedPassword,
      name: "Platform Admin",
      role: "admin",
      planType: "pro",
      credits: 10000,
      isActive: true,
    });
    console.log(`Created admin user: ${email}`);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
