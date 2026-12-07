/* Hea 打卡 — 畫面同同步 */
(function () {
  'use strict';
  var C = window.HeaCore, TYPES = C.TYPES, pad = C.pad, ymd = C.ymd, hms = C.hms;
  var VERSION = '1.2.1';
  var K = { settings: 'hp.settings', staff: 'hp.staff', punches: 'hp.punches', meta: 'hp.meta' };

  /* ---------- 儲存 ---------- */
  function load(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function save(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); return true; }
    catch (e) { toast('儲存失敗：部機儲存空間唔夠', 'err'); return false; }
  }
  var DEF = { adminPin: '', syncUrl: '', key: '', device: '', confirmId: true, lunchButtons: true,
    roundIn: 'down', roundOut: 'down', bonusDays: 8, wake: false,
    pinHint: '電話號碼尾 4 個字', brand: 'HEA CHICKEN', company: 'Fithea Fitness Limited', payMode: 'Bank Transferred', mpf: true, slipDetail: true };
  var S = Object.assign({}, DEF, load(K.settings, {}));
  var STAFF = load(K.staff, []);
  var P = load(K.punches, []);
  var M = Object.assign({ lastSync: 0, lastErr: '', skew: 0, staffAt: 0 }, load(K.meta, {}));
  function saveS() { save(K.settings, S); }
  function saveStaff() { save(K.staff, STAFF); }
  function saveP() { save(K.punches, P); }
  function saveM() { save(K.meta, M); }

  /* ---------- 小工具 ---------- */
  function $(s) { return document.querySelector(s); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function today() { return ymd(new Date()); }
  function staffById(id) { return STAFF.filter(function (s) { return s.id === id; })[0]; }
  function disp(s) { return s ? (s.display || C.shortName(s.name) || s.id) : '?'; }
  function pinOf(id) { var s = staffById(id); return s && /^\d{4}$/.test(s.pin || '') ? s.pin : ''; }
  /* 打卡 PIN：4 位數字（Google Sheet「打卡列表」Pin 欄，例如電話尾 4 個字） */
  var PIN4 = /^\d{4}$/;
  function thisMonth() { return today().slice(0, 7); }
  function mask(id) { return id ? id.slice(0, 2) + new Array(Math.max(2, id.length - 1)).join('•') : ''; }
  function live() { return P.filter(function (p) { return !p.voided; }); }
  function pending() { return P.filter(function (p) { return !p.synced; }); }
  function dayOf(id, date) {
    return live().filter(function (p) { return p.id === id && p.date === date; })
      .sort(function (a, b) { return a.ts - b.ts; });
  }
  function newUid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10) + '-' + Math.random().toString(36).slice(2, 10);
  }
  var WEEK = '日一二三四五六';
  function zhDate(d) { return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日（' + WEEK[d.getDay()] + '）'; }
  function zhShort(date) {
    var a = date.split('-').map(Number), dt = new Date(a[0], a[1] - 1, a[2]);
    return a[2] + '/' + a[1] + '（' + WEEK[dt.getDay()] + '）';
  }
  function money(n) { return '$' + (Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function hk(n) { return 'HK' + money(n); }
  function hrs(n) { return (Math.round(n * 100) / 100).toFixed(2); }
  function ago(ts) {
    if (!ts) return '未試過';
    var s = Math.round((Date.now() - ts) / 1000);
    if (s < 60) return '啱啱';
    if (s < 3600) return Math.floor(s / 60) + ' 分鐘前';
    if (s < 86400) return Math.floor(s / 3600) + ' 小時前';
    var d = new Date(ts); return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  var toastTimer;
  function toast(msg, kind) {
    var t = $('#toast'); if (!t) return;
    t.textContent = msg; t.className = 'toast show' + (kind === 'err' ? ' err' : '');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.className = 'toast'; }, 3200);
  }
  function download(name, text, type) {
    var blob = new Blob([text], { type: type });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }
  function fetchT(url, opt, ms) {
    var ctl = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, ms || 20000);
    opt = Object.assign({ redirect: 'follow' }, opt || {});
    if (ctl) opt.signal = ctl.signal;
    return fetch(url, opt).finally(function () { clearTimeout(timer); });
  }

  /* ---------- 打卡資料 ---------- */
  function addPunch(id, type, when, src, note) {
    var s = staffById(id), time = hms(when);
    var p = {
      uid: newUid(), id: id, name: s ? s.name : '', type: type, ts: when.getTime(), date: ymd(when), time: time,
      ct: C.roundTime(time, C.roundModeFor(type, S)), src: src || 'tap', note: note || '',
      voided: false, synced: false, rev: 1, dev: S.device || ''
    };
    P.push(p); saveP(); scheduleSync(); return p;
  }
  function voidPunch(uid) {
    var p = P.filter(function (x) { return x.uid === uid; })[0]; if (!p) return;
    p.voided = true; p.synced = false; p.rev = (p.rev || 1) + 1; saveP(); scheduleSync();
  }
  function prune() {
    var cut = Date.now() - 400 * 864e5, before = P.length;
    P = P.filter(function (p) { return !(p.synced && p.ts < cut); });
    if (P.length !== before) saveP();
  }
  function statusOf(id) { return C.statusOf(dayOf(id, today())); }

  /* ---------- 同步（Google Apps Script） ---------- */
  var syncing = false, syncTimer = null;
  function scheduleSync(ms) { clearTimeout(syncTimer); syncTimer = setTimeout(sync, ms == null ? 800 : ms); }
  function slim(p) {
    return { uid: p.uid, id: p.id, name: p.name, type: p.type, date: p.date, time: p.time, ct: p.ct,
      src: p.src, note: p.note, voided: !!p.voided, dev: p.dev, rev: p.rev || 1 };
  }
  function sync() {
    if (syncing || !S.syncUrl || !S.key || !navigator.onLine) { renderPill(); return Promise.resolve(); }
    var todo = pending();
    if (!todo.length) { renderPill(); return Promise.resolve(); }
    syncing = true; renderPill();
    var batch = todo.slice(0, 100).map(slim);
    var sent = {}; batch.forEach(function (b) { sent[b.uid] = b.rev; });
    return fetchT(S.syncUrl, {
      method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ key: S.key, punches: batch })
    }, 30000).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.ok) throw new Error(j.error === 'key' ? '金鑰唔啱' : (j.error || '伺服器出錯'));
      var ok = {}; (j.accepted || []).forEach(function (u) { ok[u] = 1; });
      P.forEach(function (p) { if (ok[p.uid] && sent[p.uid] === (p.rev || 1)) p.synced = true; });
      saveP();
      M.lastSync = Date.now(); M.lastErr = '';
      if (j.serverTime) M.skew = Date.now() - j.serverTime;
      saveM();
      if (todo.length > batch.length) scheduleSync(300);
    }).catch(function (e) {
      M.lastErr = (e && e.name === 'AbortError') ? '連線逾時' : ((e && e.message) || '上載失敗');
      if (/Failed to fetch|Load failed|NetworkError/i.test(M.lastErr)) M.lastErr = '連唔到伺服器';
      saveM();
    }).then(function () { syncing = false; renderPill(); updateSyncStatus(); });
  }
  function apiGet(action, extra) {
    var url = S.syncUrl + (S.syncUrl.indexOf('?') >= 0 ? '&' : '?') + 'action=' + action + '&key=' + encodeURIComponent(S.key) + (extra ? '&' + extra : '');
    return fetchT(url, {}, 30000).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.ok) throw new Error(j.error === 'key' ? '金鑰唔啱' : (j.error || '伺服器出錯'));
      if (j.serverTime) { M.skew = Date.now() - j.serverTime; saveM(); }
      return j;
    });
  }
  function pullStaff(quiet) {
    if (!S.syncUrl || !S.key) { if (!quiet) toast('未設定同步網址同金鑰', 'err'); return Promise.resolve(); }
    return apiGet('staff').then(function (j) {
      var old = {}; STAFF.forEach(function (s) { old[s.id] = s; });
      var seen = {};
      var fromSheet = (j.staff || []).map(function (x) {
        var id = String(x.id).trim().toUpperCase(), o = old[id] || {};
        var sheetPin = PIN4.test(x.pin || '') ? x.pin : '';
        var pin = sheetPin || (o.pinSrc === 'local' ? o.pin : '');
        seen[id] = 1;
        return { id: id, name: x.name || '', rate: Number(x.rate) || 0, bonus: Number(x.bonus) || 0,
          position: x.position || '', joinDate: x.joinDate || '', left: x.left || '',
          pin: pin, pinSrc: sheetPin ? 'sheet' : (pin ? 'local' : ''),
          display: o.display || '', active: x.left ? false : (o.active === false ? false : true), source: 'sheet' };
      });
      var rest = STAFF.filter(function (s) { return !seen[s.id]; }).map(function (s) {
        return s.source === 'sheet' ? Object.assign({}, s, { active: false, gone: true }) : s;
      });
      STAFF = fromSheet.concat(rest); saveStaff();
      M.staffAt = Date.now(); saveM();
      if (!quiet) toast('員工名單已更新（' + fromSheet.length + ' 人）');
      render();
    }).catch(function (e) { if (!quiet) toast('更新唔到：' + friendly(e), 'err'); });
  }
  function friendly(e) {
    var m = (e && e.message) || '';
    if (e && e.name === 'AbortError') return '連線逾時';
    if (/Failed to fetch|Load failed|NetworkError|JSON/i.test(m)) return '連唔到伺服器（檢查網址同網絡）';
    return m || '未知錯誤';
  }

  /* ---------- 狀態 ---------- */
  var view = 'home';          // home | admin | setup
  var modal = null;           // 打卡 / 管理密碼 視窗
  var A = { tab: 'log', logDate: '', ym: '', open: '', fixId: '', fixDate: '', fixType: 'IN', src: 'sheet', slip: '', payDate: '' };
  var lastAct = Date.now(), renderedDate = today(), reloadPending = false;

  function render() {
    if (view === 'setup') renderSetup();
    else if (view === 'admin') renderAdmin();
    else renderHome();
    renderModal();
  }

  /* ---------- 主頁：撳名打卡 ---------- */
  function renderHome() {
    var list = STAFF.filter(function (s) { return s.active !== false; });
    var tiles = list.map(function (s) {
      var st = statusOf(s.id);
      return '<button class="tile st-' + st.st + '" data-act="pick" data-id="' + esc(s.id) + '">' +
        '<span class="nm">' + esc(disp(s)) + '</span><span class="st"><i></i>' + esc(st.text) +
        (S.confirmId && !pinOf(s.id) ? '<b class="nopin">未有 PIN</b>' : '') + '</span></button>';
    }).join('');
    var empty = '<div class="empty">未有員工名單。<br>撳下面「管理」→「員工」→「由 Google Sheet 更新」，或者自己加。</div>';
    $('#app').innerHTML =
      '<header class="top">' +
        '<div class="brand"><img class="logo" src="logo.png" alt="Hea Chicken"><span>打卡</span></div>' +
        '<button class="pill" id="pill" data-act="syncnow"></button>' +
        '<div class="clock"><div id="clk"></div><div id="dt"></div></div>' +
      '</header>' + skewWarn() +
      '<p class="hint">撳你個名打卡</p>' +
      '<main class="grid">' + (tiles || empty) + '</main>' +
      '<footer class="foot"><button class="ghost" data-act="admin">管理</button>' +
        '<span>v' + VERSION + (S.device ? ' · ' + esc(S.device) : '') + '</span></footer>';
    renderedDate = today();
    tick(); renderPill();
  }
  function skewWarn() {
    if (Math.abs(M.skew) < 180000) return '';
    var mins = Math.round(Math.abs(M.skew) / 60000);
    return '<div class="warn">部機時間同網上時間差咗約 ' + mins + ' 分鐘，打卡時間會唔準。請去 iPad「設定 → 一般 → 日期與時間」開「自動設定」。</div>';
  }
  function tick() {
    var now = new Date(), c = $('#clk'), d = $('#dt');
    if (c) c.innerHTML = pad(now.getHours()) + ':' + pad(now.getMinutes()) + '<small>' + pad(now.getSeconds()) + '</small>';
    if (d) d.textContent = zhDate(now);
    if (view === 'home' && !modal && today() !== renderedDate) renderHome();
  }
  function renderPill() {
    var el = $('#pill'); if (!el) return;
    var n = pending().length, cls = 'pill', txt;
    if (!S.syncUrl || !S.key) { txt = n ? n + ' 筆未上載 · 未設定同步' : '未設定同步'; cls += ' grey'; }
    else if (syncing) { txt = '上載緊…'; cls += ' busy'; }
    else if (!n) { txt = '已同步'; cls += ' ok'; }
    else if (!navigator.onLine) { txt = '離線 · ' + n + ' 筆未上載'; cls += ' wait'; }
    else if (M.lastErr) { txt = n + ' 筆未上載 · ' + M.lastErr; cls += ' bad'; }
    else { txt = n + ' 筆未上載'; cls += ' wait'; }
    el.className = cls; el.innerHTML = '<i></i>' + esc(txt);
  }

  /* ---------- 打卡視窗 ---------- */
  /* 開咗「打卡前要輸入 PIN」：冇 PIN 嘅員工一律打唔到卡，唔會跳過 */
  function openPunch(id) {
    var step = !S.confirmId ? 'act' : (pinOf(id) ? 'pin' : 'nopin');
    modal = { kind: 'punch', id: id, step: step, entry: '', tries: 0, err: '', verified: !S.confirmId };
    renderModal();
  }
  function canPunch() { return modal && modal.kind === 'punch' && modal.verified; }
  function keypad() {
    var k = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', 'B'];
    return '<div class="pad">' + k.map(function (x) {
      var lab = x === 'C' ? '清除' : x === 'B' ? '⌫' : x;
      return '<button data-act="key" data-k="' + x + '"' + (x === 'C' || x === 'B' ? ' class="fn"' : '') + '>' + lab + '</button>';
    }).join('') + '</div>';
  }
  function dots(len, filled) {
    var h = ''; for (var i = 0; i < len; i++) h += '<span class="' + (i < filled ? 'on' : '') + '"></span>';
    return '<div class="dots">' + h + '</div>';
  }
  function renderModal() {
    var box = $('#modal'); if (!box) return;
    if (!modal) { box.innerHTML = ''; box.className = ''; return; }
    box.className = 'overlay';
    var h = '';
    if (modal.kind === 'admin') {
      h = '<div class="sheet"><div class="who">管理</div><p class="sub">輸入管理密碼</p>' +
        dots(S.adminPin.length, modal.entry.length) + '<p class="err">' + esc(modal.err) + '</p>' + keypad() +
        '<button class="ghost wide" data-act="close">取消</button></div>';
    } else {
      var s = staffById(modal.id), name = esc(disp(s));
      if (modal.step === 'pin') {
        h = '<div class="sheet"><div class="who">' + name + '</div><p class="sub">輸入你嘅打卡 PIN<br><small>' + esc(S.pinHint) + '</small></p>' +
          dots(4, modal.entry.length) + '<p class="err">' + esc(modal.err) + '</p>' + keypad() +
          '<button class="ghost wide" data-act="close">取消</button></div>';
      } else if (modal.step === 'nopin') {
        h = '<div class="sheet"><div class="who">' + name + '</div><p class="q">你未有打卡 PIN，暫時打唔到卡。<br>請搵負責人喺「管理 → 員工」或者 Google Sheet「打卡列表」設定。</p>' +
          '<button class="primary big wide" data-act="close">知道</button></div>';
      } else if (modal.step === 'act') {
        var st = statusOf(modal.id);
        var types = S.lunchButtons ? C.ORDER : ['IN', 'OUT'];
        var next = st.next.filter(function (t) { return types.indexOf(t) >= 0 || t === 'OUT'; });
        if (!S.lunchButtons && st.last && st.last.type === 'LOUT') next = ['OUT'];
        h = '<div class="sheet wide"><div class="who">' + name + '</div><p class="sub">今日：' + esc(st.text) + '</p>' +
          '<p class="err">' + esc(modal.err) + '</p>' +
          '<div class="acts' + (types.length === 2 ? ' two' : '') + '">' + types.map(function (t) {
            var rec = next.indexOf(t) >= 0;
            return '<button class="act t-' + t + (rec ? ' rec' : ' dim') + '" data-act="punch" data-t="' + t + '"><b>' +
              TYPES[t].label + '</b>' + (TYPES[t].sub ? '<small>' + TYPES[t].sub + '</small>' : '') + '</button>';
          }).join('') + '</div><button class="ghost wide" data-act="close">取消</button></div>';
      } else if (modal.step === 'confirm') {
        h = '<div class="sheet"><div class="who">' + name + '</div><p class="q">' + esc(modal.question) + '</p>' +
          '<div class="row2"><button class="btn big" data-act="back">返回</button>' +
          '<button class="primary big" data-act="force">確定打「' + TYPES[modal.type].label + '」</button></div></div>';
      } else if (modal.step === 'done') {
        var p = modal.punch;
        h = '<div class="sheet done" data-act="close"><div class="okmark">✓</div><div class="who">' + name + '</div>' +
          '<p class="big">' + TYPES[p.type].label + ' 已記錄</p>' +
          '<p class="sub">' + p.time.slice(0, 5) + '　（計 ' + p.ct + '）</p>' +
          (navigator.onLine ? '' : '<p class="note">而家冇網，記錄已存喺部機，有網會自動上載</p>') +
          '<p class="tap">撳一下返主頁</p></div>';
      }
    }
    box.innerHTML = h;
  }
  function keyIn(k) {
    var expect = modal.kind === 'admin' ? S.adminPin : pinOf(modal.id);
    modal.err = '';
    if (k === 'C') modal.entry = '';
    else if (k === 'B') modal.entry = modal.entry.slice(0, -1);
    else if (modal.entry.length < expect.length) modal.entry += k;
    if (modal.entry.length === expect.length && k !== 'B' && k !== 'C') {
      if (modal.entry === expect) {
        if (modal.kind === 'admin') { modal = null; view = 'admin'; A.tab = 'log'; render(); return; }
        modal.step = 'act'; modal.entry = ''; modal.verified = true;
      } else {
        modal.tries++; modal.entry = '';
        modal.err = modal.kind === 'admin' ? '密碼唔啱' : 'PIN 唔啱，再試一次';
        if (modal.tries >= 3) { var isAdmin = modal.kind === 'admin'; modal = null; toast(isAdmin ? '密碼錯咗三次' : 'PIN 錯咗三次，請搵負責人', 'err'); renderModal(); return; }
      }
    }
    renderModal();
  }
  function tryPunch(type) {
    var st = statusOf(modal.id), last = st.last;
    if (last && last.type === type && Date.now() - last.ts < 120000) {
      modal.err = '啱啱已經打咗「' + TYPES[type].label + '」（' + last.time.slice(0, 5) + '），唔使再打';
      renderModal(); return;
    }
    var expected = st.next.indexOf(type) >= 0;
    if (!S.lunchButtons && type === 'OUT' && last && last.type !== 'OUT') expected = true;
    if (!expected) {
      modal.type = type; modal.step = 'confirm';
      modal.question = last
        ? '你今日最後一下係「' + TYPES[last.type].label + ' ' + last.time.slice(0, 5) + '」。確定要打「' + TYPES[type].label + '」？'
        : '你今日仲未打上班。確定要打「' + TYPES[type].label + '」？';
      renderModal(); return;
    }
    doPunch(type);
  }
  var doneTimer;
  function doPunch(type) {
    var p = addPunch(modal.id, type, new Date(), 'tap', '');
    modal.step = 'done'; modal.punch = p; modal.err = '';
    renderHome(); renderModal();
    clearTimeout(doneTimer);
    doneTimer = setTimeout(function () { if (modal && modal.step === 'done') closeModal(); }, 4000);
  }
  function closeModal() {
    modal = null; renderModal();
    if (reloadPending && view === 'home') location.reload();
  }

  /* ---------- 第一次設定 ---------- */
  function renderSetup() {
    $('#app').innerHTML =
      '<div class="setup"><img class="logo" src="logo.png" alt="Hea Chicken"><h1>打卡 App 第一次設定</h1>' +
      '<label>管理密碼（4–6 位數字，用嚟入「管理」）<input id="pin1" type="password" inputmode="numeric" maxlength="6" autocomplete="off"></label>' +
      '<label>再輸入一次<input id="pin2" type="password" inputmode="numeric" maxlength="6" autocomplete="off"></label>' +
      '<label>部機名稱（例如：店舖 iPad）<input id="dev" value="' + esc(S.device) + '"></label>' +
      '<label>同步網址（Apps Script，可以遲啲先填）<input id="url" value="' + esc(S.syncUrl) + '" placeholder="https://script.google.com/macros/s/…/exec" autocapitalize="off" autocorrect="off"></label>' +
      '<label>金鑰<input id="key" value="' + esc(S.key) + '" autocapitalize="off" autocorrect="off"></label>' +
      '<button class="primary big" data-act="setupdone">完成</button></div>';
  }
  function setupDone() {
    var p1 = $('#pin1').value.trim(), p2 = $('#pin2').value.trim();
    if (!/^\d{4,6}$/.test(p1)) { toast('管理密碼要 4–6 位數字', 'err'); return; }
    if (p1 !== p2) { toast('兩次密碼唔一樣', 'err'); return; }
    S.adminPin = p1; S.device = $('#dev').value.trim();
    S.syncUrl = $('#url').value.trim(); S.key = $('#key').value.trim(); saveS();
    view = 'home'; render();
    if (S.syncUrl && S.key) pullStaff(false);
  }

  /* ---------- 管理 ---------- */
  function renderAdmin() {
    var tabs = [['log', '今日記錄'], ['month', '月結 / 糧單'], ['fix', '補卡'], ['staff', '員工'], ['set', '設定']];
    var body = { log: tabLog, month: tabMonth, fix: tabFix, staff: tabStaff, set: tabSet }[A.tab]();
    $('#app').innerHTML =
      '<header class="top admin"><h1>管理</h1><nav class="tabs">' + tabs.map(function (t) {
        return '<button class="' + (A.tab === t[0] ? 'on' : '') + '" data-act="tab" data-t="' + t[0] + '">' + t[1] + '</button>';
      }).join('') + '</nav><button class="primary" data-act="home">返去打卡</button></header>' +
      '<section class="panel">' + body + '</section>';
  }
  function cell(p) {
    if (!p) return '<span class="mut">—</span>';
    return p.time.slice(0, 5) + (p.src === 'manual' ? '<em>補</em>' : '') + (p.synced ? '' : '<i class="unsync" title="未上載"></i>') +
      '<small>計 ' + p.ct + '</small>';
  }
  function tabLog() {
    var date = A.logDate || today();
    var ids = [];
    live().forEach(function (p) { if (p.date === date && ids.indexOf(p.id) < 0) ids.push(p.id); });
    var order = {}; STAFF.forEach(function (s, i) { order[s.id] = i; });
    ids.sort(function (a, b) { return (order[a] == null ? 999 : order[a]) - (order[b] == null ? 999 : order[b]); });
    var rows = ids.map(function (id) {
      var d = C.daySummary(dayOf(id, date));
      return '<tr><td><b>' + esc(disp(staffById(id) || { id: id })) + '</b></td><td>' + cell(d.inP) + '</td><td>' + cell(d.loP) +
        '</td><td>' + cell(d.liP) + '</td><td>' + cell(d.outP) + '</td><td class="num">' + (d.hours ? hrs(d.hours) : '—') +
        '</td><td>' + (d.issue ? '<span class="badge bad">' + d.issue + '</span>' : '<span class="badge good">齊</span>') +
        '</td><td><button class="btn" data-act="gofix" data-id="' + esc(id) + '" data-date="' + date + '">改 / 補</button></td></tr>';
    }).join('');
    return '<div class="bar"><label>日期 <input type="date" data-set-a="logDate" value="' + date + '"></label>' +
      '<span class="mut">「計」係計糧用嘅時間（只計 00/15/30/45）。<i class="unsync"></i> = 未上載</span></div>' +
      (rows ? '<table><thead><tr><th>員工</th><th>上班</th><th>出去食飯</th><th>食完飯</th><th>下班</th><th>工時</th><th>狀態</th><th></th></tr></thead><tbody>' +
        rows + '</tbody></table>' : '<p class="empty">呢日未有打卡記錄。</p>');
  }
  /* ---------- 月結 / 糧單 ---------- */
  var SM = {};   // Google Sheet 月結快取：ym → { data, at, err, loading }
  function canSheet() { return !!(S.syncUrl && S.key); }
  function loadSheetMonth(ym, force) {
    if (!canSheet()) return;
    var c = SM[ym] || (SM[ym] = {});
    if (c.loading || (c.data && !force)) return;
    if (!navigator.onLine) { c.err = '而家冇網'; return; }
    c.loading = true; c.err = '';
    apiGet('month', 'ym=' + ym).then(function (j) { c.data = j; c.at = Date.now(); })
      .catch(function (e) { c.err = friendly(e); })
      .then(function () {
        c.loading = false;
        if (view === 'admin' && A.tab === 'month' && (A.ym || thisMonth()) === ym) renderAdmin();
      });
  }
  function monthData(ym) {
    var c = SM[ym] || {};
    if (A.src !== 'local' && canSheet() && c.data) return { src: 'sheet', at: c.at, r: C.sheetMonth(c.data, S) };
    return { src: 'local', r: C.localMonth(P, STAFF, ym, S) };
  }
  function srcNote(ym, md) {
    var c = SM[ym] || {};
    if (md.src === 'sheet') return '<span class="badge good">Google Sheet（正式）</span>　包埋所有 iPad 嘅記錄 · ' + ago(md.at) + '載入';
    if (A.src === 'local') return '<span class="badge">本機記錄</span>　只計呢部機打嘅卡';
    if (!canSheet()) return '<span class="badge">本機記錄</span>　未設定同步，只計呢部機打嘅卡';
    if (c.loading) return '<span class="badge">載入緊 Google Sheet…</span>';
    return '<span class="badge bad">Google Sheet 載入唔到' + (c.err ? '：' + esc(c.err) : '') + '</span>　暫時用本機記錄';
  }
  function bonusCell(it) {
    if (!it.pay.bonus) return '<span class="mut">不適用</span>';
    return it.pay.bonusOn ? money(it.pay.bonusPay) : '<span class="mut">未滿 ' + S.bonusDays + ' 日</span>';
  }
  function dayRow(d, id) {
    function t(v, act) { return v ? v + (act && act !== v ? '<small>實際 ' + act + '</small>' : '') : '<span class="mut">—</span>'; }
    return '<tr><td>' + zhShort(d.date) + '</td><td>' + t(d.start, d.startAct) + '</td><td>' + t(d.lout) + '</td><td>' + t(d.lin) +
      '</td><td>' + t(d.end, d.endAct) + '</td><td class="num">' + (d.hours ? hrs(d.hours) : '—') + '</td><td>' +
      (d.issue ? '<span class="badge bad">' + d.issue + '</span>' : '') + '</td><td><button class="btn" data-act="gofix" data-id="' + esc(id) +
      '" data-date="' + d.date + '">改 / 補</button></td></tr>';
  }
  function tabMonth() {
    var ym = A.ym || thisMonth();
    if (A.src !== 'local') loadSheetMonth(ym);
    var md = monthData(ym), list = md.r.list;
    if (A.slip) {
      var one = list.filter(function (x) { return x.staff.id === A.slip; })[0];
      if (one) return slipScreen(one, ym);
      A.slip = '';
    }
    var tot = { d: 0, h: 0, b: 0, bo: 0, ee: 0, n: 0 };
    var rows = list.map(function (it) {
      var id = it.staff.id, open = A.open === id, p = it.pay;
      tot.d += it.nDays; tot.h += it.hours; tot.b += p.base; tot.bo += p.bonusPay; tot.ee += p.eeMpf; tot.n += p.net;
      var head = '<tr class="click' + (open ? ' open' : '') + '" data-act="openrow" data-id="' + esc(id) + '"><td><b>' + esc(disp(it.staff)) +
        '</b><small>' + money(p.rate) + ' / 小時</small></td><td class="num">' + it.nDays + '</td><td class="num">' + hrs(it.hours) +
        '</td><td class="num">' + money(p.base) + '</td><td class="num">' + bonusCell(it) + '</td><td class="num">' + (S.mpf ? money(p.eeMpf) : '—') +
        '</td><td class="num"><b>' + money(p.net) + '</b></td><td>' +
        (it.issues ? '<span class="badge bad">' + it.issues + ' 日未齊</span>' : '<span class="badge good">齊</span>') +
        '</td><td><button class="btn" data-act="slip" data-id="' + esc(id) + '">糧單</button></td></tr>';
      if (!open) return head;
      return head + '<tr class="detail"><td colspan="9"><table class="inner"><thead><tr><th>日期</th><th>上班</th><th>出去食飯</th><th>食完飯</th><th>下班</th><th class="num">工時</th><th></th><th></th></tr></thead><tbody>' +
        it.days.map(function (d) { return dayRow(d, id); }).join('') + '</tbody></table></td></tr>';
    }).join('');
    var unk = md.r.unknown;
    var unknown = unk.length ? '<div class="warn small">「打卡彙總」有 ' + unk.length + ' 行員工編號唔喺員工名單（可能打錯），冇計入：' +
      unk.slice(0, 8).map(function (r) {
        return zhShort(r.date) + ' ' + esc(mask(r.id)) + (r.start ? ' 上班 ' + r.start.slice(0, 5) : '') + (r.end ? ' 下班 ' + r.end.slice(0, 5) : '');
      }).join('；') + (unk.length > 8 ? '…' : '') + '</div>' : '';
    var rule = '工時 = 總工時 + 午餐時數（食飯有糧）。勤工獎只計員工名單有填勤工獎金嘅員工，而且當月要滿 ' + S.bonusDays + ' 日' +
      (S.mpf ? '。強積金 5%，僱員入息少過 $7,100 唔使供' : '') + '。';
    return '<div class="bar"><label>月份 <input type="month" data-set-a="ym" value="' + ym + '"></label>' +
      '<label>來源 <select data-set-a="src"><option value="sheet"' + (A.src !== 'local' ? ' selected' : '') + '>Google Sheet（正式）</option>' +
      '<option value="local"' + (A.src === 'local' ? ' selected' : '') + '>本機記錄</option></select></label>' +
      (A.src !== 'local' && canSheet() ? '<button class="btn" data-act="reloadmonth">重新載入</button>' : '') +
      '<label>發薪日期 <input type="date" data-set-a="payDate" value="' + (A.payDate || today()) + '"></label></div>' +
      '<p class="small">' + srcNote(ym, md) + '</p>' + unknown +
      (rows ? '<table><thead><tr><th>員工</th><th class="num">日數</th><th class="num">工時</th><th class="num">基本薪金</th><th class="num">勤工獎</th>' +
        '<th class="num">僱員強積金</th><th class="num">支薪金額</th><th>打卡</th><th></th></tr></thead><tbody>' + rows +
        '<tr class="total"><td>合計</td><td class="num">' + tot.d + '</td><td class="num">' + hrs(tot.h) + '</td><td class="num">' + money(tot.b) +
        '</td><td class="num">' + money(tot.bo) + '</td><td class="num">' + (S.mpf ? money(tot.ee) : '—') + '</td><td class="num">' + money(tot.n) +
        '</td><td></td><td></td></tr></tbody></table>' +
        '<div class="bar" style="margin-top:14px"><button class="primary" data-act="printall">列印全部糧單</button>' +
        '<button class="btn" data-act="csvsum">匯出總表 CSV</button><button class="btn" data-act="csvdet">匯出每日明細 CSV</button></div>' +
        '<p class="mut small">撳員工睇每日明細。' + rule + '</p>'
        : '<p class="empty">' + ((SM[ym] || {}).loading ? '載入緊…' : '呢個月未有記錄。') + '</p>');
  }
  function slipScreen(it, ym) {
    return '<div class="bar"><button class="btn" data-act="slipback">← 返月結</button>' +
      '<label>發薪日期 <input type="date" data-set-a="payDate" value="' + (A.payDate || today()) + '"></label>' +
      '<button class="primary" data-act="printone" data-id="' + esc(it.staff.id) + '">列印 / 存 PDF</button></div>' +
      (it.issues ? '<div class="warn small">呢個月有 ' + it.issues + ' 日打卡未齊，出糧前最好先補卡。</div>' : '') +
      '<div class="slipwrap">' + slipHtml(it, ym) + '</div>';
  }
  function slipHtml(it, ym) {
    var s = it.staff, p = it.pay, b = C.monthBounds(ym), pay = A.payDate || today();
    function line(label, val, cls) { return '<tr' + (cls ? ' class="' + cls + '"' : '') + '><td>' + label + '</td><td class="r">' + val + '</td></tr>'; }
    var inc = line('總數工作日', it.nDays + ' 日') + line('總數工作時數', hrs(p.hours) + ' 小時') +
      line('基本薪金（' + hk(p.rate) + ' × ' + hrs(p.hours) + ' 小時）', hk(p.base));
    if (p.bonus) inc += line('勤工獎' + (p.bonusOn ? '（' + hk(p.bonus) + ' × ' + hrs(p.hours) + ' 小時）' : '（當月未滿 ' + S.bonusDays + ' 日）'), hk(p.bonusPay));
    if (S.mpf) inc += line('僱主強積金供款（5%）', hk(p.erMpf));
    inc += line('總共', hk(p.total), 'sum');
    var ded = S.mpf
      ? line('僱主強積金供款', hk(p.erMpf)) + line('僱員強積金供款' + (p.eeMpf ? '（5%）' : '（入息少於 HK$7,100，毋須供款）'), hk(p.eeMpf))
      : line('（冇扣除項目）', hk(0));
    var detail = '';
    if (S.slipDetail) {
      detail = '<h4>出勤明細</h4><table class="sd"><thead><tr><th>日期</th><th>上班</th><th>下班</th><th class="r">工時</th></tr></thead><tbody>' +
        it.days.map(function (d) {
          return '<tr><td>' + zhShort(d.date) + '</td><td>' + (d.start || '—') + '</td><td>' + (d.end || '—') + '</td><td class="r">' +
            hrs(d.hours) + (d.issue ? ' ※' : '') + '</td></tr>';
        }).join('') + '</tbody></table>' + (it.issues ? '<p class="fine">※ 當日打卡未齊</p>' : '');
    }
    return '<article class="slip"><header><div class="sb">' + esc(S.brand) + '</div><div class="sc">' + esc(S.company) + '</div>' +
      '<div class="st">糧單 PAYSLIP</div></header>' +
      '<table class="kv"><tr><th>僱員姓名</th><td>' + esc(s.name) + '</td><th>職位</th><td>' + esc(s.position || '') + '</td></tr>' +
      '<tr><th>僱員編號</th><td>' + esc(s.id) + '</td><th>入職日期</th><td>' + esc(s.joinDate || '') + '</td></tr>' +
      '<tr><th>服務期</th><td>' + b.from + ' 至 ' + b.to + '</td><th>發薪日期</th><td>' + pay + '</td></tr></table>' +
      '<h4>薪金結算</h4><table class="mt">' + inc + '</table><h4>扣除項目</h4><table class="mt">' + ded + '</table>' +
      '<div class="net"><span>支薪金額 NET SALARY</span><b>' + hk(p.net) + '</b></div>' +
      '<p class="pm">Payment Mode: ' + esc(S.payMode) + '</p>' + detail +
      '<div class="sign"><span>Signed &amp; Authorised by</span></div>' +
      '<p class="fine">This payslip is deemed accepted and accurate unless the HR/Payroll department is notified of any discrepancy in writing within 7 days of the pay date.</p></article>';
  }
  function printSlips(items, ym) {
    if (!items.length) { toast('冇糧單可以列印', 'err'); return; }
    $('#print').innerHTML = items.map(function (it) { return slipHtml(it, ym); }).join('');
    setTimeout(function () { window.print(); }, 80);
  }
  function printFor(id) {
    var ym = A.ym || thisMonth(), list = monthData(ym).r.list;
    printSlips(id ? list.filter(function (x) { return x.staff.id === id; }) : list, ym);
  }
  function exportCsv(detail) {
    var ym = A.ym || thisMonth(), md = monthData(ym), rows;
    if (!detail) {
      rows = [['月份', '員工', '全名', '日數', '工時', '時薪', '基本薪金', '勤工獎', '僱主強積金', '僱員強積金', '支薪金額', '未齊日數', '來源']];
      md.r.list.forEach(function (it) {
        var p = it.pay;
        rows.push([ym, disp(it.staff), it.staff.name, it.nDays, hrs(it.hours), p.rate, p.base.toFixed(2), p.bonusPay.toFixed(2),
          p.erMpf.toFixed(2), p.eeMpf.toFixed(2), p.net.toFixed(2), it.issues, md.src === 'sheet' ? 'Google Sheet' : '本機']);
      });
    } else {
      rows = [['日期', '員工', '上班', '出去食飯', '食完飯', '下班', '工時', '備註']];
      md.r.list.forEach(function (it) {
        it.days.forEach(function (d) { rows.push([d.date, disp(it.staff), d.start, d.lout, d.lin, d.end, hrs(d.hours), d.issue]); });
      });
    }
    download('打卡' + (detail ? '明細' : '總表') + '_' + ym + '.csv', C.csv(rows), 'text/csv;charset=utf-8');
  }
  function tabFix() {
    var id = A.fixId || (STAFF[0] && STAFF[0].id) || '';
    var date = A.fixDate || today();
    var opts = STAFF.map(function (s) {
      return '<option value="' + esc(s.id) + '"' + (s.id === id ? ' selected' : '') + '>' + esc(disp(s)) + (s.active === false ? '（已隱藏）' : '') + '</option>';
    }).join('');
    var list = P.filter(function (p) { return p.id === id && p.date === date; }).sort(function (a, b) { return a.ts - b.ts; });
    var rows = list.map(function (p) {
      return '<tr class="' + (p.voided ? 'void' : '') + '"><td>' + p.time.slice(0, 5) + '</td><td>' + TYPES[p.type].label + '</td><td>計 ' + p.ct +
        '</td><td>' + (p.src === 'manual' ? '補卡' : '打卡') + (p.note ? '：' + esc(p.note) : '') + '</td><td>' +
        (p.voided ? '已作廢' : (p.synced ? '已上載' : '<i class="unsync"></i>未上載')) + '</td><td>' +
        (p.voided ? '' : '<button class="btn" data-act="void" data-u="' + p.uid + '">作廢</button>') + '</td></tr>';
    }).join('');
    return '<div class="card form"><h2>補卡 / 改時間</h2>' +
      '<label>員工<select data-set-a="fixId">' + opts + '</select></label>' +
      '<label>日期<input type="date" data-set-a="fixDate" value="' + date + '"></label>' +
      '<label>類別<select id="fxType">' + C.ORDER.map(function (t) {
        return '<option value="' + t + '"' + (A.fixType === t ? ' selected' : '') + '>' + TYPES[t].label + (TYPES[t].sub ? '（' + TYPES[t].sub + '）' : '') + '</option>';
      }).join('') + '</select></label>' +
      '<label>時間<input type="time" id="fxTime" step="60"></label>' +
      '<label class="full">原因（必填，例如：打卡表斷網，有相）<input id="fxNote" maxlength="120"></label>' +
      '<button class="primary" data-act="addfix">加入</button></div>' +
      '<h3>' + esc(disp(staffById(id))) + '　' + (date ? zhShort(date) : '') + ' 嘅記錄</h3>' +
      (rows ? '<table><thead><tr><th>時間</th><th>類別</th><th>計糧</th><th>來源</th><th>上載</th><th></th></tr></thead><tbody>' + rows + '</tbody></table>'
        : '<p class="empty">呢日未有記錄。</p>') +
      '<p class="mut small">改錯時間：先將錯嗰下「作廢」，再「加入」啱嘅時間。上班取最早、下班取最遲。</p>';
  }
  function addFix() {
    var id = A.fixId || (STAFF[0] && STAFF[0].id), date = A.fixDate || today();
    var type = $('#fxType').value, time = $('#fxTime').value, note = $('#fxNote').value.trim();
    A.fixType = type;
    if (!id) { toast('未揀員工', 'err'); return; }
    if (!/^\d{2}:\d{2}/.test(time)) { toast('請填時間', 'err'); return; }
    if (!note) { toast('請寫原因', 'err'); return; }
    var a = date.split('-').map(Number), t = time.split(':').map(Number);
    var when = new Date(a[0], a[1] - 1, a[2], t[0], t[1], 0);
    var p = addPunch(id, type, when, 'manual', note);
    toast('已補卡：' + TYPES[type].label + ' ' + p.time.slice(0, 5) + '（計 ' + p.ct + '）');
    renderAdmin();
  }
  function pinCell(s) {
    if (s.pinSrc === 'sheet') return '<span class="badge good">已設定</span>';
    return '<input class="inl pin" data-sp="' + esc(s.id) + '" value="' + esc(s.pin || '') + '" placeholder="未有 PIN" inputmode="numeric" maxlength="4">';
  }
  function tabStaff() {
    var noPin = STAFF.filter(function (s) { return s.active !== false && !pinOf(s.id); }).length;
    var rows = STAFF.map(function (s) {
      return '<tr class="' + (s.active === false ? 'void' : '') + '"><td><input class="inl" data-sd="' + esc(s.id) + '" value="' + esc(s.display) +
        '" placeholder="' + esc(C.shortName(s.name) || s.id) + '"></td><td>' + esc(s.name) +
        (s.left ? '<small>離職：' + esc(s.left) + '</small>' : s.gone ? '<small>已唔喺 Google Sheet</small>' : '') +
        '</td><td>' + esc(mask(s.id)) + '</td><td class="num">' + money(s.rate || 0) + '</td><td class="num">' + (s.bonus ? money(s.bonus) : '<span class="mut">不適用</span>') +
        '</td><td>' + pinCell(s) + '</td><td>' + (s.source === 'local' ? '本機' : 'Sheet') + '</td><td><label class="sw"><input type="checkbox" data-sa="' + esc(s.id) + '"' +
        (s.active === false ? '' : ' checked') + '><span></span></label></td></tr>';
    }).join('');
    return '<div class="bar"><button class="primary" data-act="pullstaff">由 Google Sheet 更新名單</button>' +
      '<span class="mut">上次更新：' + ago(M.staffAt) + '。名單、時薪、勤工獎金、PIN 喺 Google Sheet「打卡列表」改。</span></div>' +
      (noPin ? '<div class="warn small">' + noPin + ' 個員工未有 PIN，而家打唔到卡。請喺「打卡列表」Pin 欄補返，或者喺下面「PIN」欄填 4 位數字。</div>' : '') +
      (rows ? '<table><thead><tr><th>打卡頁顯示名</th><th>全名</th><th>編號</th><th class="num">時薪</th><th class="num">勤工獎金</th><th>PIN</th><th>來源</th><th>顯示</th></tr></thead><tbody>' + rows + '</tbody></table>'
        : '<p class="empty">未有員工。</p>') +
      '<p class="mut small">打卡 PIN = 「打卡列表」Pin 欄（4 位數字）。勤工獎金只計有填嘅員工，當月滿 ' + S.bonusDays + ' 日先有。</p>' +
      '<div class="card form"><h2>臨時加員工（只喺呢部機）</h2>' +
      '<label>員工編號<input id="nsId" autocapitalize="characters" autocorrect="off"></label>' +
      '<label>全名<input id="nsName"></label>' +
      '<label>時薪<input id="nsRate" type="number" inputmode="decimal" step="0.5"></label>' +
      '<label>勤工獎金 / 小時（冇就填 0）<input id="nsBonus" type="number" inputmode="decimal" step="0.5" value="0"></label>' +
      '<label>PIN（4 位數字）<input id="nsPin" inputmode="numeric" maxlength="4"></label>' +
      '<button class="btn" data-act="addstaff">加入</button>' +
      '<p class="mut small full">正式員工請加入 Google Sheet「打卡列表」，再撳「由 Google Sheet 更新名單」。</p></div>';
  }
  function addStaff() {
    var id = $('#nsId').value.trim().toUpperCase(), name = $('#nsName').value.trim(), pin = $('#nsPin').value.trim();
    if (!/^[A-Z0-9]{3,12}$/.test(id)) { toast('員工編號格式唔啱', 'err'); return; }
    if (staffById(id)) { toast('已經有呢個編號', 'err'); return; }
    if (!name) { toast('請填全名', 'err'); return; }
    if (!PIN4.test(pin)) { toast('請填 PIN（4 位數字，例如電話尾 4 位）', 'err'); return; }
    STAFF.push({ id: id, name: name, rate: Number($('#nsRate').value) || 0, bonus: Number($('#nsBonus').value) || 0,
      position: '', display: '', active: true, source: 'local', pin: pin, pinSrc: pin ? 'local' : '' });
    saveStaff(); toast('已加入 ' + name); renderAdmin();
  }
  function syncStatusHtml() {
    var n = pending().length;
    return '<b>' + (n ? n + ' 筆未上載' : '全部已上載') + '</b>　上次同步：' + ago(M.lastSync) +
      (M.lastErr && n ? '<br><span class="errtxt">' + esc(M.lastErr) + '</span>' : '');
  }
  function updateSyncStatus() { var el = $('#syncStatus'); if (el) el.innerHTML = syncStatusHtml(); }
  function tabSet() {
    function sel(key, a, b) {
      return '<select data-set="' + key + '"><option value="down"' + (S[key] === 'down' ? ' selected' : '') + '>' + a +
        '</option><option value="up"' + (S[key] === 'up' ? ' selected' : '') + '>' + b + '</option></select>';
    }
    function sw(key, label) {
      return '<label class="swrow"><span>' + label + '</span><span class="sw"><input type="checkbox" data-set="' + key + '"' +
        (S[key] ? ' checked' : '') + '><span></span></span></label>';
    }
    return '<div class="cols"><div class="card form"><h2>同步去 Google Sheet</h2>' +
      '<label class="full">同步網址（Apps Script）<input data-set="syncUrl" value="' + esc(S.syncUrl) + '" autocapitalize="off" autocorrect="off" placeholder="https://script.google.com/macros/s/…/exec"></label>' +
      '<label class="full">金鑰<input data-set="key" value="' + esc(S.key) + '" autocapitalize="off" autocorrect="off"></label>' +
      '<div class="full status" id="syncStatus">' + syncStatusHtml() + '</div>' +
      '<div class="full btns"><button class="btn" data-act="test">測試連線</button><button class="btn" data-act="syncnow">立即上載</button></div></div>' +
      '<div class="card form"><h2>打卡規則</h2>' +
      '<label>上班時間計法' + sel('roundIn', '向下（10:14 → 10:00）', '向上（10:14 → 10:15）') + '</label>' +
      '<label>下班時間計法' + sel('roundOut', '向下（18:29 → 18:15）', '向上（18:29 → 18:30）') + '</label>' +
      '<label class="full">打卡畫面嘅 PIN 提示<input data-set="pinHint" value="' + esc(S.pinHint) + '"></label>' +
      '<label>勤工獎金：當月最少打卡日數<input type="number" min="1" max="31" data-set="bonusDays" value="' + S.bonusDays + '"></label>' +
      '<p class="mut small full">勤工獎金只計員工名單有填勤工獎金嘅員工。改計法只影響之後嘅打卡。食飯時間有糧，所以工時 = 下班 − 上班。</p>' +
      sw('confirmId', '打卡前要輸入 PIN') + sw('lunchButtons', '顯示食飯打卡掣（只作記錄）') + sw('wake', '保持屏幕常亮') + '</div>' +
      '<div class="card form"><h2>糧單</h2>' +
      '<label>品牌<input data-set="brand" value="' + esc(S.brand) + '"></label>' +
      '<label>公司名稱<input data-set="company" value="' + esc(S.company) + '"></label>' +
      '<label class="full">Payment Mode<input data-set="payMode" value="' + esc(S.payMode) + '"></label>' +
      sw('mpf', '計強積金（僱主 5%；僱員入息滿 $7,100 扣 5%）') + sw('slipDetail', '糧單附每日出勤明細') + '</div>' +
      '<div class="card form"><h2>部機</h2>' +
      '<label class="full">部機名稱<input data-set="device" value="' + esc(S.device) + '"></label>' +
      '<label>新管理密碼<input id="np1" type="password" inputmode="numeric" maxlength="6"></label>' +
      '<label>再輸入一次<input id="np2" type="password" inputmode="numeric" maxlength="6"></label>' +
      '<div class="full btns"><button class="btn" data-act="setpin">更改管理密碼</button></div>' +
      '<div class="full btns"><button class="btn" data-act="backup">匯出備份</button>' +
      '<label class="btn file">匯入備份<input type="file" accept="application/json,.json" data-act="restore"></label></div>' +
      '<p class="mut small full">v' + VERSION + ' · 本機記錄 ' + P.length + ' 筆</p></div></div>';
  }
  function testConn() {
    if (!S.syncUrl || !S.key) { toast('請先填同步網址同金鑰', 'err'); return; }
    toast('測試緊…');
    apiGet('ping').then(function () {
      var s = Math.round(Math.abs(M.skew) / 1000);
      toast('連線正常' + (s > 60 ? '（部機時間差咗 ' + Math.round(s / 60) + ' 分鐘！）' : ''));
      renderAdmin();
    }).catch(function (e) { toast('連唔到：' + friendly(e), 'err'); });
  }
  function setPin() {
    var a = $('#np1').value.trim(), b = $('#np2').value.trim();
    if (!/^\d{4,6}$/.test(a)) { toast('密碼要 4–6 位數字', 'err'); return; }
    if (a !== b) { toast('兩次密碼唔一樣', 'err'); return; }
    S.adminPin = a; saveS(); toast('管理密碼已更改'); renderAdmin();
  }
  function backup() {
    var safe = Object.assign({}, S); delete safe.adminPin; delete safe.key;
    var data = { app: 'hea-punch', version: VERSION, exportedAt: new Date().toISOString(), settings: safe, staff: STAFF, punches: P };
    download('打卡備份_' + today() + '.json', JSON.stringify(data), 'application/json');
  }
  function restore(file) {
    var r = new FileReader();
    r.onload = function () {
      try {
        var d = JSON.parse(r.result);
        if (d.app !== 'hea-punch') throw new Error('唔係打卡備份檔');
        var byUid = {}; P.forEach(function (p, i) { byUid[p.uid] = i; });
        var added = 0;
        (d.punches || []).forEach(function (p) {
          if (byUid[p.uid] == null) { P.push(p); added++; }
          else if ((p.rev || 1) > (P[byUid[p.uid]].rev || 1)) P[byUid[p.uid]] = p;
        });
        (d.staff || []).forEach(function (s) { if (!staffById(s.id)) STAFF.push(s); });
        saveP(); saveStaff(); toast('已匯入 ' + added + ' 筆新記錄'); scheduleSync(); renderAdmin();
      } catch (e) { toast('匯入失敗：' + e.message, 'err'); }
    };
    r.readAsText(file);
  }

  /* ---------- 事件 ---------- */
  document.addEventListener('click', function (e) {
    lastAct = Date.now();
    var b = e.target.closest('[data-act]'); if (!b || b.tagName === 'INPUT') return;
    var act = b.getAttribute('data-act');
    switch (act) {
      case 'pick': openPunch(b.getAttribute('data-id')); break;
      case 'key': if (modal && (modal.kind === 'admin' || modal.step === 'pin')) keyIn(b.getAttribute('data-k')); break;
      case 'punch': if (canPunch() && modal.step === 'act') tryPunch(b.getAttribute('data-t')); break;
      case 'force': if (canPunch() && modal.step === 'confirm') doPunch(modal.type); break;
      case 'back': if (canPunch()) { modal.step = 'act'; renderModal(); } break;
      case 'close': closeModal(); break;
      case 'admin': modal = { kind: 'admin', entry: '', tries: 0, err: '' }; renderModal(); break;
      case 'home': view = 'home'; render(); if (reloadPending) location.reload(); break;
      case 'tab': A.tab = b.getAttribute('data-t'); A.slip = ''; renderAdmin(); window.scrollTo(0, 0); break;
      case 'openrow': A.open = A.open === b.getAttribute('data-id') ? '' : b.getAttribute('data-id'); renderAdmin(); break;
      case 'gofix': A.fixId = b.getAttribute('data-id'); A.fixDate = b.getAttribute('data-date'); A.tab = 'fix'; renderAdmin(); window.scrollTo(0, 0); break;
      case 'addfix': addFix(); break;
      case 'void':
        if (confirm('確定作廢呢一下打卡？')) { voidPunch(b.getAttribute('data-u')); toast('已作廢'); renderAdmin(); }
        break;
      case 'csvsum': exportCsv(false); break;
      case 'csvdet': exportCsv(true); break;
      case 'slip': A.slip = b.getAttribute('data-id'); renderAdmin(); window.scrollTo(0, 0); break;
      case 'slipback': A.slip = ''; renderAdmin(); break;
      case 'printone': printFor(b.getAttribute('data-id')); break;
      case 'printall': printFor(''); break;
      case 'reloadmonth': loadSheetMonth(A.ym || thisMonth(), true); renderAdmin(); break;
      case 'pullstaff': pullStaff(false); break;
      case 'addstaff': addStaff(); break;
      case 'syncnow':
        if (!S.syncUrl || !S.key) toast('未設定同步：去「管理 → 設定」填網址同金鑰', 'err');
        else if (!navigator.onLine) toast('而家冇網，有網會自動上載', 'err');
        else if (!pending().length) toast('全部已上載');
        else { M.lastErr = ''; sync(); }
        break;
      case 'test': testConn(); break;
      case 'setpin': setPin(); break;
      case 'backup': backup(); break;
      case 'setupdone': setupDone(); break;
    }
  });
  document.addEventListener('change', function (e) {
    lastAct = Date.now();
    var t = e.target;
    if (t.hasAttribute('data-set')) {
      var k = t.getAttribute('data-set');
      if (t.type === 'checkbox') S[k] = t.checked;
      else if (t.type === 'number') S[k] = Math.max(1, Number(t.value) || DEF[k]);
      else S[k] = t.value.trim();
      saveS();
      if (k === 'wake') applyWake();
      if (k === 'syncUrl' || k === 'key') { M.lastErr = ''; saveM(); }
      toast('已儲存');
    } else if (t.hasAttribute('data-set-a')) {
      A[t.getAttribute('data-set-a')] = t.value; A.open = ''; renderAdmin();
    } else if (t.hasAttribute('data-sd')) {
      var s = staffById(t.getAttribute('data-sd')); if (s) { s.display = t.value.trim(); saveStaff(); toast('已儲存'); }
    } else if (t.hasAttribute('data-sp')) {
      var s3 = staffById(t.getAttribute('data-sp')), v = t.value.trim();
      if (s3) {
        if (v && !PIN4.test(v)) { toast('PIN 要 4 位數字', 'err'); t.value = s3.pin || ''; return; }
        s3.pin = v; s3.pinSrc = v ? 'local' : ''; saveStaff(); toast(v ? '已設定 PIN' : '已清除 PIN');
      }
    } else if (t.hasAttribute('data-sa')) {
      var s2 = staffById(t.getAttribute('data-sa')); if (s2) { s2.active = t.checked; saveStaff(); renderAdmin(); }
    } else if (t.getAttribute('data-act') === 'restore' && t.files && t.files[0]) {
      restore(t.files[0]);
    }
  });
  ['pointerdown', 'keydown'].forEach(function (ev) { document.addEventListener(ev, function () { lastAct = Date.now(); }, true); });

  function idleCheck() {
    var idle = Date.now() - lastAct;
    if (modal && modal.step !== 'done' && idle > 45000) closeModal();
    if (view === 'admin' && idle > 180000) { view = 'home'; render(); if (reloadPending) location.reload(); }
  }

  /* ---------- 屏幕常亮 ---------- */
  var wakeLock = null;
  function applyWake() {
    if (!('wakeLock' in navigator)) return;
    if (S.wake && document.visibilityState === 'visible') {
      if (!wakeLock) navigator.wakeLock.request('screen').then(function (l) {
        wakeLock = l; l.addEventListener('release', function () { wakeLock = null; });
      }).catch(function () {});
    } else if (wakeLock) { wakeLock.release().catch(function () {}); wakeLock = null; }
  }

  /* ---------- 開機 ---------- */
  function boot() {
    prune();
    if ('serviceWorker' in navigator) {
      var had = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.register('sw.js').catch(function () {});
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (!had) return;
        if (view === 'home' && !modal) location.reload(); else reloadPending = true;
      });
    }
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
    view = S.adminPin ? 'home' : 'setup';
    render();
    setInterval(tick, 1000);
    setInterval(sync, 60000);
    setInterval(idleCheck, 5000);
    window.addEventListener('online', function () { renderPill(); sync(); });
    window.addEventListener('offline', renderPill);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') { sync(); applyWake(); if (view === 'home' && !modal) renderHome(); }
    });
    sync();
    if (S.syncUrl && S.key && navigator.onLine) pullStaff(true);   // 每次開都更新名單同 PIN
    applyWake();
  }
  boot();
})();
