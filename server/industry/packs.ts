/**
 * AGT-08: industry packs — install in one click, then test.
 *
 *   install  in the workspace's language (English or Arabic): the pipelines with their stages (won / lost stages set
 *            in the funnel), the custom fields, the knowledge-base skeleton (a FAQ to fill in), the AI employees with
 *            their playbooks, tools (e.g. booking) and a working web-chat chatbot each, the sample sequence and outreach
 *            templates as draft messaging campaigns, task templates for the field team, and live automations (IND-05:
 *            quote follow-ups, an accepted job's tasks). Installing again adds only what is missing (nothing is
 *            duplicated or overwritten).
 *   test     each employee plays its pack's 3 scenarios in the sandbox (AGT-06: a simulated customer, then the judge)
 *            from the employee's own prompt and playbook; results are kept on the install.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { composePrompt, normalizeEmployee } from "@shared/ai-employees";
import { compilePlaybook, normalizePlaybook } from "@shared/playbook";
import { normalizeScenario } from "@shared/agent-scenarios";
import { employeeInput, PACK_KEYS, PACKS, packAutomationGraph, pick, pipelinesOf, type Lang, type PackAutomation, type PackKey, type PackSequence } from "@shared/industry-packs";

export class PackError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const packOf = (key: unknown) => {
  if (!(PACK_KEYS as readonly string[]).includes(String(key))) throw new PackError(404, "Unknown pack");
  return PACKS[key as PackKey];
};
const langOf = (v: unknown): Lang => (v === "ar" ? "ar" : "en");

/** The packs with what each installs (for the wizard and Settings → Industry packs). */
export async function listPacks(userId: string, lang: unknown) {
  const l = langOf(lang);
  const { rows } = await utcQuery(pool, `SELECT pack_key, language, installed_at, tests, tested_at FROM industry_pack_installs WHERE user_id = $1 ORDER BY installed_at DESC`, [userId]);
  return PACK_KEYS.map((k) => {
    const p = PACKS[k];
    const done = rows.find((r: any) => r.pack_key === k);
    return {
      key: k, name: pick(p.name, l), description: pick(p.description, l),
      employees: p.employees.map((e) => ({ key: e.key, name: pick(e.name, l), role: pick(e.role, l) })),
      pipeline: { name: pick(p.pipeline.name, l), stages: p.pipeline.stages.map((s) => pick(s.name, l)) },
      pipelines: pipelinesOf(p).map((x) => ({ name: pick(x.name, l), stages: x.stages.map((s) => pick(s.name, l)) })),
      fields: p.fields.map((f) => pick(f.label, l)), knowledge: p.knowledge.map((k) => pick(k.name, l)), sequence: pick(p.sequence.name, l),
      templates: (p.outreachTemplates ?? []).map((t) => pick(t.name, l)),
      taskTemplates: (p.taskTemplates ?? []).map((t) => pick(t.name, l)),
      automations: (p.automations ?? []).map((a) => ({ name: pick(a.name, l), description: pick(a.description, l) })),
      scenarios: p.employees.reduce((a, e) => a + e.scenarios.length, 0),
      installed: done ? { language: done.language, at: done.installed_at, tests: done.tests, testedAt: done.tested_at } : null,
    };
  });
}

export async function installPack(userId: string, key: unknown, opts: { language?: unknown } = {}) {
  const pack = packOf(key);
  const { getWorkspaceSettings } = await import("../services/workspace");
  const lang = opts.language === "ar" || opts.language === "en" ? opts.language : langOf((await getWorkspaceSettings(userId)).language);
  const created: Record<string, unknown> = {
    pipelineId: null, pipelineIds: {} as Record<string, string>, fields: [] as string[], knowledgeIds: [] as string[],
    employees: [] as Array<{ key: string; id: string }>, campaignId: null, templateCampaignIds: [] as string[],
    taskTemplateIds: {} as Record<string, string>, automationIds: [] as string[], skipped: [] as string[], warnings: [] as string[],
  };
  const skipped = created.skipped as string[];
  const warnings = created.warnings as string[];

  // 1. Pipelines and their stages; each pack's won / lost stages go into the funnel settings.
  const { listPipelines, createPipeline, stageKey } = await import("../pipelines/service");
  const pipelineIds = created.pipelineIds as Record<string, string>;
  const have = await listPipelines(userId);
  for (const pl of pipelinesOf(pack)) {
    const name = pick(pl.name, lang);
    const existing = have.find((p) => p.name === name);
    if (existing) { pipelineIds[pl.key] = existing.id; skipped.push(`Pipeline "${name}" (already there)`); continue; }
    pipelineIds[pl.key] = (await createPipeline(userId, { name, stages: pl.stages.map((s) => ({ name: pick(s.name, lang), color: s.color })) })).id;
  }
  created.pipelineId = pipelineIds[pack.pipeline.key];
  // A stage's key in the CRM comes from its name in the chosen language (the automations' triggers use the same).
  const keyOf = (pipelineKey: string, stage: string) => {
    const pl = pipelinesOf(pack).find((x) => x.key === pipelineKey)!;
    return stageKey(pick(pl.stages.find((s) => s.key === stage)!.name, lang));
  };
  const { getFunnelSettings, saveFunnelSettings } = await import("../inbound/funnel");
  const funnel = await getFunnelSettings(userId);
  await saveFunnelSettings(userId, {
    wonStages: [...new Set([...funnel.wonStages, ...pipelinesOf(pack).flatMap((pl) => pl.won.map((k) => keyOf(pl.key, k)))])],
    lostStages: [...new Set([...funnel.lostStages, ...pipelinesOf(pack).flatMap((pl) => pl.lost.map((k) => keyOf(pl.key, k)))])],
  });

  // 2. Custom fields
  const { createDef, listDefs } = await import("../custom-fields/service");
  for (const f of pack.fields) {
    const have = await listDefs(userId, f.entity);
    if (have.some((d) => d.key === f.key)) { skipped.push(`Field "${pick(f.label, lang)}" (already there)`); continue; }
    await createDef(userId, {
      entity: f.entity, key: f.key, label: f.label.en, labelAr: f.label.ar, type: f.type, currency: f.currency,
      options: (f.options ?? []).map((o) => pick(o, lang)),
    });
    (created.fields as string[]).push(f.key);
  }

  // 3. Knowledge-base skeleton (a FAQ with the questions to answer)
  const { createItem } = await import("../knowledge-library/service");
  const knowledgeIds: string[] = [];
  for (const k of pack.knowledge) {
    const name = pick(k.name, lang);
    const { rows } = await utcQuery(pool, `SELECT id FROM chat_knowledge_base WHERE user_id = $1 AND file_name = $2 LIMIT 1`, [userId, name]);
    if (rows[0]) { knowledgeIds.push(rows[0].id); skipped.push(`Knowledge "${name}" (already there)`); continue; }
    try {
      const item: any = await createItem(userId, { kind: "faq", name, structured: { kind: "faq", items: k.items.map((i) => ({ question: pick(i.q, lang), answer: pick(i.a, lang) })) } });
      if (item?.id) knowledgeIds.push(item.id);
    } catch (e: any) {
      // Saved but not indexed (the AI is unavailable or its allowance is used up): keep it and carry on — it is
      // indexed again when the owner edits it, and the install isn't left half done.
      if (e?.status !== 422) throw e;
      const { rows: saved } = await utcQuery(pool, `SELECT id FROM chat_knowledge_base WHERE user_id = $1 AND file_name = $2 LIMIT 1`, [userId, name]);
      if (!saved[0]) throw e;
      knowledgeIds.push(saved[0].id);
      warnings.push(`Knowledge "${name}" was saved but not indexed yet: open it in Knowledge and save it again`);
    }
  }
  created.knowledgeIds = knowledgeIds;

  // 4. AI employees (each with a working web-chat chatbot). One the plan has no room for (its chatbot limit) is left
  // out with a warning; installing again after an upgrade adds it.
  const { createEmployee } = await import("../ai-employees/service");
  for (const e of pack.employees) {
    const name = pick(e.name, lang);
    const { rows } = await utcQuery(pool, `SELECT id FROM ai_employees WHERE user_id = $1 AND name = $2 LIMIT 1`, [userId, name]);
    if (rows[0]) { (created.employees as any[]).push({ key: e.key, id: rows[0].id }); skipped.push(`AI employee "${name}" (already there)`); continue; }
    try {
      const made: any = await createEmployee(userId, employeeInput(e, lang, knowledgeIds), { by: "Industry pack" });
      (created.employees as any[]).push({ key: e.key, id: made.id });
    } catch (err: any) {
      if (err?.status !== 403) throw err;
      warnings.push(`AI employee "${name}" not added: ${err.message}`);
    }
  }

  // 5. The sample sequence and the outreach templates (IND-03) as draft messaging campaigns: nothing is sent.
  created.campaignId = await draftCampaign(userId, pack.sequence, lang, skipped);
  for (const t of pack.outreachTemplates ?? []) (created.templateCampaignIds as string[]).push(await draftCampaign(userId, t, lang, skipped));

  // 6. Task templates for the field team (IND-05): assigned to the best available field staff.
  const taskTemplateIds = created.taskTemplateIds as Record<string, string>;
  if (pack.taskTemplates?.length) {
    const { listTemplates, saveTemplate } = await import("../tasks/templates");
    const existing = await listTemplates(userId);
    for (const t of pack.taskTemplates) {
      const name = pick(t.name, lang);
      const found = existing.find((x) => x.name === name);
      if (found) { taskTemplateIds[t.key] = found.id; skipped.push(`Task template "${name}" (already there)`); continue; }
      const saved = await saveTemplate(userId, null, {
        name, type: t.type, title: pick(t.title, lang), checklist: t.checklist.map((c) => pick(c, lang)), assigneeRule: "best", dueTime: t.dueTime, priority: "normal",
      });
      taskTemplateIds[t.key] = saved.id;
    }
  }

  // 7. Live automations (IND-05): started by a lead moving into a stage of the pack's pipeline.
  for (const a of pack.automations ?? []) {
    const id = await installAutomation(userId, a, lang, { pipelineIds, keyOf, taskTemplateIds }, skipped, warnings);
    if (id) (created.automationIds as string[]).push(id);
  }

  const { rows } = await utcQuery(pool,
    `INSERT INTO industry_pack_installs (user_id, pack_key, language, created) VALUES ($1, $2, $3, $4) RETURNING id, installed_at`,
    [userId, pack.key, lang, JSON.stringify(created)]);
  return { installId: rows[0].id, pack: pack.key, language: lang, created };
}

/** A pack sequence as a draft messaging campaign (or the one already there); returns its id. */
async function draftCampaign(userId: string, seq: PackSequence, lang: Lang, skipped: string[]): Promise<string> {
  const name = pick(seq.name, lang);
  const { rows } = await utcQuery(pool, `SELECT id FROM messaging_campaigns WHERE user_id = $1 AND name = $2 LIMIT 1`, [userId, name]);
  if (rows[0]) { skipped.push(`Sequence "${name}" (already there)`); return rows[0].id; }
  const { createCampaign } = await import("../messaging-campaigns/service");
  const c = await createCampaign(userId, {
    name, objective: pick(seq.objective, lang),
    steps: seq.steps.map((s, i) => (s.type === "email" ? { key: `s${i + 1}`, type: "email", subject: pick(s.subject, lang), body: pick(s.body, lang) } : { key: `s${i + 1}`, type: "wait", days: s.days, hours: 0 })),
  });
  return c.id;
}

async function installAutomation(
  userId: string, a: PackAutomation, lang: Lang,
  ctx: { pipelineIds: Record<string, string>; keyOf: (pipeline: string, stage: string) => string; taskTemplateIds: Record<string, string> },
  skipped: string[], warnings: string[],
): Promise<string | null> {
  const name = pick(a.name, lang);
  const { rows } = await utcQuery(pool, `SELECT id FROM automations WHERE user_id = $1 AND name = $2 LIMIT 1`, [userId, name]);
  if (rows[0]) { skipped.push(`Automation "${name}" (already there)`); return rows[0].id; }
  const { createAutomation, activateAutomation } = await import("../automations/service");
  const { settingsSchema } = await import("../automations/definition");
  const made: any = await createAutomation(userId, {
    name, description: pick(a.description, lang),
    trigger: { type: "lead_stage_changed", config: { stage: ctx.keyOf(a.trigger.pipeline, a.trigger.stage), pipelineId: ctx.pipelineIds[a.trigger.pipeline] } },
    graph: packAutomationGraph(a, lang, ctx.taskTemplateIds),
    settings: settingsSchema.parse({ exitOn: a.exitOn }),
  });
  try {
    await activateAutomation(userId, made.id);
  } catch (e: any) {
    // Left as a draft (e.g. the tasks module is off): the owner can switch it on from Automations.
    warnings.push(`Automation "${name}" was added but not switched on: ${e?.message ?? e}`);
  }
  return made.id;
}

/** Plays each employee's 3 scenarios (from the installed employee's prompt and playbook) and keeps the results. */
export async function testPack(userId: string, key: unknown) {
  const pack = packOf(key);
  const { rows } = await utcQuery(pool, `SELECT id, created, language FROM industry_pack_installs WHERE user_id = $1 AND pack_key = $2 ORDER BY installed_at DESC LIMIT 1`, [userId, pack.key]);
  if (!rows[0]) throw new PackError(409, "Install the pack first");
  const { getEmployee } = await import("../ai-employees/service");
  const { simulate } = await import("../agent-sandbox/service");
  const results: Array<{ employee: string; scenario: string; status: string; summary: string; checks: unknown }> = [];
  for (const e of pack.employees) {
    const ref = (rows[0].created?.employees ?? []).find((x: any) => x.key === e.key);
    if (!ref) { results.push({ employee: e.key, scenario: "-", status: "skipped", summary: "Not installed (plan limit): install the pack again after upgrading", checks: [] }); continue; }
    const emp: any = await getEmployee(userId, ref.id).catch(() => null);
    if (!emp) { results.push({ employee: e.key, scenario: "-", status: "error", summary: "The employee was deleted", checks: [] }); continue; }
    const input = normalizeEmployee(emp);
    const playbook = normalizePlaybook(input.playbook);
    const agent = { id: emp.id, name: input.name, engine: "pack-test", systemPrompt: composePrompt(input), firstMessage: input.channels.web_chat.welcomeMessage, tools: [], live: new Map(), notes: [] };
    for (const sc of e.scenarios) {
      const s = { ...normalizeScenario({ name: sc.name, persona: sc.persona, opening: sc.opening, expectations: sc.expectations }), key: `${e.key}:${sc.key}` };
      try {
        const r = await simulate(agent as any, s as any, compilePlaybook(playbook));
        results.push({ employee: input.name, scenario: sc.name, status: r.status, summary: r.summary, checks: r.checks });
      } catch (err: any) {
        results.push({ employee: input.name, scenario: sc.name, status: "error", summary: String(err?.message ?? err).slice(0, 300), checks: [] });
      }
    }
  }
  const tests = { results, passed: results.filter((r) => r.status === "passed").length, total: results.filter((r) => r.status !== "skipped").length };
  await utcQuery(pool, `UPDATE industry_pack_installs SET tests = $2, tested_at = now() WHERE id = $1`, [rows[0].id, JSON.stringify(tests)]);
  return tests;
}
