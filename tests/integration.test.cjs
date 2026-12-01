// 統合テスト: 模擬 RTDB（台帳の全ゲーム分の実ルール）に複数の端末をつなぐ（仕様 §7-6）
// 実行: node --experimental-eventsource --test tests/integration.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const F = require('../src/famnet.js');
const Y = require('../src/rules.js');
const E = require('../src/engine.js');
const G2 = require('../src/game.js');
const CPU = require('../src/cpu.js');
const { createMock } = require('./mock_rtdb.cjs');
const { combinedRules } = require(path.join(__dirname, '..', '..', 'ゲーム仕様書', 'tools', 'make_rules.cjs'));

const G = Y.buildMap(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'map.json'), 'utf8')));
const PASS = 'yard試験の合言葉-0123456789';
let mock, base, fk, NOW = 1_000_000;
function seeded(seed) { let x = seed >>> 0; return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; }; }

test.before(async () => {
  fk = await F.familyKey(PASS);
  mock = createMock(combinedRules(fk), { clock: () => NOW });
  base = 'http://127.0.0.1:' + (await mock.listen());
});
test.after(() => mock.close());

const server = () => { const t = mock.tree(); return (t && t[fk] && t[fk][G2.ID]) || {}; };
let opened = [];
function client(pid, name) {
  const db = new F.DbClient(base, fk + '/' + G2.ID);
  db.listen(() => {}, () => {});
  const c = { pid, name, db };
  opened.push(c);
  return c;
}
async function waitFor(fn, label, ms = 4000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 5)); }
  throw new Error('timeout: ' + label);
}
test.afterEach(async () => {
  for (const c of opened) c.db.close();
  opened = [];
  const tmp = new F.DbClient(base, fk + '/' + G2.ID);
  const s = server();
  await tmp.remove('current');
  for (const tid of Object.keys(s.tables || {})) await tmp.remove('tables/' + tid);
  for (const pid of Object.keys(s.presence || {})) await tmp.remove('presence/' + pid);
  await tmp.remove('settings');
});
async function join(cs) {
  for (const c of cs) await G2.Actions.presence(c.db, c.pid, c.name);
  await waitFor(() => cs.every((c) => c.db.ready), 'ready');
  return F.onlinePlayers(server(), NOW, 0).filter((p) => cs.some((c) => c.pid === p.pid));
}
const view = (c) => G2.derive(c.db.tree, G);
const sig = (tree) => { const v = G2.derive(tree, G); return v.st ? JSON.stringify([v.table.id, v.st.phase, v.st.t, v.st.pos, v.st.poss.length, v.table.log.length, v.st.picks]) : String(tree && tree.current); };
const synced = (cs) => waitFor(() => cs.every((c) => sig(c.db.tree) === sig(server())), '同期');
const byPid = (cs, pid) => cs.find((c) => c.pid === pid);
const SECRET = '00112233445566778899aabbccddeeff';

/** 1ゲーム通し。怪盗は自分で動き（ときどき2回動ける札）、探偵はコンピューターの考え方で選ぶ */
async function playThrough(cs, rnd) {
  let filled = false;
  for (let guard = 0; guard < 400; guard++) {
    await synced(cs);
    const { table, st } = view(cs[0]);
    const th = byPid(cs, st.thief);
    const write = (a) => G2.Actions.act(th.db, table.id, table.log.length, Object.assign({ p: th.pid, f: st.mark }, a));
    if (st.phase === 'final') {
      const fill = G2.thiefDuty(G, st, SECRET, NOW, rnd);
      if (fill && !filled) { filled = true; await write(fill); continue; }
      return { table, st };
    }
    if (st.phase === 'start') { await write(E.makeStart(SECRET, E.farthest(G, st, rnd))); continue; }
    if (st.phase === 'open') { await write({ k: 'end', secret: SECRET }); continue; }
    if (st.phase === 'thief') {
      const auto = G2.thiefDuty(G, st, SECRET, NOW, rnd);
      if (auto) { await write(auto); continue; }
      const cur = E.thiefPos(G, st, SECRET), block = st.dets.map((p) => st.pos[p]);
      const mv = Y.thiefMoves(G, cur, block);
      const one = mv[Math.floor(rnd() * mv.length)];
      const two = st.doublesLeft > 0 && st.t === 2 ? Y.thiefMoves(G, one[1], block)[0] : null;
      await write(E.makeMove(st, SECRET, two ? [one, two] : [one]));
      continue;
    }
    if (st.phase === 'det') {
      const picks = CPU.detPicks(G, st, rnd, 0.15);
      await Promise.all(st.dets.map((p) => { const c = byPid(cs, p); return G2.Actions.pick(c.db, table.id, st.t, p, G2.myVersionCount(table, st.t, p), picks[p]); }));
      NOW += 50;
      await waitFor(() => { const v = G2.derive(server(), G).st; return v.phase !== 'det' || v.t !== st.t; }, '探偵の番が締まる');
    }
    NOW += 300;
  }
  throw new Error('終わらない');
}

for (const n of [3, 6]) {
  test(n + '人で1ゲーム通し（全員同じ状態・検算つきの結果・反則なし）', async () => {
    const cs = Array.from({ length: n }, (_, i) => client('p' + i, 'ひと' + i));
    const online = await join(cs);
    await G2.Actions.setUntimed(cs[0].db, n === 6, null); // 6人は時間制限なし（U7）
    await G2.Actions.setHints(cs[0].db, false, { untimed: n === 6 });
    await waitFor(() => cs.every((c) => c.db.tree && c.db.tree.settings && c.db.tree.settings.hints === false), 'settings');
    assert.equal(G2.untimedOn(cs[0].db.tree.settings), n === 6, 'ヒントを切り替えても時間制限の設定は残る');
    const tid = await G2.Actions.start(cs[1].db, cs[1].db.tree, online, 'p1', G, seeded(n), NOW);
    assert.ok(tid);
    await synced(cs);
    const v = view(cs[0]);
    assert.equal(v.table.meta.players[0], 'p1'); assert.equal(v.table.meta.hints, false);
    assert.equal(v.table.meta.untimed === true, n === 6, 'meta に時間制限なしが入る'); assert.equal(v.st.deadline == null, n === 6);
    assert.equal(Object.keys(v.table.meta.dstart).length, n - 1);
    const { st } = await playThrough(cs, seeded(n * 7));
    assert.ok(['det', 'thief'].includes(st.result.winner), JSON.stringify(st.result));
    assert.notEqual(st.result.why, 'foul'); assert.equal(st.result.verified, true);
    for (const c of cs) assert.equal(sig(c.db.tree), sig(server()), c.pid + ' も同じ');
  });
}

test('取り合い: 同じ番号の記録は1人だけ・同時の「くばる」は1つ・同じ版は1回', async () => {
  const cs = [client('a', 'はは'), client('b', 'ちち'), client('c', 'こ')];
  const online = await join(cs);
  const r = await Promise.all(cs.map((c, i) => G2.Actions.start(c.db, c.db.tree, online, c.pid, G, seeded(i + 1), NOW)));
  assert.equal(r.filter(Boolean).length, 1);
  await synced(cs);
  const { table, st } = view(cs[0]);
  NOW = st.deadline + 20000;
  const ok = await Promise.all(cs.map((c) => G2.Actions.act(c.db, table.id, 0, { p: c.pid, k: 'lost', f: st.mark })));
  assert.equal(ok.filter(Boolean).length, 1);
});

test('決まっていない場所・形の違う記録は拒否。中止後は書けない', async () => {
  const cs = [client('a', 'はは'), client('b', 'ちち'), client('c', 'こ')];
  const online = await join(cs);
  const tid = await G2.Actions.start(cs[0].db, cs[0].db.tree, online, 'a', G, seeded(3), NOW);
  await synced(cs);
  const db = cs[0].db, T = 'tables/' + tid, Dn = F.DeniedError, now = { '.sv': 'timestamp' };
  const h64 = 'a'.repeat(64);
  await assert.rejects(db.put('junk', 1), Dn);
  await assert.rejects(db.put(T + '/junk', 1), Dn);
  await assert.rejects(db.put(T + '/meta/thief', 'b'), Dn, 'meta は書き換えられない');
  await assert.rejects(db.put(T + '/log/a0', { p: 'a', k: 'skip', f: 'start', t: now }), Dn, '種類');
  await assert.rejects(db.put(T + '/log/a0', { p: 'a', k: 'start', f: 'start', t: 5, seal: h64 }), Dn, '時刻のごまかし');
  await assert.rejects(db.put(T + '/log/a0', { p: 'a', k: 'start', f: 'start', t: now, seal: 'A'.repeat(64) }), Dn, '大文字の16進');
  await assert.rejects(db.put(T + '/log/a0', { p: 'a', k: 'start', f: 'start', t: now, seal: 'a'.repeat(63) }), Dn, '封の長さ');
  await assert.rejects(db.put(T + '/log/a0', { p: 'a', k: 'move', f: 'thief:1', t: now, tk: ['taxi'], seals: [h64] }), Dn, '乗り物の種類');
  await assert.rejects(db.put(T + '/log/a0', { p: 'a', k: 'move', f: 'thief:1', t: now, tk: ['walk', 'walk', 'walk'], seals: [h64, h64, h64] }), Dn, '3歩');
  await assert.rejects(db.put(T + '/log/a0', { p: 'a', k: 'end', f: 'open', t: now, secret: 'a'.repeat(31) }), Dn, '秘密の長さ');
  await assert.rejects(db.put(T + '/log/a0', { p: 'a', k: 'to', f: 'x', t: now, junk: 1 }), Dn, '余計な子');
  await assert.rejects(db.put(T + '/picks/0/a/v0', { to: 'stay', t: now }), Dn, 'ターンは1から');
  await assert.rejects(db.put(T + '/picks/1/a/v100', { to: 'stay', t: now }), Dn, '版は v0〜v99');
  await assert.rejects(db.put(T + '/picks/1/a/v0', { to: 'stay', t: now, junk: 1 }), Dn);
  await assert.rejects(db.put('settings', { hints: 'yes' }), Dn);
  await assert.rejects(db.put('settings', { hints: true, untimed: 'yes' }), Dn, '時間制限なしは true/false');
  await assert.rejects(db.put('tables/zzz/meta', { players: ['a', 'b', 'c'], names: {}, host: 'a', thief: 'a', dstart: {}, hints: true, untimed: 1, ver: 1, createdAt: now }), Dn, 'meta の untimed は true/false');
  await assert.rejects(db.put('tables/zzz/meta', { players: ['a', 'b'], names: {}, host: 'a', thief: 'a', dstart: {}, hints: true, ver: 1, createdAt: now }), Dn, '3人から');
  assert.equal(await G2.Actions.act(db, tid, 0, { p: 'a', k: 'move', f: 'thief:1', tk: ['walk', 'air'], seals: [h64, h64], at: 'sakuragi', salt: h64 }), true, '正しい形は通る');
  assert.equal(await G2.Actions.pick(db, tid, 1, 'a', 0, 'stay'), true);
  assert.equal(await G2.Actions.pick(db, tid, 1, 'a', 0, 'yokohama'), false, '同じ版は1回');
  assert.equal(await G2.Actions.abort(db, tid), true);
  await assert.rejects(db.put(T + '/log/a1', { p: 'a', k: 'to', f: 'x', t: now }), Dn);
});

test('もう一度: after は1人だけ。止まった after は8秒後に当番が待合室へ', async () => {
  const cs = [client('a', 'はは'), client('b', 'ちち'), client('c', 'こ')];
  const online = await join(cs);
  const tid = await G2.Actions.start(cs[0].db, cs[0].db.tree, online, 'a', G, seeded(4), NOW);
  await synced(cs);
  const r = await Promise.all(cs.map((c) => G2.Actions.after(c.db, c.db.tree, tid, 'again', c.pid, online, G, seeded(9), NOW)));
  assert.equal(r.filter(Boolean).length, 1);
  await synced(cs);
  const tid2 = server().current;
  assert.ok(tid2 && tid2 !== tid);
  await cs[0].db.put('tables/' + tid2 + '/after', { k: 'lobby', by: 'a', t: F.SERVER_TIME });
  await waitFor(() => view(cs[1]).table && view(cs[1]).table.after, 'after 同期');
  const { table, st } = view(cs[1]);
  assert.equal(G2.duty(cs[1].db.tree, table, st, table.after.t + G2.AFTER_STALL - 1), null);
  assert.deepEqual(G2.duty(cs[1].db.tree, table, st, table.after.t + G2.AFTER_STALL), { kind: 'cleanup' });
  assert.equal(await G2.Actions.cleanup(cs[1].db, tid2), true);
  await waitFor(() => !server().current, '待合室へ');
});

test('当番: 探偵の番は締め切り＋1.5秒で to、怪盗の番は締め切り＋21.5秒で lost', async () => {
  const cs = [client('a', 'はは'), client('b', 'ちち'), client('c', 'こ')];
  const online = await join(cs);
  await G2.Actions.start(cs[0].db, cs[0].db.tree, online, 'a', G, seeded(5), NOW);
  await synced(cs);
  const { table, st } = view(cs[0]);
  assert.equal(G2.duty(cs[0].db.tree, table, st, st.deadline + 21499), null);
  assert.equal(G2.duty(cs[0].db.tree, table, st, st.deadline + 21500).kind, 'lost');
  // 怪盗の端末は締め切りで自動のはじめの場所
  assert.equal(G2.thiefDuty(G, st, SECRET, st.deadline - 1, seeded(1)), null);
  assert.equal(G2.thiefDuty(G, st, SECRET, st.deadline, seeded(1)).k, 'start');
});
