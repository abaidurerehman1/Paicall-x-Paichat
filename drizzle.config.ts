import { defineConfig } from "drizzle-kit";

// Schema changes: edit shared/schema.ts, then `npm run db:generate` to write a reviewed SQL
// migration into ./migrations, then `npm run db:migrate` to apply it (scripts/migrate.ts).
// `drizzle-kit push` is not used: see migrations/README.md.
//
// generate/check only read shared/schema.ts and ./migrations, so DATABASE_URL is optional here.
export default defineConfig({
  out: "./migrations",
  schema: "./shared/schema.ts",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL || "postgresql://localhost/unused",
  },
  migrations: {
    table: "__drizzle_migrations",
    schema: "drizzle",
  },
});
