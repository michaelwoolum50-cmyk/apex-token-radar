/* Meridian Pre-Token Radar — Static Interactive Dashboard Controller (Zero external requests). */
(function () {
  'use strict';
  const D = window.RADAR, M = window.MeridianModel, root = document.getElementById('app');
  if (!D || !M || !root) return;

  const PAGE = 11, bySlug = new Map(D.rows.map((r) => [r.slug, r]));
  const cats = [...new Set(D.rows.map((r) => r.category || 'Other'))].sort();
  const chains = [...new Set(D.rows.flatMap((r) => (r.chains.length ? r.chains : ['Unknown'])))].sort();
  const lMin = Math.log10(Math.min(...D.rows.map((r) => r.p20_usd))), lMax = Math.log10(Math.max(...D.rows.map((r) => r.p80_usd)));
  const defRow = D.rows.find((r) => r.farm.verdict === 'GO') || D.rows[0];
  const st = { view: 'board', slug: defRow.slug, lane: 'all', verdict: 'all', cat: 'all', chain: 'all', q: '', sort: 'rank', dir: 'asc', page: 1, knobs: Object.assign({}, M.DEFAULT_FARM) };

  const qP = new URLSearchParams(location.search), qV = qP.get('view');
  if (qV === 'detail' || qV === 'live' || qV === 'audit') st.view = qV;
  else if (qV === 'filtered') { st.lane = 'early'; st.verdict = 'GO'; st.sort = 'farm_hr'; st.dir = 'desc'; }
  if (qP.get('slug') && bySlug.has(qP.get('slug'))) st.slug = qP.get('slug');
  if (['watchlist', 'early', 'all'].includes(qP.get('lane'))) st.lane = qP.get('lane');
  if (qP.get('verdict')) st.verdict = qP.get('verdict');
  if (qP.get('sort')) { st.sort = qP.get('sort'); st.dir = st.sort === 'rank' ? 'asc' : 'desc'; }

  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const usd = (n) => {
    if (n == null || !Number.isFinite(n)) return '—';
    const a = Math.abs(n), sg = n < 0 ? '-' : '';
    return a >= 1e9 ? sg + '$' + (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? sg + '$' + (a / 1e6).toFixed(a >= 1e8 ? 0 : 1) + 'M' : a >= 1e3 ? sg + '$' + (a / 1e3).toFixed(a >= 1e5 ? 0 : 1) + 'K' : sg + '$' + Math.round(a).toLocaleString('en-US');
  };
  const sUsd = (n) => (Number.isFinite(n) ? (n >= 0 ? '+$' : '-$') + Math.abs(n).toFixed(0) : '—');
  const pct = (n) => (n == null || !Number.isFinite(n) ? '—' : (n >= 0 ? '+' : '') + n.toFixed(1) + '%');
  const ageStr = (d) => (d == null ? 'OG' : d >= 730 ? (d / 365).toFixed(1) + 'y' : d + 'd');
  const vCls = (v) => (v === 'GO' ? 'go' : v === 'SELECTIVE' ? 'sel' : 'ps');
  const hasF = () => st.lane !== 'all' || st.verdict !== 'all' || st.cat !== 'all' || st.chain !== 'all' || st.q.trim() !== '' || st.sort !== 'rank';
  const pnl = (h, ht, b) => `<section class="box pnl"><div class="fx jb g8 ph"><h3>${h}</h3>${ht ? `<span class="ht">${ht}</span>` : ''}</div>${b}</section>`;
  const mtbl = (c, b) => `<table class="mn"><thead><tr>${c.map(([t, r]) => `<th${r ? ' class="r"' : ''}>${t}</th>`).join('')}</tr></thead><tbody>${b}</tbody></table>`;

  function filterRows() {
    const q = st.q.trim().toLowerCase(), d = st.dir === 'asc' ? 1 : -1;
    const out = D.rows.filter((r) => {
      if ((st.lane === 'watchlist' && !r.is_watchlist) || (st.lane === 'early' && r.is_watchlist)) return false;
      if (st.verdict === 'ACTIONABLE' && r.farm.verdict === 'PASS') return false;
      if (st.verdict !== 'all' && st.verdict !== 'ACTIONABLE' && r.farm.verdict !== st.verdict) return false;
      if (st.cat !== 'all' && (r.category || 'Other') !== st.cat) return false;
      if (st.chain !== 'all' && !r.chains.includes(st.chain)) return false;
      return !q || (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase().includes(q);
    });
    const k = (r) => st.sort === 'rank' ? r.rank : st.sort === 'implied' ? r.implied_value_usd : st.sort === 'tvl' ? r.tvl_usd : st.sort === 'growth' ? (r.change_7d ?? -999) : st.sort === 'age' ? (r.age_days ?? 2000) : st.sort === 'odds' ? r.launch_odds : st.sort === 'ev' ? r.ev_usd : r.farm.net_per_hour;
    return out.sort((a, b) => (k(a) - k(b)) * d || a.rank - b.rank);
  }

  function renderHeader() {
    const v = D.validation, L = D.ledger, w = (n) => ((100 * n) / L.total).toFixed(2) + '%';
    const tab = (id, l, c) => `<button class="tbtn${st.view === id ? ' on' : ''}" data-tab="${id}">${l}${c != null ? `<span class="cnt">${c}</span>` : ''}</button>`;
    const chip = (at, on, d, l, n) => `<button class="lchip${on ? ' on' : ''}" ${at}><span class="dot ${d}"></span>${l} <strong>${n}</strong></button>`;
    return `<header class="fx jb g12 topbar"><div class="fx g10 brand"><div class="mark">M</div><div><h1 class="fx g8">Meridian <span class="pl er">Pre-Token Radar</span></h1><div class="sub">Snapshot ${esc(D.as_of)} &middot; Floor ${usd(D.floor_usd)} &middot; Huber size-curve + peer launch odds</div></div></div><div class="fx g8 subcard proof"><span>Huber CV <strong>${v.final.cv_med}&times;</strong> (vs ${v.starter.cv_med}&times;)</span><span class="sep">|</span><span>Walk-Fwd <strong>${v.final.wf_med}&times;</strong> (vs ${v.starter.wf_med}&times;)</span><span class="sep">|</span><span>Odds AUC <strong>${v.odds.cv_auc.toFixed(2)}</strong></span></div><nav class="fx g5 box tabs" aria-label="Views">${tab('board', 'Board', L.ranked)}${tab('detail', 'Detail')}${tab('live', 'Live Tokens', L.live)}${tab('audit', 'Model &amp; Audit')}</nav></header><section class="fx jb g10 box ledger" aria-label="Snapshot accounting"><div class="ltitle"><strong>${L.total} / ${L.total}</strong> Protocols Reconciled</div><div class="seg" aria-hidden="true">${[[L.watchlist, '--am'], [L.early, '--cy'], [L.live, '--em'], [L.parent_excluded, '--vi'], [L.structural_excluded, '--fnt']].map(([n, c]) => `<div style="width:${w(n)};background:var(${c})"></div>`).join('')}</div><div class="fx g5 fw">${chip('data-lane="watchlist"', st.view === 'board' && st.lane === 'watchlist', 'd-wl', 'Watchlist', L.watchlist)}${chip('data-lane="early"', st.view === 'board' && st.lane === 'early', 'd-er', 'Early &lt;$50M', L.early)}${chip('data-tab="live"', st.view === 'live', 'd-lv', 'Live Tokens', L.live)}${chip('data-tab="audit"', st.view === 'audit', 'd-pr', 'Parent-Excl', L.parent_excluded)}${chip('data-tab="audit"', st.view === 'audit', 'd-st', 'Wrappers/CEX', L.structural_excluded)}</div></section>`;
  }

  function renderBanner(rows) {
    if (!hasF()) {
      const top = (wl) => D.rows.filter((r) => r.is_watchlist === wl).sort((a, b) => b.farm.net_per_hour - a.farm.net_per_hour).slice(0, 2);
      return `<section class="picks">${top(true).concat(top(false)).map((r) => `<article class="box pcard" data-open="${esc(r.slug)}">
        <div class="fx jb g6"><span class="pname">#${r.rank} ${esc(r.name)}</span><span class="pl ${r.is_watchlist ? 'wl' : 'er'}">${r.is_watchlist ? 'Watchlist' : 'Early'}</span></div>
        <div class="fx jb g6 pmeta"><span>${esc(r.category || 'DeFi')} &middot; ${esc(r.farm.chain)}</span><span class="mono">Odds ${Math.round(r.launch_odds * 100)}%</span></div>
        <div class="fx jb g6 pnums"><span class="pval">${usd(r.implied_value_usd)}</span><span class="phr"><span class="pl ${vCls(r.farm.verdict)}">${r.farm.verdict}</span>${sUsd(r.farm.net_per_hour)}/h</span></div>
      </article>`).join('')}</section>`;
    }
    const ch = [];
    if (st.lane !== 'all') ch.push(st.lane === 'watchlist' ? 'Lane: Watchlist (40)' : 'Lane: Early <$50M');
    if (st.verdict !== 'all') ch.push('Farm: ' + (st.verdict === 'ACTIONABLE' ? 'GO+SEL' : st.verdict));
    if (st.cat !== 'all') ch.push('Sector: ' + st.cat);
    if (st.chain !== 'all') ch.push('Chain: ' + st.chain);
    if (st.q.trim()) ch.push('Query: "' + st.q.trim() + '"');
    if (st.sort !== 'rank') ch.push('Sort: ' + st.sort + ' (' + st.dir + ')');
    const med = rows.length ? rows.slice().sort((a, b) => a.implied_value_usd - b.implied_value_usd)[rows.length >> 1].implied_value_usd : 0;
    const avgO = rows.length ? Math.round((100 * rows.reduce((a, r) => a + r.launch_odds, 0)) / rows.length) : 0;
    const peak = rows.length ? Math.max(...rows.map((r) => r.farm.net_per_hour)) : 0;
    return `<div class="fx jb g10 fban"><div class="fx g6 fw">${ch.map((c) => `<span class="fchip">${esc(c)}</span>`).join('')}</div>
      <div class="fx g12 skpi"><span>Matching <strong>${rows.length}</strong></span><span>GO <strong>${rows.filter((r) => r.farm.verdict === 'GO').length}</strong></span><span>Median Value <strong>${usd(med)}</strong></span><span>Avg Odds <strong>${avgO}%</strong></span><span>Peak Net <strong>${sUsd(peak)}/h</strong></span></div></div>`;
  }

  function renderBoard() {
    const rows = filterRows(), per = hasF() ? 12 : PAGE, pages = Math.max(1, Math.ceil(rows.length / per));
    if (st.page > pages) st.page = pages;
    const s0 = (st.page - 1) * per, sl = rows.slice(s0, s0 + per);
    const th = (k, l, r) => `<th class="${(r ? 'r ' : '') + (st.sort === k ? 'srt' : '')}" data-sort="${k}">${l}${st.sort === k ? (st.dir === 'asc' ? ' ▲' : ' ▼') : ''}</th>`;
    const pos = (v) => Math.max(2, Math.min(98, ((Math.log10(Math.max(1, v)) - lMin) / Math.max(0.01, lMax - lMin)) * 100));
    const opt = (arr, cur) => arr.map((v) => `<option value="${esc(v)}"${cur === v ? ' selected' : ''}>${esc(v)}</option>`).join('');

    return `${renderBanner(rows)}<section class="fx jb g8 fw box ctrls">
      <div class="fx g6 fw">
        <input id="f-q" class="inp" type="search" placeholder="Search protocol, sector, chain..." value="${esc(st.q)}">
        <select id="f-l" class="sel"><option value="all"${st.lane === 'all' ? ' selected' : ''}>All Pre-Token (${D.ledger.ranked})</option><option value="watchlist"${st.lane === 'watchlist' ? ' selected' : ''}>Watchlist (${D.ledger.watchlist})</option><option value="early"${st.lane === 'early' ? ' selected' : ''}>Early &lt;$50M (${D.ledger.early})</option></select>
        <select id="f-c" class="sel"><option value="all">All Sectors</option>${opt(cats, st.cat)}</select>
        <select id="f-h" class="sel"><option value="all">All Chains</option>${opt(chains, st.chain)}</select>
      </div>
      <div class="fx g6 fw">
        <div class="vg">${[['all', 'All', ''], ['GO', 'GO', 'go'], ['ACTIONABLE', 'GO+SEL', 'sel'], ['PASS', 'PASS', 'pass']].map(([k, l, c]) => `<button class="vbtn ${c}${st.verdict === k ? ' on' : ''}" data-v="${k}">${l}</button>`).join('')}</div>
        <select id="f-s" class="sel">${[['rank', 'Implied Rank'], ['farm_hr', 'Farm Net $/hr'], ['ev', 'Launch EV'], ['odds', 'Launch Odds'], ['tvl', 'TVL'], ['growth', '7d Growth']].map(([k, l]) => `<option value="${k}"${st.sort === k ? ' selected' : ''}>Sort: ${l}</option>`).join('')}</select>
        ${hasF() ? '<button id="f-rst" class="btn">Reset</button>' : ''}
      </div></section>
      <div class="box twrap"><table class="bd"><thead><tr>
        ${th('rank', 'Rank [70% CI]', 0)}<th>Protocol &amp; Sector</th>${th('tvl', 'TVL', 1)}${th('growth', '7d TVL', 1)}${th('age', 'Age', 1)}${th('implied', 'Implied Value [p20–p80]', 0)}${th('odds', 'Launch Odds', 1)}${th('farm_hr', 'Farm ($2.5k)', 1)}
      </tr></thead><tbody>
        ${sl.length === 0 ? '<tr><td colspan="8" class="dim" style="text-align:center;padding:24px">No protocols match.</td></tr>' : sl.map((r) => {
          const gC = r.change_7d == null ? 'dim' : r.change_7d >= 1 ? 'pos' : r.change_7d <= -1 ? 'neg' : 'dim';
          const lo = pos(r.p20_usd), hi = pos(r.p80_usd), mid = pos(r.implied_value_usd);
          const ch = r.chains.length <= 2 ? r.chains.join(', ') : r.chains[0] + ' +' + (r.chains.length - 1);
          return `<tr data-open="${esc(r.slug)}">
            <td><span class="rnk">#${r.rank}</span><span class="rng">[${r.rank_lo}–${r.rank_hi}]</span></td>
            <td><div class="prn">${esc(r.name)} <span class="pl ${r.is_watchlist ? 'wl' : 'er'}">${r.is_watchlist ? 'WL' : 'Early'}</span></div><div class="prs">${esc(r.category || 'DeFi')} &middot; ${esc(ch)}</div></td>
            <td class="num">${usd(r.tvl_usd)}</td><td class="num ${gC}">${pct(r.change_7d)}</td><td class="num dim">${ageStr(r.age_days)}</td>
            <td class="vc"><div class="fx jb g8"><span class="vm">${usd(r.implied_value_usd)}</span><span class="vb">${usd(r.p20_usd)}–${usd(r.p80_usd)}</span></div><div class="rb"><div class="rs" style="left:${lo.toFixed(1)}%;width:${Math.max(2, hi - lo).toFixed(1)}%"></div><div class="rd" style="left:${mid.toFixed(1)}%"></div></div></td>
            <td class="oc"><div class="num">${Math.round(r.launch_odds * 100)}%</div><div class="ob"><div class="of" style="width:${Math.round(r.launch_odds * 100)}%"></div></div></td>
            <td><div class="fx fc"><span class="pl ${vCls(r.farm.verdict)}">${r.farm.verdict}</span><span class="fh ${r.farm.net_per_hour >= 25 ? 'pos' : r.farm.net_per_hour < 0 ? 'neg' : 'dim'}">${sUsd(r.farm.net_per_hour)}/h</span></div></td>
          </tr>`;
        }).join('')}
      </tbody></table>
      <div class="fx jb pgr"><span>Showing <strong>${rows.length ? s0 + 1 : 0}–${Math.min(rows.length, s0 + per)}</strong> of <strong>${rows.length}</strong> ranked pre-token protocols &middot; Click any row for peer curve &amp; farm plan</span>
      <div class="fx g6"><button class="btn" id="pg-p"${st.page <= 1 ? ' disabled' : ''}>Prev</button><span class="mono">Page ${st.page} / ${pages}</span><button class="btn" id="pg-n"${st.page >= pages ? ' disabled' : ''}>Next</button></div></div></div>`;
  }

  function renderCurveSvg(row, adj) {
    const W = 620, H = 206, pL = 52, pR = 16, pT = 14, pB = 28;
    const sx = (v) => pL + ((Math.log10(Math.max(1e5, v)) - 6.6) / 4) * (W - pL - pR);
    const sy = (v) => H - pB - ((Math.log10(Math.max(1e4, v)) - 5.4) / 4.8) * (H - pT - pB);
    const cSet = new Set(row.comps.map((c) => c.slug)), coef = D.coefficients;
    const cv = [], bH = [], bL = [], stP = [], f1 = (n) => n.toFixed(1);
    for (let lx = 6.7; lx <= 10.4; lx += 0.3) {
      const tvl = 10 ** lx, ym = Math.exp(coef.alpha + coef.beta_tvl * Math.log(tvl / 50e6)), x = f1(sx(tvl));
      cv.push(x + ',' + f1(sy(ym))); bH.push(x + ',' + f1(sy(ym * 2.1))); bL.unshift(x + ',' + f1(sy(ym / 2.1))); stP.push(x + ',' + f1(sy(tvl * 0.25)));
    }
    const px = sx(row.tvl_usd), py = sy(adj), pyL = sy(row.p20_usd), pyH = sy(row.p80_usd);
    const lbl = row.name + ' (' + usd(adj) + ')', lW = Math.min(200, lbl.length * 6.5 + 14);
    const lx0 = px > W - lW - 22 ? px - lW - 10 : px + 10, ly0 = Math.max(pT + 22, Math.min(H - pB - 20, py - 9));
    const gY = [1e6, 1e7, 1e8, 1e9, 1e10].map((t) => { const y = f1(sy(t)); return `<line x1="${pL}" y1="${y}" x2="${W - pR}" y2="${y}" stroke="rgba(148,163,184,.12)" stroke-dasharray="2,3"/><text x="${pL - 6}" y="${f1(sy(t) + 3)}" fill="#64748b" font-size="9.5" font-family="monospace" text-anchor="end">${usd(t)}</text>`; }).join('');
    const gX = [1e7, 1e8, 1e9, 1e10].map((t) => { const x = f1(sx(t)); return `<line x1="${x}" y1="${pT}" x2="${x}" y2="${H - pB}" stroke="rgba(148,163,184,.09)" stroke-dasharray="2,3"/><text x="${x}" y="${H - 12}" fill="#64748b" font-size="9.5" font-family="monospace" text-anchor="middle">${usd(t)}</text>`; }).join('');
    const dots = D.peers.filter((p) => !cSet.has(p.s)).map((p) => `<circle cx="${f1(sx(p.t))}" cy="${f1(sy(p.m))}" r="2.5" fill="rgba(148,163,184,.44)"/>`).join('');
    const cmps = row.comps.map((c, i) => { const cx = sx(c.tvl_usd), cy = sy(c.mcap_usd), lf = i % 2 === 1 && cx > pL + 75; return `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="4.2" fill="#10b981" stroke="#0a0d12" stroke-width="1.2"/><text x="${f1(lf ? cx - 6 : cx + 6)}" y="${f1(cy + (i < 2 ? -5 : 10))}" fill="#6ee7b7" font-size="9" text-anchor="${lf ? 'end' : 'start'}">${esc(c.name.slice(0, 14))}</text>`; }).join('');
    return `<svg class="svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Huber size curve vs peers">${gY}${gX}
      <text x="${(pL + W - pR) / 2}" y="${H - 2}" fill="#94a3b8" font-size="9.5" text-anchor="middle">Protocol TVL (log scale)</text>
      <text x="11" y="${(pT + H - pB) / 2}" fill="#94a3b8" font-size="9.5" text-anchor="middle" transform="rotate(-90 11 ${(pT + H - pB) / 2})">Market Cap / Implied</text>
      <polygon points="${bH.concat(bL).join(' ')}" fill="rgba(56,189,248,.08)"/><polyline points="${stP.join(' ')}" fill="none" stroke="rgba(244,63,94,.52)" stroke-width="1.3" stroke-dasharray="4,4"/><polyline points="${cv.join(' ')}" fill="none" stroke="#38bdf8" stroke-width="2"/>${dots}${cmps}
      <line x1="${f1(px)}" y1="${f1(pyH)}" x2="${f1(px)}" y2="${f1(pyL)}" stroke="#f59e0b" stroke-width="2" opacity=".88"/><circle cx="${f1(px)}" cy="${f1(py)}" r="5.8" fill="#f59e0b" stroke="#0a0d12" stroke-width="1.8"/>
      <rect x="${f1(lx0)}" y="${f1(ly0)}" width="${lW.toFixed(0)}" height="18" rx="4" fill="rgba(10,13,18,.92)" stroke="rgba(245,158,11,.55)"/><text x="${f1(lx0 + 7)}" y="${f1(ly0 + 12.5)}" fill="#fde68a" font-size="10.5" font-weight="700">${esc(lbl)}</text>
      <g transform="translate(${pL + 8},${pT + 2})"><rect width="322" height="17" rx="4" fill="rgba(10,13,18,.84)" stroke="rgba(148,163,184,.18)"/>
        <line x1="8" y1="8.5" x2="20" y2="8.5" stroke="#38bdf8" stroke-width="2"/><text x="25" y="12" fill="#cbd5e1" font-size="9">Huber curve (TVL^${coef.beta_tvl.toFixed(2)})</text>
        <line x1="135" y1="8.5" x2="147" y2="8.5" stroke="#f43f5e" stroke-width="1.4" stroke-dasharray="3,2"/><text x="152" y="12" fill="#fda4af" font-size="9">Starter 0.25&times;</text>
        <circle cx="230" cy="8.5" r="3.2" fill="#10b981"/><text x="238" y="12" fill="#6ee7b7" font-size="9">Nearest peers</text></g></svg>`;
  }

  function renderDetail() {
    const row = bySlug.get(st.slug) || D.rows[0], idx = D.rows.findIndex((r) => r.slug === row.slug);
    const prev = D.rows[(idx - 1 + D.rows.length) % D.rows.length], next = D.rows[(idx + 1) % D.rows.length];
    const calc = M.sandboxRescore(row, st.knobs), f = calc.farm, mxB = Math.max(f.gross_usd, f.total_cost_usd, 10);
    const kpi = (k, v, s) => `<div class="subcard kpi"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
    const ac = (k, v, s, c) => `<div class="subcard ac ${c || ''}"><div class="ak">${k}</div><div class="av">${v}</div><div class="as">${s}</div></div>`;
    const sl = (l, v, k, mn, mx, sp) => `<label class="slr"><span class="sll">${l} <strong>${v}</strong></span><input type="range" data-k="${k}" min="${mn}" max="${mx}" step="${sp}" value="${st.knobs[k]}"></label>`;
    const wf = (l, v, c, t, cl) => `<div class="wfl"><span>${l}</span><div class="trk"><div class="wff" style="width:${Math.min(100, (100 * v) / mxB).toFixed(1)}%;background:var(${c})"></div></div><span class="num ${cl || ''}">${t}</span></div>`;
    const head = `<section class="fx jb g12 box dhd"><div><div class="fx g6" style="margin-bottom:3px"><button class="btn" data-tab="board">&larr; Board</button><button class="btn" data-open="${esc(prev.slug)}">&lsaquo; #${prev.rank}</button><button class="btn" data-open="${esc(next.slug)}">#${next.rank} &rsaquo;</button><span class="pl ${row.is_watchlist ? 'wl' : 'er'}">${row.is_watchlist ? 'Watchlist Core' : 'Early Pre-Token'}</span><span class="tag">${esc(row.category || 'DeFi')}</span></div><h2>${esc(row.name)} <span class="mono dim" style="font-size:12.5px">Rank #${row.rank} [${row.rank_lo}–${row.rank_hi}]</span></h2><div class="fx g10 fw dmt"><span>TVL <strong class="mono">${usd(row.tvl_usd)}</strong></span><span>7d <strong class="mono ${row.change_7d >= 0 ? 'pos' : 'neg'}">${pct(row.change_7d)}</strong></span><span>Age <strong class="mono">${row.age_days == null ? 'OG' : row.age_days + 'd (' + esc(row.listed_at) + ')'}</strong></span><span>Chains <strong>${esc(row.chains.slice(0, 5).join(', '))}${row.chains.length > 5 ? ' +' + (row.chains.length - 5) : ''}</strong></span></div></div><div class="fx g10">${kpi('Implied Value', usd(calc.implied_value_usd), '60% CI ' + usd(row.p20_usd) + '–' + usd(row.p80_usd))}${kpi('Launch Odds', '<span class="cy">' + Math.round(row.launch_odds * 100) + '%</span>', 'EV ' + usd(Math.round(calc.implied_value_usd * row.launch_odds)))}${kpi('Farm Verdict', '<span class="pl ' + vCls(f.verdict) + '" style="font-size:11.5px">' + f.verdict + '</span>', sUsd(f.net_per_hour) + '/h · ' + sUsd(f.net_usd) + ' net')}</div></section>`;
    const left = pnl('Empirical Size Curve vs ' + D.peers.length + ' Clean Peers', 'Huber IRLS fit', renderCurveSvg(row, calc.implied_value_usd) + `<div class="ar">${ac('$50M Anchor', usd(row.attr.anchor_usd), 'Intercept')}${ac('TVL Scale', row.attr.tvl_mult.toFixed(2) + '&times;', '&beta;=' + D.coefficients.beta_tvl)}${ac('Chain Focus', row.attr.chain_mult.toFixed(2) + '&times;', row.chains.length + ' ch')}${ac('Sector Peer', row.attr.cat_mult.toFixed(2) + '&times;', 'n=' + row.attr.cat_peers)}${ac('Implied Value', usd(calc.implied_value_usd), calc.mult === 1 ? 'Model p50' : 'Sandbox ' + calc.mult + '×', 'fn')}</div>`)
      + pnl('Nearest Live-Token Comparables', 'Actual market caps', mtbl([['Peer'], ['Sector'], ['TVL', 1], ['MCap', 1], ['Ratio', 1]], row.comps.map((c) => `<tr><td><strong>${esc(c.name)}</strong></td><td class="dim">${esc(c.category || 'DeFi')}</td><td class="num">${usd(c.tvl_usd)}</td><td class="num pos">${usd(c.mcap_usd)}</td><td class="num">${c.ratio.toFixed(2)}&times;</td></tr>`).join('')))
      + `<section class="box pnl"><div class="fx jb g8 ph"><h3>Interactive Model &amp; Farm Sandbox</h3><button class="btn" id="sb-r">Reset</button></div><div class="sbg">${sl('Capital', '$' + st.knobs.capital.toLocaleString('en-US'), 'capital', 500, 15000, 500)}${sl('FDV Pool', st.knobs.poolPct + '%', 'poolPct', 2, 12, 1)}${sl('7d Growth', (st.knobs.growthTilt >= 0 ? '+' : '') + st.knobs.growthTilt.toFixed(1), 'growthTilt', -1, 1, 0.2)}${sl('Maturity', (st.knobs.maturityTilt >= 0 ? '+' : '') + st.knobs.maturityTilt.toFixed(1), 'maturityTilt', -1, 1, 0.2)}</div></section>`;
    const right = pnl('Pro-Rata Farm Economics (' + usd(f.capital_usd) + ' &middot; ' + f.hold_days + 'd)', esc(f.chain) + ' &middot; ' + esc(f.gas_tier),
        `<div class="eg">${ac('Gross Drop EV', '<span class="pos">' + usd(f.gross_usd) + '</span>', f.pool_pct + '% FDV × ' + Math.round(row.launch_odds * 100) + '%')}${ac('All-In Cost', '<span class="neg">-' + usd(f.total_cost_usd) + '</span>', 'Gas $' + f.gas_usd + ' + opp')}${ac('Net Profit EV', '<span class="' + (f.net_usd >= 0 ? 'pos' : 'neg') + '">' + sUsd(f.net_usd) + '</span>', f.hold_days + 'd hold')}${ac('Net Hourly', '<span class="' + (f.net_per_hour >= 25 ? 'pos' : f.net_per_hour < 0 ? 'neg' : '') + '">' + sUsd(f.net_per_hour) + '/h</span>', f.active_hours + 'h effort')}</div><div class="subcard wfb">${wf('Gross Expected Drop', f.gross_usd, '--em', '+$' + f.gross_usd.toFixed(0), 'pos')}${wf('Gas (' + f.weeks + 'w + exit)', f.gas_usd, '--am', '-$' + f.gas_usd.toFixed(1))}${wf('Spread + 4.5% Opp.', f.slippage_usd + f.opp_cost_usd, '--ro', '-$' + (f.slippage_usd + f.opp_cost_usd).toFixed(1))}</div><p class="rat"><strong>Verdict (${f.verdict}):</strong> ${esc(f.rationale)}</p>`)
      + pnl('Concrete Farm Plan (5 Costed Steps)', 'Chain, sector, TVL &amp; age', `<div class="stl">${f.steps.map((s, i) => `<div class="subcard sti"><div class="stn">${i + 1}</div><div><div class="stb"><strong>${esc(s.title)}:</strong> ${esc(s.text)}</div><div class="fx g5 fw" style="margin-top:3px"><span class="sbd c">Cost: ${esc(s.cost)}</span><span class="sbd t">Time: ${esc(s.time)}</span></div></div></div>`).join('')}</div>`);
    return head + `<div class="dg"><div>${left}</div><div>${right}</div></div>`;
  }

  const liveHtml = (n, full) => D.live.slice(0, n).map((p) => `<tr><td><strong>${esc(p.name)}</strong>${full ? '' : ' <span class="mono dim">' + esc(p.symbol || '') + '</span>'}</td>${full ? `<td class="mono cy">${esc(p.symbol || '—')}</td>` : ''}<td class="dim">${esc(p.category || 'DeFi')}</td>${full ? `<td class="dim">${esc(p.chains.join(', '))}</td>` : ''}<td class="num">${usd(p.tvl_usd)}</td><td class="num pos">${usd(p.mcap_usd)}</td>${full ? `<td class="num">${p.mcap_usd ? (p.mcap_usd / p.tvl_usd).toFixed(2) + '&times;' : '—'}</td>` : ''}<td><span class="pl ${p.in_fit ? 'kp' : 'bs'}">${p.in_fit ? 'Peer Fit' : 'Market'}</span></td></tr>`).join('');

  function renderAudit() {
    const val = D.validation, o = val.odds;
    return `<div class="ag">
      ${pnl('Two-Gate Held-Out Valuation Ablation (n=' + val.peer_count + ' Clean Peers)', 'Kept only if beating prior step on BOTH 10-Fold CV &amp; Walk-Forward (' + esc(val.wf_split_date) + ')',
        mtbl([['Model Specification'], ['Gate'], ['10-Fold CV', 1], ['Walk-Fwd', 1], ['Finding']], val.ablation.map((a) => `<tr class="${a.id === 'cat' ? 'hl' : ''}"><td><strong>${esc(a.label)}</strong></td><td><span class="pl ${a.status === 'kept' ? 'kp' : a.status === 'rejected' ? 'rj' : 'bs'}">${esc(a.status)}</span></td><td class="num">${a.cv_med.toFixed(2)}&times;</td><td class="num">${a.wf_med.toFixed(2)}&times;</td><td class="dim">${esc(a.note)}</td></tr>`).join('')))}
      ${pnl('Peer Launch-Odds Model (n=' + o.universe_n + ' Clean)', 'CV AUC ' + o.cv_auc.toFixed(3) + ' &middot; WF AUC ' + o.wf_auc.toFixed(3) + ' &middot; Brier ' + o.cv_brier.toFixed(3),
        `<p class="rat">Calibrated Ridge-Logit using TVL, age + OG cohort, 7d velocity, chains, and shrunk sector/chain rates.</p>` + o.cat_rates.slice(0, 9).map((c) => `<div class="rr"><span>${esc(c.category)}</span><div class="trk"><div class="rf" style="width:${c.live_pct}%"></div></div><span class="num">${c.live_pct}% <span class="dim">(${c.total})</span></span></div>`).join(''))}
    </div><div class="ab">
      ${pnl('Separated Live-Token Peers (' + D.ledger.live + ' Total)', 'Market-priced; never ranked pre-token', mtbl([['Protocol'], ['Sector'], ['TVL', 1], ['Actual MCap', 1], ['Role']], liveHtml(10, false)))}
      ${pnl('Excluded Pre-Token Audit (' + D.ledger.parent_excluded + ' Parent + ' + D.ledger.structural_excluded + ' Structural)', 'Zero wrappers, CEX, or parent sub-protocols ranked', mtbl([['Excluded Protocol'], ['Sector'], ['TVL', 1], ['Audit Reason']], D.excluded.map((e) => `<tr><td><strong>${esc(e.name)}</strong></td><td class="dim">${esc(e.category || '—')}</td><td class="num">${usd(e.tvl_usd)}</td><td class="dim">${esc(e.reason)}</td></tr>`).join('')))}
    </div>`;
  }

  function render() {
    const body = st.view === 'board' ? renderBoard() : st.view === 'detail' ? renderDetail() : st.view === 'live' ? pnl('Live-Token Protocols — Separated (' + D.ledger.live + ')', D.ledger.live_clean_mcap + ' peers fit curve', mtbl([['Protocol'], ['Sym'], ['Sector'], ['Chains'], ['TVL', 1], ['MCap', 1], ['Ratio', 1], ['Role']], liveHtml(20, true))) : renderAudit();
    root.innerHTML = renderHeader() + '<main>' + body + '</main><footer class="fx jb g8 fw ft"><span>Meridian Pre-Token Radar (' + esc(D.model_version) + ') &middot; Single-source model in dashboard/model.js</span><span>Peer medians (' + D.coefficients.bootstrap_runs + ' bootstraps); DefiLlama records no token, never proof none exists.</span></footer>';
    root.setAttribute('aria-busy', 'false');
    const on = (sel, ev, fn) => root.querySelectorAll(sel).forEach((el) => el.addEventListener(ev, fn));
    on('[data-tab]', 'click', (e) => { st.view = e.currentTarget.getAttribute('data-tab'); render(); });
    on('[data-lane]', 'click', (e) => { const l = e.currentTarget.getAttribute('data-lane'); st.view = 'board'; st.lane = st.lane === l ? 'all' : l; st.page = 1; render(); });
    on('[data-open]', 'click', (e) => { st.slug = e.currentTarget.getAttribute('data-open'); st.view = 'detail'; render(); });
    on('[data-sort]', 'click', (e) => { const k = e.currentTarget.getAttribute('data-sort'); if (st.sort === k) st.dir = st.dir === 'asc' ? 'desc' : 'asc'; else { st.sort = k; st.dir = k === 'rank' ? 'asc' : 'desc'; } st.page = 1; render(); });
    on('[data-v]', 'click', (e) => { st.verdict = e.currentTarget.getAttribute('data-v'); st.page = 1; render(); });
    on('[data-k]', 'input', (e) => { st.knobs[e.currentTarget.getAttribute('data-k')] = Number(e.currentTarget.value); render(); });
    const qI = document.getElementById('f-q'); if (qI) qI.addEventListener('input', (e) => { st.q = e.target.value; st.page = 1; render(); const n = document.getElementById('f-q'); if (n) { n.focus(); n.setSelectionRange(st.q.length, st.q.length); } });
    [['f-l', 'lane'], ['f-c', 'cat'], ['f-h', 'chain'], ['f-s', 'sort']].forEach(([id, k]) => { const el = document.getElementById(id); if (el) el.addEventListener('change', (e) => { st[k] = e.target.value; if (k === 'sort') st.dir = e.target.value === 'rank' ? 'asc' : 'desc'; st.page = 1; render(); }); });
    const cl = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    cl('f-rst', () => { Object.assign(st, { lane: 'all', verdict: 'all', cat: 'all', chain: 'all', q: '', sort: 'rank', dir: 'asc', page: 1 }); render(); });
    cl('pg-p', () => { if (st.page > 1) { st.page--; render(); } });
    cl('pg-n', () => { st.page++; render(); });
    cl('sb-r', () => { st.knobs = Object.assign({}, M.DEFAULT_FARM); render(); });
  }
  render();
})();
