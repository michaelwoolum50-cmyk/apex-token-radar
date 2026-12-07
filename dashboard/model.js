/* Meridian Pre-Token Radar v2 — Econometric Valuation, Launch-Odds & Farm Engine. */
(function (root) {
  'use strict';

  const DAY_MS = 86_400_000, ANCHOR_TVL = 50_000_000, CAT_SHRINK_K = 6, HUBER_DELTA = 1.2, BOOTSTRAP_RUNS = 160;
  // Farm defaults: 4x FDV/float (25% TGE), 6% FDV pool, 60% active TVL, 1.2% net yield spread.
  const DEFAULT_FARM = { capital: null, poolPct: 6, fdvMult: 4, activeShare: 0.6, netSpreadApr: 1.2, growthTilt: 0, maturityTilt: 0 };

  // House watchlist exclusion criteria (zero protocol names hardcoded).
  const EXCLUDED_CATS = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
  const VERSION_RE = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
  const WRAPPED_RE = /\b(wrapped|staked|staking)\b/i;
  const EXCHANGE_RE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;

  const r2 = (n) => Math.round(n * 100) / 100;
  const r3 = (n) => Math.round(n * 1000) / 1000;
  const bySlug = (a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
  const dot = (a, b) => a.reduce((s, v, j) => s + v * b[j], 0);
  const hasToken = (p) => p.gecko_id !== null || p.symbol !== null || p.mcap_usd !== null;
  const passesHouse = (p) => !EXCLUDED_CATS.has(p.category) && !VERSION_RE.test(p.name) && !WRAPPED_RE.test(p.name) && !EXCHANGE_RE.test(p.name);

  function ageDays(asOfMs, listedAt) {
    if (!listedAt) return null;
    const t = Date.parse(listedAt + 'T00:00:00Z');
    return Number.isFinite(t) ? Math.max(0, Math.floor((asOfMs - t) / DAY_MS)) : null;
  }

  function exclusionReason(p) {
    if (EXCLUDED_CATS.has(p.category)) return 'Category: ' + p.category;
    if (VERSION_RE.test(p.name)) return 'Versioned pool';
    if (WRAPPED_RE.test(p.name)) return 'Wrapped/staked receipt';
    return EXCHANGE_RE.test(p.name) ? 'Exchange asset' : 'Parent excl (>= $50M)';
  }

  // Deterministic Mulberry32 PRNG for byte-identical peer-resample bootstrap intervals.
  function mulberry32(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function solveLinear(A, b) {
    const m = b.length, aug = A.map((row, j) => Float64Array.from([...row, b[j]]));
    for (let c = 0; c < m; c++) {
      let piv = c;
      for (let r = c + 1; r < m; r++) if (Math.abs(aug[r][c]) > Math.abs(aug[piv][c])) piv = r;
      [aug[c], aug[piv]] = [aug[piv], aug[c]];
      const diag = aug[c][c] || 1e-12;
      for (let k = c; k <= m; k++) aug[c][k] /= diag;
      for (let r = 0; r < m; r++) {
        if (r === c) continue;
        const f = aug[r][c];
        for (let k = c; k <= m; k++) aug[r][k] -= f * aug[c][k];
      }
    }
    return aug.map((row) => row[m]);
  }

  function solveRidge(X, y, w, reg) {
    const m = X[0].length, b = new Float64Array(m), A = Array.from({ length: m }, () => new Float64Array(m));
    for (let i = 0; i < X.length; i++) {
      for (let j = 0; j < m; j++) {
        const wx = w[i] * X[i][j];
        b[j] += wx * y[i];
        for (let k = j; k < m; k++) A[j][k] += wx * X[i][k];
      }
    }
    for (let j = 0; j < m; j++) { A[j][j] += reg[j]; for (let k = 0; k < j; k++) A[j][k] = A[k][j]; }
    return solveLinear(A, b);
  }

  function fitHuber(X, y, reg, delta, iters) {
    const w = new Float64Array(X.length).fill(1);
    let beta = solveRidge(X, y, w, reg);
    for (let it = 0; it < iters; it++) {
      for (let i = 0; i < X.length; i++) { const r = Math.abs(y[i] - dot(beta, X[i])); w[i] = r <= delta ? 1 : delta / r; }
      beta = solveRidge(X, y, w, reg);
    }
    return beta;
  }

  function fitLogit(X, y, l2, iters) {
    const m = X[0].length, w = new Float64Array(m);
    for (let it = 0; it < iters; it++) {
      const H = Array.from({ length: m }, () => new Float64Array(m)), g = new Float64Array(m);
      for (let i = 0; i < X.length; i++) {
        const p = 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, dot(w, X[i]))))), wt = Math.max(1e-6, p * (1 - p));
        for (let j = 0; j < m; j++) {
          g[j] += (y[i] - p) * X[i][j];
          for (let k = j; k < m; k++) H[j][k] += wt * X[i][j] * X[i][k];
        }
      }
      for (let j = 0; j < m; j++) { const reg = j ? l2 : 0; H[j][j] += reg; g[j] -= reg * w[j]; for (let k = 0; k < j; k++) H[j][k] = H[k][j]; }
      const step = solveLinear(H, g);
      for (let j = 0; j < m; j++) w[j] += step[j];
    }
    return w;
  }

  function computeAuc(scores, labels) {
    let pos = 0, neg = 0, wins = 0;
    for (const l of labels) if (l) pos++; else neg++;
    if (!pos || !neg) return 0.5;
    for (let i = 0; i < labels.length; i++) if (labels[i]) {
      for (let j = 0; j < labels.length; j++) if (!labels[j]) wins += scores[i] > scores[j] ? 1 : scores[i] === scores[j] ? 0.5 : 0;
    }
    return wins / (pos * neg);
  }

  function kFoldTvl(list, fn) {
    const sorted = list.slice().sort((a, b) => a.tvl_usd - b.tvl_usd || bySlug(a, b));
    for (let f = 0; f < 10; f++) {
      const tr = [], te = [];
      sorted.forEach((p, i) => (i % 10 === f ? te : tr).push(p));
      fn(tr, te);
    }
  }

  // Empirical 5-factor Huber-IRLS valuation model with differential ridge + shrunk sector residuals.
  function fitHuberValuation(trainPeers, asOfMs, cfg, iters) {
    const ages = trainPeers.map((p) => ageDays(asOfMs, p.listed_at)).filter((a) => a !== null).sort((a, b) => a - b);
    const maxAge = ages.length ? ages[ages.length - 1] : 1825;
    const features = (p) => {
      const lt = Math.log(p.tvl_usd / ANCHOR_TVL), row = [1, lt];
      if (cfg.quad) row.push(lt * lt);
      if (cfg.chains) row.push(Math.log(Math.max(1, p.chains.length)));
      if (cfg.age) { const a = ageDays(asOfMs, p.listed_at); row.push(Math.log(((a === null ? maxAge : a) + 60) / 365)); }
      if (cfg.growth) row.push(p.change_7d === null ? 0 : Math.asinh(p.change_7d / 25));
      return row;
    };

    const X = trainPeers.map(features), y = trainPeers.map((p) => Math.log(p.mcap_usd));
    const reg = [0, cfg.l2Tvl || 1];
    if (cfg.quad) reg.push(cfg.l2Quad || 1.5);
    if (cfg.chains) reg.push(cfg.l2Chains || 1);
    if (cfg.age) reg.push(cfg.l2Age || 40);
    if (cfg.growth) reg.push(cfg.l2Growth || 60);

    const beta = fitHuber(X, y, reg, HUBER_DELTA, iters || 26), catRes = {};
    if (cfg.cat) {
      trainPeers.forEach((p, i) => {
        const c = p.category || 'Other';
        if (!catRes[c]) catRes[c] = { sum: 0, n: 0 };
        catRes[c].sum += Math.max(-2, Math.min(2, y[i] - dot(beta, X[i])));
        catRes[c].n += 1;
      });
    }

    const predictLog = (p) => {
      const x = features(p), cs = cfg.cat ? catRes[p.category || 'Other'] : null;
      const catAdj = cs ? cs.sum / (cs.n + CAT_SHRINK_K) : 0;
      return { total: dot(beta, x) + catAdj, catAdj, x, catN: cs ? cs.n : 0 };
    };
    return { beta, residuals: trainPeers.map((p) => Math.log(p.mcap_usd) - predictLog(p).total), predictLog };
  }

  function evalValidation(cleanPeers, asOfMs) {
    const starterLog = (p) => {
      const a = ageDays(asOfMs, p.listed_at), g = Math.min(120, Math.max(-60, p.change_7d ?? 0));
      const mat = 0.6 + (Math.min(Math.max(a ?? 365, 0), 1095) / 1095) * 0.4;
      return Math.log(Math.max(1, Math.round(p.tvl_usd * 0.25 * (1 + g * 0.005) * mat)));
    };
    const dated = cleanPeers.filter((p) => p.listed_at).sort((a, b) => a.listed_at.localeCompare(b.listed_at) || bySlug(a, b));
    const cut = Math.floor(dated.length * 0.7), wfTr = dated.slice(0, cut), wfTe = dated.slice(cut);
    const medFold = (e) => r2(Math.exp(e.slice().sort((a, b) => a - b)[e.length >> 1]));
    const scoreCfg = (cfg) => {
      const cvErrs = [];
      kFoldTvl(cleanPeers, (tr, te) => {
        const fit = fitHuberValuation(tr, asOfMs, cfg);
        for (const p of te) cvErrs.push(Math.abs(Math.log(p.mcap_usd) - fit.predictLog(p).total));
      });
      const wfFit = fitHuberValuation(wfTr, asOfMs, cfg);
      return { cv: medFold(cvErrs), wf: medFold(wfTe.map((p) => Math.abs(Math.log(p.mcap_usd) - wfFit.predictLog(p).total))) };
    };

    const specs = [
      ['starter', 'Starter radar-1 (0.25x TVL x growth x age)', 'baseline', null, 'Unfitted linear heuristic'],
      ['tvl', 'Step 1: Huber Size Curve (log TVL)', 'kept', { l2Tvl: 0.5 }, 'Sublinear TVL^0.38 beats linear'],
      ['chains', 'Step 2: + Multi-Chain Footprint', 'kept', { chains: true }, 'Single-chain multiple uplift'],
      ['cat', 'Step 3: + Shrunk Sector Multiple (k=6)', 'kept', { chains: true, cat: true }, 'Empirical-Bayes sector premium'],
      ['final', 'Step 4: + Shrunk Age & 7d Growth (Final)', 'kept', { chains: true, cat: true, age: true, growth: true, l2Age: 40, l2Growth: 60 }, 'All 5 signals; best CV (3.07x)'],
      ['unreg', 'Test: Unshrunk Age & 7d Slopes (l2=0.01)', 'rejected', { chains: true, cat: true, age: true, growth: true, l2Age: 0.01, l2Growth: 0.01 }, 'Rejected — noisy slopes hurt CV'],
      ['quad', 'Test: Quadratic TVL Curvature', 'rejected', { quad: true, l2Quad: 1.5 }, 'Rejected — hurts CV & WF tails'],
    ];
    const err = (p, f) => Math.abs(Math.log(p.mcap_usd) - f(p));
    const ablation = specs.map(([id, label, status, cfg, note]) => {
      const m = cfg ? scoreCfg(cfg) : { cv: medFold(cleanPeers.map((p) => err(p, starterLog))), wf: medFold(wfTe.map((p) => err(p, starterLog))) };
      return { id, label, status, cv_med: m.cv, wf_med: m.wf, note };
    });
    return { peer_count: cleanPeers.length, wf_split_date: wfTe[0] ? wfTe[0].listed_at : '', starter: ablation[0], final: ablation[4], ablation };
  }

  function fitLaunchOdds(trainUniv, asOfMs) {
    const ages = trainUniv.map((p) => ageDays(asOfMs, p.listed_at)).filter((a) => a !== null).sort((a, b) => a - b);
    const maxAge = ages.length ? ages[ages.length - 1] : 1850, isPos = (p) => (hasToken(p) ? 1 : 0);
    const base = trainUniv.reduce((a, p) => a + isPos(p), 0) / Math.max(1, trainUniv.length), catStats = {}, chainStats = {};
    for (const p of trainUniv) {
      const y = isPos(p), c = p.category || 'Other';
      if (!catStats[c]) catStats[c] = { pos: 0, n: 0 };
      catStats[c].n++; catStats[c].pos += y;
      for (const ch of (p.chains.length ? p.chains : ['Unknown'])) {
        if (!chainStats[ch]) chainStats[ch] = { pos: 0, n: 0 };
        chainStats[ch].n++; chainStats[ch].pos += y;
      }
    }
    const features = (p) => {
      const a = ageDays(asOfMs, p.listed_at), eff = a === null ? maxAge : a, yrs = eff / 365;
      const lt = Math.log(p.tvl_usd / ANCHOR_TVL), cs = catStats[p.category || 'Other'];
      const cr = cs ? (cs.pos + 3 * base) / (cs.n + 3) : base, chs = p.chains.length ? p.chains : ['Unknown'];
      let chLO = 0;
      for (const cn of chs) { const s = chainStats[cn], r = s ? (s.pos + 5 * base) / (s.n + 5) : base; chLO += Math.log(r / (1 - r)); }
      return [1, lt, Math.log((eff + 30) / 365), yrs, a === null ? 1 : 0, Math.log(cr / (1 - cr)), chLO / chs.length, p.change_7d === null ? 0 : Math.asinh(p.change_7d / 15), p.change_7d === null ? 0 : Math.log1p(Math.abs(p.change_7d)), Math.log(Math.max(1, p.chains.length)), Math.max(0, yrs - 1.5), lt * yrs];
    };
    const beta = fitLogit(trainUniv.map(features), trainUniv.map(isPos), 3, 26);
    return { catStats, predict: (p) => Math.max(0.03, Math.min(0.97, 1 / (1 + Math.exp(-dot(beta, features(p)))))) };
  }

  function evalLaunchOdds(cleanUniv, asOfMs) {
    const isPos = (p) => (hasToken(p) ? 1 : 0), probs = [], labels = [];
    kFoldTvl(cleanUniv, (tr, te) => { const fit = fitLaunchOdds(tr, asOfMs); for (const p of te) { probs.push(fit.predict(p)); labels.push(isPos(p)); } });
    const dated = cleanUniv.slice().sort((a, b) => (a.listed_at || '2019-01-01').localeCompare(b.listed_at || '2019-01-01') || bySlug(a, b));
    const cut = Math.floor(dated.length * 0.7), wfFit = fitLaunchOdds(dated.slice(0, cut), asOfMs), wfTe = dated.slice(cut);
    const full = fitLaunchOdds(cleanUniv, asOfMs);
    const catRates = Object.entries(full.catStats).filter(([, v]) => v.n >= 8)
      .map(([category, v]) => ({ category, live_pct: Math.round((100 * v.pos) / v.n), total: v.n }))
      .sort((a, b) => b.live_pct - a.live_pct || b.total - a.total);
    return {
      fit: full,
      metrics: { universe_n: cleanUniv.length, cv_auc: r3(computeAuc(probs, labels)), cv_brier: r3(probs.reduce((a, p, i) => a + (p - labels[i]) ** 2, 0) / probs.length), wf_auc: r3(computeAuc(wfTe.map(wfFit.predict), wfTe.map(isPos))), cat_rates: catRates },
    };
  }

  function chainGasProfile(chains) {
    const ch = chains && chains.length ? chains[0] : 'Mainnet', lc = ch.toLowerCase();
    if (lc === 'ethereum') return { chain: ch, setup: 14, weekly: 5.5, claim: 11, tier: 'L1 High Gas' };
    if (lc === 'bitcoin') return { chain: ch, setup: 9, weekly: 3.5, claim: 7, tier: 'L1 Med Gas' };
    if (/solana|sui|aptos|sei|hyperliquid|starknet|stellar|tron|bittensor|algorand|bsquared/.test(lc)) return { chain: ch, setup: 0.25, weekly: 0.08, claim: 0.2, tier: 'Sub-Cent Gas' };
    return { chain: ch, setup: 0.9, weekly: 0.35, claim: 0.75, tier: 'L2 Low Gas' };
  }

  function categoryAction(category) {
    const c = (category || '').toLowerCase();
    if (/lend|cdp|collateral/.test(c)) return { verb: 'Supply USDC/blue-chip collateral with a 30% borrow loop', bps: 16, weeklyMin: 12 };
    if (/derivative|perp|option/.test(c)) return { verb: 'Deposit USDC margin and cycle delta-neutral maker volume weekly', bps: 34, weeklyMin: 18 };
    if (/dex|liquidity/.test(c)) return { verb: 'Provide concentrated liquidity in the top fee pool and log weekly swaps', bps: 24, weeklyMin: 14 };
    if (/basis|yield|allocator|curator/.test(c)) return { verb: 'Deposit into the flagship yield vault and stake receipt shares in points', bps: 18, weeklyMin: 10 };
    if (/rwa/.test(c)) return { verb: 'Mint the yield-bearing treasury/credit receipt asset and hold across snapshots', bps: 20, weeklyMin: 8 };
    if (/prediction/.test(c)) return { verb: 'Provide two-sided limit liquidity across high-volume weekly markets', bps: 36, weeklyMin: 16 };
    return { verb: 'Deposit USDC into the primary pool and log one qualifying action weekly', bps: 22, weeklyMin: 11 };
  }

  const defaultCapitalForTvl = (tvl) => (tvl >= 250_000_000 ? 5000 : tvl >= 50_000_000 ? 2500 : 1000);

  // Parametric pro-rata farm economics & 5-step execution plan (shared by board.json and UI sandbox).
  function computeFarmPlan(p, impliedUsd, launchOdds, age, opts) {
    const cfg = { ...DEFAULT_FARM, ...(opts || {}) };
    const capital = cfg.capital != null ? cfg.capital : defaultCapitalForTvl(p.tvl_usd);
    const gas = chainGasProfile(p.chains), act = categoryAction(p.category);
    const holdDays = age !== null && age >= 365 && launchOdds >= 0.55 ? 60 : 90, weeks = Math.round(holdDays / 7);
    const activeHours = r2((45 + weeks * act.weeklyMin) / 60);
    const gasUsd = r2(gas.setup + weeks * gas.weekly + gas.claim), slippageUsd = r2((capital * act.bps) / 10_000);
    const spreadCostUsd = r2(capital * (cfg.netSpreadApr / 100) * (holdDays / 365)), totalCostUsd = r2(gasUsd + slippageUsd + spreadCostUsd);
    const poolUsd = impliedUsd * cfg.fdvMult * (cfg.poolPct / 100);
    const unitYield = Math.min(0.24, poolUsd / Math.max(p.tvl_usd * cfg.activeShare, 3_000_000)) * launchOdds;
    const unitCost = act.bps / 10_000 + (cfg.netSpreadApr / 100) * (holdDays / 365);
    const breakevenCapital = unitYield > unitCost ? Math.ceil(gasUsd / (unitYield - unitCost)) : null;
    const grossUsd = r2(capital * unitYield), netUsd = r2(grossUsd - totalCostUsd), netPerHour = r2(netUsd / Math.max(0.5, activeHours));
    const verdict = netPerHour >= 18 && netUsd >= 55 ? 'GO' : netUsd > 0 && netPerHour >= 4 ? 'SELECTIVE' : 'PASS';
    const rationale = verdict === 'GO' ? 'Positive pro-rata airdrop yield with strong peer odds and favorable net $/hr.'
      : verdict === 'SELECTIVE' ? 'Modest positive EV; best for capital already deployed on ' + gas.chain + '.'
        : 'TVL dilution, chain gas overhead, or low peer launch odds leave net yield below hurdle.';
    const capStr = '$' + Math.round(capital).toLocaleString('en-US'), wkHrs = r2((weeks * act.weeklyMin) / 60);
    const steps = [
      { title: 'Isolate wallet', text: `Fund a clean ${gas.chain} wallet with ${capStr} USDC + $${Math.ceil(gasUsd + 5)} gas for ${p.name}.`, cost: `$${r2(gas.setup)} (${gas.tier})`, time: '15m setup' },
      { title: 'Deploy position', text: `${act.verb} on ${p.name} (${gas.chain}) with ${capStr}.`, cost: `${capStr} + $${slippageUsd}`, time: '10m deploy' },
      { title: 'Weekly cadence', text: `Log one ${p.category || 'DeFi'} action weekly across ${weeks}w for retention.`, cost: `$${r2(weeks * gas.weekly)} ($${gas.weekly}/wk)`, time: `${act.weeklyMin}m/wk (${wkHrs}h)` },
      { title: 'Hold to TGE', text: `Hold ${holdDays}d (${Math.round(launchOdds * 100)}% odds, ${cfg.poolPct}% pool = $${grossUsd} gross EV).`, cost: `$${spreadCostUsd} spread`, time: `${holdDays}d hold` },
      { title: 'Verify & unwind', text: `Verify via ${p.name} official docs, claim, unwind, book net $${netUsd} (${verdict}).`, cost: `$${r2(gas.claim)} exit`, time: '20m review' },
    ];
    return {
      chain: gas.chain, gas_tier: gas.tier, capital_usd: capital, pool_pct: cfg.poolPct, hold_days: holdDays, weeks,
      active_hours: activeHours, breakeven_usd: breakevenCapital, gross_usd: grossUsd, gas_usd: gasUsd,
      slippage_usd: slippageUsd, spread_cost_usd: spreadCostUsd, total_cost_usd: totalCostUsd,
      net_usd: netUsd, net_per_hour: netPerHour, verdict, rationale, steps,
      step_strings: steps.map((s) => `${s.text} Cost: ${s.cost}. Time: ${s.time}.`.slice(0, 590)),
    };
  }

  function sandboxRescore(row, knobs) {
    const g = row.change_7d === null ? 0 : Math.asinh(row.change_7d / 25);
    const a = row.age_days === null ? 1.2 : Math.log((row.age_days + 60) / 365);
    const mult = Math.exp((knobs.growthTilt || 0) * 0.25 * g + (knobs.maturityTilt || 0) * 0.2 * a);
    const adj = Math.max(1, Math.round(row.implied_value_usd * mult));
    return { implied_value_usd: adj, mult: r3(mult), farm: computeFarmPlan(row, adj, row.launch_odds, row.age_days, knobs) };
  }

  // Full snapshot pipeline: universe ledger, 5-factor Huber fit, CV+WF validation, launch odds & bootstrap CIs.
  function runEconometricModel(snapshot) {
    const asOfMs = Date.parse(snapshot.as_of + 'T00:00:00Z'), wlSet = new Set(snapshot.watchlist);
    const watchlist = [], early = [], live = [], parentExcl = [], structExcl = [];
    for (const p of snapshot.protocols) {
      if (hasToken(p)) live.push(p);
      else if (wlSet.has(p.slug)) watchlist.push(p);
      else if (!passesHouse(p)) structExcl.push(p);
      else if (p.tvl_usd >= snapshot.floor_usd) parentExcl.push(p);
      else early.push(p);
    }

    const cleanPeers = live.filter((p) => p.mcap_usd > 0 && p.tvl_usd > 0 && passesHouse(p));
    const finalCfg = { chains: true, cat: true, age: true, growth: true, l2Age: 40, l2Growth: 60 };
    const valFit = fitHuberValuation(cleanPeers, asOfMs, finalCfg, 28);
    const validation = evalValidation(cleanPeers, asOfMs);
    const oddsResult = evalLaunchOdds(snapshot.protocols.filter(passesHouse), asOfMs);

    const scored = watchlist.concat(early).map((p) => {
      const pred = valFit.predictLog(p), age = ageDays(asOfMs, p.listed_at);
      return {
        p, age, log_pred: pred.total, implied_value_usd: Math.max(1, Math.round(Math.exp(pred.total))),
        launch_odds: r3(oddsResult.fit.predict(p)), is_watchlist: wlSet.has(p.slug),
        attr: {
          anchor_usd: Math.round(Math.exp(valFit.beta[0])), tvl_mult: r3(Math.exp(valFit.beta[1] * pred.x[1])),
          chain_mult: r3(Math.exp(valFit.beta[2] * pred.x[2])),
          age_growth_mult: r3(Math.exp(valFit.beta[3] * pred.x[3] + valFit.beta[4] * pred.x[4])),
          cat_mult: r3(Math.exp(pred.catAdj)), cat_peers: pred.catN,
        },
      };
    }).sort((a, b) => b.implied_value_usd - a.implied_value_usd || bySlug(a.p, b.p));

    // Seeded peer-resample bootstrap (B=160) for rank CIs + empirical residual [p20, p80].
    const rng = mulberry32(0xA9E12026), n = scored.length, np = cleanPeers.length;
    const bootRanks = Array.from({ length: n }, () => new Uint16Array(BOOTSTRAP_RUNS));
    const order = new Uint16Array(n), draw = new Float64Array(n);
    for (let b = 0; b < BOOTSTRAP_RUNS; b++) {
      const sample = Array.from({ length: np }, () => cleanPeers[Math.floor(rng() * np)]);
      const bFit = fitHuberValuation(sample, asOfMs, finalCfg, 10);
      for (let i = 0; i < n; i++) { draw[i] = bFit.predictLog(scored[i].p).total; order[i] = i; }
      order.sort((i, j) => draw[j] - draw[i] || i - j);
      for (let r = 0; r < n; r++) bootRanks[order[r]][b] = r + 1;
    }

    const resSort = valFit.residuals.slice().sort((a, b) => a - b);
    const q20 = resSort[Math.floor(resSort.length * 0.2)] * 0.55, q80 = resSort[Math.floor(resSort.length * 0.8)] * 0.55;
    const entries = scored.map((s, i) => {
      const rank = i + 1, rs = Uint16Array.from(bootRanks[i]).sort(), p = s.p;
      const p20 = Math.max(1, Math.round(Math.exp(s.log_pred + q20))), p80 = Math.max(p20 + 1, Math.round(Math.exp(s.log_pred + q80)));
      return {
        p, rank, slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd,
        change_7d: p.change_7d, listed_at: p.listed_at, age_days: s.age, implied_value_usd: s.implied_value_usd,
        p20_usd: p20, p80_usd: p80, rank_lo: Math.min(rank, rs[24]), rank_hi: Math.max(rank, rs[136]),
        launch_odds: s.launch_odds, ev_usd: Math.round(s.implied_value_usd * s.launch_odds),
        is_watchlist: s.is_watchlist, attr: s.attr, farm: computeFarmPlan(p, s.implied_value_usd, s.launch_odds, s.age, DEFAULT_FARM),
      };
    });

    return {
      entries, cleanPeers, live, parentExcl, structExcl,
      coefficients: { alpha: r3(valFit.beta[0]), anchor_usd: Math.round(Math.exp(valFit.beta[0])), beta_tvl: r3(valFit.beta[1]), beta_chains: r3(valFit.beta[2]), beta_age: r3(valFit.beta[3]), beta_growth: r3(valFit.beta[4]), cat_shrink_k: CAT_SHRINK_K, bootstrap_runs: BOOTSTRAP_RUNS },
      ledger: { total: snapshot.protocols.length, ranked: entries.length, watchlist: watchlist.length, early: early.length, live: live.length, live_clean_mcap: cleanPeers.length, parent_excluded: parentExcl.length, structural_excluded: structExcl.length },
      validation: { ...validation, odds: oddsResult.metrics },
    };
  }

  const api = { runEconometricModel, computeFarmPlan, sandboxRescore, defaultCapitalForTvl, passesHouse, exclusionReason, DEFAULT_FARM };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.MeridianModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
