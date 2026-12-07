/* Meridian Pre-Token Radar v2 — Static Interactive Dashboard Controller (Zero network calls). */
(function () {
  'use strict';

  const DATA = window.RADAR, MODEL = window.MeridianModel, root = document.getElementById('app');
  if (!DATA || !MODEL || !root) return;

  const bySlug = new Map(DATA.rows.map((r) => [r.slug, r]));
  const categories = [...new Set(DATA.rows.map((r) => r.category || 'Other'))].sort();
  const chains = [...new Set(DATA.rows.flatMap((r) => (r.chains.length ? r.chains : ['Unknown'])))].sort();
  const logMin = Math.log10(Math.min(...DATA.rows.map((r) => r.p20_usd)));
  const logMax = Math.log10(Math.max(...DATA.rows.map((r) => r.p80_usd)));
  const defaultRow = DATA.rows.find((r) => r.is_watchlist && r.farm.verdict === 'GO') || DATA.rows[0];

  const state = {
    view: 'board', slug: defaultRow.slug, lane: 'all', verdict: 'all', category: 'all',
    chain: 'all', query: '', sort: 'rank', dir: 'asc', page: 1, knobs: { ...MODEL.DEFAULT_FARM },
  };

  // Query-string deep links for screenshot capture (?view=board|detail|filtered|audit&slug=...).
  const qp = new URLSearchParams(location.search), qv = qp.get('view');
  if (qv === 'detail' || qv === 'live' || qv === 'audit') state.view = qv;
  else if (qv === 'filtered') Object.assign(state, { lane: 'early', verdict: 'GO', sort: 'farm_hr', dir: 'desc' });
  if (qp.get('slug') && bySlug.has(qp.get('slug'))) state.slug = qp.get('slug');
  if (['watchlist', 'early', 'all'].includes(qp.get('lane'))) state.lane = qp.get('lane');
  if (qp.get('verdict')) state.verdict = qp.get('verdict');
  if (qp.get('sort')) { state.sort = qp.get('sort'); state.dir = state.sort === 'rank' ? 'asc' : 'desc'; }

  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fmtPct = (n) => (n == null || !Number.isFinite(n) ? '—' : (n >= 0 ? '+' : '') + n.toFixed(1) + '%');
  const fmtAge = (d) => (d == null ? 'OG' : d >= 730 ? (d / 365).toFixed(1) + 'y' : d + 'd');
  const vCls = (v) => (v === 'GO' ? 'go' : v === 'SELECTIVE' ? 'sel' : 'pass');
  const pill = (c, t) => `<span class="pill ${c}">${t}</span>`;
  const td = (v, c) => `<td${c ? ` class="${c}"` : ''}>${v}</td>`;
  const card = (t, h, b) => `<section class="surface panel"><div class="row between g6 panel-head"><h3>${t}</h3>${h ? `<span class="hint">${h}</span>` : ''}</div>${b}</section>`;
  const miniTable = (cols, body) => `<table class="mini"><thead><tr>${cols.map(([t, r]) => `<th${r ? ' class="r"' : ''}>${t}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>`;
  const hasFilters = () => state.lane !== 'all' || state.verdict !== 'all' || state.category !== 'all' || state.chain !== 'all' || state.query.trim() !== '' || state.sort !== 'rank';

  function fmtUsd(n) {
    if (n == null || !Number.isFinite(n)) return '—';
    const a = Math.abs(n), sg = n < 0 ? '-' : '';
    if (a >= 1e9) return sg + '$' + (a / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return sg + '$' + (a / 1e6).toFixed(a >= 1e8 ? 0 : 1) + 'M';
    if (a >= 1e3) return sg + '$' + (a / 1e3).toFixed(a >= 1e5 ? 0 : 1) + 'K';
    return sg + '$' + Math.round(a).toLocaleString('en-US');
  }

  function fmtSignedUsd(n) {
    if (!Number.isFinite(n)) return '—';
    const r = Math.round(n);
    return r === 0 ? '$0' : (r > 0 ? '+$' : '-$') + Math.abs(r).toLocaleString('en-US');
  }

  function getFilteredRows() {
    const q = state.query.trim().toLowerCase(), dir = state.dir === 'asc' ? 1 : -1;
    const rows = DATA.rows.filter((r) => {
      if ((state.lane === 'watchlist' && !r.is_watchlist) || (state.lane === 'early' && r.is_watchlist)) return false;
      if (state.verdict === 'ACTIONABLE' && r.farm.verdict === 'PASS') return false;
      if (state.verdict !== 'all' && state.verdict !== 'ACTIONABLE' && r.farm.verdict !== state.verdict) return false;
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && !r.chains.includes(state.chain)) return false;
      return !q || (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase().includes(q);
    });
    const key = (r) => ({ rank: r.rank, implied: r.implied_value_usd, tvl: r.tvl_usd, growth: r.change_7d ?? -999, age: r.age_days ?? 2000, odds: r.launch_odds, ev: r.ev_usd, farm_hr: r.farm.net_per_hour }[state.sort] ?? r.rank);
    return rows.sort((a, b) => (key(a) - key(b)) * dir || a.rank - b.rank);
  }

  function renderHeader() {
    const v = DATA.validation, L = DATA.ledger;
    const tab = (id, lbl, cnt) => `<button class="tab-btn${state.view === id ? ' active' : ''}" data-tab="${id}">${lbl}${cnt != null ? `<span class="cnt">${cnt}</span>` : ''}</button>`;
    const chip = (a, act, d, lbl, cnt) => `<button class="lane-chip${act ? ' active' : ''}" ${a}><span class="dot dot-${d}"></span>${lbl} <strong>${cnt}</strong></button>`;
    const segs = [[L.watchlist, '--am'], [L.early, '--cy'], [L.live, '--em'], [L.parent_excluded, '--vi'], [L.structural_excluded, '--faint']];
    const chips = [
      ['data-lane="watchlist"', state.view === 'board' && state.lane === 'watchlist', 'wl', 'Watchlist', L.watchlist],
      ['data-lane="early"', state.view === 'board' && state.lane === 'early', 'early', 'Early &lt;$50M', L.early],
      ['data-tab="live"', state.view === 'live', 'live', 'Live Tokens', L.live],
      ['data-tab="audit"', state.view === 'audit', 'parent', 'Parent-Excl', L.parent_excluded],
      ['data-tab="audit"', state.view === 'audit', 'struct', 'Wrappers/CEX', L.structural_excluded],
    ];
    return `<header class="row between g10 topbar"><div class="row g10 brand"><div class="brand-mark">M</div><div><h1 class="row g6">Meridian ${pill('early', 'Pre-Token Radar')}</h1><div class="sub">${esc(DATA.as_of)} &middot; Floor ${fmtUsd(DATA.floor_usd)} &middot; 5-factor Huber curve + peer odds</div></div></div><div class="row g6 inset proof-pill"><span>Huber CV <strong>${v.final.cv_med}&times;</strong> (vs ${v.starter.cv_med}&times;)</span><span class="sep">|</span><span>WF <strong>${v.final.wf_med}&times;</strong> (vs ${v.starter.wf_med}&times;)</span><span class="sep">|</span><span>AUC <strong>${v.odds.cv_auc.toFixed(2)}</strong></span></div><nav class="row g6 surface tabs">${tab('board', 'Board', L.ranked)}${tab('detail', 'Detail')}${tab('live', 'Live Tokens', L.live)}${tab('audit', 'Model &amp; Audit')}</nav></header><section class="row between g10 surface ledger-bar"><div class="ledger-title"><strong>${L.total}/${L.total}</strong> Reconciled</div><div class="seg-track">${segs.map(([n, c]) => `<div style="width:${((100 * n) / L.total).toFixed(1)}%;background:var(${c})"></div>`).join('')}</div><div class="row g6 wrap">${chips.map((c) => chip(...c)).join('')}</div></section>`;
  }

  function renderEvidenceOrFilter(rows) {
    if (!hasFilters()) {
      const v = DATA.validation, goN = DATA.rows.filter((r) => r.farm.verdict === 'GO').length;
      const selN = DATA.rows.filter((r) => r.farm.verdict === 'SELECTIVE').length;
      const topWl = DATA.rows.filter((r) => r.is_watchlist).sort((a, b) => b.farm.net_per_hour - a.farm.net_per_hour)[0];
      const topEr = DATA.rows.filter((r) => !r.is_watchlist).sort((a, b) => b.farm.net_per_hour - a.farm.net_per_hour)[0];
      const ev = (attr, head, val, sub) => `<article class="surface ev-card" ${attr}>${head}<span class="ev-value">${val}</span><span class="ev-sub">${sub}</span></article>`;
      const pick = (lbl, tag, r) => ev(`data-open="${esc(r.slug)}"`, `<div class="row between g6"><span class="ev-label">${lbl}</span>${tag}</div>`, `${esc(r.name)} <span class="pos">${fmtSignedUsd(r.farm.net_per_hour)}/h</span>`, `${fmtUsd(r.implied_value_usd)} implied &middot; ${Math.round(r.launch_odds * 100)}% odds &middot; ${esc(r.farm.chain)}`);
      return `<section class="evidence-grid" aria-label="Evidence">${ev('data-tab="audit"', `<span class="ev-label">Held-Out Fit (${v.peer_count} Peers)</span>`, `<span class="pos">${v.final.cv_med}&times; CV &middot; ${v.final.wf_med}&times; WF</span>`, `Beats starter (${v.starter.cv_med}&times;/${v.starter.wf_med}&times;) via TVL, chains, age, 7d &amp; sector`)}${ev('data-verdict="GO"', `<span class="ev-label">Farm Filter (${DATA.rows.length} Scored)</span>`, `<span class="pos">${goN} GO</span> &middot; <span class="am">${selN} SEL</span> &middot; <span class="dim">${DATA.rows.length - goN - selN} PASS</span>`, 'Tiered $1k/$2.5k/$5k EV net of chain gas &amp; spread')}${pick('Top Watchlist Farm', pill('wl', '#' + topWl.rank + ' WL'), topWl)}${pick('Top Early Alpha (&lt;$50M)', pill('early', '#' + topEr.rank + ' Early'), topEr)}</section>`;
    }
    const chips = [
      state.lane !== 'all' && (state.lane === 'watchlist' ? 'Lane: Watchlist (40)' : 'Lane: Early <$50M'),
      state.verdict !== 'all' && 'Farm: ' + (state.verdict === 'ACTIONABLE' ? 'GO+SEL' : state.verdict),
      state.category !== 'all' && 'Sector: ' + state.category, state.chain !== 'all' && 'Chain: ' + state.chain,
      state.query.trim() && 'Query: "' + state.query.trim() + '"', state.sort !== 'rank' && 'Sort: ' + state.sort + ' (' + state.dir + ')',
    ].filter(Boolean);
    const medVal = rows.length ? rows.slice().sort((a, b) => a.implied_value_usd - b.implied_value_usd)[rows.length >> 1].implied_value_usd : 0;
    const avgOdds = rows.length ? Math.round((100 * rows.reduce((a, r) => a + r.launch_odds, 0)) / rows.length) : 0;
    const peakHr = rows.length ? Math.max(...rows.map((r) => r.farm.net_per_hour)) : 0;
    return `<div class="row between g10 filter-banner"><div class="row g6 wrap">${chips.map((c) => `<span class="fchip">${esc(c)}</span>`).join('')}</div><div class="row g10 slice-kpi"><span>Matching <strong>${rows.length}</strong></span><span>GO <strong>${rows.filter((r) => r.farm.verdict === 'GO').length}</strong></span><span>Median Value <strong>${fmtUsd(medVal)}</strong></span><span>Avg Odds <strong>${avgOdds}%</strong></span><span>Peak Net <strong>${fmtSignedUsd(peakHr)}/h</strong></span></div></div>`;
  }

  function renderBoard() {
    const rows = getFilteredRows(), perPage = hasFilters() ? 12 : 11, pages = Math.max(1, Math.ceil(rows.length / perPage));
    if (state.page > pages) state.page = pages;
    const start = (state.page - 1) * perPage, slice = rows.slice(start, start + perPage);
    const th = (k, lbl, r) => `<th class="${(r ? 'r ' : '') + (state.sort === k ? 'sorted' : '')}" data-sort="${k}">${lbl}${state.sort === k ? (state.dir === 'asc' ? ' ▲' : ' ▼') : ''}</th>`;
    const pos = (v) => Math.max(2, Math.min(98, ((Math.log10(Math.max(1, v)) - logMin) / Math.max(0.01, logMax - logMin)) * 100));
    const opts = (list, cur) => list.map((v) => `<option value="${esc(v)}"${cur === v ? ' selected' : ''}>${esc(v)}</option>`).join('');
    const sorts = [['rank', 'Implied Rank'], ['farm_hr', 'Farm Net $/hr'], ['ev', 'Launch EV'], ['odds', 'Launch Odds'], ['tvl', 'TVL'], ['growth', '7d Growth']];

    const bodyRows = !slice.length ? '<tr><td colspan="8" class="dim" style="text-align:center;padding:24px">No pre-token protocols match.</td></tr>' : slice.map((r) => {
      const gCls = r.change_7d == null ? 'dim' : r.change_7d >= 1 ? 'pos' : r.change_7d <= -1 ? 'neg' : 'dim';
      const lo = pos(r.p20_usd), hi = pos(r.p80_usd), mid = pos(r.implied_value_usd), odds = Math.round(r.launch_odds * 100);
      const chTxt = r.chains.length <= 2 ? r.chains.join(', ') : r.chains[0] + ' +' + (r.chains.length - 1);
      const hrCls = r.farm.net_per_hour >= 18 ? 'pos' : r.farm.net_per_hour < 0 ? 'neg' : 'dim';
      return `<tr data-open="${esc(r.slug)}">${td(`<span class="rank-num">#${r.rank}</span><span class="rank-ci">[${r.rank_lo}–${r.rank_hi}]</span>`)}${td(`<div class="proto-name">${esc(r.name)} ${pill(r.is_watchlist ? 'wl' : 'early', r.is_watchlist ? 'WL' : 'Early')}</div><div class="proto-sub">${esc(r.category || 'DeFi')} &middot; ${esc(chTxt)}</div>`)}${td(fmtUsd(r.tvl_usd), 'num')}${td(fmtPct(r.change_7d), 'num ' + gCls)}${td(fmtAge(r.age_days), 'num dim')}${td(`<div class="row between g6"><span class="val-main">${fmtUsd(r.implied_value_usd)}</span><span class="val-band">${fmtUsd(r.p20_usd)}–${fmtUsd(r.p80_usd)}</span></div><div class="range-bar"><div class="range-span" style="left:${lo.toFixed(1)}%;width:${Math.max(2, hi - lo).toFixed(1)}%"></div><div class="range-dot" style="left:${mid.toFixed(1)}%"></div></div>`, 'val-cell')}${td(`<div class="num">${odds}%</div><div class="odds-bar"><div class="odds-fill" style="width:${odds}%"></div></div>`, 'odds-cell')}${td(`<div class="row farm-cell">${pill(vCls(r.farm.verdict), r.farm.verdict)}<span class="farm-hr ${hrCls}">${fmtSignedUsd(r.farm.net_per_hour)}/h</span></div>`)}</tr>`;
    }).join('');

    return `${renderEvidenceOrFilter(rows)}<section class="row between g6 wrap surface controls"><div class="row g6 wrap"><input id="f-query" class="input" type="search" placeholder="Search protocol, sector, chain..." value="${esc(state.query)}"><select id="f-lane" class="select">${[['all', 'All Pre-Token (' + DATA.ledger.ranked + ')'], ['watchlist', 'Watchlist (' + DATA.ledger.watchlist + ')'], ['early', 'Early <$50M (' + DATA.ledger.early + ')']].map(([k, l]) => `<option value="${k}"${state.lane === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select><select id="f-cat" class="select"><option value="all">All Sectors</option>${opts(categories, state.category)}</select><select id="f-chain" class="select"><option value="all">All Chains</option>${opts(chains, state.chain)}</select></div><div class="row g6 wrap"><div class="verdict-bar">${[['all', 'All', ''], ['GO', 'GO', 'go'], ['ACTIONABLE', 'GO+SEL', 'sel'], ['PASS', 'PASS', 'pass']].map(([k, l, c]) => `<button class="vbtn ${c}${state.verdict === k ? ' active' : ''}" data-verdict="${k}">${l}</button>`).join('')}</div><select id="f-sort" class="select">${sorts.map(([k, l]) => `<option value="${k}"${state.sort === k ? ' selected' : ''}>Sort: ${l}</option>`).join('')}</select>${hasFilters() ? '<button id="f-reset" class="btn">Reset</button>' : ''}</div></section><div class="surface table-wrap"><table class="board"><thead><tr>${th('rank', 'Rank [70% CI]', false)}<th>Protocol &amp; Sector</th>${th('tvl', 'TVL', true)}${th('growth', '7d TVL', true)}${th('age', 'Age', true)}${th('implied', 'Implied Value [p20–p80]', false)}${th('odds', 'Launch Odds', true)}${th('farm_hr', 'Costed Farm EV', true)}</tr></thead><tbody>${bodyRows}</tbody></table><div class="row between pager"><span>Showing <strong>${rows.length ? start + 1 : 0}–${Math.min(rows.length, start + perPage)}</strong> of <strong>${rows.length}</strong> pre-token protocols &middot; Click any row for peer curve &amp; farm plan</span><div class="row g6"><button class="btn" id="pg-prev"${state.page <= 1 ? ' disabled' : ''}>Prev</button><span class="mono">Page ${state.page}/${pages}</span><button class="btn" id="pg-next"${state.page >= pages ? ' disabled' : ''}>Next</button></div></div></div>`;
  }

  function renderSizeCurve(row, adj) {
    const W = 620, H = 204, pL = 52, pR = 16, pT = 14, pB = 28, f1 = (n) => n.toFixed(1);
    const sx = (v) => pL + ((Math.log10(Math.max(1e5, v)) - 6.6) / 4) * (W - pL - pR);
    const sy = (v) => H - pB - ((Math.log10(Math.max(1e4, v)) - 5.4) / 4.8) * (H - pT - pB);
    const compSet = new Set(row.comps.map((c) => c.slug)), coef = DATA.coefficients;
    const curve = [], hi = [], lo = [], starter = [];
    for (let lx = 6.7; lx <= 10.4; lx += 0.3) {
      const tvl = 10 ** lx, ym = Math.exp(coef.alpha + coef.beta_tvl * Math.log(tvl / 50e6)), x = f1(sx(tvl));
      curve.push(`${x},${f1(sy(ym))}`); hi.push(`${x},${f1(sy(ym * 2.1))}`);
      lo.unshift(`${x},${f1(sy(ym / 2.1))}`); starter.push(`${x},${f1(sy(tvl * 0.25))}`);
    }
    const px = sx(row.tvl_usd), py = sy(adj), lbl = `${row.name} (${fmtUsd(adj)})`, lblW = Math.min(210, lbl.length * 6.5 + 14);
    const lx0 = px > W - lblW - 22 ? px - lblW - 10 : px + 10, ly0 = Math.max(pT + 22, Math.min(H - pB - 20, py - 9));
    const yG = [1e6, 1e7, 1e8, 1e9, 1e10].map((t) => `<line x1="${pL}" y1="${f1(sy(t))}" x2="${W - pR}" y2="${f1(sy(t))}"/><text x="${pL - 6}" y="${f1(sy(t) + 3)}" text-anchor="end">${fmtUsd(t)}</text>`).join('');
    const xG = [1e7, 1e8, 1e9, 1e10].map((t) => `<line x1="${f1(sx(t))}" y1="${pT}" x2="${f1(sx(t))}" y2="${H - pB}"/><text x="${f1(sx(t))}" y="${H - 12}" text-anchor="middle">${fmtUsd(t)}</text>`).join('');
    const peers = DATA.peers.filter((p) => !compSet.has(p.s)).map((p) => `<circle cx="${f1(sx(p.t))}" cy="${f1(sy(p.m))}" r="2.5"/>`).join('');
    const comps = row.comps.map((c, i) => {
      const cx = sx(c.tvl_usd), cy = sy(c.mcap_usd), left = i % 2 === 1 && cx > pL + 80;
      return `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="4.2" fill="#10b981" stroke="#0a0d12" stroke-width="1.2"/><text x="${f1(left ? cx - 6 : cx + 6)}" y="${f1(cy + (i < 2 ? -5 : 10))}" fill="#6ee7b7" font-size="9" text-anchor="${left ? 'end' : 'start'}">${esc(c.name.slice(0, 14))}</text>`;
    }).join('');
    return `<svg class="curve-svg" viewBox="0 0 ${W} ${H}"><g stroke="rgba(148,163,184,.11)" stroke-dasharray="2,3" fill="#64748b" font-size="9.5" font-family="monospace">${yG}${xG}</g><g fill="#94a3b8" font-size="9.5" text-anchor="middle"><text x="${(pL + W - pR) / 2}" y="${H - 2}">Protocol TVL (log)</text><text x="11" y="${(pT + H - pB) / 2}" transform="rotate(-90 11 ${(pT + H - pB) / 2})">MCap / Implied</text></g><polygon points="${hi.concat(lo).join(' ')}" fill="rgba(56,189,248,.08)"/><polyline points="${starter.join(' ')}" fill="none" stroke="rgba(244,63,94,.52)" stroke-width="1.3" stroke-dasharray="4,4"/><polyline points="${curve.join(' ')}" fill="none" stroke="#38bdf8" stroke-width="2"/><g fill="rgba(148,163,184,.44)">${peers}</g>${comps}<line x1="${f1(px)}" y1="${f1(sy(row.p80_usd))}" x2="${f1(px)}" y2="${f1(sy(row.p20_usd))}" stroke="#f59e0b" stroke-width="2" opacity=".88"/><circle cx="${f1(px)}" cy="${f1(py)}" r="5.8" fill="#f59e0b" stroke="#0a0d12" stroke-width="1.8"/><rect x="${f1(lx0)}" y="${f1(ly0)}" width="${lblW.toFixed(0)}" height="18" rx="4" fill="rgba(10,13,18,.92)" stroke="rgba(245,158,11,.55)"/><text x="${f1(lx0 + 7)}" y="${f1(ly0 + 12.5)}" fill="#fde68a" font-size="10.5" font-weight="700">${esc(lbl)}</text><g transform="translate(${pL + 8},${pT + 2})" font-size="9"><rect width="310" height="17" rx="4" fill="rgba(10,13,18,.84)" stroke="rgba(148,163,184,.18)"/><line x1="8" y1="8.5" x2="20" y2="8.5" stroke="#38bdf8" stroke-width="2"/><text x="25" y="12" fill="#cbd5e1">Huber (TVL^${coef.beta_tvl.toFixed(2)})</text><line x1="125" y1="8.5" x2="137" y2="8.5" stroke="#f43f5e" stroke-width="1.4" stroke-dasharray="3,2"/><text x="142" y="12" fill="#fda4af">Starter 0.25&times;</text><circle cx="222" cy="8.5" r="3.2" fill="#10b981"/><text x="230" y="12" fill="#6ee7b7">Nearest peers</text></g></svg>`;
  }

  function renderDetail() {
    const row = bySlug.get(state.slug) || DATA.rows[0], idx = DATA.rows.findIndex((r) => r.slug === row.slug);
    const prev = DATA.rows[(idx - 1 + DATA.rows.length) % DATA.rows.length], next = DATA.rows[(idx + 1) % DATA.rows.length];
    const cap = state.knobs.capital != null ? state.knobs.capital : MODEL.defaultCapitalForTvl(row.tvl_usd);
    const calc = MODEL.sandboxRescore(row, { ...state.knobs, capital: cap }), f = calc.farm;
    const maxBar = Math.max(f.gross_usd, f.total_cost_usd, 10), oddsPct = Math.round(row.launch_odds * 100);
    const box = (cls, k, v, s) => `<div class="inset ${cls}"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
    const mBox = (k, v, s, hi) => box(hi ? 'metric-box accent' : 'metric-box', k, v, s);
    const sldr = (l, v, k, mn, mx, st, c) => `<label class="slider-row"><span class="slider-lbl">${l} <strong>${v}</strong></span><input type="range" data-knob="${k}" min="${mn}" max="${mx}" step="${st}" value="${c}"></label>`;
    const wf = (l, v, col, txt, cls) => `<div class="wf-line"><span>${l}</span><div class="track"><div class="fill" style="width:${Math.min(100, (100 * v) / maxBar).toFixed(1)}%;background:var(${col})"></div></div><span class="num ${cls || ''}">${txt}</span></div>`;
    const ageStr = row.age_days == null ? 'OG' : `${row.age_days}d (${esc(row.listed_at)})`;
    const chStr = esc(row.chains.slice(0, 5).join(', ')) + (row.chains.length > 5 ? ` +${row.chains.length - 5}` : '');

    const head = `<section class="row between g10 surface detail-head"><div><div class="row g6" style="margin-bottom:3px"><button class="btn" data-tab="board">&larr; Board</button><button class="btn" data-open="${esc(prev.slug)}">&lsaquo; #${prev.rank}</button><button class="btn" data-open="${esc(next.slug)}">#${next.rank} &rsaquo;</button>${pill(row.is_watchlist ? 'wl' : 'early', row.is_watchlist ? 'Watchlist Core' : 'Early Pre-Token')}<span class="tag">${esc(row.category || 'DeFi')}</span></div><h2>${esc(row.name)} <span class="mono dim" style="font-size:12.5px">Rank #${row.rank} [${row.rank_lo}–${row.rank_hi}]</span></h2><div class="row g10 wrap detail-meta"><span>TVL <strong class="mono">${fmtUsd(row.tvl_usd)}</strong></span><span>7d <strong class="mono ${row.change_7d >= 0 ? 'pos' : 'neg'}">${fmtPct(row.change_7d)}</strong></span><span>Age <strong class="mono">${ageStr}</strong></span><span>Chains <strong>${chStr}</strong></span></div></div><div class="row g10">${box('kpi', 'Implied Value', fmtUsd(calc.implied_value_usd), `60% CI ${fmtUsd(row.p20_usd)}–${fmtUsd(row.p80_usd)}`)}${box('kpi', 'Launch Odds', `<span class="cy">${oddsPct}%</span>`, 'EV ' + fmtUsd(Math.round(calc.implied_value_usd * row.launch_odds)))}${box('kpi', 'Farm Verdict', pill(vCls(f.verdict), f.verdict), `${fmtSignedUsd(f.net_per_hour)}/h · ${fmtSignedUsd(f.net_usd)} net`)}</div></section>`;

    const leftCol =
      card(`Empirical Size Curve (${DATA.peers.length} Clean Peers)`, '5-factor Huber IRLS',
        renderSizeCurve(row, calc.implied_value_usd) + `<div class="attr-grid">${mBox('$50M Anchor', fmtUsd(row.attr.anchor_usd), 'Intercept')}${mBox('TVL Scale', row.attr.tvl_mult.toFixed(2) + '&times;', '&beta;=' + DATA.coefficients.beta_tvl)}${mBox('Chain/Age/7d', (row.attr.chain_mult * row.attr.age_growth_mult).toFixed(2) + '&times;', row.chains.length + 'ch · shrunk')}${mBox('Sector Peer', row.attr.cat_mult.toFixed(2) + '&times;', 'n=' + row.attr.cat_peers)}${mBox('Implied Value', fmtUsd(calc.implied_value_usd), calc.mult === 1 ? 'Model p50' : 'Sandbox ' + calc.mult + '×', true)}</div>`) +
      card('Nearest Live Peers', 'Trading market caps',
        miniTable([['Peer'], ['Sector'], ['TVL', true], ['MCap', true], ['Ratio', true]],
          row.comps.map((c) => `<tr>${td('<strong>' + esc(c.name) + '</strong>')}${td(esc(c.category || 'DeFi'), 'dim')}${td(fmtUsd(c.tvl_usd), 'num')}${td(fmtUsd(c.mcap_usd), 'num pos')}${td(c.ratio.toFixed(2) + '&times;', 'num')}</tr>`).join(''))) +
      `<section class="surface panel"><div class="row between g6 panel-head"><h3>Model &amp; Farm Sandbox</h3><button class="btn" id="sb-reset">Reset</button></div><div class="sandbox-grid">${sldr('Capital', '$' + cap.toLocaleString('en-US'), 'capital', 500, 15000, 500, cap)}${sldr('FDV Airdrop Pool', state.knobs.poolPct + '%', 'poolPct', 2, 12, 1, state.knobs.poolPct)}${sldr('7d Growth Tilt', (state.knobs.growthTilt >= 0 ? '+' : '') + state.knobs.growthTilt.toFixed(1), 'growthTilt', -1, 1, 0.2, state.knobs.growthTilt)}${sldr('Maturity Tilt', (state.knobs.maturityTilt >= 0 ? '+' : '') + state.knobs.maturityTilt.toFixed(1), 'maturityTilt', -1, 1, 0.2, state.knobs.maturityTilt)}</div></section>`;

    const beTxt = f.breakeven_usd ? 'Break-even ' + fmtUsd(f.breakeven_usd) : 'Neg unit yield';
    const spCost = f.slippage_usd + f.spread_cost_usd;
    const rightCol =
      card(`Farm Economics (${fmtUsd(f.capital_usd)} &middot; ${f.hold_days}d)`, `${esc(f.chain)} &middot; ${esc(f.gas_tier)} &middot; ${beTxt}`,
        `<div class="econ-grid">${mBox('Gross Drop EV', `<span class="pos">${fmtUsd(f.gross_usd)}</span>`, `${f.pool_pct}% FDV × ${oddsPct}%`)}${mBox('All-In Cost', `<span class="neg">-${fmtUsd(f.total_cost_usd)}</span>`, `Gas $${f.gas_usd} + spread`)}${mBox('Net Profit EV', `<span class="${f.net_usd >= 0 ? 'pos' : 'neg'}">${fmtSignedUsd(f.net_usd)}</span>`, `${f.hold_days}d hold`)}${mBox('Net Hourly', `<span class="${f.net_per_hour >= 18 ? 'pos' : f.net_per_hour < 0 ? 'neg' : ''}">${fmtSignedUsd(f.net_per_hour)}/h</span>`, `${f.active_hours}h effort`)}</div><div class="inset wf-bars">${wf('Gross Expected Drop', f.gross_usd, '--em', '+$' + f.gross_usd.toFixed(0), 'pos')}${wf(`Gas (${f.weeks}w + exit)`, f.gas_usd, '--am', '-$' + f.gas_usd.toFixed(1))}${wf('Slippage + 1.2% Net', spCost, '--ro', '-$' + spCost.toFixed(1))}</div><p class="rationale"><strong>Verdict (${f.verdict}):</strong> ${esc(f.rationale)}</p>`) +
      card('Concrete Farm Plan (5 Costed Steps)', 'Chain, sector, TVL &amp; age',
        '<div class="steps-list">' + f.steps.map((s, i) => `<div class="inset step-card"><div class="step-num">${i + 1}</div><div><div class="step-body"><strong>${esc(s.title)}:</strong> ${esc(s.text)}</div><div class="row g6 wrap" style="margin-top:3px"><span class="sbadge cost">Cost: ${esc(s.cost)}</span><span class="sbadge time">Time: ${esc(s.time)}</span></div></div></div>`).join('') + '</div>');

    return head + `<div class="detail-grid"><div>${leftCol}</div><div>${rightCol}</div></div>`;
  }

  function renderLiveRows(limit, full) {
    return DATA.live.slice(0, limit).map((p) => `<tr>${td('<strong>' + esc(p.name) + '</strong>' + (full ? '' : ' <span class="mono dim">' + esc(p.symbol || '') + '</span>'))}${full ? td(esc(p.symbol || '—'), 'mono cy') : ''}${td(esc(p.category || 'DeFi'), 'dim')}${full ? td(esc(p.chains.join(', ')), 'dim') : ''}${td(fmtUsd(p.tvl_usd), 'num')}${td(fmtUsd(p.mcap_usd), 'num pos')}${full ? td(p.mcap_usd ? (p.mcap_usd / p.tvl_usd).toFixed(2) + '&times;' : '—', 'num') : ''}${td(pill(p.in_fit ? 'kept' : 'base', p.in_fit ? 'Peer Fit' : 'Market'))}</tr>`).join('');
  }

  function renderAudit() {
    const val = DATA.validation, o = val.odds, L = DATA.ledger;
    return `<div class="audit-top">${card(`Held-Out Ablation (n=${val.peer_count} Peers)`, `10-Fold CV &amp; Walk-Fwd (${esc(val.wf_split_date)})`, miniTable([['Model Specification'], ['Gate'], ['10-Fold CV', true], ['Walk-Fwd', true], ['Finding']], val.ablation.map((a) => `<tr class="${a.id === 'final' ? 'hl' : ''}">${td('<strong>' + esc(a.label) + '</strong>')}${td(pill(a.status === 'kept' ? 'kept' : a.status === 'rejected' ? 'rej' : 'base', esc(a.status)))}${td(a.cv_med.toFixed(2) + '&times;', 'num')}${td(a.wf_med.toFixed(2) + '&times;', 'num')}${td(esc(a.note), 'dim')}</tr>`).join('')))}${card(`Peer Launch Odds (n=${o.universe_n})`, `CV ${o.cv_auc.toFixed(3)} &middot; WF ${o.wf_auc.toFixed(3)} &middot; Brier ${o.cv_brier.toFixed(3)}`, '<p class="rationale">Ridge-Logit using TVL, age + OG cohort, 7d velocity, chains, and shrunk sector/chain rates.</p>' + o.cat_rates.slice(0, 9).map((c) => `<div class="rate-row"><span>${esc(c.category)}</span><div class="track"><div class="rate-fill" style="width:${c.live_pct}%"></div></div><span class="num">${c.live_pct}% <span class="dim">(${c.total})</span></span></div>`).join(''))}</div><div class="audit-bottom">${card(`Separated Live Tokens (${L.live})`, 'Market-priced; never ranked pre-token', miniTable([['Protocol'], ['Sector'], ['TVL', true], ['Actual MCap', true], ['Role']], renderLiveRows(10, false)))}${card(`Excluded Audit (${L.parent_excluded} Parent + ${L.structural_excluded} Struct)`, 'Zero wrappers, CEX, or parent sub-protocols ranked', miniTable([['Excluded Protocol'], ['Sector'], ['TVL', true], ['Audit Reason']], DATA.excluded.map((e) => `<tr>${td('<strong>' + esc(e.name) + '</strong>')}${td(esc(e.category || '—'), 'dim')}${td(fmtUsd(e.tvl_usd), 'num')}${td(esc(e.reason), 'dim')}</tr>`).join('')))}</div>`;
  }

  function render() {
    const body = state.view === 'board' ? renderBoard() : state.view === 'detail' ? renderDetail()
      : state.view === 'live' ? card('Separated Live Tokens (' + DATA.ledger.live + ')', DATA.ledger.live_clean_mcap + ' clean peers calibrate the Huber curve', miniTable([['Protocol'], ['Sym'], ['Sector'], ['Chains'], ['TVL', true], ['Actual MCap', true], ['MCap/TVL', true], ['Role']], renderLiveRows(20, true)))
        : renderAudit();
    root.innerHTML = renderHeader() + '<main>' + body + '</main><footer class="row between g6 wrap footer-note"><span>Meridian Radar (' + esc(DATA.model_version) + ') &middot; Single-source model in dashboard/model.js</span><span>Peer-median implied values (' + DATA.coefficients.bootstrap_runs + ' bootstraps); DefiLlama records no token, never proof none exists.</span></footer>';
    root.setAttribute('aria-busy', 'false');
  }

  // Delegated UI events across re-renders.
  root.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab],[data-lane],[data-open],[data-sort],[data-verdict],#f-reset,#pg-prev,#pg-next,#sb-reset');
    if (!t) return;
    const g = (a) => t.getAttribute(a);
    if (t.id === 'f-reset') Object.assign(state, { lane: 'all', verdict: 'all', category: 'all', chain: 'all', query: '', sort: 'rank', dir: 'asc', page: 1 });
    else if (t.id === 'pg-prev' && state.page > 1) state.page--;
    else if (t.id === 'pg-next') state.page++;
    else if (t.id === 'sb-reset') state.knobs = { ...MODEL.DEFAULT_FARM };
    else if (g('data-tab')) state.view = g('data-tab');
    else if (g('data-lane')) { const l = g('data-lane'); state.view = 'board'; state.lane = state.lane === l ? 'all' : l; state.page = 1; }
    else if (g('data-open')) { state.slug = g('data-open'); state.view = 'detail'; }
    else if (g('data-sort')) { const k = g('data-sort'); state.dir = state.sort === k ? (state.dir === 'asc' ? 'desc' : 'asc') : (k === 'rank' ? 'asc' : 'desc'); state.sort = k; state.page = 1; }
    else if (g('data-verdict')) { state.view = 'board'; state.verdict = g('data-verdict'); state.page = 1; }
    render();
  });

  root.addEventListener('input', (e) => {
    if (e.target.id === 'f-query') { state.query = e.target.value; state.page = 1; render(); const n = document.getElementById('f-query'); if (n) { n.focus(); n.setSelectionRange(state.query.length, state.query.length); } }
    else if (e.target.hasAttribute('data-knob')) { state.knobs[e.target.getAttribute('data-knob')] = Number(e.target.value); render(); }
  });

  root.addEventListener('change', (e) => {
    const key = { 'f-lane': 'lane', 'f-cat': 'category', 'f-chain': 'chain', 'f-sort': 'sort' }[e.target.id];
    if (!key) return;
    state[key] = e.target.value;
    if (key === 'sort') state.dir = e.target.value === 'rank' ? 'asc' : 'desc';
    state.page = 1; render();
  });

  render();
})();
