// 均線臨界點（Yoda 12-01「全部做」：demo ta_均線臨界點_demo.html 1201d 移植進 /ta）。純函式，瀏覽器端算。
//   假設 A：從下一根起每根收盤都等於 X（日K＝每天、週K＝每週）。C＝收盤陣列（只放已收完的 K）、t＝最後一根已收完的 K、ns＝[s, m, l]（s<m<l，SMA）
//   排列定義＝網站「排」徽章 Skill\analyze_symbol.py _ma_group（L1045 彎向、L1058–1059）：
//     完全多頭排列＝收盤 > SMA_s > SMA_m > SMA_l 且三條都往上彎（SMA_t − SMA_{t−1} > 0 ⇔ C_t > C_{t−N}）；空頭反過來
//   三層臨界價（第 k 根，k＝1…m−1）：
//     ③ 完全排列：收盤>短、短>中>長、三線同向彎，每個條件都是 a·X + b > 0 → 多方 (U, ∞)、空方 (−∞, D)
//     ② 短 vs 中：SMA_s(k) = SMA_m(k) 的那個價 X2；收在上面＝短在中之上、下面＝短在中之下
//     ① 三線同向彎：U1＝三個抵扣價最高（收在上面＝全部上彎）、D1＝最低（收在下面＝全部下彎）
//   第 k 根：SMA_N＝(min(k,N)·X ＋ 還沒被扣掉的已知收盤和)/N；往上彎⇔ X > 第 k 根要扣掉的已知收盤 C[t+k−N]（k≤N）；k>N 扣掉的是 X → 走平
//   參考實作（另寫一份的 python）：demo 夾 ref.py；固定樣本 tests/fixtures/ta_critical_ref.json，測試 tests/ta_critical.cjs
const r6 = (x) => Math.round(x * 1e6) / 1e6;   // 比大小前去浮點雜訊（同 analyze_symbol 的 6 位小數）

// 第 t 根的實際狀態（網站同一套）：[完全排列 1/-1/0, 三線彎向 1/-1/0, 短 vs 中 1/-1/0]
export function alignAt(C, t, ns) {
  const S = ns.map((N) => { let x = 0; for (let i = t - N + 1; i <= t; i++) x += C[i]; return r6(x / N); });
  const sl = ns.map((N) => r6((C[t] - C[t - N]) / N)), cr = r6(C[t]);
  const all = sl.every((v) => v > 0) ? 1 : sl.every((v) => v < 0) ? -1 : 0;
  const full = all === 1 && cr > S[0] && S[0] > S[1] && S[1] > S[2] ? 1 : all === -1 && cr < S[0] && S[0] < S[1] && S[1] < S[2] ? -1 : 0;
  return [full, all, S[0] > S[1] ? 1 : S[0] < S[1] ? -1 : 0];
}

// 回 { t, now, now1, now2, S, close, ded, ks:[{k, U, Ub, Uw, D, Db, Dw, U1, D1, X2, X2all}], C, ns }；t 不夠長（t<l）回 null
export function crit(C, t, ns) {
  const [s, m, l] = ns;
  if (!(t >= l && t < C.length)) return null;
  const sumR = (i0, i1) => { let x = 0; for (let i = i0; i <= i1; i++) x += C[i]; return x; };
  const S = ns.map((N) => sumR(t - N + 1, t) / N);
  const [now, now1, now2] = alignAt(C, t, ns);
  const ded = ns.map((N, j) => ({ j, N, i: t - N + 1, c: C[t - N + 1] }));
  const ks = [];
  for (let k = 1; k <= m - 1; k++) {
    // SMA_N(k) = A[j]·X + B[j]
    const A = ns.map((N) => Math.min(k, N) / N);
    const B = ns.map((N) => (k < N ? sumR(t + k - N + 1, t) : 0) / N);
    const side = (sg) => {   // sg=1 多方、-1 空方；回 { x, bind, why }
      let lo = -Infinity, hi = Infinity, bLo = null, bHi = null, why = null;
      const add = (a, b, tag) => {   // 條件 sg·(a·X + b) > 0
        a *= sg; b *= sg;
        if (a > 0) { const x = -b / a; if (x > lo) { lo = x; bLo = tag; } }
        else if (a < 0) { const x = -b / a; if (x < hi) { hi = x; bHi = tag; } }
        else if (!(b > 0) && !why) why = tag.type === "cls" ? { type: "cls" } : { type: "eq", p: tag.p };
      };
      add(1 - A[0], -B[0], { type: "cls" });                 // 收盤 vs 短（k≥s 時短均線全是 X，不可能嚴格成立）
      add(A[0] - A[1], B[0] - B[1], { type: "ord", p: 0 });   // 短 vs 中
      add(A[1] - A[2], B[1] - B[2], { type: "ord", p: 1 });   // 中 vs 長
      ns.forEach((N, j) => {
        if (k > N) { if (!why) why = { type: "flat", j, N }; return; }
        const i = t + k - N;   // 第 k 根要扣掉的已知那根
        add(1, -C[i], { type: "slope", j, N, i, c: C[i] });
      });
      if (why) return { x: null, why };
      if (!(lo < hi)) return { x: null, why: { type: "empty" } };
      if (sg === -1 && !(hi > 0)) return { x: null, why: { type: "neg", x: hi } };   // 要收在 0 以下才成立＝價格上不可能
      return sg === 1 ? { x: lo, bind: bLo, hi: hi < Infinity ? hi : null } : { x: hi, bind: bHi, lo: lo > -Infinity ? lo : null };
    };
    const u = side(1), d = side(-1);
    // ①：k≤s 時三個抵扣價都是已知收盤；k>s 短均線走平 → 算不出
    const dc = k <= s ? ns.map((N) => C[t + k - N]) : null;
    // ②：k<m 時 A0>A1，交叉價唯一；≤0＝任何正價都是短在中之上（X2all），之下不可能
    const x2 = (B[1] - B[0]) / (A[0] - A[1]);
    ks.push({ k, U: u.x, Ub: u.bind || null, Uw: u.why || null, D: d.x, Db: d.bind || null, Dw: d.why || null,
      U1: dc ? Math.max(...dc) : null, D1: dc ? Math.min(...dc) : null, X2: x2 > 0 ? x2 : null, X2all: !(x2 > 0) });
  }
  return { t, now, now1, now2, S, close: C[t], ded, ks, C, ns };
}

// 每根收在現價：直接把現價接 k 根，用 alignAt（網站同一套 6 位小數）判定各層第幾根成立；不拿門檻比，免得浮點把「剛好相等」判成成立
// 這時第 s−1 根起短均線＝收盤（③ 不可能）、第 s 根起短均線走平（① 不可能）、第 m−1 根起短＝中（② 不可能）
export function holdAt(r) {
  if (!r) return null;
  const { C, t, ns } = r, e = C.slice(t - ns[2], t + 1), b = e.length - 1, h = { u3: null, d3: null, u2: null, d2: null, u1: null, d1: null };
  for (let k = 1; k < ns[1]; k++) {
    e.push(C[t]);
    const a = alignAt(e, b + k, ns);
    [["u3", "d3"], ["u1", "d1"], ["u2", "d2"]].forEach(([u, d], j) => { if (a[j] === 1 && h[u] == null) h[u] = k; if (a[j] === -1 && h[d] == null) h[d] = k; });
  }
  return h;
}

// 回看統計：第 t 根收盤由下往上穿過前一根算出的 ① 上緣 L＝max(C[t−N])：C[t−1] ≤ L < C[t]（空方對稱：C[t−1] ≥ min(C[t−N]) > C[t]）
// 之後 H 根內 (a) 出現完全排列的根數、(b) 第 H 根三線仍全部同向彎；基準 base＝全部日子。只收 t−1≥l 且 t+H≤最後一根
// ev＝每次都算；nd＝不重複計：算進去的那次之後 H 根內再出現的同向事件不另計（各次的 H 根觀察期互不重疊）。每格 [樣本, (a), (b)]
export function lookback(C, ns, Hs) {
  const n = C.length, l = ns[2], st = [];
  for (let t = 0; t < n; t++) st.push(t >= l ? alignAt(C, t, ns) : null);
  const out = {};
  for (const sg of [1, -1]) {
    out[sg] = Hs.map((H) => {
      const z = { H, ev: [0, 0, 0], nd: [0, 0, 0], base: [0, 0, 0] };
      let last = -Infinity;
      for (let t = l + 1; t + H < n; t++) {
        let a = 0; for (let i = t + 1; i <= t + H; i++) if (st[i][0] === sg) { a = 1; break; }
        const b = st[t + H][1] === sg ? 1 : 0;
        z.base[0]++; z.base[1] += a; z.base[2] += b;
        const lv = (sg > 0 ? Math.max : Math.min)(...ns.map((N) => C[t - N]));
        if (sg > 0 ? C[t - 1] <= lv && lv < C[t] : C[t - 1] >= lv && lv > C[t]) {
          z.ev[0]++; z.ev[1] += a; z.ev[2] += b;
          if (t - last > H) { z.nd[0]++; z.nd[1] += a; z.nd[2] += b; last = t; }
        }
      }
      return z;
    });
  }
  return out;
}
