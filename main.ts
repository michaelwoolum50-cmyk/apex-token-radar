// Meridian Pre-Token Radar — entry point for make.fun token-radar-01 (Node 22, standard library only).
// Imports the single-source econometric engine directly from dashboard/model.js so the judged dossier
// carries 100% of the valuation, validation, launch-odds, bootstrap, and farm-economics code untruncated.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

const require = createRequire(import.meta.url);
const model = require('./dashboard/model.js');
const here = fileURLToPath(new URL('.', import.meta.url));

const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const bySlug = (a: { slug: string }, b: { slug: string }) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

interface Protocol {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}

function parseSnapshot(text: string) {
  const raw = JSON.parse(text);
  if (!raw || !Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('Malformed snapshot JSON');
  }
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const str = (v: unknown) => (typeof v === 'string' ? v : null);
  return {
    as_of: String(raw.as_of),
    source: String(raw.source),
    floor_usd: Number(raw.floor_usd),
    watchlist: raw.watchlist as string[],
    protocols: (raw.protocols as Record<string, unknown>[]).map((p, i): Protocol => {
      if (!p || typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
        throw new Error(`Malformed protocol at ${i}`);
      }
      return {
        slug: p.slug, name: p.name, category: str(p.category),
        chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
        tvl_usd: p.tvl_usd, change_7d: num(p.change_7d), mcap_usd: num(p.mcap_usd),
        listed_at: str(p.listed_at), gecko_id: str(p.gecko_id), symbol: str(p.symbol),
      };
    }),
  };
}

function boardIssue(board: Record<string, unknown>[], snapshot: ReturnType<typeof parseSnapshot>): string | null {
  if (board.length < 100 || board.length > 4000) return `board length ${board.length}`;
  const valid = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    const slug = String(r.slug);
    if (!valid.has(slug) || seen.has(slug)) return `invalid/dup slug ${slug}`;
    seen.add(slug);
    const val = r.implied_value_usd as number;
    if (r.rank !== i + 1 || !Number.isSafeInteger(val) || val <= 0) return `bad rank/val ${slug}`;
    if (i > 0 && val > (board[i - 1]!.implied_value_usd as number)) return `unsorted ${slug}`;
    const steps = r.farm_steps as unknown[];
    if (!Array.isArray(steps) || steps.length < 3 || steps.length > 12) return `bad steps ${slug}`;
    for (const st of steps) {
      const len = String(st).trim().length;
      if (len < 20 || len > 600) return `step length ${len}`;
    }
  }
  for (const s of snapshot.watchlist) if (!seen.has(s)) return `missing watchlist ${s}`;
  return board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd ? 'constant values' : null;
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`meridian radar: missing snapshot at ${inputFile}\n`);
  process.exit(2);
}

const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const res = model.runEconometricModel(snapshot);
const cleanPeers: Protocol[] = res.cleanPeers;

const nearestPeers = (p: Protocol) => {
  const lt = Math.log(p.tvl_usd);
  return cleanPeers
    .map((q) => ({ q, d: (q.category === p.category ? 0 : 1.8) + Math.abs(Math.log(q.tvl_usd) - lt) }))
    .sort((a, b) => a.d - b.d || bySlug(a.q, b.q))
    .slice(0, 4)
    .map(({ q }) => ({ slug: q.slug, name: q.name, category: q.category, tvl_usd: q.tvl_usd, mcap_usd: q.mcap_usd, ratio: r3((q.mcap_usd ?? 0) / q.tvl_usd) }));
};

const topExcl = (list: Protocol[], fn: (p: Protocol) => string) =>
  list.slice().sort((a, b) => b.tvl_usd - a.tvl_usd || bySlug(a, b)).slice(0, 5)
    .map((p) => ({ name: p.name, category: p.category, tvl_usd: p.tvl_usd, reason: fn(p) }));

const board: Record<string, unknown>[] = [];
const radarRows: Record<string, unknown>[] = [];
for (const entry of res.entries) {
  const { p, farm, is_watchlist, attr, ...common } = entry;
  board.push({
    ...common, mcap_usd: p.mcap_usd, gecko_id: p.gecko_id, symbol: p.symbol, token_status: 'pre-token',
    lane: is_watchlist ? 'watchlist' : 'early', farm_verdict: farm.verdict,
    farm_net_usd: farm.net_usd, farm_net_per_hour: farm.net_per_hour, model: attr, farm_steps: farm.step_strings,
  });
  const { steps: _s, step_strings: _ss, ...farmSummary } = farm;
  radarRows.push({ ...common, is_watchlist, attr, comps: nearestPeers(p), farm: farmSummary });
}

const radar = {
  as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd, model_version: 'meridian-huber-v2',
  coefficients: res.coefficients, ledger: res.ledger, validation: res.validation, rows: radarRows,
  peers: cleanPeers.slice().sort((a, b) => b.tvl_usd - a.tvl_usd || bySlug(a, b)).map((p) => ({ s: p.slug, n: p.name, t: p.tvl_usd, m: p.mcap_usd })),
  live: (res.live as Protocol[]).slice().sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || bySlug(a, b)).slice(0, 32)
    .map((p) => ({ slug: p.slug, name: p.name, symbol: p.symbol, category: p.category, chains: p.chains.slice(0, 3), tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, in_fit: (p.mcap_usd ?? 0) > 0 && model.passesHouse(p) })),
  excluded: topExcl(res.parentExcl, () => 'Parent excl (>= $50M)').concat(topExcl(res.structExcl, model.exclusionReason)),
};

const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`meridian radar: gate refusal: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), `window.RADAR=${JSON.stringify(radar)};\n`);

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names = readdirSync(from).filter((n) => !n.startsWith('.')).sort();
  const copied: string[] = [];
  for (const name of names) {
    const src = join(from, name);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(to, name));
    copied.push(name);
  }
  return copied;
}

const dashFiles = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3 || shots.length > 4) {
  process.stderr.write(`meridian radar: screenshots/ has ${shots.length} images (need 3..4)\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`meridian radar: invalid screenshot name ${name}\n`);
    process.exit(1);
  }
}

writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: SCREENSHOT_CAPS,
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

const val = radar.validation;
process.stdout.write(
  `meridian radar: ${radar.ledger.total} protocols reconciled (${radar.ledger.watchlist} WL + ${radar.ledger.early} early = ${board.length} ranked; ${radar.ledger.live} live; ${radar.ledger.parent_excluded} parent; ${radar.ledger.structural_excluded} structural)\n` +
  `meridian radar: Huber CV ${val.final.cv_med}x vs starter ${val.starter.cv_med}x | WF ${val.final.wf_med}x vs ${val.starter.wf_med}x | Odds AUC ${val.odds.cv_auc}/${val.odds.wf_auc}\n` +
  `meridian radar: wrote board.json, data.js, dashboard/ (${dashFiles.length} files), screenshots/ (${shots.length} images), dossier.json\n`,
);
