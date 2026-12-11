/* LD Generator: builds loader links by putting a game ID into {GAME_ID}.
   Templates are used exactly as stored; nothing else in the URL is changed. */
(function () {
  'use strict';

  var PLACEHOLDER = '{GAME_ID}';
  var DEFAULT_REPO = 'SirNovaTofuBlaster/ld-generator-data';
  var EXCEL_LIMIT = 255;
  var SAFE_ID = /^[A-Za-z0-9_.~-]+$/;
  var LS = { repo: 'ldg.repo', path: 'ldg.path', token: 'ldg.token', cache: 'ldg.cache', games: 'ldg.games', env: 'ldg.env', op: 'ldg.op' };

  var state = {
    operators: [],
    games: [],
    gamesSha: null,
    affiliate: '',
    justAdded: {},
    sha: null,
    connected: false,
    env: lsGet(LS.env) || 'both',
    operatorId: lsGet(LS.op) || '',
    rows: []
  };

  // ---------- small helpers ----------
  function $(id) { return document.getElementById(id); }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k === 'class') n.className = attrs[k];
      else if (k.indexOf('on') === 0) n.addEventListener(k.slice(2), attrs[k]);
      else n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  function countPlaceholders(t) { return t ? t.split(PLACEHOLDER).length - 1 : 0; }
  function buildUrl(template, id) {
    // Replace the single {GAME_ID}; a function avoids "$" patterns in the ID being interpreted.
    return template.replace(PLACEHOLDER, function () { return id; });
  }
  // ---------- affiliate helpers ----------
  // Only the value of ONE query parameter is ever swapped; the rest of the loader stays byte-for-byte the same.
  var AFF_KEYS = ['affiliate', 'operatorid', 'nogsoperatorid', 'brandid', 'brand', 'affiliateid'];
  var SAFE_AFF = /^[A-Za-z0-9_.~;%-]+$/;
  function queryPairs(t) {
    var q = (t || '').split('#')[0], i = q.indexOf('?');
    if (i === -1) return [];
    return q.slice(i + 1).split('&').filter(function (p) { return p.indexOf('=') > 0; })
      .map(function (p) { var k = p.indexOf('='); return { key: p.slice(0, k), value: p.slice(k + 1) }; });
  }
  function opParamKeys(o) {
    var seen = {}, out = [];
    ['prod', 'staging'].forEach(function (e) {
      queryPairs(o[e]).forEach(function (p) {
        var k = p.key.toLowerCase();
        if (seen[k] || p.value.indexOf(PLACEHOLDER) !== -1) return;
        seen[k] = true; out.push(p.key);
      });
    });
    return out;
  }
  function detectParam(o) {
    if (!o) return '';
    if (o.affiliateParam) return o.affiliateParam;
    var keys = opParamKeys(o).map(function (k) { return k.toLowerCase(); });
    for (var i = 0; i < AFF_KEYS.length; i++) {
      var j = keys.indexOf(AFF_KEYS[i]);
      if (j !== -1) return opParamKeys(o)[j];
    }
    return '';
  }
  function escRe(x) { return x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function paramRe(key) { return new RegExp('([?&])(' + escRe(key) + ')=([^&#]*)', 'i'); }
  function getParam(t, key) { var m = key && t ? (t.match(paramRe(key))) : null; return m ? m[3] : null; }
  function setParam(t, key, value) {
    if (!t || !key || getParam(t, key) === null) return t;
    return t.replace(paramRe(key), function (_, sep, k) { return sep + k + '=' + value; });
  }
  function affiliatesOf(o) { return (o && Array.isArray(o.affiliates)) ? o.affiliates : []; }
  // The template for one loader with the chosen affiliate swapped in (or untouched when none is chosen).
  // Each affiliate says which loaders it exists on (envs: prod, staging or both).
  // Older data had one setting for the whole operator (affiliateEnvs); that is still used as the fallback.
  var BOTH = ['prod', 'staging'];
  function cleanEnvs(e) { e = Array.isArray(e) ? BOTH.filter(function (x) { return e.indexOf(x) !== -1; }) : []; return e.length ? e : null; }
  function affEnvs(o) { return cleanEnvs(o && o.affiliateEnvs) || BOTH; }
  function entryEnvs(o, a) { return cleanEnvs(a && a.envs) || affEnvs(o); }
  function findAff(o, v) { var l = affiliatesOf(o); for (var i = 0; i < l.length; i++) if (l[i].value === v) return l[i]; return null; }
  function envsForValue(o, v) { var a = findAff(o, v); return a ? entryEnvs(o, a) : affEnvs(o); }
  function envTag(envs) { return envs.length === 2 ? 'live + staging' : envs[0] === 'staging' ? 'staging' : 'live'; }
  function affEnvsLabel(envs) { return envs.length === 2 ? 'staging and live' : envs[0] === 'staging' ? 'staging only' : 'live only'; }
  // Settings that take the same value as the affiliate (e.g. Bet 365: region= follows affiliate=).
  function alsoKeys(o) { return o && Array.isArray(o.affiliateAlsoSets) ? o.affiliateAlsoSets.filter(Boolean) : []; }
  // For operators whose loaders don't have the affiliate setting at all (e.g. GVC and BrandId=),
  // affiliateAddIfMissing adds it, just before the game ID, only when an affiliate is picked.
  function insertParam(t, key, value) {
    var i = t.indexOf(PLACEHOLDER);
    if (i === -1 || t.indexOf('?') === -1 || !key) return t;
    var start = Math.max(t.lastIndexOf('&', i), t.lastIndexOf('?', i)) + 1;
    return t.slice(0, start) + key + '=' + value + '&' + t.slice(start);
  }
  function applyAffiliate(o, t, aff) {
    if (o.affiliateAddIfMissing && getParam(t, detectParam(o)) === null) t = insertParam(t, detectParam(o), aff);
    t = setParam(t, detectParam(o), aff);
    alsoKeys(o).forEach(function (k) { t = setParam(t, k, aff); });
    return t;
  }
  function paramsLabel(o) { return [detectParam(o)].concat(alsoKeys(o)).map(function (k) { return k + '='; }).join(' + '); }
  function effectiveTemplate(o, env, aff) {
    var t = o ? (o[env] || '') : '';
    return aff && envsForValue(o, aff).indexOf(env) !== -1 ? applyAffiliate(o, t, aff) : t;
  }

  function b64encode(str) {
    var bytes = new TextEncoder().encode(str), bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  function b64decode(b64) {
    var bin = atob(b64.replace(/\s/g, '')), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  function banner(kind, msg) {
    var b = $('banner');
    if (!msg) { b.hidden = true; b.innerHTML = ''; return; }
    b.hidden = false; b.innerHTML = '';
    b.appendChild(el('div', { class: 'banner ' + kind, text: msg }));
  }
  function flash(btn, text) {
    var old = btn.dataset.label || btn.textContent;
    btn.dataset.label = old; btn.textContent = text;
    setTimeout(function () { btn.textContent = old; }, 1400);
  }
  function escHtml(v) {
    return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  // Copies an HTML table (Excel, Sheets, Word keep <a> as real, clickable hyperlinks)
  // plus a plain-text version for apps that only take text.
  function copyRich(html, text, btn) {
    var ok = false;
    var onCopy = function (ev) {
      ev.clipboardData.setData('text/html', html);
      ev.clipboardData.setData('text/plain', text);
      ev.preventDefault();
      ok = true;
    };
    document.addEventListener('copy', onCopy);
    try { document.execCommand('copy'); } catch (e) {}
    document.removeEventListener('copy', onCopy);
    if (ok) return flash(btn, 'Copied');
    if (navigator.clipboard && window.ClipboardItem) {
      navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([text], { type: 'text/plain' })
      })]).then(function () { flash(btn, 'Copied'); }, function () { flash(btn, 'Copy failed'); });
    } else { flash(btn, 'Copy failed'); }
  }
  function htmlTable(rows) {
    return '<html><head><meta charset="utf-8"></head><body><table>' + rows.map(function (cells) {
      return '<tr>' + cells.map(function (c) { return '<td>' + c + '</td>'; }).join('') + '</tr>';
    }).join('') + '</table></body></html>';
  }
  function linkHtml(url) { return url ? '<a href="' + escHtml(url) + '">' + escHtml(url) + '</a>' : ''; }

  // ---------- GitHub storage ----------
  function settings() {
    return {
      repo: (lsGet(LS.repo) || DEFAULT_REPO).trim(),
      path: (lsGet(LS.path) || 'operators.json').trim(),
      token: (lsGet(LS.token) || '').trim()
    };
  }
  function apiUrl(s) {
    var path = s.path.split('/').map(encodeURIComponent).join('/');
    return 'https://api.github.com/repos/' + s.repo + '/contents/' + path;
  }
  function headers(s) {
    return { 'Authorization': 'Bearer ' + s.token, 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  }

  function load() {
    var s = settings();
    if (!s.repo || !s.token) { lock(''); return Promise.resolve(); }
    $('db-status').textContent = 'Loading…';
    return fetch(apiUrl(s) + '?t=' + Date.now(), { headers: headers(s), cache: 'no-store' })
      .then(function (r) {
        if (r.status === 404) throw new Error('That token can\'t open the database. Check it has access to ' + s.repo + '.');
        if (r.status === 401) throw new Error('That token was rejected. It may be wrong or expired.');
        if (!r.ok) throw new Error('GitHub returned ' + r.status + ' while loading.');
        return r.json();
      })
      .then(function (j) {
        var data = JSON.parse(b64decode(j.content));
        state.operators = Array.isArray(data.operators) ? data.operators : [];
        state.sha = j.sha;
        state.connected = true;
        unlock();
        renderAll();
        loadGames(s);
      })
      .catch(function (err) {
        // A rejected or wrong token is not kept, so the next visit asks again.
        if (/token|find/i.test(err.message)) lsSet(LS.token, null);
        lock(err.message);
      });
  }

  // Locked: wipe everything from the page and show only the token box.
  function lock(msg) {
    state.connected = false; state.operators = []; state.games = []; state.sha = null; state.gamesSha = null; state.rows = [];
    lsSet(LS.cache, null); lsSet(LS.games, null); // remove copies older versions kept on this device
    document.body.classList.add('is-locked');
    ['rows', 'op-list', 'tpl-list', 'game-results', 'op', 'g-list'].forEach(function (i) { $(i).innerHTML = ''; });
    $('ids').value = ''; $('game-search').value = '';
    var m = $('lock-msg'); m.textContent = msg || ''; m.className = 'hint' + (msg ? ' err' : '');
    $('lock-submit').disabled = false;
    $('lock-token').value = ''; $('lock-token').focus();
  }
  function unlock() {
    document.body.classList.remove('is-locked');
    banner(null);
  }

  // games.json sits next to operators.json in the data repo: {"games": ["BP_...", ...]}
  function gamesSettings(s) {
    s = s || settings();
    return { repo: s.repo, token: s.token, path: s.path.replace(/[^/]*$/, 'games.json') };
  }
  function loadGames(s) {
    var gs = gamesSettings(s);
    return fetch(apiUrl(gs) + '?t=' + Date.now(), { headers: headers(gs), cache: 'no-store' })
      .then(function (r) {
        if (r.status === 404) return null; // no games.json yet: the first save creates it
        if (!r.ok) throw new Error(r.status);
        return r.json();
      })
      .then(function (j) {
        var data = j ? JSON.parse(b64decode(j.content)) : { games: [] };
        state.games = Array.isArray(data.games) ? data.games : [];
        state.gamesSha = j ? j.sha : null;
        renderGameCount(); renderGamesDb();
      })
      .catch(function () {
        state.games = []; state.gamesSha = null;
        renderGameCount('Could not load games.json from the data repo.'); renderGamesDb();
      });
  }
  function saveGames(next, message) {
    var gs = gamesSettings();
    if (!state.connected) return Promise.reject(new Error('Not connected.'));
    var body = JSON.stringify({ games: next }, null, 1) + '\n';
    var payload = { message: message, content: b64encode(body) };
    if (state.gamesSha) payload.sha = state.gamesSha;
    return fetch(apiUrl(gs), {
      method: 'PUT',
      headers: Object.assign({ 'Content-Type': 'application/json' }, headers(gs)),
      body: JSON.stringify(payload)
    }).then(function (r) {
      if (r.status === 409 || r.status === 422) {
        return loadGames(settings()).then(function () { throw new Error('The game list changed somewhere else, so it has been reloaded. Please make your change again.'); });
      }
      if (r.status === 403 || r.status === 401) throw new Error('The token can read but not save. Give it Contents: Read and write on the data repo.');
      if (!r.ok) throw new Error('GitHub returned ' + r.status + ' while saving.');
      return r.json();
    }).then(function (j) {
      state.gamesSha = j.content.sha;
      state.games = next;
      renderGameCount(); renderGamesDb();
    });
  }

  function save(next, message) {
    var s = settings();
    if (!state.connected) return Promise.reject(new Error('Connect the private database in Settings before making changes.'));
    var body = JSON.stringify({ operators: next }, null, 2) + '\n';
    return fetch(apiUrl(s), {
      method: 'PUT',
      headers: Object.assign({ 'Content-Type': 'application/json' }, headers(s)),
      body: JSON.stringify({ message: message, content: b64encode(body), sha: state.sha })
    }).then(function (r) {
      if (r.status === 409 || r.status === 422) {
        return load().then(function () { throw new Error('The database changed somewhere else, so it has been reloaded. Please make your change again.'); });
      }
      if (r.status === 403 || r.status === 401) throw new Error('The token can read but not save. Give it Contents: Read and write on the data repo.');
      if (!r.ok) throw new Error('GitHub returned ' + r.status + ' while saving.');
      return r.json();
    }).then(function (j) {
      state.sha = j.content.sha;
      state.operators = next;
      renderAll();
    });
  }

  // ---------- views ----------
  function showView(name) {
    ['generate', 'database', 'games', 'settings'].forEach(function (v) { $('view-' + v).hidden = v !== name; });
    document.querySelectorAll('.tab').forEach(function (t) { t.classList.toggle('is-on', t.dataset.view === name); });
  }

  function sortedOperators() {
    return state.operators.slice().sort(function (a, b) {
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
    });
  }

  function currentOperator() {
    return state.operators.find(function (o) { return o.id === state.operatorId; }) || state.operators[0] || null;
  }

  function renderAll() {
    renderOperatorSelect();
    renderDatabase();
    renderGenerate();
  }

  function renderOperatorSelect() {
    var sel = $('op');
    sel.innerHTML = '';
    if (!state.operators.length) {
      sel.appendChild(el('option', { value: '', text: 'No operators yet' }));
      sel.disabled = true;
      if (opCombo) opCombo.refresh();
      return;
    }
    sel.disabled = false;
    sortedOperators().forEach(function (o) {
      var envs = (o.prod ? 'prod' : '') + (o.prod && o.staging ? ' + ' : '') + (o.staging ? 'staging' : '');
      sel.appendChild(el('option', { value: o.id, text: o.name + (o.code !== o.name ? ' · ' + o.code : '') + '  (' + envs + ')' }));
    });
    var op = currentOperator();
    sel.value = op ? op.id : '';
    state.operatorId = sel.value;
    if (opCombo) opCombo.refresh();
  }

  function envList() { return state.env === 'both' ? ['prod', 'staging'] : [state.env]; }
  function envLabel(e) { return e === 'prod' ? 'Prod' : 'Staging'; }

  function computeRows() {
    var op = currentOperator();
    // Every game ID starts BP_: a missing or lowercase prefix is fixed; the rest of the ID is kept exactly as typed.
    var ids = $('ids').value.split(/[\r\n,]+/).map(function (x) { return x.trim(); }).filter(Boolean)
      .map(function (x) { return 'BP_' + x.replace(/^bp_/i, ''); });
    var rows = [];
    ids.forEach(function (id) {
      envList().forEach(function (env) {
        var tpl = effectiveTemplate(op, env, state.affiliate);
        var ok = SAFE_ID.test(id) && countPlaceholders(tpl) === 1;
        var url = ok ? buildUrl(tpl, id) : '';
        rows.push({
          id: id, env: env, operator: op ? op.name : '', url: url,
          affiliate: op ? (getParam(tpl, detectParam(op)) || '') : '',
          kind: !url ? 'bad' : (url.length > EXCEL_LIMIT ? 'long' : 'ok')
        });
      });
    });
    return rows;
  }

  function renderGenerate() {
    document.querySelectorAll('.pill').forEach(function (p) { p.classList.toggle('is-on', p.dataset.env === state.env); });

    var op = currentOperator();
    var tl = $('tpl-list'); tl.innerHTML = '';
    if (!op) tl.appendChild(el('div', { class: 'hint', text: 'Add an operator in the Operators database tab.' }));
    else envList().forEach(function (env) {
      tl.appendChild(el('div', { class: 'tpl' }, [
        el('span', { text: env === 'prod' ? 'Production' : 'Staging' }),
        el('div', { class: 'codebox', text: effectiveTemplate(op, env, state.affiliate) || '(no template saved)' })
      ]));
    });
    renderAffiliatePicker(op);

    var rows = state.rows = computeRows();
    var tb = $('rows'); tb.innerHTML = '';
    if (!rows.length) {
      tb.appendChild(el('tr', null, [el('td', { class: 'empty-row', colspan: '5', text: 'Paste one or more game IDs on the left to build their links.' })]));
    }
    rows.forEach(function (r) {
      var linkCell = r.url
        ? el('a', { href: r.url, target: '_blank', rel: 'noopener noreferrer', text: r.url })
        : el('span', { class: 'blank', text: 'blank' });
      var badgeText = r.kind === 'ok' ? 'Hyperlink' : r.kind === 'long' ? 'URL text' : 'Blank';
      tb.appendChild(el('tr', null, [
        el('td', { class: 'id', text: r.id }),
        el('td', { text: envLabel(r.env) }),
        el('td', { class: 'link' }, [linkCell]),
        el('td', { class: 'copy-cell' }, [r.url
          ? el('button', { type: 'button', class: 'btn sm', text: 'Copy', 'aria-label': 'Copy link for ' + r.id + ' (' + envLabel(r.env) + ')',
              onclick: function (ev) { copyRich(htmlTable([[linkHtml(r.url)]]), r.url, ev.currentTarget); } })
          : null]),
        el('td', null, [el('span', { class: 'badge ' + r.kind, text: badgeText })])
      ]));
    });
    var good = rows.filter(function (r) { return r.url; }).length;
    $('summary').textContent = rows.length
      ? rows.length + ' rows · ' + good + ' with links · ' + (rows.length - good) + ' blank'
      : 'Paste a game ID to start.';
  }

  function renderAffiliatePicker(op) {
    var param = detectParam(op), list = affiliatesOf(op), field = $('aff-field');
    if (!op || (!param && !list.length)) { field.hidden = true; state.affiliate = ''; return; }
    field.hidden = false;
    $('aff-label').textContent = param ? 'Affiliate (' + paramsLabel(op) + ')' : 'Affiliate';
    var shown = envList();
    var cur = shown.filter(function (e) { return op[e] && getParam(op[e], param) !== null; })
      .map(function (e) { return (e === 'prod' ? 'prod ' : 'staging ') + getParam(op[e], param); });
    var sel = $('aff'); sel.innerHTML = '';
    sel.appendChild(el('option', { value: '', text: cur.length ? cur.join(', ') : 'Default' }));
    // Only affiliates that exist on the loader(s) being generated.
    var options = list.filter(function (a) { return entryEnvs(op, a).some(function (e) { return shown.indexOf(e) !== -1; }); });
    options.forEach(function (a) {
      var en = entryEnvs(op, a);
      sel.appendChild(el('option', { value: a.value, text: a.value + (a.label ? '  ·  ' + a.label : '') + (shown.length === 2 && en.length === 1 ? '  (' + envTag(en) + ')' : '') }));
    });
    if (state.affiliate && !options.some(function (a) { return a.value === state.affiliate; })) state.affiliate = '';
    sel.value = state.affiliate;
    if (affCombo) affCombo.refresh();
    var hint = '';
    if (state.affiliate) {
      var envs = envsForValue(op, state.affiliate);
      var missing = op.affiliateAddIfMissing ? [] : shown.filter(function (e) { return envs.indexOf(e) !== -1 && op[e] && getParam(op[e], param) === null; });
      var notOn = shown.filter(function (e) { return envs.indexOf(e) === -1 && op[e]; });
      hint = missing.length ? 'The ' + missing.join(' and ') + ' loader has no ' + param + '= so it is left as it is.'
        : notOn.length ? state.affiliate + ' is only on ' + envTag(envs) + ', so ' + (notOn[0] === 'prod' ? 'live' : 'staging') + ' links stay as saved.'
        : '';
    }
    // An operator can carry a short note about its affiliates (e.g. Betfair_Sky: "Sky Panels").
    var note = op.affiliateNote ? String(op.affiliateNote) : '';
    $('aff-hint').textContent = [note, hint].filter(Boolean).join(' · ');
  }

  // Excel cell: HYPERLINK formula when it fits, otherwise the full URL as text. Blank stays blank.
  function excelCell(r) {
    if (!r.url) return '';
    if (r.url.length > EXCEL_LIMIT) return r.url;
    var q = r.url.replace(/"/g, '""');
    return '=HYPERLINK("' + q + '","' + q + '")';
  }
  function csvField(v) { return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }

  function renderDatabase() {
    var chip = $('db-status');
    chip.textContent = state.connected
      ? 'Private database · ' + state.operators.length + (state.operators.length === 1 ? ' operator' : ' operators')
      : 'Not connected';
    chip.classList.toggle('on', state.connected);

    var list = $('op-list'); list.innerHTML = '';
    if (!state.operators.length) list.appendChild(el('div', { class: 'empty', text: 'No operators yet. Add one below.' }));
    sortedOperators().forEach(function (o) {
      list.appendChild(el('div', { class: 'op' }, [
        el('div', { class: 'op-head' }, [
          el('div', { class: 'op-name' }, [el('strong', { text: o.name }), el('code', { text: o.code })]),
          el('div', { class: 'btns' }, [
            el('button', { type: 'button', class: 'btn sm', text: 'Edit', onclick: function () { startEdit(o); } }),
            el('button', { type: 'button', class: 'btn sm danger', text: 'Remove', onclick: function () { removeOperator(o); } })
          ])
        ]),
        el('div', { class: 'grid2' }, [
          el('div', { class: 'tpl' }, [el('span', { class: 'env-prod', text: 'Production loader' }), el('div', { class: 'codebox', text: o.prod || '(none)' })]),
          el('div', { class: 'tpl' }, [el('span', { class: 'env-stg', text: 'Staging loader' }), el('div', { class: 'codebox', text: o.staging || '(none)' })])
        ]),
        affiliateSection(o)
      ]));
    });
    renderAffForm();
  }

  var openAffs = {};
  function affiliateSection(o) {
    var param = detectParam(o), list = affiliatesOf(o);
    if (!param && !list.length) return null;
    var chips = [];
    var inLoader = {};
    BOTH.forEach(function (e) { var v = getParam(o[e], param); if (v !== null) inLoader[v] = (inLoader[v] ? inLoader[v] + ' + ' : '') + e; });
    var nLive = 0, nStg = 0;
    list.forEach(function (a) { var en = entryEnvs(o, a); if (en.indexOf('prod') !== -1) nLive++; if (en.indexOf('staging') !== -1) nStg++; });
    Object.keys(inLoader).forEach(function (v) {
      chips.push(el('div', { class: 'aff-chip is-default' }, [el('span', { class: 'v', text: v }), el('span', { class: 'd', text: 'in ' + inLoader[v] + ' loader' })]));
    });
    list.forEach(function (a) {
      var en = entryEnvs(o, a);
      chips.push(el('div', { class: 'aff-chip' }, [
        el('span', { class: 'v', text: a.value }),
        a.label ? el('span', { class: 'l', text: a.label }) : null,
        el('span', { class: 'e e-' + (en.length === 2 ? 'both' : en[0]), text: envTag(en) }),
        el('button', { type: 'button', text: 'Make default', title: 'Write ' + param + '=' + a.value + ' into the saved loaders', onclick: function () { makeDefaultAffiliate(o, a); } }),
        el('button', { type: 'button', class: 'x', text: 'Remove', 'aria-label': 'Remove affiliate ' + a.value, onclick: function () { removeAffiliate(o, a); } })
      ]));
    });
    // Collapsed by default; stays open across re-renders once the user opens it.
    var d = el('details', { class: 'affs' }, [
      el('summary', { class: 'affs-head' }, ['Affiliates (' + list.length + ') · ',
        el('code', { text: param ? paramsLabel(o) : 'no parameter chosen' }), ' · ' + nLive + ' live · ' + nStg + ' staging' + (o.affiliateNote ? ' · ' + o.affiliateNote : '')]),
      el('div', { class: 'aff-chips' }, chips)
    ]);
    if (openAffs[o.id]) d.open = true;
    d.addEventListener('toggle', function () { if (d.open) openAffs[o.id] = true; else delete openAffs[o.id]; });
    return d;
  }

  function updateOperator(o, changes, message) {
    var next = state.operators.map(function (x) { return x.id === o.id ? Object.assign({}, x, changes) : x; });
    return save(next, message);
  }
  function removeAffiliate(o, a) {
    if (!window.confirm('Remove affiliate ' + a.value + ' from ' + o.name + '?')) return;
    updateOperator(o, { affiliates: affiliatesOf(o).filter(function (x) { return x.value !== a.value; }) }, 'Remove affiliate ' + a.value + ' from ' + o.name)
      .then(function () { banner('ok', 'Removed affiliate ' + a.value + ' from ' + o.name + '.'); }, function (e) { banner('err', e.message); });
  }
  // Writes the affiliate into the saved loaders; the values it replaces are kept in the list.
  function makeDefaultAffiliate(o, a) {
    var param = detectParam(o);
    var changes = {}, old = [], oldEnvs = {};
    entryEnvs(o, a).forEach(function (e) {
      var v = getParam(o[e], param);
      if (v === null && !(o.affiliateAddIfMissing && o[e])) return;
      if (v !== null && v !== a.value) { if (old.indexOf(v) === -1) old.push(v); (oldEnvs[v] = oldEnvs[v] || []).push(e); }
      changes[e] = applyAffiliate(o, o[e], a.value);
    });
    if (!Object.keys(changes).length) return banner('err', o.name + "'s loaders have no " + param + '= to change.');
    if (!window.confirm('Change ' + o.name + "'s saved loaders to " + param + '=' + a.value + '?' + (old.length ? '\n\nThe current value (' + old.join(', ') + ') will stay in the affiliate list.' : ''))) return;
    var list = affiliatesOf(o).filter(function (x) { return x.value !== a.value; })
      .map(function (x) { return Object.assign({}, x, { envs: entryEnvs(o, x) }); });
    old.forEach(function (v) {
      var ex = list.filter(function (x) { return x.value === v; })[0];
      if (ex) ex.envs = cleanEnvs(ex.envs.concat(oldEnvs[v]));
      else list.push({ value: v, label: '', envs: cleanEnvs(oldEnvs[v]) });
    });
    changes.affiliates = list; changes.affiliateParam = param; changes.affiliateEnvs = undefined;
    updateOperator(o, changes, 'Set ' + o.name + ' ' + param + '=' + a.value)
      .then(function () { banner('ok', o.name + ' now uses ' + param + '=' + a.value + ' in its saved loaders.'); }, function (e) { banner('err', e.message); });
  }

  // ---------- add affiliate form ----------
  function aMsg(text, kind) { var m = $('a-msg'); m.textContent = text; m.className = 'hint' + (kind ? ' ' + kind : ''); }
  function affFormOperator() { return state.operators.find(function (o) { return o.id === $('a-op').value; }) || null; }
  function renderAffForm() {
    var sel = $('a-op'), keep = sel.value;
    sel.innerHTML = '';
    sortedOperators().forEach(function (o) { sel.appendChild(el('option', { value: o.id, text: o.name })); });
    if (keep && state.operators.some(function (o) { return o.id === keep; })) sel.value = keep;
    renderAffParam();
  }
  function renderAffParam() {
    var o = affFormOperator(), ps = $('a-param');
    $('a-envs').value = 'both';
    ps.innerHTML = '';
    // Only affiliate-type settings that already exist in the loader; nothing is ever added to a loader without one.
    // ...plus whatever setting the operator's affiliates already use (e.g. Betfair_Sky: productName=).
    var det = detectParam(o);
    var keys = o ? opParamKeys(o).filter(function (k) { return AFF_KEYS.indexOf(k.toLowerCase()) !== -1 || k === det; }) : [];
    if (o && o.affiliateAddIfMissing && det && keys.indexOf(det) === -1) keys.unshift(det);
    if (!keys.length) {
      ps.appendChild(el('option', { value: '', text: 'No affiliate in this loader' }));
      ps.disabled = true; $('a-submit').disabled = true;
    } else {
      ps.disabled = false; $('a-submit').disabled = false;
      keys.forEach(function (k) { ps.appendChild(el('option', { value: k, text: k + '=' })); });
      ps.value = keys.indexOf(det) !== -1 ? det : keys[0];
    }
    renderAffPreview();
  }
  function renderAffPreview() {
    var o = affFormOperator(), key = $('a-param').value, box = $('a-preview');
    var v = affValues()[0] || '', envs = formEnvs();
    if (!o || !key) { box.hidden = true; return; }
    var lines = [];
    ['prod', 'staging'].forEach(function (e) {
      if (!o[e]) return;
      var cur = getParam(o[e], key), lbl = e === 'prod' ? 'Production: ' : 'Staging:    ';
      if (envs.indexOf(e) === -1) { lines.push(lbl + (cur === null ? '' : key + '=' + cur + '  ') + '(not changed)'); return; }
      var also = key === detectParam(o) ? alsoKeys(o).filter(function (k) { return getParam(o[e], k) !== null; }) : [];
      var adds = cur === null && o.affiliateAddIfMissing && key === detectParam(o);
      lines.push(lbl + (adds ? 'no ' + key + '= now' + (v ? '  →  ' + key + '=' + v + ' (added before the game ID)' : ', added when picked')
        : cur === null ? 'no ' + key + '= (left as it is)' : key + '=' + cur + (v ? '  →  ' + key + '=' + v : ''))
        + also.map(function (k) { return '\n            ' + k + '=' + getParam(o[e], k) + (v ? '  →  ' + k + '=' + v : ''); }).join(''));
    });
    box.textContent = lines.join('\n'); box.hidden = !lines.length;
  }
  $('a-op').addEventListener('change', function () { aMsg(''); renderAffParam(); });
  $('a-param').addEventListener('change', renderAffPreview);
  $('a-value').addEventListener('input', renderAffPreview);
  $('a-envs').addEventListener('change', renderAffPreview);
  function affValues() { return $('a-value').value.split(/[\s,]+/).map(function (x) { return x.trim(); }).filter(Boolean); }
  function formEnvs() { var v = $('a-envs').value; return v === 'both' ? ['prod', 'staging'] : [v]; }
  // Adds every new value for the chosen loader(s). A value already saved for the other loader is
  // extended to both; values already saved, or already in the loader, are skipped without stopping.
  $('aff-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var o = affFormOperator(), key = $('a-param').value, label = $('a-label').value.trim(), envs = formEnvs();
    if (!o || !key) return aMsg('Pick an operator whose loader has a setting to change.', 'err');
    var values = affValues();
    if (!values.length) return aMsg('Enter at least one affiliate value.', 'err');
    var sameKey = !o.affiliateParam || o.affiliateParam === key;
    if (!sameKey && affiliatesOf(o).length && !window.confirm(o.name + "'s saved affiliates go into " + o.affiliateParam + '=. Replace them with these ' + key + '= values?')) return;
    var list = (sameKey ? affiliatesOf(o) : []).map(function (a) { return Object.assign({}, a, { envs: entryEnvs(o, a) }); });
    var idx = {}; list.forEach(function (a, i) { idx[a.value] = i; });
    var withLoader = envs.filter(function (en) { return o[en]; });
    var added = [], merged = [], skipped = 0, invalid = [];
    values.forEach(function (v) {
      if (!SAFE_AFF.test(v)) { invalid.push(v); return; }
      if (withLoader.length && withLoader.every(function (en) { return getParam(o[en], key) === v; })) { skipped++; return; }
      if (idx[v] != null) {
        var a = list[idx[v]], u = cleanEnvs(a.envs.concat(envs));
        if (u.length === a.envs.length) { skipped++; return; }
        a.envs = u; merged.push(v); return;
      }
      idx[v] = list.length; added.push(v);
      list.push({ value: v, label: values.length === 1 ? label : '', envs: envs.slice() });
    });
    var note = (skipped ? skipped + (skipped === 1 ? ' was' : ' were') + ' already there. ' : '') +
      (invalid.length ? 'Skipped ' + invalid.join(', ') + ' (symbols not allowed). ' : '');
    if (!added.length && !merged.length) { $('a-value').value = ''; return aMsg(('Nothing new to add. ' + note).trim(), ''); }
    var btn = $('a-submit'); btn.disabled = true;
    var changes = { affiliateParam: key, affiliates: list, affiliateEnvs: undefined };
    var msg = (added.length ? 'Add ' + added.length + ' ' + affEnvsLabel(envs) + ' affiliate' + (added.length === 1 ? '' : 's') : 'Extend ' + merged.length + ' affiliate' + (merged.length === 1 ? '' : 's')) + ' to ' + o.name;
    updateOperator(o, changes, msg).then(function () {
      $('a-value').value = ''; $('a-label').value = '';
      aMsg(((added.length ? 'Added ' + added.length + ' to ' + o.name + ' (' + affEnvsLabel(envs) + '). ' : '') +
        (merged.length ? merged.length + ' already saved for the other loader now apply to both. ' : '') + note).trim(), 'ok');
      renderAffPreview();
    }, function (err) { aMsg(err.message, 'err'); }).then(function () { btn.disabled = false; });
  });

  // Excel cell: HYPERLINK formula when it fits

  // ---------- operator form ----------
  function formMsg(text, kind) { var m = $('form-msg'); m.textContent = text; m.className = 'hint' + (kind ? ' ' + kind : ''); }
  function resetForm() {
    ['f-id', 'f-name', 'f-code', 'f-prod', 'f-staging'].forEach(function (i) { $(i).value = ''; });
    $('form-title').textContent = 'Add operator';
    $('form-submit').textContent = 'Add operator';
    $('form-cancel').hidden = true;
  }
  function startEdit(o) {
    $('f-id').value = o.id; $('f-name').value = o.name; $('f-code').value = o.code;
    $('f-prod').value = o.prod || ''; $('f-staging').value = o.staging || '';
    $('form-title').textContent = 'Edit ' + o.name;
    $('form-submit').textContent = 'Save changes';
    $('form-cancel').hidden = false;
    formMsg('Editing ' + o.name + '. Templates are saved exactly as typed.');
    $('op-form').scrollIntoView({ behavior: 'smooth', block: 'start' }); $('f-name').focus({ preventScroll: true });
  }
  function removeOperator(o) {
    if (!state.connected) { banner('err', 'Connect the private database in Settings before making changes.'); return; }
    if (!window.confirm('Remove ' + o.name + ' (' + o.code + ') from the database?')) return;
    var next = state.operators.filter(function (x) { return x.id !== o.id; });
    save(next, 'Remove operator ' + o.name).then(function () { banner('ok', 'Removed ' + o.name + '.'); },
      function (e) { banner('err', e.message); });
  }

  $('op-form').addEventListener('submit', function (e) {
    e.preventDefault();
    // Templates are taken exactly as pasted, apart from stray whitespace/newlines at the ends.
    var id = $('f-id').value;
    var name = $('f-name').value.trim();
    var code = $('f-code').value.trim();
    var prod = $('f-prod').value.trim();
    var staging = $('f-staging').value.trim();
    if (!name || !code) return formMsg('Display name and operator code are required.', 'err');
    if (!prod && !staging) return formMsg('Add at least one loader template.', 'err');
    if (prod && countPlaceholders(prod) !== 1) return formMsg('The production template needs {GAME_ID} exactly once.', 'err');
    if (staging && countPlaceholders(staging) !== 1) return formMsg('The staging template needs {GAME_ID} exactly once.', 'err');
    if (/\s/.test(prod) || /\s/.test(staging)) return formMsg('A template contains a space or line break inside the URL.', 'err');
    var clash = state.operators.find(function (o) { return o.code.toLowerCase() === code.toLowerCase() && o.id !== id; });
    if (clash) return formMsg('Another operator already uses the code ' + code + '.', 'err');

    var before = id ? state.operators.find(function (o) { return o.id === id; }) : null;
    // Keep anything else saved on the operator (its affiliates) when editing.
    var entry = Object.assign({}, before || {}, { id: id || (code.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Date.now().toString(36)), name: name, code: code, prod: prod, staging: staging });
    var next = id
      ? state.operators.map(function (o) { return o.id === id ? entry : o; })
      : state.operators.concat([entry]);
    var btn = $('form-submit'); btn.disabled = true;
    save(next, (id ? 'Update' : 'Add') + ' operator ' + name).then(function () {
      resetForm();
      formMsg((id ? 'Saved ' : 'Added ') + name + '. It is in the Generate dropdown.', 'ok');
    }, function (err) { formMsg(err.message, 'err'); }).then(function () { btn.disabled = false; });
  });
  $('form-cancel').addEventListener('click', function () { resetForm(); formMsg(''); });

  // ---------- settings ----------
  function fillSettings() {
    var s = settings();
    $('s-repo').value = s.repo; $('s-path').value = s.path; $('s-token').value = s.token ? '••••••••' : '';
  }
  $('settings-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var repo = $('s-repo').value.trim(), path = $('s-path').value.trim() || 'operators.json', tok = $('s-token').value.trim();
    var msg = $('settings-msg');
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { msg.textContent = 'Repo should look like owner/name.'; msg.className = 'hint err'; return; }
    lsSet(LS.repo, repo); lsSet(LS.path, path);
    if (tok && tok !== '••••••••') lsSet(LS.token, tok);
    msg.textContent = 'Connecting…'; msg.className = 'hint';
    load().then(function () {
      if (state.connected) { msg.textContent = 'Connected. ' + state.operators.length + ' operators loaded.'; msg.className = 'hint ok'; fillSettings(); }
      else { msg.textContent = ''; }
    });
  });
  function forgetAndLock() {
    lsSet(LS.token, null); $('s-token').value = ''; $('settings-msg').textContent = '';
    showView('generate');
    lock('Locked. Token removed from this browser.');
    $('lock-msg').className = 'hint';
  }
  $('s-forget').addEventListener('click', forgetAndLock);
  $('lock-btn').addEventListener('click', forgetAndLock);
  $('lock-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var tok = $('lock-token').value.trim();
    if (!tok) { $('lock-msg').textContent = 'Enter your token.'; $('lock-msg').className = 'hint err'; return; }
    lsSet(LS.token, tok);
    $('lock-msg').textContent = 'Checking…'; $('lock-msg').className = 'hint';
    $('lock-submit').disabled = true;
    load();
  });

  // ---------- generate controls ----------
  document.querySelectorAll('.tab').forEach(function (t) {
    t.addEventListener('click', function () { showView(t.dataset.view); if (t.dataset.view === 'settings') fillSettings(); });
  });
  document.querySelectorAll('.pill').forEach(function (p) {
    p.addEventListener('click', function () { state.env = p.dataset.env; lsSet(LS.env, state.env); renderGenerate(); });
  });
  $('op').addEventListener('change', function (e) { state.operatorId = e.target.value; state.affiliate = ''; lsSet(LS.op, state.operatorId); renderGenerate(); });
  $('aff').addEventListener('change', function (e) { state.affiliate = e.target.value; renderGenerate(); });
  $('ids').addEventListener('input', renderGenerate);

  // One line per row, in the same order as the pasted IDs; blank rows stay blank so they line up.
  $('copy-links').addEventListener('click', function (e) {
    if (!state.rows.some(function (r) { return r.url; })) return flash(e.currentTarget, 'Nothing to copy');
    var html = htmlTable(state.rows.map(function (r) { return [linkHtml(r.url)]; }));
    var text = state.rows.map(function (r) { return r.url; }).join('\n');
    copyRich(html, text, e.currentTarget);
  });
  $('copy-table').addEventListener('click', function (e) {
    if (!state.rows.length) return flash(e.currentTarget, 'Nothing to copy');
    var html = htmlTable(state.rows.map(function (r) { return [escHtml(r.id), escHtml(envLabel(r.env)), linkHtml(r.url)]; }));
    var text = state.rows.map(function (r) { return [r.id, envLabel(r.env), r.url].join('\t'); }).join('\n');
    copyRich(html, text, e.currentTarget);
  });
  $('dl-csv').addEventListener('click', function (e) {
    if (!state.rows.length) return flash(e.currentTarget, 'Nothing to export');
    var op = currentOperator();
    var lines = [['Game ID', 'Operator', 'Operator code', 'Affiliate', 'Loader', 'Link'].join(',')];
    state.rows.forEach(function (r) {
      lines.push([r.id, r.operator, op ? op.code : '', r.affiliate || '', envLabel(r.env), excelCell(r)].map(csvField).join(','));
    });
    var blob = new Blob(['﻿' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
    var a = el('a', { href: URL.createObjectURL(blob), download: 'ld-links-' + (op ? op.code : 'export') + '.csv' });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  });

  // ---------- game search ----------
  // Matching ignores the BP_ prefix, case, and anything that isn't a letter or digit.
  function normGame(x) { return String(x).toLowerCase().replace(/^bp_/, '').replace(/[^a-z0-9]/g, ''); }
  var search = { results: [], active: -1 };

  function renderGameCount(err) {
    var n = state.games.length;
    $('game-count').textContent = err ? err : n
      ? n.toLocaleString('en-GB') + ' games'
      : 'Game list not loaded yet. Connect the database in Settings.';
    $('game-count').className = 'hint' + (err ? ' err' : '');
  }
  function currentIds() {
    return $('ids').value.split(/[\r\n,]+/).map(function (x) { return x.trim(); }).filter(Boolean);
  }
  function findGames(q) {
    var nq = normGame(q);
    if (!nq) return [];
    var hits = [];
    state.games.forEach(function (g) {
      var ng = normGame(g), i = ng.indexOf(nq);
      if (i === -1) return;
      hits.push({ id: g, rank: ng === nq ? 0 : i === 0 ? 1 : 2, len: g.length });
    });
    hits.sort(function (a, b) { return a.rank - b.rank || a.len - b.len || a.id.localeCompare(b.id); });
    return hits.slice(0, 30).map(function (h) { return h.id; });
  }
  // Bold the typed letters inside the game name (after BP_), without breaking on punctuation.
  function gameLabel(id, q) {
    var pre = /^BP_/i.test(id) ? id.slice(0, 3) : '', rest = id.slice(pre.length);
    var nq = normGame(q), frag = document.createDocumentFragment();
    if (pre) frag.appendChild(el('span', { class: 'pre', text: pre }));
    var map = [], flat = '';
    for (var i = 0; i < rest.length; i++) { var c = rest[i].toLowerCase(); if (/[a-z0-9]/.test(c)) { map.push(i); flat += c; } }
    var at = nq ? flat.indexOf(nq) : -1;
    if (at === -1) { frag.appendChild(document.createTextNode(rest)); return frag; }
    var s = map[at], e = map[at + nq.length - 1] + 1;
    frag.appendChild(document.createTextNode(rest.slice(0, s)));
    frag.appendChild(el('mark', { text: rest.slice(s, e) }));
    frag.appendChild(document.createTextNode(rest.slice(e)));
    return frag;
  }
  function closeResults() {
    $('game-results').hidden = true; $('game-search').setAttribute('aria-expanded', 'false');
    $('game-search').removeAttribute('aria-activedescendant'); search.active = -1;
  }
  function renderResults() {
    var q = $('game-search').value, list = $('game-results');
    list.innerHTML = '';
    if (!normGame(q)) return closeResults();
    search.results = findGames(q);
    var inList = {}; currentIds().forEach(function (x) { inList[x] = true; });
    if (!search.results.length) {
      list.appendChild(el('li', { class: 'none', text: state.games.length ? 'No game matches "' + q.trim() + '". Press Enter to add it as typed.' : 'Game list not loaded. Press Enter to add it as typed.' }));
    }
    search.results.forEach(function (id, i) {
      var li = el('li', { role: 'option', id: 'gr-' + i, 'aria-selected': i === search.active ? 'true' : 'false', class: i === search.active ? 'active' : '' });
      var name = el('span'); name.appendChild(gameLabel(id, q)); li.appendChild(name);
      if (inList[id]) li.appendChild(el('span', { class: 'tag', text: 'in list' }));
      li.addEventListener('mousedown', function (ev) { ev.preventDefault(); pickGame(id); });
      list.appendChild(li);
    });
    list.hidden = false; $('game-search').setAttribute('aria-expanded', 'true');
    if (search.active >= 0) {
      $('game-search').setAttribute('aria-activedescendant', 'gr-' + search.active);
      var a = $('gr-' + search.active); if (a) a.scrollIntoView({ block: 'nearest' });
    }
  }
  function pickGame(id) {
    var ids = currentIds();
    if (ids.indexOf(id) === -1) {
      var v = $('ids').value.replace(/\s+$/, '');
      $('ids').value = (v ? v + '\n' : '') + id;
      renderGenerate();
    }
    $('game-search').value = ''; closeResults(); $('game-search').focus();
  }
  $('game-search').addEventListener('input', function () { search.active = -1; renderResults(); });
  $('game-search').addEventListener('focus', function () { if ($('game-search').value) renderResults(); });
  $('game-search').addEventListener('blur', function () { setTimeout(closeResults, 100); });
  $('game-search').addEventListener('keydown', function (e) {
    var n = search.results.length;
    if (e.key === 'ArrowDown' && n) { e.preventDefault(); search.active = (search.active + 1) % n; renderResults(); }
    else if (e.key === 'ArrowUp' && n) { e.preventDefault(); search.active = (search.active - 1 + n) % n; renderResults(); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      if (n) return pickGame(search.results[search.active >= 0 ? search.active : 0]);
      var typed = $('game-search').value.trim();
      if (!typed) return;
      // Not in the list: add as typed, with BP_ in front if it was left off.
      pickGame(/^BP_/i.test(typed) ? typed : 'BP_' + typed);
    } else if (e.key === 'Escape') { closeResults(); }
  });
  $('ids-clear').addEventListener('click', function () { $('ids').value = ''; renderGenerate(); $('ids').focus(); });

  // ---------- games database ----------
  var GAME_LIMIT = 300;
  function cmpGame(a, b) { return a.localeCompare(b, 'en', { sensitivity: 'base', numeric: false }); }
  function gMsg(text, kind) { var m = $('g-msg'); m.textContent = text; m.className = 'hint' + (kind ? ' ' + kind : ''); }

  function renderGamesDb() {
    var n = state.games.length;
    $('g-chip').textContent = n.toLocaleString('en-GB') + (n === 1 ? ' game' : ' games');
    var q = normGame($('g-filter').value);
    var list = q ? state.games.filter(function (g) { return normGame(g).indexOf(q) !== -1; }) : state.games;
    var shown = list.slice(0, GAME_LIMIT);
    var ul = $('g-list'); ul.innerHTML = '';
    shown.forEach(function (g) {
      ul.appendChild(el('li', { class: state.justAdded[g] ? 'just-added' : '' }, [
        el('span', { text: g, title: g }),
        el('button', { type: 'button', class: 'btn sm danger', text: 'Remove', 'aria-label': 'Remove ' + g, onclick: function () { removeGame(g); } })
      ]));
    });
    $('g-more').textContent = !n ? 'No games yet. Add some above.'
      : !list.length ? 'No games match that filter.'
      : list.length > GAME_LIMIT ? 'Showing ' + GAME_LIMIT + ' of ' + list.length.toLocaleString('en-GB') + '. Type in the filter to narrow it down.'
      : (q ? list.length + ' matching.' : '');
  }

  function removeGame(g) {
    if (!window.confirm('Remove ' + g + ' from the game list?')) return;
    var next = state.games.filter(function (x) { return x !== g; });
    saveGames(next, 'Remove game ' + g).then(function () { gMsg('Removed ' + g + '.', 'ok'); }, function (e) { gMsg(e.message, 'err'); });
  }

  $('games-form').addEventListener('submit', function (e) {
    e.preventDefault();
    // Never blocks: adds whatever is new, skips the rest, and says what happened.
    var raw = $('g-new').value.split(/[\r\n,]+/).map(function (x) { return x.trim(); }).filter(Boolean);
    if (!raw.length) return gMsg('');
    var have = {}; state.games.forEach(function (g) { have[g.toLowerCase()] = true; });
    var add = [], skipped = 0, invalid = [];
    raw.forEach(function (typed) {
      var x = 'BP_' + typed.replace(/^bp_/i, ''), k = x.toLowerCase();
      if (!SAFE_ID.test(x)) { invalid.push(typed); return; }
      if (have[k]) { skipped++; return; }
      add.push(x); have[k] = true;
    });
    var note = function () {
      return (skipped ? skipped + (skipped === 1 ? ' was' : ' were') + ' already in the list. ' : '') +
        (invalid.length ? 'Skipped ' + invalid.length + ' with spaces or symbols: ' + invalid.slice(0, 3).join(', ') + (invalid.length > 3 ? '…' : '') + '.' : '');
    };
    if (!add.length) { $('g-new').value = ''; return gMsg(('Nothing new to add. ' + note()).trim(), ''); }
    // Insert each new ID in alphabetical position without reordering the existing list.
    var next = state.games.slice();
    add.forEach(function (x) {
      var i = 0; while (i < next.length && cmpGame(next[i], x) < 0) i++;
      next.splice(i, 0, x);
    });
    var btn = $('g-submit'); btn.disabled = true;
    var msg = add.length === 1 ? 'Add game ' + add[0] : 'Add ' + add.length + ' games';
    saveGames(next, msg).then(function () {
      state.justAdded = {}; add.forEach(function (x) { state.justAdded[x] = true; });
      $('g-new').value = '';
      $('g-filter').value = add.length === 1 ? add[0] : '';
      renderGamesDb();
      gMsg(('Added ' + add.length + (add.length === 1 ? ' game. ' : ' games. ') + note()).trim(), 'ok');
    }, function (err) { gMsg(err.message, 'err'); }).then(function () { btn.disabled = false; });
  });
  $('g-filter').addEventListener('input', renderGamesDb);

  // ---------- searchable dropdowns ----------
  // Puts a type-to-search list over a native <select>. The <select> stays the source of truth (its value and
  // its change event drive everything), so the rest of the code doesn't change. Unlike the browser's own
  // dropdown, this list doesn't close when the page scrolls, and the mouse wheel scrolls only the list.
  function makeCombo(sel, placeholder) {
    var wrap = el('div', { class: 'combo-sel' });
    sel.parentNode.insertBefore(wrap, sel);
    wrap.appendChild(sel);
    sel.classList.add('native-hidden');
    sel.setAttribute('aria-hidden', 'true'); sel.tabIndex = -1;
    var listId = sel.id + '-options';
    var input = el('input', { type: 'text', id: sel.id + '-search', class: 'combo-input', role: 'combobox', 'aria-expanded': 'false',
      'aria-controls': listId, 'aria-autocomplete': 'list', autocomplete: 'off', spellcheck: 'false' });
    var list = el('ul', { id: listId, class: 'combo-list', role: 'listbox' });
    list.hidden = true;
    wrap.appendChild(input); wrap.appendChild(list);
    var lbl = document.querySelector('label[for="' + sel.id + '"]');
    if (lbl) lbl.htmlFor = input.id;
    var shown = [], active = -1;
    var norm = function (x) { return String(x).toLowerCase().replace(/[^a-z0-9]/g, ''); };
    function label() { var o = sel.options[sel.selectedIndex]; return o ? o.textContent : ''; }
    function close() {
      list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); active = -1;
      input.value = label(); input.placeholder = placeholder;
    }
    function render(q) {
      var nq = norm(q);
      // Best matches first: the name itself (text before "  (" or " · ") equal to what was typed, then names
      // that start with it, then names that contain it anywhere; otherwise the list keeps its order.
      var scored = [];
      Array.prototype.forEach.call(sel.options, function (o, i) {
        if (!nq) { scored.push({ o: o, s: 0, i: i }); return; }
        var full = norm(o.textContent), name = norm(o.textContent.split(/\s\s\(|\s·\s/)[0]);
        if (full.indexOf(nq) === -1) return;
        scored.push({ o: o, s: name === nq ? 0 : name.indexOf(nq) === 0 ? 1 : full.indexOf(nq) === 0 ? 2 : 3, i: i });
      });
      scored.sort(function (a, b) { return a.s - b.s || a.i - b.i; });
      shown = scored.map(function (x) { return x.o; });
      list.innerHTML = '';
      if (!shown.length) list.appendChild(el('li', { class: 'none', text: 'No match' }));
      shown.forEach(function (o, i) {
        var li = el('li', { role: 'option', id: listId + '-' + i, 'aria-selected': o.value === sel.value ? 'true' : 'false',
          class: (i === active ? 'active ' : '') + (o.value === sel.value ? 'current' : ''), text: o.textContent });
        li.addEventListener('mousedown', function (ev) { ev.preventDefault(); pick(o.value); });
        list.appendChild(li);
      });
      list.hidden = false; input.setAttribute('aria-expanded', 'true');
      if (active >= 0) { input.setAttribute('aria-activedescendant', listId + '-' + active); var a = list.children[active]; if (a) a.scrollIntoView({ block: 'nearest' }); }
    }
    function openList() {
      if (sel.disabled) return;
      active = shown.length ? -1 : -1;
      input.placeholder = label() || placeholder; input.value = '';
      render('');
      var cur = list.querySelector('li.current'); if (cur) cur.scrollIntoView({ block: 'nearest' });
    }
    function pick(v) {
      if (sel.value !== v) { sel.value = v; sel.dispatchEvent(new Event('change', { bubbles: true })); }
      close(); input.blur();
    }
    input.addEventListener('focus', openList);
    input.addEventListener('mousedown', function () { if (document.activeElement === input && list.hidden) openList(); });
    input.addEventListener('input', function () { active = -1; render(input.value); });
    input.addEventListener('blur', function () { setTimeout(close, 120); });
    input.addEventListener('keydown', function (e) {
      var n = shown.length;
      if (e.key === 'ArrowDown') { e.preventDefault(); if (list.hidden) return openList(); active = n ? (active + 1) % n : -1; render(input.value); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = n ? (active - 1 + n) % n : -1; render(input.value); }
      else if (e.key === 'Enter') { e.preventDefault(); if (n) pick(shown[active >= 0 ? active : 0].value); }
      else if (e.key === 'Escape') { close(); input.blur(); }
    });
    return {
      refresh: function () {
        input.disabled = sel.disabled;
        if (list.hidden) { input.value = label(); input.placeholder = placeholder; }
        else render(input.value);
      }
    };
  }
  var opCombo = makeCombo($('op'), 'Search operators…');
  var affCombo = makeCombo($('aff'), 'Search affiliates…');
  opCombo.refresh(); affCombo.refresh();

  // ---------- theme ----------
  function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    var dark = t === 'dark';
    $('icon-sun').hidden = !dark; $('icon-moon').hidden = dark;
    $('theme-btn').setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
  }
  applyTheme(document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark');
  $('theme-btn').addEventListener('click', function () {
    var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next); lsSet('ldg.theme', next);
  });

  // Exposed for tests only.
  window.LDG = { buildUrl: buildUrl, countPlaceholders: countPlaceholders, excelCell: excelCell, SAFE_ID: SAFE_ID };

  load();
})();
