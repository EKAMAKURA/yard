/* 横浜ベイの逃走者: 進行の再生（純粋な計算。仕様 docs/01_spec.md §2〜§4・§9）
 * 全端末が同じ meta と記録から同じ状態を出す。端末の時刻・presence は見ない。
 * 怪盗の居場所は封（seal）だけが記録にあり、秘密（secret）が届いたときに全部を開けて検算する（§3・§9.1）。
 * ブラウザでは window.YYE、Node では module.exports。 */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const Y = isNode ? require('./rules.js') : root.YYR;
  const C = Y.CONFIG;

  const ENGINE_VER = 3; // 2: 考える時間を各10秒のばした / 3: 時間制限なし（meta.untimed）（2026-12-01）
  const KINDS = ['start', 'move', 'caught', 'stuck', 'end', 'to', 'lost'];
  const SECRET_KINDS = ['caught', 'stuck', 'end'];

  /** meta が正しくなければ理由（§9.5） */
  function badMeta(meta, G) {
    if (!meta || typeof meta !== 'object') return 'meta';
    const ps = Array.from(meta.players || []), n = ps.length;
    if (n < C.minPlayers || n > C.maxPlayers || new Set(ps).size !== n || !ps.every((p) => typeof p === 'string' && p)) return '参加者';
    if (!ps.includes(meta.thief)) return '怪盗';
    const dets = ps.filter((p) => p !== meta.thief);
    const ds = meta.dstart || {};
    if (Object.keys(ds).length !== dets.length || !dets.every((p) => G.byId[ds[p]])) return 'はじめの場所';
    if (new Set(dets.map((p) => ds[p])).size !== dets.length) return 'はじめの場所';
    if (typeof meta.hints !== 'boolean') return 'ヒント';
    if (typeof meta.createdAt !== 'number') return '時刻';
    return null;
  }

  /** 人ごとの版 {v0:{…,t}, …} → [{n, …}] */
  function versions(obj) {
    const out = [];
    if (!obj || typeof obj !== 'object') return out;
    for (const k of Object.keys(obj)) { const m = /^v(\d{1,2})$/.exec(k), x = obj[k]; if (m && x && typeof x.t === 'number') out.push(Object.assign({ n: Number(m[1]) }, x)); }
    return out;
  }
  const arr = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.keys(v).filter((k) => /^\d+$/.test(k)).sort((a, b) => a - b).map((k) => v[k]) : null);

  /**
   * 記録から状態を出す。rec = { log: [a0, a1, …], picks: {t: {pid: {vN: {to, t}}}} }、G = YYR.buildMap(地図)
   * 主な戻り値: phase 'start'|'thief'|'det'|'open'|'final'、t（ターン）、start、limit、deadline、mark、stopped、
   *   players、thief、dets、names、cfg {turns, doubles, reveals}、pos {pid: 場所}（探偵）、poss（ヒントの候補）、
   *   trail [{t, tk[], at?}]（怪盗の足あと）、doublesLeft、picks（det の場面: {pid: {to, status}}）、result（final）
   */
  function replay(meta, rec, G) {
    rec = rec || {};
    const log = rec.log || [], pickRec = rec.picks || {};
    const st = {
      phase: 'start', t: 0, start: meta && meta.createdAt, limit: meta && meta.untimed === true ? Infinity : C.limit.start, stopped: null, untimed: !!(meta && meta.untimed === true),
      players: [], thief: null, dets: [], names: Object.assign({}, (meta && meta.names) || {}),
      cfg: null, pos: {}, poss: [], trail: [], doublesLeft: 0, picks: {}, result: null, seals: [], hist: [],
    };
    const bad = badMeta(meta, G);
    if (bad) { st.stopped = bad; return finish(st); }
    st.players = meta.players.slice(); st.thief = meta.thief; st.dets = st.players.filter((p) => p !== meta.thief);
    st.cfg = Y.settingsFor(st.dets.length);
    st.doublesLeft = st.cfg.doubles;
    for (const p of st.dets) st.pos[p] = meta.dstart[p];
    st.hist[0] = Object.assign({}, st.pos); // hist[t] = ターン t の探偵の移動の後の位置（0 ははじめ）
    const detSpots = () => st.dets.map((p) => st.pos[p]);
    st.poss = G.ids.filter((i) => !detSpots().includes(i));

    // 時間制限なし（U7）: 人が考える場面は締め切りなし（Infinity）。to・lost は書かれても効かない
    const lim = (k) => (st.untimed && (k === 'start' || k === 'thief' || k === 'det') ? Infinity : C.limit[k]);
    const begin = (phase, t, limit) => { st.phase = phase; st.start = t; st.limit = limit; st.picks = {}; };
    const end = (result, t) => { st.result = result; st.phase = 'final'; st.start = t; st.limit = null; };
    const isReveal = (t) => st.cfg.reveals.includes(t);
    const thiefOk = (a) => a.p === st.thief && a.t >= st.start && a.t < st.start + st.limit + C.limit.lostGrace;

    // ---- 探偵の選び（§9.2） ----
    const pickList = (t) => {
      const out = [];
      const byP = pickRec[t] || {};
      for (const p of st.dets) for (const v of versions(byP[p])) out.push(Object.assign({ p }, v));
      return out.sort((a, b) => a.t - b.t || (a.p < b.p ? -1 : a.p > b.p ? 1 : 0) || a.n - b.n);
    };
    /** 受理を処理する。{acc{pid:行き先}, first{pid:t}, close: 早締めの時刻 or null, status{pid}} */
    const evalPicks = () => {
      const before = Object.assign({}, st.pos), acc = {}, first = {}, status = {};
      let close = null;
      for (const v of pickList(st.t)) {
        if (v.t < st.start || v.t >= st.start + st.limit) continue;
        const to = v.to;
        let ok = false;
        if (to === 'stay') ok = true;
        else if (typeof to === 'string' && G.byId[to] && G.det[before[v.p]].includes(to)) {
          const othersAcc = st.dets.filter((q) => q !== v.p && q in acc).map((q) => acc[q]);
          const othersBefore = st.dets.filter((q) => q !== v.p).map((q) => before[q]);
          ok = !othersAcc.includes(to) && !othersBefore.includes(to);
        }
        if (!ok) { status[v.p] = 'taken'; continue; }
        acc[v.p] = to === 'stay' ? before[v.p] : to;
        status[v.p] = 'ok';
        if (!(v.p in first)) first[v.p] = v.t;
        if (st.dets.every((q) => q in first)) { close = v.t; break; }
      }
      return { acc, first, close, status };
    };
    const closeDet = (t, ev) => {
      for (const p of st.dets) if (p in ev.acc) st.pos[p] = ev.acc[p];
      st.hist[st.t] = Object.assign({}, st.pos);
      st.poss = st.poss.filter((i) => !detSpots().includes(i));
      if (!st.poss.length) { end({ winner: 'det', why: 'noneLeft', t: st.t, verified: false }, t); return; }
      if (st.t >= st.cfg.turns) begin('open', t, lim('open'));
      else { st.t += 1; begin('thief', t, lim('thief')); }
    };

    // ---- 怪盗の記録 ----
    const validMove = (a) => {
      const tk = arr(a.tk), seals = arr(a.seals);
      if (!tk || !seals || !(tk.length === 1 || tk.length === 2) || seals.length !== tk.length) return null;
      if (!tk.every((x) => Y.TICKETS.includes(x)) || !seals.every((x) => Y.isHex(x, 64))) return null;
      if (tk.length === 2 && st.doublesLeft <= 0) return null;
      const rev = isReveal(st.t);
      if (rev !== (a.at != null || a.salt != null)) return null;
      const block = detSpots();
      let poss = st.poss;
      for (const x of tk) poss = Y.stepPoss(G, poss, x, block);
      if (rev) {
        if (!G.byId[a.at] || !Y.isHex(a.salt, 64) || Y.sealOf(a.salt, a.at) !== seals[seals.length - 1] || !poss.includes(a.at)) return null;
        poss = [a.at];
      }
      return { tk, seals, poss, at: rev ? a.at : null };
    };
    const applyMove = (m, t) => {
      m.seals.forEach((s, n) => st.seals.push({ t: st.t, n, seal: s, tk: m.tk[n] }));
      st.trail.push(m.at ? { t: st.t, tk: m.tk, at: m.at } : { t: st.t, tk: m.tk });
      if (m.tk.length === 2) st.doublesLeft -= 1;
      st.poss = m.poss;
      if (!st.poss.length) { end({ winner: 'det', why: 'noneLeft', t: st.t, verified: false }, t); return; }
      begin('det', t, lim('det') + (isReveal(st.t) ? C.limit.revealShow : 0));
    };
    /** 秘密で全部の封を開けて検算する（§9.1）。kind: 'caught'|'stuck'|'end' */
    const verify = (secret, kind) => {
      const route = [];
      const foul = (t, why) => ({ winner: 'det', why: 'foul', foul: why, t, verified: true, route });
      const open = (t, n, seal) => Y.openSeal(G, Y.saltOf(secret, t, n), seal);
      const s0 = st.seals[0];
      const p0 = s0 ? open(0, 0, s0.seal) : null;
      if (!p0) return foul(0, '封が開かない');
      route.push({ t: 0, at: p0 });
      if (Object.values(st.hist[0]).includes(p0)) return foul(0, 'はじめの場所に探偵がいた');
      let cur = p0;
      const turns = Array.from(new Set(st.seals.slice(1).map((s) => s.t)));
      for (const t of turns) {
        const before = Object.values(st.hist[t - 1] || {});
        for (const s of st.seals.filter((x) => x.t === t)) {
          const nx = open(s.t, s.n, s.seal);
          if (!nx) return foul(t, '封が開かない');
          if (!G.thief[cur][s.tk].includes(nx)) return foul(t, 'その乗り物では行けない場所');
          if (before.includes(nx)) return foul(t, '探偵のいる場所に入った');
          cur = nx; route.push({ t, tk: s.tk, at: nx });
        }
        const tr = st.trail.find((x) => x.t === t);
        if (tr && tr.at && tr.at !== cur) return foul(t, '公開の場所が違う');
        const after = st.hist[t];
        if (after) {
          const by = st.dets.find((p) => after[p] === cur);
          if (by) return { winner: 'det', why: 'caught', t, by, at: cur, verified: true, route };
        }
      }
      if (kind === 'stuck') {
        if (Y.thiefMoves(G, cur, detSpots()).length) return foul(st.t, '動けるのに動けないと言った');
        return { winner: 'det', why: 'stuck', t: st.t, at: cur, verified: true, route };
      }
      if (kind === 'caught') return foul(st.t, 'つかまっていないのに申告した');
      if (st.phase === 'open') return { winner: 'thief', why: 'escaped', t: st.cfg.turns, at: cur, verified: true, route };
      return foul(st.t, '終わる前に開けた');
    };

    /** 秘密がはじめの封を開けられるか（開けられない秘密の記録は形の誤りとして無視。なりすまし・秘密を失った端末の対策。§9.1） */
    const secretOk = (secret) => Y.isHex(secret, 32) && st.seals.length > 0 && Y.openSeal(G, Y.saltOf(secret, 0, 0), st.seals[0].seal) != null;
    /** 時刻 t までに、記録（選び）だけで締まる場面を進める */
    const settle = (t) => {
      for (let g = 0; g < 3 && st.phase === 'det'; g++) {
        const ev = evalPicks();
        if (ev.close == null || ev.close > t) return;
        closeDet(ev.close, ev);
      }
    };

    for (const a of log) {
      if (!a || typeof a !== 'object' || typeof a.t !== 'number' || !KINDS.includes(a.k)) continue;
      settle(a.t);
      const m = markOf(st);
      if (st.phase === 'final') {
        // 候補が空で終わったあと、または U5 のあと: 怪盗の秘密が届けば検算で中身（だれが・どこで・逃げ道）を補う
        if (SECRET_KINDS.includes(a.k) && a.p === st.thief && st.result && st.result.winner === 'det' && !st.result.verified && secretOk(a.secret)) {
          const v = verify(a.secret, a.k === 'end' ? 'caught' : a.k);
          if (v.winner === 'det') st.result = Object.assign(v, { why: v.why === 'foul' && st.result.why === 'noneLeft' ? 'foul' : v.why });
        }
        continue;
      }
      if (a.f !== m) continue;
      if (a.k === 'to') {
        if (st.phase === 'det' && a.t >= st.start + st.limit) closeDet(a.t, evalPicks());
        continue;
      }
      if (a.k === 'lost') {
        if ((st.phase === 'start' || st.phase === 'thief' || st.phase === 'open') && a.t >= st.start + st.limit + C.limit.lostGrace) {
          if (st.phase === 'start') end({ winner: null, why: 'aborted', t: 0, verified: false }, a.t);
          else end({ winner: 'det', why: 'lost', t: st.t, verified: false }, a.t); // U5
        }
        continue;
      }
      if (!thiefOk(a)) continue; // 怪盗の記録は怪盗だけ・受付時間のうち（観戦者・探偵の記録は無視）
      if (st.phase === 'start' && a.k === 'start') {
        if (!Y.isHex(a.seal, 64)) continue;
        st.seals.push({ t: 0, n: 0, seal: a.seal });
        st.t = 1; begin('thief', a.t, lim('thief'));
      } else if (st.phase === 'thief' && a.k === 'move') {
        const mv = validMove(a);
        if (mv) applyMove(mv, a.t);
      } else if ((st.phase === 'thief' && (a.k === 'caught' || a.k === 'stuck')) || (st.phase === 'open' && (a.k === 'end' || a.k === 'caught'))) {
        if (!secretOk(a.secret)) continue;
        end(verify(a.secret, a.k), a.t);
      }
    }
    settle(Infinity);
    if (st.phase === 'det') { const ev = evalPicks(); for (const p of st.dets) st.picks[p] = { to: p in ev.acc ? ev.acc[p] : null, status: ev.status[p] || null }; }
    return finish(st);
  }

  function markOf(st) {
    if (st.phase === 'thief' || st.phase === 'det') return st.phase + ':' + st.t;
    return st.phase;
  }
  function finish(st) {
    st.mark = markOf(st);
    st.deadline = !st.stopped && st.limit != null && Number.isFinite(st.limit) ? st.start + st.limit : null;
    if (st.limit === Infinity) st.limit = null;
    return st;
  }

  // ---- 怪盗の端末で使う（再生には入れない） ----
  /** 秘密と封から、怪盗のいまの場所 */
  function thiefPos(G, st, secret) {
    let cur = null;
    for (const s of st.seals) cur = Y.openSeal(G, Y.saltOf(secret, s.t, s.n), s.seal) || cur;
    return cur;
  }
  /** 怪盗の move の記録を作る。steps: [[乗り物, 行き先], …]（1〜2歩） */
  function makeMove(st, secret, steps) {
    const seals = steps.map(([, to], n) => Y.sealOf(Y.saltOf(secret, st.t, n), to));
    const a = { k: 'move', tk: steps.map((s) => s[0]), seals };
    if (st.cfg.reveals.includes(st.t)) { const n = steps.length - 1; a.at = steps[n][1]; a.salt = Y.saltOf(secret, st.t, n); }
    return a;
  }
  const makeStart = (secret, at) => ({ k: 'start', seal: Y.sealOf(Y.saltOf(secret, 0, 0), at) });
  /** はじめの場所の自動: 最も近い探偵までの手数が最大の場所（rnd で1つ） */
  function farthest(G, st, rnd) {
    const spots = st.dets.map((p) => st.pos[p]);
    let best = -1, out = [];
    for (const i of G.ids) {
      if (spots.includes(i)) continue;
      const d = Math.min(...spots.map((s) => (G.dist[s][i] != null ? G.dist[s][i] : 99)));
      if (d > best) { best = d; out = [i]; } else if (d === best) out.push(i);
    }
    return out[Math.floor(rnd() * out.length)];
  }

  const api = { ENGINE_VER, KINDS, badMeta, versions, replay, markOf, thiefPos, makeMove, makeStart, farthest };
  if (isNode) module.exports = api;
  else root.YYE = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
