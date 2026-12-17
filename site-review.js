/* Site Review section on the Sites page (Peter & Brad, Dec 2026).
   One source of truth: Supabase tables site_review_board / _scores / _overrides / _criteria / _decisions / _audit (members only, RLS).
   Screening values are read-only; member changes are stored as overrides next to "screen said X". Last write wins. */
(function () {
  'use strict';
  var P = window.__portal;
  if (!P) return;
  var sb = P.sb, S = P.S;
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  var MAPS = { sync: 'San Diego', oc: 'Orange County', bay: 'Bay Area', cc: 'Contra Costa', riverside: 'Riverside' };
  var MAPBASE = 'https://peterefritz-lab.github.io/sd-site-map/';
  var SR = S.sr = { loaded: false, loading: false, err: '', rows: {}, scores: {}, ovr: {}, crit: [], dec: [], audit: {},
    market: 'SD', q: '', city: '', call: '', excl: false, view: 'board', page: 1, size: 50, sort: 'rank', open: {}, tab: 'board', status: '' };
  var SD_CRIT = ['zoning', 'min_density', 'sb79', 'mobilehome', 'urban_infill', 'lot_size', 'he_lower', 'existing_housing', 'farmland', 'wetlands', 'fire', 'hazardous', 'fault', 'flood_sfha', 'floodway', 'nccp', 'habitat', 'easement', 'historic', 'water', 'sewer', 'coastal', 'remnant', 'site_check', 'manual_history', 'airport'];
  var CN = { P: 'PASS', F: 'FLAG', X: 'FAIL', N: 'NOT CHECKED' };
  var CALLS = ['Keep', 'Dig', 'Kill'];

  async function all(table, order) {
    var out = [], i = 0, step = 1000;
    for (;;) {
      var q = sb.from(table).select('*'); if (order) q = q.order(order);
      var r = await q.range(i, i + step - 1);
      if (r.error) throw r.error;
      out = out.concat(r.data || []);
      if (!r.data || r.data.length < step) break;
      i += step;
    }
    return out;
  }
  async function load(force) {
    if (SR.loading || (SR.loaded && !force)) return;
    SR.loading = true;
    try {
      var r = await Promise.all([all('site_review_board', 'site_id'), all('site_review_scores'), all('site_review_overrides'), all('site_review_criteria', 'pos'), all('site_review_decisions', 'pos')]);
      SR.rows = {}; r[0].forEach(function (x) { SR.rows[x.site_id] = x; });
      SR.scores = {}; r[1].forEach(function (x) { (SR.scores[x.site_id] = SR.scores[x.site_id] || {})[x.member] = x.score; });
      SR.ovr = {}; r[2].forEach(function (x) { (SR.ovr[x.site_id] = SR.ovr[x.site_id] || {})[x.field] = x; });
      SR.crit = r[3]; SR.dec = r[4];
      SR.loaded = true; SR.err = '';
      subscribe();
    } catch (e) { SR.err = (e && e.message) || String(e); }
    SR.loading = false;
    P.render();
  }
  var chan = null, rtTimer = null;
  function subscribe() {
    if (chan) return;
    try {
      chan = sb.channel('site-review');
      ['site_review_board', 'site_review_scores', 'site_review_overrides', 'site_review_criteria', 'site_review_decisions', 'site_review_audit'].forEach(function (t) {
        chan.on('postgres_changes', { event: '*', schema: 'public', table: t }, function (p) { apply(t, p); });
      });
      chan.subscribe();
    } catch (e) { }
  }
  function apply(t, p) {
    var n = p.new || {}, o = p.old || {};
    if (t === 'site_review_board') { if (n.site_id) SR.rows[n.site_id] = n; }
    else if (t === 'site_review_scores') {
      var sid = n.site_id || o.site_id, mem = n.member || o.member; if (!sid) return;
      SR.scores[sid] = SR.scores[sid] || {};
      if (p.eventType === 'DELETE') delete SR.scores[sid][mem]; else SR.scores[sid][mem] = n.score;
    } else if (t === 'site_review_overrides') {
      var s2 = n.site_id || o.site_id, f = n.field || o.field; if (!s2) return;
      SR.ovr[s2] = SR.ovr[s2] || {};
      if (p.eventType === 'DELETE') delete SR.ovr[s2][f]; else SR.ovr[s2][f] = n;
    } else if (t === 'site_review_audit') { if (n.site_id) delete SR.audit[n.site_id]; }
    else { clearTimeout(rtTimer); rtTimer = setTimeout(function () { SR.loaded = false; load(true); }, 300); return; }
    scheduleRender();
  }
  function scheduleRender() {
    clearTimeout(rtTimer);
    rtTimer = setTimeout(function () {
      var a = document.activeElement;
      if (a && a.closest && a.closest('.sr-wrap') && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) { SR.pendingRender = true; return; }
      if (location.hash.indexOf('#/sites/review') === 0) P.render();
    }, 150);
  }
  document.addEventListener('focusout', function () {
    if (SR.pendingRender) setTimeout(function () {
      var a = document.activeElement;
      if (a && a.closest && a.closest('.sr-wrap') && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) return;
      SR.pendingRender = false; if (location.hash.indexOf('#/sites/review') === 0) P.render();
    }, 50);
  });

  // ---------- helpers ----------
  function me() { return S.me ? S.me.display_name : ''; }
  function members() { var m = (S.members || []).map(function (x) { return x.display_name; }); return m.length ? m : ['Peter', 'Brad']; }
  function fmtTs(t) { if (!t) return ''; var d = new Date(t); return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' }) + ' PT'; }
  function ov(sid, f) { var o = SR.ovr[sid] && SR.ovr[sid][f]; return o && o.value != null && o.value !== '' ? o : null; }
  function effRank(r) { var o = ov(r.site_id, 'rank'); return o ? parseFloat(o.value) : (r.rank == null ? Infinity : r.rank); }
  function effScore(r) { var o = ov(r.site_id, 'score'); return o ? o.value : (r.screen_score == null ? '' : String(r.screen_score)); }
  function effElig(r) { var o = ov(r.site_id, 'eligibility'); return o ? o.value : (r.bucket === 'Top 20' ? '' : (r.bucket || '')); }
  function mapUrl(r) { return MAPBASE + (r.map_path || 'sync') + '/?site=' + encodeURIComponent(r.site_id); }
  function avg(sid) {
    var s = SR.scores[sid] || {}, v = Object.keys(s).map(function (k) { return s[k]; }).filter(function (x) { return x != null; });
    return v.length ? (v.reduce(function (a, b) { return a + b; }, 0) / v.length) : null;
  }
  function setStatus(t, err) { SR.status = t; SR.statusErr = !!err; var el = document.getElementById('sr-status'); if (el) { el.textContent = t; el.className = 'sr-status' + (err ? ' err' : ''); } }
  function lastEdit(r) { return r.updated_by && r.updated_at && (r.call || r.notes || r.next_step || r.shortlisted) ? 'Last edited by ' + esc(r.updated_by) + ' at ' + fmtTs(r.updated_at) : ''; }

  function filtered() {
    var rows = Object.keys(SR.rows).map(function (k) { return SR.rows[k]; });
    rows = rows.filter(function (r) {
      if (SR.market === 'SD') { if (r.market !== 'SD') return false; }
      else if (SR.market === 'TOP20') { if (!(r.market !== 'SD' || ['C14483', 'O11974-52522', 'O12066-52948', 'O11944-52407'].indexOf(r.site_id) >= 0)) return false; }
      else if (SR.market !== 'ALL') { if (r.market !== SR.market) return false; }
      var ex = r.bucket === 'Excluded';
      if (SR.view === 'shortlist') { if (r.call !== 'Keep' && !r.shortlisted) return false; }
      else if (SR.view === 'excluded') { if (!ex) return false; }
      else if (ex && !SR.excl) return false;
      if (SR.city && r.city !== SR.city) return false;
      if (SR.call === '_none') { if (r.call) return false; } else if (SR.call && r.call !== SR.call) return false;
      if (SR.q) {
        var q = SR.q.toLowerCase();
        var hay = [r.site_id, r.city, r.address, r.apns, r.owner, r.key_flags, r.notes, r.zoning].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    rows.sort(function (a, b) {
      if (SR.sort === 'score') return (parseFloat(effScore(b)) || 0) - (parseFloat(effScore(a)) || 0);
      if (SR.sort === 'avg') return (avg(b.site_id) || 0) - (avg(a.site_id) || 0) || effRank(a) - effRank(b);
      if (SR.sort === 'city') return String(a.city).localeCompare(String(b.city)) || effRank(a) - effRank(b);
      if (SR.sort === 'call') { var o = { Keep: 0, Dig: 1, Kill: 2 }; return (a.call ? o[a.call] : 3) - (b.call ? o[b.call] : 3) || effRank(a) - effRank(b); }
      var ax = a.bucket === 'Excluded', bx = b.bucket === 'Excluded';
      if (ax !== bx) return ax ? 1 : -1;
      if (ax) return (b.screen_score || 0) - (a.screen_score || 0);
      if (SR.market === 'TOP20') return (a.rank || 999) - (b.rank || 999);
      return effRank(a) - effRank(b) || (b.screen_score || 0) - (a.screen_score || 0);
    });
    return rows;
  }

  // ---------- rendering ----------
  function tabs(active) {
    var co = '#/sites/san-diego';
    return '<div class="sr-tabs seg"><a href="' + co + '" class="">Sites list</a><a href="#/sites/review" class="on">Site Review (Peter &amp; Brad)</a></div>';
  }
  window.SiteReviewTabs = function () {
    return '<div class="sr-tabs"><a href="#/sites/review">Open Site Review board (Peter &amp; Brad) &#8594;</a></div>';
  };
  function agenda() {
    return '<div class="card sr-agenda"><div class="sr-ag-grid"><div><b>60-minute agenda</b><ol>' +
      '<li><b>10 min</b> Agree on criteria and weights (Criteria panel).</li>' +
      '<li><b>35 min</b> Triage sites, about 2 min each: Kill, Keep or Dig.</li>' +
      '<li><b>10 min</b> Score the Keeps (each of you 1-5).</li>' +
      '<li><b>5 min</b> Policy calls (Open decisions) and shortlist.</li></ol></div>' +
      '<div><b>How to</b><ol><li>Screen 1: keep the screening map open. Click <b>Open on map</b> to see the site, its checks and owner.</li>' +
      '<li>Screen 2: this page. Set the call, your score, notes and next step. Everything saves by itself and syncs with the map.</li>' +
      '<li>Keeps collect in the Shortlist view. Screening values can be overridden; the screen value stays visible.</li></ol></div></div></div>';
  }
  function scoreSel(sid, member) {
    var cur = (SR.scores[sid] || {})[member], mine = member === me();
    if (!mine) return '<span class="sr-otherscore" title="' + esc(member) + '\'s score">' + (cur == null ? '-' : cur) + '</span>';
    return '<select data-sr="score" data-id="' + esc(sid) + '" aria-label="Your score"><option value="">-</option>' + [1, 2, 3, 4, 5].map(function (n) { return '<option' + (cur === n ? ' selected' : '') + '>' + n + '</option>'; }).join('') + '</select>';
  }
  function ovrLine(sid, field, screenVal) {
    var o = SR.ovr[sid] && SR.ovr[sid][field];
    if (!o || o.value == null || o.value === '') return '';
    return '<div class="sr-ovr">screen said ' + esc(screenVal == null || screenVal === '' ? 'n/a' : screenVal) + ' · changed by ' + esc(o.updated_by || '?') + ' ' + fmtTs(o.updated_at) + '</div>';
  }
  function critRows(r) {
    var code = r.screen_checks || '';
    var keys = r.market === 'SD' ? SD_CRIT : null;
    if (!keys || !code) return '<div class="muted small">Per-criterion checks: see the map popup (Open on map). Overrides can be made there.</div>';
    return '<table class="sr-crit"><tbody>' + keys.map(function (k, i) {
      var s = code.charAt(i) || 'N', o = ov(r.site_id, 'crit:' + k), cur = o ? o.value : CN[s];
      return '<tr><td>' + esc(k.replace(/_/g, ' ')) + '</td><td><select data-sr="ovr" data-id="' + esc(r.site_id) + '" data-f="crit:' + k + '" data-screen="' + CN[s] + '">' +
        ['PASS', 'FLAG', 'FAIL', 'NOT CHECKED'].map(function (v) { return '<option' + (v === cur ? ' selected' : '') + '>' + v + '</option>'; }).join('') + '</select>' +
        (o ? ' <span class="sr-ovr">screen said ' + CN[s] + ' · ' + esc(o.updated_by || '?') + ' ' + fmtTs(o.updated_at) + '</span>' : ' <span class="muted small">screen: ' + CN[s] + '</span>') + '</td></tr>';
    }).join('') + '</tbody></table>';
  }
  function detail(r) {
    var sid = r.site_id, eo = ov(sid, 'eligibility'), so = ov(sid, 'score'), ro = ov(sid, 'rank');
    var screenElig = r.bucket === 'Top 20' ? 'Top 20 list' : (r.bucket || '');
    var aud = SR.audit[sid];
    return '<div class="sr-detail"><div class="sr-dgrid"><div><b>Screening values</b> <span class="muted small">(overrides are saved separately; screen values never change)</span>' +
      '<div class="sr-f"><label>Overall eligibility</label><select data-sr="ovr" data-id="' + esc(sid) + '" data-f="eligibility" data-screen="' + esc(screenElig) + '">' +
      ['', 'Eligible', 'Eligible w/ flags', 'Likely ineligible', 'Excluded'].map(function (v) { var cur = eo ? eo.value : ''; return '<option value="' + v + '"' + (v === cur ? ' selected' : '') + '>' + (v || '(screen: ' + esc(screenElig || 'n/a') + ')') + '</option>'; }).join('') + '</select>' + ovrLine(sid, 'eligibility', screenElig) + '</div>' +
      '<div class="sr-f"><label>Score</label><input type="number" step="0.1" data-sr="ovr" data-id="' + esc(sid) + '" data-f="score" data-screen="' + esc(r.screen_score) + '" value="' + esc(so ? so.value : '') + '" placeholder="screen: ' + esc(r.screen_score) + '">' + ovrLine(sid, 'score', r.screen_score) + '</div>' +
      '<div class="sr-f"><label>Rank</label><input type="number" step="1" data-sr="ovr" data-id="' + esc(sid) + '" data-f="rank" data-screen="' + esc(r.rank == null ? '' : r.rank) + '" value="' + esc(ro ? ro.value : '') + '" placeholder="screen: ' + esc(r.rank == null ? 'excluded' : r.rank) + '">' + ovrLine(sid, 'rank', r.rank == null ? 'excluded' : r.rank) + '</div>' +
      '<div class="sr-f"><label>Shortlist</label><label class="sr-inline"><input type="checkbox" data-sr="short" data-id="' + esc(sid) + '"' + (r.shortlisted ? ' checked' : '') + '> Pin to shortlist</label></div>' +
      '<div class="sr-f"><label>Next action</label><input type="text" data-sr="fld" data-id="' + esc(sid) + '" data-f="short_action" value="' + esc(r.short_action || '') + '"></div>' +
      '<div class="sr-f"><label>Who</label><input type="text" data-sr="fld" data-id="' + esc(sid) + '" data-f="short_who" value="' + esc(r.short_who || '') + '" placeholder="Peter / Brad"></div>' +
      '</div><div><b>Per-criterion checks</b>' + critRows(r) + '</div>' +
      '<div><b>History</b><div class="sr-audit" data-audit="' + esc(sid) + '">' + (aud ? auditHtml(aud) : '<span class="muted small">Loading...</span>') + '</div>' +
      '<div class="muted small">APN(s): ' + esc(r.apns || '') + (r.address ? ' · ' + esc(r.address) : '') + (r.zoning ? ' · Zone ' + esc(r.zoning) : '') + '</div></div></div></div>';
  }
  function auditHtml(list) {
    if (!list.length) return '<span class="muted small">No changes yet.</span>';
    return '<ul>' + list.map(function (a) { return '<li>' + esc(a.changed_by || '?') + ' · ' + fmtTs(a.changed_at) + ' · ' + esc(a.field) + ': ' + esc(a.old_value == null ? '-' : a.old_value) + ' &#8594; ' + esc(a.new_value == null ? '-' : a.new_value) + '</li>'; }).join('') + '</ul>';
  }
  async function loadAudit(sid) {
    var r = await sb.from('site_review_audit').select('*').eq('site_id', sid).order('changed_at', { ascending: false }).limit(25);
    SR.audit[sid] = r.error ? [] : r.data;
    var el = document.querySelector('.sr-audit[data-audit="' + CSS.escape(sid) + '"]'); if (el) el.innerHTML = auditHtml(SR.audit[sid]);
  }
  function card(r, i) {
    var sid = r.site_id, ex = r.bucket === 'Excluded', cls = r.call ? ' sr-' + r.call.toLowerCase() : '';
    var ms = members(), a = avg(sid), ro = ov(sid, 'rank'), so = ov(sid, 'score'), eo = ov(sid, 'eligibility');
    var rankTxt = ex && !ro ? 'excl.' : (ro ? ro.value : (r.rank == null ? '-' : r.rank));
    var h = '<div class="sr-card' + cls + (ex ? ' sr-excluded' : '') + '" data-site="' + esc(sid) + '">' +
      '<div class="sr-rank" title="Rank">' + esc(rankTxt) + (ro ? '<span class="sr-ovr">screen ' + esc(r.rank == null ? 'excl.' : r.rank) + '</span>' : '') + '</div>' +
      '<div class="sr-main"><div class="sr-title"><b>' + esc(sid) + '</b> · ' + esc(r.city || '') + ' <span class="chip">' + esc(r.market) + '</span>' +
      '<span class="muted small">' + (r.acres != null ? (+r.acres).toFixed(2) + ' ac' : '') + (r.est_units != null ? ' · ~' + r.est_units + ' units' : '') + '</span>' +
      '<span class="sr-score">Screen score <b>' + esc(so ? so.value : (r.screen_score == null ? '-' : r.screen_score)) + '</b>' + (so ? ' <span class="sr-ovr">screen said ' + esc(r.screen_score) + '</span>' : '') + '</span>' +
      '<span class="sr-elig">' + esc(eo ? eo.value : (r.bucket || '')) + (eo ? ' <span class="sr-ovr">screen said ' + esc(r.bucket) + '</span>' : '') + '</span>' +
      '<a class="btn sm pri sr-map" target="_blank" rel="noopener" href="' + esc(mapUrl(r)) + '">Open on map &#8599;</a></div>' +
      (r.address ? '<div class="muted small">' + esc(r.address) + '</div>' : '') +
      '<div class="sr-flags">' + esc(r.key_flags || 'none') + '</div>' +
      (ex ? '<div class="sr-reason"><b>Excluded:</b> ' + esc(r.excl_reason || '') + '</div>' : '') +
      '<div class="sr-owner muted small">Owner: ' + esc(r.owner || 'not in free data (see map popup)') + '</div>' +
      '<div class="sr-edit"><label>Call <select data-sr="call" data-id="' + esc(sid) + '"><option value="">-</option>' + CALLS.map(function (c) { return '<option' + (r.call === c ? ' selected' : '') + '>' + c + '</option>'; }).join('') + '</select></label>' +
      ms.map(function (mn) { return '<label>' + esc(mn) + (mn === me() ? ' (you)' : '') + ' ' + scoreSel(sid, mn) + '</label>'; }).join('') +
      '<span class="sr-avg">Avg <b>' + (a == null ? '-' : a.toFixed(1)) + '</b></span>' +
      '<button type="button" class="btn sm" data-sr="toggle" data-id="' + esc(sid) + '">' + (SR.open[sid] ? 'Hide details' : 'Details / overrides') + '</button>' +
      '<span class="muted small sr-last">' + lastEdit(r) + '</span></div>' +
      '<div class="sr-notes"><label>Notes<textarea data-sr="fld" data-id="' + esc(sid) + '" data-f="notes" rows="1">' + esc(r.notes || '') + '</textarea></label>' +
      '<label>Next step<textarea data-sr="fld" data-id="' + esc(sid) + '" data-f="next_step" rows="1">' + esc(r.next_step || '') + '</textarea></label></div>' +
      (SR.view === 'shortlist' ? '<div class="sr-notes"><label>Next action<input type="text" data-sr="fld" data-id="' + esc(sid) + '" data-f="short_action" value="' + esc(r.short_action || '') + '"></label><label>Who<input type="text" data-sr="fld" data-id="' + esc(sid) + '" data-f="short_who" value="' + esc(r.short_who || '') + '"></label></div>' : '') +
      (SR.open[sid] ? detail(r) : '') + '</div></div>';
    return h;
  }
  function criteriaPanel() {
    return '<div class="card sr-panel"><h3>Criteria</h3><p class="muted small">Current weights. Edit freely; I will re-rank after the meeting.</p><table class="sr-table"><thead><tr><th>Factor</th><th>Weight</th><th>Notes</th><th></th></tr></thead><tbody>' +
      SR.crit.map(function (c) { return '<tr><td><input type="text" data-sr="crit" data-id="' + c.id + '" data-f="factor" value="' + esc(c.factor) + '"></td>' +
        '<td><input type="number" data-sr="crit" data-id="' + c.id + '" data-f="weight" value="' + esc(c.weight == null ? '' : c.weight) + '"></td>' +
        '<td><input type="text" data-sr="crit" data-id="' + c.id + '" data-f="notes" value="' + esc(c.notes || '') + '"></td>' +
        '<td><button type="button" class="btn sm" data-sr="critDel" data-id="' + c.id + '">Remove</button></td></tr>'; }).join('') +
      '</tbody></table><div class="sr-addrow"><input type="text" id="sr-newcrit" placeholder="+ Add a factor (e.g. builder demand) and press Enter"></div></div>';
  }
  function decisionsPanel() {
    return '<div class="card sr-panel"><h3>Open decisions</h3>' + SR.dec.map(function (d) {
      return '<div class="sr-dec"><div>' + esc(d.question) + '</div><div class="sr-notes"><label>Decision<input type="text" data-sr="dec" data-id="' + esc(d.id) + '" data-f="decision" value="' + esc(d.decision || '') + '" placeholder="Decision"></label>' +
        '<label>Notes<input type="text" data-sr="dec" data-id="' + esc(d.id) + '" data-f="notes" value="' + esc(d.notes || '') + '"></label></div>' +
        (d.updated_by ? '<div class="muted small">Last edited by ' + esc(d.updated_by) + ' ' + fmtTs(d.updated_at) + '</div>' : '') + '</div>';
    }).join('') + '</div>';
  }
  function view() {
    if (!SR.loaded) { load(); return '<div class="sr-wrap">' + tabs() + '<div class="card muted">' + (SR.err ? 'Could not load the review board: ' + esc(SR.err) : 'Loading Site Review...') + '</div></div>'; }
    var rows = filtered(), total = rows.length, pages = Math.max(1, Math.ceil(total / SR.size));
    if (SR.page > pages) SR.page = pages;
    var slice = rows.slice((SR.page - 1) * SR.size, SR.page * SR.size);
    var cities = {}; Object.keys(SR.rows).forEach(function (k) { var r = SR.rows[k]; if ((SR.market === 'SD' ? r.market === 'SD' : SR.market === 'ALL' || SR.market === 'TOP20' || r.market === SR.market) && r.city) cities[r.city] = 1; });
    var counts = { Keep: 0, Dig: 0, Kill: 0 }; Object.keys(SR.rows).forEach(function (k) { var c = SR.rows[k].call; if (c && counts[c] != null && (SR.market !== 'SD' || SR.rows[k].market === 'SD')) counts[c]++; });
    var opt = function (v, l, cur) { return '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(l) + '</option>'; };
    var h = '<div class="sr-wrap">' + tabs() + '<div class="hd"><div><h1>Site Review</h1><div class="sub">Peter &amp; Brad · San Diego County ranked in full · <span id="sr-status" class="sr-status">' + esc(SR.status || 'All changes save automatically') + '</span></div></div>' +
      '<div class="r"><button type="button" class="btn sm" data-sr="reload">Refresh</button></div></div>' + agenda() +
      '<div class="sr-views seg">' + [['board', 'Review board'], ['shortlist', 'Shortlist'], ['excluded', 'Show excluded'], ['panels', 'Criteria & decisions']].map(function (v) { return '<button type="button" data-sr="view" data-v="' + v[0] + '" class="' + (SR.view === v[0] ? 'on' : '') + '">' + v[1] + '</button>'; }).join('') + '</div>';
    if (SR.view === 'panels') return h + '<div class="sr-panels">' + criteriaPanel() + decisionsPanel() + '</div></div>';
    h += '<div class="card sr-filters"><select data-sr="market" aria-label="Market">' + opt('SD', 'San Diego County (all sites)', SR.market) + opt('TOP20', 'Top 20, all markets', SR.market) + opt('OC', 'Orange County (top 20)', SR.market) + opt('BAY', 'Bay Area (top 20)', SR.market) + opt('CC', 'Contra Costa (top 20)', SR.market) + opt('RV', 'Riverside (top 20)', SR.market) + opt('ALL', 'All markets', SR.market) + '</select>' +
      '<input type="search" data-sr="q" placeholder="Search site ID, address, APN, owner, flags" value="' + esc(SR.q) + '">' +
      '<select data-sr="city" aria-label="City">' + opt('', 'All cities', SR.city) + Object.keys(cities).sort().map(function (c) { return opt(c, c, SR.city); }).join('') + '</select>' +
      '<select data-sr="callf" aria-label="Call">' + opt('', 'Any call', SR.call) + opt('Keep', 'Keep (' + counts.Keep + ')', SR.call) + opt('Dig', 'Dig (' + counts.Dig + ')', SR.call) + opt('Kill', 'Kill (' + counts.Kill + ')', SR.call) + opt('_none', 'No call yet', SR.call) + '</select>' +
      '<select data-sr="sort" aria-label="Sort">' + opt('rank', 'Sort: rank', SR.sort) + opt('score', 'Sort: screen score', SR.sort) + opt('avg', 'Sort: average score', SR.sort) + opt('call', 'Sort: call', SR.sort) + opt('city', 'Sort: city', SR.sort) + '</select>' +
      (SR.view === 'board' ? '<label class="sr-inline"><input type="checkbox" data-sr="excl"' + (SR.excl ? ' checked' : '') + '> Include excluded</label>' : '') +
      '<span class="muted small">' + total.toLocaleString() + ' sites</span></div>';
    h += '<div class="sr-list">' + (slice.map(card).join('') || '<div class="card muted">No sites match.</div>') + '</div>';
    h += '<div class="sr-pager"><button type="button" class="btn sm" data-sr="pg" data-d="-1"' + (SR.page <= 1 ? ' disabled' : '') + '>&#8592; Previous</button><span>Page ' + SR.page + ' of ' + pages + '</span><button type="button" class="btn sm" data-sr="pg" data-d="1"' + (SR.page >= pages ? ' disabled' : '') + '>Next &#8594;</button>' +
      '<select data-sr="size">' + [25, 50, 100, 250].map(function (n) { return opt(String(n), n + ' per page', String(SR.size)); }).join('') + '</select></div></div>';
    setTimeout(function () { Object.keys(SR.open).forEach(function (sid) { if (SR.open[sid] && !SR.audit[sid]) loadAudit(sid); }); }, 0);
    return h;
  }

  // ---------- saving ----------
  async function saveBoard(sid, patch) {
    setStatus('Saving...');
    var r = await sb.from('site_review_board').update(patch).eq('site_id', sid).select().single();
    if (r.error) { setStatus('Could not save: ' + r.error.message, true); return; }
    SR.rows[sid] = r.data; delete SR.audit[sid]; setStatus('Saved ' + fmtTs(r.data.updated_at));
  }
  async function saveScore(sid, v) {
    setStatus('Saving...');
    var r;
    if (v == null) r = await sb.from('site_review_scores').delete().eq('site_id', sid).eq('member', me());
    else r = await sb.from('site_review_scores').upsert({ site_id: sid, member: me(), score: v, updated_at: new Date().toISOString() }, { onConflict: 'site_id,member' });
    if (r.error) { setStatus('Could not save score: ' + r.error.message, true); return; }
    SR.scores[sid] = SR.scores[sid] || {}; if (v == null) delete SR.scores[sid][me()]; else SR.scores[sid][me()] = v;
    delete SR.audit[sid]; setStatus('Saved'); P.render();
  }
  async function saveOvr(sid, field, value, screen) {
    setStatus('Saving...');
    var r;
    if (value == null || value === '' || value === screen) {
      r = await sb.from('site_review_overrides').delete().eq('site_id', sid).eq('field', field);
      if (!r.error) { if (SR.ovr[sid]) delete SR.ovr[sid][field]; }
    } else {
      r = await sb.from('site_review_overrides').upsert({ site_id: sid, field: field, value: String(value), screen_value: screen == null ? null : String(screen) }, { onConflict: 'site_id,field' }).select().single();
      if (!r.error) { (SR.ovr[sid] = SR.ovr[sid] || {})[field] = r.data; }
    }
    if (r.error) { setStatus('Could not save override: ' + r.error.message, true); return; }
    delete SR.audit[sid]; setStatus('Saved'); P.render();
  }
  async function saveOther(table, id, patch) {
    setStatus('Saving...');
    var r = await sb.from(table).update(patch).eq('id', id).select().single();
    if (r.error) { setStatus('Could not save: ' + r.error.message, true); return; }
    setStatus('Saved');
  }
  document.addEventListener('change', function (e) {
    var el = e.target; if (!el || !el.getAttribute) return; var k = el.getAttribute('data-sr'); if (!k) return;
    var sid = el.getAttribute('data-id');
    if (k === 'call') { var p = { call: el.value || null }; saveBoard(sid, p).then(P.render); }
    else if (k === 'score') saveScore(sid, el.value ? parseInt(el.value, 10) : null);
    else if (k === 'fld') { var pp = {}; pp[el.getAttribute('data-f')] = el.value; saveBoard(sid, pp); }
    else if (k === 'short') saveBoard(sid, { shortlisted: el.checked }).then(P.render);
    else if (k === 'ovr') saveOvr(sid, el.getAttribute('data-f'), el.value.trim(), el.getAttribute('data-screen'));
    else if (k === 'crit') { var pc = {}; var f = el.getAttribute('data-f'); pc[f] = f === 'weight' ? (el.value === '' ? null : parseFloat(el.value)) : el.value; saveOther('site_review_criteria', sid, pc); }
    else if (k === 'dec') { var pd = {}; pd[el.getAttribute('data-f')] = el.value; saveOther('site_review_decisions', sid, pd); }
    else if (k === 'market') { SR.market = el.value; SR.city = ''; SR.page = 1; P.render(); }
    else if (k === 'city') { SR.city = el.value; SR.page = 1; P.render(); }
    else if (k === 'callf') { SR.call = el.value; SR.page = 1; P.render(); }
    else if (k === 'sort') { SR.sort = el.value; P.render(); }
    else if (k === 'excl') { SR.excl = el.checked; SR.page = 1; P.render(); }
    else if (k === 'size') { SR.size = parseInt(el.value, 10) || 50; SR.page = 1; P.render(); }
  });
  var qT = null;
  document.addEventListener('input', function (e) {
    var el = e.target; if (!el || !el.getAttribute || el.getAttribute('data-sr') !== 'q') return;
    SR.q = el.value; clearTimeout(qT);
    qT = setTimeout(function () { SR.page = 1; P.render(); var n = document.querySelector('[data-sr=q]'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 350);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target && e.target.id === 'sr-newcrit') {
      var v = e.target.value.trim(); if (!v) return;
      var pos = SR.crit.reduce(function (a, c) { return Math.max(a, c.pos || 0); }, 0) + 1;
      sb.from('site_review_criteria').insert({ factor: v, pos: pos }).select().single().then(function (r) { if (r.error) setStatus('Could not add: ' + r.error.message, true); else { SR.crit.push(r.data); P.render(); } });
    }
  });
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-sr]'); if (!b || b.tagName !== 'BUTTON') return;
    var k = b.getAttribute('data-sr'), sid = b.getAttribute('data-id');
    if (k === 'view') { SR.view = b.getAttribute('data-v'); SR.page = 1; P.render(); }
    else if (k === 'pg') { SR.page += parseInt(b.getAttribute('data-d'), 10); P.render(); window.scrollTo(0, 0); }
    else if (k === 'toggle') { SR.open[sid] = !SR.open[sid]; P.render(); }
    else if (k === 'reload') { SR.loaded = false; load(true); }
    else if (k === 'critDel') { sb.from('site_review_criteria').delete().eq('id', sid).then(function (r) { if (!r.error) { SR.crit = SR.crit.filter(function (c) { return c.id !== sid; }); P.render(); } }); }
  });
  window.SiteReview = { view: view, SR: SR, load: load };
})();
