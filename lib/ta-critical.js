// 抵扣價推演（Yoda 12-02「我看不懂你在畫什麼」：demo ta_抵扣價推演_demo.html 移植進 /ta；取代 12-01 的三層臨界線）。純函式，瀏覽器端算。
// 假設：從下一根起每根收盤都等於 X（日K＝每天、週K＝每週）。C＝收盤陣列（只放已收完的 K）、t＝最後一根已收完的 K、ns＝[s, m, l]（s<m<l，SMA）、H＝往後推幾根（20）
// 排列定義＝網站「排」徽章 Skillnalyze_symbol.py _ma_group（L1045 彎向、L1058–1059）：
//   多頭排列＝收盤 > SMA_s > SMA_m > SMA_l 且三條都往上彎（SMA_t − SMA_{t−1} > 0 ⇔ C_t > C_{t−N}）；空頭反過來
// 第 k 根：每個條件都是 a·X + b > 0 → 多頭排列成立＝X > U(k)、空頭排列＝X < D(k)（k≥s 時短均線全是 X、等於收盤 → 不成立）
//   SMA_N＝(min(k,N)·X ＋ 還沒被扣掉的已知收盤和)/N；往上彎⇔ X > 第 k 根要扣掉的已知收盤 C[t+k−N]（k≤N）；k>N 扣掉的是 X → 走平
// a＝現價（t 的收盤）；b＝min U(k)（H 根內出現多頭排列的最低收盤）＋第幾根 bk；c＝max D(k)（空頭排列的最高收盤）＋ck；精確線性解、不用網格
// 參考實作（另寫一份的 python）：demo 夾 ref.py；固定樣本 tests/fixtures/ta_critical_ref.json，測試 tests/ta_critical.cjs
const r6 = (x) => Math.round(x * 1e6) / 1e6;   // 比大小前去浮點雜訊（同 analyze_symbol 的 6 位小數）

// 第 t 根的實際狀態（網站同一套）：[完全排列 1/-1/0, 三線彎向 1/-1/0, 短 vs 中 1/-1/0]
export function alignAt(C, t, ns) {
  const S = ns.map((N) => { let x = 0; for (let i = t - N + 1; i <= t; i++) x += C[i]; return r6(x / N); });
  const sl = ns.map((N) => r6((C[t] - C[t - N]) / N)), cr = r6(C[t]);
  const all = sl.every((v) => v > 0) ? 1 : sl.every((v) => v < 0) ? -1 : 0;
  const full = all === 1 && cr > S[0] && S[0] > S[1] && S[1] > S[2] ? 1 : all === -1 && cr < S[0] && S[0] < S[1] && S[1] < S[2] ? -1 : 0;
  return [full, all, S[0] > S[1] ? 1 : S[0] < S[1] ? -1 : 0];
}

export function crit(C, t, ns, H = 20) {
  const [s, m, l] = ns;
  if (!(t >= l && t < C.length)) return null;
  const sumR = (i0, i1) => { let x = 0; for (let i = i0; i <= i1; i++) x += C[i]; return x; };
  const S = ns.map((N) => sumR(t - N + 1, t) / N);
  const [now, now1, now2] = alignAt(C, t, ns);
  const ded = ns.map((N, j) => ({ j, N, i: t - N + 1, c: C[t - N + 1] }));
  const ks = [];
  for (let k = 1; k <= H; k++) {
    // SMA_N(k) = A[j]·X + B[j]
    const A = ns.map((N) => Math.min(k, N) / N);
    const B = ns.map((N) => (k < N ? sumR(t + k - N + 1, t) : 0) / N);
    const side = (sg) => {   // sg=1 多方、-1 空方；回 { x, why }
      let lo = -Infinity, hi = Infinity, why = null;
      const add = (a, b, tag) => {   // 條件 sg·(a·X + b) > 0
        a *= sg; b *= sg;
        if (a > 0) lo = Math.max(lo, -b / a);
        else if (a < 0) hi = Math.min(hi, -b / a);
        else if (!(b > 0) && !why) why = tag;
      };
      // 收盤 vs 短：乘上 s 寫成 (s−k)·X − 已知和 → 門檻＝剩下已知收盤的平均（k＝s−1 時剛好＝現價，不帶浮點誤差）；k≥s 時短均線全是 X，不可能嚴格成立
      add(s - Math.min(k, s), -(k < s ? sumR(t + k - s + 1, t) : 0), { type: "cls" });
      add(A[0] - A[1], B[0] - B[1], { type: "eq", p: 0 });   // 短 vs 中
      add(A[1] - A[2], B[1] - B[2], { type: "eq", p: 1 });   // 中 vs 長
      ns.forEach((N, j) => {
        if (k > N) { if (!why) why = { type: "flat", j, N }; return; }
        add(1, -C[t + k - N], null);   // 第 k 根要扣掉的已知那根
      });
      if (why) return { x: null, why };
      if (!(lo < hi)) return { x: null, why: { type: "empty" } };
      if (sg === -1 && !(hi > 0)) return { x: null, why: { type: "neg" } };   // 要收在 0 以下才成立＝價格上不可能
      return { x: sg === 1 ? lo : hi };
    };
    const u = side(1), d = side(-1);
    ks.push({ k, U: u.x, Uw: u.why || null, D: d.x, Dw: d.why || null });
  }
  // b／c：U 取最小、D 取最大；同值取最早那根（嚴格比較）
  let b = null, bk = null, c = null, ck = null;
  for (const q of ks) {
    if (q.U != null && (b == null || q.U < b)) { b = q.U; bk = q.k; }
    if (q.D != null && (c == null || q.D > c)) { c = q.D; ck = q.k; }
  }
  // a 路徑：之後每根都收在現價，把現價直接接在序列後面算三條 SMA；狀態用 alignAt（網站同一套 6 位小數，不拿門檻比）
  const e = C.slice(t - l, t + 1), e0 = e.length - 1, path = [];
  for (let k = 1; k <= H; k++) {
    e.push(C[t]);
    const i = e0 + k;
    path.push({ k, ma: ns.map((N) => { let x = 0; for (let z = i - N + 1; z <= i; z++) x += e[z]; return x / N; }), al: alignAt(e, i, ns) });
  }
  return { t, now, now1, now2, S, close: C[t], ded, ks, b, bk, c, ck, path, C, ns, H };
}
// 第 k 根之後（k＝0…H）三條均線「下一根要扣掉的那根」：index t+k+1−N（> t 的是推演出來、收在現價的那根）
export const dedAt = (r, k) => r.ns.map((N, j) => ({ j, N, i: r.t + k + 1 - N }));
// 回看統計：第 t 根收盤由下往上穿過前一根算出的「三個抵扣價的最高價」L＝max(C[t−N])：C[t−1] ≤ L < C[t]（空方對稱：C[t−1] ≥ min(C[t−N]) > C[t]）
// 之後 H 根內 (a) 出現完全排列的根數、(b) 第 H 根三線仍全部同向彎；基準＝全部日子。只收 t−1≥l 且 t+H≤最後一根
// ev＝每次都算；nd＝不重複計：算進去的那次之後 H 根內再出現的同向事件不另計（各次的 H 根觀察期互不重疊）
export function lookback(C, ns, Hs) {
  const n = C.length, l = ns[2], st = [];
  for (let t = 0; t < n; t++) st.push(t >= l ? alignAt(C, t, ns) : null);
  const out = {};
  for (const sg of [1, -1]) {
    out[sg] = Hs.map((H) => {
      const z = { H, ev: [0, 0, 0], nd: [0, 0, 0], base: [0, 0, 0] };   // [樣本, (a), (b)]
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
