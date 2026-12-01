// 画面コードの通し試験（ブラウザ無しで実行するため、最小限の DOM 代役を使う。仕様 §7-7・§7-8）
// public/index.html の script をそのまま 3 人分の独立した環境で動かす。時計は本物。早送りは試験が記録を直接書く。
// DOM 代役はひらがな麻雀・yeah の試験と同じもの。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const F = require('../src/famnet.js');
const G2 = require('../src/game.js');
const Y = require('../src/rules.js');
const E = require('../src/engine.js');
const { createMock } = require('./mock_rtdb.cjs');
const { combinedRules } = require(path.join(__dirname, '..', '..', 'ゲーム仕様書', 'tools', 'make_rules.cjs'));
const GM = Y.buildMap(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'map.json'), 'utf8')));

// ---- DOM 代役 ----
class Text { constructor(t) { this.nodeType = 3; this.data = String(t); this.parent = null; } get textContent() { return this.data; } }
class El {
  constructor(tag) { this.nodeType = 1; this.tagName = tag.toUpperCase(); this.attrs = {}; this.children = []; this.parent = null; this.ls = {}; this.style = {}; this.value = ''; this.checked = false; this.disabled = false; this._cls = new Set(); }
  get className() { return [...this._cls].join(' '); }
  set className(v) { this._cls = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
  get classList() { const s = this._cls; return { toggle: (c, on) => (on ?? !s.has(c)) ? s.add(c) : s.delete(c), add: (c) => s.add(c), remove: (c) => s.delete(c), contains: (c) => s.has(c) }; }
  get id() { return this.attrs.id; }
  set id(v) { this.attrs.id = v; }
  set innerHTML(v) { this.children = []; this.html = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); }
  setAttribute(k, v) { if (k === 'value') this.value = v; else if (k === 'disabled') this.disabled = true; else if (k === 'class') this.className = v; this.attrs[k] = String(v); }
  get textContent() { return this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this.replaceChildren(new Text(v)); }
  append(...xs) { for (const x of xs) { const n = (x == null || typeof x !== 'object') ? new Text(String(x)) : x; n.parent = this; this.children.push(n); } }
  replaceChildren(...xs) { this.children = []; this.append(...xs); }
  addEventListener(t, f) { (this.ls[t] = this.ls[t] || []).push(f); }
  fire(t, ev) { for (const f of this.ls[t] || []) f(Object.assign({ type: t, target: this, preventDefault() {}, isComposing: false }, ev)); }
  all() { const out = []; const rec = (n) => { for (const c of n.children) if (c.nodeType === 1) { out.push(c); rec(c); } }; rec(this); return out; }
}
const isLocalUrl = (u) => { const h = new URL(String(u)).hostname; return h === '127.0.0.1' || h === 'localhost'; };
const localOnlyFetch = (u, o) => { if (!isLocalUrl(u)) throw new Error('試験で外部に接続しようとしました: ' + u); return globalThis.fetch(u, o); };
class LocalOnlyEventSource extends globalThis.EventSource {
  constructor(u, o) { if (!isLocalUrl(u)) throw new Error('試験で外部に接続しようとしました: ' + u); super(u, o); }
}
function makeEnv(origin, errors, label) {
  const store = new Map();
  const body = new El('body');
  const appEl = new El('div'); appEl.attrs.id = 'app';
  const toastEl = new El('div'); toastEl.attrs.id = 'toast';
  body.append(appEl, toastEl);
  const timers = [];
  const u = new URL(origin);
  const loc = { hash: u.hash, search: u.search, pathname: u.pathname, origin: u.origin, hostname: u.hostname, href: u.href, reload() {} };
  // 受信（SSE）を止められる代役。frozen にすると、その接続の知らせを捨てる（受信が止まった端末のまね）
  const ess = [];
  class FreezableES extends LocalOnlyEventSource {
    constructor(a, b) { super(a, b); this.frozen = false; ess.push(this); }
    addEventListener(t, f) { super.addEventListener(t, (ev) => { if (!this.frozen) f(ev); }); }
  }
  const winL = {};
  const hist = { state: null, pushed: 0, replaceState: () => { loc.hash = ''; }, pushState: (st) => { hist.state = st; hist.pushed++; } };
  const ctx = {
    console: { log() {}, warn() {}, error: (...a) => errors.push(label + ': ' + a.map((x) => (x && x.stack) || x).join(' ')) },
    document: {
      createElement: (t) => new El(t), createTextNode: (t) => new Text(t),
      getElementById: (id) => body.all().find((e) => e.id === id) || null,
      addEventListener() {}, visibilityState: 'visible', body,
    },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    location: loc,
    history: hist,
    navigator: {},
    confirm: () => true, prompt: () => {},
    setTimeout, clearTimeout,
    setInterval: (f, ms) => { const t = setInterval(f, ms); timers.push(t); return t; },
    URL, URLSearchParams, TextEncoder, TextDecoder, crypto: globalThis.crypto, atob, btoa, fetch: localOnlyFetch, EventSource: FreezableES,
    addEventListener: (t, f) => { (winL[t] = winL[t] || []).push(f); },
  };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  return { ctx, appEl, toastEl, store, ess, hist, winL, stop: () => timers.forEach(clearInterval) };
}

const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((x) => x[1]);
async function until(fn, label, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 15)); }
  throw new Error('timeout: ' + label);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const btn = (env, re) => env.appEl.all().find((e) => e.tagName === 'BUTTON' && re.test(e.textContent) && !e.disabled);
const has = (env, re) => re.test(env.appEl.textContent);
const noJunk = (users, where) => users.forEach((u) => assert.ok(!/null|undefined|NaN|\[object/.test(u.appEl.textContent), where + ': ' + u.name + ' の画面に null/undefined/NaN: ' + u.appEl.textContent.slice(0, 300)));
const typeIn = (el, v) => { el.value = v; el.fire('input'); };
const destBtns = (env) => env.appEl.all().filter((e) => e.tagName === 'BUTTON' && e.parent && e.parent.className === 'dests' && !e.disabled);

test('画面: 3人で 入口→待合室（ヒント）→くばる→はじめの場所→怪盗の番→探偵の番（決定）→…→結果→もう一度→中止、あそびかた', { timeout: 180000 }, async () => {
  const PASS = 'ui-yard-pass-0123456789';
  const fk = await F.familyKey(PASS);
  const mock = createMock(combinedRules(fk), { clock: () => Date.now() });
  const dbPort = await mock.listen();
  const db = encodeURIComponent('http://127.0.0.1:' + dbPort);
  const errors = [];
  const names = ['はは', 'ちち', 'むすめ'];
  const users = names.map((name) => {
    const env = makeEnv('http://127.0.0.1:8080/yard/?db=' + db + '&seed=11#' + encodeURIComponent(PASS), errors, name);
    env.name = name;
    for (const s of scripts) vm.runInContext(s, env.ctx, { filename: 'index.html' });
    return env;
  });
  const onUnhandled = (e) => errors.push('unhandled: ' + (e && e.stack || e));
  process.on('unhandledRejection', onUnhandled);
  const server = () => mock.tree()[fk][G2.ID];
  const view = () => G2.derive(server(), GM);
  const pidOf = (u) => u.store.get('tu.pid');
  const userOf = (pid) => users.find((u) => pidOf(u) === pid);
  const REST = 'http://127.0.0.1:' + dbPort + '/' + fk + '/' + G2.ID;
  async function write(a) {
    const { table, st } = view();
    const r = await fetch(REST + '/tables/' + table.id + '/log/a' + table.log.length + '.json', { method: 'PUT', body: JSON.stringify(Object.assign({ f: st.mark, t: { '.sv': 'timestamp' } }, a)) });
    return r.status === 200;
  }
  async function writePick(p, to) {
    const { table, st } = view();
    const n = G2.myVersionCount(table, st.t, p);
    const r = await fetch(REST + '/tables/' + table.id + '/picks/' + st.t + '/' + p + '/v' + n + '.json', { method: 'PUT', body: JSON.stringify({ to, t: { '.sv': 'timestamp' } }) });
    return r.status === 200;
  }
  try {
    for (const [k, u] of users.entries()) {
      assert.ok(has(u, /横浜ベイの逃走者/) && has(u, /箱をあけて入る/), '入口');
      typeIn(u.appEl.all().find((e) => e.tagName === 'INPUT'), u.name);
      u.appEl.all().filter((e) => e.tagName === 'BUTTON' && e.parent && e.parent.className === 'icons')[k].fire('click');
      btn(u, /箱をあけて入る/).fire('click');
    }
    await until(() => users.every((u) => btn(u, /カードをくばる（3人）/)), '待合室に3人');
    noJunk(users, '待合室');
    assert.ok(has(users[0], /ルールカード（3人用/) && has(users[0], /16ターン/), 'ルールカード');
    btn(users[1], /ヒント/).fire('click');
    await until(() => users.every((u) => has(u, /: 出さない/)), 'ヒントの切り替えの共有');
    btn(users[1], /ヒント/).fire('click');
    await until(() => users.every((u) => has(u, /: 出す/)), 'ヒントを出す');
    btn(users[0], /^時間制限: あり$/).fire('click');
    await until(() => users.every((u) => has(u, /時間制限: なし（ゆっくり）/)), '時間制限なしの共有');
    assert.ok(users.every((u) => has(u, /: 出す/)), '時間制限を切り替えてもヒントはそのまま');
    btn(users[0], /^時間制限: なし/).fire('click');
    await until(() => users.every((u) => has(u, /時間制限: あり/)), '時間制限ありに戻す');
    btn(users[2], /カードをくばる（3人）/).fire('click');
    const t1 = await until(() => view().table, '開始');
    assert.equal(t1.meta.players[0], pidOf(users[2])); assert.equal(t1.meta.hints, true);
    let st = view().st;
    const thiefU = userOf(st.thief), dets = st.dets.map(userOf);
    await until(() => has(thiefU, /はじめの場所をえらんでください/), '怪盗のはじめの場所');
    await until(() => dets.every((u) => has(u, /はじめの場所を選んでいます/)), '探偵は待つ');
    noJunk(users, 'はじまり');
    // はじめの場所（えらぶ欄）
    const sel = thiefU.appEl.all().find((e) => e.tagName === 'SELECT');
    const spot = GM.ids.find((i) => !st.dets.map((p) => st.pos[p]).includes(i) && GM.thief[i].walk.length >= 2);
    sel.value = spot; sel.fire('change');
    await until(() => btn(thiefU, /からはじめる/), 'はじめるボタン');
    btn(thiefU, /からはじめる/).fire('click');
    await until(() => view().st.phase === 'thief', '怪盗の番');
    // 怪盗が動く
    await until(() => destBtns(thiefU).length > 0, '行き先');
    destBtns(thiefU)[0].fire('click');
    await until(() => btn(thiefU, /へ動く$/), '動くボタン');
    btn(thiefU, /へ動く$/).fire('click');
    await until(() => view().st.phase === 'det', '探偵の番');
    await until(() => dets.every((u) => has(u, /の探偵（あなた）の番/)), '探偵の画面');
    assert.ok(has(dets[0], /1 (徒歩|電車|船|空|バス)/), '足あと');
    noJunk(users, '探偵の番');
    // 地図のタップ: 丸から少し外れた所を押し、指が8px ぶれても（行って戻って合計16px）タップになる。近くの行き先に吸い寄せる
    {
      const u = dets[0], me = pidOf(u), s0 = view().st;
      const box = u.appEl.all().find((e) => e.className === 'mapbox');
      const inner = box.children.find((e) => e.className === 'mapinner');
      box.getBoundingClientRect = () => ({ left: 0, top: 0 });
      const cam = () => { const m = /translate\(([-\d.e]+)px,([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec(inner.style.transform); return { x: +m[1], y: +m[2], s: +m[3] }; };
      const c0 = cam();
      const v = GM.det[s0.pos[me]].filter((x) => !s0.dets.some((q) => q !== me && s0.pos[q] === x))[0];
      const n = GM.byId[v];
      const sx = c0.x + (n.x + 26) * c0.s, sy = c0.y + (n.y + 10) * c0.s; // 丸（半径18）の外側
      box.fire('pointerdown', { pointerId: 1, clientX: sx, clientY: sy });
      box.fire('pointermove', { pointerId: 1, clientX: sx + 8, clientY: sy });
      box.fire('pointermove', { pointerId: 1, clientX: sx, clientY: sy });
      box.fire('pointerup', { pointerId: 1, clientX: sx, clientY: sy });
      assert.equal(inner.style.transform, 'translate(' + c0.x + 'px,' + c0.y + 'px) scale(' + c0.s + ')', 'ぶれでは地図が動かない');
      box.fire('click', { clientX: sx, clientY: sy });
      await until(() => btn(u, new RegExp('^決定（' + n.name + '）')), '地図のタップで行き先');
      // 地図を動かした指は、タップにならない（選んだ行き先はそのまま）
      box.fire('pointerdown', { pointerId: 2, clientX: 100, clientY: 100 });
      box.fire('pointermove', { pointerId: 2, clientX: 130, clientY: 110 });
      box.fire('pointerup', { pointerId: 2, clientX: 130, clientY: 110 });
      box.fire('click', { clientX: 130, clientY: 110 });
      assert.notEqual(inner.style.transform, 'translate(' + c0.x + 'px,' + c0.y + 'px) scale(' + c0.s + ')', '動かすと地図が動く');
      assert.ok(btn(u, new RegExp('^決定（' + n.name + '）')), '動かしたあとも行き先はそのまま');
      // 戻る（左端スワイプ）: ゲーム中はページから出ない
      assert.ok(u.hist.pushed >= 1 && u.hist.state && u.hist.state.yyGuard, 'ゲーム中は履歴を1つ足してある');
      const before = u.hist.pushed;
      u.hist.state = null;
      (u.winL.popstate || []).forEach((f) => f({}));
      assert.equal(u.hist.pushed, before + 1, '戻ると履歴を足し直す');
      assert.match(u.toastEl.textContent, /ゲーム中は戻れません/);
    }
    // 探偵: 1人は行き先、1人はとどまる → 決定 → 全員そろって次へ
    destBtns(dets[0])[0].fire('click');
    await until(() => btn(dets[0], /^決定（/), '決定ボタン');
    btn(dets[0], /^決定（/).fire('click');
    await until(() => has(dets[0], /決定: /), '決定した');
    btn(dets[1], /^ここにとどまる$/).fire('click');
    await until(() => btn(dets[1], /^決定（とどまる）/), '決定（とどまる）');
    btn(dets[1], /^決定（とどまる）/).fire('click');
    await until(() => view().st.phase !== 'det', '全員そろって次へ');
    // 早送り: 怪盗の秘密（怪盗の端末の localStorage）で記録を書く
    const tid = view().table.id;
    const secret = thiefU.store.get('yy.secret.' + tid);
    {
      const lag = dets[0], nES = lag.ess.length;
      const s1 = view().st;
      assert.equal(s1.phase, 'thief', '（試験の前提）2ターン目の怪盗の番');
      lag.ess[lag.ess.length - 1].frozen = true; // この端末だけ受信が止まる
      const mv = Y.thiefMoves(GM, E.thiefPos(GM, s1, secret), s1.dets.map((p) => s1.pos[p]));
      await write(Object.assign({ p: s1.thief }, E.makeMove(s1, secret, [mv[0]])));
      await until(() => dets[1].appEl.textContent.includes('ターン ' + s1.t + ' /') && view().st.phase === 'det', 'ほかの端末には届く');
      await until(() => lag.ess.length > nES, '見張りがつなぎ直す', 15000);
      await until(() => view().st.phase === 'det' && has(lag, /の探偵（あなた）の番/) && destBtns(lag).length > 0, '止まっていた端末に届く', 8000);
    }
    assert.ok(Y.isHex(secret, 32), '秘密は怪盗の端末だけにある');
    assert.ok(dets.every((u) => !u.store.get('yy.secret.' + tid)), '探偵の端末に秘密は無い');
    let sawReveal = false;
    for (let g = 0; g < 120; g++) {
      st = view().st;
      if (st.phase === 'final') break;
      if (st.phase === 'thief') {
        const a = G2.thiefDuty(GM, st, secret, -Infinity, () => 0);
        if (a) { await until(() => view().st.mark !== st.mark, '怪盗の端末が自動で書く'); continue; }
        const at = E.thiefPos(GM, st, secret);
        const mv = Y.thiefMoves(GM, at, st.dets.map((p) => st.pos[p]));
        await write(Object.assign({ p: st.thief }, E.makeMove(st, secret, [mv[0]])));
      } else if (st.phase === 'det') {
        if (st.cfg.reveals.includes(st.t) && !sawReveal) { const at = st.trail[st.trail.length - 1].at; const nm = GM.byId[at].name; await until(() => users.every((u) => u.appEl.textContent.includes('・' + nm)), '公開（足あとに場所の名前）'); sawReveal = true; }
        for (const p of st.dets) await writePick(p, 'stay');
      } else if (st.phase === 'open') {
        await until(() => view().st.phase === 'final', '怪盗の端末が封を開ける');
      }
      await sleep(30);
    }
    st = view().st;
    assert.equal(st.phase, 'final');
    assert.equal(st.result.verified, true); assert.notEqual(st.result.why, 'foul');
    await until(() => users.every((u) => has(u, /逃げ切り！|つかまえた！|探偵チームの勝ち/) && has(u, /怪盗の逃げ道/)), '結果の画面');
    noJunk(users, '結果');
    // もう一度（2人同時でも1つ）→ 中止
    const oldTid = view().table.id;
    btn(users[0], /^もう一度$/).fire('click');
    btn(users[1], /^もう一度$/).fire('click');
    await until(() => server().current && server().current !== oldTid, '2ゲーム目');
    await until(() => users.every((u) => has(u, /はじまり/)), '2ゲーム目の画面');
    users[1].appEl.all().find((e) => e.tagName === 'BUTTON' && /ゲームを中止して待合室に戻す/.test(e.textContent)).fire('click');
    await until(() => users.every((u) => has(u, /テーブルについた人/)), '中止で待合室へ');
    btn(users[2], /^あそびかた$/).fire('click');
    await until(() => has(users[2], /乗り物/) && has(users[2], /2駅先まで/), 'あそびかた');
    btn(users[2], /^とじる$/).fire('click');
    await until(() => has(users[2], /テーブルについた人/), 'とじる');
    noJunk(users, 'おしまい');
    await sleep(300);
    assert.deepEqual(errors, [], '実行時エラーが無い');
  } finally {
    process.off('unhandledRejection', onUnhandled);
    users.forEach((u) => { u.stop(); u.ctx.__closed = true; });
    mock.close();
  }
});

test('画面: 練習モード（1台・コンピューターの探偵5人）で最後まで通る', { timeout: 180000 }, async () => {
  const errors = [];
  const env = makeEnv('http://127.0.0.1:8080/yard/?seed=5', errors, 'ひとり');
  for (const s of scripts) vm.runInContext(s, env.ctx, { filename: 'index.html' });
  typeIn(env.appEl.all().find((e) => e.tagName === 'INPUT'), 'ひとり');
  btn(env, /^練習モード$/).fire('click');
  await until(() => has(env, /探偵の人数/), '練習の設定');
  btn(env, /^5人$/).fire('click');
  btn(env, /^はじめる$/).fire('click');
  await until(() => has(env, /はじめの場所をえらんでください/), 'はじめの場所');
  const sel = env.appEl.all().find((e) => e.tagName === 'SELECT');
  sel.value = sel.children[1].attrs.value; sel.fire('change');
  btn(env, /からはじめる/).fire('click');
  for (let g = 0; g < 600 && !has(env, /怪盗の逃げ道/); g++) {
    if (has(env, /怪盗（あなた）の番/)) {
      const d = destBtns(env);
      if (d.length) { d[0].fire('click'); const m = btn(env, /へ動く$/); if (m) m.fire('click'); }
    }
    await sleep(100);
  }
  assert.ok(has(env, /怪盗の逃げ道/), '結果まで通った: ' + env.appEl.textContent.slice(0, 200));
  assert.ok(has(env, /逃げ切り！|つかまえた！|探偵チームの勝ち/));
  assert.ok(!has(env, /食い違い/), '反則にならない');
  assert.ok(btn(env, /もう一度（練習）/));
  btn(env, /練習をやめる/).fire('click');
  await until(() => !has(env, /怪盗の逃げ道/), '練習をやめる');
  assert.ok(has(env, /箱をあけて入る/), '入口に戻る');
  env.stop();
  assert.deepEqual(errors, []);
});
