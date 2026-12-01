// 練習モード: コンピューターの探偵で1台で最後まで通る（仕様 §7-7・§9.6）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Y = require('../src/rules.js');
const E = require('../src/engine.js');
const CPU = require('../src/cpu.js');
const G = Y.buildMap(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'map.json'), 'utf8')));
const lcg = (s) => { let x = s >>> 0; return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; }; };
const SECRET = 'fedcba9876543210fedcba9876543210';

/** 1ゲーム: 怪盗は「探偵から遠い所へ」、探偵はコンピューター。結果を返す */
function play(nd, seed, thiefRandom) {
  const rnd = lcg(seed);
  const dets = Array.from({ length: nd }, (_, i) => 'c' + i);
  const spots = G.ids.slice().sort(() => rnd() - 0.5).slice(0, nd);
  const meta = { players: ['me'].concat(dets), names: {}, thief: 'me', dstart: Object.fromEntries(dets.map((p, i) => [p, spots[i]])), hints: true, ver: 1, createdAt: 1000 };
  const rec = { log: [], picks: {} };
  let now = 1000;
  const R = () => E.replay(meta, rec, G);
  const add = (a) => { now += 500; const st = R(); rec.log.push(Object.assign({ p: 'me', f: st.mark, t: now }, a)); };
  let st = R();
  add(E.makeStart(SECRET, E.farthest(G, st, rnd)));
  for (let g = 0; g < 200; g++) {
    st = R();
    if (st.phase === 'final') return st;
    if (st.phase === 'thief') {
      const cur = E.thiefPos(G, st, SECRET);
      const block = st.dets.map((p) => st.pos[p]);
      if (st.dets.some((p) => st.pos[p] === cur)) { add({ k: 'caught', secret: SECRET }); continue; }
      const mv = Y.thiefMoves(G, cur, block);
      if (!mv.length) { add({ k: 'stuck', secret: SECRET }); continue; }
      const score = ([, v]) => Math.min(...block.map((b) => G.dist[b][v] != null ? G.dist[b][v] : 9));
      const pick = thiefRandom ? mv[Math.floor(rnd() * mv.length)] : mv.slice().sort((a, b) => score(b) - score(a))[0];
      add(E.makeMove(st, SECRET, [pick]));
    } else if (st.phase === 'det') {
      const picks = CPU.detPicks(G, st, rnd, 0.15);
      for (const p of st.dets) { now += 10; ((rec.picks[st.t] = rec.picks[st.t] || {})[p] = {}).v0 = { to: picks[p], t: now }; }
      if (R().phase === 'det') throw new Error('受理されない選びがある: ' + JSON.stringify(picks) + ' ' + JSON.stringify(R().picks));
    } else if (st.phase === 'open') add({ k: 'end', secret: SECRET });
  }
  throw new Error('終わらない');
}

test('練習モード: 探偵2〜5人で最後まで通り、検算つきで結果が出る・反則にならない', () => {
  const res = { det: 0, thief: 0 };
  for (let nd = 2; nd <= 5; nd++) for (let s = 1; s <= 6; s++) {
    const st = play(nd, nd * 100 + s, false);
    assert.equal(st.phase, 'final');
    assert.notEqual(st.result.why, 'foul', JSON.stringify(st.result));
    assert.ok(['det', 'thief'].includes(st.result.winner));
    res[st.result.winner] += 1;
  }
  assert.ok(res.det > 0, 'コンピューターの探偵が勝つこともある: ' + JSON.stringify(res));
});

test('コンピューターの探偵は同じ場所・他の探偵の場所に入らない（すべて受理される）', () => {
  for (let s = 1; s <= 30; s++) {
    const st = play(5, s, true);
    assert.equal(st.phase, 'final');
  }
});
