/**
 * Copy all PaiChat data (database "chetti") into the merged PaiCall database.
 *
 *   SOURCE_DATABASE_URL=postgres://.../chetti DATABASE_URL=postgres://.../agentlabs \
 *     npx tsx scripts/migrate-paichat-data.ts [--dry-run]
 *
 * Run migrations-merge/0001_chat_platform.sql first.
 *
 * - Users are matched by email (case-insensitive). A user who already has a PaiCall
 *   account keeps it; their PaiChat password hash is stored in legacy_chat_password so
 *   both passwords keep working. Other PaiChat users get a PaiCall account with the
 *   same id and password hash.
 * - Chatbot, knowledge and API key ids are kept, so widget embeds, /chatbot/:id links
 *   and existing API keys keep working.
 * - Everything runs in one transaction; row counts are verified before COMMIT.
 * - Safe to re-run: existing rows are skipped (ON CONFLICT DO NOTHING).
 *
 * Not copied: email_verifications and password_resets (short-lived codes),
 * webhook_events (empty), users.stripe_customer_id (no PaiChat user ever had a
 * subscription, and the customer may belong to a different Stripe account),
 * users.token_version (PaiCall uses refresh tokens instead).
 */
import pg from "pg";

const DRY_RUN = process.argv.includes("--dry-run");
const sourceUrl = process.env.SOURCE_DATABASE_URL;
const targetUrl = process.env.DATABASE_URL;
if (!sourceUrl || !targetUrl) {
  console.error("SOURCE_DATABASE_URL and DATABASE_URL must be set");
  process.exit(1);
}

const source = new pg.Client({ connectionString: sourceUrl });
const target = new pg.Client({ connectionString: targetUrl });

type Row = Record<string, any>;

async function all(sql: string): Promise<Row[]> {
  return (await source.query(sql)).rows;
}

async function insertRows(table: string, rows: Row[], conflict = "(id)"): Promise<number> {
  let inserted = 0;
  for (const row of rows) {
    const cols = Object.keys(row);
    const placeholders = cols.map((c, i) => (c === "embedding" ? `$${i + 1}::vector` : `$${i + 1}`));
    const res = await target.query(
      `INSERT INTO ${table} (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${placeholders.join(", ")})
       ON CONFLICT ${conflict} DO NOTHING`,
      cols.map((c) => row[c]),
    );
    inserted += res.rowCount ?? 0;
  }
  return inserted;
}

async function main() {
  await source.connect();
  await target.connect();
  await target.query("BEGIN");
  const report: string[] = [];

  try {
    const hasTables = await target.query(`SELECT to_regclass('public.chat_chatbots') AS t`);
    if (!hasTables.rows[0].t) throw new Error("chat_* tables missing: run migrations-merge/0001_chat_platform.sql first");

    // ---- Users -------------------------------------------------------------
    const srcUsers = await all(`
      SELECT u.*, COALESCE((SELECT array_agg(role) FROM user_roles r WHERE r.user_id = u.id), '{}') AS roles
      FROM users u ORDER BY created_at`);
    const userMap = new Map<string, string>(); // PaiChat user id -> merged user id
    let linked = 0, created = 0;

    for (const u of srcUsers) {
      const isAdmin = u.roles.some((r: string) => r === "admin" || r === "super_admin");
      const existing = await target.query(`SELECT id, password FROM users WHERE lower(email) = lower($1)`, [u.email]);

      if (existing.rows.length) {
        const t = existing.rows[0];
        userMap.set(u.id, t.id);
        await target.query(
          `UPDATE users SET
             legacy_chat_password = CASE WHEN password = $2 THEN legacy_chat_password ELSE $2 END,
             company = COALESCE(company, $3),
             chat_onboarding_completed = chat_onboarding_completed OR $4,
             updated_at = now()
           WHERE id = $1`,
          [t.id, u.password_hash, u.business_name, u.onboarding_completed],
        );
        linked++;
      } else {
        userMap.set(u.id, u.id);
        const res = await target.query(
          `INSERT INTO users (id, email, password, name, role, plan_type, is_active, company,
                              blocked_reason, blocked_at, chat_onboarding_completed, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, 'free', $6, $7, $8, $9, $10, $11, $12)
           ON CONFLICT (id) DO NOTHING`,
          [
            u.id, u.email, u.password_hash,
            (u.full_name && u.full_name.trim()) || u.email.split("@")[0],
            isAdmin ? "admin" : "user",
            !u.is_banned, u.business_name,
            u.is_banned ? "Banned on PaiChat" : null, u.is_banned ? u.updated_at : null,
            u.onboarding_completed, u.created_at, u.updated_at,
          ],
        );
        created += res.rowCount ?? 0;
      }
    }
    report.push(`users: ${srcUsers.length} in PaiChat -> ${linked} linked to existing PaiCall accounts, ${created} new accounts`);

    const mapUser = (id: string | null) => {
      if (id == null) return null;
      const mapped = userMap.get(id);
      if (!mapped) throw new Error(`Unmapped PaiChat user id ${id}`);
      return mapped;
    };

    // ---- Chat tables (ids kept) -------------------------------------------
    const copies: { table: string; rows: Row[]; conflict?: string }[] = [
      { table: "chat_chatbots", rows: (await all(`SELECT * FROM chatbots`)).map((r) => ({ ...r, user_id: mapUser(r.user_id) })) },
      { table: "chat_chatbot_settings", rows: await all(`SELECT * FROM chatbot_settings`), conflict: "(chatbot_id)" },
      { table: "chat_knowledge_base", rows: (await all(`SELECT * FROM knowledge_base`)).map((r) => ({ ...r, user_id: mapUser(r.user_id) })) },
      { table: "chat_chatbot_knowledge", rows: await all(`SELECT * FROM chatbot_knowledge`), conflict: "(chatbot_id, knowledge_id)" },
      { table: "chat_knowledge_chunks", rows: (await all(`SELECT id, knowledge_id, user_id, content, chunk_index, token_count, embedding::text AS embedding, created_at FROM knowledge_chunks`)).map((r) => ({ ...r, user_id: mapUser(r.user_id) })) },
      { table: "chat_chatbot_products", rows: await all(`SELECT * FROM chatbot_products`) },
      { table: "chat_messages", rows: (await all(`SELECT * FROM messages`)).map((r) => ({ ...r, user_id: mapUser(r.user_id), sources: r.sources == null ? null : JSON.stringify(r.sources) })) },
      { table: "chat_leads", rows: await all(`SELECT * FROM leads`) },
      { table: "chat_usage", rows: (await all(`SELECT * FROM usage`)).map((r) => ({ ...r, user_id: mapUser(r.user_id) })) },
      { table: "chat_api_keys", rows: (await all(`SELECT * FROM api_keys`)).map((r) => ({ ...r, user_id: mapUser(r.user_id) })) },
    ];
    for (const c of copies) {
      if (c.table === "chat_chatbot_settings") {
        c.rows = c.rows.map((r) => ({ ...r, appearance: JSON.stringify(r.appearance ?? {}) }));
      }
      const n = await insertRows(c.table, c.rows, c.conflict);
      report.push(`${c.table}: ${c.rows.length} in PaiChat, ${n} inserted`);
    }

    // ---- Feedback -> PaiCall user_feedback ---------------------------------
    const feedback = await all(`SELECT * FROM feedback_submissions`);
    const fbRows = feedback.filter((f) => f.user_id).map((f) => ({
      id: f.id,
      user_id: mapUser(f.user_id),
      type: "other",
      subject: f.rating != null ? `PaiChat feedback (rating ${f.rating}/5)` : "PaiChat feedback",
      description: f.message,
      status: "open",
      created_at: f.created_at,
    }));
    const fbInserted = await insertRows("user_feedback", fbRows);
    report.push(`feedback: ${feedback.length} in PaiChat (${feedback.length - fbRows.length} anonymous, kept out), ${fbInserted} inserted into user_feedback`);

    // ---- Verify ------------------------------------------------------------
    const checks: [string, string][] = [
      ["chatbots", "chat_chatbots"], ["chatbot_settings", "chat_chatbot_settings"],
      ["knowledge_base", "chat_knowledge_base"], ["chatbot_knowledge", "chat_chatbot_knowledge"],
      ["knowledge_chunks", "chat_knowledge_chunks"], ["chatbot_products", "chat_chatbot_products"],
      ["messages", "chat_messages"], ["leads", "chat_leads"], ["usage", "chat_usage"], ["api_keys", "chat_api_keys"],
    ];
    for (const [s, t] of checks) {
      const ids = (await all(`SELECT count(*)::int AS n FROM ${s}`))[0].n;
      const present = (await target.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n;
      if (present < ids) throw new Error(`Verification failed: ${s} has ${ids} rows but ${t} has ${present}`);
    }
    const embeddings = (await target.query(`SELECT count(embedding)::int AS n FROM chat_knowledge_chunks`)).rows[0].n;
    const srcEmbeddings = (await all(`SELECT count(embedding)::int AS n FROM knowledge_chunks`))[0].n;
    if (embeddings < srcEmbeddings) throw new Error(`Verification failed: ${srcEmbeddings} embeddings in PaiChat, ${embeddings} copied`);
    for (const u of srcUsers) {
      const r = await target.query(`SELECT 1 FROM users WHERE id = $1 AND (password = $2 OR legacy_chat_password = $2)`, [userMap.get(u.id), u.password_hash]);
      if (!r.rows.length) throw new Error(`Verification failed: PaiChat password for ${u.email} not preserved`);
    }
    report.push("verification: all row counts, embeddings and passwords match");

    if (DRY_RUN) {
      await target.query("ROLLBACK");
      report.push("DRY RUN: rolled back, nothing saved");
    } else {
      await target.query("COMMIT");
      report.push("COMMITTED");
    }
    console.log(report.join("\n"));
  } catch (err) {
    await target.query("ROLLBACK");
    console.error(report.join("\n"));
    console.error("ROLLED BACK:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  } finally {
    await source.end();
    await target.end();
  }
}

main();
