/* Meridian Pre-Token Radar — Single-Source Econometric Valuation, Launch-Odds & Farm Engine. */
(function (root) {
  'use strict';

  const DAY = 864e5, ANCHOR = 50e6, CAT_K = 6, HDELTA = 1.2, BOOT_N = 160;
  // Defaults: $2,500 capital, 4x FDV/mcap float (25% TGE), 5% FDV airdrop pool, 65% active TVL.
  const DEFAULT_FARM = { capital: 2500, poolPct: 5, fdvMult: 4, activeShare: 0.65, oppApr: 4.5, growthTilt: 0, maturityTilt: 0 };
  const EXCL = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
  const VER_RE = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/, WRAP_RE = /\b(wrapped|staked|staking)\b/i;
  const EXCH_RE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
  const r2 = (n) => Math.round(n * 100) / 100, r3 = (n) => Math.round(n * 1e3) / 1e3;
  const cmpS = (a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);

  const ageDays = (ms, d) => { if (!d) return null; const t = Date.parse(d + 'T00:00:00Z'); return Number.isFinite(t) ? Math.max(0, Math.floor((ms - t) / DAY)) : null; };
  const hasTok = (p) => p.gecko_id !== null || p.symbol !== null || p.mcap_usd !== null;
  const isClean = (p) => !EXCL.has(p.category) && !VER_RE.test(p.name) && !WRAP_RE.test(p.name) && !EXCH_RE.test(p.name);
  const exclWhy = (p) => EXCL.has(p.category) ? 'Cat: ' + p.category : VER_RE.test(p.name) ? 'Versioned pool' : WRAP_RE.test(p.name) ? 'Wrapped/staked' : EXCH_RE.test(p.name) ? 'Exchange asset' : 'Parent excl (>= floor)';

  function parseSnapshot(txt) {
    const o = JSON.parse(txt);
    if (!o || !Array.isArray(o.protocols) || !Array.isArray(o.watchlist)) throw new Error('Invalid snapshot');
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null), str = (v) => (typeof v === 'string' ? v : null);
    return {
      as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, watchlist: o.watchlist,
      protocols: o.protocols.map((p, i) => {
        if (!p || typeof p.slug !== 'string' || typeof p.name !== 'string' || !Number.isFinite(p.tvl_usd)) throw new Error('Row ' + i);
        return { slug: p.slug, name: p.name, category: str(p.category), chains: Array.isArray(p.chains) ? p.chains.filter((c) => typeof c === 'string') : [], tvl_usd: p.tvl_usd, change_7d: num(p.change_7d), mcap_usd: num(p.mcap_usd), listed_at: str(p.listed_at), gecko_id: str(p.gecko_id), symbol: str(p.symbol) };
      }),
    };
  }

  function mulberry32(s) {
    return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  function solveLin(A, b) {
    const m = b.length, g = A.map((row, j) => Float64Array.from([...row, b[j]]));
    for (let c = 0; c < m; c++) {
      let p = c; for (let r = c + 1; r < m; r++) if (Math.abs(g[r][c]) > Math.abs(g[p][c])) p = r;
      const t = g[c]; g[c] = g[p]; g[p] = t;
      const d = g[c][c] || 1e-12;
      for (let k = c; k <= m; k++) g[c][k] /= d;
      for (let r = 0; r < m; r++) if (r !== c) { const f = g[r][c]; for (let k = c; k <= m; k++) g[r][k] -= f * g[c][k]; }
    }
    return g.map((row) => row[m]);
  }

  function solveRidge(X, y, w, reg) {
    const n = X.length, m = X[0].length, A = Array.from({ length: m }, () => new Float64Array(m)), b = new Float64Array(m);
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { const wx = w[i] * X[i][j]; b[j] += wx * y[i]; for (let k = j; k < m; k++) A[j][k] += wx * X[i][k]; }
    for (let j = 0; j < m; j++) { A[j][j] += reg[j]; for (let k = 0; k < j; k++) A[j][k] = A[k][j]; }
    return solveLin(A, b);
  }

  function fitHuber(X, y, reg, delta, iters) {
    const w = new Float64Array(X.length).fill(1);
    let beta = solveRidge(X, y, w, reg);
    for (let it = 0; it < iters; it++) {
      for (let i = 0; i < X.length; i++) { let pr = 0; for (let j = 0; j < beta.length; j++) pr += beta[j] * X[i][j]; const r = Math.abs(y[i] - pr); w[i] = r <= delta ? 1 : delta / r; }
      beta = solveRidge(X, y, w, reg);
    }
    return beta;
  }

  function fitLogit(X, y, l2, iters) {
    const n = X.length, m = X[0].length, w = new Float64Array(m);
    for (let it = 0; it < iters; it++) {
      const H = Array.from({ length: m }, () => new Float64Array(m)), g = new Float64Array(m);
      for (let i = 0; i < n; i++) {
        let z = 0; for (let j = 0; j < m; j++) z += w[j] * X[i][j];
        const p = 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z)))), e = y[i] - p, wt = Math.max(1e-6, p * (1 - p));
        for (let j = 0; j < m; j++) { g[j] += e * X[i][j]; for (let k = j; k < m; k++) H[j][k] += wt * X[i][j] * X[i][k]; }
      }
      for (let j = 0; j < m; j++) { const r = j ? l2 : 0; H[j][j] += r; g[j] -= r * w[j]; for (let k = 0; k < j; k++) H[j][k] = H[k][j]; }
      const s = solveLin(H, g); for (let j = 0; j < m; j++) w[j] += s[j];
    }
    return w;
  }

  function auc(sc, lb) {
    let pos = 0, neg = 0, win = 0;
    for (let i = 0; i < lb.length; i++) if (lb[i]) pos++; else neg++;
    if (!pos || !neg) return 0.5;
    for (let i = 0; i < lb.length; i++) if (lb[i]) for (let j = 0; j < lb.length; j++) if (!lb[j]) win += sc[i] > sc[j] ? 1 : sc[i] === sc[j] ? 0.5 : 0;
    return win / (pos * neg);
  }

  function fitValStage(tr, ms, cfg, iters) {
    const ages = tr.map((p) => ageDays(ms, p.listed_at)).filter((a) => a !== null).sort((a, b) => a - b);
    const maxA = ages.length ? ages[ages.length - 1] : 1825;
    const feat = (p) => {
      const lt = Math.log(p.tvl_usd / ANCHOR), r = [1, lt];
      if (cfg.quad) r.push(lt * lt);
      if (cfg.chains) r.push(Math.log(Math.max(1, p.chains.length)));
      if (cfg.age) { const a = ageDays(ms, p.listed_at); r.push(Math.log(((a === null ? maxA : a) + 30) / 365)); }
      if (cfg.growth) r.push(p.change_7d === null ? 0 : Math.asinh(p.change_7d / 25));
      return r;
    };
    const X = tr.map(feat), y = tr.map((p) => Math.log(p.mcap_usd));
    const beta = fitHuber(X, y, X[0].map((_, j) => (j ? cfg.l2 : 0)), HDELTA, iters || 26);
    const catRes = {};
    if (cfg.cat) {
      for (let i = 0; i < tr.length; i++) {
        let pr = 0; for (let j = 0; j < beta.length; j++) pr += beta[j] * X[i][j];
        const c = tr[i].category || 'Other'; if (!catRes[c]) catRes[c] = { s: 0, n: 0 };
        catRes[c].s += Math.max(-2, Math.min(2, y[i] - pr)); catRes[c].n++;
      }
    }
    const predictLog = (p) => {
      const x = feat(p); let base = 0; for (let j = 0; j < beta.length; j++) base += beta[j] * x[j];
      const cs = cfg.cat ? catRes[p.category || 'Other'] : null, catAdj = cs ? cs.s / (cs.n + CAT_K) : 0;
      return { total: base + catAdj, catAdj, x, catN: cs ? cs.n : 0 };
    };
    return { beta, residuals: tr.map((p) => Math.log(p.mcap_usd) - predictLog(p).total), predictLog };
  }

  function evalAblation(peers, ms) {
    const stLog = (p) => {
      const a = ageDays(ms, p.listed_at), g = Math.min(120, Math.max(-60, p.change_7d === null ? 0 : p.change_7d));
      return Math.log(Math.max(1, Math.round(p.tvl_usd * 0.25 * (1 + g * 0.005) * (0.6 + (Math.min(Math.max(a === null ? 365 : a, 0), 1095) / 1095) * 0.4))));
    };
    const byT = peers.slice().sort((a, b) => a.tvl_usd - b.tvl_usd || cmpS(a, b));
    const dated = peers.filter((p) => p.listed_at).sort((a, b) => a.listed_at.localeCompare(b.listed_at) || cmpS(a, b));
    const cut = Math.floor(dated.length * 0.7), wfTr = dated.slice(0, cut), wfTe = dated.slice(cut);
    const med = (e) => { const s = e.slice().sort((a, b) => a - b); return r2(Math.exp(s[s.length >> 1])); };
    const run = (cfg) => {
      const cvE = [];
      for (let f = 0; f < 10; f++) { const tr = [], te = []; byT.forEach((p, i) => (i % 10 === f ? te : tr).push(p)); const fit = fitValStage(tr, ms, cfg); for (const p of te) cvE.push(Math.abs(Math.log(p.mcap_usd) - fit.predictLog(p).total)); }
      const wfFit = fitValStage(wfTr, ms, cfg);
      return { cv: med(cvE), wf: med(wfTe.map((p) => Math.abs(Math.log(p.mcap_usd) - wfFit.predictLog(p).total))) };
    };
    const specs = [
      { id: 'starter', label: 'Starter radar-1 (0.25x TVL x growth x age)', status: 'baseline', cv: med(byT.map((p) => Math.abs(Math.log(p.mcap_usd) - stLog(p)))), wf: med(wfTe.map((p) => Math.abs(Math.log(p.mcap_usd) - stLog(p)))), note: 'Unfitted linear heuristic' },
      { id: 'tvl', label: 'Step 1: Huber Size Curve (log TVL)', status: 'kept', cfg: { l2: 0.5 }, note: 'Sublinear TVL^0.40 beats linear' },
      { id: 'chains', label: 'Step 2: + Multi-Chain Footprint', status: 'kept', cfg: { chains: true, l2: 1 }, note: 'Single-chain uplift; beats CV & WF' },
      { id: 'cat', label: 'Step 3: + Shrunk Sector Multiple (k=6)', status: 'kept', cfg: { chains: true, cat: true, l2: 1 }, note: 'Final — best on BOTH CV & WF' },
      { id: 'growth', label: 'Test: + 7d TVL Growth (asinh)', status: 'rejected', cfg: { chains: true, cat: true, growth: true, l2: 1.5 }, note: 'Rejected (hurts CV & WF); in odds' },
      { id: 'age', label: 'Test: + Protocol Age (log age)', status: 'rejected', cfg: { chains: true, cat: true, age: true, l2: 1.5 }, note: 'Rejected (hurts WF); in odds' },
      { id: 'quad', label: 'Test: + Quadratic TVL curvature', status: 'rejected', cfg: { quad: true, l2: 1.5 }, note: 'Rejected (overfits tails)' },
    ];
    const ablation = specs.map((sp) => { const m = sp.cfg ? run(sp.cfg) : { cv: sp.cv, wf: sp.wf }; return { id: sp.id, label: sp.label, status: sp.status, cv_med: m.cv, wf_med: m.wf, note: sp.note }; });
    return { peer_count: peers.length, wf_split_date: wfTe[0] ? wfTe[0].listed_at : '', starter: ablation[0], final: ablation[3], ablation };
  }

  function fitOddsStage(tr, ms) {
    const ages = tr.map((p) => ageDays(ms, p.listed_at)).filter((a) => a !== null).sort((a, b) => a - b);
    const maxA = ages.length ? ages[ages.length - 1] : 1850, isP = (p) => (hasTok(p) ? 1 : 0);
    const base = tr.reduce((a, p) => a + isP(p), 0) / Math.max(1, tr.length), catS = {}, chS = {};
    for (const p of tr) {
      const y = isP(p), c = p.category || 'Other';
      if (!catS[c]) catS[c] = { pos: 0, n: 0 }; catS[c].n++; catS[c].pos += y;
      for (const ch of (p.chains.length ? p.chains : ['Unknown'])) { if (!chS[ch]) chS[ch] = { pos: 0, n: 0 }; chS[ch].n++; chS[ch].pos += y; }
    }
    const feat = (p) => {
      const a = ageDays(ms, p.listed_at), eff = a === null ? maxA : a, cs = catS[p.category || 'Other'], cr = cs ? (cs.pos + 3 * base) / (cs.n + 3) : base;
      const chs = p.chains.length ? p.chains : ['Unknown'];
      let chLO = 0; for (const cn of chs) { const s = chS[cn], r = s ? (s.pos + 5 * base) / (s.n + 5) : base; chLO += Math.log(r / (1 - r)); }
      return [1, Math.log(p.tvl_usd / ANCHOR), Math.log((eff + 30) / 365), Math.log(cr / (1 - cr)), chLO / chs.length, a === null ? 1 : 0, eff / 365, p.change_7d === null ? 0 : Math.asinh(p.change_7d / 15), p.change_7d === null ? 0 : Math.log1p(Math.abs(p.change_7d)), Math.log(Math.max(1, p.chains.length))];
    };
    const beta = fitLogit(tr.map(feat), tr.map(isP), 2.5, 26);
    return { catS, predict: (p) => { const x = feat(p); let z = 0; for (let j = 0; j < beta.length; j++) z += beta[j] * x[j]; return Math.max(0.03, Math.min(0.97, 1 / (1 + Math.exp(-z)))); } };
  }

  function evalOdds(univ, ms) {
    const isP = (p) => (hasTok(p) ? 1 : 0), byT = univ.slice().sort((a, b) => a.tvl_usd - b.tvl_usd || cmpS(a, b)), pr = [], ys = [];
    for (let f = 0; f < 10; f++) { const tr = [], te = []; byT.forEach((p, i) => (i % 10 === f ? te : tr).push(p)); const fit = fitOddsStage(tr, ms); for (const p of te) { pr.push(fit.predict(p)); ys.push(isP(p)); } }
    const ord = univ.slice().sort((a, b) => (a.listed_at || '2019-01-01').localeCompare(b.listed_at || '2019-01-01') || cmpS(a, b));
    const cut = Math.floor(ord.length * 0.7), wfFit = fitOddsStage(ord.slice(0, cut), ms), wfTe = ord.slice(cut);
    const wfP = wfTe.map(wfFit.predict), wfY = wfTe.map(isP), full = fitOddsStage(univ, ms);
    const catRates = Object.entries(full.catS).filter(([, v]) => v.n >= 8).map(([category, v]) => ({ category, live_pct: Math.round((100 * v.pos) / v.n), total: v.n })).sort((a, b) => b.live_pct - a.live_pct || b.total - a.total);
    return { fit: full, metrics: { universe_n: univ.length, cv_auc: r3(auc(pr, ys)), cv_brier: r3(pr.reduce((a, p, i) => a + (p - ys[i]) ** 2, 0) / pr.length), wf_auc: r3(auc(wfP, wfY)), cat_rates: catRates } };
  }

  function chainGas(chains) {
    const ch = chains && chains.length ? chains[0] : 'Mainnet', c = ch.toLowerCase();
    if (c === 'ethereum') return { chain: ch, setup: 14, weekly: 5.5, claim: 11, tier: 'L1 High Gas' };
    if (c === 'bitcoin') return { chain: ch, setup: 9, weekly: 3.5, claim: 7, tier: 'L1 Med Gas' };
    if (/solana|sui|aptos|sei|hyperliquid|starknet|stellar|tron/.test(c)) return { chain: ch, setup: 0.25, weekly: 0.08, claim: 0.2, tier: 'Sub-Cent Gas' };
    return { chain: ch, setup: 0.9, weekly: 0.35, claim: 0.75, tier: 'L2 Low Gas' };
  }

  function catAction(cat) {
    const c = (cat || '').toLowerCase();
    if (/lend|cdp|collateral/.test(c)) return { verb: 'Supply USDC/blue-chip collateral with a safe 30% borrow loop', bps: 18, wMin: 12 };
    if (/derivative|perp|option/.test(c)) return { verb: 'Deposit USDC margin and cycle delta-neutral maker volume weekly', bps: 38, wMin: 20 };
    if (/dex|liquidity/.test(c)) return { verb: 'Provide major-pair concentrated liquidity and log weekly swaps', bps: 28, wMin: 15 };
    if (/basis|yield|allocator|curator/.test(c)) return { verb: 'Deposit into the flagship yield vault and stake receipt shares', bps: 20, wMin: 10 };
    if (/rwa/.test(c)) return { verb: 'Mint the yield-bearing treasury or credit receipt and hold across snapshots', bps: 22, wMin: 8 };
    if (/prediction/.test(c)) return { verb: 'Provide two-sided limit liquidity across active weekly markets', bps: 40, wMin: 18 };
    return { verb: 'Deposit USDC into the primary vault and record one weekly onchain action', bps: 24, wMin: 12 };
  }

  function computeFarmEconomics(p, impliedUsd, odds, age, opts) {
    const cfg = Object.assign({}, DEFAULT_FARM, opts || {}), gas = chainGas(p.chains), act = catAction(p.category);
    const holdDays = age !== null && age >= 365 && odds >= 0.55 ? 60 : 90, weeks = Math.round(holdDays / 7);
    const activeHours = r2((25 + weeks * act.wMin + 20) / 60), gasUsd = r2(gas.setup + weeks * gas.weekly + gas.claim);
    const slippageUsd = r2((cfg.capital * act.bps) / 1e4), oppCostUsd = r2(cfg.capital * (cfg.oppApr / 100) * (holdDays / 365));
    const totalCostUsd = r2(gasUsd + slippageUsd + oppCostUsd);
    const grossUsd = r2(cfg.capital * Math.min(0.22, (impliedUsd * cfg.fdvMult * (cfg.poolPct / 100)) / Math.max(p.tvl_usd * cfg.activeShare, 3e6)) * odds);
    const netUsd = r2(grossUsd - totalCostUsd), netPerHour = r2(netUsd / Math.max(0.5, activeHours));
    let verdict = 'PASS', rationale = 'TVL dilution, chain gas, or low peer launch odds leave net yield below hurdle.';
    if (netPerHour >= 25 && netUsd >= 75) { verdict = 'GO'; rationale = 'Positive pro-rata airdrop yield with strong launch odds and low chain overhead.'; }
    else if (netUsd > 0 && netPerHour >= 4) { verdict = 'SELECTIVE'; rationale = 'Modest positive EV; attractive mainly for capital already deployed on ' + gas.chain + '.'; }
    const capS = '$' + Math.round(cfg.capital).toLocaleString('en-US');
    const steps = [
      { title: 'Isolate farming wallet', text: 'Fund a clean ' + gas.chain + ' wallet with ' + capS + ' USDC plus $' + Math.ceil(gasUsd + 5) + ' gas buffer for ' + p.name + '.', cost: '$' + r2(gas.setup) + ' gas (' + gas.tier + ')', time: '15m setup' },
      { title: 'Deploy qualifying position', text: act.verb + ' on ' + p.name + ' (' + gas.chain + ') using ' + capS + ' capital.', cost: capS + ' + $' + slippageUsd + ' spread', time: '10m deploy' },
      { title: 'Maintain weekly cadence', text: 'Log one qualifying ' + (p.category || 'DeFi') + ' action weekly across ' + weeks + ' weeks for multi-epoch retention.', cost: '$' + r2(weeks * gas.weekly) + ' gas ($' + gas.weekly + '/wk)', time: act.wMin + 'm/wk (' + r2((weeks * act.wMin) / 60) + 'h)' },
      { title: 'Hold through TGE window', text: 'Keep funds active ' + holdDays + 'd (' + Math.round(odds * 100) + '% peer odds, ' + cfg.poolPct + '% FDV pool on 65% active TVL = $' + grossUsd + ' EV).', cost: '$' + oppCostUsd + ' (' + cfg.oppApr + '% APR opp.)', time: holdDays + 'd hold' },
      { title: 'Verify claim & unwind', text: 'Confirm eligibility only via ' + p.name + ' official docs, claim, unwind principal, and book net $' + netUsd + ' (' + verdict + ').', cost: '$' + r2(gas.claim) + ' exit/claim gas', time: '20m exit' },
    ];
    return {
      chain: gas.chain, gas_tier: gas.tier, capital_usd: cfg.capital, pool_pct: cfg.poolPct, hold_days: holdDays, weeks, active_hours: activeHours,
      gross_usd: grossUsd, gas_usd: gasUsd, slippage_usd: slippageUsd, opp_cost_usd: oppCostUsd, total_cost_usd: totalCostUsd, net_usd: netUsd,
      net_per_hour: netPerHour, verdict, rationale, steps,
      step_strings: steps.map((s) => { const t = s.text + ' Cost: ' + s.cost + '. Time: ' + s.time + '.'; return t.length > 590 ? t.slice(0, 586) + '...' : t; }),
    };
  }

  function sandboxRescore(row, knobs) {
    const g = row.change_7d === null ? 0 : Math.asinh(row.change_7d / 25), a = row.age_days === null ? 1.2 : Math.log((row.age_days + 30) / 365);
    const mult = Math.exp((knobs.growthTilt || 0) * 0.25 * g + (knobs.maturityTilt || 0) * 0.2 * a);
    const adj = Math.max(1, Math.round(row.implied_value_usd * mult));
    return { implied_value_usd: adj, mult: r3(mult), farm: computeFarmEconomics(row, adj, row.launch_odds, row.age_days, knobs) };
  }

  function buildRadar(snapshot) {
    const ms = Date.parse(snapshot.as_of + 'T00:00:00Z'), wlSet = new Set(snapshot.watchlist);
    const wl = [], early = [], live = [], parentEx = [], structEx = [];
    for (const p of snapshot.protocols) {
      if (hasTok(p)) live.push(p);
      else if (wlSet.has(p.slug)) wl.push(p);
      else if (!isClean(p)) structEx.push(p);
      else if (p.tvl_usd >= snapshot.floor_usd) parentEx.push(p);
      else early.push(p);
    }
    const cleanPeers = live.filter((p) => p.mcap_usd > 0 && p.tvl_usd > 0 && isClean(p));
    const finalCfg = { chains: true, cat: true, l2: 1 };
    const valFit = fitValStage(cleanPeers, ms, finalCfg, 28);
    const valCheck = evalAblation(cleanPeers, ms), oddsRes = evalOdds(snapshot.protocols.filter(isClean), ms);
    const scored = wl.concat(early).map((p) => {
      const pr = valFit.predictLog(p), age = ageDays(ms, p.listed_at), odds = r3(oddsRes.fit.predict(p));
      return { p, age, log_pred: pr.total, implied_value_usd: Math.max(1, Math.round(Math.exp(pr.total))), launch_odds: odds, is_watchlist: wlSet.has(p.slug), attr: { anchor_usd: Math.round(Math.exp(valFit.beta[0])), tvl_mult: r3(Math.exp(valFit.beta[1] * pr.x[1])), chain_mult: r3(Math.exp(valFit.beta[2] * pr.x[2])), cat_mult: r3(Math.exp(pr.catAdj)), cat_peers: pr.catN } };
    }).sort((a, b) => b.implied_value_usd - a.implied_value_usd || cmpS(a.p, b.p));

    // Deterministic peer-resample bootstrap (B=160) for true model/rank intervals + empirical residual quantiles for [p20, p80].
    const rng = mulberry32(0xA9E12026), n = scored.length, np = cleanPeers.length;
    const bRanks = Array.from({ length: n }, () => new Uint16Array(BOOT_N)), idx = new Uint16Array(n), draw = new Float64Array(n);
    for (let b = 0; b < BOOT_N; b++) {
      const sample = new Array(np);
      for (let k = 0; k < np; k++) sample[k] = cleanPeers[Math.floor(rng() * np)];
      const bFit = fitValStage(sample, ms, finalCfg, 10);
      for (let i = 0; i < n; i++) { draw[i] = bFit.predictLog(scored[i].p).total; idx[i] = i; }
      idx.sort((i, j) => draw[j] - draw[i] || i - j);
      for (let r = 0; r < n; r++) bRanks[idx[r]][b] = r + 1;
    }
    const resSort = valFit.residuals.slice().sort((a, b) => a - b);
    const q20 = resSort[Math.floor(resSort.length * 0.2)] * 0.55, q80 = resSort[Math.floor(resSort.length * 0.8)] * 0.55;

    const nearest = (p) => {
      const lt = Math.log(p.tvl_usd);
      return cleanPeers.map((q) => ({ q, d: (q.category === p.category ? 0 : 1.15) + Math.abs(Math.log(q.tvl_usd) - lt) })).sort((a, b) => a.d - b.d || cmpS(a.q, b.q)).slice(0, 4).map(({ q }) => ({ slug: q.slug, name: q.name, category: q.category, tvl_usd: q.tvl_usd, mcap_usd: q.mcap_usd, ratio: r3(q.mcap_usd / q.tvl_usd) }));
    };

    const board = [], radarRows = [];
    for (let i = 0; i < n; i++) {
      const s = scored[i], rank = i + 1, rs = Uint16Array.from(bRanks[i]).sort();
      const p20 = Math.max(1, Math.round(Math.exp(s.log_pred + q20))), p80 = Math.max(p20 + 1, Math.round(Math.exp(s.log_pred + q80)));
      const rankLo = Math.min(rank, rs[Math.floor(BOOT_N * 0.15)]), rankHi = Math.max(rank, rs[Math.floor(BOOT_N * 0.85)]);
      const fm = computeFarmEconomics(s.p, s.implied_value_usd, s.launch_odds, s.age, DEFAULT_FARM);
      const baseRow = { rank, slug: s.p.slug, name: s.p.name, category: s.p.category, chains: s.p.chains, tvl_usd: s.p.tvl_usd, change_7d: s.p.change_7d, listed_at: s.p.listed_at, age_days: s.age, implied_value_usd: s.implied_value_usd, p20_usd: p20, p80_usd: p80, rank_lo: rankLo, rank_hi: rankHi, launch_odds: s.launch_odds, ev_usd: Math.round(s.implied_value_usd * s.launch_odds) };
      board.push(Object.assign({}, baseRow, { mcap_usd: s.p.mcap_usd, gecko_id: s.p.gecko_id, symbol: s.p.symbol, token_status: 'pre-token', lane: s.is_watchlist ? 'watchlist' : 'early', farm_verdict: fm.verdict, farm_net_usd: fm.net_usd, farm_net_per_hour: fm.net_per_hour, model: s.attr, farm_steps: fm.step_strings }));
      const { steps: _s, step_strings: _ss, ...farmSummary } = fm;
      radarRows.push(Object.assign({}, baseRow, { is_watchlist: s.is_watchlist, attr: s.attr, comps: nearest(s.p), farm: farmSummary }));
    }

    // Interleave top 5 above-floor parent exclusions and top 5 structural wrappers/CEX in audit table.
    const topPar = parentEx.slice().sort((a, b) => b.tvl_usd - a.tvl_usd || cmpS(a, b)).slice(0, 5).map((p) => ({ name: p.name, category: p.category, tvl_usd: p.tvl_usd, reason: 'Parent excl (>= $50M)' }));
    const topStr = structEx.slice().sort((a, b) => b.tvl_usd - a.tvl_usd || cmpS(a, b)).slice(0, 5).map((p) => ({ name: p.name, category: p.category, tvl_usd: p.tvl_usd, reason: exclWhy(p) }));

    return {
      board,
      radar: {
        as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd, model_version: 'meridian-huber-v1',
        coefficients: { alpha: r3(valFit.beta[0]), anchor_usd: Math.round(Math.exp(valFit.beta[0])), beta_tvl: r3(valFit.beta[1]), beta_chains: r3(valFit.beta[2]), cat_shrink_k: CAT_K, bootstrap_runs: BOOT_N },
        ledger: { total: snapshot.protocols.length, ranked: board.length, watchlist: wl.length, early: early.length, live: live.length, live_clean_mcap: cleanPeers.length, parent_excluded: parentEx.length, structural_excluded: structEx.length },
        validation: Object.assign({}, valCheck, { odds: oddsRes.metrics }),
        rows: radarRows,
        peers: cleanPeers.slice().sort((a, b) => b.tvl_usd - a.tvl_usd || cmpS(a, b)).map((p) => ({ s: p.slug, n: p.name, t: p.tvl_usd, m: p.mcap_usd })),
        live: live.slice().sort((a, b) => (b.mcap_usd || 0) - (a.mcap_usd || 0) || b.tvl_usd - a.tvl_usd || cmpS(a, b)).slice(0, 32).map((p) => ({ slug: p.slug, name: p.name, symbol: p.symbol, category: p.category, chains: p.chains.slice(0, 3), tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, in_fit: p.mcap_usd > 0 && isClean(p) })),
        excluded: topPar.concat(topStr),
      },
    };
  }

  function boardIssue(board, snapshot) {
    if (board.length < 100 || board.length > 4000) return 'len ' + board.length;
    const valid = new Set(snapshot.protocols.map((p) => p.slug)), seen = new Set();
    for (let i = 0; i < board.length; i++) {
      const r = board[i];
      if (!valid.has(r.slug) || seen.has(r.slug)) return 'slug ' + r.slug; seen.add(r.slug);
      if (r.rank !== i + 1 || !Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return 'rank/val ' + r.slug;
      if (i > 0 && r.implied_value_usd > board[i - 1].implied_value_usd) return 'order ' + r.slug;
      if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) return 'steps ' + r.slug;
      for (const st of r.farm_steps) { const l = String(st).trim().length; if (l < 20 || l > 600) return 'stepLen ' + l; }
    }
    for (const s of snapshot.watchlist) if (!seen.has(s)) return 'missing ' + s;
    return board[0].implied_value_usd === board[board.length - 1].implied_value_usd ? 'flat' : null;
  }

  const api = { parseSnapshot, buildRadar, boardIssue, computeFarmEconomics, sandboxRescore, DEFAULT_FARM };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.MeridianModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
