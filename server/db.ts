"use strict";
import "./load-env";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "@shared/schema";

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

// The pg driver defaults to max: 10 connections with no idle/connect timeouts, which becomes
// the binding concurrency ceiling for the whole process once dashboard/CRM/campaign traffic
// overlaps with live-call DB access - every request beyond 10 concurrent queries queues behind
// the pool instead of hitting Postgres. Raised to a size appropriate for this workload, with
// explicit timeouts so a stuck connection can't silently hold a slot forever.
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  min: 2,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

export const db = drizzle(pool, { schema });
