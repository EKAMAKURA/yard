// 再生（仕様 §2〜§4・§9、受け入れ基準 §7-5 と §9.7）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Y = require('../src/rules.js');
const E = require('../src/engine.js');
const G = Y.buildMap(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'map.json'), 'utf8')));
const T0 = 1000000;
const L = Y.CONFIG.limit; // 制限時間は設定から（数字を変えても試験はそのまま）
const SECRET = '0123456789abcdef0123456789abcdef';

const metaOf = (extra) => Object.assign({ players: ['x', 'a', 'b'], names: {}, thief: 'x', dstart: { a: 'shinyoko', b: 'nissan' }, hints: true, ver: 1, createdAt: T0 }, extra || {});
/** 記録の入れ物と、場面に合わせて書く道具 */
function game(meta) {
  meta = meta || metaOf();
  const rec = { log: [], picks: {} };
  let now = T0;
  const R = () => E.replay(meta, rec, G);
  const w = {
    meta, rec, R,
    at: (t) => { now = t; },
    tick: (ms) => { now += ms; return now; },
    add: (a) => { const st = R(); rec.log.push(Object.assign({ f: st.mark, t: now }, a)); return R(); },
    pick: (p, to, n) => { const st = R(); ((rec.picks[st.t] = rec.picks[st.t] || {})[p] = rec.picks[st.t][p] || {})['v' + (n || 0)] = { to, t: now }; return R(); },
    start: (at) => w.add(Object.assign({ p: 'x' }, E.makeStart(SECRET, at))),
    move: (steps) => { const st = R(); return w.add(Object.assign({ p: 'x' }, E.makeMove(st, SECRET, steps))); },
    timeout: () => { const st = R(); now = st.deadline; return w.add({ p: 'a', k: 'to' }); },
  };
  return w;
}

test('不正な meta は止める（§9.5）', () => {
  const R = (m) => E.replay(m, {}, G).stopped;
  assert.equal(R(metaOf()), null);
  assert.ok(R(metaOf({ players: ['x', 'a'], dstart: { a: 'shinyoko' } })), '2人');
  assert.ok(R(metaOf({ thief: 'z' })), '怪盗が参加者にいない');
  assert.ok(R(metaOf({ dstart: { a: 'shinyoko' } })), 'はじめの場所の数');
  assert.ok(R(metaOf({ dstart: { a: 'shinyoko', b: 'shinyoko' } })), 'はじめの場所が同じ');
  assert.ok(R(metaOf({ dstart: { a: 'shinyoko', b: 'nowhere' } })), '場所が無い');
  assert.ok(R(metaOf({ hints: 'yes' })), 'ヒント');
});

test('逃げ切り: 16ターン（探偵2人）・公開は4・8・12・16・最後に封を開けて怪盗の勝ち・逃げ道', () => {
  const g = game();
  let st = g.R();
  assert.equal(st.phase, 'start'); assert.equal(st.deadline, T0 + L.start);
  assert.deepEqual(st.cfg, { turns: 16, doubles: 0, reveals: [4, 8, 12, 16] });
  g.tick(1000); st = g.start('unga');
  assert.equal(st.phase, 'thief'); assert.equal(st.t, 1); assert.equal(st.deadline, g.R().start + L.thief);
  assert.equal(st.poss.length, 43, '探偵の場所以外の全部');
  let cur = 'unga';
  for (let t = 1; t <= 16; t++) {
    g.tick(1000);
    const nx = cur === 'unga' ? 'sakuragi' : 'unga';
    st = g.move([['air', nx]]);
    cur = nx;
    assert.equal(st.phase, 'det', 't' + t);
    if ([4, 8, 12, 16].includes(t)) { assert.deepEqual(st.poss, [cur], '公開'); assert.equal(st.trail[t - 1].at, cur); assert.equal(st.deadline, st.start + L.det + L.revealShow, '公開ターンは演出の分だけ長い'); }
    else assert.ok(!st.trail[t - 1].at, '公開しない');
    st = g.timeout();
  }
  assert.equal(st.phase, 'open');
  g.tick(500); st = g.add({ p: 'x', k: 'end', secret: SECRET });
  assert.equal(st.phase, 'final');
  assert.equal(st.result.winner, 'thief'); assert.equal(st.result.why, 'escaped'); assert.equal(st.result.verified, true);
  assert.equal(st.result.route.length, 17); assert.equal(st.result.route[0].at, 'unga');
  assert.deepEqual(E.replay(g.meta, g.rec, G), E.replay(g.meta, g.rec, G), '同じ記録なら同じ状態');
});

test('つかまえた: 申告あり（次の怪盗の番で caught）・申告なしでも終わりの検算でそのターン', () => {
  const g = game(metaOf({ dstart: { a: 'bashamichi', b: 'nissan' } }));
  g.tick(1000); g.start('unga');
  g.tick(1000); let st = g.move([['walk', 'kanransha']]);
  // a が bashamichi → unga… ではなく、怪盗は kanransha。a は landmark へ（kanransha のとなり？）。ここでは直接 kanransha に入れる位置へ
  assert.equal(st.phase, 'det');
  const canReach = G.det.bashamichi.includes('kanransha');
  // 1ターン目は動かず、2ターン目に怪盗のとなりへ寄せる
  g.tick(100); g.pick('a', 'stay'); g.tick(100); st = g.pick('b', 'stay');
  assert.equal(st.phase, 'thief', '全員そろって早締め'); assert.equal(st.t, 2);
  g.tick(1000); st = g.move([['walk', 'unga']]);
  g.tick(100); st = g.pick('a', 'unga');
  assert.equal(st.picks.a.status, 'ok');
  g.tick(100); st = g.pick('b', 'stay');
  assert.equal(st.phase, 'thief'); assert.equal(st.pos.a, 'unga');
  // 申告あり
  const g1 = JSON.parse(JSON.stringify(g.rec));
  g.tick(500); st = g.add({ p: 'x', k: 'caught', secret: SECRET });
  assert.equal(st.result.winner, 'det'); assert.equal(st.result.why, 'caught'); assert.equal(st.result.t, 2); assert.equal(st.result.by, 'a'); assert.equal(st.result.at, 'unga');
  // 申告なし（嘘の移動を続ける）→ 終わりに開けると、ターン2でつかまえた扱い
  const h = game(metaOf({ dstart: { a: 'bashamichi', b: 'nissan' } }));
  h.rec.log = g1.log; h.rec.picks = g1.picks;
  h.at(g1.log[g1.log.length - 1].t + 2000);
  st = h.R();
  assert.equal(st.phase, 'thief');
  // 怪盗は申告せず、公開の情報では通る移動を最後まで続ける（本当は unga でつかまっている）
  let claimed = 'unga';
  while (st.phase === 'thief') {
    h.tick(1000);
    const mv = Y.thiefMoves(G, claimed, st.dets.map((p) => st.pos[p])).find(([, to]) => st.poss.some((q) => G.thief[q].walk.includes(to)) || true);
    st = h.move([mv]); claimed = mv[1];
    if (st.phase === 'det') st = h.timeout();
  }
  if (st.phase === 'open') { h.tick(500); st = h.add({ p: 'x', k: 'end', secret: SECRET }); }
  assert.equal(st.phase, 'final');
  assert.equal(st.result.winner, 'det'); assert.equal(st.result.why, 'caught', '申告が無くても検算でつかまえた'); assert.equal(st.result.t, 2); assert.equal(st.result.by, 'a');
  assert.ok(canReach !== undefined);
});

test('探偵の選び: 先に決定した人が優先・同じ時刻は pid の順・動く前の他の探偵の場所には入れない・選び直しで空く・締め切りちょうどは無効', () => {
  const g = game(metaOf({ players: ['x', 'a', 'b', 'c'], dstart: { a: 'yokohama', b: 'takashima', c: 'nissan' } }));
  g.tick(1000); g.start('akarenga');
  g.tick(1000); let st = g.move([['walk', 'zounohana']]);
  const S = st.start;
  g.at(S + 1000); st = g.pick('b', 'sakuragi');
  g.at(S + 2000); st = g.pick('a', 'sakuragi');
  assert.equal(st.picks.b.status, 'ok'); assert.equal(st.picks.a.status, 'taken', '先に選ばれた');
  g.at(S + 2500); st = g.pick('a', 'takashima');
  assert.equal(st.picks.a.status, 'taken', 'b の動く前の場所（D2）');
  g.at(S + 3000); st = g.pick('b', 'shintaka', 1);
  g.at(S + 3500); st = g.pick('a', 'sakuragi', 1);
  assert.equal(st.picks.a.status, 'ok', 'b が選び直したので空いた'); assert.equal(st.phase, 'det');
  // 同じ時刻なら pid の順（c が来る前に締まらないよう c はまだ）
  g.at(S + L.det); st = g.pick('c', 'stay');
  assert.equal(st.phase, 'det', '締め切りちょうどの選びは無効');
  st = g.add({ p: 'zz', k: 'to' });
  assert.equal(st.phase, 'thief', 'to は締め切りちょうどで有効（観戦者でもよい）');
  assert.equal(st.pos.a, 'sakuragi'); assert.equal(st.pos.b, 'shintaka'); assert.equal(st.pos.c, 'nissan', '選ばなかった人はとどまる');
  // 同時刻の取り合い
  const h = game(metaOf({ dstart: { a: 'bashamichi', b: 'kannai' } }));
  h.tick(1000); h.start('nissan');
  h.tick(1000); st = h.move([['walk', 'shinyoko']]);
  const tt = st.start + 500;
  h.at(tt); h.pick('b', 'sakuragi'); st = h.pick('a', 'sakuragi');
  assert.equal(st.picks.a.status, 'ok'); assert.equal(st.picks.b.status, 'taken', '同じ時刻は pid の順（a が先）');
});

test('公開の検証: 封と合わない・候補の外の at は無効（書き直せる）・怪盗以外の move は無視', () => {
  const g = game();
  g.tick(1000); let st = g.start('unga');
  for (let t = 1; t <= 3; t++) { g.tick(1000); st = g.move([['air', t % 2 ? 'sakuragi' : 'unga']]); st = g.timeout(); }
  assert.equal(st.t, 4);
  const good = E.makeMove(st, SECRET, [['air', 'unga']]);
  g.tick(500);
  st = g.add(Object.assign({}, good, { p: 'x', at: 'kannai' }));
  assert.equal(st.phase, 'thief', 'at が封と合わない');
  st = g.add(Object.assign({}, good, { p: 'a' }));
  assert.equal(st.phase, 'thief', '探偵が書いた move は無視');
  st = g.add(Object.assign({}, good, { p: 'x', at: undefined, salt: undefined }));
  assert.equal(st.phase, 'thief', '公開ターンなのに at が無い');
  st = g.add(Object.assign({}, good, { p: 'x' }));
  assert.equal(st.phase, 'det'); assert.deepEqual(st.poss, ['unga']);
});

test('反則: 行けない移動は終わりの検算で探偵の勝ち', () => {
  const g = game();
  g.tick(1000); let st = g.start('unga');
  g.tick(1000);
  // 乗り物は walk と言いながら、walk では行けない sakuragi に封をする（候補の計算は公開の情報なので通る）
  const a = { p: 'x', k: 'move', tk: ['walk'], seals: [Y.sealOf(Y.saltOf(SECRET, 1, 0), 'sakuragi')] };
  st = g.add(a);
  assert.equal(st.phase, 'det', '記録の形は正しいので受け付ける');
  st = g.timeout();
  g.tick(500); st = g.add({ p: 'x', k: 'stuck', secret: SECRET });
  assert.equal(st.result.winner, 'det'); assert.equal(st.result.why, 'foul'); assert.match(st.result.foul, /行けない/);
});

test('候補が空なら探偵の勝ち（秘密が無くても）・あとで秘密が届けば中身を補う', () => {
  // 怪盗が kanransha にいて、探偵がとなりを全部ふさいでいる状態を作る
  const g = game(metaOf({ players: ['x', 'a', 'b', 'c', 'd', 'e'], dstart: { a: 'cupnoodle', b: 'landmark', c: 'mmst', d: 'rinko', e: 'nissan' } }));
  g.tick(1000); let st = g.start('kanransha');
  // 公開ターンまで待たずに: 怪盗が walk で動いた後、候補を全部ふさぐのは難しいので、公開ターン（4）で居場所を出させてから囲む
  for (let t = 1; t <= 3; t++) {
    g.tick(1000);
    const cur = E.thiefPos(G, st, SECRET);
    const nx = Y.thiefMoves(G, cur, st.dets.map((p) => st.pos[p])).filter(([tk]) => tk === 'walk')[0];
    st = g.move([nx]); st = g.timeout();
  }
  g.tick(1000);
  const cur = E.thiefPos(G, st, SECRET);
  const mv = Y.thiefMoves(G, cur, st.dets.map((p) => st.pos[p])).filter(([tk]) => tk === 'walk')[0];
  st = g.move([mv]);
  assert.deepEqual(st.poss, [mv[1]], '公開');
  // 探偵のだれかがそこへ行ければ、候補が空になる
  const who = st.dets.find((p) => G.det[st.pos[p]].includes(mv[1]));
  assert.ok(who, 'となりに探偵がいる（試験の前提）');
  {
    g.tick(100); st = g.pick(who, mv[1]);
    st = g.timeout();
    assert.equal(st.phase, 'final'); assert.equal(st.result.winner, 'det'); assert.equal(st.result.why, 'noneLeft'); assert.equal(st.result.verified, false);
    g.tick(500); st = g.add({ p: 'x', k: 'caught', secret: SECRET });
    assert.equal(st.result.why, 'caught'); assert.equal(st.result.by, who); assert.equal(st.result.verified, true);
  }
});

test('時間切れ: 怪盗の記録は締め切り＋20秒まで・lost は start なら中止、thief・open なら探偵の勝ち（U5）', () => {
  const g = game();
  let st = g.R();
  g.at(T0 + 49999); st = g.add({ p: 'a', k: 'lost' });
  assert.equal(st.phase, 'start', '早すぎる lost');
  g.at(T0 + L.start + L.lostGrace);
  st = g.start('unga');
  assert.equal(st.phase, 'start', '締め切り＋20秒ちょうどの start は無効');
  st = g.add({ p: 'a', k: 'lost' });
  assert.equal(st.result.winner, null); assert.equal(st.result.why, 'aborted');
  const h = game();
  h.tick(1000); st = h.start('unga');
  h.at(st.start + L.thief + L.lostGrace - 1); st = h.move([['air', 'sakuragi']]);
  assert.equal(st.phase, 'det', '締め切り＋20秒より前なら有効');
  st = h.timeout();
  h.at(st.start + L.thief + L.lostGrace); st = h.add({ p: 'b', k: 'lost' });
  assert.equal(st.result.winner, 'det'); assert.equal(st.result.why, 'lost');
});

test('2回動ける札: 1枚（探偵3人）・使い切ったら2歩は無効・公開ターンは2歩目の場所', () => {
  const g = game(metaOf({ players: ['x', 'a', 'b', 'c'], dstart: { a: 'shinyoko', b: 'nissan', c: 'kikuna' } }));
  g.tick(1000); let st = g.start('unga');
  assert.equal(st.doublesLeft, 1);
  for (let t = 1; t <= 3; t++) { g.tick(1000); st = g.move([['air', t % 2 ? 'sakuragi' : 'unga']]); st = g.timeout(); }
  // t=4（公開）に札: sakuragi → unga（air）→ akarenga（walk）
  g.tick(1000); st = g.move([['air', 'sakuragi'], ['walk', 'landmark']]);
  assert.equal(st.phase, 'det'); assert.deepEqual(st.poss, ['landmark']); assert.equal(st.doublesLeft, 0);
  assert.deepEqual(st.trail[3].tk, ['air', 'walk']);
  st = g.timeout();
  g.tick(1000); st = g.move([['walk', 'sakuragi'], ['air', 'unga']]);
  assert.equal(st.phase, 'thief', '札が無いのに2歩');
  st = g.move([['walk', 'sakuragi']]);
  assert.equal(st.phase, 'det');
});

test('動けない: 本当なら探偵の勝ち', () => {
  // 日産スタジアム（徒歩1本）にいる怪盗を、となりの shinyoko と電車の先をふさぐ
  const g = game(metaOf({ players: ['x', 'a', 'b'], dstart: { a: 'shinyoko', b: 'kikuna' } }));
  g.tick(1000); let st = g.start('nissan');
  const moves = Y.thiefMoves(G, 'nissan', ['shinyoko', 'kikuna']);
  g.tick(1000);
  st = g.add({ p: 'x', k: 'stuck', secret: SECRET });
  assert.equal(moves.length, 0, '試験の前提: 日産スタジアムは徒歩で新横浜だけ');
  assert.equal(st.result.winner, 'det'); assert.equal(st.result.why, 'stuck');
  // 動けるのに動けないと言ったら反則
  const h = game(metaOf({ dstart: { a: 'shinyoko', b: 'kikuna' } }));
  h.tick(1000); h.start('unga'); h.tick(1000);
  st = h.add({ p: 'x', k: 'stuck', secret: SECRET });
  assert.equal(st.result.why, 'foul'); assert.match(st.result.foul, /動ける/);
});

test('実装レビューの追加: 開けられない秘密は無視・探偵の場所に入った反則・札の1歩目が探偵の場所・違反の優先・open の lost・＋20000 ちょうど', () => {
  // 開けられない秘密（なりすまし）は無視
  let g = game(); g.tick(1000); let st = g.start('unga');
  st = g.add({ p: 'x', k: 'stuck', secret: 'f'.repeat(32) });
  assert.equal(st.phase, 'thief', '開けられない秘密は無視');
  // 探偵のいる場所に入った反則（公開の候補は通る形で）
  g = game(metaOf({ dstart: { a: 'sakuragi', b: 'nissan' } })); g.tick(1000); st = g.start('unga');
  g.tick(1000); st = g.add({ p: 'x', k: 'move', tk: ['walk'], seals: [Y.sealOf(Y.saltOf(SECRET, 1, 0), 'kanransha')] });
  st = g.timeout();
  // ターン2: 嘘の air で sakuragi（探偵 a のいる場所）に封
  g.tick(1000); st = g.add({ p: 'x', k: 'move', tk: ['walk'], seals: [Y.sealOf(Y.saltOf(SECRET, 2, 0), 'sakuragi')] });
  st = g.timeout();
  g.tick(500); st = g.add({ p: 'x', k: 'stuck', secret: SECRET });
  assert.equal(st.result.why, 'foul'); assert.match(st.result.foul, /行けない|探偵のいる場所/, '最初の出来事（ターン2）');
  // 違反の優先: ターン1の行けない移動（②）が、ターン2のつかまえた（④）より先
  g = game(metaOf({ dstart: { a: 'bashamichi', b: 'nissan' } })); g.tick(1000); st = g.start('unga');
  g.tick(1000); st = g.add({ p: 'x', k: 'move', tk: ['walk'], seals: [Y.sealOf(Y.saltOf(SECRET, 1, 0), 'yamashita')] });
  g.tick(100); g.pick('a', 'unga'); st = g.pick('b', 'stay');
  g.tick(500); st = g.add({ p: 'x', k: 'caught', secret: SECRET });
  assert.equal(st.result.why, 'foul'); assert.equal(st.result.t, 1);
  // 札の1歩目が探偵の場所: 記録の形は通るが、検算で反則
  g = game(metaOf({ players: ['x', 'a', 'b', 'c'], dstart: { a: 'bashamichi', b: 'nissan', c: 'kikuna' } })); g.tick(1000); st = g.start('unga');
  g.tick(1000); st = g.add({ p: 'x', k: 'move', tk: ['walk', 'walk'], seals: [Y.sealOf(Y.saltOf(SECRET, 1, 0), 'bashamichi'), Y.sealOf(Y.saltOf(SECRET, 1, 1), 'kannai')] });
  assert.equal(st.phase, 'det');
  st = g.timeout();
  g.tick(500); st = g.add({ p: 'x', k: 'stuck', secret: SECRET });
  assert.equal(st.result.why, 'foul'); assert.match(st.result.foul, /探偵のいる場所/);
  // open の lost は探偵の勝ち（U5）
  g = game(); g.tick(1000); st = g.start('unga');
  for (let t = 1; t <= 16; t++) { g.tick(1000); st = g.move([['air', t % 2 ? 'sakuragi' : 'unga']]); st = g.timeout(); }
  assert.equal(st.phase, 'open');
  g.at(st.start + L.open + L.lostGrace - 1); st = g.add({ p: 'a', k: 'lost' });
  assert.equal(st.phase, 'open', '＋20000 より前の lost は無効');
  g.at(st.start + L.open + L.lostGrace); st = g.add({ p: 'x', k: 'end', secret: SECRET });
  assert.equal(st.phase, 'open', '＋20000 ちょうどの怪盗の記録は無効');
  st = g.add({ p: 'a', k: 'lost' });
  assert.equal(st.result.winner, 'det'); assert.equal(st.result.why, 'lost');
});

test('時間制限なし（U7）: はじめ・怪盗・探偵に締め切りなし。to・lost は効かない。探偵は全員そろうまで待つ。open は時間制限あり', () => {
  const G2 = require('../src/game.js');
  const g = game(metaOf({ untimed: true }));
  let st = g.R();
  assert.equal(st.deadline, null, 'はじめの場所に締め切りなし');
  assert.equal(G2.thiefDuty(G, st, SECRET, T0 + 10 * 3600e3, () => 0), null, '怪盗の端末が自動ではじめの場所を書かない');
  g.at(T0 + 3600e3); st = g.add({ p: 'a', k: 'lost' });
  assert.equal(st.phase, 'start', '1時間たっても lost は効かない');
  st = g.start('unga');
  assert.equal(st.phase, 'thief'); assert.equal(st.deadline, null);
  assert.equal(G2.thiefDuty(G, st, SECRET, T0 + 99 * 3600e3, () => 0), null, '怪盗の端末が自動で動かない');
  assert.equal(G2.duty(null, { log: g.rec.log, after: null }, st, T0 + 99 * 3600e3), null, 'だれも時間切れを書かない');
  g.tick(3600e3); st = g.add({ p: 'a', k: 'lost' });
  assert.equal(st.phase, 'thief', '怪盗の番の lost は効かない');
  g.tick(3600e3); st = g.move([['air', 'sakuragi']]);
  assert.equal(st.phase, 'det', '1時間あとでも怪盗の記録は有効'); assert.equal(st.deadline, null);
  g.tick(3600e3); st = g.add({ p: 'x', k: 'to' });
  assert.equal(st.phase, 'det', 'to は効かない');
  st = g.pick('a', 'stay');
  assert.equal(st.phase, 'det', '1人だけでは進まない');
  g.tick(3600e3); st = g.pick('b', 'stay');
  assert.equal(st.phase, 'thief', '全員そろったら進む'); assert.equal(st.t, 2);
  // 最後まで進めて open は時間制限あり（怪盗の端末が自動で開ける場面）
  for (let t = 2; t <= 16; t++) { g.tick(1000); st = g.move([['air', t % 2 ? 'sakuragi' : 'unga']]); g.tick(1000); g.pick('a', 'stay'); st = g.pick('b', 'stay'); }
  assert.equal(st.phase, 'open'); assert.equal(st.deadline, st.start + Y.CONFIG.limit.open);
  // ふつうの meta は今までどおり
  assert.equal(game().R().deadline, T0 + L.start);
  assert.ok(E.replay(metaOf({ untimed: 'yes' }), {}, G).deadline === T0 + L.start, 'true 以外は時間制限あり');
});
