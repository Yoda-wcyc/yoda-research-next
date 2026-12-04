// 〔分析線圖〕（Yoda 12-04「把這個分析功能做到 /ta，名稱〔分析線圖〕，支撐壓力要讓我選擇要顯示哪一類別」）
// 方法正本＝Skill\指令-分析.md（量價、推進力道、受阻、位階、支撐壓力分類）；寫字＝Skill\指令-我.md。純函式，瀏覽器端算、Node 可測（tests/ta_analyze.cjs）。
//   analyze(bars, opt) → 全部數值（量比、ATR、MACD、KD、波段、推進段、支撐壓力列含類別／分數／★／◆、受阻分類、結論打分），給 Python 參考實作逐值比
//   renderAnalysis(an, opt) → 面板要顯示的字（結論、力道、受阻、位階、關鍵價位、偏空／偏多、接下來看、註腳）
//   pickLevels(an, cats) → 依勾選的類別挑要顯示的價位（圖層、面板、圖下表共用同一份）
// 輸入 bars＝已收完的 K（[{t,o,h,l,c,v}]，t 是交易所當地時間字串，v 可能是 null）；opt＝{ tf, k0（預設畫面起點）, ma:"sma"|"ema", ma_n:[s,m,l], noVol, mkt, partial }
//
// 規格沒寫死、這裡自己定的（12-04 跟 Python 參考實作 an/oracle/ 對帳到 0 差異；改這裡要同步改 oracle，定案理由見 an/DECISIONS.md D-01～D-22）：
//  [V1] 1H／4H 量比＝這根量 ÷ 往前同時段（t 的 HH:MM）最近 10 根有量的平均；往前最多看 20 根同時段，湊不到 10 根有量 → 退回前 20 根平均（記 fb）。
//       判讀（◆、受阻、力道、大方向漲跌量）一律用這個量比（指令-分析：4H／1H 要跟同時段比）；前 20 根平均的量比另存 vr20，只在受阻句附註對照
//       （NQ 4H 12-03 10:00：同時段 0.85、前 20 根 2.99）。
//  [V2] 量是 null 或 ≤0 都當沒量：不進平均、這根量比 null。量全沒有（或引擎 has_volume=false）＝無量模式：量比全 null，量價部分不判讀。
//  [Z1] 波段門檻逐根算＝max(2×ATR14[這根], 週期下限%×要確認的那個極值)；zigzag 從 w0＝max(0, k0−120) 起算；同一根創新極值就不檢查反轉。
//  [Z3] 最後一個還沒確認的極值（進行中）也算波段點：撐壓、背離、高低點序列都用它（不然 NQ 4H 的 27,793 不會出現在價位表）。
//  [Z4] 進行中極值之後的反向走勢另成一段「尾段」（也標進行中），算進那一邊的最近三段。
//  [F1] 力道：每邊最近三段，幅度、每根點數、平均量比（有量才比）各看兩步升降；d1 加總＝S1、d2 加總＝S2：
//       S2>0 → S1>0 遞增，否則轉強｜S2<0 → S1<0 遞減，否則轉弱｜S2=0 持平；只有兩段只看 S2；不到兩段＝段數不足。
//  [S1] 多次測試區：以視窗內每根的高、低當下緣，帶寬 tol；高或低落在帶內＝碰到（離上次算數的碰觸 ≥3 根），碰到後要收盤離開帶子 ≥ tol 才算一次（正在測的那次不算）；
//       ≥3 次成立，區間＝碰到那幾根落在帶內的高低 min～max；重疊的只留（次數多 → 區間窄 → 最後碰到較近 → 價位低）的那個。
//  [S2] 雙底／雙頂：相鄰兩個同類波段點差 ≤1.5×tol、相隔 ≥5 根；頸線＝中間那個反向波段點。
//  [S3] 互換：波段點被收盤穿過 ≥ tol 而且現價還在另一邊；測試區看第一次碰到前一根收盤在哪邊決定原本角色。每邊只取最近 4 個。
//  [S4] 合併：依下緣排序，跟上一列的距離 ≤ tol 而且合併後寬 ≤ 2×tol 才併。現價在區間裡：最近一根收在區間外的 K 在上面＝撐、在下面＝壓；離現價 ≤ tol＝正在測。
//  [S5] ◆ 量價確認：視窗內最近一根「高點在 [下緣−tol, 上緣+tol]、上影 ≥40%、收在下緣以下（擋回）」或「低點在帶內、下影 ≥40%、收在上緣以上（承接）」且量比 ≥1.5；純均線列不找。
//  [S6] ★ 對全部列算（不看勾選）：每邊離現價最近的 ≥5 分，沒有就最高分裡最近的；勾掉那一列的類別就不顯示 ★。顯示時每邊最多 6 列（離現價近的先）。
//  [B1] 受阻：最後一個波段點是高點（現在往下走）→ 多方看那個高點所在的壓力列、空方看最近支撐；是低點就鏡像。碰到＝高（低）點在 [下緣−tol, 上緣+tol] 或收盤穿過；取最近 3 根，
//       依序判 突破有效→假突破→被擋回→越攻越弱→被吃掉（3 根）→衰竭→消化，都不是＝沒有明確訊號；無量不判。
//  [C1] 結論：大方向四項、短線六項各 ±1 加總，≥2 偏多、≤−2 偏空，其他中性；「但是」依序找反方向的：強支撐壓力正在測 → 受阻 → 背離 → 力道 → MACD 零軸 → 高低點序列。
//  [K1] KD：RSV 9 根（最高＝最低時 RSV＝50），K、D 種子 50；MACD 的 EMA 以第一根收盤當種子；ATR＝Wilder。

export const CATS = [["swing", "波段高低點", "高低點"], ["test", "多次測試區", "測試"], ["pattern", "型態", "雙底・雙頂"], ["switch", "支撐壓力互換", "互換"], ["ma", "均線", "均線"]];
export const CAT_DEF = ["swing", "test", "pattern", "switch"];
export const CAT_KEYS = CATS.map((c) => c[0]);
const ZZ_PCT = { "1H": 0.6, "4H": 1, D: 2.5, W: 5 };
const SCORE = { swing: 2, test: 4, pattern: 3, switch: 2, ma: 1 }, CONF = 5;
export const VR_HI = 1.5, SHADOW = 0.4, BACK = 120, SHOW_MAX = 6, MIN_BARS = 40;
const TF_ZH = { "1H": "1 小時 K", "4H": "4 小時 K", D: "日 K", W: "週 K" };

const isN = (x) => typeof x === "number" && x === x;
const mean = (a) => { let s = 0, k = 0; for (const x of a) if (isN(x)) { s += x; k++; } return k ? s / k : null; };
const sgn = (x) => (x > 0 ? 1 : x < 0 ? -1 : 0);

export function sma(x, n) {
  const out = new Array(x.length).fill(NaN); let s = 0;
  for (let i = 0; i < x.length; i++) { s += x[i]; if (i >= n) s -= x[i - n]; if (i >= n - 1) out[i] = s / n; }
  return out;
}
export function ema(x, n) {
  const a = 2 / (n + 1), out = new Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = i ? a * x[i] + (1 - a) * out[i - 1] : x[0];
  return out;
}
// ATR：Wilder（同 lib/ta-trade atrSeq）
export function atr(H, L, C, n = 14) {
  const N = C.length, out = new Array(N).fill(NaN);
  if (N < n) return out;
  const tr = [H[0] - L[0]];
  for (let i = 1; i < N; i++) tr.push(Math.max(H[i] - L[i], Math.abs(H[i] - C[i - 1]), Math.abs(L[i] - C[i - 1])));
  let s = 0; for (let i = 0; i < n; i++) s += tr[i];
  out[n - 1] = s / n;
  for (let i = n; i < N; i++) out[i] = (out[i - 1] * (n - 1) + tr[i]) / n;
  return out;
}
export function macd(C) {
  const e12 = ema(C, 12), e26 = ema(C, 26), dif = C.map((_, i) => e12[i] - e26[i]), dea = ema(dif, 9);
  return { dif, dea, osc: dif.map((x, i) => 2 * (x - dea[i])) };
}
export function kd(H, L, C, n = 9) {
  const N = C.length, K = new Array(N).fill(NaN), D = new Array(N).fill(NaN);
  let k = 50, d = 50;
  for (let i = n - 1; i < N; i++) {
    let hh = -Infinity, ll = Infinity;
    for (let j = i - n + 1; j <= i; j++) { if (H[j] > hh) hh = H[j]; if (L[j] < ll) ll = L[j]; }
    const rsv = hh === ll ? 50 : ((C[i] - ll) / (hh - ll)) * 100;
    k = (2 / 3) * k + rsv / 3; d = (2 / 3) * d + k / 3; K[i] = k; D[i] = d;
  }
  return { K, D };
}
// 量比 [V1][V2]：vr＝判讀用、vr20＝前 20 根平均、fb＝這根 1H／4H 退回前 20 根
const vok = (v) => isN(v) && v > 0;
const vmean = (a) => { let s = 0, k = 0; for (const x of a) if (vok(x)) { s += x; k++; } return k ? s / k : null; };
export function volRatios(T, V, tf, noVol) {
  const N = V.length, vr = new Array(N).fill(null), vr20 = new Array(N).fill(null), fb = new Array(N).fill(false);
  if (noVol) return { vr, vr20, fb };
  for (let i = 0; i < N; i++) {
    const m = vmean(V.slice(Math.max(0, i - 20), i));
    vr20[i] = vok(V[i]) && m ? V[i] / m : null;
  }
  if (tf !== "1H" && tf !== "4H") return { vr: vr20.slice(), vr20, fb };
  const seen = new Map();
  for (let i = 0; i < N; i++) {
    const sl = String(T[i]).slice(11, 16), prev = seen.get(sl) || [];
    if (vok(V[i])) {
      const got = [];
      for (let k = prev.length - 1; k >= Math.max(0, prev.length - 20) && got.length < 10; k--) if (vok(V[prev[k]])) got.push(V[prev[k]]);
      if (got.length === 10) vr[i] = V[i] / (got.reduce((s, x) => s + x, 0) / 10);
      else { vr[i] = vr20[i]; fb[i] = true; }
    }
    prev.push(i); seen.set(sl, prev);
  }
  return { vr, vr20, fb };
}
// zigzag [Z1][Z2]：門檻逐根算＝max(2×ATR14[j], 週期%×要確認的那個極值)
export function zigzag(H, L, ATR, w0, n, pct) {
  const thr = (j, base) => Math.max(2 * (isN(ATR[j]) ? ATR[j] : 0), pct * base);
  const piv = [];
  let d = 0, hi = H[w0], ih = w0, lo = L[w0], il = w0;
  for (let j = w0 + 1; j < n; j++) {
    if (d === 0) {
      if (H[j] > hi) { hi = H[j]; ih = j; }
      if (L[j] < lo) { lo = L[j]; il = j; }
      if (il < ih && hi - lo >= thr(j, lo)) { piv.push({ i: il, p: lo, type: "L" }); d = 1; }
      else if (ih < il && hi - lo >= thr(j, hi)) { piv.push({ i: ih, p: hi, type: "H" }); d = -1; }
    } else if (d === 1) {
      if (H[j] > hi) { hi = H[j]; ih = j; }
      else if (hi - L[j] >= thr(j, hi)) { piv.push({ i: ih, p: hi, type: "H" }); d = -1; lo = L[j]; il = j; }
    } else {
      if (L[j] < lo) { lo = L[j]; il = j; }
      else if (H[j] - lo >= thr(j, lo)) { piv.push({ i: il, p: lo, type: "L" }); d = 1; hi = H[j]; ih = j; }
    }
  }
  return { piv, tent: d === 1 ? { i: ih, p: hi, type: "H" } : d === -1 ? { i: il, p: lo, type: "L" } : null };
}
// 力道 [F1]：a＝同一邊最近三段（舊到新）；幅度、每根點數、平均量比各看兩步升降
function strength(a) {
  if (a.length < 2) return { sum: "few", s1: null, s2: null };
  let s1 = 0, s2 = 0;
  for (const k of ["pts", "pb", "vrAvg"]) {
    const xs = a.map((g) => g[k]);
    if (!xs.every(isN)) continue;
    const d = xs.slice(1).map((x, j) => sgn(x - xs[j]));
    if (d.length === 2) { s1 += d[0]; s2 += d[1]; } else s2 += d[0];
  }
  const sum = a.length === 2 ? (s2 > 0 ? "inc" : s2 < 0 ? "dec" : "flat") : s2 > 0 ? (s1 > 0 ? "inc" : "up") : s2 < 0 ? (s1 < 0 ? "dec" : "down") : "flat";
  return { sum, s1, s2 };
}

export function analyze(bars, opt = {}) {
  const tf = opt.tf || "D", n = bars.length;
  if (n < MIN_BARS) return { ok: false, why: "已收完的 K 不到 " + MIN_BARS + " 根，算不出來", tf, n };
  const T = bars.map((b) => b.t), O = bars.map((b) => Number(b.o)), H = bars.map((b) => Number(b.h)), L = bars.map((b) => Number(b.l)), C = bars.map((b) => Number(b.c));
  const V = bars.map((b) => (b.v == null ? NaN : Number(b.v)));
  const noVol = !!opt.noVol || !V.some(vok);
  const { vr, vr20, fb } = volRatios(T, V, tf, noVol);
  const ATR = atr(H, L, C, 14), M = macd(C), KD = kd(H, L, C);
  const ns = Array.isArray(opt.ma_n) && opt.ma_n.length ? opt.ma_n : [5, 10, 20], maT = opt.ma === "ema" ? "ema" : "sma";
  const MA = ns.map((k) => (maT === "ema" ? ema(C, k) : sma(C, k)));
  const last = n - 1, px = C[last], a14 = ATR[last], tol = 0.35 * a14, pct = (ZZ_PCT[tf] || 2.5) / 100;
  const k0 = Math.max(0, Math.min(opt.k0 == null ? n - 120 : opt.k0, last)), w0 = Math.max(0, k0 - BACK);
  const thr = Math.max(2 * a14, pct * px);   // 只給畫面／測試看最後一根的門檻；波段用逐根門檻
  const zz = zigzag(H, L, ATR, w0, n, pct), piv = zz.piv;
  const pa = zz.tent ? piv.concat([zz.tent]) : piv.slice();   // [Z3] 波段點含進行中的極值（撐壓、背離、高低點序列都用）
  for (const p of pa) p.t = T[p.i];
  // 推進段（含進行中那段；進行中極值之後的反向走勢另成「尾段」[Z4]）
  const leg = (p0, p1, live, tail) => {
    const nb = p1.i - p0.i, d = p1.p - p0.p, vv = vr.slice(p0.i + 1, p1.i + 1).filter(isN);
    return { dir: p0.type === "L" ? 1 : -1, i0: p0.i, i1: p1.i, t0: T[p0.i], t1: T[p1.i], p0: p0.p, p1: p1.p, pts: Math.abs(d), pct: (d / p0.p) * 100, bars: nb, pb: Math.abs(d) / nb,
      vrAvg: vv.length ? vv.reduce((s, x) => s + x, 0) / vv.length : null, vrMax: vv.length ? Math.max(...vv) : null, live, tail };
  };
  const legs = [];
  for (let k = 0; k + 1 < pa.length; k++) legs.push(leg(pa[k], pa[k + 1], !!zz.tent && k + 2 === pa.length, false));
  if (zz.tent && zz.tent.i < last) {
    let j = zz.tent.i + 1;
    for (let k = j + 1; k <= last; k++) if (zz.tent.type === "H" ? L[k] <= L[j] : H[k] >= H[j]) j = k;
    legs.push(leg(zz.tent, { i: j, p: zz.tent.type === "H" ? L[j] : H[j], type: zz.tent.type === "H" ? "L" : "H" }, true, true));
  }
  const force = {};
  for (const s of [1, -1]) { const a = legs.filter((g) => g.dir === s).slice(-3); force[s === 1 ? "up" : "dn"] = { legs: a, ...strength(a) }; }
  // ── 支撐壓力候選 ──
  const cands = [];
  const hiP = pa.filter((p) => p.type === "H" && p.p > px).sort((x, y) => x.p - y.p || y.i - x.i).slice(0, 4);
  const loP = pa.filter((p) => p.type === "L" && p.p < px).sort((x, y) => y.p - x.p || y.i - x.i).slice(0, 4);
  for (const p of hiP.concat(loP)) cands.push({ lo: p.p, hi: p.p, cat: "swing", i: p.i, src: { k: p.type === "H" ? "high" : "low", t: T[p.i] } });
  // [S1] 多次測試區
  const vals = []; for (let i = w0; i < n; i++) vals.push(H[i], L[i]);
  const zs = [];
  for (const x of [...new Set(vals)].sort((u, w) => u - w)) {
    const top = x + tol, hit = [];
    let armed = true, lastI = -1e9, pend = null;
    for (let i = w0; i < n; i++) {
      const hv = [H[i], L[i]].filter((v) => v >= x && v <= top);
      if (hv.length && armed && i - lastI >= 3) { pend = { i, v: hv }; armed = false; }
      if (C[i] <= x - tol || C[i] >= top + tol) { if (pend) { hit.push(pend); lastI = pend.i; pend = null; } armed = true; }
    }
    if (hit.length >= 3) { const all = hit.flatMap((h) => h.v); zs.push({ lo: Math.min(...all), hi: Math.max(...all), N: hit.length, idx: hit.map((h) => h.i) }); }
  }
  zs.sort((u, w) => w.N - u.N || (u.hi - u.lo) - (w.hi - w.lo) || w.idx[w.idx.length - 1] - u.idx[u.idx.length - 1] || u.lo - w.lo);
  const zones = [];
  for (const z of zs) if (zones.every((a) => z.hi < a.lo || z.lo > a.hi)) zones.push(z);
  for (const z of zones) cands.push({ lo: z.lo, hi: z.hi, cat: "test", N: z.N, i: z.idx[z.idx.length - 1], src: { k: "test", t: T[z.idx[0]], N: z.N } });
  // [S2] 雙底／雙頂（相鄰兩個同類波段點）
  for (const ty of ["L", "H"]) {
    const P = pa.filter((p) => p.type === ty);
    for (let a = 0; a + 1 < P.length; a++) {
      const A = P[a], B = P[a + 1];
      if (Math.abs(A.p - B.p) > 1.5 * tol || B.i - A.i < 5) continue;
      const mid = pa.filter((q) => q.type !== ty && q.i > A.i && q.i < B.i);
      if (!mid.length) continue;
      const nk = mid.reduce((m, q) => ((ty === "L" ? q.p > m.p : q.p < m.p) ? q : m));
      const nm = ty === "L" ? "dbot" : "dtop";
      cands.push({ lo: Math.min(A.p, B.p), hi: Math.max(A.p, B.p), cat: "pattern", i: B.i, src: { k: nm, t: T[A.i], t2: T[B.i] } });
      cands.push({ lo: nk.p, hi: nk.p, cat: "pattern", i: nk.i, src: { k: nm + "_neck", t: T[nk.i] } });
    }
  }
  // [S3] 互換
  const sw = [];
  for (const p of pa) {
    const s = p.type === "L" ? -1 : 1;   // 低點被跌破（−1）／高點被站上（＋1）
    if (s === -1 ? !(px < p.p) : !(px > p.p)) continue;
    let j = -1;
    for (let k = p.i + 1; k < n; k++) if (s === -1 ? C[k] <= p.p - tol : C[k] >= p.p + tol) { j = k; break; }
    if (j >= 0) sw.push({ lo: p.p, hi: p.p, cat: "switch", i: p.i, src: { k: s === -1 ? "low_broken" : "high_broken", t: T[p.i], t2: T[j] } });
  }
  for (const z of zones) {
    const f = z.idx[0];
    if (f < 1) continue;
    const was = C[f - 1] > z.hi ? -1 : C[f - 1] < z.lo ? 1 : 0;   // −1＝原本是支撐（從上面測下來）
    if (was === -1 ? !(px < z.lo) : was === 1 ? !(px > z.hi) : true) continue;
    let j = -1;
    for (let k = f + 1; k < n; k++) if (was === -1 ? C[k] <= z.lo - tol : C[k] >= z.hi + tol) { j = k; break; }
    if (j >= 0) sw.push({ lo: z.lo, hi: z.hi, cat: "switch", i: f, src: { k: was === -1 ? "zone_broken" : "zone_up", t: T[f], t2: T[j] } });
  }
  const swR = sw.filter((c) => c.lo > px).sort((x, y) => (x.lo - px) - (y.lo - px)).slice(0, 4), swS = sw.filter((c) => c.hi < px).sort((x, y) => (px - x.hi) - (px - y.hi)).slice(0, 4);
  cands.push(...swR, ...swS);
  // 均線
  const mv = ns.map((k, j) => ({ k, v: MA[j][last] })).filter((x) => isN(x.v)).sort((x, y) => x.v - y.v);
  for (let j = 0; j < mv.length;) {
    const g = [mv[j]];
    while (j + g.length < mv.length && mv[j + g.length].v - g[g.length - 1].v <= tol) g.push(mv[j + g.length]);
    cands.push({ lo: g[0].v, hi: g[g.length - 1].v, cat: "ma", i: last, src: { k: "ma", ns: g.map((x) => x.k).sort((x, y) => x - y), ma: maT } });
    j += g.length;
  }
  // [S4] 合併
  cands.sort((x, y) => x.lo - y.lo || x.hi - y.hi);
  const groups = [];
  for (const c of cands) {
    const g = groups[groups.length - 1];
    if (g && c.lo - g.hi <= tol && Math.max(g.hi, c.hi) - g.lo <= 2 * tol) { g.hi = Math.max(g.hi, c.hi); g.m.push(c); }
    else groups.push({ lo: c.lo, hi: c.hi, m: [c] });
  }
  const levels = groups.map((g) => {
    const cats = CAT_KEYS.filter((k) => g.m.some((c) => c.cat === k)), N = Math.max(0, ...g.m.map((c) => c.N || 0));
    let side = g.hi < px ? "S" : g.lo > px ? "R" : null;
    if (!side) {   // [S4] 現價在區間裡：最近一根收在區間外的 K 在上面＝從上往下測＝撐
      for (let k = last - 1; k >= w0 && !side; k--) if (C[k] > g.hi) side = "S"; else if (C[k] < g.lo) side = "R";
      if (!side) side = (g.lo + g.hi) / 2 <= px ? "S" : "R";
    }
    const dist = side === "R" ? Math.max(0, g.lo - px) : Math.max(0, px - g.hi);
    let conf = null;   // [S5] ◆
    if (!noVol && cats.some((k) => k !== "ma")) for (let i = last; i >= w0 && !conf; i--) {
      const rg = H[i] - L[i];
      if (!(rg > 0) || !isN(vr[i]) || vr[i] < VR_HI) continue;
      const up = (H[i] - Math.max(O[i], C[i])) / rg, dn = (Math.min(O[i], C[i]) - L[i]) / rg;
      if (H[i] >= g.lo - tol && H[i] <= g.hi + tol && up >= SHADOW && C[i] < g.lo) conf = { i, t: T[i], vr: vr[i], vr20: vr20[i], kind: "R", sh: up };
      else if (L[i] >= g.lo - tol && L[i] <= g.hi + tol && dn >= SHADOW && C[i] > g.hi) conf = { i, t: T[i], vr: vr[i], vr20: vr20[i], kind: "S", sh: dn };
    }
    const score = cats.reduce((s, k) => s + SCORE[k], 0) + (conf ? CONF : 0) + (N >= 5 ? 1 : 0);
    return { lo: g.lo, hi: g.hi, side, cats, N, conf, score, dist, distPct: (dist / px) * 100, testing: dist <= tol, star: false,
      src: g.m.map((c) => c.src), last: Math.max(...g.m.map((c) => c.i)) };
  }).sort((x, y) => y.hi - x.hi || y.lo - x.lo);
  for (const s of ["R", "S"]) {   // ★ [S6]
    const a = levels.filter((l) => l.side === s);
    if (!a.length) continue;
    const strong = a.filter((l) => l.score >= 5).sort((x, y) => x.dist - y.dist || y.score - x.score || y.hi - x.hi)[0];
    (strong || a.slice().sort((x, y) => y.score - x.score || x.dist - y.dist || y.hi - x.hi)[0]).star = true;
  }
  const near = (s) => levels.filter((l) => l.side === s).reduce((m, l) => (!m || l.dist < m.dist ? l : m), null);
  const R = near("R"), S = near("S");
  // ── 受阻 [B1] ──
  // 列：現在往下走（最後一個波段點是高點）→ 多方受阻看那個高點所在的壓力列、空方看最近支撐；往上走鏡像
  const lp = pa[pa.length - 1], rowAt = (p, s) => (p ? levels.find((l) => l.side === s && l.lo <= p.p && p.p <= l.hi) : null);
  const rowR = (lp && lp.type === "H" && rowAt(lp, "R")) || R, rowS = (lp && lp.type === "L" && rowAt(lp, "S")) || S;
  const block = (row, s) => {
    if (!row) return null;
    const R1 = s === "R", lo = row.lo, hi = row.hi, base = { lo, hi };
    const tch = [];
    for (let i = w0; i <= last; i++) if (R1 ? (H[i] >= lo - tol && H[i] <= hi + tol) || C[i] > hi : (L[i] >= lo - tol && L[i] <= hi + tol) || C[i] < lo) tch.push(i);
    tch.splice(0, Math.max(0, tch.length - 3));
    const met = tch.map((i) => { const rg = H[i] - L[i]; return { i, t: T[i], vr: vr[i], vr20: vr20[i], up: rg > 0 ? (H[i] - Math.max(O[i], C[i])) / rg : 0, dn: rg > 0 ? (Math.min(O[i], C[i]) - L[i]) / rg : 0, pos: rg > 0 ? (C[i] - L[i]) / rg : 0.5, h: H[i], l: L[i], c: C[i] }; });
    const out = { ...base, tch, met };
    if (noVol) return { ...out, cls: "novol" };
    if (!tch.length) return { ...out, cls: "untouched" };
    const big = (m) => isN(m.vr) && m.vr >= VR_HI, small = (m) => isN(m.vr) && m.vr < 1, rev = met.slice().reverse();
    const after = (i) => { const a = []; for (let k = i + 1; k <= last; k++) a.push(k); return a; };
    let m = rev.find((x) => { const a = after(x.i), av = a.map((k) => vr[k]).filter(isN);
      return (R1 ? x.c > hi && x.pos >= 0.6 : x.c < lo && x.pos <= 0.4) && big(x) && a.length && a.every((k) => (R1 ? C[k] >= hi : C[k] <= lo)) && av.length && av.reduce((s, v) => s + v, 0) / av.length < 1; });
    if (m) return { ...out, cls: "break", at: m };
    m = rev.find((x) => (R1 ? x.c > hi : x.c < lo) && small(x) && x.i + 1 <= last && (R1 ? C[x.i + 1] < lo : C[x.i + 1] > hi));
    if (m) return { ...out, cls: "fake", at: m };
    m = rev.find((x) => big(x) && (R1 ? x.h >= lo - tol && x.h <= hi + tol && x.c <= hi && x.up >= SHADOW && x.pos <= 0.5 : x.l >= lo - tol && x.l <= hi + tol && x.c >= lo && x.dn >= SHADOW && x.pos >= 0.5));
    if (m) return { ...out, cls: "reject", at: m };
    if (met.length >= 2 && met.every((x) => isN(x.vr)) && met.every((x, j) => !j || (x.vr < met[j - 1].vr && (R1 ? x.h < met[j - 1].h : x.l > met[j - 1].l)))) return { ...out, cls: "weaker" };
    if (met.length === 3) {   // 兩次碰觸之間回檔（反彈）的深度
      const deps = [0, 1].map((j) => { let e = R1 ? Infinity : -Infinity; for (let k = tch[j] + 1; k <= tch[j + 1]; k++) e = R1 ? Math.min(e, L[k]) : Math.max(e, H[k]); return R1 ? lo - e : e - hi; });
      out.deps = deps;
      if (deps[1] < deps[0]) return { ...out, cls: "eaten" };
    }
    const span = vr.slice(tch[0], last + 1).filter(isN), avg = span.length ? span.reduce((s, v) => s + v, 0) / span.length : null;
    out.avg = avg;
    if (isN(avg) && avg < 1) {
      if (R1 ? C[last] < C[tch[0]] - 0.5 * a14 : C[last] > C[tch[0]] + 0.5 * a14) return { ...out, cls: "exhaust" };
      let hh = -Infinity, ll = Infinity; for (let k = tch[0]; k <= last; k++) { hh = Math.max(hh, H[k]); ll = Math.min(ll, L[k]); }
      if (hh - ll <= 1.5 * a14 && (R1 ? ll >= lo - a14 : hh <= hi + a14)) return { ...out, cls: "digest" };
    }
    return { ...out, cls: "none" };
  };
  const blk = { R: block(rowR, "R"), S: block(rowS, "S") };
  const BIAS = { R: { break: 1, fake: -1, reject: -1, weaker: -1, eaten: 1, digest: 1, exhaust: -1 }, S: { break: -1, fake: 1, reject: 1, weaker: 1, eaten: -1, digest: -1, exhaust: 1 } };
  for (const s of ["R", "S"]) if (blk[s]) { blk[s].bias = BIAS[s][blk[s].cls] || 0; blk[s].row = s === "R" ? rowR : rowS; }
  // ── 位階 ──
  const { dif, dea, osc } = M, { K, D } = KD;
  let st = 0;
  const ex = Math.abs(osc[last]) > Math.abs(osc[last - 1]);
  for (let i = last; i > w0 && sgn(osc[i]) === sgn(osc[last]) && (Math.abs(osc[i]) > Math.abs(osc[i - 1])) === ex; i--) st++;
  const crossAt = (A, B) => { for (let i = last; i > w0; i--) { const a = sgn(A[i] - B[i]), b = sgn(A[i - 1] - B[i - 1]); if (a && a !== b) return { i, t: T[i], ago: last - i, dir: a }; } return null; };
  const mc = crossAt(dif, dea), kc = crossAt(K, D);
  const hs = pa.filter((p) => p.type === "H").slice(-2), lsx = pa.filter((p) => p.type === "L").slice(-2);
  let div = null;
  if (hs.length === 2 && hs[1].p > hs[0].p && (dif[hs[1].i] < dif[hs[0].i] || K[hs[1].i] < K[hs[0].i]))
    div = { dir: -1, a: hs[0], b: hs[1], dif: [dif[hs[0].i], dif[hs[1].i]], k: [K[hs[0].i], K[hs[1].i]], by: [dif[hs[1].i] < dif[hs[0].i] ? "DIF" : null, K[hs[1].i] < K[hs[0].i] ? "K" : null].filter(Boolean) };
  if (lsx.length === 2 && lsx[1].p < lsx[0].p && (dif[lsx[1].i] > dif[lsx[0].i] || K[lsx[1].i] > K[lsx[0].i])) {
    const bd = { dir: 1, a: lsx[0], b: lsx[1], dif: [dif[lsx[0].i], dif[lsx[1].i]], k: [K[lsx[0].i], K[lsx[1].i]], by: [dif[lsx[1].i] > dif[lsx[0].i] ? "DIF" : null, K[lsx[1].i] > K[lsx[0].i] ? "K" : null].filter(Boolean) };
    if (!div || bd.b.i > div.b.i) div = bd;   // 兩種都有：取最近的
  }
  let hiN = 0, loN = 0;
  for (let i = last; i >= w0 && K[i] >= 80; i--) hiN++;
  for (let i = last; i >= w0 && K[i] <= 20; i--) loN++;
  const pos = { R: R ? { lo: R.lo, hi: R.hi, dist: R.dist, pct: R.distPct } : null, S: S ? { lo: S.lo, hi: S.hi, dist: S.dist, pct: S.distPct } : null,
    macd: { dif: dif[last], dea: dea[last], osc: osc[last], zero: sgn(dif[last]), grow: ex, streak: st, cross: mc },
    kd: { k: K[last], d: D[last], zone: K[last] >= 80 ? "hi" : K[last] <= 20 ? "lo" : "mid", cross: kc, hiN, loN, dull: hiN >= 3 ? "hi" : loN >= 3 ? "lo" : null }, div };
  // ── 結論 [C1] ──
  const b20 = []; for (let i = Math.max(1, last - 19); i <= last; i++) b20.push(i);
  const avgVr = (a) => { const v = a.map((i) => vr[i]).filter(isN); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
  const upV = avgVr(b20.filter((i) => C[i] > C[i - 1])), dnV = avgVr(b20.filter((i) => C[i] < C[i - 1]));
  const volR = !noVol && upV && dnV ? dnV / upV : null;
  const mL = MA[MA.length - 1], slope = isN(mL[last]) && isN(mL[last - 5]) ? mL[last] - mL[last - 5] : null;
  const seq = hs.length === 2 && lsx.length === 2 ? (hs[1].p > hs[0].p && lsx[1].p > lsx[0].p ? 1 : hs[1].p < hs[0].p && lsx[1].p < lsx[0].p ? -1 : 0) : 0;
  const big = [
    ["vol", volR == null ? 0 : volR > 1.1 ? -1 : volR < 1 / 1.1 ? 1 : 0, volR],
    ["macd0", sgn(dif[last]), dif[last]],
    ["slope", isN(slope) ? sgn(slope) : 0, slope],
    ["seq", seq, null],
  ];
  const fs = (f) => (f === "inc" || f === "up" ? 1 : f === "dec" || f === "down" ? -1 : 0);
  const short = [
    ["up", fs(force.up.sum)], ["dn", -fs(force.dn.sum)], ["blkR", blk.R ? blk.R.bias : 0], ["blkS", blk.S ? blk.S.bias : 0],
    ["osc", sgn(osc[last])], ["kd", isN(K[last]) && isN(D[last]) ? sgn(K[last] - D[last]) : 0],
  ];
  const tot = (a) => a.reduce((s, x) => s + x[1], 0), lab = (s) => (s >= 2 ? 1 : s <= -2 ? -1 : 0);
  const bigS = tot(big), shortS = tot(short), dirBig = lab(bigS), dirShort = lab(shortS);
  // 疊加／矛盾：短線六項＋背離
  const ev = short.map((x) => x[1]).concat(div ? [div.dir] : []), pN = ev.filter((x) => x > 0).length, mN = ev.filter((x) => x < 0).length;
  const stack = pN >= 2 && !mN ? 1 : mN >= 2 && !pN ? -1 : pN && mN ? 0 : null;
  // 但是：反方向（短線方向，中性看大方向）：強支撐壓力正在測 → 受阻 → 背離 → 力道 → MACD 零軸 → 高低點序列
  const want = -(dirShort || dirBig || 0);
  let but = null;
  if (want) {
    const lv = want === 1 ? S : R, s1 = want === 1 ? "S" : "R", s2 = want === 1 ? "R" : "S";
    if (lv && lv.testing && lv.score >= 5) but = { k: "level", side: lv.side, lv };
    else if (blk[s1] && blk[s1].bias === want) but = { k: "block", side: s1 };
    else if (blk[s2] && blk[s2].bias === want) but = { k: "block", side: s2 };
    else if (div && div.dir === want) but = { k: "div" };
    else if (fs(force.up.sum) === want) but = { k: "force", side: "up" };
    else if (-fs(force.dn.sum) === want) but = { k: "force", side: "dn" };
    else if (sgn(dif[last]) === want) but = { k: "macd0" };
    else if (seq === want) but = { k: "seq" };
  }
  const starR = levels.find((l) => l.side === "R" && l.star) || null, starS = levels.find((l) => l.side === "S" && l.star) || null;
  const fbN = noVol ? 0 : fb.slice(w0, n).filter(Boolean).length;
  return {
    ok: true, tf, n, w0, k0, t: T[last], px, atr: a14, tol, thr, noVol, partial: !!opt.partial, mkt: opt.mkt || "", ma: { type: maT, ns, v: ns.map((_, j) => MA[j][last]) },
    vol: { vr, vr20, fb, fbN, mode: tf === "1H" || tf === "4H" ? "slot" : "n20" },
    ind: { ATR, dif, dea, osc, K, D },
    zz: { piv, tent: zz.tent }, legs, force, levels, R, S, starR, starS, block: blk, pos,
    concl: { big, short, bigS, shortS, dirBig, dirShort, stack, but, volR, upV, dnV, slope, seq },
  };
}

// 依勾選類別挑要顯示的列：該列至少有一個勾選的類別；每邊最多 SHOW_MAX 列（離現價近的先），回傳由上到下（價高到低）[S6]
export function pickLevels(an, cats) {
  if (!an || !an.ok) return [];
  const on = new Set(cats || CAT_DEF), out = [];
  for (const s of ["R", "S"]) out.push(...an.levels.filter((l) => l.side === s && l.cats.some((c) => on.has(c))).sort((x, y) => x.dist - y.dist).slice(0, SHOW_MAX));
  return out.sort((x, y) => y.hi - x.hi || y.lo - x.lo);
}

// ───────── 文字 ─────────
// 價格字：千分位；商品價位 ≥1000（看 ref＝現價）寫整數，其他寫到小數 2 位
export const fmtPx = (x, ref) => (!isN(x) ? "—" : Math.abs(ref == null ? x : ref) >= 1000 ? Math.round(x).toLocaleString("en-US") : x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
export const fmtRange = (lo, hi, ref) => (fmtPx(lo, ref) === fmtPx(hi, ref) ? fmtPx(lo, ref) : fmtPx(lo, ref) + "～" + fmtPx(hi, ref));
const f1 = (x) => (isN(x) ? x.toFixed(1) : "—"), f2 = (x) => (isN(x) ? x.toFixed(2) : "—"), pc = (x) => (isN(x) ? Math.round(x * 100) + "%" : "—");
const unitOf = (mkt) => (mkt === "fut" || mkt === "idx" ? "點" : mkt === "tw" ? "元" : mkt === "us" ? "美元" : "點");
export function dt(t, tf, ref) {
  const s = String(t || "");
  if (tf === "W") return s.slice(0, 10) + " 那週";
  if (tf === "D") return ref && s.slice(0, 4) !== String(ref).slice(0, 4) ? s.slice(0, 10) : s.slice(5, 10);
  return s.slice(5, 16);
}
export function catName(l, short) {
  const nm = l.cats.map((k) => { const c = CATS.find((x) => x[0] === k); return k === "test" && short ? "測試×" + l.N : c[short ? 2 : 1]; });
  if (l.conf && !short) nm.push("量價確認");   // 短名（圖上標籤）用 ◆ 表示
  return nm.join(short ? "・" : "＋");
}
// 圖上標籤用：只寫最硬的一類（測試×N ＞ 雙底／雙頂 ＞ 高低點 ＞ 互換 ＞ 均線），其他類別在浮框
export function catShort(l) {
  const k = ["test", "pattern", "swing", "switch", "ma"].find((x) => l.cats.includes(x));
  if (k === "test") return "測試×" + l.N;
  if (k === "pattern") return [...new Set(l.src.filter((s) => /^dbot|^dtop/.test(s.k)).map((s) => (s.k.startsWith("dbot") ? "雙底" : "雙頂")))].join("・") || "型態";
  return CATS.find((x) => x[0] === k)[2];
}
export function srcText(l, tf, ref) {
  const d = (t) => dt(t, tf, ref), out = [];
  for (const s of l.src) {
    const x = s.k === "high" ? d(s.t) + " 高點" : s.k === "low" ? d(s.t) + " 低點" : s.k === "test" ? d(s.t) + " 起測過 " + s.N + " 次"
      : s.k === "dbot" ? d(s.t) + "、" + d(s.t2) + " 雙底" : s.k === "dtop" ? d(s.t) + "、" + d(s.t2) + " 雙頂"
      : s.k === "dbot_neck" ? "雙底頸線（" + d(s.t) + " 高點）" : s.k === "dtop_neck" ? "雙頂頸線（" + d(s.t) + " 低點）"
      : s.k === "low_broken" ? d(s.t) + " 低點，" + d(s.t2) + " 跌破" : s.k === "high_broken" ? d(s.t) + " 高點，" + d(s.t2) + " 站上"
      : s.k === "zone_broken" ? d(s.t) + " 起的支撐區，" + d(s.t2) + " 跌破" : s.k === "zone_up" ? d(s.t) + " 起的壓力區，" + d(s.t2) + " 站上"
      : s.k === "ma" ? TF_ZH[tf].replace(" K", "") + " " + s.ns.join("／") + (s.ma === "ema" ? " EMA" : " 均線") : "";
    if (x && !out.includes(x)) out.push(x);
  }
  const top = out.slice(0, l.conf ? 2 : 3);   // 出處最多寫 3 條（量價確認那根一定寫）；全部的在 l.src
  if (l.conf) top.push(d(l.conf.t) + " 量 " + f2(l.conf.vr) + " 倍" + (l.conf.kind === "R" ? "被擋" : "承接"));
  return top.join("、") + (out.length > top.length - (l.conf ? 1 : 0) ? " 等" : "");
}
const SUMW = { inc: "遞增", dec: "遞減", up: "轉強", down: "轉弱", flat: "持平", few: "段數不足，看不出變化" };
function blockText(b, s, an) {
  const row = b && b.row;
  const fp = (x) => fmtPx(x, an.px), fr = (lo, hi) => fmtRange(lo, hi, an.px);
  const d = (t) => dt(t, an.tf, an.t), at = s === "R" ? "多方受阻在 " : "空方受阻在 ", R1 = s === "R";
  if (!row) return (R1 ? "上方" : "下方") + "目前沒有整理出" + (R1 ? "壓力" : "支撐");
  const head = at + fr(row.lo, row.hi) + "：";
  if (!b.met.length) return head + (b.cls === "novol" ? "這段期間還沒碰到；這檔沒有成交量，量價不判讀" : "這段期間還沒碰到");
  const m = b.at || b.met[b.met.length - 1];
  // 1H／4H 量比是跟同時段比；另附前 20 根平均的倍數，跟看盤軟體的量柱對得起來
  const vx = (x) => "量 " + f2(x.vr) + " 倍" + (an.vol.mode === "slot" && isN(x.vr20) ? "（同時段比；跟前 20 根比 " + f2(x.vr20) + " 倍）" : "");
  const kv = (x) => d(x.t) + (an.tf === "W" ? "" : " 那根") + vx(x) + "、" + (R1 ? "上影 " + pc(x.up) : "下影 " + pc(x.dn)) + "、收在當根 " + pc(x.pos) + " 的位置";
  const ext = b.met.reduce((a, x) => ((R1 ? x.h > a.h : x.l < a.l) ? x : a)), lead = kv(ext) + "；";
  switch (b.cls) {
    case "break": return head + kv(m) + "，之後沒有" + (R1 ? "跌回、回測量縮 → 突破有效，偏多" : "站回、反彈量縮 → 跌破有效，偏空");
    case "fake": return head + d(m.t) + (R1 ? " 收上去但量只有 " : " 跌破但量只有 ") + f2(m.vr) + " 倍，下一根就" + (R1 ? "跌回" : "站回") + " → " + (R1 ? "假突破，偏空" : "假跌破，偏多");
    case "reject": return head + kv(m) + " → " + (R1 ? "爆量過不去，被擋回，偏空" : "爆量跌不破，有人承接，偏多");
    case "weaker": return head + "最近 " + b.met.length + " 次碰到，" + (R1 ? "高點 " + b.met.map((x) => fp(x.h)).join("→") : "低點 " + b.met.map((x) => fp(x.l)).join("→")) + "、量 " + b.met.map((x) => f2(x.vr)).join("→") + " 倍 → " + (R1 ? "越攻越弱，偏空" : "越殺越弱，偏多");
    case "eaten": return head + "每次碰到後" + (R1 ? "回檔 " : "反彈 ") + b.deps.map(fp).join("→") + " " + unitOf(an.mkt) + " → " + (R1 ? "回檔越來越淺，壓力在被消化，偏多" : "反彈越來越弱，支撐在被吃掉，偏空");
    case "digest": return head + lead + "碰到後平均量 " + f2(b.avg) + " 倍、" + (R1 ? "在壓力下小幅整理、回得淺 → 賣壓不大，在消化，偏多" : "在支撐上小幅整理、反彈弱 → 只是賣壓暫停，偏空");
    case "exhaust": return head + lead + "碰到後平均量 " + f2(b.avg) + " 倍、" + (R1 ? "攻不上去又慢慢往下 → 多方沒力氣（衰竭），偏空" : "跌不下去又慢慢往上 → 空方沒力氣（衰竭），偏多");
    case "novol": return head + d(m.t) + " 碰到；這檔沒有成交量，量價不判讀";
    default: return head + kv(m) + " → 量價沒有明確訊號";
  }
}
function legText(g, an) {
  const fp = (x) => fmtPx(x, an.px);
  const d = (t) => dt(t, an.tf, an.t), u = unitOf(an.mkt);
  return d(g.t0) + "→" + d(g.t1) + " " + g.bars + " 根" + (g.dir === 1 ? "漲 " : "跌 ") + fp(g.pts) + " " + u + "（每根 " + fp(g.pb) + " " + u + (an.noVol || !isN(g.vrAvg) ? "" : "，量 " + f2(g.vrAvg) + " 倍") + "）" + (g.live ? "進行中" : "");
}
const sideW = (s) => (s > 0 ? "偏多" : s < 0 ? "偏空" : "中性");
export function renderAnalysis(an, opt = {}) {
  if (!an || !an.ok) return { ok: false, why: (an && an.why) || "算不出來" };
  const fp = (x) => fmtPx(x, an.px), fr = (lo, hi) => fmtRange(lo, hi, an.px);
  const u = unitOf(an.mkt), d = (t) => dt(t, an.tf, an.t), c = an.concl, P = an.pos, nv = an.noVol;
  // 力道
  const fl = (s) => { const f = an.force[s]; return (s === "up" ? "多方：" : "空方：") + (f.legs.length ? f.legs.map((g) => legText(g, an)).join(" → ") : "這段期間沒有完整的" + (s === "up" ? "上攻段" : "下殺段")); };
  const fu = an.force.up.sum, fd = an.force.dn.sum, weak = (x) => x === "dec" || x === "down";
  let fsum = "多方力道" + SUMW[fu] + "；空方力道" + SUMW[fd] + "。";
  if (weak(fu) && weak(fd)) fsum += "兩邊都在衰退，接下來看誰先重新放量。";
  // 受阻
  const block = { up: blockText(an.block.R, "R", an), dn: blockText(an.block.S, "S", an) };
  // 位階
  const m = P.macd, k = P.kd;
  const dist = [P.R ? "上方壓力 " + fr(P.R.lo, P.R.hi) + (P.R.dist ? " 約 " + fp(P.R.dist) + " " + u + "（" + f1(P.R.pct) + "%）" : "，正在測") : "上方沒有整理出壓力",
    P.S ? "下方支撐 " + fr(P.S.lo, P.S.hi) + (P.S.dist ? " 約 " + fp(P.S.dist) + " " + u + "（" + f1(P.S.pct) + "%）" : "，正在測") : "下方沒有整理出支撐"];
  const mcTxt = "MACD：DIF " + fp(m.dif) + " 在零軸" + (m.zero > 0 ? "上" : "下") + "，柱體" + (m.osc >= 0 ? "紅" : "綠") + "、連 " + m.streak + " 根" + (m.grow ? "放大" : "縮小")
    + (m.cross ? "；" + d(m.cross.t) + (m.cross.dir > 0 ? " 黃金交叉" : " 死亡交叉") + "（" + m.cross.ago + " 根前）" : "");
  const kdTxt = "KD：K " + f1(k.k) + "、D " + f1(k.d) + "，" + (k.zone === "hi" ? "高檔" : k.zone === "lo" ? "低檔" : "在中間")
    + (k.cross ? "；" + d(k.cross.t) + (k.cross.dir > 0 ? " 黃金交叉" : " 死亡交叉") + "（" + k.cross.ago + " 根前）" : "")
    + (k.dull === "hi" ? "；連 " + k.hiN + " 根在 80 以上，高檔鈍化（強勢）" : k.dull === "lo" ? "；連 " + k.loN + " 根在 20 以下，低檔鈍化（弱勢）" : "");
  const dv = P.div;
  const divLine = dv ? (dv.dir < 0 ? "頂背離：" : "底背離：") + d(dv.b.t) + " 價格比 " + d(dv.a.t) + (dv.dir < 0 ? " 高 " : " 低 ") + fp(Math.abs(dv.b.p - dv.a.p)) + " " + u + "，"
    + dv.by.map((x) => (x === "DIF" ? "DIF " + fp(dv.dif[0]) + "→" + fp(dv.dif[1]) : "K " + f1(dv.k[0]) + "→" + f1(dv.k[1]))).join("、") + (dv.dir < 0 ? " 沒跟上" : " 沒跟著破底") : "";
  const stackTxt = c.stack === 1 ? "合起來偏多疊加，可信度比較高。" : c.stack === -1 ? "合起來偏空疊加，可信度比較高。" : c.stack === 0 ? "合起來有矛盾：短線證據多空都有，先看哪一項先改變。" : "合起來沒有明顯的方向。";
  // 證據（價＋量 → 偏X）
  const ev = [];
  const L0 = (s) => (s === "R" ? an.R : an.S);
  for (const s of ["R", "S"]) { const b = an.block[s]; if (b && b.bias) ev.push([b.bias, 1, blockText(b, s, an).replace(/^(多方|空方)受阻在 /, "")]); }
  for (const s of ["R", "S"]) { const l = L0(s); if (l && l.testing && l.score >= 5) ev.push([s === "S" ? 1 : -1, 0, fr(l.lo, l.hi) + "【" + catName(l) + "】正在測" + (l.conf ? "，" + d(l.conf.t) + " 量 " + f2(l.conf.vr) + " 倍" + (l.conf.kind === "S" ? "承接" : "被擋") : "") + " → " + (s === "S" ? "偏多" : "偏空")]); }
  if (dv) ev.push([dv.dir, 2, divLine + " → " + (dv.dir < 0 ? "偏空" : "偏多")]);
  for (const s of ["up", "dn"]) {
    const f = an.force[s], g = f.legs[f.legs.length - 1], sg = (s === "up" ? 1 : -1) * (f.sum === "inc" || f.sum === "up" ? 1 : f.sum === "dec" || f.sum === "down" ? -1 : 0);
    if (g && sg) ev.push([sg, 3, (s === "up" ? "多方" : "空方") + "力道" + SUMW[f.sum] + "：最近一段每根 " + fp(g.pb) + " " + u + (nv || !isN(g.vrAvg) ? "" : "、量 " + f2(g.vrAvg) + " 倍") + " → " + sideW(sg)]);
  }
  if (isN(c.volR) && c.big[0][1]) ev.push([c.big[0][1], 4, "近 20 根下跌那幾根的平均量是上漲的 " + f2(c.volR) + " 倍 → " + sideW(c.big[0][1])]);
  if (c.seq) ev.push([c.seq, 5, "高點、低點一個比一個" + (c.seq > 0 ? "高" : "低") + " → " + sideW(c.seq)]);
  ev.push([m.zero, 6, "MACD DIF " + fp(m.dif) + " 在零軸" + (m.zero > 0 ? "上" : "下") + " → " + sideW(m.zero)]);
  if (k.cross && k.cross.ago <= 5) ev.push([k.cross.dir, 7, "KD " + (k.zone === "hi" ? "高檔" : k.zone === "lo" ? "低檔" : "") + (k.cross.dir > 0 ? "黃金交叉" : "死亡交叉") + "（K " + f1(k.k) + "）→ " + sideW(k.cross.dir)]);
  const pick = (s) => ev.filter((e) => e[0] === s).sort((x, y) => x[1] - y[1]).slice(0, 4).map((e) => e[2]);
  const bear = pick(-1), bull = pick(1);
  // 結論＋但是
  let but = "但是這只是依目前已收完的 K 整理，後面幾根還會改變";
  const B = c.but;
  if (B) {
    if (B.k === "level") but = "但是價格正" + (B.side === "S" ? "壓在 " : "碰到 ") + fr(B.lv.lo, B.lv.hi) + " 這個【" + catName(B.lv) + "】" + (B.side === "S" ? "支撐" : "壓力") + "上" + (B.lv.conf ? "，上次有量價" + (B.side === "S" ? "承接" : "擋住") : "");
    else if (B.k === "block") but = "但是" + blockText(an.block[B.side], B.side, an).replace(/：/, "，");
    else if (B.k === "div") but = "但是出現" + (dv.dir < 0 ? "頂背離" : "底背離");
    else if (B.k === "force") but = "但是" + (B.side === "up" ? "多方" : "空方") + "力道" + SUMW[an.force[B.side].sum];
    else if (B.k === "macd0") but = "但是 MACD 還在零軸" + (m.zero > 0 ? "上" : "下");
    else if (B.k === "seq") but = "但是高點、低點還是一個比一個" + (c.seq > 0 ? "高" : "低");
  }
  const concl = "大方向" + sideW(c.dirBig) + "，短線" + sideW(c.dirShort) + "；" + but + "。";
  // 關鍵價位（勾選的類別）
  const rows = pickLevels(an, opt.cats).map((l) => ({ side: l.side, px: fr(l.lo, l.hi), cat: catName(l), src: srcText(l, an.tf, an.t), conf: !!l.conf, star: l.star, testing: l.testing, l }));
  const now = { side: "now", px: fp(an.px) };
  const at = rows.findIndex((r) => r.side === "S");
  const levels = at < 0 ? rows.concat([now]) : rows.slice(0, at).concat([now], rows.slice(at));
  // 接下來看
  const next = [], below = (l) => an.levels.filter((x) => x.side === "S" && x.hi < l.lo).sort((a, b) => b.hi - a.hi)[0], above = (l) => an.levels.filter((x) => x.side === "R" && x.lo > l.hi).sort((a, b) => a.lo - b.lo)[0];
  const vw = nv ? "" : "放量";
  if (an.starS) { const y = below(an.starS); next.push([vw + "跌破 " + fr(an.starS.lo, an.starS.hi) + "、收在低檔", "支撐失守，偏空" + (y ? "，下一個看 " + fr(y.lo, y.hi) : "")]); }
  if (an.starR) { const y = above(an.starR); next.push([vw + "站上 " + fr(an.starR.lo, an.starR.hi) + "、收在高檔", "壓力被突破，偏多" + (y ? "，下一個看 " + fr(y.lo, y.hi) : "")]); }
  if (an.starS && an.starR) next.push([(nv ? "" : "量縮、") + "在 " + fp(an.starS.hi) + "～" + fp(an.starR.lo) + " 之間橫盤", "還沒分勝負，看 KD 會不會" + (k.k >= k.d ? "死亡交叉" : "黃金交叉")]);
  // 註腳
  const foot = [TF_ZH[an.tf] + "，資料到 " + an.t];
  if (an.partial) foot.push("最後一根還沒收");
  if (nv) foot.push("這檔沒有成交量，量價部分不判讀");
  else foot.push(an.vol.mode === "slot" ? "量比跟前 10 天同時段比" + (an.vol.fbN ? "（" + an.vol.fbN + " 根同時段量不夠，量比用前 20 根平均）" : "") : "量比用前 20 根平均");
  foot.push("這是依規則自動整理，不是投資建議");
  return { ok: true, concl, force: { up: fl("up"), dn: fl("dn"), sum: fsum }, block, pos: { dist: dist.join("；"), macd: mcTxt, kd: kdTxt, div: divLine, sum: stackTxt }, levels, bear, bull, next, foot: foot.join("；") };
}
