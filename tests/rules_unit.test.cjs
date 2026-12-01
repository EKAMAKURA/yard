// 地図・移動・設定・封（仕様 §1〜§3、受け入れ基準 §7-2〜4）
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('fs');
const path = require('path');
const Y = require('../src/rules.js');
const M = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'map.json'), 'utf8'));
const G = Y.buildMap(M);

test('地図: 45か所・番号1〜45・徒歩でつながる・路線の駅が全部ある・原本と同じ', () => {
  assert.equal(M.nodes.length, 45); assert.equal(M.walk.length, 78);
  assert.deepEqual(M.nodes.map((n) => n.no).sort((a, b) => a - b), Array.from({ length: 45 }, (_, i) => i + 1));
  const ids = new Set(G.ids);
  for (const l of Object.values(M.lines)) for (const s of l) assert.ok(ids.has(s), s);
  // 徒歩だけでつながる
  const seen = new Set([G.ids[0]]), q = [G.ids[0]];
  while (q.length) { const u = q.pop(); for (const v of G.thief[u].walk) if (!seen.has(v)) { seen.add(v); q.push(v); } }
  assert.equal(seen.size, 45);
  const orig = path.join(__dirname, '..', '..', 'ゲーム仕様書', '02_実装中', 'YOKOHAMA YARD_20261130', 'data', 'map.json');
  if (fs.existsSync(orig)) assert.deepEqual(JSON.parse(fs.readFileSync(orig, 'utf8')), M);
});

test('移動: 電車は怪盗2駅・探偵1駅、空とバスは怪盗だけ、船はとなり', () => {
  const L = M.lines;
  // 東横線の並びの3番目の駅から
  const s = L.toyoko[2];
  assert.deepEqual(new Set(G.thief[s].train.filter((v) => L.toyoko.includes(v))), new Set([L.toyoko[0], L.toyoko[1], L.toyoko[3], L.toyoko[4]]));
  assert.ok(G.detByTicket[s].train.includes(L.toyoko[1]) && G.detByTicket[s].train.includes(L.toyoko[3]));
  assert.ok(!G.detByTicket[s].train.filter((v) => L.toyoko.includes(v)).includes(L.toyoko[0]) || L.jr.includes(s) || L.blue.includes(s), '探偵は2駅先へ行けない（ほかの路線で隣でなければ）');
  assert.deepEqual(G.thief.sakuragi.air, ['unga']); assert.deepEqual(G.thief.unga.air, ['sakuragi']);
  assert.deepEqual(G.thief.shinyoko.bus, ['akarenga']);
  assert.ok(!G.det.sakuragi.includes('unga') || G.thief.sakuragi.walk.includes('unga'), '探偵は空を使えない');
  assert.ok(!G.det.shinyoko.includes('akarenga'), '探偵はバスを使えない');
  const sh = L.ship;
  assert.deepEqual(G.thief[sh[1]].ship.slice().sort(), [sh[0], sh[2]].sort());
  // 徒歩は対称
  for (const [a, b] of M.walk) { assert.ok(G.thief[a].walk.includes(b)); assert.ok(G.det[b].includes(a)); }
});

test('人数ごとの設定（原本 §4 の表）', () => {
  assert.deepEqual(Y.settingsFor(2), { turns: 16, doubles: 0, reveals: [4, 8, 12, 16] });
  assert.deepEqual(Y.settingsFor(3), { turns: 14, doubles: 1, reveals: [4, 8, 12] });
  assert.deepEqual(Y.settingsFor(4), { turns: 12, doubles: 2, reveals: [4, 8, 12] });
  assert.deepEqual(Y.settingsFor(5), { turns: 10, doubles: 2, reveals: [4, 8] });
});

test('封: SHA-256 が既知の値・Node の crypto と一致、封と開封', () => {
  assert.equal(Y.sha256(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(Y.sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  for (const s of ['横浜駅', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'x'.repeat(1000), '😀:sakuragi']) assert.equal(Y.sha256(s), crypto.createHash('sha256').update(s, 'utf8').digest('hex'), s.slice(0, 10));
  const secret = 'ab'.repeat(16);
  const salt = Y.saltOf(secret, 3, 1);
  const seal = Y.sealOf(salt, 'sakuragi');
  assert.equal(Y.openSeal(G, salt, seal), 'sakuragi');
  assert.equal(Y.openSeal(G, Y.saltOf(secret, 3, 0), seal), null, '塩が違えば開かない');
  assert.ok(Y.isHex(seal, 64));
});

test('ヒントの候補: 乗り物で行ける場所に置きかえ、探偵の場所は除く', () => {
  const p = Y.stepPoss(G, ['sakuragi'], 'air', []);
  assert.deepEqual(p, ['unga']);
  assert.deepEqual(Y.stepPoss(G, ['sakuragi'], 'air', ['unga']), []);
  const w = Y.stepPoss(G, ['yokohama'], 'walk', []);
  assert.deepEqual(new Set(w), new Set(G.thief.yokohama.walk));
});

test('移動の期待値（手で確かめた例。仕様 §9.7）', () => {
  assert.deepEqual(new Set(G.thief.yokohama.train), new Set(['higashihakuraku', 'tammachi', 'shintaka', 'mmst', 'oguchi', 'higashikanagawa', 'sakuragi', 'kannai', 'mitsukami', 'mitsushimo', 'takashima']));
  // 探偵は電車でとなりの駅だけ（東横: tammachi・shintaka、JR: higashikanagawa・sakuragi? → 並びのとなり、ブルー: mitsushimo・takashima）
  const L = M.lines, nb = new Set();
  for (const k of ['toyoko', 'jr', 'blue']) { const i = L[k].indexOf('yokohama'); if (i >= 0) { if (i > 0) nb.add(L[k][i - 1]); if (i < L[k].length - 1) nb.add(L[k][i + 1]); } }
  assert.deepEqual(new Set(G.detByTicket.yokohama.train), nb);
  assert.equal(nb.size < G.thief.yokohama.train.length, true);
});
