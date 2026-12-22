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
  var CALLS = ['Pursue', 'Check', 'Pass'];
  var OLD_CALL = { Keep: 'Pursue', Dig: 'Check', Kill: 'Pass' };
  function normCall(c) { return c ? (OLD_CALL[c] || c) : null; }
  var CALL_TIP = { Pursue: 'Pursue: we are going after this site', Check: 'Check: needs an answer before we decide', Pass: 'Pass: not for us' };
  var PRIOS = ['High', 'Medium', 'Low'], PRIO_LBL = { High: 'High', Medium: 'Med', Low: 'Low' };
  var STAGES = ['Reviewing', 'Owner contacted', 'In talks', 'LOI', 'Dead'];
  // County pages, in meeting order. Bay Area = San Mateo + Santa Clara county pages.
  var COUNTIES = [
    { slug: 'san-diego', name: 'San Diego County', short: 'San Diego', group: 'SD', test: function (r) { return r.market === 'SD'; } },
    { slug: 'riverside', name: 'Riverside County', short: 'Riverside', group: 'RV', test: function (r) { return r.market === 'RV'; } },
    { slug: 'orange', name: 'Orange County', short: 'Orange', group: 'OC', test: function (r) { return r.market === 'OC'; } },
    { slug: 'san-mateo', name: 'San Mateo County', short: 'San Mateo', group: 'BAY', test: function (r) { return r.market === 'BAY' && r.county === 'San Mateo'; } },
    { slug: 'santa-clara', name: 'Santa Clara County', short: 'Santa Clara', group: 'BAY', test: function (r) { return r.market === 'BAY' && r.county === 'Santa Clara'; } },
    { slug: 'contra-costa', name: 'Contra Costa County', short: 'Contra Costa', group: 'CC', test: function (r) { return r.market === 'CC'; } }
  ];
  function countyOf(slug) { return COUNTIES.filter(function (c) { return c.slug === slug; })[0] || COUNTIES[0]; }
  function countyLabel(r) { return r.county ? r.county + ' County' : (MAPS[r.map_path] || r.market); }
  function hasScore(sid) { var s = SR.scores[sid] || {}; return Object.keys(s).some(function (k) { return s[k] != null; }); }
  // Eligibility bucket for ordering: clean eligible first, then eligible with flags, then everything else.
  // Outside San Diego the review list stores bucket "Top 20"; a site there is "with flags" if any check is FLAG.
  function eligBucket(r) {
    var o = ov(r.site_id, 'eligibility');
    var b = o ? o.value : r.bucket;
    if (b === 'Top 20') b = (String(r.screen_checks || '').indexOf('F') >= 0) ? 'Eligible w/ flags' : 'Eligible';
    return b;
  }
  function bucketIdx(r) { var b = eligBucket(r); return b === 'Eligible' ? 0 : (b === 'Eligible w/ flags' ? 1 : 2); }
  var BUCKET_LABEL = ['Clean eligible (no flags)', 'Eligible with flags', 'Excluded or not eligible'];
  function bucketCmp(a, b) { return bucketIdx(a) - bucketIdx(b); }
  function withinBucket(a, b) {
    if (a.market === 'SD' && b.market === 'SD') return effRank(a) - effRank(b) || byScore(a, b);
    return byScore(a, b) || effRank(a) - effRank(b);
  }
  function divider(prev, r, counts) {
    if (prev && bucketIdx(prev) === bucketIdx(r)) return '';
    var i = bucketIdx(r);
    return '<div class="sr-divider sr-div-' + i + '"><b>' + BUCKET_LABEL[i] + '</b>' + (counts ? ' <span class="muted small">' + counts[i].toLocaleString() + ' sites</span>' : '') + '</div>';
  }
  function isGraded(r) { return !!(r.call || hasScore(r.site_id)); }
  function byScore(a, b) { return (parseFloat(effScore(b)) || 0) - (parseFloat(effScore(a)) || 0) || String(a.site_id).localeCompare(String(b.site_id)); }
  SR.market = 'ALL'; SR.showUngraded = false; SR.cpage = {}; SR.cexcl = {};
  SR.legacy = { sites: [], review: [] };

  async function srRetry(fn) {
    var delays = [400, 1200, 2800], lastErr = null;
    for (var a = 0; a <= delays.length; a++) {
      try {
        var r = await fn();
        if (r && !r.error) return r;
        lastErr = (r && r.error) || new Error('query failed');
      } catch (e) { lastErr = e; }
      if (a < delays.length) await new Promise(function (res) { setTimeout(res, delays[a]); });
    }
    throw lastErr;
  }
  async function all(table, order) {
    var out = [], i = 0, step = 1000, lastKey = null, useKeyset = (order === 'site_id');
    for (;;) {
      var r = await srRetry(function () {
        var q = sb.from(table).select('*');
        if (order) q = q.order(order, { ascending: true });
        if (useKeyset) {
          q = q.limit(step);
          if (lastKey !== null) q = q.gt(order, lastKey);
          return q;
        }
        return q.range(i, i + step - 1);
      });
      var rows = r.data || [];
      out = out.concat(rows);
      if (rows.length < step) break;
      if (useKeyset) lastKey = rows[rows.length - 1][order];
      else i += step;
    }
    return out;
  }
  /* ---------- static screening data (egress fix, 2026-12-22) ----------
     Screening columns of site_review_board come from a static file on GitHub Pages (sd-site-map/data/board_portal.json.gz).
     Supabase is read only for the members' fields (call, scores, notes, next step, stage, lead, who/when edited).
     Rows that exist only in Supabase are kept; rows that exist only in the static file show with no call. */
  var STATIC_BASE = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? new URL('../sd-site-map/data/', location.href).href : 'https://peterefritz-lab.github.io/sd-site-map/data/';
  var MEMBER_COLS = ['site_id', 'call', 'notes', 'next_step', 'stage', 'lead', 'priority', 'shortlisted', 'short_action', 'short_who', 'updated_at', 'updated_by'];
  async function gunzipJson(buf) {
    var u = new Uint8Array(buf), t;
    if (u.length > 2 && u[0] === 0x1f && u[1] === 0x8b) t = await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    else t = new TextDecoder().decode(u);
    return JSON.parse(t);
  }
  async function staticJson(name) {
    var v = '';
    try { var m = await fetch(STATIC_BASE + 'manifest.json', { cache: 'no-cache' }); if (m.ok) { var mj = await m.json(); if (mj.datasets && mj.datasets[name]) v = '?v=' + mj.datasets[name].sha; else if (mj.datasets) throw new Error('not in manifest'); } } catch (e) { if (/manifest/.test(e.message)) throw e; }
    var r = await fetch(STATIC_BASE + name + '.json.gz' + v);
    if (!r.ok) throw new Error('static ' + name + ' HTTP ' + r.status);
    return gunzipJson(await r.arrayBuffer());
  }
  function mergeMember(base, m) {
    var o = Object.assign({}, base || {});
    MEMBER_COLS.forEach(function (c) { if (c in m) o[c] = m[c]; });
    return o;
  }
  async function memberRows() {
    var out = [], lastKey = null;
    for (;;) {
      var lk = lastKey;
      var r = await srRetry(function () {
        var q = sb.from('site_review_board').select(MEMBER_COLS.join(',')).order('site_id', { ascending: true }).limit(1000);
        if (lk !== null) q = q.gt('site_id', lk);
        return q;
      });
      var rows = r.data || [];
      out = out.concat(rows);
      if (rows.length < 1000) break;
      lastKey = rows[rows.length - 1].site_id;
    }
    return out;
  }
  async function loadBoard() {
    if (!/[?&]static=0\b/.test(location.search)) {
      try {
        var st = await staticJson('board_portal');
        var mem = await memberRows();
        var byId = {};
        st.rows.forEach(function (a) { var o = {}; st.cols.forEach(function (c, i) { o[c] = a[i]; }); byId[o.site_id] = o; });
        mem.forEach(function (m) { byId[m.site_id] = mergeMember(byId[m.site_id], m); });
        SR.staticBoard = true;
        return Object.keys(byId).map(function (k) { return byId[k]; });
      } catch (e) { console.warn('static board unavailable, using Supabase', e); }
    }
    SR.staticBoard = false;
    return all('site_review_board', 'site_id');
  }
  async function load(force) {
    if (SR.loading || (SR.loaded && !force)) return;
    SR.loading = true;
    try {
      var r = await Promise.all([loadBoard(), all('site_review_scores'), all('site_review_overrides'), all('site_review_criteria', 'pos'), all('site_review_decisions', 'pos'),
        sb.from('sites').select('id,code,county,jurisdiction,map_site_id,apn_text,notes,grade,priority,status,owner,flagged,flag_note,archived_at'), sb.from('site_parcels').select('site_id,apn')]);
      SR.legacy = { sites: (r[5] && r[5].data) || [], parcels: (r[6] && r[6].data) || [] };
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
    if (t === 'site_review_board') { if (n.site_id) SR.rows[n.site_id] = SR.staticBoard ? mergeMember(SR.rows[n.site_id], n) : n; }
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
  function onReviewPages() { return /^#\/sites\/(review|san-diego|riverside|orange|san-mateo|santa-clara|contra-costa)\/?($|\?)/.test(location.hash || ''); }
  function scheduleRender() {
    clearTimeout(rtTimer);
    rtTimer = setTimeout(function () {
      var a = document.activeElement;
      if (a && a.closest && a.closest('.sr-wrap') && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) { SR.pendingRender = true; return; }
      if (onReviewPages()) P.render();
    }, 150);
  }
  document.addEventListener('focusout', function () {
    if (SR.pendingRender) setTimeout(function () {
      var a = document.activeElement;
      if (a && a.closest && a.closest('.sr-wrap') && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) return;
      SR.pendingRender = false; if (onReviewPages()) P.render();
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
      if (SR.view === 'board' && !SR.showUngraded && !isGraded(r)) return false;
      if (SR.market === 'SD') { if (r.market !== 'SD') return false; }
      else if (SR.market === 'TOP20') { if (!(r.market !== 'SD' || ['C14483', 'O11974-52522', 'O12066-52948', 'O11944-52407'].indexOf(r.site_id) >= 0)) return false; }
      else if (SR.market !== 'ALL') { if (r.market !== SR.market) return false; }
      var ex = r.bucket === 'Excluded';
      if (SR.view === 'shortlist') { if (normCall(r.call) !== 'Pursue') return false; }
      else if (SR.view === 'excluded') { if (!ex) return false; }
      else if (ex && !SR.excl) return false;
      if (SR.city && r.city !== SR.city) return false;
      if (SR.call === '_none') { if (r.call) return false; } else if (SR.call && normCall(r.call) !== SR.call) return false;
      if (SR.q) {
        var q = SR.q.toLowerCase();
        var hay = [r.site_id, r.city, r.address, r.apns, r.owner, r.key_flags, r.notes, r.zoning].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    rows.sort(function (a, b) {
      if (SR.view === 'shortlist') return (avg(b.site_id) == null ? -1 : avg(b.site_id)) - (avg(a.site_id) == null ? -1 : avg(a.site_id)) || byScore(a, b);
      if (SR.sort === 'score') return (parseFloat(effScore(b)) || 0) - (parseFloat(effScore(a)) || 0);
      if (SR.sort === 'avg') return (avg(b.site_id) || 0) - (avg(a.site_id) || 0) || effRank(a) - effRank(b);
      if (SR.sort === 'city') return String(a.city).localeCompare(String(b.city)) || effRank(a) - effRank(b);
      if (SR.sort === 'call') { var o = { Pursue: 0, Check: 1, Pass: 2 }; var ca = normCall(a.call), cb = normCall(b.call); return (ca ? o[ca] : 3) - (cb ? o[cb] : 3) || effRank(a) - effRank(b); }
      if (SR.sort === 'rank') {
        var bc = bucketCmp(a, b); if (bc) return bc;
        if (bucketIdx(a) === 2) return byScore(a, b);
        if (SR.market === 'ALL' || SR.market === 'TOP20') return byScore(a, b) || effRank(a) - effRank(b);
        return withinBucket(a, b);
      }
      return byScore(a, b);
    });
    return rows;
  }

  // ---------- rendering ----------
  function tabs(activeSlug) {
    return '<div class="sr-tabs sr-ctabs">' + COUNTIES.map(function (c, i) {
      return '<a href="#/sites/' + c.slug + '" class="' + (c.slug === activeSlug ? 'on' : '') + '">' + esc(c.short) + '</a>';
    }).join('') + '<a href="#/sites/review" class="sr-roll' + (activeSlug === 'review' ? ' on' : '') + '">Site Review: all graded sites</a></div>';
  }
  window.SiteReviewTabs = function () {
    return '<div class="sr-tabs"><a href="#/sites/review">Site Review: all graded sites &#8594;</a></div>';
  };
  function agenda() {
    var links = function (slug, label) { return '<a href="#/sites/' + slug + '">' + label + '</a>'; };
    return '<div class="card sr-agenda"><div class="sr-ag-grid"><div><b>60-minute agenda</b><ol>' +
      '<li><b>10 min</b> Agree on criteria and weights (Criteria &amp; decisions).</li>' +
      '<li><b>35 min</b> Grade county by county, best ranked first: ' + links('san-diego', 'San Diego') + ' first, then ' + links('riverside', 'Riverside') + ', ' + links('orange', 'OC') + ', ' + links('san-mateo', 'Bay Area') + ' and ' + links('contra-costa', 'Contra Costa') + '. Set Pursue, Check or Pass on each site.</li>' +
      '<li><b>10 min</b> Score the Pursues (each of you 1-5).</li>' +
      '<li><b>5 min</b> Policy calls (Open decisions), then look over all graded sites here and the Shortlist of Pursue sites.</li></ol></div>' +
      '<div><b>How to</b><ol><li>Screen 1: keep the screening map open. Click <b>Open on map</b> to see the site, its checks and owner.</li>' +
      '<li>Screen 2: grade on each county page. Set the call, your score, notes and next step. Pursue sites also get a stage and an owner. Everything saves by itself and syncs with the map.</li>' +
      '<li>Every graded site shows up here, ranked across all counties. The Shortlist view lists every Pursue site, ranked by average score. Screening values can be overridden; the screen value stays visible.</li></ol></div></div></div>';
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

  /* ---------- Why a check is flagged (AA-21, 2026-12-18): specific screen reason per flagged criterion, from map_data 'portal_reasons' ---------- */
  var WHY = null, whyWait = null;
  var CN_CRIT = {
    OC: ['zoning', 'min_density', 'sb79', 'lot_size', 'he_lower', 'existing_housing', 'wetlands', 'fire', 'hazardous', 'flood_sfha', 'floodway', 'nccp', 'historic', 'coastal', 'slope_3dep', 'airport'],
    BAY: ['zoning', 'min_density', 'sb79', 'urban_infill', 'lot_size', 'he_lower', 'existing_housing', 'wetlands', 'fire', 'hazardous', 'flood_sfha', 'floodway', 'nccp', 'historic', 'sewer', 'coastal', 'bcdc', 'airport'],
    CC: ['zoning', 'min_density', 'sb79', 'mobilehome', 'urban_infill', 'lot_size', 'he_lower', 'existing_housing', 'farmland', 'wetlands', 'fire', 'hazardous', 'fault', 'flood_sfha', 'floodway', 'nccp', 'habitat', 'easement', 'historic', 'water', 'sewer', 'coastal', 'bcdc', 'remnant', 'site_check', 'manual_history', 'slope_3dep', 'airport'],
    RV: ['zoning', 'min_density', 'sb79', 'lot_size', 'he_lower', 'existing_housing', 'farmland', 'wetlands', 'fire', 'hazardous', 'fault', 'flood_sfha', 'floodway', 'nccp', 'habitat', 'historic', 'water', 'sewer', 'slope_3dep', 'airport']
  };
  function loadWhy() {
    if (WHY) return Promise.resolve(WHY);
    if (whyWait) return whyWait;
    whyWait = (async function () {
      try {
        if (!/[?&]static=0\b/.test(location.search)) {
          try { WHY = await staticJson('portal_reasons'); fillWhy(); return WHY; }
          catch (e) { console.warn('static portal reasons unavailable, using Supabase', e); }
        }
        var parts = [], i = 0;
        for (;;) {
          var q = await sb.from('map_data').select('part,data').eq('dataset', 'portal_reasons').order('part').range(i, i + 4);
          if (q.error) throw q.error;
          parts = parts.concat(q.data || []);
          if (!q.data || q.data.length < 5) break;
          i += 5;
        }
        if (!parts.length) return null;
        var bin = atob(parts.map(function (p) { return p.data; }).join('')), u = new Uint8Array(bin.length);
        for (var k = 0; k < bin.length; k++) u[k] = bin.charCodeAt(k);
        WHY = JSON.parse(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
      } catch (e) { console.warn('portal reasons', e); return null; }
      fillWhy();
      return WHY;
    })();
    return whyWait;
  }
  function critName(market, i) {
    var keys = market === 'SD' ? SD_CRIT : CN_CRIT[market];
    return keys && keys[i] ? keys[i].replace(/_/g, ' ') : 'check ' + (i + 1);
  }
  /* ---------- AA-26: standard "To check" step per criterion ---------- */
  var TOCHECK = {
    zoning: 'Confirm the zone (and any specific plan or planned-development rules) allows multifamily townhomes; for single-family zones, confirm the parcel is vacant or underused. Needs-review zones: confirm with the city and counsel.',
    min_density: 'Confirm the minimum density in the zoning code or specific plan; a minimum above 50 du/ac makes AB 1751 unavailable (confirm with counsel).',
    sb79: 'Check how much of the site is inside the mapped SB 79 transit zone (half or more excludes it); in a pushback city, confirm with counsel.',
    mobilehome: 'Confirm whether a mobilehome or RV park operates here and whether residents are protected; confirm with counsel.',
    urban_infill: 'Confirm the site is in an urban area, or that at least 3 sides (75% of the perimeter) adjoin urban uses, using aerial photos or a site visit.',
    lot_size: 'Check the lot can fit at least two 600-sf lots; if the site is over the 150-unit cap, size the project to the cap or split the site.',
    he_lower: 'Check the housing element site inventory (HCD / city) to see whether this site is identified for lower-income housing; if it is, confirm with counsel.',
    existing_housing: 'Confirm existing units, tenants, affordability restrictions, rent control and Ellis Act history from title, permits and the owner; confirm tenant protections with counsel.',
    farmland: 'Check the FMMP farmland designation and any Williamson Act contract; confirm with counsel if under contract.',
    wetlands: 'See if the lot layout can avoid the mapped wetland; biological review (wetland delineation).',
    fire: 'Check the CAL FIRE hazard map and any city or district fire zone; city-only zones are flagged, not excluded. Very high fire zones need fire-safety mitigation; confirm requirements with the fire authority and counsel.',
    hazardous: 'Check EnviroStor and GeoTracker for the site; for closed cases, confirm the closure allows residential use.',
    fault: 'Check the Alquist-Priolo zone; a geologic/fault study is likely needed and homes must meet seismic code.',
    flood_sfha: 'Check the FEMA flood map; building is allowed with a LOMR or NFIP-compliant design. See if lots can avoid the flood area.',
    floodway: 'Check the FEMA floodway; building is allowed only with a no-rise certification. See if lots can avoid the floodway.',
    nccp: 'Check the conservation plan status and boundaries (NCCP/HCP, MSCP, MHCP, MSHCP); biological review and lot design may avoid conserved areas.',
    habitat: 'Biological review and lot design: confirm USFWS critical habitat coverage (50% or more fails) and any survey-area requirements.',
    easement: 'Check the recorded easement or open-space restriction in title; confirm whether it is a conservation easement.',
    historic: 'Confirm designated or contributing status with the city historic register, the State Office of Historic Preservation and the National Register.',
    water: 'Confirm water service with the water provider or district.',
    sewer: 'Confirm sewer service with the sewer district (or septic feasibility).',
    coastal: 'Coastal Zone: a coastal development permit (CDP) is needed; confirm with the city and Coastal Commission, and with counsel.',
    bcdc: 'Check whether the site is within BCDC jurisdiction (shoreline band) and whether a BCDC permit is needed.',
    remnant: 'Check on aerial photos and the parcel map whether this is an unbuildable sliver, right-of-way or common-area lot.',
    site_check: 'Check Assessor records, aerial photos and permits to confirm current use and that the parcel is a usable development site.',
    manual_history: 'Check Ellis Act (15-year), rent control and tenant history with title and the city.',
    slope_3dep: 'Check where the steep slope sits (edge or middle) on a topo map, and the local hillside / steep-slope rules.',
    airport: 'Confirm ALUCP zone limits (noise, safety zones, density) with the ALUC / airport land use plan.'
  };
  function toCheck(key, st, note) {
    var n = String(note || '');
    /* SB 79 decision (Peter, 2026-12-21): draft SANDAG zone stays FLAG until final; pushback cities keep the counsel note. */
    if (key === 'sb79' && /DRAFT SANDAG SB 79 zone/.test(n)) return (/pushback/i.test(n) ? 'SB 79 pushback city, may reopen for AB 1751: confirm with counsel. ' : '') + 'Stays FLAG until SANDAG finalizes its SB 79 map: re-check the share of the site inside the final zone (half or more would likely exclude it) when SANDAG finalizes.';
    if (key === 'sb79' && /Mapped SB 79 zone:/.test(n) && /pushback/i.test(n)) return 'SB 79 pushback city, may reopen for AB 1751: confirm with counsel. Confirm the mapped SB 79 zone and the share of the site inside it.';
    if (key === 'sb79' && /pushback/i.test(n)) return 'SB 79 pushback city, may reopen for AB 1751: confirm with counsel.';
    if (key === 'habitat' && /critical habitat/i.test(n) && st === 'X') return 'Confirm USFWS final critical habitat coverage; 50% or more of the site fails, so check whether the mapped area is accurate and whether a smaller site or lot design avoids it; confirm with counsel.';
    if (key === 'fire' && /LOCAL|city-adopted|city-published|city\/district/i.test(n)) return 'City- or district-only fire zone (flagged, not excluded): confirm the local fire zone and its rules with the fire authority; whether it excludes under AB 1751 is a legal question, confirm with counsel.';
    return TOCHECK[key] || 'Review the note and confirm this check with the city and, where the rule is uncertain, counsel.';
  }
  function whyHtml(r, compact) {
    if (!WHY) return '<span class="muted small">Loading reasons...</span>';
    var w = WHY[r.site_id], code = r.screen_checks || '';
    var keys = r.market === 'SD' ? SD_CRIT : CN_CRIT[r.market];
    var out = [];
    for (var i = 0; i < code.length; i++) {
      var ch = code.charAt(i); if (ch !== 'F' && ch !== 'X') continue;
      var items = w && w[String(i)];
      var nm = critName(r.market, i);
      var key = keys && keys[i] ? keys[i] : '';
      var word = ch === 'X' ? 'FAIL' : 'FLAG';
      var col = ch === 'X' ? '#b91c1c' : '#b45309';
      var h = '<div class="sr-whyitem" style="margin:4px 0 6px;padding-left:6px;border-left:3px solid ' + col + '"><div><b>' + esc(nm) + '</b> · <b style="color:' + col + '">' + word + '</b></div>';
      if (!items || !items.length) {
        h += '<div><span class="muted">Why:</span> <span class="muted">reason detail not recorded</span></div>' +
          '<div><span class="muted">To check:</span> ' + esc(toCheck(key, ch, '')) + '</div>';
      } else {
        items.forEach(function (it) {
          var who = it[1] && it[1].length ? ' <span class="muted small">(' + esc(it[1].join(', ')) + ')</span>' : '';
          h += '<div><span class="muted">Why:</span> ' + esc(it[0]) + who + '</div>' +
            '<div><span class="muted">To check:</span> ' + esc(toCheck(key, ch, it[0])) + '</div>';
        });
      }
      out.push(h + '</div>');
    }
    return out.join('') || '<span class="muted small">No flagged checks.</span>';
  }
  function fillWhy() {
    Array.prototype.forEach.call(document.querySelectorAll('.sr-why[data-why]'), function (el) {
      var r = SR.rows[el.getAttribute('data-why')]; if (!r) return;
      el.innerHTML = whyHtml(r, el.getAttribute('data-compact') === '1');
      if (el.getAttribute('data-compact') === '1' && !el.innerHTML) el.style.display = 'none';
    });
  }
  if (typeof MutationObserver !== 'undefined') {
    var whyT = null;
    new MutationObserver(function () {
      if (whyT) return;
      whyT = setTimeout(function () {
        whyT = null;
        if (!document.querySelector('.sr-why[data-why]')) return;
        if (WHY) fillWhy(); else loadWhy();
      }, 50);
    }).observe(document.body, { childList: true, subtree: true });
  }
  function critRows(r) {
    var code = r.screen_checks || '';
    var keys = r.market === 'SD' ? SD_CRIT : null;
    if (!keys) keys = CN_CRIT[r.market];
    if (!keys || !code) return '<div class="muted small">Per-criterion checks: see the map popup (Open on map).</div>';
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
      '</div><div><b>Per-criterion checks</b>' + critRows(r) + '<div class="sr-why" data-why="' + esc(sid) + '" style="margin-top:4px;font-size:12px"><b>Why flagged</b>' + '</div></div>' +
      '<div><b>History</b><div class="sr-audit" data-audit="' + esc(sid) + '">' + (aud ? auditHtml(aud) : '<span class="muted small">Loading...</span>') + '</div>' +
      '<div class="muted small">APN(s): ' + esc(r.apns || '') + (r.address ? ' · ' + esc(r.address) : '') + (r.zoning ? ' · Zone ' + esc(r.zoning) : '') + '</div></div></div></div>';
  }
  function auditHtml(list) {
    if (!list.length) return '<span class="muted small">No changes yet.</span>';
    return '<ul>' + list.map(function (a) { return '<li>' + esc(a.changed_by || '?') + ' · ' + fmtTs(a.changed_at) + ' · ' + esc(a.field) + ': ' + esc(a.old_value == null ? '-' : (a.field === 'call' ? normCall(a.old_value) : a.old_value)) + ' &#8594; ' + esc(a.new_value == null ? '-' : (a.field === 'call' ? normCall(a.new_value) : a.new_value)) + '</li>'; }).join('') + '</ul>';
  }
  async function loadAudit(sid) {
    var r = await sb.from('site_review_audit').select('*').eq('site_id', sid).order('changed_at', { ascending: false }).limit(25);
    SR.audit[sid] = r.error ? [] : r.data;
    var el = document.querySelector('.sr-audit[data-audit="' + CSS.escape(sid) + '"]'); if (el) el.innerHTML = auditHtml(SR.audit[sid]);
  }
  function listModeFlag(i) { return !!i && typeof i === 'object'; }
  function card(r, i) {
    var sid = r.site_id, ex = r.bucket === 'Excluded', call = normCall(r.call), cls = call ? ' sr-' + call.toLowerCase() : '';
    var countyMode = !!i && typeof i === 'object' && i.county;
    var pos = listModeFlag(i) ? i.pos : null;
    var ms = members(), a = avg(sid), ro = ov(sid, 'rank'), so = ov(sid, 'score'), eo = ov(sid, 'eligibility');
    var listMode = listModeFlag(i);
    var rankTxt = listMode && pos != null ? pos : (ex && !ro ? 'excl.' : (ro ? ro.value : (r.rank == null ? '-' : r.rank)));
    var screenTxt = 'screen ' + (r.rank == null ? 'excl.' : '#' + r.rank) + (r.market !== 'SD' && r.rank != null ? ' (top 20 list)' : '');
    var h = '<div class="sr-card' + cls + (ex ? ' sr-excluded' : '') + '" data-site="' + esc(sid) + '">' +
      '<div class="sr-rank" title="Rank in this list, clean eligible sites first">' + esc(rankTxt) + '<span class="sr-screen" title="Rank from the screening, before clean sites were put first">' + esc(screenTxt) + '</span>' + (ro ? '<span class="sr-ovr">rank set to ' + esc(ro.value) + '</span>' : '') + '</div>' +
      '<div class="sr-main"><div class="sr-title"><b>' + esc(sid) + '</b> · ' + esc(r.city || '') + ' <span class="chip sr-county">' + esc(countyLabel(r)) + '</span>' +
      '<span class="muted small">' + (r.acres != null ? (+r.acres).toFixed(2) + ' ac' : '') + (r.est_units != null ? ' · ~' + r.est_units + ' units' : '') + '</span>' +
      '<span class="sr-score">Screen score <b>' + esc(so ? so.value : (r.screen_score == null ? '-' : r.screen_score)) + '</b>' + (so ? ' <span class="sr-ovr">screen said ' + esc(r.screen_score) + '</span>' : '') + '</span>' +
      '<span class="sr-elig">' + esc(eo ? eo.value : (r.bucket || '')) + (eo ? ' <span class="sr-ovr">screen said ' + esc(r.bucket) + '</span>' : '') + '</span>' +
      '<a class="btn sm pri sr-map" target="_blank" rel="noopener" href="' + esc(mapUrl(r)) + '">Open on map &#8599;</a></div>' +
      (r.address ? '<div class="muted small">' + esc(r.address) + '</div>' : '') +
      '<div class="sr-flags">' + esc(r.key_flags || 'none') + '</div>' +
      (/[FX]/.test(r.screen_checks || '') ? '<div class="sr-why sr-why-card" data-why="' + esc(sid) + '" style="font-size:12px;margin-top:3px"><b>Why flagged / failed</b></div>' : '') +
      (ex ? '<div class="sr-reason"><b>Excluded:</b> ' + esc(r.excl_reason || '') + '</div>' : '') +
      '<div class="sr-owner muted small">Landowner: ' + esc(r.owner || 'not in free data (see map popup)') + '</div>' +
      '<div class="sr-edit"><label title="' + esc(call ? CALL_TIP[call] || '' : 'Pursue: going after it. Check: needs an answer first. Pass: not for us.') + '">Call <select data-sr="call" data-id="' + esc(sid) + '" class="' + (call ? 'sr-call-' + call.toLowerCase() : '') + '"><option value="">-</option>' + CALLS.map(function (c) { return '<option value="' + c + '" title="' + esc(CALL_TIP[c]) + '"' + (call === c ? ' selected' : '') + '>' + c + '</option>'; }).join('') + '</select></label>' +
      ms.map(function (mn) { return '<label>' + esc(mn) + (mn === me() ? ' (you)' : '') + ' ' + scoreSel(sid, mn) + '</label>'; }).join('') +
      '<span class="sr-avg">Avg <b>' + (a == null ? '-' : a.toFixed(1)) + '</b></span>' +
      (call === 'Pursue' ? '<label title="Stage only matters once a site is Pursue">Stage <select data-sr="fld" data-id="' + esc(sid) + '" data-f="stage"><option value="">-</option>' + STAGES.map(function (x) { return '<option' + (r.stage === x ? ' selected' : '') + '>' + x + '</option>'; }).join('') + '</select></label>' +
      '<label title="Owner: who is leading it">Owner <select data-sr="fld" data-id="' + esc(sid) + '" data-f="lead"><option value="">-</option>' + ms.concat(r.lead && ms.indexOf(r.lead) < 0 ? [r.lead] : []).map(function (x) { return '<option' + (r.lead === x ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') + '</select></label>' : '') +
      '<button type="button" class="btn sm" data-sr="toggle" data-id="' + esc(sid) + '">' + (SR.open[sid] ? 'Hide details' : 'Details / overrides') + '</button>' +
      '<span class="muted small sr-last">' + lastEdit(r) + '</span></div>' +
      '<div class="sr-notes"><label>Notes<textarea data-sr="fld" data-id="' + esc(sid) + '" data-f="notes" rows="1">' + esc(r.notes || '') + '</textarea></label>' +
      '<label>Next step<textarea data-sr="fld" data-id="' + esc(sid) + '" data-f="next_step" rows="1">' + esc(r.next_step || '') + '</textarea></label></div>' +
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
    if (!SR.loaded) { load(); return '<div class="sr-wrap">' + tabs('review') + '<div class="card muted">' + (SR.err ? 'Could not load the review board: ' + esc(SR.err) : 'Loading Site Review...') + '</div></div>'; }
    var rows = filtered(), total = rows.length, pages = Math.max(1, Math.ceil(total / SR.size));
    if (SR.page > pages) SR.page = pages;
    var slice = rows.slice((SR.page - 1) * SR.size, SR.page * SR.size);
    var bucketOrder = SR.sort === 'rank' && SR.view !== 'shortlist';
    rows.forEach(function (r, j) { r.__pos = j + 1; });
    var bcounts = null;
    if (bucketOrder) { bcounts = [0, 0, 0]; rows.forEach(function (r) { bcounts[bucketIdx(r)]++; }); }
    var cities = {}; Object.keys(SR.rows).forEach(function (k) { var r = SR.rows[k]; if ((SR.market === 'SD' ? r.market === 'SD' : SR.market === 'ALL' || SR.market === 'TOP20' || r.market === SR.market) && r.city) cities[r.city] = 1; });
    var counts = { Pursue: 0, Check: 0, Pass: 0 }; Object.keys(SR.rows).forEach(function (k) { var c = normCall(SR.rows[k].call); if (c && counts[c] != null && (SR.market === 'ALL' || SR.market === 'TOP20' || SR.rows[k].market === SR.market)) counts[c]++; });
    var allRows = Object.keys(SR.rows).map(function (k) { return SR.rows[k]; });
    var gradedN = allRows.filter(isGraded).length;
    var opt = function (v, l, cur) { return '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(l) + '</option>'; };
    var h = '<div class="sr-wrap">' + tabs('review') + '<div class="hd"><div><h1>Site Review</h1><div class="sub">Peter &amp; Brad · all graded sites, every county, ranked across counties · ' + gradedN + ' graded · <span id="sr-status" class="sr-status">' + esc(SR.status || 'All changes save automatically') + '</span></div></div>' +
      '<div class="r"><button type="button" class="btn sm" data-sr="reload">Refresh</button></div></div>' + agenda() +
      '<div class="sr-views seg">' + [['board', 'Review board'], ['shortlist', 'Shortlist (Pursue sites)'], ['excluded', 'Show excluded'], ['panels', 'Criteria & decisions']].map(function (v) { return '<button type="button" data-sr="view" data-v="' + v[0] + '" class="' + (SR.view === v[0] ? 'on' : '') + '">' + v[1] + '</button>'; }).join('') + '</div>';
    if (SR.view === 'panels') return h + '<div class="sr-panels">' + criteriaPanel() + decisionsPanel() + '</div></div>';
    h += '<div class="card sr-filters"><select data-sr="market" aria-label="Market">' + opt('ALL', 'All counties', SR.market) + opt('SD', 'San Diego County (all sites)', SR.market) + opt('TOP20', 'Top 20, all markets', SR.market) + opt('OC', 'Orange County (top 20)', SR.market) + opt('BAY', 'Bay Area (top 20)', SR.market) + opt('CC', 'Contra Costa (top 20)', SR.market) + opt('RV', 'Riverside (top 20)', SR.market) + '</select>' +
      '<input type="search" data-sr="q" placeholder="Search site ID, address, APN, owner, flags" value="' + esc(SR.q) + '">' +
      '<select data-sr="city" aria-label="City">' + opt('', 'All cities', SR.city) + Object.keys(cities).sort().map(function (c) { return opt(c, c, SR.city); }).join('') + '</select>' +
      '<select data-sr="callf" aria-label="Call">' + opt('', 'Any call', SR.call) + opt('Pursue', 'Pursue (' + counts.Pursue + ')', SR.call) + opt('Check', 'Check (' + counts.Check + ')', SR.call) + opt('Pass', 'Pass (' + counts.Pass + ')', SR.call) + opt('_none', 'No call yet', SR.call) + '</select>' +
      '<select data-sr="sort" aria-label="Sort">' + opt('rank', 'Sort: rank', SR.sort) + opt('score', 'Sort: screen score', SR.sort) + opt('avg', 'Sort: average score', SR.sort) + opt('call', 'Sort: call', SR.sort) + opt('city', 'Sort: city', SR.sort) + '</select>' +
      (SR.view === 'board' ? '<label class="sr-inline"><input type="checkbox" data-sr="ungraded"' + (SR.showUngraded ? ' checked' : '') + '> Show ungraded sites too</label>' : '') +
      (SR.view === 'board' && SR.showUngraded ? '<label class="sr-inline"><input type="checkbox" data-sr="excl"' + (SR.excl ? ' checked' : '') + '> Include excluded</label>' : '') +
      '<span class="muted small">' + total.toLocaleString() + ' sites</span></div>';
    var empty = (SR.view === 'board' && !SR.showUngraded && !gradedN) ? 'No sites graded yet. Grade on a county page (start with <a href="#/sites/san-diego">San Diego</a>), or tick "Show ungraded sites too".' : 'No sites match.';
    var prevRow = SR.page > 1 ? rows[(SR.page - 1) * SR.size - 1] : null, listHtml = '';
    slice.forEach(function (r) {
      if (bucketOrder) listHtml += divider(prevRow, r, bcounts);
      listHtml += card(r, { pos: r.__pos });
      prevRow = r;
    });
    h += '<div class="sr-list">' + (listHtml || '<div class="card muted">' + empty + '</div>') + '</div>';
    h += '<div class="sr-pager"><button type="button" class="btn sm" data-sr="pg" data-d="-1"' + (SR.page <= 1 ? ' disabled' : '') + '>&#8592; Previous</button><span>Page ' + SR.page + ' of ' + pages + '</span><button type="button" class="btn sm" data-sr="pg" data-d="1"' + (SR.page >= pages ? ' disabled' : '') + '>Next &#8594;</button>' +
      '<select data-sr="size">' + [25, 50, 100, 250].map(function (n) { return opt(String(n), n + ' per page', String(SR.size)); }).join('') + '</select></div></div>';
    setTimeout(function () { Object.keys(SR.open).forEach(function (sid) { if (SR.open[sid] && !SR.audit[sid]) loadAudit(sid); }); }, 0);
    return h;
  }


  // ---------- county grading pages ----------
  function countyRows(c) {
    var rows = Object.keys(SR.rows).map(function (k) { return SR.rows[k]; }).filter(c.test);
    rows = rows.filter(function (r) { return r.bucket !== 'Excluded' || SR.cexcl[c.slug] || isGraded(r) || r.notes || r.shortlisted; });
    rows.sort(function (a, b) {
      var bc = bucketCmp(a, b); if (bc) return bc;
      if (bucketIdx(a) === 2) return byScore(a, b);
      return withinBucket(a, b);
    });
    rows.forEach(function (r, j) { r.__pos = j + 1; });
    return rows;
  }
  function digits(x) { return String(x || '').replace(/\D/g, ''); }
  function legacyFor(c) {
    // Screening-list sites in this county whose notes could not be matched to a review site.
    var L = SR.legacy || { sites: [] }, out = [];
    var boardApns = null;
    (L.sites || []).forEach(function (s) {
      if (s.archived_at) return;
      var cty = s.county || 'San Diego';
      var inC = c.group === 'BAY' ? cty.toLowerCase().indexOf(c.short.toLowerCase()) >= 0 : cty.toLowerCase().indexOf(c.short.toLowerCase()) >= 0;
      if (!inC) return;
      if (s.map_site_id && SR.rows[s.map_site_id]) return;
      var aps = [digits(s.apn_text)].concat((L.parcels || []).filter(function (p) { return p.site_id === s.id; }).map(function (p) { return p.apn; })).filter(function (a) { return a.length >= 8; });
      if (!boardApns) { boardApns = {}; Object.keys(SR.rows).forEach(function (k) { String(SR.rows[k].apns || '').split(',').forEach(function (a) { a = digits(a); if (a) boardApns[a] = 1; }); }); }
      if (aps.some(function (a) { return boardApns[a]; })) return;
      out.push(s);
    });
    return out;
  }
  function countyView(slug) {
    var c = countyOf(slug);
    if (!SR.loaded) { load(); return '<div class="sr-wrap">' + tabs(c.slug) + '<div class="card muted">' + (SR.err ? 'Could not load the review board: ' + esc(SR.err) : 'Loading ' + esc(c.name) + ' sites...') + '</div></div>'; }
    var rows = countyRows(c), total = rows.length, size = 50;
    var graded = rows.filter(isGraded).length;
    var pages = Math.max(1, Math.ceil(total / size)), pg = Math.min(Math.max(1, SR.cpage[c.slug] || 1), pages);
    SR.cpage[c.slug] = pg;
    var start = (pg - 1) * size, slice = rows.slice(start, start + size);
    var calls = { Pursue: 0, Check: 0, Pass: 0 }; rows.forEach(function (r) { var k = normCall(r.call); if (k && calls[k] != null) calls[k]++; });
    var idx = COUNTIES.indexOf(c), next = COUNTIES[idx + 1], prev = COUNTIES[idx - 1];
    var exclN = Object.keys(SR.rows).filter(function (k) { var r = SR.rows[k]; return c.test(r) && r.bucket === 'Excluded'; }).length;
    var h = '<div class="sr-wrap sr-county-page">' + tabs(c.slug) +
      '<div class="hd"><div><h1>' + esc(c.name) + '</h1><div class="sub">Clean eligible sites first, then eligible with flags · <span id="sr-status" class="sr-status">' + esc(SR.status || 'All changes save automatically') + '</span></div></div>' +
      '<div class="r"><button type="button" class="btn sm" data-sr="reload">Refresh</button></div></div>' +
      '<div class="card sr-progress"><div class="sr-prog-line"><b>' + graded + ' of ' + total + ' graded</b>' +
      '<span class="muted small">Pursue ' + calls.Pursue + ' · Check ' + calls.Check + ' · Pass ' + calls.Pass + '</span></div>' +
      '<div class="sr-bar"><div style="width:' + (total ? Math.round(100 * graded / total) : 0) + '%"></div></div>' +
      '<div class="sr-prog-nav muted small">' + (prev ? '<a href="#/sites/' + prev.slug + '">&#8592; ' + esc(prev.short) + '</a>' : '<span></span>') +
      '<a href="#/sites/review">See all graded sites in Site Review &#8594;</a>' +
      (next ? '<a href="#/sites/' + next.slug + '">Next: ' + esc(next.short) + ' &#8594;</a>' : '<a href="#/sites/review">Next: Site Review &#8594;</a>') + '</div>' +
      (exclN ? '<label class="sr-inline small"><input type="checkbox" data-sr="cexcl" data-c="' + c.slug + '"' + (SR.cexcl[c.slug] ? ' checked' : '') + '> Include ' + exclN.toLocaleString() + ' excluded sites</label>' : '') +
      '</div>';
    var ccounts = [0, 0, 0]; rows.forEach(function (r) { ccounts[bucketIdx(r)]++; });
    var prevC = start > 0 ? rows[start - 1] : null, cHtml = '';
    slice.forEach(function (r) { cHtml += divider(prevC, r, ccounts); cHtml += card(r, { county: true, pos: r.__pos }); prevC = r; });
    h += '<div class="sr-list">' + (cHtml || '<div class="card muted">No sites listed for this county.</div>') + '</div>';
    if (pages > 1) h += '<div class="sr-pager"><button type="button" class="btn sm" data-sr="cpg" data-c="' + c.slug + '" data-d="-1"' + (pg <= 1 ? ' disabled' : '') + '>&#8592; Previous</button><span>Page ' + pg + ' of ' + pages + '</span><button type="button" class="btn sm" data-sr="cpg" data-c="' + c.slug + '" data-d="1"' + (pg >= pages ? ' disabled' : '') + '>Next &#8594;</button></div>';
    var leg = legacyFor(c);
    if (leg.length) h += '<details class="card sr-legacy"><summary>Screening list notes not tied to a ranked site (' + leg.length + ')</summary>' + leg.map(function (s) {
      return '<div class="sr-leg"><b>' + esc(s.code) + '</b> <span class="muted small">' + esc(s.jurisdiction || '') + (s.apn_text ? ' · APN ' + esc(s.apn_text) : '') + '</span><div>' + esc(s.notes || '') + '</div></div>';
    }).join('') + '</details>';
    h += '</div>';
    setTimeout(function () { Object.keys(SR.open).forEach(function (sid) { if (SR.open[sid] && !SR.audit[sid]) loadAudit(sid); }); }, 0);
    return h;
  }

  // ---------- saving ----------
  async function saveBoard(sid, patch) {
    setStatus('Saving...');
    var r = await sb.from('site_review_board').update(patch).eq('site_id', sid).select().single();
    if (r.error) { setStatus('Could not save: ' + r.error.message, true); return; }
    SR.rows[sid] = SR.staticBoard ? mergeMember(SR.rows[sid], r.data) : r.data; delete SR.audit[sid]; setStatus('Saved ' + fmtTs(r.data.updated_at));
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
    else if (k === 'fld') { var pp = {}, f = el.getAttribute('data-f'); pp[f] = el.value === '' && /^(priority|stage|lead)$/.test(f) ? null : el.value; saveBoard(sid, pp).then(function () { if (/^(priority|stage|lead)$/.test(f)) P.render(); }); }
    else if (k === 'short') saveBoard(sid, { shortlisted: el.checked }).then(P.render);
    else if (k === 'ovr') saveOvr(sid, el.getAttribute('data-f'), el.value.trim(), el.getAttribute('data-screen'));
    else if (k === 'crit') { var pc = {}; var f = el.getAttribute('data-f'); pc[f] = f === 'weight' ? (el.value === '' ? null : parseFloat(el.value)) : el.value; saveOther('site_review_criteria', sid, pc); }
    else if (k === 'dec') { var pd = {}; pd[el.getAttribute('data-f')] = el.value; saveOther('site_review_decisions', sid, pd); }
    else if (k === 'market') { SR.market = el.value; SR.city = ''; SR.page = 1; P.render(); }
    else if (k === 'city') { SR.city = el.value; SR.page = 1; P.render(); }
    else if (k === 'callf') { SR.call = el.value; SR.page = 1; P.render(); }
    else if (k === 'sort') { SR.sort = el.value; P.render(); }
    else if (k === 'excl') { SR.excl = el.checked; SR.page = 1; P.render(); }
    else if (k === 'ungraded') { SR.showUngraded = el.checked; SR.page = 1; P.render(); }
    else if (k === 'cexcl') { SR.cexcl[el.getAttribute('data-c')] = el.checked; SR.cpage[el.getAttribute('data-c')] = 1; P.render(); }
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
    else if (k === 'cpg') { var cc = b.getAttribute('data-c'); SR.cpage[cc] = (SR.cpage[cc] || 1) + parseInt(b.getAttribute('data-d'), 10); P.render(); window.scrollTo(0, 0); }
    else if (k === 'toggle') { SR.open[sid] = !SR.open[sid]; P.render(); }
    else if (k === 'reload') { SR.loaded = false; load(true); }
    else if (k === 'critDel') { sb.from('site_review_criteria').delete().eq('id', sid).then(function (r) { if (!r.error) { SR.crit = SR.crit.filter(function (c) { return c.id !== sid; }); P.render(); } }); }
  });
  window.SiteReview = { view: view, countyView: countyView, SR: SR, load: load };
})();
