// SMC 劇本示意 K（Yoda 12-04；規格 SPEC_SMC.md §2）：空轉多／多轉空各三條，瀏覽器端純函式、決定性亂數。
//   移植自 scratchpad smc/js/smc_scen.js（demo 用的 IIFE 版，跟這裡同一套程式）：只換模組外殼；futureTimes／tickOf／mirrorK 用 lib/ta-scenario.js 匯出的（不改它）。
//
//   smcScenarios(bars, opt) → { dir, names, K, tick, A, lv, list:[三條，算不出＝null], nos:[算不出的白話原因，算得出＝null], ms }
//     回傳形狀同 /ta lib/ta-scenario.js 的 scenarios()；opt＝{ tf:'1H'|'4H'|'D', mkt, tz, dir:1 空轉多｜-1 多轉空, mss_internal:false, ext:外部 swing 寬度（預設 10） }
//     /ta 不接 mss_internal（D5 Yoda 12-04 先關），ext 照 lib/ta-smc.js SMC_EXT。
//   收盤走 Brownian bridge 串起劇本轉折＋固定種子逐一試；條件不是畫出來的，而是把 實際 K＋示意 K 丟進 smc() 偵測，
//     在示意 K 上逐根判，第一根成立的才標；多轉空＝K 上下翻轉跑同一套空轉多再翻回來（鏡像）。
//   ①掃低點→有力的結構轉多→回到多方 OB 內收紅；②結構轉多→收盤進折價區→收盤站回 50%；③多方結構的結構延續→回測 HL 附近→收盤站上回測那根高點。
//   §6：結構轉多＝收盤站上「受保護高點」（smc.js state.prot，D2）；有力的突破＝實體 ≥1 ATR 且佔全長 ≥六成（D3，量只標註）；
//   OB＝有力的突破那根之前最後一根收黑（D4）。opt.mss_internal（預設關，D5）：①改用「掃外部低點後，內部結構（n=3）有力的轉多」。
//   出場只有一個（對面的流動性），row.kind 沿用 'ex1' 讓 /ta 畫面相容，名稱寫「出場」。
//   FVG 不讀：本檔只用 smc() 的 swings／breaks／liquidity／obsAll（lite 模式根本不算 FVG）。
//   示意 K 只給畫面看：不進回測、訊號。
import * as SMC from "./ta-smc";
import { futureTimes, tickOf, mirrorK } from "./ta-scenario";

// ───── 只在這裡用的小工具（同 lib/ta-scenario.js 內部那幾個，它沒有匯出）─────
const hmOf = (t) => { const m = /\d{4}-\d\d-\d\d[ T](\d\d):(\d\d)/.exec(String(t)); return m ? +m[1] * 60 + +m[2] : null; };
function prng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (R) => { let u = 0; while (!u) u = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R()); };
const dec = (t) => (String(t).split(".")[1] || "").length;
const rt = (x, t) => Math.round(x / t) * t;
const avgV = (get, k) => { let s = 0, c = 0; for (let j = k - 20; j < k; j++) { const x = get(j); if (x != null) { s += x; c++; } } return c ? s / c : 0; };
const fpx = (x) => (x == null || !Number.isFinite(Number(x)) ? "—" : Number(x).toLocaleString("en-US", { maximumFractionDigits: 4 }));

export const WIN = 320;
const SEEDS = 150, LOOK = 60, SWW = 30, NEAR = 0.5;
const NSIM = { "1H": [60, 70], "4H": [50, 60], D: [30, 40] };
// 現在看得到的距離上限（關鍵價離現價幾倍 ATR）：12-04 Yoda「全部做」日K 3→6、4H 5→6（1H 原本就 6），三個週期一律 6
const FARTF = { "1H": 6, "4H": 6, D: 6 }, RRMIN = 0.5, STOPMAX = 5, STEP = 0.38, WICK = 0.44;
const PNAME = { entry: "進場", stop: "停損", ex1: "出場" };

// 偵測＋流動性池（池子被影線越過＝移出那根，直接用 smc.js liquidity.pools 的 taken_i）
//   mssi＝①的 mss_internal（D5）：要算內部結構，①改讀內部結構的突破與 OB；其他劇本不算省時間。
//   ne＝外部 swing 寬度（D1：日K／4H 10、1H 12；沒給＝smc.js 預設 10）。示意段每次重算偵測都帶同一個 ne（放在 simulate 的 ctx.ne）。
function ctxOf(bars, mssi, ne) {
  const N = bars.length, O = new Array(N), H = new Array(N), L = new Array(N), C = new Array(N);
  for (let i = 0; i < N; i++) { O[i] = bars[i].o; H[i] = bars[i].h; L[i] = bars[i].l; C[i] = bars[i].c; }
  const det = SMC.smc(bars, { ext: ne, lite: true, internal: !!mssi }), A = SMC.atr14(H, L, C), rem = new Map();
  for (const p of det.liquidity.pools) rem.set(p.kind + p.i, p.taken_i);
  return { bars, det, N, O, H, L, C, A, rem, mssi: !!mssi };
}
const inPool = (cx, s, k) => s.conf_i <= k && (cx.rem.get(s.kind + s.i) == null || cx.rem.get(s.kind + s.i) > k);
const lastSwing = (cx, kind, before) => { const sw = cx.det.swings.ext; for (let q = sw.length - 1; q >= 0; q--) if (sw[q].kind === kind && sw[q].i < before && sw[q].conf_i <= before) return sw[q]; return null; };
// 對面的流動性：第 k 根收完時池子裡、高於 px 的最近外部高點；這段推進的最高點 leg 比它近時用 leg（等高另外標）
function target(cx, k, px, leg) {
  let best = null;
  for (const s of cx.det.swings.ext) if (s.kind === "H" && s.p > px && inPool(cx, s, k) && (!best || s.p < best.p)) best = s;
  const eq = best && cx.det.liquidity.eqh.some((e) => e.conf_i <= k && Math.abs(e.level - best.p) < 1e-9);
  if (leg != null && leg > px && (!best || leg < best.p)) return { p: leg, src: "leg" };
  return best ? { p: best.p, src: eq ? "EQH" : "swing", i: best.i } : null;
}

// ───── 三條劇本的條件（canonical＝空轉多）─────
// 每個 setup＝一次結構轉多（①②）或多方的結構延續（③），有效期＝從它那個突破到下一個同一層的突破之前（end＝資料長度）。
// setupN 回 st：stage＝'hit' 時 st.k＝第一根成立的進場；其他 stage＝停在哪一步。回測（py/backtest.py）逐行照抄這三個函式，
// js/enum_setups.cjs 對 Python 驗全段 0 差異，所以回測跑的就是這裡的規則。
const brsOf = (cx, si) => (si === 0 && cx.mssi ? cx.det.breaks.int : cx.det.breaks.ext);
const IS = [(b) => b.dir === "up" && b.type === "CHoCH", (b) => b.dir === "up" && b.type === "CHoCH", (b, q) => q >= 1 && b.dir === "up" && b.type === "BOS"];   // ③：q≥1 且 BOS 向上＝已是多方結構
const nbOf = (brs, q, end) => (q + 1 < brs.length ? brs[q + 1].i : end);
function setup1(cx, q, end) {
  const { det, O, L, C } = cx, brs = brsOf(cx, 0), OBS = cx.mssi ? det.obsIntAll : det.obsAll, ch = brs[q], nb = nbOf(brs, q, end);
  const st = { ch, live: nb >= end, stage: null };
  if (!ch.disp.ok) { st.stage = "noDisp"; return st; }
  const ob = OBS.find((o) => o.side === "bull" && o.b === ch.i);
  if (!ob) { st.stage = "noOB"; return st; }
  let sw = null;
  for (const s of det.liquidity.sweeps) if (s.side === "low" && s.i <= ch.i && s.i >= ch.i - SWW) sw = s;
  st.ob = ob; st.sw = sw;
  if (!sw) { st.stage = "noSweep"; return st; }
  st.stage = "waitRetest";
  for (let k = ch.i + 1; k < Math.min(nb, end); k++) {
    if (C[k] < sw.level) { st.stage = "voidStop"; st.k = k; break; }
    if (ob.inv_i != null && k >= ob.inv_i) { st.stage = "voidOB"; st.k = ob.inv_i; break; }
    if (L[k] <= ob.hi && C[k] > O[k] && C[k] >= ob.lo) { st.stage = "hit"; st.k = k; break; }
  }
  return st;
}
function hit1(cx, st) {
  const k = st.k; let leg = -Infinity; for (let j = st.sw.i; j <= k; j++) leg = Math.max(leg, cx.H[j]);
  return { k, stop: st.sw.level, tgt: target(cx, k, cx.C[k], leg), trig: st.ob.hi, ch: st.ch, ob: st.ob, sw: st.sw };
}
// ②推進起點＝結構轉多那時的受保護低點（smc.js prot_i＝原受保護高點到結構轉多那根之間的最低點，D2）
function setup2(cx, q, end) {
  const { det, H, L, C } = cx, brs = det.breaks.ext, ch = brs[q], nb = nbOf(brs, q, end);
  const og = ch.prot_i == null ? null : { i: ch.prot_i, t: cx.bars[ch.prot_i].t, p: L[ch.prot_i] };
  const st = { ch, live: nb >= end, stage: null, og };
  if (!og) { st.stage = "noOrigin"; return st; }
  let top = -Infinity; for (let j = og.i; j <= ch.i; j++) top = Math.max(top, H[j]);
  let j0 = null, mn = Infinity;
  st.stage = "waitDiscount"; st.top = top;
  for (let k = ch.i + 1; k < Math.min(nb, end); k++) {
    if (C[k] < og.p) { st.stage = "voidStop"; st.k = k; break; }
    top = Math.max(top, H[k]); st.top = top;
    const eq = (og.p + top) / 2;
    if (j0 != null) mn = Math.min(mn, L[k]);
    if (j0 == null) { if (C[k] < eq) { j0 = k; mn = L[k]; st.stage = "waitReclaim"; st.j0 = k; } continue; }
    if (C[k] > eq) { st.stage = "hit"; st.k = k; st.eq = eq; st.mn = mn; break; }
  }
  return st;
}
function hit2(cx, st) {
  const { k, og, top, j0, mn } = st, r = top - og.p, ote = mn <= top - 0.62 * r ? (mn < top - 0.79 * r ? "deep" : "in") : "no";
  return { k, stop: og.p, tgt: target(cx, k, cx.C[k], top), trig: st.eq, ch: st.ch, og, top, j0, eqJ0: (og.p + Math.max(...cx.H.slice(og.i, j0 + 1))) / 2, ote, mn };
}
function setup3(cx, q, end) {
  const { det, H, L, C, A } = cx, brs = det.breaks.ext, bs = brs[q], nb = nbOf(brs, q, end);
  const hl = lastSwing(cx, "L", bs.i), st = { bs, live: nb >= end, stage: null, hl };
  if (!hl) { st.stage = "noHL"; return st; }
  const near = hl.p + NEAR * A[bs.i];
  let jt = null, r = null;
  st.stage = "waitTouch"; st.near = near;
  for (let k = bs.i + 1; k < Math.min(nb, end); k++) {
    if (C[k] < hl.p) { st.stage = "voidStop"; st.k = k; break; }
    if (jt == null) { if (L[k] <= near) { jt = r = k; st.stage = "waitBreak"; st.r = r; st.jt = jt; } continue; }
    if (C[k] > H[r]) { st.stage = "hit"; st.k = k; break; }
    if (L[k] <= L[r]) { r = k; st.r = r; }
  }
  return st;
}
function hit3(cx, st) {
  const k = st.k; let leg = -Infinity; for (let j = st.bs.i; j <= k; j++) leg = Math.max(leg, cx.H[j]);
  return { k, stop: st.hl.p, tgt: target(cx, k, cx.C[k], leg), trig: cx.H[st.r], bs: st.bs, hl: st.hl, r: st.r, jt: st.jt, near: st.near };
}
const SETUP = [setup1, setup2, setup3], HIT = [hit1, hit2, hit3];
// 回 { hit：k≥k0 第一個進場, last：最後一個 setup 在 end 時走到哪 }；進場在 k0 之前的 setup 記成 entered（已經走完）
const scanOf = (si) => (cx, k0, end) => {
  const brs = brsOf(cx, si);
  let last = null;
  for (let q = 0; q < brs.length; q++) {
    if (!IS[si](brs[q], q)) continue;
    const st = SETUP[si](cx, q, end);
    last = st;
    if (st.stage === "hit") { if (st.k < k0) st.stage = "entered"; else return { hit: HIT[si](cx, st), last: st }; }
  }
  return { hit: null, last };
};
const SCANS = [scanOf(0), scanOf(1), scanOf(2)];

// ───── 示意 K 生成（同 ta-scenario：每段收盤走 Brownian bridge 到段終點；段＝{n,to,init,cmin,cmax,hmax,lmin,lowAt,bull,body,vm,vs,brk,mark}）─────
// s＝{c, k（示意第幾根）, X（實際＋目前為止的示意 K，canonical）, ctx（這個種子共用）}；to／init 在段開始時算一次。
function simulate(phases, env, R) {
  const { act, A, tick, cl, fut, hasVol, slotV, slotR, tf, NA } = env;
  const X = act.slice(), sim = [], ctx = { ne: env.ne };
  let c = act[NA - 1].c, k = 0;
  for (const P of phases) {
    const s0 = { c, k, X, ctx, A };
    if (P.init && P.init(s0) === false) return ctx.fail || "段落前提不成立";
    const n = typeof P.n === "function" ? P.n(s0) : P.n;
    if (!(n >= 1)) return "段太短";
    if (k + n > fut.length) return "段太短";
    const end = P.to(s0);
    for (let j = 0; j < n; j++, k++) {
      const s = { c, k, X, ctx, A }, rem = n - j, sl = fut[k], f = sl.f, rs = slotR(sl.slot) * f;
      const sg = STEP * A * (P.vs || 1) * Math.sqrt(rs);
      let cc = c + (end - c) / rem + sg * Math.sqrt((rem - 1) / rem) * gauss(R);
      const gap = sl.open ? gauss(R) * (tf === "D" ? 0.1 : 0.06) * A : 0;
      const o = cl(rt(c + gap, tick));
      if (P.bull) cc = Math.max(cc, o + (P.body || 0.12) * A);
      if (P.cmin) cc = Math.max(cc, P.cmin(s));
      if (P.cmax) cc = Math.min(cc, P.cmax(s));
      cc = cl(rt(cc, tick));
      const wk = WICK * A * Math.sqrt(rs * (P.vs || 1)) * (P.wk || 1);
      let h = Math.max(o, cc) + Math.min(2, Math.abs(gauss(R))) * wk, l = Math.min(o, cc) - Math.min(2, Math.abs(gauss(R))) * wk;
      if (P.hmax) h = Math.min(h, P.hmax(s));
      if (P.lmin) l = Math.max(l, P.lmin(s));
      if (P.lowAt && j === n - 1) l = P.lowAt(s);
      h = Math.max(cl(Math.round(h / tick - 1e-9) * tick), o, cc); l = Math.min(cl(Math.round(l / tick + 1e-9) * tick), o, cc);
      let v = 0;
      if (hasVol && P.brk) v = Math.round(avgV((q) => X[q].v, X.length) * (1.7 + 0.6 * R()));
      else if (hasVol) v = Math.max(1, Math.round(slotV(sl.slot) * (P.vm || 1) * f * Math.exp(0.18 * gauss(R))));
      const b = { t: sl.t, o, h, l, c: cc, v, note: sl.note };
      sim.push(b); X.push(b);
      c = cc;
    }
    if (P.mark) ctx[P.mark] = NA + k - 1;   // 這段最後一根的位置
  }
  for (let q = 0; q < sim.length; q++) {
    const b = sim[q], pc = q ? sim[q - 1].c : act[NA - 1].c;
    if (!(b.l <= Math.min(b.o, b.c) && Math.max(b.o, b.c) <= b.h) || b.h - b.l > 3.5 * A || Math.abs(b.c - pc) > 2.5 * A) return "振幅過大";
  }
  return { sim, X };
}
const need = (d, A, r = 0.6) => Math.max(1, Math.ceil(Math.abs(d) / (r * A)));
// 段落積木（canonical）
const B = {
  // 往上推到 lv 之下等著（不先越過 lv）
  //   要突破的價位 lv 在段開始時用偵測算（示意 K 自己也會長出新的外部高點，要突破的是那時候「目前的」外部高點）
  rise: (A, u, n, floor, pick) => ({ init: (s) => { const lv = pick(s); if (lv == null) return fail(s, "找不到要突破的外部高點"); s.ctx.lv = lv; return true; },
    n: (s) => Math.max(n, need(Math.max(0, s.ctx.lv - 0.35 * A - s.c), A, 0.55)), to: (s) => s.ctx.lv - (0.2 + 0.25 * u()) * A,
    cmax: (s) => s.ctx.lv - 0.08 * A, hmax: (s) => s.ctx.lv - 0.02 * A, lmin: floor != null ? () => floor : null }),
  // 有力的突破：一根實體 ≥1.15 ATR、放量，收在 lv 之上
  brk: (A, u) => ({ n: 1, to: (s) => Math.max(s.ctx.lv + (0.3 + 0.5 * u()) * A, s.c + (1.25 + 0.3 * u()) * A), bull: 1, body: 1.15, brk: 1, vs: 0.6, wk: 0.5, mark: "brk", cmin: (s) => s.ctx.lv + 0.15 * A }),
  ext: (A, u) => ({ n: 2 + Math.floor(u() * 3), to: (s) => s.c + (0.5 + 0.7 * u()) * A, bull: 1, body: 0.1, cmin: (s) => s.ctx.lv, mark: "ext" }),
  // 漲到對面流動性之上（init 算目標）
  run: (A, u, n0, floor) => ({ init: (s) => { s.ctx.tg = tgtNow(s, floor); return s.ctx.tg != null || fail(s, "上方沒有對面的流動性"); },
    n: (s) => Math.max(n0, need(s.ctx.tg - s.c, A, 0.6)), to: (s) => s.ctx.tg + (0.35 + 0.5 * u()) * A, cmin: () => floor + 0.1 * A, vm: 1.1, mark: "run" }),
  rest: (A, u, floor) => ({ n: (s) => s.ctx.restN, to: (s) => s.c - (0.3 + 0.8 * u()) * A, cmin: () => floor + 0.1 * A }),
};
const fail = (s, why) => { s.ctx.fail = why; return false; };
// 結構轉多要突破的：空方狀態下的受保護高點（D2，smc.js state.prot）；pickCH1＝①用（mss_internal 時看內部結構）
//   結構延續：狀態是多方時，外部高點與近 10 根最高取大的
const pickCH = (s) => { const d = SMC.smc(s.X, { ext: s.ctx.ne, lite: true }); return d.state.dir === "down" && d.state.prot ? d.state.prot.p : null; };
const pickCH1 = (s, mssi) => { if (!mssi) return pickCH(s); const d = SMC.smc(s.X, { ext: s.ctx.ne, lite: true, internal: true }).stateInt; return d.dir === "down" && d.prot ? d.prot.p : null; };
const pickBOS = (s) => { const d = SMC.smc(s.X, { ext: s.ctx.ne, lite: true }); if (d.state.dir !== "up") return null; let hi = d.state.act_hi ? d.state.act_hi.p : -Infinity; for (let j = s.X.length - 10; j < s.X.length; j++) hi = Math.max(hi, s.X[j].h); return hi; };
function tgtNow(s, floor) {
  const cx = ctxOf(s.X, false, s.ctx.ne), k = s.X.length - 1;
  let leg = -Infinity; for (let j = Math.max(0, k - 40); j <= k; j++) leg = Math.max(leg, s.X[j].h);
  const t = target(cx, k, s.c, leg > s.c ? leg : null);
  return t ? t.p : null;
}
// 段落總根數放不進 n 根：最後一段 rest 吃剩下的（≥2 根），不夠＝段太短
function withRest(phs, A, u, floor, n) {
  return phs.concat([{ init: (s) => { s.ctx.restN = n - s.k; return s.ctx.restN >= 2 || fail(s, "段太短"); }, ...B.rest(A, u, floor) }]);
}

// ───── 每條劇本：依現在走到哪一步排段落；前提不成立回原因代號＋資料 ─────
// v＝{A, C0, act_hi, poolLow, s0（三個 scan 在實際 K 上的 last）, NA, state, lastBrk}
const BUILD = [
  function b1(v, n, u) {
    const { A, C0, NA } = v, st = v.s0[0];
    // a) 已經有「掃低點→有力的結構轉多」、還沒回測 OB
    if (st && st.live && st.stage === "waitRetest" && st.ch.i >= NA - LOOK) {
      const ob = st.ob, sw = st.sw;
      if (C0 - ob.hi > v.FAR * A) return { why: "obFar", ob };
      return withRest([pullOB(ob, sw.level, A, u, n), entryBar(ob, A, u), B.run(A, u, Math.round(n * 0.25), sw.level)], A, u, sw.level, n);
    }
    if (v.state1 === "up") return { why: "up1", st };
    if (!v.state1) return { why: v.mssi ? "noState1" : "noState" };
    const H0 = v.ch1;
    if (!H0) return { why: "noActHi", int: v.mssi };
    if (H0.p - C0 > v.FAR * A) return { why: "chFar", H0, int: v.mssi };
    // b) 結構轉多前 30 根內剛掃過低點（之後沒收破）→ 直接往上推
    const rs = v.recentSweep;
    const LOW = rs ? rs.level : v.poolLow ? v.poolLow.p : null;
    if (!rs) {
      if (!v.poolLow) return { why: "noLow" };
      if (C0 - LOW > v.FAR * A) return { why: "lowFar", low: v.poolLow };
    }
    const pre = rs ? [] : [
      { n: (s) => Math.max(Math.round(n * 0.1 * (0.8 + 0.4 * u())), need(s.c - LOW - 0.3 * A, A)), to: () => LOW + (0.15 + 0.3 * u()) * A, cmin: () => LOW + 0.05 * A, lmin: () => LOW + 0.01 * A, vm: 0.9 },
      { n: 1, to: () => LOW + (0.25 + 0.35 * u()) * A, lowAt: () => LOW - (0.25 + 0.45 * u()) * A, cmin: () => LOW + 0.12 * A, vm: 1.4, mark: "sweep" },
    ];
    return withRest(pre.concat([
      B.rise(A, u, 2 + Math.floor(u() * 3), LOW + 0.1 * A, (s) => pickCH1(s, v.mssi)), B.brk(A, u), B.ext(A, u),
      { init: (s) => { const ob = obOf(s, v.mssi); if (!ob) return fail(s, "找不到 OB"); s.ctx.ob = ob; return true; }, ...pullOBdyn(LOW, A, u, n) },
      entryBarDyn(A, u), B.run(A, u, Math.round(n * 0.25), LOW),
    ]), A, u, LOW, n);
  },
  function b2(v, n, u) {
    const { A, C0, NA } = v, st = v.s0[1];
    if (st && st.live && (st.stage === "waitDiscount" || st.stage === "waitReclaim") && st.ch.i >= NA - LOOK) {
      const og = st.og.p, top = st.top, r = top - og, eq = (og + top) / 2;
      const dip = st.stage === "waitDiscount" ? [pullOTE(og, top, A, u, n)] : C0 < eq ? [] : [pullOTE(og, top, A, u, n)];
      if (C0 - (top - 0.7 * r) > v.FAR * A && st.stage === "waitDiscount") return { why: "oteFar", eq };
      return withRest(dip.concat([reclaim(A, u), B.run(A, u, Math.round(n * 0.25), og)]), A, u, og, n);
    }
    if (v.state === "up") return { why: "up2", st };
    if (!v.state) return { why: "noState" };
    const H0 = v.ch;
    if (!H0) return { why: "noActHi" };
    if (H0.p - C0 > v.FAR * A) return { why: "chFar", H0 };
    const floor = Math.min(C0, v.minLow) - 0.4 * A;
    return withRest([
      B.rise(A, u, 2 + Math.floor(u() * 3), floor, pickCH), B.brk(A, u), B.ext(A, u),
      { init: (s) => { const br = ctxOf(s.X, false, s.ctx.ne).det.breaks.ext.find((b) => b.i === s.ctx.brk && b.type === "CHoCH"); if (!br || br.prot_i == null) return fail(s, "找不到推進起點");
          let top = -Infinity; for (let j = br.prot_i; j < s.X.length; j++) top = Math.max(top, s.X[j].h); s.ctx.og = s.X[br.prot_i].l; s.ctx.top = top; return true; },
        ...pullOTEdyn(A, u, n) },
      reclaim(A, u), { ...B.run(A, u, Math.round(n * 0.25), 0), cmin: (s) => s.ctx.og + 0.1 * A },
    ], A, u, floor, n);
  },
  function b3(v, n, u) {
    const { A, C0, NA } = v, st = v.s0[2];
    if (v.state !== "up") return { why: v.state ? "notUp" : "noState" };
    if (st && st.live && (st.stage === "waitTouch" || st.stage === "waitBreak") && st.bs.i >= NA - LOOK) {
      const hl = st.hl.p;
      if (st.stage === "waitTouch" && C0 - hl > v.FAR * A) return { why: "hlFar", hl: st.hl };
      const ph = st.stage === "waitTouch" ? [pullHL(hl, st.near, A, u, n)] : [];
      return withRest(ph.concat([bounce(hl, A, u), B.run(A, u, Math.round(n * 0.25), hl)]), A, u, hl, n);
    }
    // 還沒有新的結構延續：先小回再推過目前外部高點（沒有就推過近期最高）
    let hi = v.act_hi ? v.act_hi.p : -Infinity; for (let j = Math.max(0, NA - 10); j < NA; j++) hi = Math.max(hi, v.act[j].h);
    if (hi - C0 > v.FAR * A) return { why: "bosFar", hi };
    const floor = v.lastLow ? v.lastLow.p : C0 - 3 * A;
    return withRest([
      { n: 5 + Math.floor(u() * 3), to: (s) => Math.max(floor + 0.6 * A, s.c - (0.6 + 0.6 * u()) * A), hmax: () => hi - 0.1 * A, cmax: () => hi - 0.2 * A, lmin: () => floor + 0.3 * A, vm: 0.8 },
      B.rise(A, u, 2, floor + 0.3 * A, pickBOS), B.brk(A, u), B.ext(A, u),
      { init: (s) => { const cx = ctxOf(s.X, false, s.ctx.ne), hl = lastSwing(cx, "L", s.ctx.brk); if (!hl) return fail(s, "找不到 HL"); s.ctx.hl = hl.p; s.ctx.near = hl.p + NEAR * cx.A[s.ctx.brk]; return true; },
        ...pullHLdyn(A, u, n) },
      { ...bounce(0, A, u), cmin: (s) => s.ctx.hl + 0.1 * A }, { ...B.run(A, u, Math.round(n * 0.25), 0), cmin: (s) => s.ctx.hl + 0.1 * A },
    ], A, u, floor, n);
  },
];
// OB 回測：最後一根最低進到 OB 上半部，收盤都守在 OB 下緣之上
const pullOB = (ob, floor, A, u, n) => ({ n: (s) => Math.max(Math.round(n * 0.12), need(s.c - ob.hi, A, 0.55)), to: () => ob.hi + (0.05 + 0.25 * u()) * A,
  cmin: () => Math.max(ob.lo, floor) + 0.08 * A, lmin: () => ob.lo + 0.02 * A, lowAt: () => ob.hi - (0.1 + 0.5 * u()) * (ob.hi - ob.lo), vm: 0.75 });
const pullOBdyn = (floor, A, u, n) => ({ n: (s) => Math.max(Math.round(n * 0.12), need(s.c - s.ctx.ob.hi, A, 0.55)), to: (s) => s.ctx.ob.hi + (0.05 + 0.25 * u()) * A,
  cmin: (s) => Math.max(s.ctx.ob.lo, floor) + 0.08 * A, lmin: (s) => s.ctx.ob.lo + 0.02 * A, lowAt: (s) => s.ctx.ob.hi - (0.1 + 0.5 * u()) * (s.ctx.ob.hi - s.ctx.ob.lo), vm: 0.75 });
// 進場那根：最低探進 OB、收紅、收盤守在 OB 下緣之上
const entryBar = (ob, A, u) => ({ n: 1, to: () => ob.hi + (0.2 + 0.35 * u()) * A, bull: 1, body: 0.2, cmin: () => ob.lo + 0.1 * A, lowAt: () => ob.hi - (0.05 + 0.4 * u()) * (ob.hi - ob.lo), mark: "ent" });
const entryBarDyn = (A, u) => ({ n: 1, to: (s) => s.ctx.ob.hi + (0.2 + 0.35 * u()) * A, bull: 1, body: 0.2, cmin: (s) => s.ctx.ob.lo + 0.1 * A, lowAt: (s) => s.ctx.ob.hi - (0.05 + 0.4 * u()) * (s.ctx.ob.hi - s.ctx.ob.lo), mark: "ent" });
function obOf(s, mssi) {   // 剛剛那個突破的多方 OB（用偵測，跟條件同一套）
  const det = SMC.smc(s.X, { ext: s.ctx.ne, lite: true, internal: mssi });
  return (mssi ? det.obsIntAll : det.obsAll).find((o) => o.side === "bull" && o.b === s.ctx.brk && o.inv_i == null) || null;
}
// 回到折價區：收盤跌到 50% 之下（目標 OTE 中段），守在推進起點之上，不創新高
const pullOTE = (og, top, A, u, n) => ({ n: (s) => Math.max(Math.round(n * 0.15), need(s.c - (top - 0.7 * (top - og)), A, 0.55)),
  to: () => top - (0.6 + 0.12 * u()) * (top - og), lowAt: () => top - (0.64 + 0.13 * u()) * (top - og), cmin: () => og + 0.12 * A, lmin: () => og + 0.05 * A, hmax: () => top - 0.1 * A, vm: 0.8 });
const pullOTEdyn = (A, u, n) => ({ n: (s) => Math.max(Math.round(n * 0.15), need(s.c - (s.ctx.top - 0.7 * (s.ctx.top - s.ctx.og)), A, 0.55)),
  to: (s) => s.ctx.top - (0.6 + 0.12 * u()) * (s.ctx.top - s.ctx.og), lowAt: (s) => s.ctx.top - (0.64 + 0.13 * u()) * (s.ctx.top - s.ctx.og),
  cmin: (s) => s.ctx.og + 0.12 * A, lmin: (s) => s.ctx.og + 0.05 * A, hmax: (s) => s.ctx.top - 0.1 * A, vm: 0.8 });
const reclaim = (A, u) => ({ n: 1 + Math.floor(u() * 3), to: (s) => s.c + (0.9 + 0.6 * u()) * A, bull: 1, body: 0.3, mark: "ent" });
// 回測 HL 附近（最低進到 HL＋0.5 ATR 之內），收盤守在 HL 之上
const pullHL = (hl, near, A, u, n) => ({ n: (s) => Math.max(Math.round(n * 0.15), need(s.c - near, A, 0.55)), to: () => hl + (0.35 + 0.3 * u()) * A,
  lowAt: () => hl + (0.03 + 0.3 * u()) * (near - hl), cmin: () => hl + 0.1 * A, lmin: () => hl + 0.02 * A, vm: 0.8 });
const pullHLdyn = (A, u, n) => ({ n: (s) => Math.max(Math.round(n * 0.15), need(s.c - s.ctx.near, A, 0.55)), to: (s) => s.ctx.hl + (0.35 + 0.3 * u()) * A,
  lowAt: (s) => s.ctx.hl + (0.03 + 0.3 * u()) * (s.ctx.near - s.ctx.hl), cmin: (s) => s.ctx.hl + 0.1 * A, lmin: (s) => s.ctx.hl + 0.02 * A, vm: 0.8 });
const bounce = (hl, A, u) => ({ n: 1 + Math.floor(u() * 2), to: (s) => s.c + (0.9 + 0.6 * u()) * A, bull: 1, body: 0.3, cmin: () => hl + 0.1 * A, mark: "ent" });

// ───── 文字（dir 1＝空轉多、-1＝多轉空；價位一律實際價格）─────
const TXT = {
  1: { name: ["掃低點後結構轉多，回測 OB", "結構轉多後回到折價區", "結構延續，回測 HL"], hi: "高點", lo: "低點", up: "轉多", ob: "多方 OB", hong: "收紅", disc: "折價區", HL: "HL",
    over: "站上", under: "跌破", tgtWord: "最高價碰到上方流動性", far: "上方", reach: "下方" },
  "-1": { name: ["掃高點後結構轉空，回測 OB", "結構轉空後回到溢價區", "結構延續，回測 LH"], hi: "低點", lo: "高點", up: "轉空", ob: "空方 OB", hong: "收黑", disc: "溢價區", HL: "LH",
    over: "跌破", under: "站上", tgtWord: "最低價碰到下方流動性", far: "下方", reach: "上方" },
};

export function smcScenarios(bars, opt) {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const mssi = !!(opt && opt.mss_internal);
  const dir = opt && opt.dir === -1 ? -1 : 1, tf = opt && opt.tf, W = TXT[dir], names = W.name.slice();
  const CH1 = mssi ? "內部結構" : "結構";   // ①的結構轉多用哪一層（D5）
  if (mssi) names[0] = W.name[0].replace("結構", "內部結構");
  const empty = (why) => ({ dir, names, K: null, tick: null, A: null, lv: [], list: [null, null, null], nos: [why, why, why], why, ms: 0 });
  if (!NSIM[tf]) return empty("劇本只支援 1H／4H／日K");
  if (!Array.isArray(bars) || bars.length < 120) return empty("K 線不足 120 根");
  const src = bars.slice(-WIN), NA = src.length, FAR = FARTF[tf];
  const tick = tickOf(src), dd = dec(tick), K = +mirrorK(src, tick).toFixed(dd);
  const cl = (x) => +x.toFixed(dd);
  const vOf = (b) => (b.v == null || !Number.isFinite(+b.v) ? 0 : +b.v);
  const fl = (b) => ({ t: b.t, o: cl(K - b.o), h: cl(K - b.l), l: cl(K - b.h), c: cl(K - b.c), v: b.v, note: b.note });
  const act = dir === 1 ? src.map((b) => ({ t: b.t, o: +b.o, h: +b.h, l: +b.l, c: +b.c, v: vOf(b) })) : src.map((b) => fl({ ...b, v: vOf(b) }));
  const real = (p) => (p == null ? null : dir === 1 ? p : K - p), fx = (p) => Number(real(p).toFixed(dd)), RP = (p) => fpx(fx(p));
  const rng2 = (lo, hi) => { const a = fx(lo), b = fx(hi); return fpx(Math.min(a, b)) + "～" + fpx(Math.max(a, b)); };
  const NE = (opt && opt.ext) || SMC.EXT;   // D1：外部 swing 寬度（/ta 依週期傳）
  const cx0 = ctxOf(act, mssi, NE), A = cx0.A[NA - 1], C0 = act[NA - 1].c;
  if (!(A > 0)) return empty("平均波動（ATR）算不出來");
  const det0 = cx0.det, T = (k) => (k < NA ? act[k].t : null);
  const ATRS = (x) => (x / A).toFixed(Math.round((x / A) * 10) / 10 > FAR ? 1 : 2);
  // 現在的關鍵價位（canonical）
  let poolLow = null;
  for (const s of det0.swings.ext) if (s.kind === "L" && s.p < C0 && inPool(cx0, s, NA - 1) && (!poolLow || s.p > poolLow.p)) poolLow = s;
  const lastBrk = det0.breaks.ext[det0.breaks.ext.length - 1] || null;
  let recentSweep = null;
  for (const s of det0.liquidity.sweeps) if (s.side === "low" && s.i >= NA - 20 && (!lastBrk || s.i > lastBrk.i)) recentSweep = s;
  if (recentSweep) for (let k = recentSweep.i + 1; k < NA; k++) if (act[k].c < recentSweep.level) { recentSweep = null; break; }
  let minLow = Infinity; for (let k = NA - 20; k < NA; k++) minLow = Math.min(minLow, act[k].l);
  const s0 = SCANS.map((f) => f(cx0, NA, NA).last);
  const S1 = mssi ? det0.stateInt : det0.state, chOf = (S) => (S.dir === "down" ? S.prot : null);
  const v = { A, C0, NA, FAR, act, state: det0.state.dir, act_hi: det0.state.act_hi, ch: chOf(det0.state), state1: S1.dir, ch1: chOf(S1),
    poolLow, recentSweep, lastBrk, minLow, s0, lastLow: lastSwing(cx0, "L", NA), mssi };
  const tgt0 = target(cx0, NA - 1, C0, null);
  const pd0 = det0.pd, aliveOB = det0.obsAll.filter((o) => o.side === "bull" && o.inv_i == null).sort((a, b) => b.b - a.b)[0];
  const lv = [
    { k: "LIQ_LO", name: W.reach + "流動性（還沒被掃的外部" + W.lo + "）", p: poolLow ? fx(poolLow.p) : null, why: poolLow ? "外部" + W.lo + "（" + poolLow.t + "）" : "下方 " + WIN + " 根內沒有還沒被掃過的外部" + W.lo },
    { k: "CH", name: "結構" + W.up + "的價位", p: v.ch ? fx(v.ch.p) : null,
      why: v.state === "up" ? "目前已是" + (dir === 1 ? "多方" : "空方") + "結構，最近一次外部突破在 " + (lastBrk ? lastBrk.t : "—") : v.ch ? "受保護的" + W.hi + "（" + v.ch.t + "，推出上一段結構延續的那個" + W.hi + "），收盤越過它＝結構" + W.up : "還沒有外部突破，沒有受保護的" + W.hi },
    { k: "OB", name: W.ob, p: aliveOB ? fx(aliveOB.hi) : null, p2: aliveOB ? fx(aliveOB.lo) : null,
      why: aliveOB ? "最近一個沒失效的 " + W.ob + "：" + rng2(aliveOB.lo, aliveOB.hi) + "（" + aliveOB.t + "，" + aliveOB.status + "）" : "沒有還沒失效的 " + W.ob },
    { k: "EQ", name: "50% 平衡價", p: pd0 ? fx(pd0.eq) : null, why: pd0 ? "最近一段外部推進 " + rng2(pd0.lo.p, pd0.hi.p) + " 的一半" : "還沒有外部突破，沒有推進段" },
    { k: "LIQ_HI", name: W.far + "流動性（還沒被突破的外部" + W.hi + "）", p: tgt0 ? fx(tgt0.p) : null, why: tgt0 ? (tgt0.src === "EQH" ? (dir === 1 ? "等高" : "等低") : "外部" + W.hi) + (tgt0.i != null ? "（" + act[tgt0.i].t + "）" : "") : W.far + "沒有還沒被突破的外部" + W.hi },
    { k: "ATR", name: "平均波動（ATR14）", p: Number(A.toFixed(dd)), why: "近 14 根平均每根的波動幅度；上面說的「幾倍平均波動」、示意 K 的振幅都照這個" },
  ];
  const PRE = {
    obFar: (d) => W.ob + " " + rng2(d.ob.lo, d.ob.hi) + " 離現價 " + RP(C0) + " 有 " + ATRS(C0 - d.ob.hi) + " 倍的平均波動，太遠",
    up1: (d) => why1(d.st),
    noActHi: (d) => "沒有受保護的" + W.hi + "，" + (d.int ? "內部結構" : "結構") + W.up + "沒有價位可等",
    chFar: (d) => (d.int ? "內部結構" : "結構") + W.up + "的價位 " + RP(d.H0.p) + "（受保護的" + W.hi + " " + d.H0.t + "）離現價 " + RP(C0) + " 有 " + ATRS(d.H0.p - C0) + " 倍的平均波動，太遠",
    noLow: () => "最近 " + WIN + " 根" + W.reach + "沒有還沒被掃過的外部" + W.lo + "，也沒有剛掃過的" + W.lo,
    lowFar: (d) => W.reach + "最近的外部" + W.lo + " " + RP(d.low.p) + "（" + d.low.t + "）離現價 " + RP(C0) + " 有 " + ATRS(C0 - d.low.p) + " 倍的平均波動，太遠",
    oteFar: (d) => W.disc + "離現價太遠（50% 平衡價 " + RP(d.eq) + "）",
    up2: (d) => why2(d.st),
    notUp: () => "目前不是" + (dir === 1 ? "多方" : "空方") + "結構（最後一個外部突破 " + (lastBrk ? lastBrk.t : "—") + " 是" + (dir === 1 ? "向下" : "向上") + "），沒有結構延續可等",
    noState: () => "最近 " + WIN + " 根還沒有任何外部突破，結構方向未定",
    noState1: () => "最近 " + WIN + " 根還沒有任何內部結構突破，方向未定",
    hlFar: (d) => W.HL + " " + RP(d.hl.p) + "（" + d.hl.t + "）離現價 " + RP(C0) + " 有 " + ATRS(C0 - d.hl.p) + " 倍的平均波動，太遠",
    bosFar: (d) => "下一個要越過的外部" + W.hi + " " + RP(d.hi) + " 離現價 " + RP(C0) + " 有 " + ATRS(d.hi - C0) + " 倍的平均波動，太遠",
  };
  // 示意走勢失敗的白話（cnt 的鍵 → 一句話）
  const ENTW = ["回到" + W.ob + "內" + W.hong, "進" + W.disc + "後收盤" + (dir === 1 ? "站回" : "跌回") + " 50%", "回測 " + W.HL + " 後收盤" + (dir === 1 ? "站上" : "跌破") + "回測那根"];
  const FAILW = { "段太短": "要走的步驟太多，示意段的根數放不下", "振幅過大": "要走到條件，示意 K 得出現比平常大很多的一根",
    "停損": "示意走勢在出場前先收盤" + (dir === 1 ? "跌破" : "站上") + "停損", "出場沒走完": "示意段內走不到對面的流動性",
    "沒有對面的流動性": W.far + "沒有對面的流動性可當出場", "停損在進場之上": "停損跑到進場價的另一邊", "進場那根已碰到出場": "進場那根就已經碰到出場價，兩者太近",
    "段落前提不成立": "示意段走到一半，前提就不成立了" };
  function why1(st) {
    const has = det0.liquidity.sweeps.some((s) => s.side === "low" && s.i >= NA - LOOK);
    if (!st || st.ch.i < NA - LOOK || !st.live) return "目前已是" + (dir === 1 ? "多方" : "空方") + CH1 + "，" + (has ? "最近 " + LOOK + " 根沒有「掃" + W.lo + "→" + CH1 + W.up + "」可回測" : "最近 " + LOOK + " 根沒有掃" + W.lo);
    const t = st.ch.t;
    return { noDisp: "最近一次" + CH1 + W.up + "（" + t + "）不是有力的突破（實體 ≥1 倍平均波動、實體佔全長 ≥六成），沒有 OB",
      noOB: "最近一次" + CH1 + W.up + "（" + t + "）找不到 OB", noSweep: "最近一次" + CH1 + W.up + "（" + t + "）之前 " + SWW + " 根沒有掃" + W.lo,
      entered: "最近一次" + CH1 + W.up + "後已經回測過 OB（" + T(st.k) + "），這段已經走完", voidOB: "OB 已失效（" + T(st.k) + " 收盤" + (dir === 1 ? "跌破 OB 下緣" : "站上 OB 上緣") + "）",
      voidStop: "收盤" + (dir === 1 ? "跌破" : "站上") + "被掃的" + W.lo + "（" + T(st.k) + "），這段失效" }[st.stage] || "這段資料走不出這個劇本";
  }
  function why2(st) {
    if (!st || st.ch.i < NA - LOOK || !st.live) return "目前已是" + (dir === 1 ? "多方" : "空方") + "結構，最近 " + LOOK + " 根沒有結構" + W.up;
    return { entered: "最近一次結構" + W.up + "（" + st.ch.t + "）後已經回到" + W.disc + "又收回 50%（" + T(st.k) + "），這段已經走完",
      voidStop: "回檔收盤" + (dir === 1 ? "跌破" : "站上") + "推進起點 " + RP(st.og.p) + "（" + T(st.k) + "），這段結構" + W.up + "失效", noOrigin: "找不到推進起點" }[st.stage] || "這段資料走不出這個劇本";
  }
  // 時段量能、振幅樣態（抄自 ta-scenario）
  const [n0, n1] = NSIM[tf], fut = futureTimes(src, tf, opt.mkt, opt.tz, n1);
  const key = (b) => (tf === "D" ? "D" : hmOf(b.t)), PV = new Map(), PR = new Map();
  for (const b of act.slice(-120)) { const s = key(b); const o = PR.get(s) || [0, 0, 0, 0]; if (b.v > 0) { o[0] += b.v; o[3]++; } o[1] += b.h - b.l; o[2]++; PR.set(s, o); }
  const V20 = avgV((j) => (act[j].v > 0 ? act[j].v : null), NA), hasVol = act.slice(-20).every((b) => b.v > 0);
  const qv = (o) => (o[3] ? o[0] / o[3] : 0);
  const mV = [...PR.values()].reduce((z, o) => z + qv(o), 0) / PR.size, mR = [...PR.values()].reduce((z, o) => z + o[1] / o[2], 0) / PR.size;
  for (const [s, o] of PR) PV.set(s, mV > 0 ? (qv(o) / mV) * V20 : 0);
  for (const [s, o] of PR) PR.set(s, mR > 0 ? o[1] / o[2] / mR : 1);
  const env = { act, A, tick, cl, fut, hasVol, slotV: (s) => (PV.has(s) && PV.get(s) > 0 ? PV.get(s) : V20), slotR: (s) => (PR.has(s) ? PR.get(s) : 1), tf, NA, ne: NE };
  const SEEDK = [1, 2, 3].map((j) => j * 104729);
  const nos = [null, null, null], dbg = opt && opt.dbg;
  const list = BUILD.map((build, si) => {
    const cnt = {}, no = (w) => { cnt[w] = (cnt[w] || 0) + 1; if (dbg) dbg[si + ":" + w] = (dbg[si + ":" + w] || 0) + 1; };
    let rrBad = null, sfBad = null;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const R = prng(seed * 7919 + SEEDK[si]), u = () => R(), n = n0 + Math.floor(u() * (n1 - n0 + 1));
      const phases = build(v, n, u);
      if (phases.why) { nos[si] = PRE[phases.why](phases); return null; }   // 前提不成立：換種子也沒用
      const g = simulate(phases, env, R);
      if (typeof g === "string") { no(g); continue; }
      const cx = ctxOf(g.X, si === 0 && mssi, NE), end = g.X.length;
      const res = SCANS[si](cx, NA, end).hit;
      if (!res) { no("沒進場"); continue; }
      if (!res.tgt) { no("沒有對面的流動性"); continue; }
      const e = cx.C[res.k], sLv = res.stop, tg = res.tgt.p;
      if (!(e > sLv)) { no("停損在進場之上"); continue; }
      if (cx.H[res.k] >= tg) { no("進場那根已碰到出場"); continue; }
      let stopK = null, exK = null;
      for (let k = res.k + 1; k < end; k++) { if (cx.C[k] < sLv) { stopK = k; break; } if (cx.H[k] >= tg) { exK = k; break; } }
      if (stopK != null) { no("停損"); continue; }
      if (exK == null || exK > end - 2) { no("出場沒走完"); continue; }
      if (e - sLv > STOPMAX * A) { sfBad = sfBad || [sLv, e]; no("停損太遠"); continue; }
      if (tg - e < RRMIN * (e - sLv)) { rrBad = rrBad || [sLv, e, tg]; no("停損比出場遠"); continue; }
      // 通過 → 轉回實際價格
      const sim = g.X.slice(NA), tOf = (k) => g.X[k].t, simTag = (k) => k >= NA;
      const fill = Math.max(tg, cx.O[exK]);
      const srcTxt = res.tgt.src === "EQH" ? (dir === 1 ? "等高" : "等低") : res.tgt.src === "leg" ? "這段推進的最" + (dir === 1 ? "高" : "低") + "點" : "外部" + W.hi;
      const steps = [], ilv = [];
      const step = (name, k, p, cond, p2) => steps.push({ name, k, t: tOf(k), sim: simTag(k), p: fx(p), p2: p2 == null ? null : fx(p2), cond });
      let entCond, stopCond, entLv;
      if (si === 0) {
        const { sw, ch, ob } = res;
        step("掃" + W.lo, sw.i, sw.level, "最" + (dir === 1 ? "低" : "高") + "價刺破外部" + W.lo + " " + RP(sw.level) + " 後收回（刺破 " + (sw.pen_atr == null ? "—" : sw.pen_atr.toFixed(2)) + " 倍平均波動" + (sw.src !== "swing" ? "，" + (dir === 1 ? "等低" : "等高") : "") + "）");
        step(CH1 + W.up, ch.i, ch.level, "收盤" + W.over + "受保護的" + (mssi ? "內部" : "") + W.hi + " " + RP(ch.level) + "，有力的突破（實體 " + ch.disp.body_atr.toFixed(2) + " 倍平均波動、佔全長 " + Math.round(ch.disp.body_frac * 100) + "%" + (ch.disp.noVol ? "，無量" : "，量 " + ch.disp.vr.toFixed(2) + " 倍") + "）");
        step(W.ob, ob.i, ob.hi, ob.start ? "有力的突破之前沒有" + (dir === 1 ? "收黑" : "收紅") + " K，用推進起點那根的區間 " + rng2(ob.lo, ob.hi) : "有力的突破那根之前最後一根" + (dir === 1 ? "收黑" : "收紅") + " K 的區間 " + rng2(ob.lo, ob.hi), ob.lo);
        entCond = "回到" + W.ob + " " + rng2(ob.lo, ob.hi) + " 內" + W.hong + "（收盤" + (dir === 1 ? " > " : " < ") + "開盤）"; entLv = ob.hi;
        stopCond = "進場後收盤" + (dir === 1 ? "跌破" : "站上") + "被掃的" + W.lo + " " + RP(sLv);
        ilv.push({ name: "被掃的" + W.lo, p: fx(sw.level), why: sw.t + " 刺破後收回" }, { name: CH1 + W.up + "的價位", p: fx(ch.level), why: "受保護的" + W.hi + "（" + ch.swing_t + "）" },
          { name: W.ob, p: fx(ob.hi), p2: fx(ob.lo), why: ob.t + " 那根的區間（含影線），50% " + RP(ob.mid) });
      } else if (si === 1) {
        const { ch, og, top, j0, ote } = res, eqK = res.trig;
        step("結構" + W.up, ch.i, ch.level, "收盤" + W.over + "受保護的" + W.hi + " " + RP(ch.level));
        step("推進起點", og.i, og.p, "結構" + W.up + "那段推進的最" + (dir === 1 ? "低" : "高") + "點（受保護的" + W.hi + "之後到結構" + W.up + "那根之間）");
        step("進" + W.disc, j0, res.eqJ0, "收盤" + (dir === 1 ? "跌到" : "漲到") + " 50% 平衡價之" + (dir === 1 ? "下" : "上") + "（" + (ote === "in" ? "有進到 OTE 0.62～0.79" : ote === "deep" ? "回得比 OTE 0.79 還深" : "沒進到 OTE") + "）");
        entCond = "收盤" + (dir === 1 ? "站回" : "跌回") + " 50% 平衡價 " + RP(eqK) + (dir === 1 ? " 以上" : " 以下"); entLv = eqK;
        stopCond = "進場後收盤" + (dir === 1 ? "跌破" : "站上") + "推進起點 " + RP(sLv);
        ilv.push({ name: "結構" + W.up + "的價位", p: fx(ch.level), why: "受保護的" + W.hi + "（" + ch.swing_t + "）" }, { name: "推進起點", p: fx(og.p), why: og.t + "，這段推進的最" + (dir === 1 ? "低" : "高") + "點" },
          { name: "50% 平衡價", p: fx(eqK), why: "推進 " + rng2(og.p, top) + " 的一半（進場那根）" }, { name: "OTE", p: fx(top - 0.62 * (top - og.p)), p2: fx(top - 0.79 * (top - og.p)), why: "回檔 0.62～0.79" });
      } else {
        const { bs, hl, r } = res;
        step("結構延續", bs.i, bs.level, "收盤" + W.over + "外部" + W.hi + " " + RP(bs.level) + "（方向不變）");
        step(W.HL, hl.i, hl.p, "結構延續前最近的外部" + W.lo);
        step("回測", r, cx.L[r], "最" + (dir === 1 ? "低" : "高") + "價回到 " + W.HL + (dir === 1 ? " 之上" : " 之下") + "半個平均波動之內，收盤守住 " + W.HL);
        entCond = "收盤" + (dir === 1 ? "站上" : "跌破") + "回測那根的" + (dir === 1 ? "高點 " : "低點 ") + RP(res.trig); entLv = res.trig;
        stopCond = "進場後收盤" + (dir === 1 ? "跌破 " : "站上 ") + W.HL + " " + RP(sLv);
        ilv.push({ name: "結構延續的價位", p: fx(bs.level), why: "外部" + W.hi + "（" + bs.swing_t + "）" }, { name: W.HL, p: fx(hl.p), why: hl.t + " 外部" + W.lo },
          { name: "回測那根" + (dir === 1 ? "高點" : "低點"), p: fx(res.trig), why: tOf(r) + (simTag(r) ? "（示意）" : "") });
      }
      ilv.push({ name: "對面的流動性", p: fx(tg), why: srcTxt + (res.tgt.i != null ? "（" + tOf(res.tgt.i) + (simTag(res.tgt.i) ? "，示意" : "") + "）" : "") });
      // 損益照 /ta：canonical 差（劇本方向賺＝正），百分比除以實際進場價
      const pnl = (px) => ({ pnl: Number((px - e).toFixed(dd)), pct: ((px - e) / fx(e)) * 100 });
      const plan = [
        { kind: "entry", name: PNAME.entry, k: res.k, t: tOf(res.k), note: g.X[res.k].note || "", cond: entCond, level: fx(entLv), p: fx(e) },
        { kind: "stop", name: PNAME.stop, k: null, cond: stopCond, level: fx(sLv), p: fx(sLv), ...pnl(sLv) },
        { kind: "ex1", name: PNAME.ex1, k: exK, t: tOf(exK), note: g.X[exK].note || "", cond: W.tgtWord + " " + RP(tg) + "（" + srcTxt + "）", level: fx(tg), p: fx(fill), ...pnl(fill) },
      ];
      return { id: ["sweep_ob", "discount", "cont"][si], name: names[si], seed, n, sim: dir === 1 ? sim : sim.map(fl), plan, steps, lv: ilv, rr: (tg - e) / (e - sLv) };
    }
    if (sfBad) { nos[si] = "停損 " + RP(sfBad[0]) + " 離進場 " + RP(sfBad[1]) + " 有 " + ((sfBad[1] - sfBad[0]) / A).toFixed(1) + " 倍的平均波動，太遠"; return null; }
    if (rrBad) { nos[si] = "停損 " + RP(rrBad[0]) + " 比出場 " + RP(rrBad[2]) + " 離進場 " + RP(rrBad[1]) + " 還遠太多"; return null; }
    const top = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0];
    nos[si] = "畫不出合理的示意走勢" + (top ? "：最常是" + (top[0] === "沒進場" ? "等不到進場（" + ENTW[si] + "）" : FAILW[top[0]] || top[0]) : "");
    return null;
  });
  const t1 = typeof performance !== "undefined" ? performance.now() : Date.now();
  return { dir, names, K, tick, A, lv, list, nos, ms: t1 - t0 };
}
