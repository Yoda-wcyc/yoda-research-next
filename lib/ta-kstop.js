// K 線止漲訊號（Yoda 12-02「全部做」：demo ta_K線止漲訊號_demo.html 移植進 /ta）。純函式，瀏覽器端從 K 棒算，不動引擎輸出。
// 正本＝scratchpad kstop/kstop.py（偵測＋三段式；位置沿用 ta-engine/analyze_symbol.py 的 _position_at；頂部島直接讀引擎 chart.overlays.islands，12-03 去重）：
//   九種型態：上影、十字、紡錘、長黑、吊人、吞噬、烏雲、夜星、頂部島；只留「前一根是高檔」的（連漲 ≥5 天，或 (收盤 − 60 日最低) ≥ 6×ATR14）
//   三段式：之後 10 根內先收盤 > 組合最高＝解除；先收盤同時 < MA5、< MA10、< 訊號日最低＝確認；都沒有＝現象（未決）
//   Yahoo 假開盤（開盤＝前收）：一年超過一半＝整年不判（從最後一個假開盤年份的隔年起算，指標仍用全歷史暖機）；零星的只排除美股（台股平盤開是真的）
// 價格先照 analyze_symbol._p 取顯示精度（6 位 → ≥1 取 2 位、<1 取 4 位，Python round＝精確值四捨六入五成雙），ATR 用原始價（同引擎）。
// 對帳：scratchpad kstop/kstop_check.cjs，五個標的全歷史跟 kstop.py 逐筆比（日期、型態、高檔、確認／解除日、組合高低）
export const KS_TYPES = [["upper_shadow", "上影"], ["doji", "十字"], ["spinning", "紡錘"], ["long_black", "長黑"], ["hanging", "吊人"],
  ["engulf", "吞噬"], ["dark_cloud", "烏雲"], ["evening_star", "夜星"], ["island_top", "島"]];
const WIN = 10, POS_N = 60, UP_DAYS_HIGH = 5, ATR_HIGH = 6, FAKE_YEAR = 0.5;

// Python round(x, nd)：x 的精確十進位展開（toFixed 100 位是精確值）再四捨六入五成雙
export function pyRound(x, nd) {
  if (!Number.isFinite(x) || x === 0) return x;
  const s = Math.abs(x).toFixed(100), dot = s.indexOf(".");
  const keep = s.slice(0, dot) + s.slice(dot + 1, dot + 1 + nd), d = s.charCodeAt(dot + 1 + nd) - 48, rest = /[1-9]/.test(s.slice(dot + 2 + nd));
  let n = BigInt(keep);
  if (d > 5 || (d === 5 && (rest || n % 2n === 1n))) n += 1n;
  return Math.sign(x) * (Number(n) / 10 ** nd);
}
const disp = (x) => { const v = pyRound(x, 6); return Math.abs(v) >= 1 ? pyRound(v, 2) : pyRound(v, 4); };
// numpy round(x, 6)＝rint(x×1e6)/1e6（rint 五成雙），跟 Python round 不同
const npRound6 = (x) => { const y = x * 1e6, r = Math.round(y); return (r - y === 0.5 && r % 2 !== 0 ? r - 1 : r) / 1e6; };
// analyze_symbol.sma：cumsum 相減（浮點順序同 numpy）
function sma(C, n) {
  const out = new Array(C.length).fill(NaN), cs = [0];
  for (let i = 0; i < C.length; i++) cs.push(cs[i] + C[i]);
  for (let i = n - 1; i < C.length; i++) out[i] = (cs[i + 1] - cs[i + 1 - n]) / n;
  return out;
}
// analyze_symbol.atr（Wilder）：第一段 14 根取平均（numpy pairwise 加法順序），之後 (prev×13＋TR)/14
function atr14(H, L, C) {
  const N = C.length, tr = H.map((h, i) => (i ? Math.max(h - L[i], Math.abs(h - C[i - 1]), Math.abs(L[i] - C[i - 1])) : h - L[i])), out = new Array(N).fill(NaN);
  if (N < 14) return out;
  const r = tr.slice(0, 8);
  let s = 0 + (((r[0] + r[1]) + (r[2] + r[3])) + ((r[4] + r[5]) + (r[6] + r[7])));
  for (let i = 8; i < 14; i++) s += tr[i];
  out[13] = s / 14;
  for (let i = 14; i < N; i++) out[i] = (out[i - 1] * 13 + tr[i]) / 14;
  return out;
}

// bars：[{t, o, h, l, c}]（只放已收完的 K，舊到新；t＝'YYYY-MM-DD…'）；market：'us' 才排除零星假開盤；
// islands：引擎 chart.overlays.islands（整段定案 K、i0／i1＝島內第一／最後一根，期貨換月那根引擎已排除）→ 只取頂部島，訊號根＝i1＋1（B 缺口那根）、組合最高＝i0…i1＋1 的最高
// 回 [{i, t, type, label, hi, lo, high, stage: 'pending'|'confirm'|'release', si（確認／解除那根）}]，i 由舊到新；high＝前一根高檔（頁面只畫 high）
export function kstopSignals(bars, { market = "tw", islands = [] } = {}) {
  const N = bars.length;
  if (N < 3) return [];
  const Hr = bars.map((b) => +b.h), Lr = bars.map((b) => +b.l), Cr = bars.map((b) => +b.c);
  const O = bars.map((b) => disp(+b.o)), H = Hr.map(disp), L = Lr.map(disp), C = Cr.map(disp);
  const fake = O.map((o, i) => i > 0 && o === C[i - 1]);
  // 假開盤年份：一年 > 50%；切點＝最後一個假開盤年份的隔年第一根
  const yr = new Map();
  bars.forEach((b, i) => { const y = String(b.t).slice(0, 4), z = yr.get(y) || [0, 0]; z[0] += fake[i] ? 1 : 0; z[1]++; yr.set(y, z); });
  const bad = [...yr].filter(([, z]) => z[0] / z[1] > FAKE_YEAR).map(([y]) => y).sort();
  const k0 = bad.length ? Math.max(0, bars.findIndex((b) => String(b.t).slice(0, 4) > bad[bad.length - 1])) : 0;
  if (bad.length && k0 === 0) return [];   // 整段都在假開盤年份
  const spo = market === "us";
  // 位置：analyze_symbol._position_at(dr='up', gi=None)
  const A14 = atr14(Hr, Lr, Cr);
  const high = (r) => {
    let run = 0;
    for (let j = r; j - 1 >= 0 && run < 250 && C[j] > C[j - 1]; j--) run++;
    const j0 = r - POS_N + 1, a = A14[r];
    if (j0 < 0 || !(a > 0)) return run >= UP_DAYS_HIGH;
    let lo = Infinity;
    for (let j = j0; j <= r; j++) lo = Math.min(lo, L[j]);
    return run >= UP_DAYS_HIGH || pyRound((C[r] - lo) / a, 6) >= ATR_HIGH;
  };
  const m5 = sma(C, 5).map(npRound6), m10 = sma(C, 10).map(npRound6);
  const stage = (t, hi, lo) => {
    for (let k = t + 1; k < Math.min(N, t + WIN + 1); k++) {
      if (C[k] > hi) return ["release", k];
      if (C[k] < m5[k] && C[k] < m10[k] && C[k] < lo) return ["confirm", k];
    }
    return ["pending", null];
  };
  const isl = new Map((islands || []).filter((x) => x && x.kind === "top" && x.i1 + 1 < N).map((x) => [x.i1 + 1, x.i0]));
  const out = [];
  for (let t = k0 + 1; t < N; t++) {
    const o = O[t], h = H[t], l = L[t], c = C[t], body = Math.abs(c - o), rng = h - l, us = h - Math.max(o, c), ls = Math.min(o, c) - l, ok = rng > 0, blk = c < o;
    const f0 = spo && fake[t], f1 = spo && fake[t - 1], f2 = spo && t >= 2 && fake[t - 2];
    const hits = [];
    if (!f0) {
      if (ok && us >= body && us >= 0.4 * rng && c <= l + 0.5 * rng) hits.push(["upper_shadow", h]);
      if (ok && body <= 0.1 * rng) hits.push(["doji", h]);
      if (ok && body > 0.1 * rng && body <= 0.3 * rng && us >= body && ls >= body) hits.push(["spinning", h]);
      if (ok && blk && body >= 0.6 * rng) hits.push(["long_black", h]);
      if (ok && Math.min(o, c) >= l + 2 / 3 * rng && ls >= 2 * body && us <= 0.1 * rng) hits.push(["hanging", h]);
      const pO = O[t - 1], pC = C[t - 1], pH = H[t - 1], pL = L[t - 1], pred = pC > pO, pbody = Math.abs(pC - pO), prng = pH - pL;
      if (!f1) {
        if (pred && blk && o >= pC && c <= pO) hits.push(["engulf", Math.max(h, pH)]);
        if (pred && prng > 0 && pbody >= 0.5 * prng && o >= pC && c < (pO + pC) / 2 && c > pO) hits.push(["dark_cloud", Math.max(h, pH)]);
      }
      if (t >= 2 && !f1 && !f2) {
        const o2 = O[t - 2], c2 = C[t - 2], h2 = H[t - 2], b2 = Math.abs(c2 - o2), r2 = h2 - L[t - 2];
        // 中間那根一字線（高＝低）不排除：body 0 ≤ 0.3×0
        if (c2 > o2 && r2 > 0 && b2 >= 0.5 * r2 && pbody <= 0.3 * prng && Math.min(pO, pC) >= c2 && blk && c < (o2 + c2) / 2) hits.push(["evening_star", Math.max(h, pH, h2)]);
      }
    }
    if (isl.has(t)) { let mx = -Infinity; for (let j = isl.get(t); j <= t; j++) mx = Math.max(mx, H[j]); hits.push(["island_top", mx]); }
    if (!hits.length) continue;
    const hp = high(t - 1);   // 位置看訊號前一根
    for (const [type, hi] of hits) {
      const [st, si] = stage(t, hi, l);
      out.push({ i: t, t: bars[t].t, type, label: KS_LABEL[type], hi, lo: l, high: hp, stage: st, si });
    }
  }
  return out;
}
export const KS_LABEL = Object.fromEntries(KS_TYPES);

// K 線止跌訊號（Yoda 12-03「有止漲就有止跌」）：止漲的價格翻轉鏡像——日K換成 o'=−o、h'=−l、l'=−h、c'=−c 原封不動跑 kstopSignals，
// 兩邊永遠不會走樣。正本＝scratchpad kfall/kfall.py（同樣翻轉 kstop.py）；底部島＝引擎 islands kind 'bottom'（翻轉後就是頂部島）。
//   九種：下影線、十字、紡錘、長紅、倒錘、多頭吞噬、貫穿線、晨星、底部島；只留「前一根是低檔」的（連跌 ≥5，或 (60 日最高 − 收盤) ≥ 6×ATR14）
//   三段式：10 根內先收盤同時 > MA5、> MA10、> 訊號日最高＝確認；先收盤 < 組合最低＝推翻（release）；都沒有＝等待中
// 回 [{i, t, type, label, hi（確認門檻＝訊號日最高）, lo（推翻門檻＝組合最低）, low（前一根低檔）, stage, si, dn: true}]
export const KF_TYPES = [["lower_shadow", "下影線"], ["doji", "十字"], ["spinning", "紡錘"], ["long_red", "長紅"], ["inv_hammer", "倒錘"],
  ["engulf_bull", "多頭吞噬"], ["piercing", "貫穿線"], ["morning_star", "晨星"], ["island_bottom", "底部島"]];
export const KF_LABEL = Object.fromEntries(KF_TYPES);
const KF_OF = Object.fromEntries(KS_TYPES.map(([k], j) => [k, KF_TYPES[j][0]]));
export function kfallSignals(bars, { market = "tw", islands = [] } = {}) {
  const inv = bars.map((b) => ({ t: b.t, o: -b.o, h: -b.l, l: -b.h, c: -b.c }));
  const isl = (islands || []).filter((x) => x && x.kind === "bottom").map((x) => ({ ...x, kind: "top" }));
  return kstopSignals(inv, { market, islands: isl }).map(({ high, hi, lo, type, ...e }) =>
    ({ ...e, type: KF_OF[type], label: KF_LABEL[KF_OF[type]], hi: -lo, lo: -hi, low: high, dn: true }));
}

// 顯示層（12-02 Yoda「紅字再瘦身」，不改訊號本身）：確認訊號鏈式分組。以「上一個畫成確認字的確認」為錨，
// 訊號日距錨 ≤ gap 根（同一根＝0 也算）→ near＝錨（畫同段確認點）；超過 gap 根 → 自己變新錨（畫確認字）。止漲、止跌各呼叫一次。現象／解除不參與、near＝null。
// sigs 要依 i 由舊到新（kstopSignals 的輸出就是）；回新陣列，每筆多 near（{i, t, type, label} 或 null）
export function ksGroup(sigs, gap = 10) {
  let anc = null;
  return sigs.map((e) => {
    if (e.stage !== "confirm") return { ...e, near: null };
    if (anc && e.i - anc.i <= gap) return { ...e, near: { i: anc.i, t: anc.t, type: anc.type, label: anc.label } };
    anc = e;
    return { ...e, near: null };
  });
}
