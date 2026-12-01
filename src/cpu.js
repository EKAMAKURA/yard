/* 横浜ベイの逃走者: 練習モードのコンピューターの探偵（仕様 §9.6）
 * sim.py の考え方: 公開の候補（ヒント）だけを見て、別々の候補を担当して近づく。ときどき（mistake の割合）でたらめに動く。
 * 怪盗の本当の場所は見ない。ブラウザでは window.YYC、Node では module.exports。 */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;

  /**
   * 探偵全員の行き先 {pid: 場所id | 'stay'}。st は再生の状態（det の場面）、G は地図、rnd は乱数
   * 動く前の他の探偵の場所と、先に決めた行き先には入らない（仕様 D2・§9.2 と同じ条件）
   */
  function detPicks(G, st, rnd, mistake) {
    mistake = mistake == null ? 0.15 : mistake;
    const targets = st.poss.length ? st.poss : G.ids;
    const near = (p) => Math.min(...targets.map((q) => (G.dist[st.pos[p]][q] != null ? G.dist[st.pos[p]][q] : 99)));
    const order = st.dets.slice().sort((a, b) => near(a) - near(b) || (a < b ? -1 : 1));
    const before = st.dets.map((p) => st.pos[p]);
    const chosen = {}, taken = new Set();
    for (const p of order) {
      const from = st.pos[p];
      const used = new Set(Object.values(chosen));
      const cands = G.det[from].filter((v) => !before.includes(v) && !used.has(v)).concat([from]);
      if (rnd() < mistake) { const v = cands[Math.floor(rnd() * cands.length)]; chosen[p] = v; continue; }
      const free = targets.filter((q) => !taken.has(q));
      const pool = free.length ? free : targets;
      let tg = pool[0], best = Infinity;
      for (const q of pool) { const d = (G.dist[from][q] != null ? G.dist[from][q] : 99) + rnd() * 0.5; if (d < best) { best = d; tg = q; } }
      taken.add(tg);
      let pick = from; best = Infinity;
      for (const v of cands) { const d = (G.dist[v][tg] != null ? G.dist[v][tg] : 99) + rnd() * 0.3; if (d < best) { best = d; pick = v; } }
      chosen[p] = pick;
    }
    const out = {};
    for (const p of st.dets) out[p] = chosen[p] === st.pos[p] ? 'stay' : chosen[p];
    return out;
  }

  const api = { detPicks };
  if (isNode) module.exports = api;
  else root.YYC = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
