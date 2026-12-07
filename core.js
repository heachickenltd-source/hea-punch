/* Hea 打卡 — 計算邏輯（無畫面，可以獨立測試） */
(function (root) {
  'use strict';

  var TYPES = {
    IN:   { label: '上班',       sheet: '上班',      sub: '' },
    LOUT: { label: '出去食飯',   sheet: 'Lunch OUT', sub: 'Lunch OUT' },
    LIN:  { label: '食完飯返嚟', sheet: 'Lunch IN',  sub: 'Lunch IN' },
    OUT:  { label: '下班',       sheet: '下班',      sub: '' }
  };
  var ORDER = ['IN', 'LOUT', 'LIN', 'OUT'];

  function pad(n) { return String(n).padStart(2, '0'); }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function hms(d) { return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); }
  function ctMin(ct) { var a = ct.split(':'); return Number(a[0]) * 60 + Number(a[1]); }

  /* 打卡時間只計 00 / 15 / 30 / 45。
     down：10:14 → 10:00（預設）；up：10:14 → 10:15。秒數唔計。 */
  function roundTime(time, mode) {
    var a = time.split(':');
    var t = Number(a[0]) * 60 + Number(a[1]);
    var q = Math.floor(t / 15) * 15;
    if (mode === 'up' && t % 15) q += 15;
    if (q > 23 * 60 + 45) q = 23 * 60 + 45;
    return pad(Math.floor(q / 60)) + ':' + pad(q % 60);
  }
  function roundModeFor(type, cfg) {
    if (type === 'IN') return cfg.roundIn || 'down';
    if (type === 'OUT') return cfg.roundOut || 'down';
    return 'down';
  }

  /* 一個人一日嘅結算。punches：同一人、同一日、未作廢。
     上班取最早、下班取最遲；食飯時間有糧，所以工時 = 下班(計) − 上班(計)。 */
  function daySummary(punches) {
    function by(t) { return punches.filter(function (p) { return p.type === t; }); }
    function minP(a) { return a.reduce(function (x, y) { return x && x.ct <= y.ct ? x : y; }, null); }
    function maxP(a) { return a.reduce(function (x, y) { return x && x.ct >= y.ct ? x : y; }, null); }
    var inP = minP(by('IN')), outP = maxP(by('OUT'));
    var loP = minP(by('LOUT')), liP = maxP(by('LIN'));
    var hours = 0, issue = '';
    if (inP && outP) {
      var mins = ctMin(outP.ct) - ctMin(inP.ct);
      if (mins > 0) hours = mins / 60; else issue = '下班早過上班';
    } else if (punches.length) {
      issue = inP ? '欠下班卡' : '欠上班卡';
    }
    return { inP: inP, outP: outP, loP: loP, liP: liP, hours: hours, issue: issue };
  }

  /* 月結：同 Google Sheet「員工薪金結算」一樣，當月有打卡嘅日數 ≥ bonusDays 先有勤工獎金。 */
  function monthReport(punches, staff, ym, cfg) {
    var live = punches.filter(function (p) { return !p.voided && p.date.slice(0, 7) === ym; });
    var ids = [];
    live.forEach(function (p) { if (ids.indexOf(p.id) < 0) ids.push(p.id); });
    var order = {};
    staff.forEach(function (s, i) { order[s.id] = i; });
    ids.sort(function (a, b) {
      var oa = a in order ? order[a] : 999, ob = b in order ? order[b] : 999;
      return oa - ob || a.localeCompare(b);
    });
    var need = Number(cfg.bonusDays) || 8;
    return ids.map(function (id) {
      var s = staff.filter(function (x) { return x.id === id; })[0] || { id: id, name: id, rate: 0, bonus: 0 };
      var mine = live.filter(function (p) { return p.id === id; });
      var dates = [];
      mine.forEach(function (p) { if (dates.indexOf(p.date) < 0) dates.push(p.date); });
      dates.sort();
      var days = dates.map(function (date) {
        var d = daySummary(mine.filter(function (p) { return p.date === date; }));
        d.date = date;
        return d;
      });
      var hours = days.reduce(function (a, d) { return a + d.hours; }, 0);
      var bonusOn = (Number(s.bonus) || 0) > 0 && days.length >= need;
      var rate = (Number(s.rate) || 0) + (bonusOn ? Number(s.bonus) : 0);
      return {
        staff: s, days: days, nDays: days.length, hours: hours, bonusOn: bonusOn, rate: rate,
        pay: Math.round(hours * rate * 100) / 100,
        issues: days.filter(function (d) { return d.issue; }).length
      };
    });
  }

  /* 打卡掣建議：根據今日最後一下 */
  function statusOf(todayPunches) {
    var ps = todayPunches.slice().sort(function (a, b) { return a.ts - b.ts; });
    var last = ps[ps.length - 1];
    if (!last) return { st: 'none', text: '未打卡', next: ['IN'], last: null };
    var t = last.time.slice(0, 5);
    var map = {
      IN:   { st: 'work',  text: '上班 ' + t,          next: ['LOUT', 'OUT'] },
      LOUT: { st: 'lunch', text: '食緊飯 · ' + t + ' 出去', next: ['LIN'] },
      LIN:  { st: 'work',  text: '食完飯 ' + t,        next: ['OUT'] },
      OUT:  { st: 'off',   text: '已放工 ' + t,        next: [] }
    };
    var r = map[last.type];
    return { st: r.st, text: r.text, next: r.next, last: last };
  }

  function round2(n) { return Math.round((Number(n) || 0) * 100 + 1e-7) / 100; }

  /* 糧單計法（跟 Google Sheet「員工糧單」）：
     基本薪金 = 時數 × 時薪；勤工獎 = 時數 × 勤工獎金（當月 ≥ bonusDays 日）
     僱主強積金 = 收入 × 5%；僱員強積金 = 收入 ≥ $7,100 先扣 5%；有關入息上限 $30,000
     總共 = 收入 + 僱主強積金；支薪金額 = 總共 − 僱主強積金 − 僱員強積金 */
  function payCalc(hours, nDays, rate, bonus, cfg) {
    hours = round2(hours); rate = Number(rate) || 0; bonus = Number(bonus) || 0;
    var bonusOn = bonus > 0 && nDays >= (Number(cfg.bonusDays) || 8);
    var base = round2(hours * rate), bonusPay = bonusOn ? round2(hours * bonus) : 0;
    var income = round2(base + bonusPay);
    var mpfOn = cfg.mpf !== false, rel = Math.min(income, 30000);
    var erMpf = mpfOn ? round2(rel * 0.05) : 0;
    var eeMpf = mpfOn && income >= 7100 ? round2(rel * 0.05) : 0;
    return { hours: hours, bonusOn: bonusOn, rate: rate, bonus: bonus, base: base, bonusPay: bonusPay, income: income,
      erMpf: erMpf, eeMpf: eeMpf, total: round2(income + erMpf), net: round2(income - eeMpf) };
  }

  function hm(t) { return t ? String(t).slice(0, 5) : ''; }
  function byDate(a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; }

  /* Google Sheet 月結（後台 action=month）→ 每人：每日明細 + 糧單數字 */
  function sheetMonth(data, cfg) {
    var staff = data.staff || [], rows = data.rows || [], known = {}, by = {}, unknown = [];
    staff.forEach(function (s) { known[s.id] = s; });
    rows.forEach(function (r) {
      if (!known[r.id]) { unknown.push(r); return; }
      (by[r.id] = by[r.id] || []).push(r);
    });
    var list = staff.filter(function (s) { return by[s.id]; }).map(function (s) {
      var days = by[s.id].slice().sort(byDate).map(function (r) {
        var issue = !r.start && !r.end ? '冇上下班卡' : !r.start ? '欠上班卡' : !r.end ? '欠下班卡' : '';
        return { date: r.date, start: hm(r.start), lout: hm(r.lout), lin: hm(r.lin), end: hm(r.end),
          hours: round2((Number(r.total) || 0) + (Number(r.lunch) || 0)), issue: issue };
      });
      return monthItem(s, days, cfg);
    });
    return { list: list, unknown: unknown.sort(byDate) };
  }

  /* 本機記錄月結（冇網時用） */
  function localMonth(punches, staff, ym, cfg) {
    var list = monthReport(punches, staff, ym, cfg).map(function (r) {
      var days = r.days.map(function (d) {
        return { date: d.date, start: d.inP ? d.inP.ct : '', startAct: d.inP ? hm(d.inP.time) : '',
          lout: d.loP ? hm(d.loP.time) : '', lin: d.liP ? hm(d.liP.time) : '',
          end: d.outP ? d.outP.ct : '', endAct: d.outP ? hm(d.outP.time) : '', hours: round2(d.hours), issue: d.issue };
      });
      return monthItem(r.staff, days, cfg);
    });
    return { list: list, unknown: [] };
  }

  function monthItem(s, days, cfg) {
    var hours = round2(days.reduce(function (a, d) { return a + d.hours; }, 0));
    return { staff: s, days: days, nDays: days.length, hours: hours,
      issues: days.filter(function (d) { return d.issue; }).length,
      pay: payCalc(hours, days.length, s.rate, s.bonus, cfg) };
  }

  function monthBounds(ym) {
    var a = ym.split('-').map(Number), last = new Date(a[0], a[1], 0).getDate();
    return { from: ym + '-01', to: ym + '-' + pad(last) };
  }

  function csv(rows) {
    return '﻿' + rows.map(function (r) {
      return r.map(function (c) {
        var s = c == null ? '' : String(c);
        return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }).join(',');
    }).join('\r\n');
  }

  /* "LEE Wai Yin, Peggy" → "Peggy"；冇逗號就用全名 */
  function shortName(n) {
    n = String(n || '').trim();
    if (n.indexOf(',') >= 0) return n.split(',').pop().trim();
    return n;
  }

  root.HeaCore = {
    TYPES: TYPES, ORDER: ORDER, pad: pad, ymd: ymd, hms: hms, ctMin: ctMin,
    roundTime: roundTime, roundModeFor: roundModeFor, daySummary: daySummary,
    monthReport: monthReport, statusOf: statusOf, csv: csv, shortName: shortName,
    round2: round2, payCalc: payCalc, sheetMonth: sheetMonth, localMonth: localMonth, monthBounds: monthBounds
  };
})(typeof window !== 'undefined' ? window : this);
