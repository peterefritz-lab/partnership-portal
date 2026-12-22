/* Opperties Platform .
   Static front end: GitHub Pages. Data, login, live sync: Supabase (row-level security on every table). */
(function () {
  'use strict';

  // ---------------------------------------------------------------- config / client
  var CFG = window.PORTAL_CONFIG || {};
  var configured = !!(CFG.supabaseUrl && CFG.supabaseAnonKey && !/REPLACE/.test(CFG.supabaseUrl + CFG.supabaseAnonKey));
  var initialHash = location.hash || '';
  var hashType = (/[#&?]type=(invite|recovery|magiclink|signup|email_change)/.exec(initialHash) || [])[1] || null;
  var hashErr = (/error_description=([^&]+)/.exec(initialHash) || [])[1] || null;
  var sb = null;
  if (configured && window.supabase) {
    sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' }
    });
  }

  // ---------------------------------------------------------------- constants
  var TABLES = ['members', 'deals', 'deal_terms', 'milestones', 'key_dates', 'todos', 'sites', 'site_parcels', 'comments', 'files', 'partnership', 'dd_templates', 'dd_template_items', 'dd_checklists', 'dd_items', 'relationships', 'relationship_deals', 'relationship_docs'];
  var KEY = { site_parcels: 'apn', members: 'email' };
  var DEAL_STATUS = ['Prospect', 'LOI drafted', 'LOI submitted', 'PSA negotiation', 'Feasibility', 'Closing', 'Closed', 'Dead'];
  var SITE_STATUS = ['New', 'Reviewing', 'Owner contacted', 'In talks', 'Pursue', 'Pass'];
  var PRIORITY = ['High', 'Medium', 'Low'];
  var GRADES = ['A', 'B', 'C', 'D', 'Pass'];
  var CATEGORIES = ['Action list', 'Viable', 'Viable, uncertain', 'Impaired', 'Disqualified'];
  var DATE_KINDS = ['Upcoming', 'Deadline', 'Court date', 'Watch', 'Done'];
  var PORD = { High: 0, Medium: 1, Low: 2 };
  var TONE = {
    'New': '', 'Reviewing': 'info', 'Owner contacted': 'warn', 'In talks': 'ok', 'Pursue': 'acc', 'Pass': 'bad',
    'High': 'bad', 'Medium': 'warn', 'Low': '',
    'Prospect': '', 'LOI drafted': 'info', 'LOI submitted': 'acc', 'PSA negotiation': 'acc', 'Feasibility': 'warn', 'Closing': 'ok', 'Closed': 'ok', 'Dead': 'bad',
    'Upcoming': 'warn', 'Deadline': 'bad', 'Court date': 'info', 'Watch': '', 'Done': 'ok',
    'Action list': 'ok', 'Viable': 'info', 'Viable, uncertain': 'warn', 'Impaired': 'bad', 'Disqualified': 'bad',
    'A': 'ok', 'B': 'info', 'C': 'warn', 'D': 'bad',
    'Not started': '', 'In progress': 'info', 'Issue': 'bad', 'N/A': 'gray', 'Med': 'warn',
    'Confirmed': 'ok', 'Likely OK': 'info', 'Open': 'warn',
    'Committed': 'ok', 'Term sheet': 'info', 'Diligence': 'info', 'In discussion': 'info', 'Passed': 'gray', 'Inactive': 'gray'
  };
  var FIELD_NAMES = {
    status: 'status', priority: 'priority', owner: 'owner', notes: 'notes', contact: 'contact', title: 'title', name: 'name',
    due_date: 'due date', due_label: 'timing', done: 'done', flagged: 'flag', flag_note: 'flag note', grade: 'grade',
    category: 'category', label: 'label', value: 'value', detail: 'detail', date: 'date', kind: 'type', time_label: 'time',
    summary: 'summary', location: 'location', storage_url: 'folder link', sharepoint_folder_url: "Brad's SharePoint folder", url: 'link', body: 'comment', est_units: 'est. units',
    acres: 'acres', zone: 'zone', jurisdiction: 'jurisdiction', apn_text: 'APNs', price_signal: 'price signal', assessed: 'assessed value',
    archived_at: 'archive', deleted_at: 'deleted', code: 'site id', county: 'county', area: 'area', deal_id: 'deal', rank: 'rank', sort: 'order', risk: 'risk', doc_url: 'document link', issue: 'issue / finding', solution: 'proposed solution', next_step: 'next step'
  };
  var LONG_FIELDS = ['notes', 'summary', 'body', 'detail', 'value', 'contact', 'flag_note', 'price_signal', 'assessed', 'apn_text', 'location', 'storage_url', 'sharepoint_folder_url', 'url', 'doc_url', 'issue', 'solution', 'next_step'];

  // ---------------------------------------------------------------- state
  var S = {
    session: null, me: null, loaded: false, loading: false, notMember: false, needPassword: false,
    members: [], deals: [], deal_terms: [], milestones: [], key_dates: [], todos: [], sites: [], site_parcels: [], comments: [], files: [], partnership: [], activity: [], dd_templates: [], dd_template_items: [], dd_checklists: [], dd_items: [],
    online: {}, live: false, saving: 0, lastLoad: 0,
    ownerFilter: 'All', actFilter: 'All', todoShowDone: false,
    f: { q: '', status: '', priority: '', owner: '', cat: '', flagged: false },
    drafts: {}, editComment: null, addSite: false, loginMsg: null, loginErr: null
  };
  var root = document.getElementById('root');
  var dbChan = null, presChan = null, pending = false;

  // ---------------------------------------------------------------- helpers
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function safeUrl(u) { return /^https:\/\/[^\s"'<>]+$/i.test(String(u || '').trim()) ? String(u).trim() : ''; }
  function byKey(t, k) { var kc = KEY[t] || 'id'; return S[t].find(function (r) { return r[kc] === k; }); }
  function memberColor(name) {
    var m = S.members.find(function (x) { return x.display_name === name; });
    return (m && m.color) || (name === 'Peter' ? '#2563eb' : name === 'Brad' ? '#d97706' : '#6b7280');
  }
  function av(name, cls) {
    if (!name) return '<span class="av ' + (cls || '') + '">?</span>';
    return '<span class="av ' + (cls || '') + '" style="background:' + esc(memberColor(name)) + '">' + esc(name.charAt(0)) + '</span>';
  }
  function isTestMember(m) {
    var email = String((m && m.email) || '').toLowerCase();
    var name = String((m && m.display_name) || '') + ' ' + String((m && m.full_name) || '');
    if (/@example\.com$/.test(email)) return true;
    if (/\btpeter\b|\btbrad\b|\btmapp\b|\btmapb\b|tpeter\.portal|tbrad\.portal|tmap\.peter|tmap\.brad/i.test(email + ' ' + name)) return true;
    if (/^T(Peter|Brad|Map[PB]|Stranger)\b/.test(String((m && m.display_name) || ''))) return true;
    return false;
  }
  function liveMembers() { return (S.members || []).filter(function (m) { return !isTestMember(m); }); }
  function others() { return liveMembers().filter(function (m) { return !S.me || m.display_name !== S.me.display_name; }); }
  function ownerOpts() {
    var names = liveMembers().map(function (m) { return m.display_name; });
    var out = [];
    ['Peter', 'Brad'].forEach(function (n) { if (names.indexOf(n) >= 0) out.push(n); });
    names.forEach(function (n) { if (out.indexOf(n) < 0) out.push(n); });
    if (out.indexOf('Both') < 0) out.push('Both');
    return out;
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function todayISO() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseD(s) { if (!s) return null; var p = String(s).slice(0, 10).split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function fmtDate(s, withDow) {
    var d = parseD(s); if (!d) return '';
    return (withDow ? DOW[d.getDay()] + ' ' : '') + MON[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear();
  }
  function fmtTime(d) { var h = d.getHours(), m = d.getMinutes(); return ((h % 12) || 12) + ':' + pad(m) + ' ' + (h < 12 ? 'AM' : 'PM'); }
  function ago(ts) {
    if (!ts) return '';
    var d = new Date(ts), s = (Date.now() - d.getTime()) / 1000;
    if (s < 45) return 'just now';
    if (s < 3600) return Math.round(s / 60) + 'm ago';
    var t = new Date(); t.setHours(0, 0, 0, 0);
    if (d >= t) return Math.round(s / 3600) + 'h ago';
    var y = new Date(t.getTime() - 86400000);
    if (d >= y) return 'Yesterday ' + fmtTime(d);
    if (s < 6 * 86400) return DOW[d.getDay()] + ' ' + MON[d.getMonth()] + ' ' + d.getDate() + ', ' + fmtTime(d);
    return MON[d.getMonth()] + ' ' + d.getDate() + (d.getFullYear() !== new Date().getFullYear() ? ', ' + d.getFullYear() : '');
  }
  function edtag(r) {
    if (!r) return '';
    if (!r.updated_by) return '<span class="edtag">Imported ' + esc(ago(r.created_at)) + '</span>';
    return '<span class="edtag">&#9998; Last edited by <b>' + esc(r.updated_by) + '</b>, ' + esc(ago(r.updated_at)) + '</span>';
  }
  function toast(msg, err) {
    var t = document.getElementById('toast'); if (!t) return;
    t.textContent = msg; t.className = 'show' + (err ? ' err' : '');
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.className = ''; }, err ? 5000 : 2200);
  }
  function opt(list, cur, blankLabel) {
    var h = blankLabel != null ? '<option value=""' + (cur ? '' : ' selected') + '>' + esc(blankLabel) + '</option>' : '';
    var has = !cur || list.indexOf(cur) >= 0;
    if (!has) h += '<option selected>' + esc(cur) + '</option>';
    return h + list.map(function (v) { return '<option' + (v === cur ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('');
  }
  function attrs(t, id, f, type) {
    return 'data-save data-t="' + esc(t) + '" data-id="' + esc(id) + '" data-f="' + esc(f) + '"' + (type ? ' data-type="' + type + '"' : '');
  }
  function pill(t, id, f, val, list, blankLabel) {
    var tone = val ? (TONE[val] || '') : 'blank';
    return '<select class="pill ' + tone + '" ' + attrs(t, id, f) + '>' + opt(list, val, blankLabel) + '</select>';
  }
  function box(t, id, f, val, list, blankLabel) {
    return '<select class="box" ' + attrs(t, id, f) + '>' + opt(list, val, blankLabel) + '</select>';
  }
  function inl(t, id, f, val, o) {
    o = o || {};
    var cls = 'inl' + (o.b ? ' b' : '') + (o.h1 ? ' h1' : '') + (o.cls ? ' ' + o.cls : '');
    var req = o.req ? ' data-req="1"' : '';
    var ph = ' placeholder="' + esc(o.ph || '') + '"';
    var st = o.style ? ' style="' + o.style + '"' : '';
    if (o.multi) return '<textarea rows="1" class="' + cls + '" ' + attrs(t, id, f, o.type) + req + ph + st + '>' + esc(val) + '</textarea>';
    return '<input class="' + cls + '" ' + attrs(t, id, f, o.type) + req + ph + st + ' value="' + esc(val) + '">';
  }
  function dateIn(t, id, f, val) {
    return '<input type="date" class="date" ' + attrs(t, id, f, 'date') + ' value="' + esc(val ? String(val).slice(0, 10) : '') + '">';
  }
  function chk(t, id, f, val) { return '<input type="checkbox" ' + attrs(t, id, f, 'bool') + (val ? ' checked' : '') + '>'; }
  function delBtn(t, id, label) { return '<button class="x" title="Remove" data-act="del" data-t="' + esc(t) + '" data-id="' + esc(id) + '" data-label="' + esc(label || 'this item') + '">&times;</button>'; }
  function dealById(id) { return S.deals.find(function (d) { return d.id === id; }); }
  function siteById(id) { return S.sites.find(function (s) { return s.id === id; }); }
  function activeDeals() { return S.deals.filter(function (d) { return !d.archived_at; }).sort(function (a, b) { return (a.sort - b.sort) || String(a.name).localeCompare(b.name); }); }
  function activeSites() { return S.sites.filter(function (s) { return !s.archived_at && !s.preview_only; }); }
  function allLiveSites() { return S.sites.filter(function (s) { return !s.archived_at; }); }
  function provider(u) {
    u = String(u || '').toLowerCase();
    if (/drive\.google\.com|docs\.google\.com/.test(u)) return 'drive';
    if (/sharepoint\.com/.test(u)) return 'sharepoint';
    if (/1drv\.ms|onedrive\.live\.com/.test(u)) return 'onedrive';
    if (/dropbox\.com/.test(u)) return 'dropbox';
    return 'other';
  }
  var PROV_LABEL = { drive: 'Google Drive', sharepoint: 'SharePoint', onedrive: 'OneDrive', dropbox: 'Dropbox', other: 'Link' };
  function mapLink(site, base) {
    var p = S.site_parcels.filter(function (x) { return x.site_id === site.id; }).map(function (x) { return x.apn; });
    var u = base || screeningToolUrl();
    if (!u) return '';
    return p.length ? u + '#apn=' + encodeURIComponent(p[0]) : u;
  }
  var SITE_COUNTIES = (CFG.siteCounties && CFG.siteCounties.length) ? CFG.siteCounties : [
    { slug: 'san-diego', name: 'San Diego County', mapUrl: CFG.syncMapUrl || 'https://peterefritz-lab.github.io/sd-site-map/sync/' }
  ];
  function defaultSiteCounty() { return SITE_COUNTIES[0]; }
  function siteCountyBySlug(slug) {
    return SITE_COUNTIES.find(function (c) { return c.slug === slug; }) || null;
  }
  function siteCountyShortName(c) {
    return String((c && c.name) || '').replace(/\s+County$/i, '').trim() || (c && c.name) || '';
  }
  function siteCountyHref(c, rest) {
    var slug = (c && c.slug) || (defaultSiteCounty() && defaultSiteCounty().slug) || 'san-diego';
    return '#/sites/' + slug + (rest ? '/' + rest : '');
  }
  function screeningToolUrl(c) {
    if (typeof c === 'string') c = siteCountyBySlug(c);
    if (c && c.mapUrl) return c.mapUrl;
    var cur = (typeof route === 'function') ? route() : null;
    if (cur && cur.county) {
      var now = siteCountyBySlug(cur.county);
      if (now && now.mapUrl) return now.mapUrl;
    }
    var d = defaultSiteCounty();
    return (d && d.mapUrl) || CFG.syncMapUrl || 'https://peterefritz-lab.github.io/sd-site-map/sync/';
  }
  function screeningToolBtn(href, cls) {
    if (!href) return '';
    return '<a class="' + (cls || 'btn') + '" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">Screening Tool</a>';
  }
  function gmapsUrl(lat, lng) {
    if (lat == null || lng == null || !isFinite(+lat) || !isFinite(+lng)) return '';
    return 'https://www.google.com/maps/search/?api=1&query=' + (+lat).toFixed(6) + ',' + (+lng).toFixed(6);
  }
  function earthUrl(lat, lng) {
    if (lat == null || lng == null || !isFinite(+lat) || !isFinite(+lng)) return '';
    return 'https://earth.google.com/web/search/' + (+lat).toFixed(6) + ',' + (+lng).toFixed(6);
  }
  function mapsLinks(lat, lng, cls, short) {
    cls = cls || 'btn sm';
    var gm = gmapsUrl(lat, lng), ge = earthUrl(lat, lng), h = '';
    if (gm) h += '<a class="' + cls + '" href="' + esc(gm) + '" target="_blank" rel="noopener noreferrer">' + (short ? 'Maps' : 'Google Maps') + '</a>';
    if (ge) h += '<a class="' + cls + '" href="' + esc(ge) + '" target="_blank" rel="noopener noreferrer">' + (short ? 'Earth' : 'Google Earth') + '</a>';
    return h;
  }
  function reviewCoordsFor(s) {
    if (!s) return null;
    if (s.lat != null && s.lon != null) return s;
    if (typeof stReviewForPortal === 'function') {
      var r = stReviewForPortal(s);
      if (r && r.lat != null && r.lon != null) return r;
    }
    return null;
  }
  function slugify(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'deal'; }
  function mentionHtml(body) {
    var h = esc(body);
    liveMembers().forEach(function (m) {
      var re = new RegExp('@' + m.display_name + '\\b', 'gi');
      h = h.replace(re, '<span class="men">@' + esc(m.display_name) + '</span>');
    });
    return h;
  }
  function parseMentions(body) {
    return liveMembers().filter(function (m) { return new RegExp('@' + m.display_name + '\\b', 'i').test(body); }).map(function (m) { return m.display_name; });
  }
    function liveTodos() { return S.todos.filter(function (t) { return !t.archived_at; }); }
  function sortTodos(list) {
    return list.slice().sort(function (a, b) {
      if (a.done !== b.done) return a.done ? 1 : -1;
      var pa = PORD[a.priority] != null ? PORD[a.priority] : 3, pb = PORD[b.priority] != null ? PORD[b.priority] : 3;
      if (pa !== pb) return pa - pb;
      var da = a.due_date || '9999', db = b.due_date || '9999';
      if (da !== db) return da < db ? -1 : 1;
      return (a.sort - b.sort) || String(a.created_at).localeCompare(String(b.created_at));
    });
  }
  function ownerMatch(o) { return S.ownerFilter === 'All' || o === S.ownerFilter || o === 'Both'; }

  // ---------------------------------------------------------------- data
  function upsertLocal(t, row) {
    if (!S[t] || !row) return;
    var kc = KEY[t] || 'id';
    var i = S[t].findIndex(function (r) { return r[kc] === row[kc]; });
    if (i >= 0) S[t][i] = row; else S[t].push(row);
  }
  function removeLocal(t, k) { var kc = KEY[t] || 'id'; S[t] = S[t].filter(function (r) { return r[kc] !== k; }); }
  function savingStart() { S.saving++; renderStatus(); }
  function savingEnd() { S.saving = Math.max(0, S.saving - 1); renderStatus(); }

  async function loadAll() {
    S.loading = true;
    var res = await Promise.all(TABLES.map(function (t) { return sb.from(t).select('*'); }).concat([
      sb.from('activity').select('*').order('at', { ascending: false }).limit(400)
    ]));
    var bad = res.find(function (r) { return r.error; });
    if (bad) { S.loading = false; throw bad.error; }
    TABLES.forEach(function (t, i) { S[t] = res[i].data || []; });
    S.activity = res[TABLES.length].data || [];
    S.loading = false; S.loaded = true; S.lastLoad = Date.now();
  }
  async function save(t, k, patch) {
    var row = byKey(t, k), prev = row ? Object.assign({}, row) : null;
    if (row) Object.assign(row, patch, { updated_by: S.me.display_name, updated_at: new Date().toISOString() });
    savingStart();
    var r = await sb.from(t).update(patch).eq(KEY[t] || 'id', k).select();
    savingEnd();
    if (r.error || !r.data || !r.data.length) {
      if (row && prev) Object.keys(prev).forEach(function (x) { row[x] = prev[x]; });
      toast('Could not save: ' + (r.error ? r.error.message : 'no access'), true);
    } else upsertLocal(t, r.data[0]);
    render();
    return !r.error;
  }
  async function insert(t, obj, quiet) {
    savingStart();
    var r = await sb.from(t).insert(obj).select();
    savingEnd();
    if (r.error) { toast('Could not add: ' + r.error.message, true); return null; }
    upsertLocal(t, r.data[0]);
    if (!quiet) render();
    return r.data[0];
  }
  async function del(t, k) {
    savingStart();
    var r = await sb.from(t).delete().eq(KEY[t] || 'id', k).select();
    savingEnd();
    if (r.error || !r.data || !r.data.length) { toast('Could not remove: ' + (r.error ? r.error.message : 'not allowed'), true); return; }
    removeLocal(t, k); render();
  }

  function applyChange(p) {
    var t = p.table;
    if (/^review_/.test(t)) { if (typeof rvApplyChange === 'function' && S.rvOn) rvApplyChange(p); return; }
    if (t === 'activity') {
      if (p.eventType === 'INSERT' && p.new && !S.activity.some(function (a) { return a.id === p.new.id; })) S.activity.unshift(p.new);
    } else if (S[t]) {
      if (p.eventType === 'DELETE') { var kc = KEY[t] || 'id'; if (p.old && p.old[kc] != null) removeLocal(t, p.old[kc]); }
      else if (p.new) upsertLocal(t, p.new);
    }
    scheduleRender();
  }
  var rTimer = null;
  function scheduleRender() { clearTimeout(rTimer); rTimer = setTimeout(render, 60); }

  function startRealtime() {
    stopRealtime();
    dbChan = sb.channel('portal-db')
      .on('postgres_changes', { event: '*', schema: 'public' }, applyChange)
      .subscribe(function (status) { S.live = status === 'SUBSCRIBED'; renderStatus(); });
    presChan = sb.channel('portal-presence', { config: { presence: { key: S.me.display_name } } });
    presChan.on('presence', { event: 'sync' }, function () {
      var st = presChan.presenceState(), o = {};
      Object.keys(st).forEach(function (k) { var a = st[k]; if (a && a.length) o[k] = a[a.length - 1]; });
      S.online = o; renderStatus();
    }).subscribe(function (status) { if (status === 'SUBSCRIBED') trackPresence(); });
  }
  function trackPresence() { if (presChan) try { presChan.track({ name: S.me.display_name, view: viewName(), at: Date.now() }); } catch (e) { } }
  function stopRealtime() { try { if (dbChan) sb.removeChannel(dbChan); if (presChan) sb.removeChannel(presChan); } catch (e) { } dbChan = presChan = null; S.live = false; }

  function stRedirectSites(kind, key, countySlug) {
    var c = siteCountyBySlug(countySlug) || defaultSiteCounty();
    var rest = '';
    if (key) rest = (kind === 'portal' ? 'portal/' : '') + encodeURIComponent(key);
    var dest = siteCountyHref(c, rest);
    if ((location.hash || '') !== dest) {
      try { history.replaceState(null, '', dest); } catch (e) { location.hash = dest; }
    }
    return { v: 'sites', county: c.slug, kind: kind || null, key: key || null };
  }
  // ---------------------------------------------------------------- routing
  function route() {
    var h = location.hash.replace(/^#\/?/, '');
    if (/access_token=|error_description=|type=/.test(h)) h = '';
    var p = h.split('/').map(function (x) { try { return decodeURIComponent(x); } catch (e) { return x; } });
    switch (p[0]) {
      case 'deal': return { v: 'deal', slug: p[1] };
      case 'deals': return { v: 'deals' };
      case 'todos': return { v: 'todos' };
      case 'partnership': return { v: 'partnership' };
      case 'sites': {
        var def = defaultSiteCounty();
        if (p[1] === 'review') return { v: 'sites', review: true };
        if (!p[1]) return stRedirectSites(null, null, def && def.slug);
        if (siteCountyBySlug(p[1])) {
          if (p[2] === 'portal') return { v: 'sites', county: p[1], kind: 'portal', key: p[3] || null };
          return { v: 'sites', county: p[1], kind: p[2] ? 'review' : null, key: p[2] || null };
        }
        if (p[1] === 'portal') return stRedirectSites('portal', p[2] || null);
        return stRedirectSites('review', p[1]);
      }
      case 'screening':
        if (S.rvOn) return stRedirectSites(p[1] ? 'from-screening' : null, p[1] || null);
        return { v: 'screening', code: p[1] || null };
      case 'templates': return { v: 'templates', id: p[1] || null };
      case 'lenders': return { v: 'lenders' };
      case 'investors': return { v: 'investors' };
      case 'activity': return { v: 'activity', focus: p[1] || null, focusKey: p[2] || null };
      case 'review':
        if (S.rvOn) return stRedirectSites('review', p[1] || null);
        return { v: 'review', key: p[1] || null };
      default: return { v: 'dash' };
    }
  }
  function viewName() {
    var r = route();
    if (r.v === 'deal') { var d = S.deals.find(function (x) { return x.slug === r.slug; }); return d ? d.name : 'a deal'; }
    if (r.v === 'sites') { var co = siteCountyBySlug(r.county) || defaultSiteCounty(); return (r.key || r.code) ? 'site ' + (r.key || r.code) : ((co && co.name) || 'Sites'); }
    if (r.v === 'screening' || r.v === 'review') return (r.key || r.code) ? 'site ' + (r.key || r.code) : 'Screening';
    if (r.v === 'templates') return 'Templates';
    if (r.v === 'lenders') return 'Lenders';
    if (r.v === 'investors') return 'Investors';
    return { dash: 'Dashboard', deals: 'Deals', todos: 'To-dos', partnership: 'Partnership', activity: 'Activity' }[r.v] || 'the portal';
  }
  function partnershipId() {
    return (S.partnership[0] && S.partnership[0].id) || 'c0c00000-0000-4000-8000-000000000001';
  }
  function isPartnershipTodo(t) {
    return !t.deal_id && (!t.area || t.area === 'Partnership');
  }
  function viewActivityLink(kind, key) {
    var href = kind === 'partnership' ? '#/activity/partnership' : '#/activity/' + encodeURIComponent(kind) + '/' + encodeURIComponent(key || '');
    return '<div class="actlink"><a href="' + href + '">View activity</a></div>';
  }

  // ---------------------------------------------------------------- components
  function todoRow(t) {
    var deal = t.deal_id ? dealById(t.deal_id) : null;
    var area = deal ? '<a class="chip" href="#/deal/' + esc(deal.slug) + '">' + esc(deal.name) + '</a>'
      : (isPartnershipTodo(t) ? '<a class="chip" href="#/partnership">Partnership</a>'
        : (t.area ? '<span class="chip">' + esc(t.area) + '</span>' : ''));
    return '<div class="todo' + (t.done ? ' done' : '') + '">' + chk('todos', t.id, 'done', t.done) +
      '<div class="tt">' + inl('todos', t.id, 'title', t.title, { req: 1, multi: 1 }) +
      '<div class="m">' + pill('todos', t.id, 'priority', t.priority, PRIORITY, 'Priority') +
      box('todos', t.id, 'owner', t.owner, ownerOpts(), 'Unassigned') +
      dateIn('todos', t.id, 'due_date', t.due_date) +
      inl('todos', t.id, 'due_label', t.due_label, { ph: 'timing', style: 'width:110px;font-size:12px' }) +
      inl('todos', t.id, 'status', t.status, { ph: 'status note', style: 'width:150px;font-size:12px' }) +
      area + edtag(t) + '</div></div>' + delBtn('todos', t.id, 'this to-do') + '</div>';
  }
  function todoAdd(dealId, area) {
    return '<div class="addrow"><input class="txt" data-add="todo" data-deal="' + esc(dealId || '') + '" data-area="' + esc(area || '') + '" placeholder="+ Add a to-do and press Enter"></div>';
  }
  function ownerSeg() {
    return '<div class="seg">' + ['All'].concat(ownerOpts()).map(function (o) {
      return '<button data-act="ownerFilter" data-v="' + esc(o) + '" class="' + (S.ownerFilter === o ? 'on' : '') + '">' + esc(o) + '</button>';
    }).join('') + '</div>';
  }
  function describe(a) {
    var who = '<b>' + esc(a.actor || 'Setup') + '</b>';
    var what = { deal: 'deal', site: 'site', todo: 'to-do', milestone: 'milestone', term: 'term', date: 'date', comment: 'comment', file: 'file link', parcel: 'APN' }[a.entity_type] || a.entity_type || '';
    var label = a.entity_label ? '<b>' + esc(a.entity_label) + '</b>' : '';
    if (a.table_name === 'setup') return who + ' ' + esc(a.entity_label);
    if (a.action === 'created') {
      if (a.entity_type === 'comment') return who + ' commented: ' + mentionHtml(a.entity_label || '');
      return who + ' added ' + what + ' ' + label;
    }
    if (a.action === 'deleted') return who + ' removed ' + what + ' ' + label;
    var ch = a.changes || {}, parts = [];
    Object.keys(ch).forEach(function (k) {
      var to = ch[k].to, fn = FIELD_NAMES[k] || k.replace(/_/g, ' ');
      if (k === 'done') parts.push(to ? 'checked off' : 'reopened');
      else if (k === 'flagged') parts.push(to ? 'flagged it: Look at this site' : 'cleared the flag');
      else if (k === 'archived_at') parts.push(to ? 'archived it' : 'restored it');
      else if (k === 'deleted_at') parts.push(to ? 'deleted a comment' : 'restored a comment');
      else if (LONG_FIELDS.indexOf(k) >= 0) parts.push('edited ' + fn);
      else if (to == null || to === '') parts.push('cleared ' + fn);
      else parts.push('set ' + fn + ' to <b>' + esc(typeof to === 'object' ? JSON.stringify(to) : to) + '</b>');
    });
    return who + ' ' + parts.join(', ') + ' on ' + what + ' ' + label;
  }
  function activityLink(a) {
    if (a.parent_type === 'deal') { var d = dealById(a.parent_id); return d ? '#/deal/' + d.slug : ''; }
    if (a.parent_type === 'site') { var s = siteById(a.parent_id); if (!s) return ''; return S.rvOn ? stHrefForPortal(s) : '#/screening/' + encodeURIComponent(s.code); }
    if (a.parent_type === 'partnership') return '#/partnership';
    if (a.entity_type === 'todo') return '#/todos';
    return '';
  }
  function whereLabel(a) {
    if (a.parent_type === 'deal') { var d = dealById(a.parent_id); return d ? d.name : 'Deal'; }
    if (a.parent_type === 'site') { var s = siteById(a.parent_id); return s ? 'Screening ' + s.code : 'Screening'; }
    if (a.parent_type === 'partnership') return 'Partnership';
    if (a.entity_type === 'todo') return 'To-dos';
    return 'Portal';
  }
  function feed(list) {
    return '<div class="feed">' + list.map(function (a) {
      var href = activityLink(a);
      return '<div class="fi">' + av(a.actor, 'sm') + '<div style="min-width:0;flex:1"><div class="tx">' + describe(a) + '</div><div class="ts">' +
        esc(ago(a.at)) + ' · ' + (href ? '<a href="' + href + '">' + esc(whereLabel(a)) + '</a>' : esc(whereLabel(a))) + '</div></div></div>';
    }).join('') + '</div>';
  }
  function commentsBlock(type, id) {
    var list = S.comments.filter(function (c) { return c.entity_type === type && c.entity_id === id && !c.deleted_at; })
      .sort(function (a, b) { return String(a.created_at).localeCompare(String(b.created_at)); });
    var key = type + ':' + id;
    var h = list.map(function (c) {
      var mine = S.me && c.author === S.me.display_name;
      var body = S.editComment === c.id
        ? '<textarea class="txt" data-cedit="' + esc(c.id) + '" rows="3">' + esc(c.body) + '</textarea><div class="row" style="display:flex;gap:6px;margin-top:6px"><button class="btn sm pri" data-act="cSave" data-id="' + esc(c.id) + '">Save</button><button class="btn sm" data-act="cCancel">Cancel</button></div>'
        : '<p>' + mentionHtml(c.body) + '</p>';
      return '<div class="cm">' + av(c.author) + '<div class="bd"><div class="hd2"><b>' + esc(c.author || '') + '</b><span>' + esc(ago(c.created_at)) +
        (c.edited_at ? ' · edited' : '') + (c.source === 'map' ? ' · from map' : '') + '</span>' +
        (mine && S.editComment !== c.id ? '<span class="acts"><button data-act="cEdit" data-id="' + esc(c.id) + '">Edit</button><button data-act="cDel" data-id="' + esc(c.id) + '">Delete</button></span>' : '') +
        '</div>' + body + '</div></div>';
    }).join('');
    var names = others().map(function (m) { return '@' + m.display_name; }).join(' or ');
    return '<div class="cmts">' + h + '<div class="compose"><textarea data-compose="' + esc(key) + '" placeholder="Write a comment. Type @ to mention ' + esc(names || 'your partner') + '.">' + esc(S.drafts[key] || '') + '</textarea>' +
      '<div class="row"><span class="muted small" style="margin-right:auto">Mentions show up on the dashboard under Mentions for you. Ctrl+Enter to post.</span><button class="btn pri sm" data-act="cPost" data-key="' + esc(key) + '">Comment</button></div></div></div>';
  }
  function filesBlock(type, id) {
    var list = S.files.filter(function (f) { return f.entity_type === type && f.entity_id === id; }).sort(function (a, b) { return (a.sort - b.sort) || String(a.created_at).localeCompare(String(b.created_at)); });
    var h = list.map(function (f) {
      var u = safeUrl(f.url), pv = f.provider || provider(f.url);
      return '<div class="link"><div class="ic ' + esc(pv) + '">' + esc((PROV_LABEL[pv] || 'Link').charAt(0)) + '</div><div class="tt">' +
        inl('files', f.id, 'title', f.title, { req: 1, b: 1 }) + inl('files', f.id, 'url', f.url, { req: 1, cls: 'small muted', type: 'url' }) + '</div>' +
        (u ? '<a class="btn sm" href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">Open</a>' : '') + delBtn('files', f.id, 'this link') + '</div>';
    }).join('');
    return h + '<div class="addrow" style="flex-wrap:wrap"><input class="txt" style="flex:1 1 160px" data-fnew="title" data-key="' + esc(type + ':' + id) + '" placeholder="Link name"><input class="txt" style="flex:2 1 220px" data-fnew="url" data-key="' + esc(type + ':' + id) + '" placeholder="https:// Drive or SharePoint link"><button class="btn" data-act="fAdd" data-type="' + esc(type) + '" data-id="' + esc(id) + '">+ Add link</button></div>';
  }
  function folderRow(t, row) {
    var u = safeUrl(row.storage_url);
    var driveLabel = t === 'deals' ? "Peter's Google Drive folder" : 'Folder link (Drive or SharePoint)';
    var h = '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><div style="flex:1;min-width:200px"><label class="field"><span>' + driveLabel + '</span>' +
      inl(t, row.id, 'storage_url', row.storage_url, { ph: 'Paste a https:// folder link', type: 'url' }) + '</label></div>' +
      (u ? '<a class="btn" href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">Open folder &#8599;</a>' : '') + '</div>';
    if (t === 'deals') {
      var su = safeUrl(row.sharepoint_folder_url);
      h += '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px"><div style="flex:1;min-width:200px"><label class="field"><span>Brad\'s SharePoint folder</span>' +
        inl('deals', row.id, 'sharepoint_folder_url', row.sharepoint_folder_url, { ph: 'Paste a https:// SharePoint folder link', type: 'url' }) + '</label></div>' +
        (su ? '<a class="btn" href="' + esc(su) + '" target="_blank" rel="noopener noreferrer">Open folder &#8599;</a>' : '') + '</div>';
    }
    return h;
  }

  // ---------------------------------------------------------------- views
  function vDash() {
    var deals = activeDeals(), sites = activeSites(), open = liveTodos().filter(function (t) { return !t.done; });
    var flagged = sites.filter(function (s) { return s.flagged; });
    var inScreen = sites.filter(function (s) { return s.status !== 'Pass'; });
    var cats = {}; inScreen.forEach(function (s) { var c = s.category || 'Added'; cats[c] = (cats[c] || 0) + 1; });
    var byOwner = {}; open.forEach(function (t) { var o = t.owner || 'Unassigned'; byOwner[o] = (byOwner[o] || 0) + 1; });
    var hr = new Date().getHours(), greet = hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
    var dates = S.key_dates.slice().sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
    var td = sortTodos(open.filter(function (t) { return ownerMatch(t.owner); })).slice(0, 8);
    var me = S.me.display_name, seen = +(localStorage.getItem('portal.mentionsSeen.' + me) || 0);
    var cutoff = Date.now() - 30 * 86400000;
    var mentions = S.comments.filter(function (c) { return !c.deleted_at && c.author !== me && (c.mentions || []).indexOf(me) >= 0 && new Date(c.created_at).getTime() > cutoff; })
      .sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); });
    var unread = mentions.filter(function (c) { return new Date(c.created_at).getTime() > seen; }).length;
    var h = '<div class="hd"><div><h1>' + greet + ', ' + esc(me) + '</h1><div class="sub">' + esc(DOW[new Date().getDay()] + ', ' + fmtDate(todayISO())) + '</div></div>' +
      '<div class="r"><a class="btn" href="#/todos">+ Add to-do</a><a class="btn" href="' + (S.rvOn ? '#/sites' : '#/screening') + '" data-act="openAddSite">+ Add site</a><button class="btn pri" data-act="addDeal">+ Add deal</button></div></div>';
    h += '<div class="grid g4" style="margin-bottom:16px">' +
      '<a class="card met" href="#/deals"><div class="l">Active deals</div><div class="v">' + deals.length + '</div><div class="d">' + esc(deals.map(function (d) { return d.name + (d.status ? ' · ' + d.status : ''); }).join('; ')) + '</div></a>' +
      '<a class="card met" href="' + (S.rvOn ? '#/sites' : '#/screening') + '"><div class="l">Sites in screening</div><div class="v">' + inScreen.length + '</div><div class="d">' + esc(Object.keys(cats).map(function (k) { return cats[k] + ' ' + k.toLowerCase(); }).join(' · ')) + '</div></a>' +
      '<a class="card met" href="#/todos"><div class="l">Open to-dos</div><div class="v">' + open.length + '</div><div class="d">' + esc(Object.keys(byOwner).map(function (k) { return k + ' ' + byOwner[k]; }).join(' · ')) + '</div></a>' +
      '<a class="card met" href="' + (S.rvOn ? '#/sites' : '#/screening') + '" data-act="showFlagged"><div class="l">Flagged: Look at this</div><div class="v">' + flagged.length + '</div><div class="d">' + esc(flagged.slice(0, 3).map(function (s) { return s.code + ' ' + (s.jurisdiction || ''); }).join(' · ')) + '</div></a></div>';
    h += '<div class="grid g2"><div class="stack">';
    h += '<div class="card"><div class="ch"><h2>Upcoming dates</h2><div class="r"><button class="btn link" data-act="addDate">+ Add date</button></div></div>' +
      dates.map(function (k) {
        var d = parseD(k.date);
        return '<div class="date-row"><div class="dbox"><span>' + (d ? MON[d.getMonth()] : '') + '</span><b>' + (d ? d.getDate() : '') + '</b></div><div style="flex:1;min-width:0">' +
          inl('key_dates', k.id, 'title', k.title, { req: 1, b: 1 }) + inl('key_dates', k.id, 'detail', k.detail, { ph: 'details', cls: 'small', multi: 1 }) +
          '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:3px 0 0 4px">' + dateIn('key_dates', k.id, 'date', k.date) + inl('key_dates', k.id, 'time_label', k.time_label, { ph: 'time', style: 'width:120px;font-size:12px' }) + edtag(k) + '</div></div>' +
          pill('key_dates', k.id, 'kind', k.kind, DATE_KINDS, 'Type') + delBtn('key_dates', k.id, 'this date') + '</div>';
      }).join('') + '</div>';
    h += '<div class="card"><div class="ch"><h2>Top to-dos</h2><div class="r">' + ownerSeg() + '<a class="btn link" href="#/todos">All to-dos</a></div></div>' +
      td.map(todoRow).join('') + todoAdd(null, 'Partnership') + '</div>';
    h += '</div><div class="stack">';
    if (mentions.length) {
      h += '<div class="card"><div class="ch"><h2>Mentions for you' + (unread ? ' <span class="chip" style="background:var(--accbg);color:var(--acc)">' + unread + ' new</span>' : '') + '</h2><div class="r">' + (unread ? '<button class="btn link" data-act="mentionsRead">Mark read</button>' : '') + '</div></div><div class="feed">' +
        mentions.slice(0, 6).map(function (c) {
          var dl = c.entity_type === 'deal' ? dealById(c.entity_id) : null, st = c.entity_type === 'site' ? siteById(c.entity_id) : null;
          var href = dl ? '#/deal/' + dl.slug : st ? '#/screening/' + encodeURIComponent(st.code) : (c.entity_type === 'partnership' ? '#/partnership' : '');
          var where = dl ? dl.name : st ? 'Site ' + st.code : (c.entity_type === 'partnership' ? 'Partnership' : 'Portal');
          return '<div class="fi">' + av(c.author, 'sm') + '<div style="flex:1;min-width:0"><div class="tx"><b>' + esc(c.author) + '</b>: ' + mentionHtml(c.body) + '</div><div class="ts">' + esc(ago(c.created_at)) + ' · <a href="' + href + '">' + esc(where) + '</a></div></div></div>';
        }).join('') + '</div></div>';
    }
    h += '<div class="card"><div class="ch"><h2>Active deals</h2><div class="r"><button class="btn link" data-act="addDeal">+ Add deal</button></div></div>' +
      deals.map(function (d) {
        return '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:6px 0"><div style="flex:1;min-width:140px"><a href="#/deal/' + esc(d.slug) + '"><b>' + esc(d.name) + '</b></a><div class="muted small">' + edtag(d) + '</div></div>' + pill('deals', d.id, 'status', d.status, DEAL_STATUS, 'Status') + '</div>';
      }).join('') + '</div>';
    if (flagged.length) {
      h += '<div class="card"><div class="ch"><h2>&#9873; Flagged sites</h2></div>' + flagged.map(function (s) {
        return '<div style="display:flex;gap:10px;padding:7px 0;border-top:1px solid var(--line2);align-items:flex-start;flex-wrap:wrap">' + av(s.flagged_by, 'sm') + '<div style="flex:1;min-width:0"><a href="#/screening/' + encodeURIComponent(s.code) + '"><b>' + esc(s.code) + '</b> ' + esc(s.jurisdiction || '') + '</a><div class="muted small">' + esc(s.flag_note || 'Look at this site') + ' · ' + esc(s.flagged_by || '') + ', ' + esc(ago(s.flagged_at)) + '</div></div>' + (function () { var c = reviewCoordsFor(s); return c ? '<div class="r">' + mapsLinks(c.lat, c.lon, 'btn sm', true) + '</div>' : ''; })() + '</div>';
      }).join('') + '</div>';
    }
    h += '</div></div>';
    return h;
  }

  function vTodos() {
    var list = sortTodos(liveTodos().filter(function (t) { return ownerMatch(t.owner) && (S.todoShowDone || !t.done); }));
    var doneN = liveTodos().filter(function (t) { return t.done; }).length;
    return '<div class="hd"><div><h1>To-dos</h1></div></div>' +
      '<div class="card"><div class="ch">' + ownerSeg() + '<div class="r"><label class="small muted" style="display:flex;gap:6px;align-items:center"><input type="checkbox" data-act="toggleDone"' + (S.todoShowDone ? ' checked' : '') + '> Show done (' + doneN + ')</label></div></div>' +
      list.map(todoRow).join('') + todoAdd(null, 'Partnership') + '</div>';
  }

  function vPartnership() {
    var id = partnershipId(), row = S.partnership[0] || { id: id, notes: '' };
    var td = sortTodos(liveTodos().filter(function (t) { return isPartnershipTodo(t) && ownerMatch(t.owner) && (S.todoShowDone || !t.done); }));
    var files = S.files.filter(function (f) { return f.entity_type === 'partnership' && f.entity_id === id; });
    var h = '<div class="hd"><div><h1>Partnership</h1></div></div>';
    h += '<div class="grid g2"><div class="stack">';
    h += '<div class="card"><div class="ch"><h2>To-dos</h2><div class="r">' + ownerSeg() + '<label class="small muted" style="display:flex;gap:6px;align-items:center"><input type="checkbox" data-act="toggleDone"' + (S.todoShowDone ? ' checked' : '') + '> Show done</label></div></div>' +
      td.map(todoRow).join('') + todoAdd(null, 'Partnership') + '</div>';
    h += '</div><div class="stack">';
    h += '<div class="card"><div class="ch"><h2>Notes</h2><div class="r">' + edtag(row) + '</div></div>' + inl('partnership', row.id, 'notes', row.notes, { multi: 1, ph: 'Shared notes for the partnership', style: 'min-height:120px' }) + '</div>';
    h += '<div class="card"><div class="ch"><h2>Comments</h2></div>' + commentsBlock('partnership', id) + '</div>';
    h += '<div class="card"><div class="ch"><h2>Files (links)</h2></div>';
    h += filesBlock('partnership', id) + '</div>';
    h += '</div></div>';
    h += viewActivityLink('partnership');
    return h;
  }

  function vDeals() {
    var deals = activeDeals();
    return '<div class="hd"><div><h1>Deals</h1></div><div class="r"><button class="btn pri" data-act="addDeal">+ Add deal</button></div></div><div class="stack">' +
      deals.map(function (d) {
        var open = liveTodos().filter(function (t) { return t.deal_id === d.id && !t.done; }).length;
        return '<div class="card"><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><div style="flex:1;min-width:180px"><a href="#/deal/' + esc(d.slug) + '"><h2>' + esc(d.name) + '</h2></a><div class="muted small">' + esc(d.location || '') + '</div><div class="small muted">' + open + ' open to-dos · ' + edtag(d) + '</div></div>' + pill('deals', d.id, 'status', d.status, DEAL_STATUS, 'Status') + '<a class="btn sm" href="#/deal/' + esc(d.slug) + '">Open</a></div></div>';
      }).join('') + '</div>';
  }

  function vDeal(slug) {
    var d = S.deals.find(function (x) { return x.slug === slug; });
    if (!d) return '<div class="card">That deal was not found. <a href="#/deals">See all deals</a></div>';
    var terms = S.deal_terms.filter(function (t) { return t.deal_id === d.id; }).sort(function (a, b) { return a.sort - b.sort || String(a.created_at).localeCompare(b.created_at); });
    var ms = S.milestones.filter(function (m) { return m.deal_id === d.id; }).sort(function (a, b) { return a.sort - b.sort || String(a.created_at).localeCompare(b.created_at); });
    var td = sortTodos(liveTodos().filter(function (t) { return t.deal_id === d.id && ownerMatch(t.owner) && (S.todoShowDone || !t.done); }));
    var linkedSite = (S.rvSites || []).find(function (x) { return x.deal_id === d.id && x.lat != null && x.lon != null; });
    var h = '<div class="hd"><div style="flex:1;min-width:260px"><div class="muted small"><a href="#/deals">Deals</a> &rsaquo;</div>' + inl('deals', d.id, 'name', d.name, { req: 1, h1: 1 }) +
      inl('deals', d.id, 'location', d.location, { ph: 'Location', cls: 'sub', multi: 1 }) +
      (linkedSite ? '<div class="r" style="margin-top:6px">' + mapsLinks(linkedSite.lat, linkedSite.lon, 'btn sm') + '</div>' : '') + '</div>' +
      '<div class="r" style="flex-direction:column;align-items:flex-end"><div class="muted small">STATUS</div>' + pill('deals', d.id, 'status', d.status, DEAL_STATUS, 'Status') + edtag(d) + '</div></div>';
    h += '<div class="grid g2"><div class="stack">';
    h += '<div class="card"><div class="ch"><h2>Summary</h2></div>' + inl('deals', d.id, 'summary', d.summary, { multi: 1, ph: 'Site, seller, buyer' }) + '<div style="margin-top:10px">' + folderRow('deals', d) + '</div></div>';
    h += '<div class="card"><div class="ch"><h2>Terms</h2><div class="r"><button class="btn link" data-act="addTerm" data-id="' + esc(d.id) + '">+ Add term</button></div></div><div class="kv">' +
      terms.map(function (t, i) {
        var f = i === 0 ? ' first' : '';
        return '<div class="k' + f + '">' + inl('deal_terms', t.id, 'label', t.label, { req: 1 }) + '</div><div class="v' + f + '">' + inl('deal_terms', t.id, 'value', t.value, { multi: 1, ph: 'value' }) + '</div><div class="' + f.trim() + '">' + delBtn('deal_terms', t.id, 'the ' + t.label + ' term') + '</div>';
      }).join('') + '</div></div>';
    h += '<div class="card"><div class="ch"><h2>Schedule and milestones</h2></div>' +
      ms.map(function (m) {
        return '<div class="ms">' + chk('milestones', m.id, 'done', m.done) + '<div class="tt">' + inl('milestones', m.id, 'title', m.title, { req: 1, b: 1 }) +
          inl('milestones', m.id, 'detail', m.detail, { multi: 1, ph: 'details', cls: 'small muted' }) +
          '<div class="meta">' + inl('milestones', m.id, 'due_label', m.due_label, { ph: 'timing', style: 'width:200px;font-size:12px' }) + dateIn('milestones', m.id, 'due_date', m.due_date) + box('milestones', m.id, 'owner', m.owner, ownerOpts(), 'Owner') + '</div></div>' + delBtn('milestones', m.id, 'this milestone') + '</div>';
      }).join('') + '<div class="addrow"><input class="txt" data-add="milestone" data-deal="' + esc(d.id) + '" placeholder="+ Add a milestone and press Enter"></div></div>';
    h += '<div class="card"><div class="ch"><h2>To-dos</h2><div class="r">' + ownerSeg() + '<label class="small muted" style="display:flex;gap:6px;align-items:center"><input type="checkbox" data-act="toggleDone"' + (S.todoShowDone ? ' checked' : '') + '> Show done</label></div></div>' + td.map(todoRow).join('') + todoAdd(d.id, '') + '</div>';
    h += '</div><div class="stack">';
    h += '<div class="card"><div class="ch"><h2>Notes</h2><div class="r">' + edtag(d) + '</div></div>' + inl('deals', d.id, 'notes', d.notes, { multi: 1, ph: 'Shared notes', style: 'min-height:120px' }) + '</div>';
    h += '<div class="card"><div class="ch"><h2>Comments</h2></div>' + commentsBlock('deal', d.id) + '</div>';
    h += '<div class="card"><div class="ch"><h2>Files (links)</h2></div>' + filesBlock('deal', d.id) + '</div>';
    h += '<div style="text-align:right"><button class="btn sm danger" data-act="archiveDeal" data-id="' + esc(d.id) + '">Archive deal</button></div>';
    h += '</div></div>';
    h += typeof ddDealSection === 'function' ? ddDealSection(d) : '';
    h += viewActivityLink('deal', d.slug);
    return h;
  }

  function filteredSites() {
    var f = S.f, q = f.q.trim().toLowerCase();
    var parcelsBySite = {};
    if (q) S.site_parcels.forEach(function (p) { (parcelsBySite[p.site_id] = parcelsBySite[p.site_id] || []).push(p.apn); });
    return activeSites().filter(function (s) {
      if (f.status && (f.status === '_none' ? s.status : s.status !== f.status)) return false;
      if (f.priority && (f.priority === '_none' ? s.priority : s.priority !== f.priority)) return false;
      if (f.owner && (f.owner === '_none' ? s.owner : s.owner !== f.owner)) return false;
      if (f.cat && s.category !== f.cat) return false;
      if (f.flagged && !s.flagged) return false;
      if (q) {
        var hay = [s.code, s.jurisdiction, s.county, s.apn_text, s.zone, s.contact, s.notes, s.category, s.status, s.owner, (parcelsBySite[s.id] || []).join(' ')].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0 && hay.replace(/-/g, '').indexOf(q.replace(/-/g, '')) < 0) return false;
      }
      return true;
    }).sort(function (a, b) { return (a.rank == null ? 9999 : a.rank) - (b.rank == null ? 9999 : b.rank) || String(a.code).localeCompare(b.code); });
  }
  function commentCount(type, id) { return S.comments.filter(function (c) { return c.entity_type === type && c.entity_id === id && !c.deleted_at; }).length; }
  function flagBtn(s) {
    return '<button class="btn sm flag' + (s.flagged ? ' on' : '') + '" data-act="flag" data-id="' + esc(s.id) + '" title="' + (s.flagged ? 'Flagged by ' + esc(s.flagged_by || '') + '. Click to clear.' : 'Flag: look at this site') + '">&#9873; ' + (s.flagged ? esc(s.flagged_by || 'Flagged') : 'Look at this') + '</button>';
  }
  var CHIP_STYLE = { ok: 'background:var(--okbg);color:var(--ok)', info: 'background:var(--infobg);color:var(--info)', warn: 'background:var(--warnbg);color:var(--warn)', bad: 'background:var(--badbg);color:var(--bad)' };
  function catChip(c) { return c ? '<span class="chip" style="' + (CHIP_STYLE[TONE[c]] || '') + '">' + esc(c) + '</span>' : '<span class="chip">Added</span>'; }
  function sitesBody() {
    var list = filteredSites(), mobile = window.innerWidth < 760;
    if (!list.length) return '<div style="padding:16px" class="muted">No sites match these filters.</div>';
    if (mobile) {
      return '<div class="cards">' + list.map(function (s) {
        var n = commentCount('site', s.id);
        return '<div class="sc"><div style="display:flex;gap:8px;align-items:baseline"><button class="site-link" data-act="openSite" data-code="' + esc(s.code) + '">' + esc(s.code) + '</button><span class="muted small">' + esc(s.jurisdiction || '') + '</span><span class="muted small" style="margin-left:auto">' + (s.acres != null ? esc(Number(s.acres).toFixed(2)) + ' ac' : '') + (s.est_units ? ' · ' + esc(s.est_units) + ' u' : '') + '</span></div>' +
          '<div class="row">' + catChip(s.category) + pill('sites', s.id, 'status', s.status, SITE_STATUS, 'Status') + pill('sites', s.id, 'priority', s.priority, PRIORITY, 'Priority') + box('sites', s.id, 'owner', s.owner, ownerOpts(), 'Owner') + '</div>' +
          '<div style="margin-top:6px">' + inl('sites', s.id, 'notes', s.notes, { multi: 1, ph: 'Notes', cls: 'small' }) + '</div>' +
          '<div class="row">' + flagBtn(s) + '<button class="btn sm" data-act="openSite" data-code="' + esc(s.code) + '">&#128172; ' + (n || 'Comment') + '</button>' + edtag(s) + '</div></div>';
      }).join('') + '</div>';
    }
    return '<div class="tbl-scroll"><div class="tbl-top" aria-hidden="true"><div class="tbl-top-inner"></div></div><div class="tbl-wrap"><table class="t"><thead><tr><th class="col-num">#</th><th class="col-site">Site</th><th style="text-align:right">Acres</th><th style="text-align:right">Units</th><th>Screen</th><th>Status</th><th>Priority</th><th>Owner</th><th>Contact</th><th>Notes</th><th>Flag</th><th></th><th>Edited</th></tr></thead><tbody>' +
      list.map(function (s) {
        var n = commentCount('site', s.id);
        return '<tr class="' + (s.flagged ? 'flagged' : '') + '"><td class="n muted col-num">' + esc(s.rank == null ? '' : s.rank) + '</td>' +
          '<td class="col-site" style="min-width:110px"><button class="site-link" data-act="openSite" data-code="' + esc(s.code) + '">' + esc(s.code) + '</button><div class="muted small">' + esc(s.jurisdiction || '') + '</div></td>' +
          '<td class="n">' + (s.acres != null ? esc(Number(s.acres).toFixed(2)) : '') + '</td><td class="n">' + esc(s.est_units == null ? '' : s.est_units) + '</td>' +
          '<td>' + catChip(s.category) + '</td>' +
          '<td>' + pill('sites', s.id, 'status', s.status, SITE_STATUS, 'Status') + '</td><td>' + pill('sites', s.id, 'priority', s.priority, PRIORITY, 'Priority') + '</td><td>' + box('sites', s.id, 'owner', s.owner, ownerOpts(), 'Owner') + '</td>' +
          '<td style="min-width:150px;max-width:200px">' + inl('sites', s.id, 'contact', s.contact, { multi: 1, ph: '+ add contact', cls: 'small' }) + '</td>' +
          '<td style="min-width:220px;max-width:320px">' + inl('sites', s.id, 'notes', s.notes, { multi: 1, ph: '+ add notes', cls: 'small' }) + '</td>' +
          '<td>' + flagBtn(s) + '</td><td><button class="btn sm link cmt" data-act="openSite" data-code="' + esc(s.code) + '">&#128172; ' + (n || 'Add') + '</button></td><td>' + edtag(s).replace('Last edited by ', '') + '</td></tr>';
      }).join('') + '</tbody></table></div></div>';
  }
  function filterSelect(k, all, noneLabel, list) {
    var f = S.f;
    return '<select class="box" data-filter="' + k + '"><option value="">' + esc(all) + '</option>' + (noneLabel ? '<option value="_none"' + (f[k] === '_none' ? ' selected' : '') + '>' + esc(noneLabel) + '</option>' : '') +
      list.map(function (x) { return '<option' + (f[k] === x ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('') + '</select>';
  }
  function toolCard(href, ic, title, sub) {
    if (!href) return '';
    return '<a class="tool" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer"><div class="ic">' + ic + '</div><div class="tt"><b>' + esc(title) + '</b><small>' + esc(sub) + '</small></div><span class="btn sm">Open &#8599;</span></a>';
  }
  function vScreening(code) {
    var f = S.f;
    var h = '<div class="hd"><div><h1>Site screening</h1><div class="sub">' + activeSites().length + ' sites</div></div>' +
      '<div class="r"><button class="btn" data-act="exportCsv">Export CSV</button><button class="btn pri" data-act="toggleAddSite">+ Add site</button></div></div>';
    h += '<div class="tools">' +
      toolCard(CFG.syncMapUrl || screeningToolUrl(), '&#128506;', 'Screening Tool', 'Shared status, notes, flags and comments') +
      (siteCountyBySlug('orange') ? toolCard(siteCountyBySlug('orange').mapUrl, '&#128506;', 'Orange County Screening Map', 'Inland OC AB 1751 screen · shared status, notes, flags and comments') : '') +
      (siteCountyBySlug('san-mateo') ? toolCard(siteCountyBySlug('san-mateo').mapUrl, '&#128506;', 'Bay Area Screening Map', 'San Mateo + Santa Clara AB 1751 screen · shared status, notes, flags and comments') : '') +
      (siteCountyBySlug('contra-costa') ? toolCard(siteCountyBySlug('contra-costa').mapUrl, '&#128506;', 'Contra Costa Screening Map', 'Contra Costa County AB 1751 screen · shared status, notes, flags and comments') : '') +
      (siteCountyBySlug('riverside') ? toolCard(siteCountyBySlug('riverside').mapUrl, '&#128506;', 'Riverside County Screening Map', 'Western Riverside AB 1751 screen · shared status, notes, flags and comments') : '') +
      toolCard(CFG.mapUrl, '&#128506;', 'San Diego County Site Map', String(CFG.mapUrl || '').replace(/^https:\/\//, '')) +
      toolCard(CFG.reviewMapUrl, '&#128221;', 'Review Map (notes, grading, CSV export)', String(CFG.reviewMapUrl || '').replace(/^https:\/\//, '')) + '</div>';
    if (S.addSite) {
      h += '<div class="card" style="margin-bottom:16px"><div class="ch"><h2>Add a site</h2><div class="r"><button class="x" data-act="toggleAddSite">&times;</button></div></div><div class="two">' +
        '<label class="field"><span>Site ID (required, e.g. S40)</span><input class="txt" data-ns="code"></label>' +
        '<label class="field"><span>Jurisdiction</span><input class="txt" data-ns="jurisdiction"></label>' +
        '<label class="field"><span>APN(s), comma separated</span><input class="txt" data-ns="apns" placeholder="e.g. 183-131-23, 183-131-24"></label>' +
        '<label class="field"><span>County</span><select class="txt" data-ns="county"><option>San Diego</option><option>Orange</option><option>San Mateo</option><option>Santa Clara</option><option>Contra Costa</option><option>Riverside</option><option>Other</option></select></label>' +
        '<label class="field"><span>Acres</span><input class="txt" data-ns="acres" inputmode="decimal"></label>' +
        '<label class="field"><span>Est. units</span><input class="txt" data-ns="est_units" inputmode="numeric"></label>' +
        '</div><div style="margin-top:10px"><button class="btn pri" data-act="createSite">Add site</button></div></div>';
    }
    h += '<div class="card" style="padding:0;overflow:hidden"><div class="toolbar">' +
      '<input class="search" style="max-width:260px" data-filter="q" placeholder="Search sites, APN, notes" value="' + esc(f.q) + '">' +
      filterSelect('status', 'All statuses', 'No status yet', SITE_STATUS) + filterSelect('priority', 'All priorities', 'No priority yet', PRIORITY) +
      filterSelect('owner', 'All owners', 'Unassigned', ownerOpts()) + filterSelect('cat', 'All screen results', null, CATEGORIES) +
      '<label class="small" style="display:flex;gap:6px;align-items:center;color:var(--warn);font-weight:600"><input type="checkbox" data-filter="flagged"' + (f.flagged ? ' checked' : '') + '> &#9873; Flagged only</label>' +
      '<span class="muted small" id="site-count" style="margin-left:auto"></span></div><div id="sites-body">' + sitesBody() + '</div></div>';
    if (code) h += siteDrawer(code);
    return h;
  }
  function siteDrawer(code) {
    var s = S.sites.find(function (x) { return x.code === code; });
    if (!s) return '<div class="scrim" data-act="closeSite"></div><div class="drawer" id="drawer"><p>Site ' + esc(code) + ' was not found.</p><button class="btn" data-act="closeSite">Close</button></div>';
    var list = filteredSites(), i = list.findIndex(function (x) { return x.id === s.id; });
    var prev = i > 0 ? list[i - 1].code : null, next = i >= 0 && i < list.length - 1 ? list[i + 1].code : null;
    var parcels = S.site_parcels.filter(function (p) { return p.site_id === s.id; });
    var h = '<div class="scrim" data-act="closeSite"></div><div class="drawer" id="drawer">';
    h += '<div style="display:flex;gap:10px;align-items:flex-start"><div style="flex:1;min-width:0"><div class="muted small">Site' + (s.rank ? ' · rank ' + esc(s.rank) : '') + (s.source === 'map' ? ' · added from the map' : '') + '</div>' +
      inl('sites', s.id, 'code', s.code, { req: 1, h1: 1 }) + inl('sites', s.id, 'jurisdiction', s.jurisdiction, { ph: 'Jurisdiction', cls: 'sub' }) + '</div>' +
      '<div style="display:flex;gap:6px">' + (prev ? '<button class="btn sm" data-act="openSite" data-code="' + esc(prev) + '">&lsaquo; Prev</button>' : '') + (next ? '<button class="btn sm" data-act="openSite" data-code="' + esc(next) + '">Next &rsaquo;</button>' : '') + '<button class="btn sm" data-act="closeSite">&times;</button></div></div>';
    h += '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' + pill('sites', s.id, 'status', s.status, SITE_STATUS, 'Status') + pill('sites', s.id, 'priority', s.priority, PRIORITY, 'Priority') + box('sites', s.id, 'owner', s.owner, ownerOpts(), 'Owner') + box('sites', s.id, 'grade', s.grade, GRADES, 'Grade') + flagBtn(s) + edtag(s) + '</div>';
    if (s.flagged) h += '<div class="callout"><b>&#9873; Look at this site</b> · ' + esc(s.flagged_by || '') + ', ' + esc(ago(s.flagged_at)) + inl('sites', s.id, 'flag_note', s.flag_note, { multi: 1, ph: 'Why? (optional note)' }) + '</div>';
    var fl = function (label, inner) { return '<label class="field"><span>' + label + '</span>' + inner + '</label>'; };
    h += '<div class="sec"><h3>Details</h3><div class="two">' +
      fl('Screen result', box('sites', s.id, 'category', s.category, CATEGORIES, 'Not set')) +
      fl('County', inl('sites', s.id, 'county', s.county)) +
      fl('Acres', inl('sites', s.id, 'acres', s.acres, { type: 'num' })) +
      fl('Est. units', inl('sites', s.id, 'est_units', s.est_units, { type: 'int' })) +
      fl('Zoning', inl('sites', s.id, 'zone', s.zone)) +
      fl('APNs (as written)', inl('sites', s.id, 'apn_text', s.apn_text, { multi: 1 })) +
      fl('Price signal', inl('sites', s.id, 'price_signal', s.price_signal, { multi: 1, ph: '+ add' })) +
      fl('Assessed', inl('sites', s.id, 'assessed', s.assessed, { multi: 1, ph: '+ add' })) +
      '</div><div style="margin-top:6px">' + fl('Owner / contact', inl('sites', s.id, 'contact', s.contact, { multi: 1, ph: '+ add contact' })) + '</div>' +
      '<div style="margin-top:6px">' + fl('Notes (shared with the map)', inl('sites', s.id, 'notes', s.notes, { multi: 1, ph: '+ add notes' })) + '</div></div>';
    h += '<div class="sec"><h3>Map parcels (APNs that link this site to the screening map)</h3><div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
      parcels.map(function (p) { return '<span class="chip">' + esc(p.apn) + ' <button class="x" style="font-size:13px;padding:0 2px" data-act="del" data-t="site_parcels" data-id="' + esc(p.apn) + '" data-label="APN ' + esc(p.apn) + ' from this site">&times;</button></span>'; }).join('') +
      '<input class="txt" style="width:180px;padding:4px 8px" data-addapn="' + esc(s.id) + '" placeholder="+ APN, press Enter"></div>' +
      '<div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">' + screeningToolBtn(mapLink(s), 'btn sm') +
      screeningToolBtn(CFG.reviewMapUrl ? mapLink(s, CFG.reviewMapUrl) : '', 'btn sm') +
      (function () { var c = reviewCoordsFor(s); return c ? mapsLinks(c.lat, c.lon, 'btn sm') : ''; })() + '</div></div>';
    h += '<div class="sec"><h3>Files</h3>' + folderRow('sites', s) + '<div style="margin-top:6px">' + filesBlock('site', s.id) + '</div></div>';
    h += '<div class="sec"><h3>Comments</h3>' + commentsBlock('site', s.id) + '</div>';
    h += '<div style="text-align:right"><button class="btn sm danger" data-act="archiveSite" data-id="' + esc(s.id) + '">Archive site</button></div>';
    h += viewActivityLink('site', s.code);
    return h + '</div>';
  }
  function vActivity() {
    var r = route();
    var list = S.activity.filter(function (a) { return S.actFilter === 'All' || a.actor === S.actFilter; });
    var sub = '';
    var back = '';
    if (r.focus === 'deal' && r.focusKey) {
      var d = S.deals.find(function (x) { return x.slug === r.focusKey; });
      list = list.filter(function (a) { return a.parent_type === 'deal' && d && a.parent_id === d.id; });
      sub = 'Activity for ' + (d ? d.name : r.focusKey);
      back = '<a class="btn link" href="#/activity">All activity</a>';
    } else if (r.focus === 'site' && r.focusKey) {
      var st = S.sites.find(function (x) { return x.code === r.focusKey; });
      list = list.filter(function (a) { return a.parent_type === 'site' && st && a.parent_id === st.id; });
      sub = 'Activity for site ' + r.focusKey;
      back = '<a class="btn link" href="#/activity">All activity</a>';
    } else if (r.focus === 'partnership') {
      list = list.filter(function (a) { return a.parent_type === 'partnership'; });
      sub = 'Activity for Partnership';
      back = '<a class="btn link" href="#/activity">All activity</a>';
    }
    return '<div class="hd"><div><h1>Activity log</h1>' + (sub ? '<div class="sub">' + esc(sub) + '</div>' : '') + '</div>' + (back ? '<div class="r">' + back + '</div>' : '') + '</div><div class="card"><div class="ch"><div class="seg">' +
      ['All'].concat(liveMembers().map(function (m) { return m.display_name; })).map(function (o) { return '<button data-act="actFilter" data-v="' + esc(o) + '" class="' + (S.actFilter === o ? 'on' : '') + '">' + esc(o) + '</button>'; }).join('') +
      '</div></div>' + feed(list.slice(0, 400)) + '</div>';
  }

  // ---------------------------------------------------------------- shell / auth views
  function productName() { return 'Opperties Platform'; }
  function brandMark(extraCls, extraStyle) {
    return '<div class="logo' + (extraCls ? ' ' + extraCls : '') + '"' + (extraStyle ? ' style="' + extraStyle + '"' : '') + '><i>OP</i>' + productName() + '</div>';
  }
  function vLogin() {
    var msg = S.loginMsg ? '<div class="okmsg">' + esc(S.loginMsg) + '</div>' : '';
    var err = S.loginErr ? '<div class="err">' + esc(S.loginErr) + '</div>' : '';
    if (!configured) err = '<div class="err">This portal is not connected to its database yet. Add the Supabase project URL and anon key in config.js.</div>';
    var dis = configured ? '' : ' disabled';
    return '<div class="login"><div class="lc">' + brandMark('', 'padding:0 0 4px') +
      '<h1 style="font-size:22px;margin-top:10px">Welcome back</h1><div class="sub">Private workspace. Invite only.</div>' +
            '<div class="fld"><label for="li-email">Email</label><input id="li-email" type="email" autocomplete="username" inputmode="email"></div>' +
      '<div class="fld"><label for="li-pw">Password</label><input id="li-pw" type="password" autocomplete="current-password"></div>' + err + msg +
      '<button class="btn pri" data-act="signIn" style="width:100%;justify-content:center;padding:11px;margin-top:4px"' + dis + '>Sign in</button>' +
      '<div style="display:flex;justify-content:space-between;gap:10px;margin-top:14px;font-size:12.5px;flex-wrap:wrap"><span></span><button class="btn link" data-act="forgot"' + dis + '>Forgot password?</button></div>' +
      '<div style="margin-top:18px;padding-top:12px;border-top:1px solid var(--line);color:var(--tx3);font-size:12px">Every edit is stamped with who made it and when.</div></div></div>';
  }
  function vSetPassword() {
    return '<div class="login"><div class="lc">' + brandMark('', 'padding:0 0 4px') + '<h1 style="font-size:22px;margin-top:10px">Set your password</h1>' +
      '<div class="sub">Signed in as ' + esc(S.session && S.session.user ? S.session.user.email : '') + '. Choose a password of at least 10 characters.</div><div style="height:14px"></div>' +
      '<div class="fld"><label for="np1">New password</label><input id="np1" type="password" autocomplete="new-password"></div>' +
      '<div class="fld"><label for="np2">Repeat password</label><input id="np2" type="password" autocomplete="new-password"></div>' + (S.loginErr ? '<div class="err">' + esc(S.loginErr) + '</div>' : '') +
      '<button class="btn pri" data-act="setPw" style="width:100%;justify-content:center;padding:11px">Save password</button></div></div>';
  }
  function vNotMember() {
    return '<div class="login"><div class="lc"><h1 style="font-size:20px">No access</h1><p class="sub">' + esc(S.session && S.session.user ? S.session.user.email : 'This account') + ' is not on this portal\'s member list.</p><button class="btn" data-act="signOut">Sign out</button></div></div>';
  }
  function statusHtml() {
    var o = others().map(function (m) {
      var p = S.online[m.display_name];
      return '<span><span class="dot' + (p ? '' : ' off') + '"></span>' + esc(m.display_name) + (p ? ' is online' + (p.view ? ' · ' + esc(p.view) : '') : ' is offline') + '</span>';
    }).join('');
    var sv = S.saving ? '<span class="save-dot">Saving...</span>' : '<span class="save-dot">' + (S.live ? 'All changes saved · live' : 'All changes saved') + '</span>';
    return o + sv + '<span class="editing">Editing as ' + esc(S.me.display_name) + '</span>';
  }
  function renderStatus() { var el = document.getElementById('pres'); if (el && S.me) el.innerHTML = statusHtml(); }
  function shell(body, r) {
    var deals = activeDeals();
    var nav = function (href, label, on, n) { return '<a href="' + href + '" class="' + (on ? 'on' : '') + '">' + esc(label) + (n != null ? '<span class="n">' + n + '</span>' : '') + '</a>'; };
    var openT = liveTodos().filter(function (t) { return !t.done; }).length;
    var openP = liveTodos().filter(function (t) { return isPartnershipTodo(t) && !t.done; }).length;
    var inAdmin = r.v === 'templates' || r.v === 'activity';
    var adminOpen = inAdmin;
    try { if (localStorage.getItem('portal.adminNav') === '1') adminOpen = true; } catch (e) {}
    var admin = '<div class="nav-admin' + (adminOpen ? ' open' : '') + '">' +
      '<button type="button" class="nav-admin-t" data-act="adminNav" aria-expanded="' + (adminOpen ? 'true' : 'false') + '"><span>Admin</span><span class="caret" aria-hidden="true"></span></button>' +
      '<div class="nav-admin-list">' + nav('#/templates', 'Templates', r.v === 'templates') + nav('#/activity', 'Activity log', r.v === 'activity') + '</div></div>';
    var side = '<aside class="side">' + brandMark() + '<nav class="nav"><small>Workspace</small>' +
      nav('#/', 'Dashboard', r.v === 'dash') + nav('#/partnership', 'Partnership', r.v === 'partnership', openP) + nav('#/todos', 'To-dos', r.v === 'todos', openT) + nav('#/lenders', 'Lenders', r.v === 'lenders') + nav('#/investors', 'Investors', r.v === 'investors') +
      '<small>Deals</small>' + deals.map(function (d) { return nav('#/deal/' + encodeURIComponent(d.slug), d.name, r.v === 'deal' && r.slug === d.slug); }).join('') +
      '<button class="add" data-act="addDeal">+ Add deal</button>' +
      (S.rvOn
        ? ('<small>Sites</small>' + nav('#/sites/review', 'Site Review', r.v === 'sites' && !!r.review) + SITE_COUNTIES.map(function (c) {
            return nav(siteCountyHref(c), c.name, r.v === 'sites' && r.county === c.slug, (typeof stNavCount === 'function' ? stNavCount(c) : null));
          }).join(''))
        : ('<small>Screening</small>' + nav('#/screening', 'Site screening', r.v === 'screening', activeSites().length))) +
      admin + '</nav>' +
      '<div class="me">' + av(S.me.display_name) + '<div><div class="t">' + esc(S.me.full_name || S.me.display_name) + '</div><div class="s"><button data-act="signOut">Sign out</button></div></div></div></aside>';
    var tab = function (href, ic, label, on) { return '<a href="' + href + '" class="' + (on ? 'on' : '') + '"><i>' + ic + '</i>' + label + '</a>'; };
    var moreOn = r.v === 'lenders' || r.v === 'investors' || r.v === 'templates' || r.v === 'activity' || S.moreNav;
    var tabbar = '<nav class="tabbar">' + tab('#/', '&#8962;', 'Home', r.v === 'dash') + tab('#/todos', '&#9745;', 'To-dos', r.v === 'todos') + tab('#/deals', '&#9776;', 'Deals', r.v === 'deals' || r.v === 'deal') + tab('#/partnership', '&#128188;', 'Partnership', r.v === 'partnership') + (S.rvOn ? tab(siteCountyHref(defaultSiteCounty()), '&#9873;', 'Sites', r.v === 'sites' || r.v === 'review' || r.v === 'screening') : tab('#/screening', '&#9873;', 'Screening', r.v === 'screening')) + '<button type="button" class="moretab' + (moreOn ? ' on' : '') + '" data-act="moreNav"><i>&#8943;</i>More</button></nav>';
    return '<div class="app">' + side + '<div class="main"><div class="top">' + brandMark('top-brand') + '<input class="search" data-gsearch placeholder="Search sites, APN, notes (Enter)" value=""><div class="pres" id="pres">' + statusHtml() + '</div></div>' +
      '<div class="page' + (r.v === 'screening' || r.v === 'review' || r.v === 'sites' || r.v === 'deal' || r.v === 'templates' || r.v === 'lenders' || r.v === 'investors' ? ' wide' : '') + '">' + body + '</div></div>' + tabbar +
      (S.moreNav ? ('<div class="rel-more-scrim" data-act="moreNavClose"></div><div class="rel-more" role="dialog" aria-label="More"><div class="rel-more-hd"><b>More</b><button type="button" class="btn sm" data-act="moreNavClose">Close</button></div><a href="#/lenders" data-act="moreNavClose">Lenders</a><a href="#/investors" data-act="moreNavClose">Investors</a><div class="rel-more-admin">Admin</div><a href="#/templates" data-act="moreNavClose">Templates</a><a href="#/activity" data-act="moreNavClose">Activity log</a></div>') : '') +
      '</div>';
  }

  function isEditing() {
    var a = document.activeElement;
    return !!(a && root.contains(a) && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && !/checkbox|date/.test(a.type))) && !a.hasAttribute('data-filter') && !a.hasAttribute('data-gsearch') && !a.hasAttribute('data-ddf') && !a.hasAttribute('data-ddqf') && !a.hasAttribute('data-ddcf') && !a.hasAttribute('data-stf') && a.getAttribute('data-sr') !== 'q');
  }
  function render() {
    if (S.me && S.loaded && isEditing()) { pending = true; return; }
    pending = false;
    var dr = document.getElementById('drawer'), drScroll = dr ? dr.scrollTop : 0;
    var html;
    if (!sb || !S.session) html = vLogin();
    else if (S.needPassword) html = vSetPassword();
    else if (S.notMember) html = vNotMember();
    else if (!S.loaded) html = '<div class="boot">Loading ' + productName() + '...</div>';
    else {
      var r = route(), body;
      if (r.v === 'deal') body = vDeal(r.slug);
      else if (r.v === 'deals') body = vDeals();
      else if (r.v === 'todos') body = vTodos();
      else if (r.v === 'partnership') body = vPartnership();
      else if (r.v === 'templates') body = vTemplates(r);
      else if (r.v === 'lenders') body = vLenders();
      else if (r.v === 'investors') body = vInvestors();
      else if (r.v === 'sites') body = vSites(r);
      else if (r.v === 'screening') body = vScreening(r.code);
      else if (r.v === 'activity') body = vActivity();
      else if (r.v === 'review') body = vReview(r.key);
      else body = vDash();
      html = shell(body, r);
    }
    document.title = productName();
    root.innerHTML = html;
    var dr2 = document.getElementById('drawer'); if (dr2 && drScroll) dr2.scrollTop = drScroll;
    root.querySelectorAll('textarea.inl').forEach(grow);
    var sc = document.getElementById('site-count'); if (sc) sc.textContent = filteredSites().length + ' shown';
    bindWideTables();
    if (typeof ddPlaceColMenu === 'function') ddPlaceColMenu();
    if (!document.getElementById('dd-checklist') && !document.getElementById('dd-filter-host')) {
      var leftover = document.getElementById('dd-colmenu'); if (leftover) leftover.remove();
    }
  }
  function grow(el) { el.style.height = 'auto'; el.style.height = (el.scrollHeight + 2) + 'px'; }
  function syncStickyOffsets() {
    var top = document.querySelector('.app .top');
    var h = top ? Math.ceil(top.getBoundingClientRect().height) : (window.innerWidth < 760 ? 96 : 56);
    document.documentElement.style.setProperty('--app-top-h', h + 'px');
    var bar = document.querySelector('.ddtabbar');
    document.documentElement.style.setProperty('--ddtabbar-h', bar ? (Math.ceil(bar.getBoundingClientRect().height) + 'px') : '0px');
  }
  function ddFillHeight(el) {
    if (!el) return;
    var phone = window.innerWidth < 760;
    var pad = phone ? 88 : 64;
    var minH = phone ? 200 : 360;
    var y = el.getBoundingClientRect().top;
    var h = Math.max(minH, Math.floor(window.innerHeight - y - pad));
    var px = h + 'px';
    if (el.style.minHeight !== px) el.style.minHeight = px;
    if (el.style.maxHeight !== px) el.style.maxHeight = px;
    if (el.style.height !== px) el.style.height = px;
  }
  function sizeDdFill() {
    if (!document.getElementById('dd-checklist') && !document.getElementById('dd-template')) return;
    document.querySelectorAll('#dd-body .tbl-wrap, #dd-body .dd-cards, #dd-body .ddgrid-empty').forEach(ddFillHeight);
  }
  function sizeWideTables() {
    syncStickyOffsets();
    if (!root) return;
    root.querySelectorAll('.tbl-scroll').forEach(function (box) { if (box._size) box._size(); });
    sizeDdFill();
  }
  function scheduleWideTableSize() {
    requestAnimationFrame(function () {
      sizeWideTables();
      requestAnimationFrame(sizeWideTables);
    });
  }
  function bindWideTables() {
    syncStickyOffsets();
    if (!root) return;
    root.querySelectorAll('.tbl-scroll').forEach(function (box) {
      var top = box.querySelector('.tbl-top'), wrap = box.querySelector('.tbl-wrap'), inner = box.querySelector('.tbl-top-inner');
      if (!top || !wrap || !inner) return;
      var size = function () {
        var y = wrap.getBoundingClientRect().top, phone = window.innerWidth < 760, pad = phone ? 88 : 64;
        var minH = phone ? 200 : 360;
        var avail = Math.max(minH, Math.floor(window.innerHeight - y - pad));
        var px = avail + 'px';
        if (box.classList.contains('ddgrid-wrap')) {
          if (wrap.style.minHeight !== px) wrap.style.minHeight = px;
          if (wrap.style.maxHeight !== px) wrap.style.maxHeight = px;
          if (wrap.style.height !== px) wrap.style.height = px;
        } else {
          wrap.style.maxHeight = px;
        }
        var num = wrap.querySelector('th.col-num');
        var left = num ? num.offsetWidth : 0;
        wrap.querySelectorAll('.col-site').forEach(function (el) { el.style.left = left + 'px'; });
        var main = wrap.querySelector('.rvrow .rvmain');
        if (main) {
          var rank = wrap.querySelector('.rvrow .rvrank');
          var r = rank ? rank.getBoundingClientRect().width : 0;
          wrap.querySelectorAll('.rvrow .rvmain').forEach(function (el) { el.style.left = Math.round(r) + 'px'; });
        }
        inner.style.width = wrap.scrollWidth + 'px';
        top.style.display = wrap.scrollWidth > wrap.clientWidth + 1 ? '' : 'none';
        top.scrollLeft = wrap.scrollLeft;
      };
      var lock = false;
      top.onscroll = function () { if (lock) return; lock = true; wrap.scrollLeft = top.scrollLeft; lock = false; };
      wrap.onscroll = function () { if (lock) return; lock = true; top.scrollLeft = wrap.scrollLeft; lock = false; };
      box._size = size;
      size();
      if (box._ro) try { box._ro.disconnect(); } catch (e) { }
      if (typeof ResizeObserver === 'function') {
        box._ro = new ResizeObserver(function () { size(); sizeDdFill(); });
        box._ro.observe(wrap);
        if (wrap.firstElementChild) box._ro.observe(wrap.firstElementChild);
      }
    });
    sizeDdFill();
    scheduleWideTableSize();
  }
  if (!window.__ddFillBound) {
    window.__ddFillBound = true;
    window.addEventListener('scroll', function () {
      if (!document.getElementById('dd-checklist') && !document.getElementById('dd-template')) return;
      if (window.__ddFillTick) return;
      window.__ddFillTick = requestAnimationFrame(function () {
        window.__ddFillTick = 0;
        sizeWideTables();
      });
    }, { passive: true });
  }

  document.addEventListener('focusout', function () { setTimeout(function () { if (pending && !isEditing()) render(); }, 30); });

  // ---------------------------------------------------------------- editing events
  function readVal(el) {
    var type = el.getAttribute('data-type');
    if (type === 'bool') return el.checked;
    var v = el.value;
    if (typeof v === 'string') v = v.trim();
    if (v === '') return null;
    if (type === 'num') { var n = Number(String(v).replace(/,/g, '')); return isFinite(n) ? n : undefined; }
    if (type === 'int') { var i = parseInt(String(v).replace(/,/g, ''), 10); return isFinite(i) ? i : undefined; }
    if (type === 'url') return safeUrl(v) ? v : undefined;
    return v;
  }
  function commit(el) {
    var t = el.getAttribute('data-t'), id = el.getAttribute('data-id'), f = el.getAttribute('data-f');
    var row = byKey(t, id); if (!row) return;
    var v = readVal(el);
    if (v === undefined) { toast(el.getAttribute('data-type') === 'url' ? 'Links must start with https://' : 'That value is not a number', true); el.value = row[f] == null ? '' : row[f]; return; }
    if (v === null && el.hasAttribute('data-req')) { el.value = row[f] == null ? '' : row[f]; return; }
    var cur = row[f]; if (cur === undefined) cur = null;
    if (f === 'due_date' || f === 'date' || f === 'last_contact' || f === 'doc_date') cur = cur ? String(cur).slice(0, 10) : null;
    if (String(cur) === String(v)) return;
    var patch = {}; patch[f] = v;
    if (t === 'sites' && f === 'code') {
      if (S.sites.some(function (s) { return s.id !== id && String(s.code).toLowerCase() === String(v).toLowerCase(); })) { toast('That site ID is already used', true); el.value = row.code; return; }
      save(t, id, patch).then(function (ok) { if (ok && route().code) location.hash = '#/screening/' + encodeURIComponent(v); });
      return;
    }
    if (t === 'todos' && f === 'done' && v === true) toast('Checked off');
    save(t, id, patch);
  }
  root.addEventListener('change', function (e) {
    var el = e.target;
    if (el.hasAttribute('data-save') && (el.tagName === 'SELECT' || el.type === 'checkbox' || el.type === 'date')) commit(el);
    if (el.hasAttribute('data-rel-deal') && el.value) {
      var rid = el.getAttribute('data-rel-deal'), did = el.value;
      el.value = '';
      if (rid && did && !(S.relationship_deals || []).some(function (x) { return x.relationship_id === rid && x.deal_id === did; })) {
        insert('relationship_deals', { relationship_id: rid, deal_id: did });
      }
    }
    if (el.hasAttribute('data-filter')) {
      var k = el.getAttribute('data-filter');
      S.f[k] = el.type === 'checkbox' ? el.checked : el.value;
      updateSitesBody();
    }
    if (el.getAttribute('data-act') === 'toggleDone') { S.todoShowDone = el.checked; render(); }
  });
  root.addEventListener('focusout', function (e) {
    var el = e.target;
    if (el.hasAttribute && el.hasAttribute('data-save') && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/checkbox|date/.test(el.type)))) commit(el);
  });
  root.addEventListener('input', function (e) {
    var el = e.target;
    if (el.tagName === 'TEXTAREA' && el.classList.contains('inl')) grow(el);
    if (el.getAttribute('data-filter') === 'q') { S.f.q = el.value; updateSitesBody(); }
    if (el.hasAttribute('data-compose')) { S.drafts[el.getAttribute('data-compose')] = el.value; mentionPopup(el); }
  });
  root.addEventListener('keydown', function (e) {
    var el = e.target;
    if (e.key === 'Enter' && el.tagName === 'INPUT' && el.hasAttribute('data-save')) { e.preventDefault(); el.blur(); return; }
    if (e.key === 'Escape' && el.hasAttribute && el.hasAttribute('data-save')) {
      var row = byKey(el.getAttribute('data-t'), el.getAttribute('data-id'));
      if (row) el.value = row[el.getAttribute('data-f')] == null ? '' : row[el.getAttribute('data-f')];
      el.blur(); return;
    }
    if (e.key === 'Enter' && el.hasAttribute('data-add')) { e.preventDefault(); addFromInput(el); return; }
    if (e.key === 'Enter' && el.hasAttribute('data-rel-new')) { e.preventDefault(); var b = root.querySelector('[data-act="relAdd"][data-kind="' + el.getAttribute('data-kind') + '"]'); if (b) ACTS.relAdd(b); return; }
    if (e.key === 'Enter' && el.hasAttribute('data-reldoc-new')) { e.preventDefault(); var db = root.querySelector('[data-act="relDocAdd"][data-kind="' + el.getAttribute('data-kind') + '"]'); if (db) ACTS.relDocAdd(db); return; }
    if (e.key === 'Enter' && el.hasAttribute('data-addapn')) { e.preventDefault(); addApn(el); return; }
    if (e.key === 'Enter' && el.hasAttribute('data-gsearch')) {
      e.preventDefault(); S.f = { q: el.value, status: '', priority: '', owner: '', cat: '', flagged: false };
      if (route().v !== 'screening') location.hash = '#/screening'; else render();
      return;
    }
    if (el.hasAttribute('data-compose')) {
      var pop = document.getElementById('mpop');
      if (pop && (e.key === 'Enter' || e.key === 'Tab')) { var b = pop.querySelector('button'); if (b) { e.preventDefault(); pickMention(el, b.getAttribute('data-name')); return; } }
      if (pop && e.key === 'Escape') { pop.remove(); return; }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); postComment(el.getAttribute('data-compose')); }
      return;
    }
    if (el.id === 'li-pw' && e.key === 'Enter') signIn();
    if (el.id === 'np2' && e.key === 'Enter') setPw();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && route().code && !isEditing()) location.hash = '#/screening';
  });
  function updateSitesBody() {
    var b = document.getElementById('sites-body'); if (!b) return;
    b.innerHTML = sitesBody(); b.querySelectorAll('textarea.inl').forEach(grow); if (typeof bindWideTables === 'function') bindWideTables();
    var sc = document.getElementById('site-count'); if (sc) sc.textContent = filteredSites().length + ' shown';
  }
  function mentionPopup(el) {
    var old = document.getElementById('mpop'); if (old) old.remove();
    var pre = el.value.slice(0, el.selectionStart), m = /(^|\s)@(\w*)$/.exec(pre);
    if (!m) return;
    var q = m[2].toLowerCase();
    var list = liveMembers().filter(function (x) { return x.display_name.toLowerCase().indexOf(q) === 0; });
    if (!list.length) return;
    var pop = document.createElement('div'); pop.className = 'pop'; pop.id = 'mpop';
    pop.innerHTML = list.map(function (x, i) { return '<button type="button" class="' + (i === 0 ? 'hl' : '') + '" data-name="' + esc(x.display_name) + '">' + av(x.display_name, 'sm') + ' ' + esc(x.full_name || x.display_name) + '</button>'; }).join('');
    pop.addEventListener('mousedown', function (ev) { var b = ev.target.closest('button'); if (b) { ev.preventDefault(); pickMention(el, b.getAttribute('data-name')); } });
    el.parentNode.appendChild(pop);
  }
  function pickMention(el, name) {
    var pos = el.selectionStart, pre = el.value.slice(0, pos).replace(/@(\w*)$/, '@' + name + ' ');
    el.value = pre + el.value.slice(pos); el.focus(); el.setSelectionRange(pre.length, pre.length);
    S.drafts[el.getAttribute('data-compose')] = el.value;
    var p = document.getElementById('mpop'); if (p) p.remove();
  }
  async function postComment(key) {
    var el = root.querySelector('[data-compose="' + key + '"]');
    var body = (el ? el.value : S.drafts[key] || '').trim(); if (!body) return;
    var parts = key.split(':');
    var r = await insert('comments', { entity_type: parts[0], entity_id: parts[1], body: body, mentions: parseMentions(body), source: 'portal' }, true);
    if (r) { S.drafts[key] = ''; if (el) { el.value = ''; el.blur(); } render(); toast('Comment posted'); }
  }
  async function addFromInput(el) {
    var title = el.value.trim(); if (!title) return;
    var kind = el.getAttribute('data-add'), deal = el.getAttribute('data-deal') || null;
    var r;
    if (kind === 'todo') {
      var area = el.getAttribute('data-area') || null;
      r = await insert('todos', { title: title, deal_id: deal, area: deal ? null : (area || 'Partnership'), owner: S.ownerFilter !== 'All' ? S.ownerFilter : null, priority: 'Medium' }, true);
    } else if (kind === 'milestone') {
      var n = S.milestones.filter(function (m) { return m.deal_id === deal; }).length;
      r = await insert('milestones', { title: title, deal_id: deal, sort: n }, true);
    }
    if (r) { el.value = ''; el.blur(); render(); var again = root.querySelector('[data-add="' + kind + '"]'); if (again) again.focus(); }
  }
  function normApn(a) { return String(a || '').replace(/\D/g, ''); }
  async function addApn(el) {
    var apn = normApn(el.value), siteId = el.getAttribute('data-addapn');
    if (apn.length < 7 || apn.length > 12) { toast('APN should be 7 to 12 digits', true); return; }
    var ex = S.site_parcels.find(function (p) { return p.apn === apn; });
    if (ex) { var o = siteById(ex.site_id); toast('APN ' + apn + ' already belongs to site ' + (o ? o.code : ''), true); return; }
    var r = await insert('site_parcels', { apn: apn, site_id: siteId }, true);
    if (r) { el.value = ''; el.blur(); render(); }
  }

  // ---------------------------------------------------------------- Site Review queue (preview, behind feature flag 'site_review')
  // Accounts listed in public.feature_access can read review tables (enforced by row level security).
  var RV_STATUS = ['New', 'Reviewing', 'Pursue', 'Outreach', 'LOI', 'Dead'];
  var RV_GRADES = ['A', 'B', 'C', 'Pass'];
  var RV_TONE = { New: '', Reviewing: 'info', Pursue: 'acc', Outreach: 'warn', LOI: 'ok', Dead: 'bad' };
  var RV_GTONE = { A: 'ok', B: 'info', C: 'warn', Pass: 'bad' };
  var RV_PAGE = 50;
  var RV_TARGET = ['San Marcos', 'Vista', 'Carlsbad', 'Escondido'];
  var RV_OWNER = { religious: 'church', hoa: 'HOA', public: 'public agency', school: 'school', utility: 'utility', nonprofit_club: 'club' };
  var RV_LIST_COLS = 'id,site_key,review_rank,tool_rank,qc_rank,qc_class,qc_reason,jurisdiction,juris_code,community,address,apns,acres,est_units,zones,tool_status,potential,owner_bucket,owner_type,flag_zoning,flag_slope,slope_pct,qc_note,flags_text,lat,lon,source,in_default_view,status,deal_id,grade,grade_note,graded_by,graded_at,priority,assigned_to,notes,contact_name,contact_phone,contact_email,mailing_address,contact_notes,updated_at,updated_by,rank_2to6,rank_score,rank_elig,rank_fin,rank_units,rank_why';
  S.rvOn = false; S.rvLoaded = false; S.rvLoading = false;
  S.review_sites = []; S.rvComments = []; S.rvHist = {}; S.rvFacts = {};
  S.rvf = { q: '', city: '', grade: '', status: '', flag: '', view: '', page: 1 };
  S.rvReply = null; S.rvEditC = null;

  async function rvCheckFeature() {
    S.rvOn = false;
    try {
      var r = await sb.from('feature_access').select('feature').eq('feature', 'site_review');
      S.rvOn = !r.error && !!(r.data && r.data.length);
    } catch (e) { S.rvOn = false; }
    return S.rvOn;
  }
  async function rvFetchAll(build) {
    var out = [], i = 0, step = 1000;
    for (;;) {
      var r = await build().range(i, i + step - 1);
      if (r.error) throw r.error;
      out = out.concat(r.data || []);
      if (!r.data || r.data.length < step) break;
      i += step;
    }
    return out;
  }
  async function rvLoad(force) {
    if (!S.rvOn || S.rvLoading || (S.rvLoaded && !force)) return;
    S.rvLoading = true;
    try {
      var res = await Promise.all([
        rvFetchAll(function () { return sb.from('review_sites').select(RV_LIST_COLS).order('review_rank'); }),
        rvFetchAll(function () { return sb.from('review_comments').select('*').order('created_at'); })
      ]);
      S.review_sites = res[0]; S.rvComments = res[1];
      S.rvLoaded = true;
    } catch (e) { toast('Could not load the review list: ' + (e.message || e), true); }
    S.rvLoading = false;
    render();
  }
  function rvApplyChange(p) {
    var t = p.table, n = p.new, o = p.old;
    if (t === 'review_sites' && n && n.id) {
      var i = S.review_sites.findIndex(function (x) { return x.id === n.id; });
      var keep = {}; RV_LIST_COLS.split(',').forEach(function (k) { if (k in n) keep[k] = n[k]; });
      if (i >= 0) Object.assign(S.review_sites[i], keep); else S.review_sites.push(keep);
      delete S.rvHist[n.id];
    } else if (t === 'review_comments' && n && n.id) {
      var j = S.rvComments.findIndex(function (x) { return x.id === n.id; });
      if (j >= 0) S.rvComments[j] = n; else S.rvComments.push(n);
      delete S.rvHist[n.review_site_id];
    } else if (t === 'review_history' && n && n.review_site_id) {
      delete S.rvHist[n.review_site_id];
    }
    scheduleRender();
  }

  // ------------------------------------------------ derived
  var RV_PURSUE = ['Pursue', 'Outreach', 'LOI'];
  function rvGradedLine(s) {
    if (!s.grade && !s.grade_note) return '<span class="muted small">Not graded yet</span>';
    return '<span class="edtag">' + (s.grade ? 'Graded' : 'Note') + ' by <b>' + esc(s.graded_by || 'import') + '</b>, ' + esc(ago(s.graded_at)) + '</span>';
  }
  function rvCity(s) { return s.jurisdiction === 'Unincorporated San Diego County' ? 'Unincorporated County' : (s.jurisdiction || ''); }
  function rvTitle(s) {
    var a = s.address ? String(s.address).toLowerCase().replace(/\b([a-z])/g, function (c) { return c.toUpperCase(); }).replace(/\b(Ne|Nw|Se|Sw)\b/g, function (c) { return c.toUpperCase(); }) : '';
    return a || ('APN ' + rvApn(s.apns && s.apns[0]));
  }
  function rvApn(a) { a = String(a || ''); return a.length === 10 ? a.slice(0, 3) + '-' + a.slice(3, 6) + '-' + a.slice(6, 8) + '-' + a.slice(8) : a; }
  function rvMapUrl(s) { var u = screeningToolUrl(); return u && s.apns && s.apns.length ? u + '#apn=' + encodeURIComponent(s.apns[0]) : u; }
  function rvGmaps(s) { return s ? gmapsUrl(s.lat, s.lon) : ''; }
  function rvFlagsOf(s) {
    var f = [];
    if (s.flag_zoning) f.push('zoning');
    if (s.flag_slope) f.push('slope');
    if (s.qc_note || s.qc_class) f.push('qc');
    if (s.owner_type) f.push('owner');
    return f;
  }
  function rvChips(s) {
    var h = '';
    if (s.qc_class) h += '<span class="chip rvc ' + (s.qc_class === 'Good' ? 'ok' : s.qc_class === 'Downgrade' ? 'warn' : 'info') + '" title="' + esc(s.qc_reason || '') + '">QC: ' + esc(s.qc_class) + '</span>';
    if (s.flag_zoning) h += '<span class="chip rvc or" title="Commercial or mixed-use zone: zoning needs review">Zoning review</span>';
    if (s.flag_slope) h += '<span class="chip rvc ' + (s.flag_slope === 'Downgrade' ? 'bad' : 'warn') + '" title="Share of the site steeper than 25% (County slope layer)">Slope ' + esc(Math.round(s.slope_pct || 0)) + '%' + (s.flag_slope === 'Downgrade' ? ', downgraded' : '') + '</span>';
    if (s.owner_type) h += '<span class="chip rvc warn">Owner: ' + esc(String(s.owner_type).split(', ').map(function (x) { return RV_OWNER[x] || x; }).join(', ')) + '</span>';
    if (s.qc_note && !s.qc_class) h += '<span class="chip rvc" title="' + esc(s.qc_note) + '">Note</span>';
    return h;
  }
  function rvFiltered() {
    var f = S.rvf, q = String(f.q || '').trim().toLowerCase(), qd = q.replace(/\D/g, '');
    return S.review_sites.filter(function (s) {
      if (!s.in_default_view && s.source !== 'map') return false;
      if (f.city === '_target' ? RV_TARGET.indexOf(s.jurisdiction) < 0 : (f.city && s.jurisdiction !== f.city)) return false;
      if (f.status && s.status !== f.status) return false;
      if (f.grade && (f.grade === '_none' ? !!s.grade : s.grade !== f.grade)) return false;
      if (f.flag) { var fl = rvFlagsOf(s); if (f.flag === '_none' ? fl.length : fl.indexOf(f.flag) < 0) return false; }
      if (f.view === 'ungraded' && s.grade) return false;
      if (f.view === 'ab' && s.grade !== 'A' && s.grade !== 'B') return false;
      if (f.view === 'pursue' && RV_PURSUE.indexOf(s.status) < 0) return false;
      if (q) {
        var hay = (s.site_key + ' ' + (s.address || '') + ' ' + (s.jurisdiction || '') + ' ' + (s.community || '') + ' ' + (s.zones || '')).toLowerCase();
        var apnHit = qd.length >= 3 && (s.apns || []).some(function (a) { return a.indexOf(qd) >= 0; });
        if (!apnHit && hay.indexOf(q) < 0) return false;
      }
      return true;
    }).sort(function (a, b) { return a.review_rank - b.review_rank; });
  }

  // ------------------------------------------------ list view
  function rvGradeSeg(s) {
    var g = s.grade;
    return '<div class="seg rvg">' + RV_GRADES.map(function (x) {
      return '<button data-rv="grade" data-id="' + esc(s.id) + '" data-v="' + x + '" class="' + (g === x ? 'on ' + RV_GTONE[x] : '') + '" aria-pressed="' + (g === x) + '">' + x + '</button>';
    }).join('') + '</div>';
  }
  function rvStatusSel(s) {
    return '<select class="pill ' + (RV_TONE[s.status] || '') + '" data-rvstatus="' + esc(s.id) + '" aria-label="Status">' + RV_STATUS.map(function (x) { return '<option' + (x === s.status ? ' selected' : '') + '>' + x + '</option>'; }).join('') + '</select>';
  }
  function rvPager(total, page, pages) {
    if (pages <= 1) return '<div class="rvpager"><span class="muted small">' + total + ' site' + (total === 1 ? '' : 's') + '</span></div>';
    var nums = [], add = function (n) { if (nums.indexOf(n) < 0 && n >= 1 && n <= pages) nums.push(n); };
    add(1); for (var k = page - 2; k <= page + 2; k++) add(k); add(pages);
    nums.sort(function (a, b) { return a - b; });
    var h = '', last = 0;
    nums.forEach(function (n) {
      if (n - last > 1) h += '<span class="muted">&hellip;</span>';
      h += '<button class="btn sm' + (n === page ? ' pri' : '') + '" data-rv="page" data-v="' + n + '"' + (n === page ? ' aria-current="page"' : '') + '>' + n + '</button>';
      last = n;
    });
    var from = (page - 1) * RV_PAGE + 1, to = Math.min(total, page * RV_PAGE);
    return '<div class="rvpager"><button class="btn sm" data-rv="page" data-v="' + (page - 1) + '"' + (page <= 1 ? ' disabled' : '') + '>&lsaquo; Prev</button>' +
      '<span class="rvnums">' + h + '</span><button class="btn sm" data-rv="page" data-v="' + (page + 1) + '"' + (page >= pages ? ' disabled' : '') + '>Next &rsaquo;</button>' +
      '<span class="muted small rvrange">' + from + ' to ' + to + ' of ' + total.toLocaleString() + '</span></div>';
  }
  function rvRow(s) {
    var nc = S.rvComments.filter(function (c) { return c.review_site_id === s.id && !c.deleted_at; }).length;
    var href = '#/review/' + encodeURIComponent(s.site_key), mu = rvMapUrl(s), gm = rvGmaps(s);
    return '<div class="rvrow" data-key="' + esc(s.site_key) + '">' +
      '<div class="rvrank">' + esc(s.review_rank) + '</div>' +
      '<div class="rvmain"><a class="site-link rvt" href="' + href + '">' + esc(rvTitle(s)) + '</a>' +
        '<div class="muted small">' + esc(rvCity(s)) + ' &middot; ' + esc(Number(s.acres).toFixed(2)) + ' ac &middot; ' + esc(s.est_units == null ? '?' : s.est_units) + ' units &middot; ' + esc(s.zones || '') + '</div>' +
        '<div class="rvchips">' + rvChips(s) + '</div></div>' +
      '<div class="rvact"><div class="rvline">' + rvGradeSeg(s) + '</div>' +
        '<div class="rvline rvpart">' + rvGradedLine(s) + '</div></div>' +
      '<div class="rvside">' + rvStatusSel(s) + (s.deal_id ? '<span class="chip acc">In deals</span>' : '') +
        '<div class="rvlinks"><a class="btn sm" href="' + href + '">Open' + (nc ? ' &middot; &#128172; ' + nc : '') + (s.grade_note ? ' &middot; &#9998;' : '') + '</a>' +
        screeningToolBtn(mu, 'btn sm') +
        mapsLinks(s.lat, s.lon, 'btn sm', true) + '</div></div>' +
      '</div>';
  }
  function rvBody() {
    var list = rvFiltered(), pages = Math.max(1, Math.ceil(list.length / RV_PAGE));
    if (S.rvf.page > pages) S.rvf.page = pages;
    if (S.rvf.page < 1) S.rvf.page = 1;
    var page = S.rvf.page, slice = list.slice((page - 1) * RV_PAGE, page * RV_PAGE);
    var h = rvPager(list.length, page, pages);
    var rows = slice.length ? '<div class="rvlist">' + slice.map(rvRow).join('') + '</div>' : '<div style="padding:18px" class="muted">No sites match these filters.</div>';
    if (slice.length && window.innerWidth >= 760) rows = '<div class="tbl-scroll"><div class="tbl-top" aria-hidden="true"><div class="tbl-top-inner"></div></div><div class="tbl-wrap">' + rows + '</div></div>';
    h += rows;
    h += rvPager(list.length, page, pages);
    return h;
  }
  function rvSel(k, all, opts) {
    return '<select class="box" data-filter="rv_' + k + '" data-rvf="' + k + '" aria-label="' + esc(all) + '"><option value="">' + esc(all) + '</option>' +
      opts.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (S.rvf[k] === o[0] ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>';
  }
  function rvStats() {
    var all = S.review_sites.filter(function (s) { return s.in_default_view || s.source === 'map'; });
    var by = {}; RV_GRADES.forEach(function (g) { by[g] = 0; });
    all.forEach(function (s) { if (s.grade) by[s.grade]++; });
    var graded = RV_GRADES.reduce(function (n, g) { return n + by[g]; }, 0);
    return { total: all.length, graded: graded, by: by,
      pursue: all.filter(function (s) { return RV_PURSUE.indexOf(s.status) >= 0; }).length,
      ab: by.A + by.B };
  }
  function vReview(key) {
    if (!S.rvOn) return '<div class="card"><h2>Not found</h2><p class="muted">This page is not available.</p><a class="btn" href="#/">Back to the dashboard</a></div>';
    if (!S.rvLoaded) { rvLoad(); return '<div class="card muted">Loading the review list...</div>'; }
    if (key) return rvDetail(key);
    var st = rvStats(), f = S.rvf;
    var cities = {}; S.review_sites.forEach(function (s) { if (s.in_default_view || s.source === 'map') cities[s.jurisdiction] = (cities[s.jurisdiction] || 0) + 1; });
    var cityOpts = [['_target', 'Target markets (San Marcos, Vista, Carlsbad, Escondido)']].concat(Object.keys(cities).sort().map(function (c) { return [c, (c === 'Unincorporated San Diego County' ? 'Unincorporated County' : c) + ' (' + cities[c] + ')']; }));
    var h = '<div class="hd"><div><h1>Site review</h1><div class="sub">' + st.total.toLocaleString() + ' sites · A ' + st.by.A + ' · B ' + st.by.B + ' · C ' + st.by.C + ' · Pass ' + st.by.Pass + '</div></div>' +
      '<div class="r"><div class="seg rvview">' + [['', 'All'], ['ungraded', 'Not graded (' + (st.total - st.graded) + ')'], ['ab', 'A or B (' + st.ab + ')'], ['pursue', 'Pursue and up (' + st.pursue + ')']].map(function (v) {
        return '<button data-rv="view" data-v="' + v[0] + '" class="' + (f.view === v[0] ? 'on' : '') + '">' + v[1] + '</button>'; }).join('') + '</div></div></div>' +
      '<div class="card" style="padding:0;overflow:hidden"><div class="toolbar rvtool">' +
      '<input class="search" data-filter="rv_q" data-rvf="q" placeholder="Search APN, address, site ID" value="' + esc(f.q) + '" inputmode="search">' +
      rvSel('city', 'All cities', cityOpts) +
      rvSel('grade', 'Any grade', [['_none', 'Not graded']].concat(RV_GRADES.map(function (g) { return [g, 'Grade ' + g]; }))) +
      rvSel('status', 'All statuses', RV_STATUS.map(function (x) { return [x, x]; })) +
      rvSel('flag', 'All flags', [['zoning', 'Zoning review'], ['slope', 'Steep slope'], ['qc', 'QC note'], ['owner', 'Owner type'], ['_none', 'No flags']]) +
      '<button class="btn sm link" data-rv="clear">Clear filters</button></div>' +
      '<div id="rv-body">' + rvBody() + '</div></div>';
    return h;
  }
  function rvUpdateBody() {
    var b = document.getElementById('rv-body'); if (!b) { render(); return; }
    b.innerHTML = rvBody();
    if (typeof bindWideTables === 'function') bindWideTables();
  }

  // ------------------------------------------------ detail view
  async function rvLoadDetail(s) {
    if (S.rvFacts[s.id] === undefined) {
      S.rvFacts[s.id] = null;
      var r = await sb.from('review_sites').select('facts').eq('id', s.id).maybeSingle();
      S.rvFacts[s.id] = (r.data && r.data.facts) || {};
    }
    if (!S.rvHist[s.id]) {
      S.rvHist[s.id] = 'loading';
      var hh = await sb.from('review_history').select('*').eq('review_site_id', s.id).order('at', { ascending: false }).limit(100);
      S.rvHist[s.id] = hh.data || [];
    }
    if (route().v === 'review') render();
  }
  function rvFmtVal(v) {
    if (typeof v === 'number') return Math.abs(v) >= 1000 ? v.toLocaleString() : String(Math.round(v * 100) / 100);
    return String(v);
  }
  function rvHistLine(a) {
    var d = a.detail || {}, who = '<b>' + esc(a.actor || 'Import') + '</b>', t;
    if (a.kind === 'status') t = who + ' changed status from ' + esc(d.from || 'New') + ' to <b>' + esc(d.to) + '</b>';
    else if (a.kind === 'grade' && d.from === d.to) t = who + ' updated the notes';
    else if (a.kind === 'grade') t = who + (d.to ? ' graded <b>' + esc(d.to) + '</b>' + (d.from ? ' (was ' + esc(d.from) + (d.prev_by && d.prev_by !== a.actor ? ', set by ' + esc(d.prev_by) : '') + ')' : '') : ' cleared the grade (was ' + esc(d.from) + ')') + (d.note_changed ? ', notes updated' : '');
    else if (a.kind === 'comment') t = who + ' ' + esc(d.action === 'replied' ? 'replied to a comment' : d.action === 'deleted' ? 'deleted a comment' : d.action === 'edited' ? 'edited a comment' : 'commented');
    else if (a.kind === 'deal') t = who + (d.to ? ' linked this site to the deal <b>' + esc(d.name || '') + '</b>' : ' removed the deal link');
    else if (a.kind === 'added') t = who + ' added this site from the map';
    else t = who + ' ' + esc(a.kind);
    return '<div class="tl"><div>' + t + ' <span class="muted small">' + esc(ago(a.at)) + '</span></div></div>';
  }
  function rvComment(c, kids) {
    var mine = S.me && c.author === S.me.display_name;
    var body = c.deleted_at ? '<p class="muted"><i>Comment deleted</i></p>' : (S.rvEditC === c.id
      ? '<textarea class="txt" data-rvcedit="' + esc(c.id) + '" rows="3">' + esc(c.body) + '</textarea><div style="display:flex;gap:6px;margin-top:6px"><button class="btn sm pri" data-rv="cSave" data-id="' + esc(c.id) + '">Save</button><button class="btn sm" data-rv="cCancel">Cancel</button></div>'
      : '<p>' + mentionHtml(c.body) + '</p>');
    var acts = c.deleted_at ? '' : '<span class="acts">' + (!c.parent_id ? '<button data-rv="reply" data-id="' + esc(c.id) + '">Reply</button>' : '') +
      (mine && S.rvEditC !== c.id ? '<button data-rv="cEdit" data-id="' + esc(c.id) + '">Edit</button><button data-rv="cDel" data-id="' + esc(c.id) + '">Delete</button>' : '') + '</span>';
    var h = '<div class="cm">' + av(c.author) + '<div class="bd"><div class="hd2"><b>' + esc(c.author || '') + '</b><span>' + esc(ago(c.created_at)) + (c.edited_at ? ' &middot; edited' : '') + '</span>' + acts + '</div>' + body;
    if (kids && kids.length) h += '<div class="rvkids">' + kids.map(function (k) { return rvComment(k); }).join('') + '</div>';
    if (S.rvReply === c.id) h += '<div class="compose rvkids"><textarea data-rvcompose="' + esc(c.id) + '" placeholder="Write a reply"></textarea><div class="row"><button class="btn sm" data-rv="replyCancel">Cancel</button><button class="btn pri sm" data-rv="cPost" data-parent="' + esc(c.id) + '">Reply</button></div></div>';
    return h + '</div></div>';
  }
  function rvDetail(key) {
    var s = S.review_sites.find(function (x) { return x.site_key === key; });
    if (!s) return '<div class="card"><p>Site ' + esc(key) + ' is not in the review list.</p><a class="btn" href="#/review">Back to the list</a></div>';
    if (S.rvFacts[s.id] === undefined || !S.rvHist[s.id]) rvLoadDetail(s);
    var facts = S.rvFacts[s.id] || {}, hist = Array.isArray(S.rvHist[s.id]) ? S.rvHist[s.id] : [];
    var list = rvFiltered(), i = list.findIndex(function (x) { return x.id === s.id; });
    var prev = i > 0 ? list[i - 1].site_key : null, next = i >= 0 && i < list.length - 1 ? list[i + 1].site_key : null;
    var mu = rvMapUrl(s), gm = rvGmaps(s);
    var h = '<div class="rvnav"><a class="btn sm" href="#/review">&lsaquo; Back to list</a><span class="muted small">' + (i >= 0 ? (i + 1) + ' of ' + list.length + ' in this filter' : '') + '</span>' +
      '<span style="margin-left:auto;display:flex;gap:6px">' + (prev ? '<a class="btn sm" href="#/review/' + encodeURIComponent(prev) + '">&lsaquo; Prev</a>' : '') + (next ? '<a class="btn sm" href="#/review/' + encodeURIComponent(next) + '">Next &rsaquo;</a>' : '') + '</span></div>';
    h += '<div class="hd" style="margin-bottom:10px"><div style="min-width:0"><div class="muted small">Rank ' + esc(s.review_rank) + (s.qc_rank ? ' &middot; QC top-100 #' + esc(s.qc_rank) : '') + ' &middot; Site ' + esc(s.site_key) + '</div>' +
      '<h1>' + esc(rvTitle(s)) + '</h1><div class="sub">' + esc(rvCity(s)) + (s.community && s.community.toLowerCase() !== String(s.jurisdiction || '').toLowerCase() ? ' &middot; ' + esc(s.community.charAt(0) + s.community.slice(1).toLowerCase()) : '') + '</div>' +
      '<div class="rvchips" style="margin-top:6px">' + rvChips(s) + '</div></div>' +
      '<div class="r">' + screeningToolBtn(mu, 'btn') + mapsLinks(s.lat, s.lon, 'btn') + '</div></div>';
    h += '<div class="grid g2 rvdetail"><div class="stack">';
    // key facts
    h += '<div class="card o1"><div class="rvkf">' + [['Acres', Number(s.acres).toFixed(2)], ['Est. units', s.est_units == null ? '?' : s.est_units], ['Zone', s.zones || ''], ['Potential', s.potential || ''], ['Screen', s.tool_status || ''], ['Parcels', (s.apns || []).length]].map(function (x) {
      return '<div><span>' + esc(x[0]) + '</span><b>' + esc(x[1]) + '</b></div>'; }).join('') + '</div>' +
      '<div class="small muted" style="margin-top:8px">APN ' + (s.apns || []).map(rvApn).map(esc).join(', ') + '</div></div>';
    // flags
    var zr = facts.zoning_review || [], fl = '';
    if (s.qc_class) fl += '<div class="rvflag ' + (s.qc_class === 'Good' ? 'ok' : '') + '"><b>QC Nov 30: ' + esc(s.qc_class) + '</b>' + (s.qc_reason ? '<div>' + esc(s.qc_reason) + '</div>' : '') + '</div>';
    zr.forEach(function (z) {
      fl += '<div class="rvflag or"><b>Zoning needs review (' + esc(z.zone) + ')</b><div><span class="muted">Why flagged:</span> ' + esc(z.why) + '</div><div><span class="muted">To validate:</span> ' + esc(z.validate) + '</div><div class="muted small">Code: ' + esc(z.cite) + '</div></div>';
    });
    if (s.flag_zoning && !zr.length && S.rvFacts[s.id]) fl += '<div class="rvflag or"><b>Zoning needs review</b><div>Commercial or mixed-use zone.</div></div>';
    if (s.flag_slope) fl += '<div class="rvflag ' + (s.flag_slope === 'Downgrade' ? 'bad' : '') + '"><b>Steep slope: ' + esc(Math.round(s.slope_pct || 0)) + '% of the site is steeper than 25%</b><div>' + (s.flag_slope === 'Downgrade' ? 'Downgraded (50% or more). Grading, retaining walls and hillside rules can cut buildable area.' : 'Flagged (15% or more). Check buildable area.') + '</div></div>';
    if (s.qc_note && !(s.qc_class && /^QC /.test(s.qc_note) && !/;|Steep|Owner/.test(s.qc_note))) fl += '<div class="rvflag"><b>Note</b><div>' + esc(s.qc_note) + '</div></div>';
    if (s.owner_type) fl += '<div class="rvflag"><b>Owner type: ' + esc(String(s.owner_type).split(', ').map(function (x) { return RV_OWNER[x] || x; }).join(', ')) + '</b><div>Verify the land is available.</div></div>';
    if (s.flags_text) fl += '<div class="rvflag gray"><b>Screening flags on the parcels</b><div>' + esc(s.flags_text) + '</div></div>';
    h += '<div class="card o3"><div class="ch"><h2>Flags and QC</h2></div>' + (fl || '<div class="muted">No flags.</div>') + '</div>';
    // comments
    var cs = S.rvComments.filter(function (c) { return c.review_site_id === s.id; }).sort(function (a, b) { return String(a.created_at).localeCompare(String(b.created_at)); });
    var top = cs.filter(function (c) { return !c.parent_id && !(c.deleted_at && !cs.some(function (k) { return k.parent_id === c.id && !k.deleted_at; })); });
    h += '<div class="card o5"><div class="ch"><h2>Discussion</h2><span class="muted small">Shared with partners who have Site Review</span></div><div class="cmts">' +
      top.map(function (c) { return rvComment(c, cs.filter(function (k) { return k.parent_id === c.id && !k.deleted_at; })); }).join('') +
      '<div class="compose"><textarea data-rvcompose="new" placeholder="Write a comment"></textarea><div class="row"><span class="muted small" style="margin-right:auto">No emails or notifications are sent.</span><button class="btn pri sm" data-rv="cPost">Comment</button></div></div></div></div>';
    // all facts
    var fr = (facts.facts || []);
    h += '<details class="card o7 rvfd"' + (window.innerWidth > 760 ? ' open' : '') + '><summary class="ch"><h2>All site facts</h2><span class="muted small">From the screening tool (' + fr.length + ')</span></summary>' + (S.rvFacts[s.id] ? '<div class="rvfacts">' + fr.map(function (x) {
      return '<div class="k">' + esc(x[0]) + '</div><div class="v">' + esc(rvFmtVal(x[1])) + '</div>'; }).join('') + ((facts.addresses || []).length > 1 ? '<div class="k">Addresses</div><div class="v">' + esc(facts.addresses.join('; ')) + '</div>' : '') + '</div>' : '<div class="muted">Loading...</div>') + '</details>';
    h += '</div><div class="stack">';
    // grade card (one shared grade and note; any member with access can change it)
    h += '<div class="card rvgcard o2"><div class="ch"><h2>Grade</h2><span class="muted small">Shared. Either of you can change it.</span></div>' +
      rvGradeSeg(s) + (s.grade ? ' <button class="btn sm link" data-rv="clearGrade" data-id="' + esc(s.id) + '">Clear</button>' : '') +
      '<div style="margin-top:6px">' + rvGradedLine(s) + '</div>' +
      '<label class="field" style="margin-top:10px"><span>Notes (shared)</span><textarea class="txt" rows="3" data-rvnote="' + esc(s.id) + '" placeholder="Why this grade, what to check">' + esc(s.grade_note || '') + '</textarea></label></div>';
    // status + deals
    var deal = s.deal_id ? dealById(s.deal_id) : null;
    h += '<div class="card o4"><div class="ch"><h2>Status</h2>' + (s.updated_by ? '<span class="edtag">Last change by <b>' + esc(s.updated_by) + '</b>, ' + esc(ago(s.updated_at)) + '</span>' : '') + '</div>' +
      '<div class="rvsteps">' + RV_STATUS.map(function (x) { return '<button class="btn sm' + (s.status === x ? ' pri' : '') + '" data-rv="status" data-id="' + esc(s.id) + '" data-v="' + x + '">' + x + '</button>'; }).join('') + '</div>';
    if (deal) h += '<div class="rvdeal">In Active Deals: <a href="#/deal/' + esc(deal.slug) + '"><b>' + esc(deal.name) + '</b></a> <button class="btn sm link" data-rv="unlinkDeal" data-id="' + esc(s.id) + '">Unlink</button></div>';
    else if (s.status === 'Pursue' || s.status === 'Outreach' || s.status === 'LOI') {
      var ad = activeDeals();
      h += '<div class="rvdeal"><div class="small" style="margin-bottom:6px">Roll this site into Active Deals:</div><button class="btn sm pri" data-rv="makeDeal" data-id="' + esc(s.id) + '">+ Add to Active Deals</button>' +
        (ad.length ? ' <select class="box" data-rvlink="' + esc(s.id) + '"><option value="">or link an existing deal</option>' + ad.map(function (d) { return '<option value="' + esc(d.id) + '">' + esc(d.name) + '</option>'; }).join('') + '</select>' : '') +
        '<div class="muted small" style="margin-top:6px">Note: Active Deals is visible to Brad when he signs in. Site Review itself stays hidden.</div></div>';
    } else h += '<div class="muted small" style="margin-top:8px">Set Pursue to roll it into Active Deals.</div>';
    h += '</div>';
    // history: collapsed and muted at the bottom (phone order o6 is last)
    h += '<details class="card o6 rvhist"><summary class="ch"><h2>Change history</h2><span class="muted small">' + (hist.length ? hist.length + (hist.length === 1 ? ' entry' : ' entries') : 'No changes yet') + '</span></summary>' +
      (S.rvHist[s.id] === 'loading' ? '<div class="muted">Loading...</div>' : hist.length ? hist.map(rvHistLine).join('') : '<div class="muted small">No changes yet.</div>') +
      '<div class="muted small" style="margin-top:6px">Facts loaded ' + esc(ago(s.updated_at)) + '.</div></details>';
    h += '</div></div>';
    return h;
  }

  // ------------------------------------------------ writes
  function rvSaveGrade(sid, patch) { return rvUpdateSite(sid, patch); }
  async function rvUpdateSite(sid, patch) {
    var s = S.review_sites.find(function (x) { return x.id === sid; }); if (!s) return false;
    var prev = Object.assign({}, s); Object.assign(s, patch);
    savingStart();
    var r = await sb.from('review_sites').update(patch).eq('id', sid).select('id,status,deal_id,grade,grade_note,graded_by,graded_at,updated_at,updated_by');
    savingEnd();
    if (r.error || !r.data || !r.data.length) { Object.assign(s, prev); toast('Could not save: ' + (r.error ? r.error.message : 'no access'), true); render(); return false; }
    Object.assign(s, r.data[0]); delete S.rvHist[sid];
    var rr = route(); if (rr.v === 'review' && !rr.key) rvUpdateBody(); else render();
    return true;
  }
  async function rvMakeDeal(sid) {
    var s = S.review_sites.find(function (x) { return x.id === sid; }); if (!s) return;
    if (!confirm('Add "' + rvTitle(s) + ', ' + rvCity(s) + '" to Active Deals?\n\nActive Deals is visible to Brad when he signs in. Site Review stays hidden.')) return;
    var name = rvTitle(s) + ', ' + rvCity(s), slug = slugify(name);
    if (S.deals.some(function (d) { return d.slug === slug; })) slug += '-' + Math.random().toString(36).slice(2, 6);
    var summary = (s.acres != null ? Number(s.acres).toFixed(2) + ' ac' : '') + (s.est_units ? ', about ' + s.est_units + ' units at the AB 1751 floor' : '') + (s.zones ? ', zone ' + s.zones : '') +
      '. APN ' + (s.apns || []).map(rvApn).join(', ') + '. From Site Review (screening site ' + s.site_key + ').';
    var d = await insert('deals', { name: name, slug: slug, status: 'Prospect', location: rvCity(s), summary: summary, sort: S.deals.length + 1 }, true);
    if (d) { await rvUpdateSite(sid, { deal_id: d.id }); toast('Added to Active Deals'); }
  }
  async function rvPost(parent) {
    var key = parent || 'new', el = root.querySelector('[data-rvcompose="' + key + '"]');
    var body = (el ? el.value : '').trim(); if (!body) return;
    var s = S.review_sites.find(function (x) { return x.site_key === route().key; }); if (!s) return;
    savingStart();
    var r = await sb.from('review_comments').insert({ review_site_id: s.id, parent_id: parent || null, body: body }).select();
    savingEnd();
    if (r.error) { toast('Could not post: ' + r.error.message, true); return; }
    S.rvComments.push(r.data[0]); S.rvReply = null; delete S.rvHist[s.id];
    if (el) { el.value = ''; el.blur(); }
    render(); toast(parent ? 'Reply posted' : 'Comment posted');
  }
  async function rvCommentPatch(id, patch) {
    savingStart();
    var r = await sb.from('review_comments').update(patch).eq('id', id).select();
    savingEnd();
    if (r.error || !r.data || !r.data.length) { toast('Could not save: ' + (r.error ? r.error.message : 'not allowed'), true); return; }
    var i = S.rvComments.findIndex(function (c) { return c.id === id; }); if (i >= 0) S.rvComments[i] = r.data[0];
    delete S.rvHist[r.data[0].review_site_id]; S.rvEditC = null; render();
  }

  // ------------------------------------------------ events
  root.addEventListener('click', function (e) {
    var b = e.target.closest('[data-rv]'); if (!b || !root.contains(b) || b.tagName === 'INPUT') return;
    var a = b.getAttribute('data-rv'), id = b.getAttribute('data-id'), v = b.getAttribute('data-v');
    if (a === 'grade') { var gs = S.review_sites.find(function (x) { return x.id === id; }); if (gs) rvSaveGrade(id, { grade: gs.grade === v ? null : v }); }
    else if (a === 'clearGrade') rvSaveGrade(id, { grade: null });
    else if (a === 'status') rvUpdateSite(id, { status: v });
    else if (a === 'page') { if (route().v === 'sites') return; S.rvf.page = +v; rvUpdateBody(); var t = document.querySelector('.rvtool'); if (t) t.scrollIntoView({ block: 'start' }); }
    else if (a === 'view') { S.rvf.view = v; S.rvf.page = 1; render(); }
    else if (a === 'clear') { S.rvf = { q: '', city: '', grade: '', status: '', flag: '', view: '', page: 1 }; render(); }
    else if (a === 'makeDeal') rvMakeDeal(id);
    else if (a === 'unlinkDeal') { if (confirm('Unlink this site from its deal? The deal stays in Active Deals.')) rvUpdateSite(id, { deal_id: null }); }
    else if (a === 'cPost') rvPost(b.getAttribute('data-parent'));
    else if (a === 'reply') { S.rvReply = id; render(); var ta = root.querySelector('[data-rvcompose="' + id + '"]'); if (ta) ta.focus(); }
    else if (a === 'replyCancel') { S.rvReply = null; render(); }
    else if (a === 'cEdit') { S.rvEditC = id; render(); }
    else if (a === 'cCancel') { S.rvEditC = null; render(); }
    else if (a === 'cSave') { var el = root.querySelector('[data-rvcedit="' + id + '"]'); if (el && el.value.trim()) rvCommentPatch(id, { body: el.value.trim() }); }
    else if (a === 'cDel') { if (confirm('Delete this comment? This is recorded in the change history.')) rvCommentPatch(id, { deleted_at: new Date().toISOString() }); }
  });
  root.addEventListener('change', function (e) {
    var el = e.target;
    if (el.hasAttribute('data-rvf') && el.tagName === 'SELECT') { S.rvf[el.getAttribute('data-rvf')] = el.value; S.rvf.page = 1; rvUpdateBody(); }
    else if (el.hasAttribute('data-rvstatus')) rvUpdateSite(el.getAttribute('data-rvstatus'), { status: el.value });
    else if (el.hasAttribute('data-rvlink') && el.value) rvUpdateSite(el.getAttribute('data-rvlink'), { deal_id: el.value });
  });
  root.addEventListener('input', function (e) {
    var el = e.target;
    if (el.getAttribute('data-rvf') === 'q') { S.rvf.q = el.value; S.rvf.page = 1; rvUpdateBody(); }
  });
  root.addEventListener('focusout', function (e) {
    var el = e.target;
    if (el.hasAttribute && el.hasAttribute('data-rvnote')) {
      var sid = el.getAttribute('data-rvnote'), cur = S.review_sites.find(function (x) { return x.id === sid; }), v = el.value.trim() || null;
      if (cur && (cur.grade_note || null) !== v) rvSaveGrade(sid, { grade_note: v });
    }
  });
  root.addEventListener('keydown', function (e) {
    var el = e.target;
    if (el.hasAttribute && el.hasAttribute('data-rvcompose') && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); var k = el.getAttribute('data-rvcompose'); rvPost(k === 'new' ? null : k); }
  });

  // ---------------------------------------------------------------- click actions
  var ACTS = {
    ownerFilter: function (b) { S.ownerFilter = b.getAttribute('data-v'); render(); },
    actFilter: function (b) { S.actFilter = b.getAttribute('data-v'); render(); },
    openSite: function (b) { location.hash = S.rvOn ? stHrefForPortalCode(b.getAttribute('data-code')) : '#/screening/' + encodeURIComponent(b.getAttribute('data-code')); },
    closeSite: function () { location.hash = S.rvOn ? siteCountyHref(stRouteCounty()) : '#/screening'; },
    showFlagged: function () { S.f = { q: '', status: '', priority: '', owner: '', cat: '', flagged: true }; },
    openAddSite: function () { S.addSite = true; },
    toggleAddSite: function () { S.addSite = !S.addSite; render(); },
    mentionsRead: function () { localStorage.setItem('portal.mentionsSeen.' + S.me.display_name, String(Date.now())); render(); },
    del: function (b) {
      if (!confirm('Remove ' + b.getAttribute('data-label') + '? This is recorded in the activity log.')) return;
      del(b.getAttribute('data-t'), b.getAttribute('data-id'));
    },
    moreNav: function () { S.moreNav = !S.moreNav; render(); },
    moreNavClose: function () { S.moreNav = false; render(); },
    adminNav: function () {
      var on = false;
      try { on = localStorage.getItem('portal.adminNav') === '1'; } catch (e) {}
      try { localStorage.setItem('portal.adminNav', on ? '0' : '1'); } catch (e) {}
      render();
    },
    relAdd: async function (b) {
      var kind = b.getAttribute('data-kind') || 'lender';
      var nameEl = root.querySelector('[data-rel-new="name"][data-kind="' + kind + '"]');
      var firmEl = root.querySelector('[data-rel-new="firm"][data-kind="' + kind + '"]');
      var name = nameEl && nameEl.value.trim();
      if (!name) { toast('Enter a name', true); return; }
      var n = (S.relationships || []).filter(function (r) { return r.kind === kind; }).length;
      var r = await insert('relationships', { kind: kind, name: name, firm: (firmEl && firmEl.value.trim()) || null, sort: n });
      if (r && nameEl) nameEl.value = '';
      if (r && firmEl) firmEl.value = '';
    },
    relDocAdd: async function (b) {
      var kind = b.getAttribute('data-kind') || 'lender';
      var titleEl = root.querySelector('[data-reldoc-new="title"][data-kind="' + kind + '"]');
      var urlEl = root.querySelector('[data-reldoc-new="url"][data-kind="' + kind + '"]');
      var title = titleEl && titleEl.value.trim();
      var url = urlEl && urlEl.value.trim();
      if (!title) { toast('Enter a title', true); return; }
      if (url && !safeUrl(url)) { toast('Links must start with https://', true); return; }
      var n = (S.relationship_docs || []).filter(function (d) { return d.kind === kind; }).length;
      var r = await insert('relationship_docs', { kind: kind, title: title, url: url || null, sort: n });
      if (r && titleEl) titleEl.value = '';
      if (r && urlEl) urlEl.value = '';
    },
    relDealOff: function (b) {
      var rid = b.getAttribute('data-rid'), did = b.getAttribute('data-deal');
      var row = (S.relationship_deals || []).find(function (x) { return x.relationship_id === rid && x.deal_id === did; });
      if (row) del('relationship_deals', row.id);
    },
    flag: function (b) { var s = siteById(b.getAttribute('data-id')); if (s) save('sites', s.id, { flagged: !s.flagged }); },
    addDeal: async function () {
      var name = prompt('Name of the new deal (for example: Oak Street, Escondido)'); if (!name || !name.trim()) return;
      var slug = slugify(name); if (S.deals.some(function (d) { return d.slug === slug; })) slug += '-' + Math.random().toString(36).slice(2, 6);
      var r = await insert('deals', { name: name.trim(), slug: slug, status: 'Prospect', sort: S.deals.length + 1 });
      if (r) location.hash = '#/deal/' + r.slug;
    },
    archiveDeal: function (b) {
      if (confirm('Archive this deal? It disappears from lists but stays in the database and the log.'))
        save('deals', b.getAttribute('data-id'), { archived_at: new Date().toISOString() }).then(function () { location.hash = '#/deals'; });
    },
    archiveSite: function (b) {
      if (confirm('Archive this site? It disappears from the list but stays in the database and the log.'))
        save('sites', b.getAttribute('data-id'), { archived_at: new Date().toISOString() }).then(function () { location.hash = S.rvOn ? siteCountyHref(stRouteCounty()) : '#/screening'; });
    },
    addTerm: function (b) { var id = b.getAttribute('data-id'); insert('deal_terms', { deal_id: id, label: 'New term', value: null, sort: S.deal_terms.filter(function (t) { return t.deal_id === id; }).length }); },
    addDate: function () { insert('key_dates', { date: todayISO(), title: 'New date', kind: 'Upcoming' }); },
    cPost: function (b) { postComment(b.getAttribute('data-key')); },
    cEdit: function (b) { S.editComment = b.getAttribute('data-id'); render(); },
    cCancel: function () { S.editComment = null; render(); },
    cSave: function (b) {
      var id = b.getAttribute('data-id'), ta = root.querySelector('[data-cedit="' + id + '"]'), body = ta ? ta.value.trim() : '';
      if (!body) return; S.editComment = null; if (ta) ta.blur(); save('comments', id, { body: body, mentions: parseMentions(body) });
    },
    cDel: function (b) { if (confirm('Delete your comment?')) save('comments', b.getAttribute('data-id'), { deleted_at: new Date().toISOString() }); },
    fAdd: async function (b) {
      var type = b.getAttribute('data-type'), id = b.getAttribute('data-id'), key = type + ':' + id;
      var ti = root.querySelector('[data-fnew="title"][data-key="' + key + '"]'), ui = root.querySelector('[data-fnew="url"][data-key="' + key + '"]');
      var url = ui.value.trim(), title = ti.value.trim();
      if (!safeUrl(url)) { toast('Paste a link that starts with https://', true); return; }
      if (!title) title = PROV_LABEL[provider(url)] + ' link';
      var r = await insert('files', { entity_type: type, entity_id: id, title: title, url: url, provider: provider(url), sort: S.files.filter(function (f) { return f.entity_id === id; }).length });
      if (r) toast('Link added');
    },
    createSite: async function () {
      var g = function (k) { var el = root.querySelector('[data-ns="' + k + '"]'); return el ? el.value.trim() : ''; };
      var code = g('code'); if (!code) { toast('Site ID is required', true); return; }
      if (S.sites.some(function (s) { return String(s.code).toLowerCase() === code.toLowerCase(); })) { toast('That site ID already exists', true); return; }
      var apns = g('apns').split(/[,;\s]+/).map(normApn).filter(function (a) { return a.length >= 7 && a.length <= 12; });
      var clash = apns.filter(function (a) { return S.site_parcels.some(function (p) { return p.apn === a; }); });
      if (clash.length) { toast('APN ' + clash[0] + ' already belongs to another site', true); return; }
      var acres = g('acres') ? Number(g('acres')) : null, units = g('est_units') ? parseInt(g('est_units'), 10) : null;
      var s = await insert('sites', { code: code, jurisdiction: g('jurisdiction') || null, county: g('county') || null, apn_text: g('apns') || null, acres: isFinite(acres) ? acres : null, est_units: isFinite(units) ? units : null, source: 'portal' }, true);
      if (!s) return;
      for (var i = 0; i < apns.length; i++) await insert('site_parcels', { apn: apns[i], site_id: s.id }, true);
      S.addSite = false; location.hash = S.rvOn ? stHrefForPortalCode(s.code) : '#/screening/' + encodeURIComponent(s.code); render(); toast('Site added');
    },
    exportCsv: function () {
      var cols = ['code', 'rank', 'category', 'jurisdiction', 'county', 'apn_text', 'acres', 'zone', 'est_units', 'status', 'priority', 'owner', 'grade', 'flagged', 'flag_note', 'contact', 'notes', 'price_signal', 'assessed', 'storage_url', 'updated_by', 'updated_at'];
      var q = function (v) { v = v == null ? '' : String(v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
      var lines = [cols.join(',')].concat(filteredSites().map(function (s) { return cols.map(function (c) { return q(s[c]); }).join(','); }));
      var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/csv' })); a.download = 'screening-sites-' + todayISO() + '.csv';
      document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    },
    signIn: function () { signIn(); },
    magic: async function () {
      var email = (document.getElementById('li-email') || {}).value; if (!email) { S.loginErr = 'Enter your email first.'; render(); return; }
      var r = await sb.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: false, emailRedirectTo: location.origin + location.pathname } });
      S.loginErr = r.error ? r.error.message : null; S.loginMsg = r.error ? null : 'Check your email for a sign-in link.'; render();
    },
    forgot: async function () {
      var email = (document.getElementById('li-email') || {}).value; if (!email) { S.loginErr = 'Enter your email first.'; render(); return; }
      var r = await sb.auth.resetPasswordForEmail(email.trim(), { redirectTo: location.origin + location.pathname });
      S.loginErr = r.error ? r.error.message : null; S.loginMsg = r.error ? null : 'If that email is a member, a reset link is on its way.'; render();
    },
    setPw: function () { setPw(); },
    signOut: async function () { stopRealtime(); await sb.auth.signOut(); }
  };
  root.addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]'); if (!b || !root.contains(b)) return;
    var a = b.getAttribute('data-act'); if (!ACTS[a]) return;
    if (b.tagName === 'BUTTON' || b.classList.contains('scrim')) e.preventDefault();
    ACTS[a](b, e);
  });
  async function signIn() {
    var email = (document.getElementById('li-email') || {}).value || '', pw = (document.getElementById('li-pw') || {}).value || '';
    if (!email || !pw) { S.loginErr = 'Enter your email and password.'; render(); return; }
    var r = await sb.auth.signInWithPassword({ email: email.trim(), password: pw });
    if (r.error) { S.loginErr = r.error.message === 'Invalid login credentials' ? 'That email and password do not match.' : r.error.message; S.loginMsg = null; render(); }
  }
  async function setPw() {
    var a = (document.getElementById('np1') || {}).value || '', b = (document.getElementById('np2') || {}).value || '';
    if (a.length < 10) { S.loginErr = 'Use at least 10 characters.'; render(); return; }
    if (a !== b) { S.loginErr = 'The two passwords do not match.'; render(); return; }
    var r = await sb.auth.updateUser({ password: a });
    if (r.error) { S.loginErr = r.error.message; render(); return; }
    S.needPassword = false; S.loginErr = null; history.replaceState(null, '', location.pathname + '#/'); toast('Password saved'); boot();
  }

  // ---------------------------------------------------------------- boot
  async function boot() {
    if (!S.session || S.loading) { render(); return; }
    if (S.needPassword) { render(); return; }
    try {
      S.loading = true; render();
      await loadAll();
      var email = String(S.session.user.email || '').toLowerCase();
      S.me = S.members.find(function (m) { return m.email === email; }) || null;
      S.notMember = !S.me;
      if (S.me) { await rvCheckFeature(); startRealtime(); }
    } catch (err) {
      S.loading = false; S.loaded = false;
      toast('Could not load data: ' + (err.message || err), true);
    }
    render();
  }
  window.addEventListener('hashchange', function () { render(); trackPresence(); });
  window.addEventListener('resize', function () { bindWideTables(); });
  window.addEventListener('resize', function () { clearTimeout(window.__rz); window.__rz = setTimeout(function () { if (route().v === 'screening') updateSitesBody(); }, 150); });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && S.me && Date.now() - S.lastLoad > 60000) loadAll().then(function () { if (S.rvOn && S.rvLoaded) return rvLoad(true); }).then(render).catch(function () { });
  });
  setInterval(function () { if (S.me && !isEditing() && !document.hidden) render(); }, 60000); // refresh the "2h ago" labels

  if (!sb) { render(); return; }
  if (hashErr) S.loginErr = decodeURIComponent(hashErr.replace(/\+/g, ' '));
  sb.auth.onAuthStateChange(function (event, session) {
    var had = !!S.session;
    S.session = session;
    if (event === 'PASSWORD_RECOVERY') S.needPassword = true;
    if (!session) { stopRealtime(); S.me = null; S.loaded = false; S.notMember = false; render(); return; }
    if (!had || (event === 'SIGNED_IN' && !S.loaded)) setTimeout(boot, 0);
  });
  sb.auth.getSession().then(function (r) {
    S.session = r.data.session;
    if (S.session && (hashType === 'invite' || hashType === 'recovery')) S.needPassword = true;
    if (S.session && /access_token=/.test(location.hash)) history.replaceState(null, '', location.pathname + '#/');
    boot();
  });

  var REL_STATUS = ['Prospect', 'Introduced', 'In discussion', 'Diligence', 'Term sheet', 'Committed', 'Passed', 'Inactive'];
  var REL_TYPE = {
    lender: ['Bank', 'Credit union', 'Private lender', 'Hard money', 'Agency', 'Other'],
    investor: ['LP', 'Preferred equity', 'Co-GP', 'Family office', 'Institutional', 'Individual', 'Other']
  };
  var REL_DOC_TYPE = ['Term sheet', 'LOI', 'NDA', 'Commitment letter', 'Subscription', 'Operating agreement', 'Other'];

  function relIsPhone() { return window.matchMedia && window.matchMedia('(max-width:760px)').matches; }
  function relRows(kind) {
    return (S.relationships || []).filter(function (r) { return r.kind === kind; })
      .sort(function (a, b) { return (a.sort - b.sort) || String(a.name || '').localeCompare(b.name || ''); });
  }
  function relDocsOf(kind) {
    return (S.relationship_docs || []).filter(function (d) { return d.kind === kind; })
      .sort(function (a, b) {
        var da = a.doc_date ? String(a.doc_date).slice(0, 10) : '';
        var db = b.doc_date ? String(b.doc_date).slice(0, 10) : '';
        return db.localeCompare(da) || (a.sort - b.sort) || String(a.title || '').localeCompare(b.title || '');
      });
  }
  function relDealIds(rid) {
    return (S.relationship_deals || []).filter(function (x) { return x.relationship_id === rid; }).map(function (x) { return x.deal_id; });
  }
  function relAmt(v) {
    if (v == null || v === '') return '';
    var n = Number(v);
    return isFinite(n) ? String(n) : String(v);
  }
  function relDealCell(r) {
    var ids = relDealIds(r.id);
    var chips = ids.map(function (id) {
      var d = dealById(id);
      if (!d) return '';
      return '<span class="rel-chip">' + esc(d.name) +
        '<button type="button" class="x" title="Remove deal" data-act="relDealOff" data-rid="' + esc(r.id) + '" data-deal="' + esc(id) + '">&times;</button></span>';
    }).join('');
    var left = activeDeals().filter(function (d) { return ids.indexOf(d.id) < 0; });
    var add = left.length
      ? '<select class="box rel-deal-add" data-rel-deal="' + esc(r.id) + '"><option value="">Add deal</option>' +
        left.map(function (d) { return '<option value="' + esc(d.id) + '">' + esc(d.name) + '</option>'; }).join('') + '</select>'
      : '';
    return '<div class="rel-deals">' + chips + add + '</div>';
  }
  function relRowCells(r, kind) {
    return '<td>' + inl('relationships', r.id, 'name', r.name || '', { b: true, req: 1, ph: 'Name' }) + delBtn('relationships', r.id, r.name || 'this contact') + '</td>' +
      '<td>' + inl('relationships', r.id, 'firm', r.firm || '', { ph: 'Firm / entity' }) + '</td>' +
      '<td>' + box('relationships', r.id, 'type', r.type || '', REL_TYPE[kind], 'Type') + '</td>' +
      '<td>' + relDealCell(r) + '</td>' +
      '<td>' + pill('relationships', r.id, 'status', r.status || '', REL_STATUS, 'Status') + '</td>' +
      '<td>' + inl('relationships', r.id, 'commitment_amount', relAmt(r.commitment_amount), { type: 'num', ph: 'Amount' }) + '</td>' +
      '<td>' + pill('relationships', r.id, 'owner', r.owner || '', ownerOpts(), 'Owner') + '</td>' +
      '<td>' + dateIn('relationships', r.id, 'last_contact', r.last_contact) + '</td>' +
      '<td>' + inl('relationships', r.id, 'next_step', r.next_step || '', { multi: 1, ph: 'Next step' }) + '</td>' +
      '<td>' + inl('relationships', r.id, 'notes', r.notes || '', { multi: 1, ph: 'Notes' }) + '</td>';
  }
  function relCard(r, kind) {
    return '<article class="rel-card">' +
      '<div class="rel-card-hd">' + inl('relationships', r.id, 'name', r.name || '', { b: true, req: 1, ph: 'Name' }) + delBtn('relationships', r.id, r.name || 'this contact') + '</div>' +
      '<label>Firm / entity' + inl('relationships', r.id, 'firm', r.firm || '', { ph: 'Firm / entity' }) + '</label>' +
      '<div class="rel-2">' +
        '<label>Type' + box('relationships', r.id, 'type', r.type || '', REL_TYPE[kind], 'Type') + '</label>' +
        '<label>Status' + pill('relationships', r.id, 'status', r.status || '', REL_STATUS, 'Status') + '</label>' +
      '</div>' +
      '<label>Deal(s)' + relDealCell(r) + '</label>' +
      '<div class="rel-2">' +
        '<label>Commitment' + inl('relationships', r.id, 'commitment_amount', relAmt(r.commitment_amount), { type: 'num', ph: 'Amount' }) + '</label>' +
        '<label>Owner' + pill('relationships', r.id, 'owner', r.owner || '', ownerOpts(), 'Owner') + '</label>' +
      '</div>' +
      '<label>Last contact' + dateIn('relationships', r.id, 'last_contact', r.last_contact) + '</label>' +
      '<label>Next step' + inl('relationships', r.id, 'next_step', r.next_step || '', { multi: 1, ph: 'Next step' }) + '</label>' +
      '<label>Notes' + inl('relationships', r.id, 'notes', r.notes || '', { multi: 1, ph: 'Notes' }) + '</label>' +
    '</article>';
  }
  function relAddRow(kind, noun) {
    return '<div class="addrow rel-add">' +
      '<input class="txt" data-rel-new="name" data-kind="' + esc(kind) + '" placeholder="Name">' +
      '<input class="txt" data-rel-new="firm" data-kind="' + esc(kind) + '" placeholder="Firm / entity">' +
      '<button type="button" class="btn sm" data-act="relAdd" data-kind="' + esc(kind) + '">Add ' + esc(noun) + '</button></div>';
  }
  function relDocCells(d) {
    var deals = activeDeals();
    var dealSel = '<select class="box" ' + attrs('relationship_docs', d.id, 'deal_id') + '><option value="">Deal</option>' +
      deals.map(function (x) { return '<option value="' + esc(x.id) + '"' + (d.deal_id === x.id ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('') + '</select>';
    var link = inl('relationship_docs', d.id, 'url', d.url || '', { type: 'url', ph: 'https://' });
    if (d.url) link += ' <a class="btn sm link" href="' + esc(d.url) + '" target="_blank" rel="noopener">Open</a>';
    return '<td>' + inl('relationship_docs', d.id, 'title', d.title || '', { b: true, req: 1, ph: 'Title' }) + delBtn('relationship_docs', d.id, d.title || 'this document') + '</td>' +
      '<td>' + box('relationship_docs', d.id, 'type', d.type || '', REL_DOC_TYPE, 'Type') + '</td>' +
      '<td>' + link + '</td>' +
      '<td>' + dealSel + '</td>' +
      '<td>' + dateIn('relationship_docs', d.id, 'doc_date', d.doc_date) + '</td>';
  }
  function relDocCard(d) {
    var deals = activeDeals();
    var dealSel = '<select class="box" ' + attrs('relationship_docs', d.id, 'deal_id') + '><option value="">Deal</option>' +
      deals.map(function (x) { return '<option value="' + esc(x.id) + '"' + (d.deal_id === x.id ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('') + '</select>';
    return '<article class="rel-card">' +
      '<div class="rel-card-hd">' + inl('relationship_docs', d.id, 'title', d.title || '', { b: true, req: 1, ph: 'Title' }) + delBtn('relationship_docs', d.id, d.title || 'this document') + '</div>' +
      '<div class="rel-2"><label>Type' + box('relationship_docs', d.id, 'type', d.type || '', REL_DOC_TYPE, 'Type') + '</label>' +
        '<label>Date' + dateIn('relationship_docs', d.id, 'doc_date', d.doc_date) + '</label></div>' +
      '<label>Deal' + dealSel + '</label>' +
      '<label>Link' + inl('relationship_docs', d.id, 'url', d.url || '', { type: 'url', ph: 'https://' }) +
        (d.url ? ' <a class="btn sm link" href="' + esc(d.url) + '" target="_blank" rel="noopener">Open</a>' : '') + '</label>' +
    '</article>';
  }
  function relDocAdd(kind) {
    return '<div class="addrow rel-add">' +
      '<input class="txt" data-reldoc-new="title" data-kind="' + esc(kind) + '" placeholder="Title">' +
      '<input class="txt" data-reldoc-new="url" data-kind="' + esc(kind) + '" placeholder="https://">' +
      '<button type="button" class="btn sm" data-act="relDocAdd" data-kind="' + esc(kind) + '">Add document</button></div>';
  }
  function vRel(kind) {
    var title = kind === 'investor' ? 'Investors' : 'Lenders';
    var noun = kind === 'investor' ? 'investor' : 'lender';
    var rows = relRows(kind);
    var docs = relDocsOf(kind);
    var phone = relIsPhone();
    var h = '<div class="hd"><div><h1>' + esc(title) + '</h1></div><div class="r">' +
      (rows.length ? '<span class="muted small">' + rows.length + '</span>' : '') + '</div></div>';
    if (phone) {
      h += '<div class="rel-cards">' + rows.map(function (r) { return relCard(r, kind); }).join('') + '</div>';
    } else {
      h += '<div class="card rel-wrap"><div class="tbl-scroll"><table class="t rel-table"><thead><tr>' +
        '<th>Name</th><th>Firm / entity</th><th>Type</th><th>Deal(s)</th><th>Status</th><th>Commitment</th><th>Owner</th><th>Last contact</th><th>Next step</th><th>Notes</th>' +
        '</tr></thead><tbody>' +
        rows.map(function (r) { return '<tr>' + relRowCells(r, kind) + '</tr>'; }).join('') +
        '</tbody></table></div></div>';
    }
    h += relAddRow(kind, noun);
    h += '<div class="hd rel-doc-hd"><div><h2>Documents</h2></div><div class="r">' +
      (docs.length ? '<span class="muted small">' + docs.length + '</span>' : '') + '</div></div>';
    if (phone) {
      h += '<div class="rel-cards">' + docs.map(relDocCard).join('') + '</div>';
    } else {
      h += '<div class="card rel-wrap"><div class="tbl-scroll"><table class="t rel-table"><thead><tr>' +
        '<th>Title</th><th>Type</th><th>Link</th><th>Deal</th><th>Date</th></tr></thead><tbody>' +
        docs.map(function (d) { return '<tr>' + relDocCells(d) + '</tr>'; }).join('') +
        '</tbody></table></div></div>';
    }
    h += relDocAdd(kind);
    return h;
  }
  function vLenders() { return vRel('lender'); }
  function vInvestors() { return vRel('investor'); }

  // ---------------------------------------------------------------- Sites (merged Site Screening + Site Review)
  // Available to members with feature_access.site_review (both partners).
  // Shared editable fields live on public.sites + comments, the same records as the
  // shared map at /sync/, keyed by map_site_id and APN. Review-queue rows that are
  // not already on the shared list get a normal sites row (visible to all members).
  var ST_STATUS = ['New', 'Reviewing', 'Owner contacted', 'In talks', 'Pursue', 'Outreach', 'LOI', 'Pass', 'Dead'];
  var ST_GRADES = ['A', 'B', 'C', 'D', 'Pass'];
  var ST_CONTACT = ['contact_name', 'contact_phone', 'contact_email', 'mailing_address', 'contact_notes'];
  var ST_TONE = Object.assign({}, RV_TONE, { 'Owner contacted': 'warn', 'In talks': 'ok', 'Pass': 'bad' });
  var ST_GTONE = Object.assign({}, RV_GTONE, { D: 'bad' });
  S.stf = S.stf || { q: '', city: '', grade: '', status: '', priority: '', flag: '', view: '', ranked: false, page: 1 };
  if (S.stf.ranked == null) S.stf.ranked = false;
  // Default for the "2-6 ac ranked" chip: off for every county, so the list opens unfiltered; the switch stays available (Peter, 2026-12-09).
  function stRankedDefault(c) { return false; }
  function stRankedForRoute() {
    var slug = (stRouteCounty() || {}).slug || 'san-diego';
    if (S.stRankedBy && Object.prototype.hasOwnProperty.call(S.stRankedBy, slug)) return S.stRankedBy[slug];
    return stRankedDefault(siteCountyBySlug(slug));
  }
  function stRememberRanked() { var slug = (stRouteCounty() || {}).slug || 'san-diego'; S.stRankedBy = S.stRankedBy || {}; S.stRankedBy[slug] = S.stf.ranked !== false; }

  function stDigits(a) { return String(a || '').replace(/\D/g, ''); }
  function stApnsOfReview(r) { return (r.apns || []).map(stDigits).filter(function (a) { return a.length >= 7; }); }
  function stApnsOfPortal(s) {
    var fromText = String(s.apn_text || '').split(/[^0-9]+/).filter(function (a) { return a.length >= 7; });
    var fromParcels = S.site_parcels.filter(function (p) { return p.site_id === s.id; }).map(function (p) { return stDigits(p.apn); });
    var seen = {}, out = [];
    fromParcels.concat(fromText).forEach(function (a) { if (a && !seen[a]) { seen[a] = 1; out.push(a); } });
    return out;
  }
  function stRouteCounty(routeObj) {
    var slug = (routeObj && routeObj.county) || ((typeof route === 'function' && route()) || {}).county;
    return siteCountyBySlug(slug) || defaultSiteCounty();
  }
  function stCountyOfModel(m) {
    if (m && m.p && m.p.county) return m.p.county;
    return 'San Diego';
  }
  function stInCounty(m, c) {
    if (!c) return true;
    var have = stCountyOfModel(m), want = siteCountyShortName(c);
    return have === want || have === c.name || have === c.slug;
  }
  function stCountyForPortal(s) {
    if (s && s.county) {
      return SITE_COUNTIES.find(function (c) { return siteCountyShortName(c) === s.county || c.name === s.county; }) || defaultSiteCounty();
    }
    return defaultSiteCounty();
  }
  function stHrefForPortal(s) { return stHrefForPortalCode(s && s.code); }
  function stHrefForPortalCode(code) {
    if (!code) return siteCountyHref(defaultSiteCounty());
    var s = allLiveSites().find(function (x) { return x.code === code; });
    var r = s ? stReviewForPortal(s) : null;
    var c = stCountyForPortal(s);
    if (r) return siteCountyHref(c, encodeURIComponent(r.site_key));
    return siteCountyHref(c, 'portal/' + encodeURIComponent(code));
  }
  function stReviewForPortal(s) {
    if (!s) return null;
    var byKey = S.review_sites.find(function (r) { return r.site_key === s.map_site_id || r.site_key === s.code; });
    if (byKey) return byKey;
    var aps = stApnsOfPortal(s), hit = null, n = 0;
    if (!aps.length) return null;
    S.review_sites.forEach(function (r) {
      var shared = stApnsOfReview(r).some(function (a) { return aps.indexOf(a) >= 0; });
      if (shared) { hit = r; n++; }
    });
    return n === 1 ? hit : (n > 1 ? hit : null);
  }
  function stPortalForReview(r) {
    if (!r) return null;
    var exact = allLiveSites().find(function (s) { return s.map_site_id === r.site_key || s.code === r.site_key; });
    if (exact) return exact;
    var aps = stApnsOfReview(r), hits = [];
    if (!aps.length) return null;
    allLiveSites().forEach(function (s) {
      if (stApnsOfPortal(s).some(function (a) { return aps.indexOf(a) >= 0; })) hits.push(s);
    });
    return hits.length ? hits[0] : null;
  }
  function stUnmatchedPortal() {
    return allLiveSites().filter(function (s) { return !stReviewForPortal(s); });
  }
  function stGet(p, r, f) {
    if (f === 'owner' || f === 'assigned_to') {
      if (p && p.owner) return p.owner;
      if (r && r.assigned_to) return r.assigned_to;
      return '';
    }
    if (p && p[f] != null && p[f] !== '') return p[f];
    if (r && r[f] != null && r[f] !== '') return r[f];
    return (p && p[f] != null) ? p[f] : (r && r[f]) || '';
  }
  function stAssessor(r) {
    var f = r && S.rvFacts[r.id];
    if (f && f.owners && f.owners.length) return f.owners.join(', ');
    return (r && (r.owner_bucket || r.owner_type)) || '';
  }

  async function stEnsurePortal(r) {
    var p = stPortalForReview(r);
    if (p) return p;
    var row = {
      code: r.site_key, source: 'map', category: 'From map', map_site_id: r.site_key, preview_only: false,
      jurisdiction: r.jurisdiction || null, apn_text: (r.apns || []).join(', ') || null,
      acres: r.acres != null ? r.acres : null, zone: r.zones || null, county: siteCountyShortName(stRouteCounty()) || 'San Diego', ahj: r.jurisdiction || null,
      status: r.status && r.status !== 'New' ? r.status : null, grade: r.grade || null,
      notes: r.notes || null, priority: r.priority || null, owner: r.assigned_to || null,
      contact_name: r.contact_name || null, contact_phone: r.contact_phone || null,
      contact_email: r.contact_email || null, mailing_address: r.mailing_address || null,
      contact_notes: r.contact_notes || null
    };
    var ins = await insert('sites', row, true);
    if (!ins) return null;
    var aps = stApnsOfReview(r);
    for (var i = 0; i < aps.length; i++) {
      if (!S.site_parcels.some(function (x) { return stDigits(x.apn) === aps[i]; })) {
        await insert('site_parcels', { apn: aps[i], site_id: ins.id }, true);
      }
    }
    return ins;
  }
  async function stSave(r, p, patch, quiet) {
    var dest = p;
    if (!dest && r) dest = await stEnsurePortal(r);
    if (!dest && p) dest = p;
    if (!dest) { toast('Could not save this site', true); return null; }
    var ok = await save('sites', dest.id, patch);
    return ok ? byKey('sites', dest.id) : null;
  }

  function stItemFromRoute(r) {
    if (r.kind === 'portal' || (r.kind === 'from-screening' && r.key && !S.review_sites.some(function (x) { return x.site_key === r.key; }))) {
      var code = r.key;
      if (r.kind === 'from-screening') {
        var ps = allLiveSites().find(function (x) { return x.code === code; });
        var rv = ps ? stReviewForPortal(ps) : null;
        if (rv) return { r: rv, p: ps };
        return { r: null, p: ps || null, code: code };
      }
      return { r: null, p: allLiveSites().find(function (x) { return x.code === code; }) || null, code: code };
    }
    if (r.key) {
      var rv2 = S.review_sites.find(function (x) { return x.site_key === r.key; }) || null;
      var ps2 = rv2 ? stPortalForReview(rv2) : allLiveSites().find(function (x) { return x.code === r.key || x.map_site_id === r.key; });
      if (!rv2 && ps2) rv2 = stReviewForPortal(ps2);
      return { r: rv2, p: ps2 || null };
    }
    return null;
  }

  function stRowModel(r, p, extra) {
    var dl = r && r.deal_id && typeof dealById === 'function' ? dealById(r.deal_id) : null;
    var title = dl ? dl.name : (r ? rvTitle(r) : (p ? p.code + (p.jurisdiction ? ' · ' + p.jurisdiction : '') : ''));
    var city = r ? rvCity(r) : (p && p.jurisdiction) || '';
    var acres = stGet(p, r, 'acres');
    var units = r && r.est_units != null ? r.est_units : (p && p.est_units);
    return {
      r: r, p: p, extra: !!extra, title: title, city: city,
      acres: acres, units: units,
      grade: stGet(p, r, 'grade'), status: stGet(p, r, 'status') || 'New',
      priority: stGet(p, r, 'priority'), notes: stGet(p, r, 'notes'),
      owner: stGet(p, r, 'owner'),
      href: r ? siteCountyHref(stCountyForPortal(p), encodeURIComponent(r.site_key)) : siteCountyHref(stCountyForPortal(p), 'portal/' + encodeURIComponent(p.code)),
      rank: r ? r.review_rank : '',
      rank2: r && r.rank_2to6 != null ? r.rank_2to6 : null,
      rscore: r && r.rank_score != null ? Number(r.rank_score) : null,
      rwhy: r && r.rank_why ? r.rank_why : '',
      key: r ? r.site_key : ('portal:' + p.code)
    };
  }
  function stCatalog() {
    var used = {}, rows = [];
    S.review_sites.forEach(function (r) {
      if (!r.in_default_view && r.source !== 'map') return;
      var p = stPortalForReview(r);
      if (p) used[p.id] = 1;
      rows.push(stRowModel(r, p, false));
    });
    stUnmatchedPortal().forEach(function (p) {
      if (used[p.id]) return;
      rows.push(stRowModel(null, p, true));
    });
    return rows;
  }
  function stCountyCatalog(c) {
    return stCatalog().filter(function (m) { return stInCounty(m, c || stRouteCounty()); });
  }
  function stFiltered() {
    var f = S.stf, q = String(f.q || '').trim().toLowerCase(), qd = q.replace(/\D/g, '');
    var ranked = stRankedForRoute();
    return stCountyCatalog().filter(function (m) {
      if (f.city === '_target' ? (m.r ? RV_TARGET.indexOf(m.r.jurisdiction) < 0 : true) : (f.city && ((m.r && m.r.jurisdiction !== f.city) && (m.city !== f.city)))) return false;
      if (f.status && m.status !== f.status) return false;
      if (f.grade && (f.grade === '_none' ? !!m.grade : m.grade !== f.grade)) return false;
      if (f.priority && (f.priority === '_none' ? !!m.priority : m.priority !== f.priority)) return false;
      if (f.flag && m.r) { var fl = rvFlagsOf(m.r); if (f.flag === '_none' ? fl.length : fl.indexOf(f.flag) < 0) return false; }
      if (f.flag && !m.r && f.flag !== '_none') return false;
      if (ranked && !q && m.rank2 == null) return false;
      if (f.view === 'ungraded' && m.grade) return false;
      if (f.view === 'ab' && m.grade !== 'A' && m.grade !== 'B') return false;
      if (f.view === 'pursue' && ['Pursue', 'Outreach', 'LOI'].indexOf(m.status) < 0) return false;
      if (f.view === 'screening' && !m.p) return false;
      if (q) {
        var hay = [m.title, m.city, m.key, m.notes, m.p && m.p.code, m.p && m.p.apn_text, m.r && m.r.address, m.r && (m.r.apns || []).join(' ')].join(' ').toLowerCase();
        var apnHit = qd.length >= 3 && hay.replace(/\D/g, '').indexOf(qd) >= 0;
        if (!apnHit && hay.indexOf(q) < 0) return false;
      }
      return true;
    }).sort(function (a, b) {
      var qa = a.rank2 == null ? 999999 : a.rank2, qb = b.rank2 == null ? 999999 : b.rank2;
      if (qa !== qb) return qa - qb;
      var ra = a.rank === '' || a.rank == null ? 99999 : a.rank, rb = b.rank === '' || b.rank == null ? 99999 : b.rank;
      return ra - rb || String(a.title).localeCompare(String(b.title));
    });
  }

  function stGradeSeg(m) {
    var g = m.grade, id = m.p ? m.p.id : '', rk = m.r ? m.r.id : '', pk = m.p ? m.p.id : '', key = m.key;
    return '<div class="seg rvg">' + ST_GRADES.map(function (x) {
      return '<button data-st="grade" data-key="' + esc(key) + '" data-rid="' + esc(rk) + '" data-pid="' + esc(pk) + '" data-v="' + x + '" class="' + (g === x ? 'on ' + (ST_GTONE[x] || '') : '') + '">' + x + '</button>';
    }).join('') + '</div>';
  }
  function stStatusSel(m) {
    var v = m.status || 'New';
    return '<select class="pill ' + (ST_TONE[v] || '') + '" data-st="status" data-key="' + esc(m.key) + '" data-rid="' + esc(m.r ? m.r.id : '') + '" data-pid="' + esc(m.p ? m.p.id : '') + '">' +
      ST_STATUS.map(function (x) { return '<option' + (x === v ? ' selected' : '') + '>' + x + '</option>'; }).join('') + '</select>';
  }
  function stPriSel(m) {
    return '<select class="box" data-st="priority" data-key="' + esc(m.key) + '" data-rid="' + esc(m.r ? m.r.id : '') + '" data-pid="' + esc(m.p ? m.p.id : '') + '">' +
      opt(PRIORITY, m.priority, 'Priority') + '</select>';
  }
  function stSel(k, all, opts) {
    return '<select class="box" data-stf="' + k + '" aria-label="' + esc(all) + '"><option value="">' + esc(all) + '</option>' +
      opts.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (S.stf[k] === o[0] ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>';
  }

  function stListRow(m) {
    var nc = 0;
    if (m.p) nc += S.comments.filter(function (c) { return c.entity_type === 'site' && c.entity_id === m.p.id && !c.deleted_at; }).length;
    if (m.r) nc += S.rvComments.filter(function (c) { return c.review_site_id === m.r.id && !c.deleted_at; }).length;
    return '<tr data-stkey="' + esc(m.key) + '"><td class="n col-num st-rank' + (m.rank2 == null ? ' muted' : '') + '">' + (m.rank2 != null ? '<b>' + esc(m.rank2) + '</b>' + (m.rscore != null ? '<div class="small muted" title="Score out of 100: 60% AB 1751 eligibility, 40% financial">' + esc(Math.round(m.rscore)) + '</div>' : '') : '') + '</td>' +
      '<td class="col-site" style="min-width:160px"><a class="site-link" href="' + esc(m.href) + '">' + esc(m.title) + '</a>' +
        '<div class="muted small st-sub">' + esc(m.city) + (m.extra ? ' · screening only' : '') + (m.p && !m.p.preview_only && m.r ? ' · on Site Screening' : '') +
        (m.r ? ' ' + mapsLinks(m.r.lat, m.r.lon, 'st-ml', true) : '') + '</div>' +
        (m.r ? '<div class="rvchips">' + rvChips(m.r) + '</div>' : '') +
        (m.rwhy ? '<div class="small muted st-why" title="' + esc(m.rwhy) + '">' + esc(m.rwhy) + '</div>' : '') + '</td>' +
      '<td class="n">' + (m.acres != null && m.acres !== '' ? esc(Number(m.acres).toFixed(2)) : '') + '</td>' +
      '<td class="n">' + esc(m.units == null ? '' : m.units) + '</td>' +
      '<td>' + stGradeSeg(m) + '</td><td>' + stStatusSel(m) + '</td><td>' + stPriSel(m) + '</td>' +
      '<td class="st-notes" title="' + esc(m.notes || '') + '">' + esc((m.notes || '').slice(0, 120)) + ((m.notes || '').length > 120 ? '...' : '') + '</td>' +
      '<td><a class="btn sm" href="' + esc(m.href) + '">Open' + (nc ? ' · ' + nc : '') + '</a></td></tr>';
  }
  function stBody() {
    var list = stFiltered(), pages = Math.max(1, Math.ceil(list.length / RV_PAGE));
    if (S.stf.page > pages) S.stf.page = pages;
    if (S.stf.page < 1) S.stf.page = 1;
    var page = S.stf.page, slice = list.slice((page - 1) * RV_PAGE, page * RV_PAGE);
    var h = rvPager(list.length, page, pages);
    if (!slice.length) h += '<div style="padding:18px" class="muted">No sites match these filters.</div>';
    else {
      var tbl = '<table class="t st-table"><thead><tr><th class="col-num">Rank</th><th class="col-site">Site</th><th style="text-align:right">Acres</th><th style="text-align:right">Units</th><th>Grade</th><th>Status</th><th>Priority</th><th>Notes</th><th></th></tr></thead><tbody>' +
        slice.map(stListRow).join('') + '</tbody></table>';
      h += '<div class="tbl-scroll"><div class="tbl-top" aria-hidden="true"><div class="tbl-top-inner"></div></div><div class="tbl-wrap">' + tbl + '</div></div>';
    }
    h += rvPager(list.length, page, pages);
    return h;
  }
  function stStats(c) {
    c = c || stRouteCounty();
    var all = stCountyCatalog(c), by = { A: 0, B: 0, C: 0, D: 0, Pass: 0 };
    all.forEach(function (m) { if (m.grade && by[m.grade] != null) by[m.grade]++; });
    var graded = ST_GRADES.reduce(function (n, g) { return n + (by[g] || 0); }, 0);
    var unmatched = stUnmatchedPortal().filter(function (p) { return stInCounty({ p: p }, c); }).length;
    return { total: all.length, graded: graded, by: by, unmatched: unmatched };
  }
  function stNavCount(c) {
    if (!S.rvLoaded) return null;
    return stCountyCatalog(c).length;
  }

  function stRankedCount() {
    return stCountyCatalog().filter(function (m) { return m.rank2 != null; }).length;
  }
  function stFilterCount() {
    var f = S.stf, n = 0;
    ['city', 'grade', 'status', 'priority', 'flag'].forEach(function (k) { if (f[k]) n++; });
    return n;
  }
  function stFilterSelects() {
    var cities = {};
    stCountyCatalog().forEach(function (m) {
      var j = (m.r && m.r.jurisdiction) || m.city;
      if (j) cities[j] = (cities[j] || 0) + 1;
    });
    var cityOpts = [['_target', 'Target markets (San Marcos, Vista, Carlsbad, Escondido)']].concat(Object.keys(cities).sort().map(function (c) {
      return [c, (c === 'Unincorporated San Diego County' ? 'Unincorporated County' : c) + ' (' + cities[c] + ')'];
    }));
    return stSel('city', 'All cities', cityOpts) +
      stSel('grade', 'Any grade', [['_none', 'Not graded']].concat(ST_GRADES.map(function (g) { return [g, 'Grade ' + g]; }))) +
      stSel('status', 'All statuses', ST_STATUS.map(function (x) { return [x, x]; })) +
      stSel('priority', 'Any priority', [['_none', 'No priority']].concat(PRIORITY.map(function (x) { return [x, x]; }))) +
      stSel('flag', 'All flags', [['zoning', 'Zoning review'], ['slope', 'Steep slope'], ['qc', 'QC note'], ['owner', 'Owner type'], ['_none', 'No flags']]) +
      '<button type="button" class="btn sm link" data-st="clear">Clear filters</button>';
  }
  // Links to every county's screening map, shown on the Sites page (the Screening-page cards are only reachable for non-review members).
  function screeningMapsStrip() {
    var items = [['San Diego', CFG.syncMapUrl || screeningToolUrl()], ['Orange County', (siteCountyBySlug('orange') || {}).mapUrl], ['Bay Area', (siteCountyBySlug('san-mateo') || {}).mapUrl],
      ['Contra Costa', (siteCountyBySlug('contra-costa') || {}).mapUrl], ['Riverside', (siteCountyBySlug('riverside') || {}).mapUrl]].filter(function (x) { return x[1]; });
    return '<div class="st-maplinks muted small" style="display:flex;gap:6px 12px;flex-wrap:wrap;align-items:center;margin:-4px 2px 10px"><span>Screening maps:</span>' +
      items.map(function (x) { return '<a href="' + esc(x[1]) + '" target="_blank" rel="noopener noreferrer">' + esc(x[0]) + ' map</a>'; }).join('') +
      '<a class="btn sm pri" href="#/sites/review" style="margin-left:auto">Site Review board (Peter &amp; Brad) &#8594;</a>' + '</div>';
  }
  function vSites(routeObj) {
    if (!S.rvOn) return '<div class="card"><h2>Not found</h2><p class="muted">This page is not available.</p><a class="btn" href="#/">Back to the dashboard</a></div>';
    if (!S.rvLoaded) { rvLoad(); return '<div class="card muted">Loading sites...</div>'; }
    if (routeObj && routeObj.review) return window.SiteReview ? window.SiteReview.view() : '<div class="card muted">Site Review is not available.</div>';
    if (routeObj && routeObj.key) return stDetail(routeObj);
    // County pages are the county-by-county grading pages (same review records as Site Review).
    if (window.SiteReview && window.SiteReview.countyView) return window.SiteReview.countyView(stRouteCounty(routeObj).slug);
    var co = stRouteCounty(routeObj), st = stStats(co), f = Object.assign({}, S.stf, { ranked: stRankedForRoute() }), nFilt = stFilterCount();
    var h = '<div class="stpage' + (S.stFiltersOpen ? ' st-filters-open' : '') + '"><div class="hd sthd"><div><h1>' + esc(co.name) + '</h1>' +
      '<div class="sub">' + st.total.toLocaleString() + ' sites · A ' + st.by.A + ' · B ' + st.by.B + ' · C ' + st.by.C + ' · D ' + (st.by.D || 0) + ' · Pass ' + st.by.Pass + '</div></div>' +
      '<div class="r">' + screeningToolBtn(screeningToolUrl(co), 'btn pri st-mapbtn') + '</div></div>' + screeningMapsStrip() +
      '<div class="card stcard" style="padding:0;overflow:hidden"><div class="toolbar rvtool sttool">' +
      '<input class="search" data-stf="q" placeholder="Search APN, address, site ID, notes" value="' + esc(f.q) + '" inputmode="search">' +
      '<button type="button" class="chip st-rankchip' + (f.ranked ? ' on' : '') + '" data-st="ranked" aria-pressed="' + (f.ranked ? 'true' : 'false') + '" title="Sites between 2 and 6 acres, ranked by AB 1751 eligibility and financial potential">2-6 ac ranked (' + stRankedCount() + ')</button>' +
      '<div class="seg rvview stviews">' + [['', 'All'], ['ungraded', 'Not graded (' + (st.total - st.graded) + ')'], ['ab', 'A or B (' + (st.by.A + st.by.B) + ')'], ['pursue', 'Pursue and up'], ['screening', 'On Site Screening']].map(function (v) {
        return '<button type="button" data-st="view" data-v="' + v[0] + '" class="' + (f.view === v[0] ? 'on' : '') + '">' + v[1] + '</button>';
      }).join('') + '</div>' +
      '<button type="button" class="btn sm st-filters-btn" data-st="filters" aria-expanded="' + (S.stFiltersOpen ? 'true' : 'false') + '" aria-controls="st-filters">Filters' +
        (nFilt ? '<span class="st-fcnt">' + nFilt + '</span>' : '') + '</button>' +
      '<div class="st-scrim" data-st="filtersClose"></div>' +
      '<div class="st-filters-panel" id="st-filters" role="dialog" aria-label="Site filters">' +
        '<div class="st-sheet-hd"><b>Filters</b><button type="button" class="btn sm" data-st="filtersClose">Done</button></div>' +
        stFilterSelects() +
      '</div></div>' +
      '<div id="st-body" class="st-body">' + stBody() + '</div></div></div>';
    return h;
  }

  function stDetail(routeObj) {
    var it = stItemFromRoute(routeObj), r = it && it.r, p = it && it.p;
    if (!r && !p) return '<div class="card">That site was not found. <a href="' + siteCountyHref(stRouteCounty(routeObj)) + '">Back to ' + esc(stRouteCounty(routeObj).name) + '</a></div>';
    var m = stRowModel(r, p, !r);
    if (r && (S.rvFacts[r.id] === undefined || !S.rvHist[r.id])) rvLoadDetail(r);
    var facts = r ? (S.rvFacts[r.id] || {}) : {};
    var assessor = stAssessor(r);
    var mu = r ? rvMapUrl(r) : (p && mapLink(p));
    var c = r || reviewCoordsFor(p);
    var h = '<div class="hd"><div style="flex:1;min-width:220px"><div class="muted small"><a href="' + siteCountyHref(stRouteCounty(routeObj)) + '">' + esc(stRouteCounty(routeObj).name) + '</a> &rsaquo;</div><h1>' + esc(m.title) + '</h1>' +
      '<div class="sub">' + esc(m.city) + (m.acres != null && m.acres !== '' ? ' · ' + Number(m.acres).toFixed(2) + ' ac' : '') + (m.units != null ? ' · ' + m.units + ' units' : '') +
      (r ? ' · ' + esc(r.site_key) : '') + (p && !r ? ' · ' + esc(p.code) : '') + '</div></div>' +
      '<div class="r">' + screeningToolBtn(mu, 'btn') +
      (c ? mapsLinks(c.lat, c.lon, 'btn') : '') + '</div></div>';
    h += '<div class="rvdetail grid g2"><div class="stack">';
    h += '<div class="card o1"><div class="ch"><h2>Summary</h2></div>' +
      (r && r.address ? '<div class="muted small" style="margin-bottom:8px">' + esc(r.address) + '</div>' : '') +
      (r ? '<div class="rvchips">' + rvChips(r) + '</div>' : '') +
      (m.rank2 != null ? '<div style="margin-top:10px"><b>Rank #' + esc(m.rank2) + '</b> of ' + stRankedCount() + ' sites between 2 and 6 acres <span class="muted small">(score ' + esc(Math.round(m.rscore)) + ': eligibility ' + esc(Math.round(Number(r.rank_elig))) + ', financial ' + esc(Math.round(Number(r.rank_fin))) + ')</span><div class="muted small" style="margin-top:4px">' + esc(m.rwhy) + '</div></div>' : '') +
      '</div>';
    if (r && r.flags_text) h += '<div class="card o3"><div class="ch"><h2>Flags and QC</h2></div><div class="rvflag gray"><b>Screening flags on the parcels</b><div>' + esc(r.flags_text) + '</div></div></div>';
    // comments: shared comments table (map + portal)
    h += '<div class="card o5"><div class="ch"><h2>Comments</h2></div>';
    if (p) h += commentsBlock('site', p.id);
    else h += '<p class="muted small">Comments are saved as soon as you add one (a shared site record is created first).</p><div class="addrow"><textarea class="txt" data-stcompose="new" placeholder="Write a comment"></textarea><div style="margin-top:8px"><button class="btn pri sm" data-st="cPost">Comment</button></div></div>';
    if (r) {
      var oldc = S.rvComments.filter(function (c) { return c.review_site_id === r.id && !c.deleted_at; });
      if (oldc.length) h += '<div class="muted small" style="margin-top:10px">Earlier Site Review comments</div>' + oldc.map(function (c) {
        return '<div class="cm"><div class="bd"><div class="hd2"><b>' + esc(c.author || '') + '</b><span>' + esc(ago(c.created_at)) + '</span></div><p>' + mentionHtml(c.body) + '</p></div></div>';
      }).join('');
    }
    h += '</div>';
    if (r) {
      var fr = (facts.facts || []);
      h += '<details class="card o7 rvfd"' + (window.innerWidth > 760 ? ' open' : '') + '><summary class="ch"><h2>All site facts</h2><span class="muted small">From the screening tool (' + fr.length + ')</span></summary>' +
        (S.rvFacts[r.id] ? '<div class="rvfacts">' + fr.map(function (x) { return '<div class="k">' + esc(x[0]) + '</div><div class="v">' + esc(rvFmtVal(x[1])) + '</div>'; }).join('') + '</div>' : '<div class="muted">Loading...</div>') + '</details>';
    }
    h += '</div><div class="stack">';
    h += '<div class="card rvgcard o2"><div class="ch"><h2>Grade, status and priority</h2></div>' +
      stGradeSeg(m) +
      '<div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;align-items:center">' + stStatusSel(m) + stPriSel(m) +
      '<select class="box" data-st="owner" data-key="' + esc(m.key) + '" data-rid="' + esc(r ? r.id : '') + '" data-pid="' + esc(p ? p.id : '') + '">' + opt(ownerOpts(), m.owner, 'Unassigned') + '</select>' +
      '</div></div>';

    var pid = p ? p.id : '';
    function stField(f, label, ph, multi) {
      var val = stGet(p, r, f);
      return '<label class="field"><span>' + label + '</span>' +
        (multi ? '<textarea class="txt" rows="2" data-stfield="' + f + '" data-key="' + esc(m.key) + '" data-rid="' + esc(r ? r.id : '') + '" data-pid="' + esc(pid) + '" placeholder="' + esc(ph) + '">' + esc(val || '') + '</textarea>'
               : '<input class="txt" data-stfield="' + f + '" data-key="' + esc(m.key) + '" data-rid="' + esc(r ? r.id : '') + '" data-pid="' + esc(pid) + '" placeholder="' + esc(ph) + '" value="' + esc(val || '') + '">') +
        '</label>';
    }
    h += '<div class="card o4"><div class="ch"><h2>Owner contact</h2></div>';
    if (assessor) h += '<div class="muted small" style="margin-bottom:8px">Owner name (assessor): <b>' + esc(assessor) + '</b></div>';
    else h += '<div class="muted small" style="margin-bottom:8px">Owner name (assessor): not on file for this site.</div>';
    h += stField('contact_name', 'Contact name', 'Name') + stField('contact_phone', 'Phone', 'Phone') +
      stField('contact_email', 'Email', 'Email') + stField('mailing_address', 'Mailing address', 'Mailing address', true) +
      stField('contact_notes', 'Contact notes', 'Contact notes', true) + '</div>';
    h += '<div class="card"><div class="ch"><h2>Notes</h2></div>' +
      stField('notes', 'Notes', 'Shared notes for this site', true) + '</div>';
    if (r) {
      var deal = r.deal_id ? dealById(r.deal_id) : null;
      h += '<div class="card"><div class="ch"><h2>Active Deals</h2></div>';
      if (deal) h += '<div>In Active Deals: <a href="#/deal/' + esc(deal.slug) + '"><b>' + esc(deal.name) + '</b></a></div>';
      else if (['Pursue', 'Outreach', 'LOI'].indexOf(m.status) >= 0) h += '<div class="muted small">Use the original review status tools if you want to roll this into Active Deals. Active Deals is visible to Brad.</div>';
      else h += '<div class="muted small">Set status to Pursue (or later) when you want to discuss a deal.</div>';
      h += '</div>';
      var hist = Array.isArray(S.rvHist[r.id]) ? S.rvHist[r.id] : [];
      h += '<details class="card o6 rvhist"><summary class="ch"><h2>Change history</h2><span class="muted small">' + (hist.length ? hist.length + (hist.length === 1 ? ' entry' : ' entries') : 'No review history yet') + '</span></summary>' +
        (S.rvHist[r.id] === 'loading' ? '<div class="muted">Loading...</div>' : hist.length ? hist.map(rvHistLine).join('') : '<div class="muted small">No review history yet.</div>') + '</details>';
    }
    h += '</div></div>';
    if (p) h += viewActivityLink('site', p.code);
    return h;
  }

  function stLookup(el) {
    var rid = el.getAttribute('data-rid'), pid = el.getAttribute('data-pid'), key = el.getAttribute('data-key');
    var r = rid ? S.review_sites.find(function (x) { return x.id === rid; }) : null;
    var p = pid ? allLiveSites().find(function (x) { return x.id === pid; }) : null;
    if (!r && !p && key) {
      if (key.indexOf('portal:') === 0) p = allLiveSites().find(function (x) { return x.code === key.slice(7); });
      else r = S.review_sites.find(function (x) { return x.site_key === key; });
    }
    if (r && !p) p = stPortalForReview(r);
    return { r: r, p: p };
  }
  async function stApply(el, patch) {
    var o = stLookup(el);
    var row = await stSave(o.r, o.p, patch);
    if (row) toast('Saved · shared with the map');
    render();
  }
  function stUpdateBody() {
    var b = document.getElementById('st-body'); if (!b) { render(); return; }
    b.innerHTML = stBody();
    if (typeof bindWideTables === 'function') bindWideTables();
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-st]'); if (!b) return;
    var a = b.getAttribute('data-st');
    if (a === 'ranked') { S.stf.ranked = !stRankedForRoute(); stRememberRanked(); S.stf.page = 1; render(); return; }
    if (a === 'view') { S.stf.view = b.getAttribute('data-v') || ''; S.stf.page = 1; if (document.getElementById('st-body')) stUpdateBody(); else render(); }
    else if (a === 'filters') {
      S.stFiltersOpen = true;
      var pg = document.querySelector('.stpage');
      if (pg) { pg.classList.add('st-filters-open'); var btn = pg.querySelector('.st-filters-btn'); if (btn) btn.setAttribute('aria-expanded', 'true'); }
      else render();
    }
    else if (a === 'filtersClose') {
      S.stFiltersOpen = false;
      var pg = document.querySelector('.stpage');
      if (pg) { pg.classList.remove('st-filters-open'); var btn = pg.querySelector('.st-filters-btn'); if (btn) btn.setAttribute('aria-expanded', 'false'); }
      else render();
    }
    else if (a === 'clear') { S.stf = { q: '', city: '', grade: '', status: '', priority: '', flag: '', view: S.stf.view || '', ranked: S.stf.ranked !== false, page: 1 }; S.stFiltersOpen = false; render(); }
    else if (a === 'grade') {
      var cur = stLookup(b); var now = stGet(cur.p, cur.r, 'grade'); var v = b.getAttribute('data-v');
      stApply(b, { grade: now === v ? null : v });
    }
    else if (a === 'cPost') {
      var ta = document.querySelector('[data-stcompose=new]'); var body = ta && ta.value.trim(); if (!body) return;
      (async function () {
        var r = route(), it = stItemFromRoute(r), p = it && it.p, rv = it && it.r;
        if (!p && rv) p = await stEnsurePortal(rv);
        if (!p) { toast('Could not start comments for this site', true); return; }
        var res = await insert('comments', { entity_type: 'site', entity_id: p.id, body: body, mentions: parseMentions(body), source: 'portal' }, true);
        if (res) { render(); toast('Comment posted · shared with the map'); }
      })();
    }
    else if (a === 'page' || b.getAttribute('data-rv') === 'page') { /* pager uses data-rv=page from rvPager */ }
  });
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-rv="page"]'); if (!b) return;
    if (route().v !== 'sites' || route().key) return;
    S.stf.page = +b.getAttribute('data-v'); stUpdateBody();
    var t = document.querySelector('.rvtool'); if (t) t.scrollIntoView({ block: 'start' });
    e.stopPropagation();
  }, true);
  document.addEventListener('change', function (e) {
    var el = e.target;
    if (el && el.getAttribute('data-stf') != null) {
      var k = el.getAttribute('data-stf'); S.stf[k] = el.value; S.stf.page = 1;
      if (k === 'q') { /* live filter */ }
      stUpdateBody();
      var btn = document.querySelector('.st-filters-btn');
      if (btn) {
        var n = stFilterCount();
        btn.innerHTML = 'Filters' + (n ? '<span class="st-fcnt">' + n + '</span>' : '');
      }
      return;
    }
    if (el && (el.getAttribute('data-st') === 'status' || el.getAttribute('data-st') === 'priority' || el.getAttribute('data-st') === 'owner')) {
      var f = el.getAttribute('data-st'); var patch = {};
      patch[f === 'owner' ? 'owner' : f] = el.value || null;
      stApply(el, patch);
    }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || !S.stFiltersOpen) return;
    S.stFiltersOpen = false;
    var pg = document.querySelector('.stpage');
    if (pg) { pg.classList.remove('st-filters-open'); var btn = pg.querySelector('.st-filters-btn'); if (btn) btn.setAttribute('aria-expanded', 'false'); }
  });
  document.addEventListener('focusout', function (e) {
    var el = e.target; if (!el || !el.getAttribute || !el.getAttribute('data-stfield')) return;
    var f = el.getAttribute('data-stfield'), val = el.value.trim() || null;
    var o = stLookup(el); var prev = stGet(o.p, o.r, f) || null;
    if ((prev || '') === (val || '')) return;
    var patch = {}; patch[f] = val; stApply(el, patch);
  });


  // ---------------------------------------------------------------- Due Diligence / Feasibility checklists
  // Master template lives under Templates. Each deal instantiates a copy with one click.
  // Items learned on a deal can be pushed back to the master template.
  // Working grid: category first, then item, then owner / dates / issue / comments.
  var DD_STATUS = ['Not started', 'In progress', 'Done', 'Issue', 'N/A'];
  var DD_RISK = ['Low', 'Med', 'High'];
  var DD_TID = 'c1c10000-0000-4000-8000-000000000001';
  var AB_TID = 'c1c10000-0000-4000-8000-000000000002';
  var DD_CATS = ['Title & Survey', 'Zoning / Entitlement', 'Environment', 'Geotech', 'Grading / Drainage', 'Utilities', 'Access / Traffic', 'Fees', 'Market / Exit', 'Legal / Court', 'Financing', 'Closing'];
  var AB_CATS = ['Parcel & Zoning', 'Site Exclusions', 'Environmental / Hazards', 'Existing Use & Tenants', 'Density & Design', 'Ownership / Sale', 'Process & Timelines', 'Other'];
  var DD_KIND = {
    due_diligence: { status: DD_STATUS, cats: DD_CATS, doneStatus: ['Done', 'N/A'] },
    ab1751: { status: ['Confirmed', 'Likely OK', 'Open', 'Issue'], cats: AB_CATS, doneStatus: ['Confirmed'] }
  };
  S.ddf = S.ddf || { q: '', category: '', status: '', owner: '', flaggedOnly: false, overdue: false, group: true, sort: 'sort', dir: 'asc', hideDone: false, cols: {} };
  if (S.ddf.group == null) S.ddf.group = true;
  if (!S.ddf.cols) S.ddf.cols = {};
  if (!S.ddf.dir) S.ddf.dir = 'asc';
  S.ddColOpen = S.ddColOpen || null;
  S.ddFiltersOpen = !!S.ddFiltersOpen;
  S.ddClosed = S.ddClosed || {};
  S.ddOpen = S.ddOpen || null;
  S.dealGrid = S.dealGrid || 'due_diligence';
  S.ddActiveTid = S.ddActiveTid || DD_TID;

  function ddTmpl(id) { return S.dd_templates.find(function (t) { return t.id === id; }) || null; }
  function ddKindName(tid) { var t = ddTmpl(tid || S.ddActiveTid); return (t && t.kind) || 'due_diligence'; }
  function ddCfg(tid) { return DD_KIND[ddKindName(tid)] || DD_KIND.due_diligence; }
  function ddCatRank(c) { var i = ddCfg().cats.indexOf(c); return i < 0 ? 99 : i; }
  function ddMaster() { return ddTmpl(DD_TID) || S.dd_templates.find(function (t) { return t.kind === 'due_diligence'; }) || S.dd_templates[0] || null; }
  function ddAbTmpl() { return ddTmpl(AB_TID) || S.dd_templates.find(function (t) { return t.kind === 'ab1751'; }) || null; }
  function ddChecklistForDeal(dealId, tid) {
    return S.dd_checklists.find(function (c) { return c.deal_id === dealId && (!tid || c.template_id === tid); }) || null;
  }
  function ddItemsOf(cl) { return S.dd_items.filter(function (i) { return i.checklist_id === cl.id; }); }
  function ddDone(it, tid) { return ddCfg(tid).doneStatus.indexOf(it.status) >= 0; }
  function ddToday() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function ddOverdue(it) {
    if (!it.due_date || ddDone(it)) return false;
    return String(it.due_date).slice(0, 10) < ddToday();
  }
  function ddFlag(it) { return !!(it.flagged || it.status === 'Issue' || it.risk === 'High'); }
  function ddProgress(items, tid) {
    var n = items.length, d = items.filter(function (it) { return ddDone(it, tid); }).length;
    return { n: n, d: d, pct: n ? Math.round(d * 100 / n) : 0 };
  }
  function ddBar(p) {
    return '<div class="ddbar" title="' + p.d + ' of ' + p.n + ' done"><i style="width:' + p.pct + '%"></i></div><span class="muted small">' + p.d + '/' + p.n + ' (' + p.pct + '%)</span>';
  }
  function ddIsPhone() { return window.innerWidth < 760; }
  function ddOwnerList() { return ownerOpts(); }
  function ddDatalist() {
    return '<datalist id="dd-owners">' + ddOwnerList().map(function (n) { return '<option value="' + esc(n) + '">'; }).join('') + '</datalist>';
  }
  function ddOwnerIn(table, id, val) {
    var list = ddOwnerList(), opts = list.slice();
    if (val && opts.indexOf(val) < 0) opts.unshift(val);
    return '<input class="inl ddowner" list="dd-owners" ' + attrs(table, id, 'owner') + ' value="' + esc(val || '') + '" placeholder="Owner">';
  }
  function ddUpdated(it) {
    if (!it.updated_at && !it.updated_by) return '<span class="muted small"></span>';
    var who = it.updated_by || '';
    var when = it.updated_at ? ago(it.updated_at) : '';
    return '<span class="dd-updated muted small" title="' + esc(it.updated_at || '') + '">' + esc(who) + (who && when ? ' · ' : '') + esc(when) + '</span>';
  }
  function ddCatSel(table, it) {
    var cats = ddCfg().cats.slice();
    if (it.category && cats.indexOf(it.category) < 0) cats.push(it.category);
    return box(table, it.id, 'category', it.category, cats);
  }

  function ddNormFilter() {
    var f = S.ddf || (S.ddf = {});
    if (!f.cols) f.cols = {};
    if (!f.dir) f.dir = 'asc';
    if (f.category && !f.cols.category) { f.cols.category = [f.category]; f.category = ''; }
    if (f.status && !f.cols.status) { f.cols.status = [f.status]; f.status = ''; }
    if (f.owner && !f.cols.owner) { f.cols.owner = [f.owner]; f.owner = ''; }
    if (f.flaggedOnly) { f.cols.flagged = ['Flagged']; f.flaggedOnly = false; }
    return f;
  }
  function ddCols() {
    return [
      { key: 'category', label: 'Category', type: 'enum', thClass: 'dd-col-cat', get: function (it) { return it.category || ''; } },
      { key: 'title', label: 'Item', type: 'text', thClass: 'dd-col-item', get: function (it) { return it.title || ''; } },
      { key: 'owner', label: 'Owner', type: 'enum', get: function (it) { return it.owner || ''; } },
      { key: 'due', label: 'Due date', type: 'text', get: function (it) { return it.due_date ? String(it.due_date).slice(0, 10) : ''; } },
      { key: 'status', label: 'Status', type: 'enum', get: function (it) { return it.status || ''; } },
      { key: 'risk', label: 'Risk', type: 'enum', get: function (it) { return it.risk || ''; } },
      { key: 'flagged', label: 'Issue flag', type: 'enum', get: function (it) { return it.flagged ? 'Flagged' : 'Not flagged'; } },
      { key: 'issue', label: 'Issue / finding', type: 'text', get: function (it) { return it.issue || ''; } },
      { key: 'solution', label: 'Proposed solution', type: 'text', get: function (it) { return it.solution || ''; } },
      { key: 'next_step', label: 'Next step', type: 'text', get: function (it) { return it.next_step || ''; } },
      { key: 'notes', label: 'Comments', type: 'text', get: function (it) { return it.notes || ''; } },
      { key: 'doc_url', label: 'Doc link', type: 'text', get: function (it) { return it.doc_url || ''; } },
      { key: 'updated', label: 'Last updated', type: 'text', get: function (it) { return (it.updated_by || '') + ' ' + (it.updated_at || ''); } }
    ];
  }
  function ddColByKey(k) { return ddCols().filter(function (c) { return c.key === k; })[0] || null; }
  function ddColEnumOpts(col, items) {
    if (col.key === 'status') return ddCfg().status.slice();
    if (col.key === 'risk') return DD_RISK.slice();
    if (col.key === 'flagged') return ['Flagged', 'Not flagged'];
    if (col.key === 'category') {
      var cats = ddCfg().cats.slice();
      (items || []).forEach(function (i) { if (i.category && cats.indexOf(i.category) < 0) cats.push(i.category); });
      return cats;
    }
    if (col.key === 'owner') {
      var owners = ownerOpts().slice();
      (items || []).forEach(function (i) { if (i.owner && owners.indexOf(i.owner) < 0) owners.push(i.owner); });
      return owners;
    }
    return [];
  }
  function ddColFilterOn(key) {
    var c = ddNormFilter().cols[key];
    if (!c) return false;
    if (c.text) return !!String(c.text).trim();
    return !!(c.values && c.values.length);
  }
  function ddActiveFilterCount() {
    var f = ddNormFilter(), n = 0;
    if ((f.q || '').trim()) n++;
    if (f.overdue) n++;
    if (f.hideDone) n++;
    ddCols().forEach(function (c) { if (ddColFilterOn(c.key)) n++; });
    return n;
  }
  function ddClearFilters() {
    var group = S.ddf.group, sort = S.ddf.sort, dir = S.ddf.dir;
    S.ddf = { q: '', overdue: false, hideDone: false, group: group !== false, sort: sort || 'sort', dir: dir || 'asc', cols: {} };
    S.ddColOpen = null;
  }
  function ddStatusRank(s) {
    return ({ Issue: 0, Open: 1, 'Not started': 1, 'In progress': 2, 'Likely OK': 3, Confirmed: 4, Done: 4, 'N/A': 5 })[s] ;
  }
  function ddRiskRank(s) { return ({ High: 0, Med: 1, Low: 2 })[s]; }
  function ddFilterItems(items) {
    var f = ddNormFilter(), q = (f.q || '').trim().toLowerCase();
    return items.filter(function (it) {
      if (f.overdue && !ddOverdue(it)) return false;
      if (f.hideDone && ddDone(it)) return false;
      var cols = ddCols(), ok = true;
      cols.forEach(function (col) {
        if (!ok) return;
        var cf = f.cols[col.key];
        if (!cf) return;
        var val = col.get(it);
        if (cf.values && cf.values.length && cf.values.indexOf(val) < 0) ok = false;
        if (cf.text && String(val || '').toLowerCase().indexOf(String(cf.text).trim().toLowerCase()) < 0) ok = false;
      });
      if (!ok) return false;
      if (q) {
        var hay = [it.category, it.title, it.owner, it.notes, it.status, it.risk, it.issue, it.solution, it.next_step, it.doc_url].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }
  function ddSortItems(items) {
    var f = ddNormFilter();
    var key = f.sort || 'sort';
    var dir = f.dir === 'desc' ? -1 : 1;
    var grouped = f.group !== false && (key === 'sort' || key === 'category');
    var col = ddColByKey(key);
    return items.slice().sort(function (a, b) {
      if (grouped) {
        var c = ddCatRank(a.category) - ddCatRank(b.category);
        if (c) return c;
      }
      var cmp = 0;
      if (key === 'sort') cmp = (a.sort - b.sort) || String(a.title || '').localeCompare(b.title || '');
      else if (key === 'status') {
        var as = ddStatusRank(a.status), bs = ddStatusRank(b.status);
        as = as == null ? 9 : as; bs = bs == null ? 9 : bs;
        cmp = as - bs;
      } else if (key === 'risk') {
        var ar = ddRiskRank(a.risk), br = ddRiskRank(b.risk);
        ar = ar == null ? 9 : ar; br = br == null ? 9 : br;
        cmp = ar - br;
      } else if (key === 'flagged') cmp = (a.flagged ? 0 : 1) - (b.flagged ? 0 : 1);
      else if (key === 'due') {
        var ad = a.due_date ? String(a.due_date).slice(0, 10) : '', bd = b.due_date ? String(b.due_date).slice(0, 10) : '';
        if (!ad && !bd) cmp = 0;
        else if (!ad) cmp = 1;
        else if (!bd) cmp = -1;
        else cmp = ad.localeCompare(bd);
      } else if (key === 'updated') {
        var at = a.updated_at || '', bt = b.updated_at || '';
        if (!at && !bt) cmp = 0;
        else if (!at) cmp = 1;
        else if (!bt) cmp = -1;
        else cmp = String(at).localeCompare(String(bt));
      } else if (col) {
        cmp = String(col.get(a) || '').localeCompare(String(col.get(b) || ''), undefined, { sensitivity: 'base' });
      }
      if (cmp) return cmp * (key === 'sort' ? 1 : dir);
      return (a.sort - b.sort) || String(a.title || '').localeCompare(b.title || '');
    });
  }
  function ddColMenu(col, items) {
    var f = ddNormFilter(), cf = f.cols[col.key] || {};
    var h = '<div class="dd-colmenu" id="dd-colmenu" data-k="' + esc(col.key) + '" role="dialog" aria-label="Filter ' + esc(col.label) + '">';
    if (col.type === 'enum') {
      var sel = cf.values || [];
      h += '<button type="button" class="btn sm link" data-dd="colClear" data-k="' + esc(col.key) + '">Any</button>';
      h += ddColEnumOpts(col, items).map(function (v) {
        var on = sel.indexOf(v) >= 0;
        return '<label class="dd-colopt"><input type="checkbox" data-ddcf="' + esc(col.key) + '" value="' + esc(v) + '"' + (on ? ' checked' : '') + '> ' + esc(v || '(blank)') + '</label>';
      }).join('');
    } else {
      h += '<input class="txt" data-ddqf="' + esc(col.key) + '" placeholder="Contains..." value="' + esc(cf.text || '') + '">';
    }
    h += '</div>';
    return h;
  }
  function ddPlaceColMenu() {
    var menu = document.getElementById('dd-colmenu');
    var btn = document.querySelector('.dd-colf.open');
    if (!menu || !btn) return;
    var r = btn.getBoundingClientRect(), w = Math.min(240, window.innerWidth - 16);
    var left = Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8);
    var top = r.bottom + 4;
    if (top + 280 > window.innerHeight) top = Math.max(8, r.top - 4 - Math.min(280, window.innerHeight - 16));
    menu.style.position = 'fixed';
    menu.style.top = Math.round(top) + 'px';
    menu.style.left = Math.round(left) + 'px';
    menu.style.width = w + 'px';
    menu.style.zIndex = '45';
  }
  function ddPaintFilterChrome() {
    var n = ddActiveFilterCount();
    document.querySelectorAll('[data-dd="clearFilters"]').forEach(function (b) {
      b.textContent = n ? ('Clear filters (' + n + ')') : 'Clear filters';
      b.disabled = !n;
      b.classList.toggle('link', !n);
    });
    document.querySelectorAll('.dd-filters-btn').forEach(function (b) {
      b.classList.toggle('on', n > 0);
      var badge = b.querySelector('.dd-fcnt');
      if (n && !badge) { badge = document.createElement('span'); badge.className = 'dd-fcnt'; b.appendChild(badge); }
      if (badge) {
        if (n) badge.textContent = String(n);
        else badge.remove();
      }
    });
  }
  function ddTh(col, items) {
    var f = ddNormFilter();
    var sorted = f.sort === col.key;
    var arrow = sorted ? (f.dir === 'desc' ? '▾' : '▴') : '';
    var active = ddColFilterOn(col.key);
    var open = S.ddColOpen === col.key;
    return '<th class="' + (col.thClass || '') + (sorted ? ' is-sorted' : '') + (active ? ' is-filtered' : '') + '">' +
      '<div class="dd-th">' +
        '<button type="button" class="dd-sort" data-dd="sort" data-k="' + esc(col.key) + '">' + esc(col.label) + (arrow ? '<span class="dd-arrow">' + arrow + '</span>' : '') + '</button>' +
        '<button type="button" class="dd-colf' + (active ? ' on' : '') + (open ? ' open' : '') + '" data-dd="colFilter" data-k="' + esc(col.key) + '" aria-label="Filter ' + esc(col.label) + '" aria-expanded="' + (open ? 'true' : 'false') + '">▾</button>' +
      '</div></th>';
  }
  function ddSortSelect() {
    var f = ddNormFilter();
    var opts = [{ key: 'sort', label: 'List order' }].concat(ddCols().map(function (c) { return { key: c.key, label: c.label }; }));
    return '<label class="small muted dd-sort-lab">Sort <select class="box" data-ddf="sort" aria-label="Sort">' +
      opts.map(function (o) { return '<option value="' + esc(o.key) + '"' + (f.sort === o.key || (!f.sort && o.key === 'sort') ? ' selected' : '') + '>' + esc(o.label) + '</option>'; }).join('') +
      '</select></label>' +
      '<label class="small muted dd-sort-lab">Direction <select class="box" data-ddf="dir" aria-label="Sort direction">' +
        '<option value="asc"' + (f.dir !== 'desc' ? ' selected' : '') + '>Asc</option>' +
        '<option value="desc"' + (f.dir === 'desc' ? ' selected' : '') + '>Desc</option></select></label>';
  }
  function ddFilterFields(items) {
    return ddCols().map(function (col) {
      var f = ddNormFilter(), cf = f.cols[col.key] || {};
      var h = '<div class="dd-ff"><div class="dd-ff-l">' + esc(col.label) + '</div>';
      if (col.type === 'enum') {
        var sel = cf.values || [];
        h += ddColEnumOpts(col, items).map(function (v) {
          return '<label class="dd-colopt"><input type="checkbox" data-ddcf="' + esc(col.key) + '" value="' + esc(v) + '"' + (sel.indexOf(v) >= 0 ? ' checked' : '') + '> ' + esc(v || '(blank)') + '</label>';
        }).join('');
      } else {
        h += '<input class="txt" data-ddqf="' + esc(col.key) + '" placeholder="Contains..." value="' + esc(cf.text || '') + '">';
      }
      return h + '</div>';
    }).join('');
  }
  function ddClearBtn() {
    var n = ddActiveFilterCount();
    return '<button type="button" class="btn sm' + (n ? '' : ' link') + '" data-dd="clearFilters"' + (n ? '' : ' disabled') + '>Clear filters' + (n ? ' (' + n + ')' : '') + '</button>';
  }

  function ddFilters(items) {
    var f = ddNormFilter(), n = ddActiveFilterCount(), phone = ddIsPhone();
    var hideLab = ddKindName() === 'ab1751' ? ' Hide confirmed' : ' Hide done / N/A';
    var h = '<div id="dd-filter-host"><div class="ddfilters' + (n ? ' is-active' : '') + '" id="dd-filters">' +
      '<input class="search" data-ddf="q" placeholder="Filter items" value="' + esc(f.q || '') + '">' +
      (phone ? '<button type="button" class="btn sm dd-filters-btn' + (n ? ' on' : '') + '" data-dd="filters" aria-expanded="' + (!!S.ddFiltersOpen) + '" aria-controls="dd-filters-panel">Filters' + (n ? '<span class="dd-fcnt">' + n + '</span>' : '') + '</button>' : '') +
      ddClearBtn() +
      '<label class="small muted ddchk"><input type="checkbox" data-ddf="overdue"' + (f.overdue ? ' checked' : '') + '> Overdue</label>' +
      '<label class="small muted ddchk"><input type="checkbox" data-ddf="group"' + (f.group !== false ? ' checked' : '') + '> Group by category</label>' +
      '<label class="small muted ddchk"><input type="checkbox" data-ddf="hideDone"' + (f.hideDone ? ' checked' : '') + '>' + hideLab + '</label>' +
      '</div>';
    if (phone) {
      h += '<div class="dd-scrim" data-dd="filtersClose" hidden></div>';
      h += '<div class="dd-filters-panel" id="dd-filters-panel" role="dialog" aria-label="Filters"' + (S.ddFiltersOpen ? '' : ' hidden') + '>' +
        '<div class="dd-sheet-hd"><b>Sort and filters</b><button type="button" class="btn sm" data-dd="filtersClose">Done</button></div>' +
        ddSortSelect() + ddFilterFields(items) + '<div class="dd-sheet-ft">' + ddClearBtn() + '</div></div>';
    }
    h += '</div>';
    return h;
  }

  function ddFlags(items) {
    var flags = (items || []).filter(ddFlag);
    var h = '<div class="ddflags" id="dd-flags"><div class="ch"><h3>Red flags</h3><span class="muted small">' + flags.length + '</span></div>';
    if (!flags.length) { h += '<p class="muted small" style="margin:4px 0 0">No flagged issues, Issue-status items, or high-risk items.</p></div>'; return h; }
    h += '<ul>' + flags.map(function (it) {
      var why = [];
      if (it.flagged) why.push('Flagged');
      if (it.status === 'Issue') why.push('Issue');
      if (it.risk === 'High') why.push('High risk');
      return '<li><button type="button" class="linkish" data-dd="open" data-id="' + esc(it.id) + '">' + esc(it.title) + '</button>' +
        ' <span class="muted small">' + esc(it.category || '') + ' · ' + esc(why.join(', ')) + (it.owner ? ' · ' + esc(it.owner) : '') + '</span></li>';
    }).join('') + '</ul></div>';
    return h;
  }

  function ddFlagBtn(table, it) {
    return '<button type="button" class="dd-flag' + (it.flagged ? ' on' : '') + '" data-dd="flag" data-t="' + esc(table) + '" data-id="' + esc(it.id) + '" aria-pressed="' + (it.flagged ? 'true' : 'false') + '" title="' + (it.flagged ? 'Clear issue flag' : 'Flag this as an issue') + '">' + (it.flagged ? 'Flagged' : 'Flag') + '</button>';
  }
  function ddDoc(table, it) {
    var url = safeUrl(it.doc_url);
    return '<div class="dd-doc">' + inl(table, it.id, 'doc_url', it.doc_url, { ph: 'https://', type: 'url', cls: 'dd-docin' }) +
      (url ? '<a class="small" href="' + esc(url) + '" target="_blank" rel="noopener">Open</a>' : '') + '</div>';
  }
  function ddCommentsCell(table, it) {
    return inl(table, it.id, 'notes', it.notes, { multi: 1, ph: 'Comments', cls: 'dd-cellta' });
  }
  function ddRowActs(table, it, isDeal) {
    return '<div class="dd-acts">' + delBtn(table, it.id, isDeal ? 'this checklist item' : 'this template item') + '</div>';
  }

  function ddItemCells(table, it, isDeal) {
    var overdue = ddOverdue(it);
    return '<td class="dd-col-cat">' + ddCatSel(table, it) + '</td>' +
      '<td class="dd-col-item">' + inl(table, it.id, 'title', it.title, { req: 1, b: 1, multi: 1, cls: 'dd-title' }) + ddRowActs(table, it, isDeal) + '</td>' +
      '<td>' + ddOwnerIn(table, it.id, it.owner) + '</td>' +
      '<td class="' + (overdue ? 'dd-overdue' : '') + '">' + dateIn(table, it.id, 'due_date', it.due_date) + '</td>' +
      '<td>' + pill(table, it.id, 'status', it.status || (ddCfg().status.indexOf('Open') >= 0 ? 'Open' : 'Not started'), ddCfg().status) + '</td>' +
      '<td>' + pill(table, it.id, 'risk', it.risk, DD_RISK, 'Risk') + '</td>' +
      '<td class="dd-col-flag">' + ddFlagBtn(table, it) + '</td>' +
      '<td class="dd-col-text">' + inl(table, it.id, 'issue', it.issue, { multi: 1, ph: 'Issue or finding', cls: 'dd-cellta' }) + '</td>' +
      '<td class="dd-col-text">' + inl(table, it.id, 'solution', it.solution, { multi: 1, ph: 'Proposed solution', cls: 'dd-cellta' }) + '</td>' +
      '<td class="dd-col-text">' + inl(table, it.id, 'next_step', it.next_step, { multi: 1, ph: 'Next step', cls: 'dd-cellta' }) + '</td>' +
      '<td class="dd-col-com">' + ddCommentsCell(table, it) + '</td>' +
      '<td class="dd-col-doc">' + ddDoc(table, it) + '</td>' +
      '<td class="dd-col-upd">' + ddUpdated(it) + '</td>';
  }

  function ddCard(table, it, isDeal) {
    var overdue = ddOverdue(it);
    return '<article class="dd-card' + (ddFlag(it) ? ' flag' : '') + (S.ddOpen === it.id ? ' open' : '') + '" data-ddid="' + esc(it.id) + '">' +
      '<div class="dd-card-top">' + ddCatSel(table, it) + ddFlagBtn(table, it) + '</div>' +
      '<div class="dd-card-title">' + inl(table, it.id, 'title', it.title, { req: 1, b: 1, multi: 1, cls: 'dd-title' }) + '</div>' +
      '<div class="dd-card-meta">' +
        '<label>Owner' + ddOwnerIn(table, it.id, it.owner) + '</label>' +
        '<label class="' + (overdue ? 'dd-overdue' : '') + '">Due' + dateIn(table, it.id, 'due_date', it.due_date) + '</label>' +
        '<label>Status' + pill(table, it.id, 'status', it.status || (ddCfg().status.indexOf('Open') >= 0 ? 'Open' : 'Not started'), ddCfg().status) + '</label>' +
        '<label>Risk' + pill(table, it.id, 'risk', it.risk, DD_RISK, 'Risk') + '</label>' +
      '</div>' +
      '<label class="dd-card-field">Issue / finding' + inl(table, it.id, 'issue', it.issue, { multi: 1, ph: 'Issue or finding' }) + '</label>' +
      '<label class="dd-card-field">Proposed solution' + inl(table, it.id, 'solution', it.solution, { multi: 1, ph: 'Proposed solution' }) + '</label>' +
      '<label class="dd-card-field">Next step' + inl(table, it.id, 'next_step', it.next_step, { multi: 1, ph: 'Next step' }) + '</label>' +
      '<label class="dd-card-field">Comments' + ddCommentsCell(table, it) + '</label>' +
      '<div class="dd-card-foot">' + ddDoc(table, it) + ddUpdated(it) + ddRowActs(table, it, isDeal) + '</div>' +
      '</article>';
  }

  function ddGrid(items, table, isDeal) {
    var sorted = ddSortItems(ddFilterItems(items));
    if (!sorted.length) return '<div class="ddgrid-empty"><div class="muted" style="padding:12px">No items match these filters.</div></div>';
    var grouped = S.ddf.group !== false;
    var groups = [], last = null;
    if (grouped) {
      sorted.forEach(function (it) {
        if (!last || last.cat !== it.category) { last = { cat: it.category, items: [] }; groups.push(last); }
        last.items.push(it);
      });
    } else {
      groups = [{ cat: '', items: sorted }];
    }
    if (ddIsPhone()) {
      return '<div class="dd-cards">' + groups.map(function (g) {
        var head = '';
        if (grouped && g.cat) {
          var allInCat = items.filter(function (x) { return x.category === g.cat; });
          var p = ddProgress(allInCat), closed = !!S.ddClosed[g.cat];
          head = '<button type="button" class="ddsec-h" data-dd="sec" data-cat="' + esc(g.cat) + '" aria-expanded="' + (!closed) + '">' +
            '<span class="caret" aria-hidden="true"></span><span class="ddsec-t">' + esc(g.cat) + '</span>' + ddBar(p) +
            '<span class="muted small">' + g.items.length + ' shown</span></button>';
          if (closed) return '<section class="ddsec closed">' + head + '</section>';
        }
        return '<section class="ddsec">' + head + g.items.map(function (it) { return ddCard(table, it, isDeal); }).join('') + '</section>';
      }).join('') + '</div>';
    }
    var head = '<thead><tr>' + ddCols().map(function (c) { return ddTh(c, items); }).join('') + '</tr></thead>';
    var body = groups.map(function (g) {
      var rows = '';
      if (grouped && g.cat) {
        var allInCat = items.filter(function (x) { return x.category === g.cat; });
        var p = ddProgress(allInCat), closed = !!S.ddClosed[g.cat];
        rows += '<tr class="dd-ghead' + (closed ? ' closed' : '') + '"><td colspan="13">' +
          '<button type="button" class="ddsec-h" data-dd="sec" data-cat="' + esc(g.cat) + '" aria-expanded="' + (!closed) + '">' +
          '<span class="caret" aria-hidden="true"></span><span class="ddsec-t">' + esc(g.cat) + '</span>' + ddBar(p) +
          '<span class="muted small">' + g.items.length + ' shown</span></button></td></tr>';
        if (closed) return rows;
      }
      g.items.forEach(function (it) {
        rows += '<tr class="dd-row' + (ddFlag(it) ? ' flag' : '') + (ddOverdue(it) ? ' overdue' : '') + (S.ddOpen === it.id ? ' open' : '') + '" data-ddid="' + esc(it.id) + '">' +
          ddItemCells(table, it, isDeal) + '</tr>';
      });
      return rows;
    }).join('');
    var tbl = '<table class="t dd-table">' + head + '<tbody>' + body + '</tbody></table>';
    return '<div class="tbl-scroll ddgrid-wrap"><div class="tbl-top" aria-hidden="true"><div class="tbl-top-inner"></div></div><div class="tbl-wrap">' + tbl + '</div></div>';
  }

  function ddAddRow(isDeal, id) {
    return '<div class="addrow ddadd"><select class="box" data-dd-newcat>' + ddCfg().cats.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('') + '</select>' +
      '<input class="txt" data-dd-newtitle placeholder="' + (isDeal ? '+ Add an item to this deal and press Enter' : '+ Add a master item and press Enter') + '">' +
      '<button type="button" class="btn sm" data-dd="' + (isDeal ? 'add' : 'addTmpl') + '" data-' + (isDeal ? 'clid' : 'tid') + '="' + esc(id) + '">Add</button></div>';
  }

  function ddRefreshDealBody() {
    var body = document.getElementById('dd-body');
    if (!body) { render(); return; }
    var mode = body.getAttribute('data-ddmode');
    var flags = document.getElementById('dd-flags');
    if (mode === 'deal') {
      var cl = S.dd_checklists.find(function (c) { return c.id === body.getAttribute('data-clid'); });
      if (cl && cl.template_id) S.ddActiveTid = cl.template_id;
      var items = cl ? ddItemsOf(cl) : [];
      if (flags) flags.outerHTML = ddFlags(items);
      body.innerHTML = ddGrid(items, 'dd_items', true);
    } else if (mode === 'tmpl') {
      var tid = body.getAttribute('data-tid');
      if (tid) S.ddActiveTid = tid;
      var items = S.dd_template_items.filter(function (i) { return i.template_id === tid; });
      if (flags) flags.outerHTML = ddFlags(items);
      body.innerHTML = ddGrid(items, 'dd_template_items', false);
    }
    if (typeof grow === 'function') document.querySelectorAll('#dd-body textarea.inl, .dd-cards textarea.inl').forEach(grow);
    if (typeof bindWideTables === 'function') bindWideTables();
    if (typeof scheduleWideTableSize === 'function') scheduleWideTableSize();
    ddPaintFilterChrome();
    ddPlaceColMenu();
    var panel = document.getElementById('dd-filters-panel'), scrim = document.querySelector('#dd-filter-host .dd-scrim');
    if (panel) { if (S.ddFiltersOpen) panel.removeAttribute('hidden'); else panel.setAttribute('hidden', ''); }
    if (scrim) { if (S.ddFiltersOpen) scrim.removeAttribute('hidden'); else scrim.setAttribute('hidden', ''); }
  }
  function ddSyncColMenu(items) {
    var old = document.getElementById('dd-colmenu');
    if (!S.ddColOpen) { if (old) old.remove(); return; }
    var col = ddColByKey(S.ddColOpen);
    if (!col) { if (old) old.remove(); return; }
    var html = ddColMenu(col, items || []);
    if (old) old.outerHTML = html; else document.body.insertAdjacentHTML('beforeend', html);
    ddPlaceColMenu();
  }

  function ddDealKinds() {
    return [
      { key: 'due_diligence', tid: (ddMaster() && ddMaster().id) || DD_TID, label: 'Due Diligence / Feasibility' },
      { key: 'ab1751', tid: (ddAbTmpl() && ddAbTmpl().id) || AB_TID, label: 'AB 1751 Validation' }
    ];
  }
  function ddDealCur(d) {
    var kinds = ddDealKinds();
    if (!DD_KIND[S.dealGrid]) S.dealGrid = 'due_diligence';
    var cur = kinds.filter(function (k) { return k.key === S.dealGrid; })[0] || kinds[0];
    S.ddActiveTid = cur.tid;
    return cur;
  }
  function ddDealTabs(d) {
    if (!d) return '';
    var kinds = ddDealKinds(), cur = ddDealCur(d);
    return '<div class="ddtabbar" role="tablist" aria-label="Deal checklists">' + kinds.map(function (k) {
      var on = k.key === cur.key;
      var kcl = ddChecklistForDeal(d.id, k.tid);
      var items = kcl ? ddItemsOf(kcl) : [];
      var p = ddProgress(items, k.tid);
      var flags = items.filter(ddFlag).length;
      var meta = kcl ? (p.d + '/' + p.n) : 'Not started';
      var bar = kcl ? ('<span class="ddtab-track" aria-hidden="true"><i style="width:' + p.pct + '%"></i></span>') : '<span class="ddtab-track" aria-hidden="true"><i style="width:0"></i></span>';
      var extra = (kcl && flags) ? ('<span class="ddtab-flags">' + flags + ' flag' + (flags === 1 ? '' : 's') + '</span>') : '';
      var label = k.label + (kcl ? (', ' + p.d + ' of ' + p.n + ' done') : ', not started') + (flags ? (', ' + flags + ' flags') : '');
      return '<button type="button" role="tab" aria-selected="' + (on ? 'true' : 'false') + '" aria-controls="dd-checklist" data-dd="grid" data-k="' + k.key + '" class="' + (on ? 'on' : '') + '" aria-label="' + esc(label) + '">' +
        '<span class="ddtab-name">' + esc(k.label) + '</span>' +
        '<span class="ddtab-row">' + bar + '<span class="ddtab-meta">' + esc(meta) + '</span>' + extra + '</span>' +
        '</button>';
    }).join('') + '</div>';
  }
  function ddDealSection(d) {
    var cur = ddDealCur(d);
    var tmpl = ddTmpl(cur.tid) || { id: cur.tid, name: cur.label };
    var cl = ddChecklistForDeal(d.id, cur.tid);
    var h = '<div class="ddblock" id="dd-checklist"><div class="dd-stick">' + ddDealTabs(d) + '<div class="card ddcard ddcard-hd">' + ddDatalist();
    h += '<div class="ch"><h2>' + esc(tmpl.name || cur.label) + '</h2>';
    if (cl) {
      h += '<div class="r"><a class="btn sm link" href="#/templates/' + encodeURIComponent(tmpl.id) + '">Master template</a></div>';
    } else {
      h += '<div class="r"></div>';
    }
    h += '</div>';
    if (!cl) {
      h += '<button type="button" class="btn pri" data-dd="start" data-deal="' + esc(d.id) + '" data-tid="' + esc(tmpl.id) + '">Start checklist from template</button>';
      h += '</div></div></div>';
      return h;
    }
    h += ddFilters(ddItemsOf(cl));
    h += '</div></div>';
    h += '<div class="card ddcard ddcard-body">';
    h += ddFlags(ddItemsOf(cl));
    h += '<div id="dd-body" data-ddmode="deal" data-clid="' + esc(cl.id) + '">' + ddGrid(ddItemsOf(cl), 'dd_items', true) + '</div>';
    h += ddAddRow(true, cl.id);
    h += '<div class="ddfoot"><button type="button" class="btn sm link" data-dd="pull" data-clid="' + esc(cl.id) + '">Add any new items from the master template</button></div>';
    h += '</div></div>';
    return h;
  }

  function vTemplates(routeObj) {
    var id = routeObj && routeObj.id, tmpl = id ? S.dd_templates.find(function (t) { return t.id === id; }) : ddMaster();
    if (id && !tmpl) return '<div class="card"><h2>Not found</h2><p class="muted">That template is not available.</p><a class="btn" href="#/templates">Back to Templates</a></div>';
    if (!tmpl) {
      return '<div class="card"><h2>Templates</h2><p class="muted">No due diligence template is set up yet.</p></div>';
    }
    if (!id) {
      var list = S.dd_templates.slice().sort(function (a, b) {
        var o = { due_diligence: 0, ab1751: 1 };
        return (o[a.kind] != null ? o[a.kind] : 9) - (o[b.kind] != null ? o[b.kind] : 9) || String(a.name).localeCompare(b.name);
      });
      return '<div class="hd"><div><h1>Templates</h1></div></div>' + list.map(function (tm) {
        var n = S.dd_template_items.filter(function (i) { return i.template_id === tm.id; }).length;
        var used = S.dd_checklists.filter(function (c) { return c.template_id === tm.id; }).length;
        return '<div class="card"><a class="tlink" href="#/templates/' + encodeURIComponent(tm.id) + '"><div class="t">' + esc(tm.name) + '</div>' +
          '<div class="muted small">' + n + ' items · used on ' + used + (used === 1 ? ' deal' : ' deals') + '</div></a></div>';
      }).join('');
    }
    S.ddActiveTid = tmpl.id;
    var items = S.dd_template_items.filter(function (i) { return i.template_id === tmpl.id; });
    var h = '<div class="hd"><div style="flex:1;min-width:260px"><div class="muted small"><a href="#/templates">Templates</a> &rsaquo;</div>' +
      inl('dd_templates', tmpl.id, 'name', tmpl.name, { req: 1, h1: 1 }) +
      (tmpl.notes ? '<p class="muted" style="margin:6px 0 0">' + esc(tmpl.notes) + '</p>' : '') + '</div></div>';
    h += '<div class="card ddcard" id="dd-template">' + ddDatalist();
    h += '<div class="ch"><h2>Items</h2><span class="muted small">' + items.length + '</span></div>';
    h += ddFlags(items);
    h += ddFilters(items);
    h += '<div id="dd-body" data-ddmode="tmpl" data-tid="' + esc(tmpl.id) + '">' + ddGrid(items, 'dd_template_items', false) + '</div>';
    h += ddAddRow(false, tmpl.id);
    h += '</div>';
    return h;
  }

  function ddTmplFields(i) {
    return {
      owner: i.owner || null, due_date: i.due_date || null, status: i.status || null, risk: i.risk || null,
      notes: i.notes || null, doc_url: i.doc_url || null, flagged: !!i.flagged,
      issue: i.issue || null, solution: i.solution || null, next_step: i.next_step || null
    };
  }

  async function ddStart(dealId, templateId) {
    var tmpl = S.dd_templates.find(function (t) { return t.id === templateId; }) || ddMaster();
    if (!tmpl) { toast('No master template found', true); return; }
    if (ddChecklistForDeal(dealId, tmpl.id)) { toast('This deal already has this checklist'); location.hash = '#/deal/' + encodeURIComponent((dealById(dealId) || {}).slug || ''); return; }
    savingStart();
    var cl = await insert('dd_checklists', { deal_id: dealId, template_id: tmpl.id, name: tmpl.name }, true);
    if (!cl) { savingEnd(); return; }
    var src = S.dd_template_items.filter(function (i) { return i.template_id === tmpl.id; }).sort(function (a, b) { return a.sort - b.sort; });
    var rows = src.map(function (i) {
      return Object.assign({ checklist_id: cl.id, template_item_id: i.id, category: i.category, title: i.title, status: i.status || (ddKindName(tmpl.id) === 'ab1751' ? 'Open' : 'Not started'), sort: i.sort }, ddTmplFields(i), { status: i.status || (ddKindName(tmpl.id) === 'ab1751' ? 'Open' : 'Not started') });
    });
    var r = await sb.from('dd_items').insert(rows).select();
    savingEnd();
    if (r.error) { toast('Could not copy template items: ' + r.error.message, true); return; }
    (r.data || []).forEach(function (row) { upsertLocal('dd_items', row); });
    render();
    toast('Checklist started from the master template');
    var el = document.getElementById('dd-checklist'); if (el) el.scrollIntoView({ block: 'start' });
  }

  async function ddAddDealItem(clid) {
    var catEl = document.querySelector('[data-dd-newcat]'), titleEl = document.querySelector('[data-dd-newtitle]');
    var title = titleEl && titleEl.value.trim(), cat = (catEl && catEl.value) || ddCfg().cats[0];
    if (!title) return;
    var sibs = S.dd_items.filter(function (i) { return i.checklist_id === clid && i.category === cat; });
    var sort = sibs.reduce(function (m, i) { return Math.max(m, i.sort || 0); }, ddCatRank(cat) * 1000) + 10;
    var row = await insert('dd_items', { checklist_id: clid, category: cat, title: title, status: (ddCfg().status[0] === 'Confirmed' ? 'Open' : 'Not started'), sort: sort }, true);
    if (row) { if (titleEl) titleEl.value = ''; render(); toast('Item added'); }
  }

  async function ddAddTmplItem(tid) {
    var catEl = document.querySelector('[data-dd-newcat]'), titleEl = document.querySelector('[data-dd-newtitle]');
    var title = titleEl && titleEl.value.trim(), cat = (catEl && catEl.value) || ddCfg().cats[0];
    if (!title) return;
    var sibs = S.dd_template_items.filter(function (i) { return i.template_id === tid && i.category === cat; });
    var sort = sibs.reduce(function (m, i) { return Math.max(m, i.sort || 0); }, ddCatRank(cat) * 1000) + 10;
    var row = await insert('dd_template_items', { template_id: tid, category: cat, title: title, sort: sort }, true);
    if (row) { if (titleEl) titleEl.value = ''; render(); toast('Added to the master template'); }
  }

  async function ddPullMissing(clid) {
    var cl = S.dd_checklists.find(function (c) { return c.id === clid; }); if (!cl || !cl.template_id) { toast('No linked master template', true); return; }
    var have = {};
    S.dd_items.forEach(function (i) { if (i.checklist_id === clid && i.template_item_id) have[i.template_item_id] = 1; });
    var missing = S.dd_template_items.filter(function (i) { return i.template_id === cl.template_id && !have[i.id]; });
    if (!missing.length) { toast('This deal already has every master item'); return; }
    savingStart();
    var rows = missing.map(function (i) {
      var st = i.status || (ddKindName(cl && cl.template_id) === 'ab1751' ? 'Open' : 'Not started');
      return Object.assign({ checklist_id: clid, template_item_id: i.id, category: i.category, title: i.title, status: st, sort: i.sort }, ddTmplFields(i), { status: st });
    });
    var r = await sb.from('dd_items').insert(rows).select();
    savingEnd();
    if (r.error) { toast('Could not add items: ' + r.error.message, true); return; }
    (r.data || []).forEach(function (row) { upsertLocal('dd_items', row); });
    render();
    toast('Added ' + (r.data || []).length + ' item(s) from the master template');
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-dd]'); if (!b) return;
    var a = b.getAttribute('data-dd');
    if (a === 'start') { ddStart(b.getAttribute('data-deal'), b.getAttribute('data-tid')); }
    else if (a === 'grid') { S.dealGrid = b.getAttribute('data-k') || 'due_diligence'; S.ddColOpen = null; var gone = document.getElementById('dd-colmenu'); if (gone) gone.remove(); render(); var el = document.getElementById('dd-checklist'); if (el) el.scrollIntoView({ block: 'start' }); }
    else if (a === 'open') { S.ddOpen = b.getAttribute('data-id'); render(); setTimeout(function () { var el = document.querySelector('[data-ddid="' + b.getAttribute('data-id') + '"]'); if (el) el.scrollIntoView({ block: 'center' }); }, 50); }
    else if (a === 'sec') { var cat = b.getAttribute('data-cat'); S.ddClosed[cat] = !S.ddClosed[cat]; ddRefreshDealBody(); }
    else if (a === 'add') { ddAddDealItem(b.getAttribute('data-clid')); }
    else if (a === 'addTmpl') { ddAddTmplItem(b.getAttribute('data-tid')); }
    else if (a === 'pull') { ddPullMissing(b.getAttribute('data-clid')); }
    else if (a === 'sort') {
      var k = b.getAttribute('data-k') || 'sort';
      if (S.ddf.sort === k) S.ddf.dir = S.ddf.dir === 'desc' ? 'asc' : 'desc';
      else { S.ddf.sort = k; S.ddf.dir = 'asc'; }
      S.ddColOpen = null;
      var sm = document.getElementById('dd-colmenu'); if (sm) sm.remove();
      ddRefreshDealBody();
    }
    else if (a === 'colFilter') {
      e.preventDefault(); e.stopPropagation();
      var ck = b.getAttribute('data-k');
      S.ddColOpen = S.ddColOpen === ck ? null : ck;
      var host = document.getElementById('dd-body');
      var list = [];
      if (host && host.getAttribute('data-ddmode') === 'deal') {
        var cl = S.dd_checklists.find(function (c) { return c.id === host.getAttribute('data-clid'); });
        list = cl ? ddItemsOf(cl) : [];
      } else if (host) {
        var tid = host.getAttribute('data-tid');
        list = S.dd_template_items.filter(function (i) { return i.template_id === tid; });
      }
      document.querySelectorAll('.dd-colf.open').forEach(function (x) { x.classList.remove('open'); x.setAttribute('aria-expanded', 'false'); });
      if (S.ddColOpen) { b.classList.add('open'); b.setAttribute('aria-expanded', 'true'); }
      ddSyncColMenu(list);
    }
    else if (a === 'colClear') {
      e.stopPropagation();
      var ck2 = b.getAttribute('data-k');
      if (S.ddf.cols) delete S.ddf.cols[ck2];
      ddRefreshDealBody();
      var host2 = document.getElementById('dd-body'), list2 = [];
      if (host2 && host2.getAttribute('data-ddmode') === 'deal') {
        var cl2 = S.dd_checklists.find(function (c) { return c.id === host2.getAttribute('data-clid'); });
        list2 = cl2 ? ddItemsOf(cl2) : [];
      } else if (host2) list2 = S.dd_template_items.filter(function (i) { return i.template_id === host2.getAttribute('data-tid'); });
      ddSyncColMenu(list2);
    }
    else if (a === 'clearFilters') { ddClearFilters(); var cm = document.getElementById('dd-colmenu'); if (cm) cm.remove(); render(); }
    else if (a === 'filters') { S.ddFiltersOpen = true; ddRefreshDealBody(); }
    else if (a === 'filtersClose') { S.ddFiltersOpen = false; ddRefreshDealBody(); }
    else if (a === 'flag') {
      var id = b.getAttribute('data-id'), table = b.getAttribute('data-t') || 'dd_items';
      var row = (table === 'dd_template_items' ? S.dd_template_items : S.dd_items).find(function (x) { return x.id === id; });
      if (!row) return;
      save(table, id, { flagged: !row.flagged });
    }
  });
  document.addEventListener('change', function (e) {
    var el = e.target; if (!el || !el.getAttribute) return;
    if (el.hasAttribute('data-ddcf')) {
      var key = el.getAttribute('data-ddcf'), val = el.value;
      ddNormFilter();
      var cur = S.ddf.cols[key] || (S.ddf.cols[key] = { values: [] });
      if (!cur.values) cur.values = [];
      var i = cur.values.indexOf(val);
      if (el.checked && i < 0) cur.values.push(val);
      if (!el.checked && i >= 0) cur.values.splice(i, 1);
      if (!cur.values.length && !cur.text) delete S.ddf.cols[key];
      ddRefreshDealBody();
      return;
    }
    if (el.getAttribute('data-ddf') == null) return;
    var k = el.getAttribute('data-ddf');
    S.ddf[k] = el.type === 'checkbox' ? el.checked : el.value;
    ddRefreshDealBody();
  });
  document.addEventListener('input', function (e) {
    var el = e.target; if (!el || !el.getAttribute) return;
    if (el.getAttribute('data-ddf') === 'q') { S.ddf.q = el.value; ddRefreshDealBody(); ddPaintFilterChrome(); return; }
    if (el.hasAttribute('data-ddqf')) {
      var key = el.getAttribute('data-ddqf');
      ddNormFilter();
      var cur = S.ddf.cols[key] || (S.ddf.cols[key] = {});
      cur.text = el.value;
      if (!String(cur.text || '').trim() && !(cur.values && cur.values.length)) delete S.ddf.cols[key];
      ddRefreshDealBody();
      ddPaintFilterChrome();
    }
  });
  document.addEventListener('click', function (e) {
    if (!S.ddColOpen) return;
    if (e.target.closest && (e.target.closest('#dd-colmenu') || e.target.closest('[data-dd=colFilter]'))) return;
    S.ddColOpen = null;
    var m = document.getElementById('dd-colmenu'); if (m) m.remove();
    document.querySelectorAll('.dd-colf.open').forEach(function (x) { x.classList.remove('open'); x.setAttribute('aria-expanded', 'false'); });
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (S.ddColOpen) {
        S.ddColOpen = null;
        var m = document.getElementById('dd-colmenu'); if (m) m.remove();
        document.querySelectorAll('.dd-colf.open').forEach(function (x) { x.classList.remove('open'); });
        e.preventDefault(); return;
      }
      if (S.ddFiltersOpen) { S.ddFiltersOpen = false; ddRefreshDealBody(); e.preventDefault(); return; }
    }
    if (e.key !== 'Enter') return;
    var el = e.target;
    if (!el || !el.hasAttribute('data-dd-newtitle')) return;
    e.preventDefault();
    var add = document.querySelector('[data-dd=add], [data-dd=addTmpl]');
    if (add && add.getAttribute('data-dd') === 'addTmpl') ddAddTmplItem(add.getAttribute('data-tid'));
    else if (add) ddAddDealItem(add.getAttribute('data-clid'));
  });
  // Site Review bridge (site-review.js)
  window.__portal = { sb: sb, S: S, render: function () { render(); } };
})();
