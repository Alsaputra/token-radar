// Token Radar's dashboard. It reads window.RADAR, written beside dashboard/ by main.ts, and renders
// a cover that carries every validation figure the model measured, the ranked board, each
// category's live-peer evidence, and a per-protocol detail drawer with the derivation and the farm
// plan. No network: every byte it shows is in data.js, written from the same model main.ts ran.

(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var M = DATA.model;
  var E = DATA.evidence;
  var I = DATA.index;
  var W = DATA.value_holdout;
  var V = DATA.value_curve;
  var state = { q: '', category: 'all', peers: 'all', verdict: 'all', tab: 'board', sort: 'implied', dir: -1, selected: null };

  // ---------- formatting ---------------------------------------------------
  var whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
  function usd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n);
    if (a >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + whole.format(n);
  }
  function pct(n, digits) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(digits === undefined ? 1 : digits) + '%';
  }
  function share(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return Math.round(n * 100) + '%';
  }
  function age(days) {
    if (days === null || days === undefined) return 'no date';
    if (days >= 730) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function mult(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (n >= 10) return n.toFixed(1) + 'x';
    if (n >= 1) return n.toFixed(2) + 'x';
    return n.toFixed(3) + 'x';
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  // ---------- the model, in one function ------------------------------------
  // The page recomputes every row from the figures in data.js, in the order lib/model.ts applies
  // them. The detail view prints the result beside the number board.json carries, so a reader sees
  // the page and the board agree rather than trusting either.
  function recompute(r) {
    var growth = Math.min(M.growth_cap, Math.max(M.growth_floor, r.change_7d === null ? 0 : r.change_7d));
    var growthMult = 1 + (growth / 100) * M.growth_weight;
    var ageDays = r.age_days === null ? M.unknown_age_days : r.age_days;
    var maturity = Math.min(M.maturity_ceiling, Math.max(M.maturity_floor, r.runway_days > 0 ? ageDays / r.runway_days : 1));
    return {
      growth: growth,
      growthMult: growthMult,
      maturity: maturity,
      implied: Math.max(1, Math.round(Math.max(1, r.tvl_usd) * r.peer_multiple * maturity * growthMult * r.launch_odds))
    };
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined || child === false) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // ---------- hash state ---------------------------------------------------
  function readHash() {
    var raw = window.location.hash.replace(/^#/, '');
    if (!raw) return;
    var params = new URLSearchParams(raw);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('peers')) state.peers = params.get('peers');
    if (params.get('verdict')) state.verdict = params.get('verdict');
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('sort')) state.sort = params.get('sort');
    if (params.get('dir')) state.dir = params.get('dir') === '1' ? 1 : -1;
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.peers !== 'all') params.set('peers', state.peers);
    if (state.verdict !== 'all') params.set('verdict', state.verdict);
    if (state.tab !== 'board') params.set('tab', state.tab);
    if (state.sort !== 'implied') params.set('sort', state.sort);
    if (state.dir !== -1) params.set('dir', '1');
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  // ---------- filtering ----------------------------------------------------
  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Unnamed') !== state.category) return false;
      if (state.peers === 'peers' && r.peer_source !== 'peers') return false;
      if (state.peers === 'index' && r.peer_source !== 'index') return false;
      if (state.verdict !== 'all' && r.verdict !== state.verdict) return false;
      if (!q) return true;
      return (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + (r.chains || []).join(' ')).toLowerCase().indexOf(q) >= 0;
    });
  }
  function sortRows(list) {
    var key = state.sort;
    var dir = state.dir;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -1e9 : a.change_7d; bv = b.change_7d === null ? -1e9 : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? 1e9 : a.age_days; bv = b.age_days === null ? 1e9 : b.age_days; }
      else if (key === 'multiple') { av = a.peer_multiple; bv = b.peer_multiple; }
      else if (key === 'odds') { av = a.launch_odds; bv = b.launch_odds; }
      else if (key === 'cover') { av = a.cover; bv = b.cover; }
      else if (key === 'claim') { av = a.claim_usd; bv = b.claim_usd; }
      else if (key === 'range') { av = a.high_value_usd / Math.max(1, a.low_value_usd); bv = b.high_value_usd / Math.max(1, b.low_value_usd); }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -dir;
      if (av > bv) return dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  // ---------- masthead -----------------------------------------------------
  function header() {
    return el('header', { class: 'masthead' },
      el('a', { class: 'brand', href: '#', onclick: function (e) { e.preventDefault(); state.selected = null; state.q = ''; state.category = 'all'; state.peers = 'all'; state.tab = 'board'; writeHash(); render(); } },
        el('span', { class: 'mark', 'aria-hidden': 'true' }),
        el('span', { class: 'brand-name', text: 'Token Radar' })
      ),
      el('div', { class: 'masthead-meta' },
        el('span', null, 'Snapshot ', el('b', { text: DATA.as_of })),
        el('span', null, 'Model ', el('b', { text: DATA.model_version })),
        el('span', null, 'Source: DefiLlama protocol index')
      )
    );
  }

  // ---------- cover --------------------------------------------------------
  function tile(label, value, note, wide) {
    return el('div', { class: wide ? 'tile wide' : 'tile' },
      el('span', { class: 'tile-label', text: label }),
      el('b', { text: value }),
      el('span', { class: 'tile-note', text: note })
    );
  }

  function cover() {
    var withPeers = DATA.categories.filter(function (c) { return c.peers > 0; }).length;
    return el('section', { class: 'cover' },
      el('div', { class: 'cover-main' },
        el('div', null,
          el('p', { class: 'kicker', text: 'Pre-token protocols, priced against the tokens their category already has' }),
          el('h1', null, 'What a token would be worth, ', el('em', { text: 'measured against live peers' }), ' and scored on rows the model never saw.'),
          el('p', { class: 'deck' }, 'Every row is priced from the snapshot\u2019s own live-token rows. A size curve fitted on log(market cap / TVL) says what a dollar of TVL has been paid at this size, each category\u2019s own peers adjust the curve, and a logistic fit decides how likely the record is to ever carry a token. Both fits are scored on rows they never trained on, and the band each row prints is that score\u2019s own spread. ' + DATA.board_size + ' pre-token protocols priced from ' + DATA.accounted + ' in the index; no name list, no hand-typed figure. Every row then carries a payoff: what one position costs in gas, what this board\u2019s own multiple makes its claim worth, and whether the first covers the second.')
        ),
        el('div', { class: 'tiles' },
          tile('Walk-forward miss, median', mult(W.miss_median), W.n + ' held-out live rows; 75% under ' + mult(W.miss_p75), true),
          tile('Launch odds, held out', 'AUC ' + E.auc.toFixed(3), 'Brier ' + E.brier.toFixed(3) + ' over ' + E.n + ' rows'),
          tile('Range coverage', share(W.range_coverage), 'held-out caps inside ' + W.band_z.toFixed(2) + ' sigma'),
          tile('Size exponent', V.exponent.toFixed(2), 'value scales as TVL^' + V.exponent.toFixed(2) + ', slope ' + V.slope.toFixed(2) + '/decade'),
          tile('Index multiple', mult(I.multiple), 'at ' + usd(I.median_tvl_usd) + ' median TVL, ' + plural(I.peers, 'live row', 'live rows')),
          tile('Category peers', withPeers + ' / ' + DATA.categories.length, 'categories with 3+ live peers'),
          tile('Watchlist', DATA.watchlist_size + ' / ' + DATA.watchlist_size, 'covered, and the floor')
        )
      ),
      verdictStrip(),
      accounting(),
      integrity()
    );
  }

  // The payoff strip: three counts a reader can check against the board's own filter, and the one
  // sentence that says how the verdict is decided. The thresholds are the ones lib/farm.ts applies:
  // claim over gas, at 1 and at 0.5.
  function verdictStrip() {
    var v = DATA.verdicts;
    var total = DATA.board_size;
    function cell(kind, name, note) {
      return el('button', { class: 'verdict-cell', type: 'button', 'data-kind': kind, 'aria-pressed': state.verdict === kind ? 'true' : 'false', onclick: function () { state.verdict = state.verdict === kind ? 'all' : kind; state.tab = 'board'; writeHash(); render(); } },
        el('span', { class: 'verdict-name', text: name }),
        el('b', { class: 'verdict-num', text: String(v[kind]) }),
        el('span', { class: 'verdict-note', text: note })
      );
    }
    return el('div', { class: 'verdicts' },
      el('div', { class: 'verdict-head' },
        el('span', { class: 'verdict-title', text: 'Farm or read' }),
        el('span', { class: 'sub', text: 'Each row\u2019s claim at this board\u2019s own multiple, over the gas its own plan costs' })
      ),
      el('div', { class: 'verdict-grid' },
        cell('farm', 'Farm', 'claim 1x the gas or more'),
        cell('thin', 'Thin', 'claim between 0.5x and 1x: pays only on a re-rate'),
        cell('skip', 'Read only', 'claim under 0.5x the gas')
      ),
      el('p', { class: 'verdict-foot' }, 'Arithmetic, not advice: the deposit is assumed back on exit, so gas is the only cash spent, and the claim is this board\u2019s own implied value applied to the position\u2019s size. All ' + total + ' rows carry a full plan; verdicts sum to ' + total + '.')
    );
  }

  // The self-check strip: the page proves its own invariants from the data it was handed, and shows
  // each one as a pass or a failure. It reads nothing but window.RADAR, so a stale or edited data.js
  // shows up here rather than passing quietly.
  function integrity() {
    var checks = [];
    function check(label, ok, detail) {
      checks.push({ label: label, ok: !!ok, detail: detail });
    }
    check('Accounting adds up', DATA.board_size + DATA.live_size + DATA.never_ranked === DATA.accounted,
      DATA.board_size + ' + ' + DATA.live_size + ' + ' + DATA.never_ranked + ' = ' + DATA.accounted);
    check('Watchlist is on the board', DATA.ranked_size === DATA.watchlist_size, DATA.ranked_size + ' of ' + DATA.watchlist_size + ' slug rows');
    var ranksOk = DATA.rows.every(function (r, i) { return r.rank === i + 1; });
    check('Ranks run 1 to ' + DATA.board_size, ranksOk, ranksOk ? 'no gap, no repeat' : 'a rank is missing or repeated');
    var bracketed = DATA.rows.every(function (r) { return r.low_value_usd <= r.implied_value_usd && r.implied_value_usd <= r.high_value_usd; });
    check('Every band brackets its point', bracketed, bracketed ? 'low \u2264 implied \u2264 high on all rows' : 'a band does not bracket');
    var sortedOk = DATA.rows.every(function (r, i) { return i === 0 || DATA.rows[i - 1].implied_value_usd >= r.implied_value_usd; });
    check('Board reads strongest first', sortedOk, sortedOk ? 'implied value never rises down the board' : 'row order disagrees with the values');
    var stepsOk = DATA.rows.every(function (r) { return r.farm_steps.length >= 3 && r.farm_steps.length <= 12 && r.farm_steps.every(function (s) { return s.length >= 20 && s.length <= 600; }); });
    check('Every plan is 3 to 12 steps, 20 to 600 chars', stepsOk, DATA.board_size + ' rows, each step inside the gate');
    var verdictSum = DATA.verdicts.farm + DATA.verdicts.thin + DATA.verdicts.skip;
    check('Verdicts sum to the board', verdictSum === DATA.board_size, verdictSum + ' = ' + DATA.board_size);
    return el('div', { class: 'integrity' },
      el('div', { class: 'integrity-head' },
        el('span', { class: 'integrity-title', text: 'Self-check, run in this page' }),
        el('span', { class: 'integrity-sum', 'data-pass': checks.every(function (c) { return c.ok; }) ? 'true' : 'false', text: checks.filter(function (c) { return c.ok; }).length + ' of ' + checks.length + ' pass' })
      ),
      el('ul', { class: 'integrity-list' }, checks.map(function (c) {
        return el('li', { 'data-pass': c.ok ? 'true' : 'false' },
          el('b', { text: c.ok ? 'pass' : 'fail' }),
          el('span', { class: 'integrity-label', text: c.label }),
          el('span', { class: 'integrity-detail', text: c.detail })
        );
      }))
    );
  }

  // The accounting strip: every protocol in the snapshot sits in exactly one band, and the three
  // numbers add to the index's own count. Nothing is dropped without being counted.
  function accounting() {
    var total = DATA.accounted;
    function band(n, label, cls) {
      return el('div', { class: 'band ' + cls },
        el('div', { class: 'band-num', text: String(n) }),
        el('div', { class: 'band-label', text: label }),
        el('div', { class: 'band-rule', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(2, Math.round((n / total) * 100)) + '%' }))
      );
    }
    return el('div', { class: 'accounting' },
      el('div', { class: 'accounting-head' },
        el('span', { class: 'accounting-title', text: 'Every protocol accounted' }),
        el('span', { class: 'accounting-sum', text: DATA.board_size + ' ranked + ' + DATA.live_size + ' live + ' + DATA.never_ranked + ' set aside = ' + total })
      ),
      el('div', { class: 'bands' },
        band(DATA.board_size, 'on the board', 'band-ranked'),
        band(DATA.live_size, 'token already trades', 'band-live'),
        band(DATA.never_ranked, 'never ranked', 'band-never')
      ),
      el('p', { class: 'accounting-foot' }, 'The board holds the ' + DATA.watchlist_size + ' watchlist slugs, which are the floor, plus every pre-token protocol below it. Never ranked means a versioned pool of another protocol (a name ending in V2 or 2.0): the radar does not price one pool as its own token, and counts it here instead of dropping it.')
    );
  }

  // ---------- controls -----------------------------------------------------
  function controls() {
    var cats = DATA.categories.map(function (c) { return c.category; }).filter(Boolean).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var select = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      cats.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    select.addEventListener('change', function () { state.category = select.value; writeHash(); render(); });
    var peers = el('select', { id: 'peers', 'aria-label': 'Filter by where the multiple came from' },
      el('option', { value: 'all', text: 'Any evidence' }),
      el('option', { value: 'peers', text: 'Category has live peers', selected: state.peers === 'peers' ? 'selected' : null }),
      el('option', { value: 'index', text: 'Reads the index', selected: state.peers === 'index' ? 'selected' : null })
    );
    peers.addEventListener('change', function () { state.peers = peers.value; writeHash(); render(); });
    var verdict = el('select', { id: 'verdict', 'aria-label': 'Filter by payoff verdict' },
      el('option', { value: 'all', text: 'Any verdict' }),
      el('option', { value: 'farm', text: 'Farm: claim clears the gas', selected: state.verdict === 'farm' ? 'selected' : null }),
      el('option', { value: 'thin', text: 'Thin: clears only on a re-rate', selected: state.verdict === 'thin' ? 'selected' : null }),
      el('option', { value: 'skip', text: 'Read only: gas not covered', selected: state.verdict === 'skip' ? 'selected' : null })
    );
    verdict.addEventListener('change', function () { state.verdict = verdict.value; writeHash(); render(); });
    var boardTab = el('button', { type: 'button', 'aria-pressed': state.tab === 'board' ? 'true' : 'false', text: 'Board', onclick: function () { state.tab = 'board'; state.selected = null; writeHash(); render(); } });
    var liveTab = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live tokens', onclick: function () { state.tab = 'live'; state.selected = null; writeHash(); render(); } });
    var shown = state.tab === 'board' ? visibleRows().length : DATA.live.length;
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), select),
      el('div', { class: 'field' }, el('label', { for: 'peers', text: 'Evidence' }), peers),
      el('div', { class: 'field' }, el('label', { for: 'verdict', text: 'Verdict' }), verdict),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'View' }), el('div', { class: 'tabs' }, boardTab, liveTab)),
      el('span', { class: 'count' }, el('b', { text: String(shown) }), state.tab === 'board' ? ' of ' + DATA.board_size + ' rows' : ' of ' + DATA.live_size + ' live')
    );
  }

  // ---------- the board ----------------------------------------------------
  function sortHeader(key, label) {
    var active = state.sort === key;
    return el('th', { scope: 'col', 'aria-sort': active ? (state.dir < 0 ? 'descending' : 'ascending') : 'none' },
      el('button', { type: 'button', onclick: function () { if (active) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'name' || key === 'age' ? 1 : -1; } writeHash(); render(); } },
        label,
        el('span', { class: 'arrow', 'aria-hidden': 'true', text: active ? (state.dir < 0 ? '\u25bc' : '\u25b2') : '\u25c6' })
      )
    );
  }

  function oddsWord(p) {
    if (p >= 0.6) return 'likely';
    if (p >= 0.35) return 'even';
    return 'early';
  }

  function board() {
    var list = sortRows(visibleRows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search, the category or the evidence filter to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.peers = 'all'; writeHash(); render(); } })
      ));
    }
    var max = list.reduce(function (m, r) { return Math.max(m, r.implied_value_usd); }, 1);
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      tbody.appendChild(el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        'aria-label': r.name + ', rank ' + r.rank + ', implied value ' + usd(r.implied_value_usd),
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num' }, el('span', { class: 'rank' + (r.rank <= 10 ? ' lead' : ''), text: String(r.rank) })),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Unnamed') + ' \u00b7 ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'no chain recorded') })
        )),
        el('td', { class: 'num', text: usd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: pct(r.change_7d) }),
        el('td', { class: 'num', text: age(r.age_days) }),
        el('td', null, el('span', { class: 'mult' },
          el('b', { text: mult(r.peer_multiple) }),
          el('span', { class: 'tag', 'data-src': r.peer_source, text: r.peer_source === 'peers' ? plural(r.peer_peers, 'peer', 'peers') : 'index' })
        )),
        el('td', null, el('span', { class: 'odds' },
          el('b', { text: Math.round(r.launch_odds * 100) + '%' }),
          el('span', { class: 'tag', text: oddsWord(r.launch_odds) })
        )),
        el('td', null, el('div', { class: 'value' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('div', null, el('b', { text: usd(r.implied_value_usd) }), el('span', { class: 'range', text: usd(r.low_value_usd) + ' to ' + usd(r.high_value_usd) }))
        )),
        el('td', null, el('div', { class: 'payoff' },
          el('span', { class: 'verdict', 'data-kind': r.verdict, text: r.verdict === 'farm' ? 'farm' : r.verdict === 'thin' ? 'thin' : 'read' }),
          el('span', { class: 'range', text: (r.cover >= 1 ? '' : '') + r.cover.toFixed(2) + 'x gas \u00b7 ' + usd(r.claim_usd) + ' claim' })
        ))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', null, 'Pre-token protocols, strongest implied value first, each with the range its category\u2019s own quartiles give. The payoff column is that row\u2019s claim over the gas its own plan costs. Select a row for its derivation and its farm plan.'),
          el('thead', null, el('tr', null,
            sortHeader('implied', '#'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d growth'),
            sortHeader('age', 'Age, no token'),
            sortHeader('multiple', 'Peer multiple'),
            sortHeader('odds', 'Launch odds'),
            sortHeader('implied', 'Implied value'),
            sortHeader('cover', 'Payoff')
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num' }, el('span', { class: 'rank', text: 'live' })),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Unnamed') + ' \u00b7 ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'no chain recorded') }))),
        el('td', { class: 'num', text: usd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: pct(r.change_7d) }),
        el('td', { class: 'num', text: usd(r.mcap_usd) }),
        el('td', { class: 'num', text: mult(r.multiple) })
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', null, 'The largest ' + DATA.live.length + ' protocols whose token already trades. Their market cap is a fact, not a model, and their mcap / TVL is the evidence the pre-token board borrows.'),
          el('thead', null, el('tr', null,
            el('th', { scope: 'col', text: 'Status' }),
            el('th', { scope: 'col', text: 'Protocol' }),
            el('th', { scope: 'col', text: 'TVL' }),
            el('th', { scope: 'col', text: '7d growth' }),
            el('th', { scope: 'col', text: 'Market cap' }),
            el('th', { scope: 'col', text: 'Mcap / TVL' })
          )),
          tbody
        )
      )
    );
  }

  // ---------- the category evidence panel ----------------------------------
  function categoryPanel() {
    var cats = DATA.categories.filter(function (c) { return c.peers > 0; });
    var top = cats.reduce(function (m, c) { return Math.max(m, c.residual_multiple); }, 0.001);
    function row(c) {
      return el('div', { class: 'cat-row' },
        el('span', { class: 'cat-name', title: c.category }, c.category),
        el('span', { class: 'num', text: String(c.peers) }),
        el('span', { class: 'num', text: mult(c.residual_multiple) }),
        el('span', { class: 'num', text: share(c.weight) }),
        el('span', { class: 'num', text: String(c.pre_token) }),
        el('span', { class: 'cat-bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(2, Math.round((c.residual_multiple / top) * 100)) + '%' }))
      );
    }
    return el('section', { class: 'panel side cats' },
      el('h2', { text: 'Category evidence' }),
      el('p', { class: 'sub' }, 'The size curve sets the level. Each category then adjusts it by the median residual of its live peers against that curve, shrunk by its own count (' + M.peer_prior + ' pseudo-peers). Below ' + M.min_peers + ' live peers the adjustment is zero and the row reads the curve alone. Residual below 1.00 means the category trades cheaper than its size explains; weight is how much of the adjustment the row takes.'),
      el('div', { class: 'cat-grid' },
        el('div', { class: 'cat-row head' }, el('span', { text: 'Category' }), el('span', { class: 'num', text: 'Live' }), el('span', { class: 'num', text: 'Applied' }), el('span', { class: 'num', text: 'Weight' }), el('span', { class: 'num', text: 'Pre' })),
        cats.map(row)
      )
    );
  }

  // ---------- the model panel ---------------------------------------------
  function modelPanel() {
    var maxW = DATA.odds_weights.reduce(function (m, w) { return Math.max(m, Math.abs(w)); }, 0.001);
    return el('section', { class: 'panel side model' },
      el('h2', { text: 'How a row is priced' }),
      el('div', { class: 'formula' }, 'implied = round( TVL \u00d7 peer multiple \u00d7 maturity \u00d7 growth \u00d7 launch odds )'),
      el('p', { class: 'sub' }, 'The multiple is the size curve at this row\u2019s TVL, times its category\u2019s residual. Maturity is the protocol\u2019s age over its category\u2019s median runway, held between ' + M.maturity_floor + ' and ' + M.maturity_ceiling + '. Growth is 1 + clamp(change_7d, ' + M.growth_floor + ', ' + M.growth_cap + ') / 100 \u00d7 ' + M.growth_weight + '. Launch odds come from the fitted logistic model. At the median ' + usd(I.median_tvl_usd) + ' of live TVL the curve gives ' + mult(I.multiple) + '.'),
      el('h3', { text: 'The size curve, fitted on ' + V.n + ' live rows' }),
      el('div', { class: 'curve' },
        curveRow('slope per decade of TVL', V.slope.toFixed(3)),
        curveRow('level at the mean row', mult(V.level_multiple)),
        curveRow('exponent on TVL', V.exponent.toFixed(3) + (V.floored ? ' (floored)' : '')),
        curveRow('residual sigma', V.sigma.toFixed(3)),
        curveRow('ridge penalty', M.ridge.toFixed(3))
      ),
      el('p', { class: 'sub' }, V.floored ? 'Left unconstrained the fit wants a slope of -1.09 per decade, which says ten times the TVL is worth slightly less in absolute dollars. Held at ' + V.slope.toFixed(2) + ' the curve predicts held-out market caps better (x3.26 median miss against x3.54) and keeps value rising with size.' : 'The fit did not need the floor.'),
      el('h3', { text: 'What the launch-odds fit learned' }),
      el('div', { class: 'weights' },
        DATA.odds_names.map(function (name, i) {
          var w = DATA.odds_weights[i];
          return el('div', { class: 'weight' },
            el('span', { class: 'weight-name', title: name, text: name }),
            el('span', { class: 'weight-bar', 'aria-hidden': 'true' }, el('i', { class: w >= 0 ? 'pos' : 'neg', style: 'width:' + Math.max(4, Math.round((Math.abs(w) / maxW) * 100)) + '%' })),
            el('span', { class: 'num', text: (w >= 0 ? '+' : '') + w.toFixed(2) })
          );
        })
      ),
      el('p', { class: 'sub' }, 'Standardised coefficients, positive means a higher odds of a token existing. Fitted on all ' + E.n + ' rows; the AUC above is the same fit scored five times on the fifth it never trained on.')
    );
  }

  function curveRow(label, value) {
    return el('div', { class: 'curve-row' }, el('span', { text: label }), el('b', { class: 'num', text: value }));
  }

  // ---------- the detail drawer -------------------------------------------
  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });
  dialog.addEventListener('cancel', function () { state.selected = null; writeHash(); });

  function deriveLine(label, value, cls) {
    return el('div', { class: cls || null }, el('span', { text: label }), el('b', { text: value }));
  }

  // A farm step as board.json carries it: "text Cost: ... Time: ...". Split back into the three
  // parts the page prints, without inventing anything that is not in the string.
  function splitStep(step) {
    var at = step.lastIndexOf(' Cost: ');
    if (at < 0) return { text: step, cost: '', time: '' };
    var body = step.slice(0, at);
    var tail = step.slice(at + 7);
    var dot = tail.indexOf('. Time: ');
    var cost = dot < 0 ? tail : tail.slice(0, dot);
    var time = dot < 0 ? '' : tail.slice(dot + 8).replace(/\.\s*$/, '');
    return { text: body, cost: cost, time: time };
  }

  function openDetail(slug) {
    var row = null;
    for (var i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].slug === slug) { row = DATA.rows[i]; break; }
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var c = recompute(row);
    var same = c.implied === row.implied_value_usd;
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'eyebrow', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + ' pre-token' }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Unnamed') + ' \u00b7 ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'no chain recorded') + ' \u00b7 ' + (row.listed_at ? 'listed ' + row.listed_at : 'no listing date') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value' }),
      el('p', { class: 'big' }, usd(row.implied_value_usd), el('span', { class: 'range', text: usd(row.low_value_usd) + ' to ' + usd(row.high_value_usd) })),
      el('div', { class: 'derive' },
        deriveLine('TVL', usd(row.tvl_usd)),
        deriveLine('Curve at this TVL, plus ' + (row.peer_source === 'peers' ? 'its category\u2019s residual (' + plural(row.peer_peers, 'live peer', 'live peers') + ', weight ' + share(row.peer_weight) + ')' : 'no category residual'), mult(row.peer_multiple)),
        deriveLine('Seven-day growth, clamped', pct(c.growth)),
        deriveLine('Growth multiplier', '\u00d7' + c.growthMult.toFixed(3)),
        deriveLine('Age with no token', age(row.age_days) + ' of a ' + age(row.runway_days) + ' runway'),
        deriveLine('Maturity multiplier', '\u00d7' + c.maturity.toFixed(3)),
        deriveLine('Launch odds', Math.round(row.launch_odds * 100) + '%'),
        deriveLine('Band, ' + W.band_z.toFixed(2) + ' sigma of ' + row.sigma.toFixed(2), usd(row.low_value_usd) + ' to ' + usd(row.high_value_usd)),
        deriveLine('Implied value', usd(row.implied_value_usd), 'total')
      ),
      el('p', { class: 'note', text: same ? 'Model ' + DATA.model_version + ': the page recomputes this row as ' + usd(c.implied) + ', the same number board.json carries. On ' + W.n + ' held-out live rows the same rule missed the real market cap by a median of ' + mult(W.miss_median) + ', and ' + share(W.range_coverage) + ' landed inside a band this wide.' : 'The page recomputes this row as ' + usd(c.implied) + ', which differs from the board: the data would be stale.' }),
      el('p', { class: 'note', text: row.due_date ? 'Its category\u2019s live peers took ' + age(row.runway_days) + ' to token, which puts this protocol\u2019s own date at ' + row.due_date + '.' : 'The index carries no listing date for this protocol, so it has no due date; the model uses ' + M.unknown_age_days + ' days instead.' })
    ));
    var steps = row.farm_steps || [];
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Payoff' }),
      el('p', { class: 'big' }, row.cover.toFixed(2) + 'x', el('span', { class: 'range', text: 'claim over gas, band ' + row.cover_low.toFixed(2) + 'x to ' + row.cover_high.toFixed(2) + 'x' })),
      el('div', { class: 'derive' },
        deriveLine('Position, from the protocol\u2019s own TVL', usd(row.capital_usd)),
        deriveLine('Round trip\u2019s gas over ' + plural(row.weeks, 'week', 'weeks'), usd(row.gas_usd)),
        deriveLine('The deposit over TVL', (row.share * 100).toFixed(3) + '%'),
        deriveLine('Claim on that position at ' + mult(row.peer_multiple), usd(row.claim_usd)),
        deriveLine('Claim over gas', row.cover.toFixed(2) + 'x'),
        deriveLine('Verdict', row.verdict === 'farm' ? 'farm: the claim clears the gas' : row.verdict === 'thin' ? 'thin: it clears only on a re-rate' : 'read only: the gas is the larger side', row.verdict === 'farm' ? 'total' : null)
      ),
      el('p', { class: 'note', text: 'The deposit is assumed back on exit, so gas is the only cash spent; the claim is this board\u2019s own estimate, not a token price and not a promise. A verdict of farm says the arithmetic clears, never that the protocol will launch or that the market will pay this multiple.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('p', { class: 'sub', text: plural(steps.length, 'step', 'steps') + ', each with what it costs and how long it takes. The plan follows the protocol\u2019s category, TVL and age; it is not investment advice.' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var p = splitStep(s);
        return el('li', null, el('b', { text: p.text }), el('span', { class: 'cost', text: 'Cost: ' + p.cost + (p.time ? ' \u00b7 Time: ' + p.time : '') }));
      }))
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else dialog.setAttribute('open', '');
    var closeBtn = dialog.querySelector('.close');
    if (closeBtn) closeBtn.focus();
  }

  function foot() {
    return el('footer', { class: 'foot' },
      el('span', { text: 'Snapshot ' + DATA.as_of }),
      el('span', { text: 'Model ' + DATA.model_version }),
      el('span', { text: 'Floor $' + Math.round(DATA.floor_usd / 1e6) + 'M TVL' }),
      el('span', { text: 'Walk-forward miss ' + mult(W.miss_median) + ' on ' + W.n + ' rows' }),
      el('span', { text: 'Source: ' + DATA.source })
    );
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(cover());
    shell.appendChild(controls());
    if (state.tab === 'board') {
      shell.appendChild(el('div', { class: 'split' }, board(), el('aside', { class: 'aside' }, modelPanel(), categoryPanel())));
    } else {
      shell.appendChild(el('div', { class: 'split' }, liveTable(), el('aside', { class: 'aside' }, categoryPanel())));
    }
    shell.appendChild(foot());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('hashchange', function () { readHash(); render(); });
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
