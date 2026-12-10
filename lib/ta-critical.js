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
  // b／c：U 取最小、D 取最大；數學上同值（只差浮點雜訊 1e-9 相對）取最早那根
  const pick = (key, sg) => {
    const v = ks.filter((q) => q[key] != null);
    if (!v.length) return [null, null];
    const m = sg * Math.max(...v.map((q) => sg * q[key])), q = v.find((z) => sg * (m - z[key]) <= 1e-9 * Math.abs(m));
    return [q[key], q.k];
  };
  const [b, bk] = pick("U", -1), [c, ck] = pick("D", 1);
  // a 路徑：之後每根都收在現價（simPath）
  return { t, now, now1, now2, S, close: C[t], ded, ks, b, bk, c, ck, path: simPath(C, t, ns, C[t], H), C, ns, H };
}
// 之後每根都收在 X：把 X 直接接在序列後面算三條 SMA；狀態用 alignAt（網站同一套 6 位小數，不拿門檻比）。a 路徑與播放的 a／b／c 情境都走這一份
export function simPath(C, t, ns, X, H = 20) {
  const e = C.slice(t - ns[2], t + 1), e0 = e.length - 1, path = [];
  for (let k = 1; k <= H; k++) {
    e.push(X);
    const i = e0 + k;
    path.push({ k, ma: ns.map((N) => { let x = 0; for (let z = i - N + 1; z <= i; z++) x += e[z]; return x / N; }), al: alignAt(e, i, ns) });
  }
  return path;
}
// b／c 的顯示價＝播放價（sg＝1 b、-1 c）：b 進位、c 捨去到 2 位；判法嚴格大於／小於（6 位小數），剛好落在門檻上不成立 → 再往外一檔 0.01（最多再兩檔）。
// 回 { v, k（收在 v 時第一次出現排列的那根＝摘要寫的「第幾根」，跟播放同一條路徑）, path }；算不出回 null（12-02 審查：b 剛好是 2 位小數時播放 20 根都不成排列）
export function crShow(r, sg) {
  const x = sg > 0 ? r.b : r.c;
  if (x == null) return null;
  const v0 = sg > 0 ? pxUp(x) : pxDn(x);
  for (let z = 0, v = v0; z < 3; z++, v = Math.round(v * 100 + sg) / 100) {
    const path = simPath(r.C, r.t, r.ns, v, r.H), hit = path.find((q) => q.al[0] === sg);
    if (hit) return { v, k: hit.k, path };
  }
  return { v: v0, k: sg > 0 ? r.bk : r.ck, path: null };   // 三個價都不成立（只有手改 b／c 的測試會走到）：照舊
}
// 播放情境（12-02 Yoda「a／b／c 三種情況推演動畫」）：a＝每根收在現價、b／c＝收在顯示的 b／c（crShow）；
// 回一份跟 r 同形的物件（close＝這個情境的收盤、path＝simPath），pathTxt 直接吃；b／c 算不出回 null
export function crScen(r, sc) {
  if (sc === "a") return { ...r, sc };
  const w = sc === "b" || sc === "c" ? crShow(r, sc === "b" ? 1 : -1) : null;
  return w && { ...r, sc, close: w.v, path: w.path || simPath(r.C, r.t, r.ns, w.v, r.H) };
}
// 播放位置 p（第幾根、帶小數）在逐根座標 P（P[k]＝第 k 根的 [x, y]）上的位置：兩根之間線性內插＝黃點／線頭連續移動
export function lerpPts(P, p) {
  const n = P.length - 1, q = Math.max(0, Math.min(n, p)), i = Math.min(n - 1, Math.floor(q)), f = q - i;
  return n < 1 ? P[0] : [P[i][0] + (P[i + 1][0] - P[i][0]) * f, P[i][1] + (P[i + 1][1] - P[i][1]) * f];
}
// 模擬價（12-10，量價分析.html wigPath 移植）：播放時的白色虛線，只是示意——均線、b／a／c 照情境價 X 算、不吃這條。
// seed＝商品|週期|情境（起伏樣子固定、可重現）；快取另含最後收完那根的時間 tm／收盤／情境價，即時 K 換進來就重算。
// 起伏＝往 0 拉回的隨機走 z＝0.55z＋amp·(2rnd−1)，amp＝0.35×近 20 根平均 |Δ收盤|；回 H＋1 個價：[0]＝C[t]、[H]＝X（線性扣掉 ns[H] 讓終點剛好落在情境價）
const WIG = new Map();
export function wigPath(C, t, seed, X, H = 20, tm = "") {
  const ck = seed + "|" + tm + "|" + C[t] + "|" + X;
  if (WIG.has(ck)) return WIG.get(ck);
  let h = 2166136261;   // FNV-1a
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const rnd = () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
  let d = 0, m = 0;
  for (let j = Math.max(1, t - 19); j <= t; j++) { d += Math.abs(C[j] - C[j - 1]); m++; }
  const amp = (0.35 * d) / (m || 1), ns = [0];
  for (let k = 1, z = 0; k <= H; k++) { z = 0.55 * z + amp * (rnd() * 2 - 1); ns.push(z); }
  const w = ns.map((v, k) => (k === 0 ? C[t] : k === H ? X : X + v - (ns[H] * k) / H));
  if (WIG.size > 200) WIG.clear();
  WIG.set(ck, w);
  return w;
}
// 按情境鈕：換情境或同一顆再按都從第 0 根重播（run＋1 讓播放迴圈重起）；減少動態直接到最後一根
export const crStart = (s, key, sc, H, red) => ({ key, sc, k: red ? H : 0, on: true, play: !red, run: (s.key === key ? s.run : 0) + 1 });
// 第 k 根之後（k＝0…H）三條均線「下一根要扣掉的那根」：index t+k+1−N（> t 的是推演出來、收在現價的那根）
export const dedAt = (r, k) => r.ns.map((N, j) => ({ j, N, i: r.t + k + 1 - N }));
// 顯示用價位：b 無條件進位、c 無條件捨去到 2 位（crShow 再確認收在這個價一定成立）
export const pxUp = (v) => Math.ceil(v * 100 - 1e-6) / 100, pxDn = (v) => Math.floor(v * 100 + 1e-6) / 100;
// 狀態一句（al＝alignAt 的 [排列, 彎向, 短 vs 中]）；ma／pm＝這根與上一根三條均線（推演路徑才給）：三條疊在一起、都走平時照實寫
export function stateTxt(al, ma, pm) {
  if (al[0]) return al[0] > 0 ? "多頭排列（收盤＞短＞中＞長、三條都往上彎）" : "空頭排列（收盤＜短＜中＜長、三條都往下彎）";
  const eq3 = ma && r6(ma[0]) === r6(ma[1]) && r6(ma[1]) === r6(ma[2]), flat = ma && pm && ma.every((v, j) => r6(v - pm[j]) === 0);
  if (eq3 && flat) return "三條均線疊在現價上、都走平";   // 推演到長均線週期之後：三條都只剩現價
  return (eq3 ? "三條均線疊在一起" : al[2] === 1 ? "短均線在中均線之上" : al[2] === -1 ? "短均線在中均線之下" : "短均線等於中均線") + "、"
    + (flat ? "三條都走平" : al[1] === 1 ? "三條都往上彎" : al[1] === -1 ? "三條都往下彎" : "三條彎向不一");
}
// 推演第 k 根（每根都收在現價）的狀態一句
export const pathTxt = (r, k) => stateTxt(r.path[k - 1].al, r.path[k - 1].ma, k > 1 ? r.path[k - 2].ma : r.S);
// 摘要 b／a／c 三列與圖上 b、c 線旁白話（demo 與 /ta 共用）。判法是嚴格大於／小於 → 一律寫「高於／低於」（Yoda 原話）；
// 現在已是排列 → 寫「仍是／維持到」不寫「變」；現價本身就會觸發 → 補一句；b、c 幾乎等於現價 → 寫「比現價高／低一點點」
export function crText(r, u, fmt) {
  const H = r.H, P = r.path, hit = P.find((q) => q.al[0] !== 0), bs = crShow(r, 1), cs = crShow(r, -1), bv = bs && bs.v, cv = cs && cs.v;
  const side = (sg, v, k) => {
    const nm = sg > 0 ? "多頭" : "空頭", hl = sg > 0 ? "高於" : "低於";
    if (v == null) return { txt: H + " " + u + "內不會變" + nm + "排列", line: null };
    const keep = r.now === sg, self = !keep && hit && hit.al[0] === sg, near = !keep && !self && Math.abs(v / r.close - 1) < 5e-4;
    const end = "第 " + k + " " + u + (keep ? "仍是" : "變") + nm + "排列";
    return {
      txt: (keep ? "現在已是" + nm + "排列；" : "") + "之後每" + u + "都收在" + (near ? "比現價" + (sg > 0 ? "高" : "低") + "一點點（" + hl + " " + fmt(v) + "）" : hl + " " + fmt(v)) + " → " + end
        + (self ? "（現價已" + hl + "這個價，每" + u + "收在現價也會在第 " + hit.k + " " + u + "變" + nm + "排列）" : ""),
      line: [hl + " " + (sg > 0 ? "b" : "c") + " → " + end, hl + (sg > 0 ? "b" : "c") + "→第" + k + u + (keep ? "仍" : "") + nm],
    };
  };
  let a;
  if (r.now) {
    const nm = r.now > 0 ? "多頭" : "空頭"; let m = 0;
    while (m < P.length && P[m].al[0] === r.now) m++;
    a = "現在已是" + nm + "排列；之後每" + u + "都收在現價，" + (m >= H ? H + " " + u + "內都維持" : m ? "維持到第 " + m + " " + u : "第 1 " + u + "就不再是" + nm + "排列");
  } else a = "之後每" + u + "都收在現價 → 三條均線慢慢往現價靠攏；" + (hit ? "第 " + hit.k + " " + u + "變" + (hit.al[0] > 0 ? "多頭" : "空頭") + "排列" : H + " " + u + "內不會變多頭或空頭排列");
  const B = side(1, bv, bs && bs.k), Cc = side(-1, cv, cs && cs.k);   // 第幾根＝收在顯示價時播放路徑上第一次出現排列的那根
  return { a, b: B.txt, c: Cc.txt, bv, cv, line: { b: B.line, c: Cc.line } };
}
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
