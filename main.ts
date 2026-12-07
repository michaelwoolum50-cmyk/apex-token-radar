// Meridian Pre-Token Radar — entry point for make.fun token-radar-01 (Node 22, standard library only).
// Imports the single-source econometric engine directly from dashboard/model.js so the judged dossier
// carries the exact valuation, validation, launch-odds, bootstrap, and farm-economics code that built board.json.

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

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`meridian radar: missing snapshot at ${inputFile}\n`);
  process.exit(2);
}

const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snapshot = model.parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = model.buildRadar(snapshot);
const issue = model.boardIssue(board, snapshot);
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
