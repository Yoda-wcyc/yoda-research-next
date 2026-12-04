// SMC 市場結構偵測（Yoda 12-04；規格 SPEC_SMC.md §1＋§6 修訂 D1–D6）— 純函式，瀏覽器端算、Node 可測（tests/ta_smc.cjs）。
// 移植自 scratchpad smc/js/smc.js（demo 用的 IIFE 版）：只換模組外殼，偵測本體一字不改；Python 參考實作 smc/py/smc.py 對帳 0 差異（tests/fixtures/ta_smc_parity.json）。
// /ta 外部 n 照週期（D1）：日K 10、4H 10、週K 8、1H 12（呼叫端傳 opt.ext，見 SMC_EXT）；內部 n=3。
//
//   smc(bars, opt?) → { n, swings:{ext,int}, breaks:{ext,int}, weak:{ext,int}, liquidity:{eqh,eql,sweeps,pools},
//                       obs, obsAll, obsIntAll, pd, fvgs, fvgAll, state, stateInt }
//   state.prot＝受保護的高／低點（D2）：多方時收盤跌破它＝結構轉空；空方時收盤站上它＝結構轉多。act_hi／act_lo＝最近還沒被突破的 swing。
//   bars＝[{t,o,h,l,c,v}] 只給已收完的 K（t 原樣帶回）。所有「確認」都只看當根以前的 K。
//   opt＝{ ext:外部 n（預設 10；週K 8、1H 12）, lite:不算 FVG、也不算內部結構（劇本用）, internal:lite 時仍算內部結構, noInternal }
//
// 口徑（D 號＝規格 §6）：
//   ATR14   ＝Wilder RMA(TR,14)，同引擎：TR[0]=h−l；第 13 根＝TR[0..13] 由左到右加總 ÷14；之前沒有值。
//   量比 vr[i]＝v[i] ÷ (v[i−20]+…+v[i−1])/20；i<20、或 v[i] 與前 20 根任一根 ≤0 → null（那根當「無量」）。只顯示，不當門檻（D3）。
//   swing   ＝引擎 fractals(n)：高點 h[i] > max(h[i−n..i−1]) 且 h[i] ≥ max(h[i+1..i+n])；低點鏡像。確認在 i+n。外部 n=10（D1）、內部 n=3。
//   標籤    ＝跟同層前一個同類 swing 比：高 > 前高＝HH 否則 LH；低 < 前低＝LL 否則 HL；同層第一個＝null。
//   突破（D2）＝逐根走，先放入當根確認的 swing（取代舊的「目前高點／低點」ah/al），先判向上、再判向下：
//     · 狀態不是空方：收盤 > H[ah] → 結構延續（第一個突破也記 BOS，first:true），受保護低點＝這段推進的起點
//       ＝argmin L[max(ah, 上一個突破那根)..t]（被突破的 swing 很舊時，只從上一個突破之後找），ah 清空。
//     · 狀態是空方：收盤 > 受保護高點 → 結構轉多（CHoCH），受保護低點＝argmin L[受保護高點..t]；
//       否則收盤 > H[ah] → 只記「內部轉強」（weak，不翻狀態），ah 清空。結構轉多那根若也收過 H[ah]，ah 一併清空。
//     · 向下全部鏡像（受保護高點＝argmax H[...]）。argmin／argmax 同值取最早那根。
//   prot_i  ＝每個突破之後新的受保護點（結構轉多後＝argmin L[原受保護高點..t]＝這段推進真正的起點）。
//   displacement（D3）＝突破那根 b、b−1、b−2 依序找第一根：同向（多 c>o、空 c<o）、|實體| ≥ 1.0×ATR14[j]、|實體| ≥ 0.6×(h−l)。
//     okV／iV＝量價版（回測對照用）：同上，再加 vr[j] 為 null（無量）或 ≥1.5。
//   EQH／EQL（D6）＝外部 swing 高點相鄰兩個 i1<i2：|差| ≤ 0.1×ATR14[i2+n]，而且 i1、i2 之間（不含）沒有任何 K 的高 > 兩者較高；
//     價位＝兩者較高（等低鏡像取較低、看低）。
//   掃流動性＝池子＝已確認、還沒被「影線越過」的外部 swing。第 k 根最高 > 價位＝池子被拿走（taken_i=k）：收盤 < 價位＝掃流動性，
//     收盤 ≥ 價位＝被吃掉、不記掃。同一根掃到多個 → 記一筆，價位取最極端（同價取較晚），n＝掃到幾個；
//     src＝被掃的任一個屬於 k 以前已確認的 EQH（i1 或 i2）→ 'EQH'，否則 'swing'。低點鏡像。
//   OB（D4）＝每個 disp.ok 的突破：推進起點 s＝i<b、確認 ≤b 的最近反向 swing（同層）。從 displacement 那根 disp.i 的前一根往回找到 s（含），
//     第一根反向收盤（多方 c<o、空方 c>o）；找不到＝用 s 那根（start:true）。區間 [l,h]、mid。同邊同一根只當一次（先到先得）。
//     從 b+1 起：回測過＝第一根 l ≤ 上緣 且 h ≥ 下緣；失效＝收盤穿過遠端（多 c<下緣、空 c>上緣），找到就停。
//     obs＝每邊沒失效、(b,i) 最大的 3 個，依 (b,i) 排。obsIntAll＝內部結構突破照同一套（D5 劇本①內部選項用）。
//   溢價／折價＝最後一根：多方＝最近已確認外部 swing 低點 → 它之後（含）到最後一根的最高（同值取最早）；空方鏡像。
//     eq＝50%；多方 OTE＝[hi−0.79r, hi−0.62r]，空方 [lo+0.62r, lo+0.79r]；zone＝收盤 > eq 'premium'、< eq 'discount'、= 'eq'。
//   FVG     ＝第 i 根：多方 h[i−2] < l[i] → [h[i−2], l[i]]；空方 l[i−2] > h[i] → [h[i], l[i−2]]。從 i+1 起：多方 最低 < 上緣＝部分回補、
//             ≤ 下緣＝已回補；空方鏡像。fvgs＝沒回補完的，每邊最近 3 個。FVG 只畫價位：劇本、回測任何條件都不讀它。
export const EXT = 10, INT = 3;
const ATRN = 14, VN = 20, VX = 1.5, DB = 1.0, DF = 0.6, EQK = 0.1, KEEP = 3;

export function atr14(H, L, C) {
  const N = C.length, tr = new Array(N), out = new Array(N).fill(NaN);
  for (let i = 0; i < N; i++) tr[i] = i ? Math.max(H[i] - L[i], Math.abs(H[i] - C[i - 1]), Math.abs(L[i] - C[i - 1])) : H[i] - L[i];
  if (N < ATRN) return out;
  let s = 0;
  for (let i = 0; i < ATRN; i++) s += tr[i];
  out[ATRN - 1] = s / ATRN;
  for (let i = ATRN; i < N; i++) out[i] = (out[i - 1] * (ATRN - 1) + tr[i]) / ATRN;
  return out;
}
export function volRatio(V) {
  const N = V.length, out = new Array(N).fill(null);
  for (let i = VN; i < N; i++) {
    if (!(V[i] > 0)) continue;
    let s = 0, ok = true;
    for (let j = i - VN; j < i; j++) { if (!(V[j] > 0)) { ok = false; break; } s += V[j]; }
    if (ok) out[i] = V[i] / (s / VN);
  }
  return out;
}
export function fractals(H, L, n) {
  const hi = [], lo = [];
  for (let i = n; i < H.length - n; i++) {
    let a = true, b = true, c = true, d = true;
    for (let j = i - n; j < i; j++) { if (!(H[i] > H[j])) a = false; if (!(L[i] < L[j])) c = false; }
    for (let j = i + 1; j <= i + n; j++) { if (!(H[i] >= H[j])) b = false; if (!(L[i] <= L[j])) d = false; }
    if (a && b) hi.push(i);
    if (c && d) lo.push(i);
  }
  return [hi, lo];
}
// 引擎 break_events 原樣（只給「n=2 跟引擎對帳」驗收用；結構判定用下面的 structure）
export function breakEvents(C, H, L, hi, lo, n) {
  const hiAt = new Map(hi.map((i) => [i + n, i])), loAt = new Map(lo.map((i) => [i + n, i]));
  let ah = null, al = null, bias = null;
  const ev = [];
  for (let t = 0; t < C.length; t++) {
    if (hiAt.has(t)) ah = hiAt.get(t);
    if (loAt.has(t)) al = loAt.get(t);
    if (ah != null && C[t] > H[ah]) { ev.push({ i: t, type: bias === "down" ? "CHoCH" : "BOS", dir: "up", level: H[ah], swing_i: ah }); bias = "up"; ah = null; }
    if (al != null && C[t] < L[al]) { ev.push({ i: t, type: bias === "up" ? "CHoCH" : "BOS", dir: "down", level: L[al], swing_i: al }); bias = "down"; al = null; }
  }
  return { ev, ah, al, bias };
}
function swingList(bars, H, L, hi, lo, n) {
  const out = [];
  let ph = null, pl = null;
  const all = hi.map((i) => ["H", i]).concat(lo.map((i) => ["L", i])).sort((a, b) => a[1] - b[1] || (a[0] === "H" ? -1 : 1));
  for (const [k, i] of all) {
    const p = k === "H" ? H[i] : L[i];
    let label = null;
    if (k === "H") { if (ph != null) label = p > ph ? "HH" : "LH"; ph = p; }
    else { if (pl != null) label = p < pl ? "LL" : "HL"; pl = p; }
    out.push({ kind: k, i, t: bars[i].t, p, conf_i: i + n, conf_t: bars[i + n].t, label });
  }
  return out;
}
export function dispAt(b, dir, O, H, L, C, A, VR) {
  const r = { ok: false, i: null, body_atr: null, body_frac: null, vr: null, noVol: VR[b] == null, okV: false, iV: null };
  for (let j = b; j >= Math.max(0, b - 2); j--) {
    const body = C[j] - O[j], ab = Math.abs(body), rg = H[j] - L[j];
    if (dir === "up" ? !(body > 0) : !(body < 0)) continue;
    if (!(ab >= DB * A[j]) || !(ab >= DF * rg)) continue;   // A[j] NaN → 不成立
    if (!r.ok) Object.assign(r, { ok: true, i: j, body_atr: ab / A[j], body_frac: ab / rg, vr: VR[j], noVol: VR[j] == null });
    if (!r.okV && (VR[j] == null || VR[j] >= VX)) { r.okV = true; r.iV = j; }
    if (r.okV) break;
  }
  return r;
}
const argExt = (P, a, b, up) => { let m = a; for (let j = a; j <= b; j++) if (up ? P[j] > P[m] : P[j] < P[m]) m = j; return m; };
function structure(bars, O, H, L, C, A, VR, n) {
  const [hi, lo] = fractals(H, L, n);
  const hiAt = new Map(hi.map((i) => [i + n, i])), loAt = new Map(lo.map((i) => [i + n, i]));
  const T = (i) => bars[i].t, breaks = [], weak = [];
  let ah = null, al = null, bias = null, prot = null, lb = null;   // lb＝上一個突破那根
  const brk = (t, dir, type, first, s, lv) => (lb = t, breaks.push({ i: t, t: T(t), dir, type, first, level: lv, swing_i: s, swing_t: T(s), disp: dispAt(t, dir, O, H, L, C, A, VR) }));
  const setP = (p) => (breaks[breaks.length - 1].prot_i = p);   // 突破後新的受保護點（劇本②的推進起點／停損用）
  const wk = (t, dir, s, lv) => weak.push({ i: t, t: T(t), dir, level: lv, swing_i: s, swing_t: T(s) });
  for (let t = 0; t < C.length; t++) {
    if (hiAt.has(t)) ah = hiAt.get(t);
    if (loAt.has(t)) al = loAt.get(t);
    if (bias === "down") {
      if (C[t] > H[prot]) { const s = prot; brk(t, "up", "CHoCH", false, s, H[s]); bias = "up"; prot = argExt(L, s, t, false); setP(prot); if (ah != null && C[t] > H[ah]) ah = null; }
      else if (ah != null && C[t] > H[ah]) { wk(t, "up", ah, H[ah]); ah = null; }
    } else if (ah != null && C[t] > H[ah]) { const s = ah, s0 = lb == null ? s : Math.max(s, lb); brk(t, "up", "BOS", bias == null, s, H[s]); bias = "up"; prot = argExt(L, s0, t, false); setP(prot); ah = null; }
    if (bias === "up") {
      if (C[t] < L[prot]) { const s = prot; brk(t, "down", "CHoCH", false, s, L[s]); bias = "down"; prot = argExt(H, s, t, true); setP(prot); if (al != null && C[t] < L[al]) al = null; }
      else if (al != null && C[t] < L[al]) { wk(t, "down", al, L[al]); al = null; }
    } else if (al != null && C[t] < L[al]) { const s = al, s0 = lb == null ? s : Math.max(s, lb); brk(t, "down", "BOS", bias == null, s, L[s]); bias = "down"; prot = argExt(H, s0, t, true); setP(prot); al = null; }
  }
  return { n, hi, lo, swings: swingList(bars, H, L, hi, lo, n), breaks, weak, act: { hi: ah, lo: al }, bias, prot };
}
function orderBlocks(bars, O, H, L, C, st) {
  const N = C.length, out = [], used = new Set(), T = (i) => bars[i].t;
  for (const e of st.breaks) {
    if (!e.disp.ok) continue;
    const up = e.dir === "up", src = up ? st.lo : st.hi;
    let s = null;
    for (let q = src.length - 1; q >= 0; q--) if (src[q] < e.i && src[q] + st.n <= e.i) { s = src[q]; break; }
    if (s == null) continue;
    let ob = null;
    for (let j = e.disp.i - 1; j >= s; j--) if (up ? C[j] < O[j] : C[j] > O[j]) { ob = j; break; }
    const start = ob == null;
    if (start) ob = s;
    const side = up ? "bull" : "bear";
    if (used.has(side + ob)) continue;
    used.add(side + ob);
    const lo = L[ob], hi = H[ob];
    let touch = null, inv = null;
    for (let k = e.i + 1; k < N; k++) {
      if (touch == null && L[k] <= hi && H[k] >= lo) touch = k;
      if (up ? C[k] < lo : C[k] > hi) { inv = k; break; }
    }
    out.push({ side, i: ob, t: T(ob), lo, hi, mid: (lo + hi) / 2, b: e.i, b_t: T(e.i), brk: e.type, from_i: s, disp_i: e.disp.i, start,
      touch_i: touch, touch_t: touch == null ? null : T(touch), inv_i: inv, inv_t: inv == null ? null : T(inv),
      status: inv != null ? "失效" : touch != null ? "回測過" : "未回測" });
  }
  return out;
}

export function smc(bars, opt) {
  opt = opt || {};
  const N = bars.length, NE = opt.ext || EXT;
  const O = new Array(N), H = new Array(N), L = new Array(N), C = new Array(N), V = new Array(N);
  for (let i = 0; i < N; i++) { const b = bars[i]; O[i] = +b.o; H[i] = +b.h; L[i] = +b.l; C[i] = +b.c; V[i] = b.v == null ? 0 : +b.v; }
  const A = atr14(H, L, C), VR = volRatio(V), T = (i) => bars[i].t;
  const ext = structure(bars, O, H, L, C, A, VR, NE);
  const lite = !!opt.lite, doInt = !opt.noInternal && (!lite || !!opt.internal);
  const int = doInt ? structure(bars, O, H, L, C, A, VR, INT) : { swings: [], breaks: [], weak: [] };

  // ── 等高／等低（D6）──
  const eqh = [], eql = [], eqOf = { H: new Map(), L: new Map() };   // swing i → 最早確認它屬於某對 EQ 的那根
  for (const [kind, idx, P] of [["H", ext.hi, H], ["L", ext.lo, L]]) {
    const isH = kind === "H";
    for (let q = 1; q < idx.length; q++) {
      const i1 = idx[q - 1], i2 = idx[q], conf = i2 + NE, a = A[conf];
      if (!(Math.abs(P[i1] - P[i2]) <= EQK * a)) continue;
      const lv = isH ? Math.max(P[i1], P[i2]) : Math.min(P[i1], P[i2]);
      let clean = true;
      for (let j = i1 + 1; j < i2; j++) if (isH ? H[j] > lv : L[j] < lv) { clean = false; break; }
      if (!clean) continue;
      (isH ? eqh : eql).push({ kind: isH ? "EQH" : "EQL", i1, t1: T(i1), p1: P[i1], i2, t2: T(i2), p2: P[i2], level: lv, conf_i: conf, conf_t: T(conf), diff_atr: Math.abs(P[i1] - P[i2]) / a });
      for (const i of [i1, i2]) if (!eqOf[kind].has(i)) eqOf[kind].set(i, conf);
    }
  }
  // ── 流動性池＋掃流動性 ──
  const sweeps = [], pools = ext.swings.map((s) => ({ kind: s.kind, i: s.i, conf_i: s.conf_i, level: s.p, taken_i: null }));
  {
    const rec = new Map(pools.map((p) => [p.kind + p.i, p])), confAt = new Map();
    for (const p of pools) { if (!confAt.has(p.conf_i)) confAt.set(p.conf_i, []); confAt.get(p.conf_i).push(p); }
    let pool = { H: [], L: [] };
    for (let k = 0; k < N; k++) {
      if (confAt.has(k)) for (const p of confAt.get(k)) pool[p.kind].push(p.i);
      for (const kind of ["H", "L"]) {
        if (!pool[kind].length) continue;
        const isH = kind === "H", P = isH ? H : L, sw = [], keep = [];
        for (const i of pool[kind]) {
          if (isH ? H[k] > P[i] : L[k] < P[i]) { rec.get(kind + i).taken_i = k; if (isH ? C[k] < P[i] : C[k] > P[i]) sw.push(i); }
          else keep.push(i);
        }
        pool[kind] = keep;
        if (!sw.length) continue;
        let top = sw[0];
        for (const i of sw) if ((isH ? P[i] > P[top] : P[i] < P[top]) || (P[i] === P[top] && i > top)) top = i;
        const eq = sw.some((i) => eqOf[kind].has(i) && eqOf[kind].get(i) <= k);
        const pen = isH ? H[k] - P[top] : P[top] - L[k];
        sweeps.push({ i: k, t: T(k), side: isH ? "high" : "low", level: P[top], swing_i: top, swing_t: T(top), src: eq ? (isH ? "EQH" : "EQL") : "swing", n: sw.length,
          pen, pen_atr: Number.isFinite(A[k]) ? pen / A[k] : null, vr: VR[k] });
      }
    }
  }
  // ── Order Block（D4）──
  const obsAll = orderBlocks(bars, O, H, L, C, ext), obsIntAll = doInt ? orderBlocks(bars, O, H, L, C, int) : [];
  const pick = (arr, side, key) => arr.filter((x) => x.side === side).sort(key).slice(-KEEP);
  const obKey = (a, b) => a.b - b.b || a.i - b.i;
  const alive = obsAll.filter((x) => x.inv_i == null);
  const obs = pick(alive, "bull", obKey).concat(pick(alive, "bear", obKey)).sort(obKey);
  // ── FVG（只標價位）──
  const fvgAll = [];
  for (let i = 2; i < (lite ? 0 : N); i++) {
    for (const up of [true, false]) {
      const bot = up ? H[i - 2] : H[i], top = up ? L[i] : L[i - 2];
      if (!(bot < top)) continue;
      let part = null, fill = null;
      for (let k = i + 1; k < N; k++) {
        if (part == null && (up ? L[k] < top : H[k] > bot)) part = k;
        if (up ? L[k] <= bot : H[k] >= top) { fill = k; break; }
      }
      fvgAll.push({ side: up ? "bull" : "bear", i, t: T(i), lo: bot, hi: top, mid: (bot + top) / 2,
        part_i: part, part_t: part == null ? null : T(part), fill_i: fill, fill_t: fill == null ? null : T(fill),
        status: fill != null ? "已回補" : part != null ? "部分回補" : "未回補" });
    }
  }
  const open = fvgAll.filter((x) => x.fill_i == null), fkey = (a, b) => a.i - b.i;
  const fvgs = pick(open, "bull", fkey).concat(pick(open, "bear", fkey)).sort((a, b) => a.i - b.i || (a.side === "bull" ? -1 : 1));
  // ── 狀態、溢價／折價 ──
  const stOf = (x) => { const last = x.breaks[x.breaks.length - 1] || null, up = x.bias === "up";
    return { dir: last ? last.dir : null, i: last ? last.i : null, t: last ? last.t : null, type: last ? last.type : null,
      act_hi: x.act.hi == null ? null : { i: x.act.hi, t: T(x.act.hi), p: H[x.act.hi] },
      act_lo: x.act.lo == null ? null : { i: x.act.lo, t: T(x.act.lo), p: L[x.act.lo] },
      prot: x.prot == null ? null : { i: x.prot, t: T(x.prot), p: up ? L[x.prot] : H[x.prot] } }; };
  const state = stOf(ext), stateInt = doInt ? stOf(int) : null;   // stateInt：內部結構的狀態（D5 劇本①內部選項用）
  const pd = pdAt(bars, H, L, C, ext, state.dir, N - 1);
  return { n: N, swings: { ext: ext.swings, int: int.swings }, breaks: { ext: ext.breaks, int: int.breaks }, weak: { ext: ext.weak, int: int.weak },
    liquidity: { eqh, eql, sweeps, pools }, obs, obsAll, obsIntAll, pd, fvgs, fvgAll, state, stateInt };
}
function pdAt(bars, H, L, C, ext, dir, k) {
  if (!dir) return null;
  const up = dir === "up", src = up ? ext.lo : ext.hi;
  let s = null;
  for (let q = src.length - 1; q >= 0; q--) if (src[q] + ext.n <= k) { s = src[q]; break; }
  if (s == null) return null;
  const e = argExt(up ? H : L, s, k, up);
  const lo = up ? L[s] : L[e], hi = up ? H[e] : H[s], r = hi - lo, eq = (lo + hi) / 2;
  const ote = up ? [hi - 0.79 * r, hi - 0.62 * r] : [lo + 0.62 * r, lo + 0.79 * r];
  const c = C[k];
  return { dir, lo: { i: up ? s : e, t: bars[up ? s : e].t, p: lo }, hi: { i: up ? e : s, t: bars[up ? e : s].t, p: hi }, eq, ote,
    zone: c > eq ? "premium" : c < eq ? "discount" : "eq", inOTE: c >= ote[0] && c <= ote[1], c, k, t: bars[k].t };
}

// D1：外部 swing 左右各幾根（/ta 依週期傳給 smc 的 opt.ext）
export const SMC_EXT = { "1H": 12, "4H": 10, D: 10, W: 8 };
