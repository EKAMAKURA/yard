/* 横浜ベイの逃走者: Firebase ルール・記録の読み書き・進行の当番（仕様 docs/01_spec.md §4・§5・§9）
 * 進行の計算は engine.js、地図と封は rules.js、通信の部品は famnet.js。ブラウザでは window.GAME、Node では module.exports。 */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const F = isNode ? require('./famnet.js') : root.FAMNET;
  const E = isNode ? require('./engine.js') : root.YYE;
  const Y = isNode ? require('./rules.js') : root.YYR;
  const ID = 'yard'; // Firebase 上の置き場所 {家族キー}/yard （台帳 games.json の id と同じ）
  const C = Y.CONFIG;

  /** Firebase ルール（{家族キー}/yard の部分）。共通の道具（ゲーム仕様書/tools/make_rules.cjs）が全ゲーム分にまとめる */
  function rules(fk) {
    const base = fk + '/' + ID;
    const cur = "root.child('" + base + "/current').val() === $tid";
    const open = "!root.child('" + base + "/tables/' + $tid + '/after').exists()";
    const once = (extra) => '!data.exists() && ' + cur + ' && ' + open + (extra ? ' && ' + extra : '');
    const tNow = "newData.child('t').val() === now";
    const str = (p, max) => "newData.child('" + p + "').isString() && newData.child('" + p + "').val().length <= " + max;
    const optStr = (p, max) => "(!newData.child('" + p + "').exists() || (" + str(p, max) + '))';
    const enumOf = (p, vals) => '(' + vals.map((v) => "newData.child('" + p + "').val() === " + JSON.stringify(v)).join(' || ') + ')';
    const only = (names, extra) => { const o = {}; for (const n of names) o[n] = { '.validate': true }; o.$other = { '.validate': false }; return Object.assign(o, extra || {}); };
    const hexLen = (n) => ({ '.validate': 'newData.isString() && newData.val().length === ' + n + ' && newData.val().matches(/^[0-9a-f]+$/)' });
    const twoOf = (leaf) => ({ '.validate': "newData.child('0').exists() && !newData.child('2').exists()", 0: leaf, 1: leaf, $other: { '.validate': false } });
    const tk = { '.validate': '(' + Y.TICKETS.map((x) => "newData.val() === '" + x + "'").join(' || ') + ')' };
    const nodeId = { '.validate': 'newData.isString() && newData.val().length >= 1 && newData.val().length <= 20' };
    const pCount = "newData.child('players/2').exists() && !newData.child('players/" + C.maxPlayers + "').exists()";
    return {
      presence: { $pid: Object.assign({ '.write': true, '.validate': "newData.hasChildren(['name','lastSeen']) && " + str('name', 12) + " && newData.child('lastSeen').isNumber() && " + optStr('icon', 20) }, only(['name', 'lastSeen', 'icon'])) },
      settings: Object.assign({ '.write': true, '.validate': "newData.hasChildren(['hints'])" }, only([], { hints: { '.validate': 'newData.isBoolean()' }, untimed: { '.validate': 'newData.isBoolean()' } })),
      current: {
        '.write': '!data.exists() || !newData.exists()',
        '.validate': "newData.isString() && root.child('" + base + "/tables/' + newData.val() + '/meta').exists()",
      },
      tables: {
        $tid: {
          '.write': '!newData.exists()', // テーブルごと消す（中止・片付け）だけ
          meta: Object.assign({
            '.write': '!data.exists()',
            '.validate': "newData.hasChildren(['players','names','host','thief','dstart','hints','ver','createdAt']) && " + pCount + " && newData.child('host').isString() && newData.child('thief').isString() && newData.child('hints').isBoolean() && newData.child('ver').isNumber() && newData.child('createdAt').val() === now",
          }, only(['players', 'names', 'icons', 'host', 'thief', 'hints', 'ver', 'createdAt'], { dstart: { $pid: nodeId }, untimed: { '.validate': 'newData.isBoolean()' } })),
          log: {
            $i: Object.assign({
              '.write': once("$i.matches(/^a[0-9]+$/) && $i.length <= 6"),
              '.validate': "newData.hasChildren(['p','k','f','t']) && " + tNow + ' && ' + str('p', 40) + ' && ' + enumOf('k', E.KINDS) + ' && ' + str('f', 12),
            }, only(['p', 'k', 'f', 't'], { seal: hexLen(64), salt: hexLen(64), secret: hexLen(32), at: nodeId, tk: twoOf(tk), seals: twoOf(hexLen(64)) })),
          },
          picks: {
            $t: {
              $pid: {
                $v: Object.assign({
                  '.write': once("$t.matches(/^[1-9][0-9]?$/) && $v.matches(/^v[0-9][0-9]?$/)"),
                  '.validate': "newData.hasChildren(['to','t']) && " + str('to', 20) + ' && ' + tNow,
                }, only(['to', 't'])),
              },
            },
          },
          after: Object.assign({
            '.write': '!data.exists() && ' + cur,
            '.validate': "newData.hasChildren(['k','by','t']) && " + tNow + ' && ' + enumOf('k', ['lobby', 'again']) + " && newData.child('by').isString()",
          }, only(['k', 'by', 't'])),
          $other: { '.validate': false },
        },
      },
      $other: { '.validate': false },
    };
  }

  // ---- 木を読む ----
  const arr = (v) => F.asArray(v);
  function parseTable(tid, raw) {
    if (!raw || !raw.meta) return null;
    const m = raw.meta;
    const meta = { players: arr(m.players), names: m.names || {}, icons: m.icons || {}, host: m.host, thief: m.thief, dstart: m.dstart || {}, hints: m.hints, ver: m.ver, createdAt: m.createdAt };
    if (m.untimed === true) meta.untimed = true;
    const log = F.seq(raw.log, 'a').map((a) => (a && (a.tk || a.seals) ? Object.assign({}, a, { tk: arr(a.tk), seals: arr(a.seals) }) : a));
    const picks = {};
    if (raw.picks && typeof raw.picks === 'object') for (const k of Object.keys(raw.picks)) if (/^[1-9][0-9]?$/.test(k) && raw.picks[k]) picks[Number(k)] = raw.picks[k];
    return { id: tid, meta, log, picks, after: raw.after || null };
  }
  /** 木から今のテーブルと状態。table が null なら待合室 */
  function derive(tree, G) {
    const tid = tree && tree.current;
    const table = tid && tree.tables ? parseTable(tid, tree.tables[tid]) : null;
    if (!table) return { table: null, st: null, verMismatch: false };
    if (table.meta.ver !== E.ENGINE_VER) return { table, st: null, verMismatch: true };
    return { table, st: E.replay(table.meta, table, G), verMismatch: false };
  }
  const hintsOn = (settings) => !(settings && settings.hints === false);
  const untimedOn = (settings) => !!(settings && settings.untimed === true);

  // ---- 書く（拒否＝他の人が先に書いた → false） ----
  const tryPut = async (db, path, v) => { try { await db.put(path, v); return true; } catch (e) { return F.ignoreDenied(e); } };
  const Actions = {
    presence(db, pid, name, icon) {
      const v = { name: String(name).slice(0, 12), lastSeen: F.SERVER_TIME };
      if (icon) v.icon = String(icon).slice(0, 20);
      return db.put('presence/' + pid, v);
    },
    setHints: (db, on, settings) => db.put('settings', Object.assign({ hints: !!on }, untimedOn(settings) ? { untimed: true } : {})),
    setUntimed: (db, on, settings) => db.put('settings', Object.assign({ hints: hintsOn(settings) }, on ? { untimed: true } : {})),
    /**
     * カードをくばる（はじめる）。online: 参加者 [{pid,name,icon}]。押した人が席の先頭。怪盗と探偵のはじめの場所はくじ（rnd）
     * 戻り値: tid（自分が始めた）/ false（先に始められた）
     */
    async start(db, tree, online, pid, G, rnd, now) {
      const n = online.length;
      if (n < C.minPlayers || n > C.maxPlayers) throw new Error(C.minPlayers + '〜' + C.maxPlayers + '人で遊べます（いま' + n + '人）');
      const curT = tree && tree.current;
      for (const [old, tv] of Object.entries((tree && tree.tables) || {})) {
        const made = tv && tv.meta && typeof tv.meta.createdAt === 'number' ? tv.meta.createdAt : 0;
        if (old !== curT && (now == null || made < now - 60000)) await db.remove('tables/' + old).catch(F.ignoreDenied);
      }
      const me = online.find((p) => p.pid === pid);
      const ordered = (me ? [me] : []).concat(online.filter((p) => p.pid !== pid));
      const players = ordered.map((p) => p.pid);
      const names = {}, icons = {};
      for (const p of ordered) { names[p.pid] = p.name; if (p.icon) icons[p.pid] = p.icon; }
      const thief = players[Math.floor(rnd() * n)];
      const pool = G.ids.slice();
      const dstart = {};
      for (const p of players) if (p !== thief) { const i = Math.floor(rnd() * pool.length); dstart[p] = pool[i]; pool.splice(i, 1); }
      const meta = { players, names, icons, host: pid, thief, dstart, hints: hintsOn(tree && tree.settings), ver: E.ENGINE_VER, createdAt: F.SERVER_TIME };
      if (untimedOn(tree && tree.settings)) meta.untimed = true;
      const tid = F.newId();
      await db.put('tables/' + tid + '/meta', meta);
      let ok = false;
      try { await db.put('current', tid); ok = true; } catch (e) { F.ignoreDenied(e); }
      if (!ok) {
        try {
          const c2 = await db.get('current');
          if (c2 && c2 !== tid && !(await db.get('tables/' + c2 + '/meta'))) { await db.remove('current'); await db.put('current', tid); ok = true; }
        } catch (e) { F.ignoreDenied(e); }
      }
      if (!ok) { await db.remove('tables/' + tid).catch(F.ignoreDenied); return false; }
      return tid;
    },
    /** 記録を i 番に書く。a: {p, k, f, …} */
    act(db, tid, i, a) {
      const v = { p: a.p, k: a.k, f: a.f, t: F.SERVER_TIME };
      for (const k of ['seal', 'salt', 'secret', 'at']) if (a[k] != null) v[k] = a[k];
      if (a.tk) v.tk = a.tk.slice();
      if (a.seals) v.seals = a.seals.slice();
      return tryPut(db, 'tables/' + tid + '/log/a' + i, v);
    },
    /** 探偵の選び（版 n）。to は場所の id か 'stay' */
    pick: (db, tid, t, pid, n, to) => tryPut(db, 'tables/' + tid + '/picks/' + t + '/' + pid + '/v' + n, { to, t: F.SERVER_TIME }),
    async after(db, tree, tid, k, pid, online, G, rnd, now) {
      if (!(await tryPut(db, 'tables/' + tid + '/after', { k, by: pid, t: F.SERVER_TIME }))) return false;
      if ((await db.get('current')) === tid) await db.remove('current');
      if (k === 'lobby') return 'lobby';
      return Actions.start(db, Object.assign({}, tree, { current: null }), online, pid, G, rnd, now);
    },
    async cleanup(db, tid) {
      if ((await db.get('current')) !== tid) return false;
      await db.remove('current').catch(F.ignoreDenied);
      return true;
    },
    async abort(db, tid) {
      if ((await db.get('current')) !== tid) return false;
      await db.remove('current').catch(F.ignoreDenied);
      await db.remove('tables/' + tid).catch(F.ignoreDenied);
      return true;
    },
  };
  /** 自分の版の数（次に書く番号） */
  const myVersionCount = (table, t, pid) => Object.keys(((table.picks[t] || {})[pid]) || {}).filter((k) => /^v\d+$/.test(k)).length;

  /**
   * だれが書いてもよい進行の記録。now はサーバー時刻
   * { kind:'to'|'lost', i, f } / { kind:'cleanup' } / null
   */
  const TO_GRACE = 1500, AFTER_STALL = 8000;
  function duty(tree, table, st, now) {
    if (!table || !st || st.stopped) return null;
    if (table.after) return typeof table.after.t === 'number' && now >= table.after.t + AFTER_STALL ? { kind: 'cleanup' } : null;
    if (st.deadline == null) return null;
    if (st.phase === 'det' && now >= st.deadline + TO_GRACE) return { kind: 'to', i: table.log.length, f: st.mark };
    if ((st.phase === 'start' || st.phase === 'thief' || st.phase === 'open') && now >= st.deadline + C.limit.lostGrace + TO_GRACE) return { kind: 'lost', i: table.log.length, f: st.mark };
    return null;
  }
  /**
   * 怪盗の端末だけが書く記録（仕様 §3・§9.3）。secret は怪盗の端末の秘密、rnd は怪盗の端末の乱数
   * 戻り値: 書く記録 {k, …}（p・f は呼ぶ側で足す）か null
   *  start: 締め切りで自動のはじめの場所 / thief: つかまっていれば caught、動けなければ stuck、締め切りで自動の move / open: end
   */
  function thiefDuty(G, st, secret, now, rnd) {
    if (st.phase === 'start') return st.deadline != null && now >= st.deadline ? E.makeStart(secret, E.farthest(G, st, rnd)) : null;
    if (st.phase === 'open') return { k: 'end', secret };
    // 候補が空で終わったとき（秘密なしで探偵の勝ち）: 秘密を出して、だれが・どこで・逃げ道を補う（§9.1）
    if (st.phase === 'final' && st.result && st.result.winner === 'det' && !st.result.verified && st.result.why === 'noneLeft') return { k: 'caught', secret };
    if (st.phase !== 'thief') return null;
    const cur = E.thiefPos(G, st, secret);
    if (!cur) return null;
    if (st.dets.some((p) => st.pos[p] === cur)) return { k: 'caught', secret };
    const mv = Y.thiefMoves(G, cur, st.dets.map((p) => st.pos[p]));
    if (!mv.length) return { k: 'stuck', secret };
    if (st.deadline == null || now < st.deadline) return null; // 時間制限なしなら自動で動かない
    return E.makeMove(st, secret, [mv[Math.floor(rnd() * mv.length)]]); // 時間切れの自動の移動（札は使わない）
  }
  /** 秘密（16進32字）を作る */
  function newSecret(rnd) { let s = ''; for (let i = 0; i < 32; i++) s += Math.floor(rnd() * 16).toString(16); return s; }

  const api = { ID, TO_GRACE, AFTER_STALL, rules, parseTable, derive, hintsOn, untimedOn, Actions, myVersionCount, duty, thiefDuty, newSecret };
  if (isNode) module.exports = api;
  else root.GAME = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
