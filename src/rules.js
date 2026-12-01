/* YOKOHAMA YARD: 地図・移動・人数ごとの設定・封（SHA-256）・ヒントの候補（仕様 docs/01_spec.md §1〜§3）
 * 純粋な計算だけ。地図は引数で受ける（ブラウザではビルドで埋め込んだ window.YY_MAP）。
 * ブラウザでは window.YYR、Node では module.exports。 */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;

  // ---- 人数ごとの設定（あとで調整する数字はここだけ。原本 §4） ----
  const CONFIG = {
    minPlayers: 3, maxPlayers: 6,
    turns: (d) => 20 - d * 2,                       // 探偵 d 人のターン数
    doubles: (d) => Math.min(2, Math.max(0, d - 2)), // 2回動ける札
    revealEvery: 4,                                  // 公開は4の倍数のターン
    trainThief: 2, trainDet: 1,                      // 電車で動ける駅の数
    limit: { start: 40000, thief: 25000, det: 40000, // 考える時間（遊んだ感想で各10秒のばした、2026-12-01）
             revealShow: 3000, open: 15000, lostGrace: 20000 },
  };
  /** 探偵 d 人の設定 {turns, doubles, reveals[]} */
  function settingsFor(d) {
    const turns = CONFIG.turns(d);
    const reveals = [];
    for (let t = CONFIG.revealEvery; t <= turns; t += CONFIG.revealEvery) reveals.push(t);
    return { turns, doubles: CONFIG.doubles(d), reveals };
  }

  // ---- 地図と移動（sim.py の build と同じ考え方） ----
  const TICKETS = ['walk', 'train', 'ship', 'air', 'bus'];
  const TRAIN_LINES = ['toyoko', 'jr', 'blue'];
  const DET_TICKETS = ['walk', 'train', 'ship'];
  /**
   * 地図 M から移動の表を作る。戻り値 { ids[], byId{id: node}, thief{id: {ticket: [行き先]}}, det{id: [行き先（乗り物は問わない）]}, dist{a: {b: 探偵の手数}} }
   * 行き先は ids の順（map.json の nodes の順）に並べる（決定性）
   */
  function buildMap(M) {
    const ids = M.nodes.map((n) => n.id), byId = {}, order = {};
    M.nodes.forEach((n, i) => { byId[n.id] = n; order[n.id] = i; });
    const mk = (reach) => {
      const mv = {};
      for (const i of ids) { mv[i] = {}; for (const t of TICKETS) mv[i][t] = new Set(); }
      for (const [a, b] of M.walk) { mv[a].walk.add(b); mv[b].walk.add(a); }
      for (const [k, line] of Object.entries(M.lines)) {
        const t = TRAIN_LINES.includes(k) ? 'train' : k;
        const r = t === 'train' ? reach : 1;
        line.forEach((s, i) => { for (let j = Math.max(0, i - r); j <= Math.min(line.length - 1, i + r); j++) if (j !== i) mv[s][t].add(line[j]); });
      }
      const out = {};
      for (const i of ids) { out[i] = {}; for (const t of TICKETS) out[i][t] = Array.from(mv[i][t]).sort((a, b) => order[a] - order[b]); }
      return out;
    };
    const thief = mk(CONFIG.trainThief);
    const d1 = mk(CONFIG.trainDet);
    const det = {};
    for (const i of ids) { const s = new Set(); for (const t of DET_TICKETS) for (const v of d1[i][t]) s.add(v); det[i] = Array.from(s).sort((a, b) => order[a] - order[b]); }
    // 探偵の手数（幅優先）
    const dist = {};
    for (const s of ids) {
      const d = { [s]: 0 }, q = [s];
      for (let h = 0; h < q.length; h++) for (const v of det[q[h]]) if (!(v in d)) { d[v] = d[q[h]] + 1; q.push(v); }
      dist[s] = d;
    }
    return { ids, byId, order, thief, det, detByTicket: d1, dist };
  }
  /** 怪盗が場所 from から行ける [乗り物, 行き先]（探偵のいる場所 block は除く） */
  function thiefMoves(G, from, block) {
    const b = new Set(block || []), out = [];
    for (const t of TICKETS) for (const v of G.thief[from][t]) if (!b.has(v)) out.push([t, v]);
    return out;
  }
  /** ヒントの候補の更新（原本 §6）: いまの候補 poss から乗り物 t で行ける場所。探偵のいる場所は除く。ids の順 */
  function stepPoss(G, poss, t, block) {
    const b = new Set(block || []), s = new Set();
    for (const p of poss) for (const v of G.thief[p][t]) if (!b.has(v)) s.add(v);
    return G.ids.filter((i) => s.has(i));
  }

  // ---- 封（SHA-256。標準の手順どおりの小さな実装。同期で使う） ----
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  function utf8(s) {
    const out = [];
    for (const ch of String(s)) {
      let c = ch.codePointAt(0);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return out;
  }
  /** SHA-256 の16進（文字列は UTF-8 で） */
  function sha256(str) {
    const bytes = utf8(str), bitLen = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    const hi = Math.floor(bitLen / 0x100000000), lo = bitLen >>> 0;
    bytes.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255, (lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
    const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const W = new Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let off = 0; off < bytes.length; off += 64) {
      for (let i = 0; i < 16; i++) W[i] = (bytes[off + 4 * i] << 24) | (bytes[off + 4 * i + 1] << 16) | (bytes[off + 4 * i + 2] << 8) | bytes[off + 4 * i + 3];
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
        const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25), ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K[i] + W[i]) | 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22), mj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + mj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    return H.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
  }
  /** 塩（ターン t の n 歩目。はじめの場所は t=0,n=0） */
  const saltOf = (secret, t, n) => sha256(secret + ':' + t + ':' + n);
  /** 封 */
  const sealOf = (salt, id) => sha256(salt + ':' + id);
  /** 封を開ける: 塩を知っていれば、どの場所の封かを ids から探す（無ければ null） */
  function openSeal(G, salt, seal) { for (const id of G.ids) if (sealOf(salt, id) === seal) return id; return null; }
  const isHex = (s, n) => typeof s === 'string' && s.length === n && /^[0-9a-f]+$/.test(s);

  const api = { CONFIG, settingsFor, TICKETS, DET_TICKETS, buildMap, thiefMoves, stepPoss, sha256, saltOf, sealOf, openSeal, isHex };
  if (isNode) module.exports = api;
  else root.YYR = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
