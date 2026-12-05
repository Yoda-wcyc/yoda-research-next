// 〔分析線圖〕（Yoda 12-04「把這個分析功能做到 /ta，名稱〔分析線圖〕，支撐壓力要讓我選擇要顯示哪一類別」）
// 方法正本＝Skill\指令-分析.md（量價、推進力道、受阻、位階、支撐壓力分類）；寫字＝Skill\指令-我.md。純函式，瀏覽器端算、Node 可測（tests/ta_analyze.cjs）。
//   analyze(bars, opt) → 全部數值（量比、ATR、MACD、KD、波段、推進段、支撐壓力列含類別／分數／★／◆、受阻分類、結論打分），給 Python 參考實作逐值比
//   renderAnalysis(an, opt) → 面板要顯示的字（結論、力道、受阻、位階、關鍵價位、偏空／偏多、接下來看、註腳）
//   pickLevels(an, cats) → 依勾選的類別挑要顯示的價位（圖層、面板、圖下表共用同一份）
// 輸入 bars＝已收完的 K（[{t,o,h,l,c,v}]，t 是交易所當地時間字串，v 可能是 null）；opt＝{ tf, k0（預設畫面起點）, ma:"sma"|"ema", ma_n:[s,m,l], noVol, mkt, partial }
//
// 規格沒寫死、這裡自己定的（12-04 跟 Python 參考實作 an/oracle/ 對帳到 0 差異；改這裡要同步改 oracle，定案理由見 an/DECISIONS.md D-01～D-22；
//  12-04 Yoda「全部做」再改 [V1] 放量口徑、[Z1] 4H 倍數、[Z4] 尾段太短、[S1] 測試要從進來那一邊離開；第二輪對帳 12 檔＋238 段抽樣 0 差異，D-23～D-28；
//  12-04 主對話再定 D-28 受阻看最後一個已確認波段點、D-29 每邊最近那一段太短不比；
//  12-04 Yoda 對待辦「全部做」第四輪 D-30～D-35：
//   D-30 受阻判讀那兩列（block.R.row／block.S.row）和兩顆 ★ 一定看得到：該列有勾到類別就強制帶進面板／表（每邊 6）和圖上（每邊 3），超過上限換掉最遠的非必帶列
//   D-31 純均線列（cats 只有 ma）只顯示、不判讀：不當最近壓力／支撐、受阻列（含退回）、位階距離、力道×位階、★、接下來看、「但是」的 level；跟其他類別合併的列照舊
//   D-32 太短：日K／週K＝根數 <3 而且 幅度 <1×ATR14；1H／4H 維持 D-29（根數 <3 或 幅度 <1×ATR14）
//   D-33 接下來看第三列（橫盤）只在 ★壓力下緣 − ★支撐上緣 ≤ 3×ATR14[最後一根] 時出
//   D-34 1H／4H 放量收回只看同時段量比（fb 那根＝前 20 根）；◆／受阻那根不再記 hit、vr20，文字只寫一個量比（取代 D-24 的「任一達標」）
//   D-35 期交所即時價：註腳只寫「資料：期交所（圖上最後一根是即時價）」，不再同時寫「最後一根還沒收」；
//  12-04 Yoda 出門前「只改字、不動判定」：
//   D-36 偏多／偏空清單的力道證據句引 [F1] 三項：最近一段幅度、每根、量（無量不寫），各附前一段；最近那段太短的寫法見 D-41
//   D-37 面板關鍵價位、圖下表的類別欄：該列還有沒勾的類別就補「（也是 X・Y）」（catOther 短名，alsoText）；圖上標籤不補）；
//  12-05 Yoda「全部做」只改字、不動判定：
//   D-38 「也是」不列均線（均線列只顯示不判讀、預設不勾，列出來只是雜）；只勾均線時照樣補其他類別；剩不下別的類別就不出括號
//   D-39 力道證據句：最近那段只有 1 根時幅度＝每根，合成「一根就漲／跌 X（前一段 Y、每根 Z）」；前一段也 1 根寫「（前一段也是一根 Y）」；沒前一段不帶括號；量照舊
//   D-41（12-05 審查）：動詞跟力道變化同一個說法「一根就漲／跌」，接在「最近一段，」後面（逗號隔開量詞）；最近段太短寫「最近一段太短不比，往前一段…」、括號的前一段改「再前一段」；最近段多根、前一段 1 根時幅度寫「（前一段一根就漲／跌 Y）」、每根不帶括號
//  12-05 Yoda「全部做」（會動判定）：
//   D-42 太短套到每一段（不只最近那一段）：比力道只拿不太短的段；力道那行每個太短的段都標；證據句照實際寫跳過幾段（「最近兩段太短不比，往前一段…」「（前一段太短不比，再往前一段 Y）」）
//   D-43 型態寫在跟天然角色相反的一邊（撐那邊的雙頂／雙底頸線、壓那邊的雙底／雙頂頸線）時補「已站上的／已跌破的」：也是、出處、結論／證據句都補；圖上標籤不補（≤5 字）
//   D-44 面板文字講到的支撐壓力（最近壓力／支撐、受阻那兩列、兩顆 ★）一定進面板關鍵價位和圖下表，不管類別勾沒勾（類別欄照實際寫）；每邊 6 列、強制列優先；圖上照舊只畫有勾的
//   D-40 型態的短名照那一列實際的型態寫（雙底／雙頂／雙底頸線／雙頂頸線，lib 只產生這四種），不再寫不分底頂的「雙底・雙頂」；勾選框「型態」不變
//  [V1] 1H／4H 量比＝這根量 ÷ 往前同時段（t 的 HH:MM）最近 10 根有量的平均；往前最多看 20 根同時段，湊不到 10 根有量 → 退回前 20 根平均（記 fb）。
//       前 20 根平均的量比另存 vr20（只給對帳看）。放量（≥1.5：◆、被擋回、突破有效那根）、量縮（<1）、力道、大方向漲跌量都只用 vr（D-34）。
//       （NQ 4H 12-03 10:00：同時段 0.85 → 不算爆量）
//  [V2] 量是 null 或 ≤0 都當沒量：不進平均、這根量比 null。量全沒有（或引擎 has_volume=false）＝無量模式：量比全 null，量價部分不判讀。
//  [Z1] 波段門檻逐根算＝max(倍數×ATR14[這根], 週期下限%×要確認的那個極值)，倍數 4H＝1.5、其他 2；zigzag 從 w0＝max(0, k0−120) 起算；同一根創新極值就不檢查反轉。
//  [Z3] 最後一個還沒確認的極值（進行中）也算波段點：撐壓、背離、高低點序列都用它（不然 NQ 4H 的 27,793 不會出現在價位表）。
//  [Z4] 進行中極值之後的反向走勢另成一段「尾段」（也標進行中），算進那一邊的最近三段。每一段（尾段、走到進行中極值那段、已確認的段都算，D-42）
//       1H／4H 根數 <3 或幅度 <1×ATR14（那段最後一根）、日K／週K 兩個都不到（D-32）＝太短（short）：照列、標「太短，不列入比較」，那一邊的力道彙整（含短線打分）只用不太短的最近三段。
//  [F1] 力道：每邊最近三段，幅度、每根點數、平均量比（有量才比）各看兩步升降；d1 加總＝S1、d2 加總＝S2：
//       S2>0 → S1>0 遞增，否則轉強｜S2<0 → S1<0 遞減，否則轉弱｜S2=0 持平；只有兩段只看 S2；不到兩段＝段數不足。
//  [S1] 多次測試區：以視窗內每根的高、低當下緣，帶寬 tol；高或低落在帶內＝碰到（離上次算數的碰觸 ≥3 根），碰到後收盤離開帶子 ≥ tol、而且從進來那一邊離開才算一次
//       （進來那一邊＝碰到之前最近一根收盤嚴格在帶外的 K 在上或下，往前到第 1 根都找不到就不算；從一邊進另一邊出＝穿過，不算、也不更新間隔起點；正在測的那次不算）；
//       ≥3 次成立，區間＝碰到那幾根落在帶內的高低 min～max；重疊的只留（次數多 → 區間窄 → 最後碰到較近 → 價位低）的那個。
//  [S2] 雙底／雙頂：相鄰兩個同類波段點差 ≤1.5×tol、相隔 ≥5 根；頸線＝中間那個反向波段點。
//  [S3] 互換：波段點被收盤穿過 ≥ tol 而且現價還在另一邊；測試區看第一次碰到前一根收盤在哪邊決定原本角色。每邊只取最近 4 個。
//  [S4] 合併：依下緣排序，跟上一列的距離 ≤ tol 而且合併後寬 ≤ 2×tol 才併。現價在區間裡：最近一根收在區間外的 K 在上面＝撐、在下面＝壓；離現價 ≤ tol＝正在測。
//  [S5] ◆ 量價確認：視窗內最近一根「高點在 [下緣−tol, 上緣+tol]、上影 ≥40%、收在下緣以下（擋回）」或「低點在帶內、下影 ≥40%、收在上緣以上（承接）」且放量（[V1]，記 vr、fb）；純均線列不找。
//  [S6] ★ 對全部非純均線列算（不看勾選，D-31）：每邊離現價最近的 ≥5 分，沒有就最高分裡最近的；勾掉那一列的類別就不顯示 ★。顯示時每邊最多 6 列（離現價近的先）；
//       圖上每邊只畫 3 條（page.jsx chartLv），面板關鍵價位、圖下表照 6 列；受阻列、★ 有勾到類別就一定在（D-30，capRows）。
//  [B1] 受阻：最後一個波段點是高點（現在往下走）→ 多方看那個高點所在的壓力列、空方看最近支撐；是低點就鏡像；進行中極值就在最後一根時不算轉折，
//       改看最後一個已確認的波段點（D-28）；列和退回的最近壓力／支撐都跳過純均線列（D-31）。碰到＝高（低）點在 [下緣−tol, 上緣+tol] 或收盤穿過；取最近 3 根，
//       依序判 突破有效→假突破→被擋回→越攻越弱→被吃掉（3 根）→衰竭→消化，都不是＝沒有明確訊號；無量不判。放量門檻照 [V1]。
//  [C1] 結論：大方向四項、短線六項各 ±1 加總，≥2 偏多、≤−2 偏空，其他中性；「但是」依序找反方向的：強支撐壓力正在測 → 受阻 → 背離 → 力道 → MACD 零軸 → 高低點序列。
//  [K1] KD：RSV 9 根（最高＝最低時 RSV＝50），K、D 種子 50；MACD 的 EMA 以第一根收盤當種子；ATR＝Wilder。

export const CATS = [["swing", "波段高低點", "高低點"], ["test", "多次測試區", "測試"], ["pattern", "型態", "型態"], ["switch", "支撐壓力互換", "互換"], ["ma", "均線", "均線"]];
export const CAT_DEF = ["swing", "test", "pattern", "switch"];
export const CAT_KEYS = CATS.map((c) => c[0]);
const ZZ_PCT = { "1H": 0.6, "4H": 1, D: 2.5, W: 5 };
export const ZZ_ATR = { "4H": 1.5 };   // [Z1] 波段門檻的 ATR 倍數：4H 1.5，其他 2
const SCORE = { swing: 2, test: 4, pattern: 3, switch: 2, ma: 1 }, CONF = 5;
export const VR_HI = 1.5, SHADOW = 0.4, BACK = 120, SHOW_MAX = 6, MIN_BARS = 40;
const TF_ZH = { "1H": "1 小時 K", "4H": "4 小時 K", D: "日 K", W: "週 K" };

const isN = (x) => typeof x === "number" && x === x;
const mean = (a) => { let s = 0, k = 0; for (const x of a) if (isN(x)) { s += x; k++; } return k ? s / k : null; };
const sgn = (x) => (x > 0 ? 1 : x < 0 ? -1 : 0);
// 純均線列（類別只有均線）：只顯示、不判讀（D-31：均線會動，拿今天的值比過去的 K 不成立）
export const pureMA = (l) => l.cats.length === 1 && l.cats[0] === "ma";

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
// zigzag [Z1][Z2]：門檻逐根算＝max(km×ATR14[j], 週期%×要確認的那個極值)
export function zigzag(H, L, ATR, w0, n, pct, km = 2) {
  const thr = (j, base) => Math.max(km * (isN(ATR[j]) ? ATR[j] : 0), pct * base);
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

export function analyze(bars0, opt = {}) {
  const tf = opt.tf || "D";
  // [G1] o/h/l/c 有任何一個不是數字的 K 先拿掉（Number(null)＝0 會變成價格 0 的低點）；k0 跟著換算
  const fin = (x) => x != null && x !== "" && Number.isFinite(Number(x));
  const okb = (bars0 || []).map((b) => !!b && fin(b.o) && fin(b.h) && fin(b.l) && fin(b.c));
  const bars = (bars0 || []).filter((_, i) => okb[i]), n = bars.length;
  const k0in = opt.k0 == null ? null : okb.slice(0, Math.max(0, opt.k0)).filter(Boolean).length;
  if (n < MIN_BARS) return { ok: false, why: "已收完的 K 不到 " + MIN_BARS + " 根，算不出來", tf, n };
  const T = bars.map((b) => b.t), O = bars.map((b) => Number(b.o)), H = bars.map((b) => Number(b.h)), L = bars.map((b) => Number(b.l)), C = bars.map((b) => Number(b.c));
  const V = bars.map((b) => (b.v == null ? NaN : Number(b.v)));
  const noVol = !!opt.noVol || !V.some(vok);
  const { vr, vr20, fb } = volRatios(T, V, tf, noVol);
  // [V1] 放量門檻（D-34）：只看判讀用的量比 vr（1H／4H＝同時段，湊不到的那根 fb＝前 20 根；日K／週K＝前 20 根）≥1.5
  const bigV = (i) => isN(vr[i]) && vr[i] >= VR_HI;
  const slotTf = tf === "1H" || tf === "4H";
  const ATR = atr(H, L, C, 14), M = macd(C), KD = kd(H, L, C);
  const ns = Array.isArray(opt.ma_n) && opt.ma_n.length ? opt.ma_n : [5, 10, 20], maT = opt.ma === "ema" ? "ema" : "sma";
  const MA = ns.map((k) => (maT === "ema" ? ema(C, k) : sma(C, k)));
  const last = n - 1, px = C[last], a14 = ATR[last], tol = 0.35 * a14, pct = (ZZ_PCT[tf] || 2.5) / 100;
  if (!(a14 > 0)) return { ok: false, why: "最近的 K 完全沒有波動，算不出支撐壓力", tf, n };   // [G1] 停牌、鎖死
  const k0 = Math.max(0, Math.min(k0in == null ? n - 120 : k0in, last)), w0 = Math.max(0, k0 - BACK);
  const km = ZZ_ATR[tf] || 2, thr = Math.max(km * a14, pct * px);   // 只給畫面／測試看最後一根的門檻；波段用逐根門檻
  const zz = zigzag(H, L, ATR, w0, n, pct, km), piv = zz.piv;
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
    const g = leg(zz.tent, { i: j, p: zz.tent.type === "H" ? L[j] : H[j], type: zz.tent.type === "H" ? "L" : "H" }, true, true);
    legs.push(g);
  }
  const force = {};
  for (const s of [1, -1]) {   // [Z4] D-42：每一段（尾段、走到進行中極值那段、已確認的段）都用同一把尺判太短；太短的照列，不進力道比較
    const own = legs.filter((g) => g.dir === s), lg = own[own.length - 1];
    for (const g of own) g.short = slotTf ? g.bars < 3 || !(g.pts >= ATR[g.i1]) : g.bars < 3 && !(g.pts >= ATR[g.i1]);   // D-32：日K／週K 兩個都不到才算太短
    const a = own.filter((g) => !g.short).slice(-3), sh = lg && lg.short ? lg : null;
    const seq = own.slice(a.length ? own.indexOf(a[0]) : Math.max(0, own.length - 3));   // 力道那行：從比較用的第一段起照時間列，中間太短的也列出來
    force[s === 1 ? "up" : "dn"] = { legs: a, short: sh, seq, ...strength(a) };
  }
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
      if (hv.length && armed && i - lastI >= 3) {   // 進來那一邊＝碰到之前最近一根收在帶外的 K（1 上面、−1 下面、0 找不到）
        let from = 0;
        for (let k = i - 1; k >= 0 && !from; k--) from = C[k] > top ? 1 : C[k] < x ? -1 : 0;
        pend = { i, v: hv, from }; armed = false;
      }
      const out = C[i] >= top + tol ? 1 : C[i] <= x - tol ? -1 : 0;
      if (out) { if (pend) { if (pend.from === out) { hit.push(pend); lastI = pend.i; } pend = null; } armed = true; }   // 從另一邊出去＝穿過，不算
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
      if (!(rg > 0) || !bigV(i)) continue;
      const up = (H[i] - Math.max(O[i], C[i])) / rg, dn = (Math.min(O[i], C[i]) - L[i]) / rg;
      if (H[i] >= g.lo - tol && H[i] <= g.hi + tol && up >= SHADOW && C[i] < g.lo) conf = { i, t: T[i], vr: vr[i], fb: fb[i], kind: "R", sh: up };
      else if (L[i] >= g.lo - tol && L[i] <= g.hi + tol && dn >= SHADOW && C[i] > g.hi) conf = { i, t: T[i], vr: vr[i], fb: fb[i], kind: "S", sh: dn };
    }
    const score = cats.reduce((s, k) => s + SCORE[k], 0) + (conf ? CONF : 0) + (N >= 5 ? 1 : 0);
    return { lo: g.lo, hi: g.hi, side, cats, N, conf, score, dist, distPct: (dist / px) * 100, testing: dist <= tol, star: false,
      src: g.m.map((c) => c.src), last: Math.max(...g.m.map((c) => c.i)) };
  }).sort((x, y) => y.hi - x.hi || y.lo - x.lo);
  for (const s of ["R", "S"]) {   // ★ [S6]；純均線列不當 ★（D-31）
    const a = levels.filter((l) => l.side === s && !pureMA(l));
    if (!a.length) continue;
    const strong = a.filter((l) => l.score >= 5).sort((x, y) => x.dist - y.dist || y.score - x.score || y.hi - x.hi)[0];
    (strong || a.slice().sort((x, y) => y.score - x.score || x.dist - y.dist || y.hi - x.hi)[0]).star = true;
  }
  const near = (s) => levels.filter((l) => l.side === s && !pureMA(l)).reduce((m, l) => (!m || l.dist < m.dist ? l : m), null);
  const R = near("R"), S = near("S");
  // ── 受阻 [B1] ──
  // 列：現在往下走（最後一個波段點是高點）→ 多方受阻看那個高點所在的壓力列、空方看最近支撐；往上走鏡像
  // [B1] 進行中極值就在最後一根（還沒走出反向 K）不算轉折 → 改看最後一個已確認的波段點
  const lp = zz.tent && zz.tent.i === last ? piv[piv.length - 1] : pa[pa.length - 1], rowAt = (p, s) => (p ? levels.find((l) => l.side === s && !pureMA(l) && l.lo <= p.p && p.p <= l.hi) : null);
  const rowR = (lp && lp.type === "H" && rowAt(lp, "R")) || R, rowS = (lp && lp.type === "L" && rowAt(lp, "S")) || S;
  const small = (i) => isN(vr[i]) && vr[i] < 1;   // [V1] 放量、量縮都只看 vr
  const bar = (i) => { const rg = H[i] - L[i]; return { i, t: T[i], vr: vr[i], fb: fb[i], up: rg > 0 ? (H[i] - Math.max(O[i], C[i])) / rg : 0, dn: rg > 0 ? (Math.min(O[i], C[i]) - L[i]) / rg : 0, pos: rg > 0 ? (C[i] - L[i]) / rg : 0.5, h: H[i], l: L[i], c: C[i] }; };
  // 收盤由下往上（R1）／由上往下穿過這一列的那根
  const crossAt2 = (i, lo, hi, R1) => i > 0 && (R1 ? C[i] > hi && C[i - 1] <= hi : C[i] < lo && C[i - 1] >= lo);
  // [B1] 一次攻擊只取一根代表：連著碰到的算同一次；新的一次要離上一次 ≥3 根、而且中間有收盤離開區間 ≥ tol；代表＝那次收盤穿過的那根，沒有就取最高（低）那根
  const attacks = (lo, hi, R1) => {
    const out = []; let cur = null, left = false;
    for (let i = w0; i <= last; i++) {
      const x = R1 ? H[i] : L[i];
      if ((x >= lo - tol && x <= hi + tol) || crossAt2(i, lo, hi, R1)) {
        if (cur && !(left && i - cur[cur.length - 1] >= 3)) cur.push(i); else out.push((cur = [i]));
        left = false;
      } else if (C[i] <= lo - tol || C[i] >= hi + tol) left = true;
    }
    return out.map((a) => { const c = a.find((i) => crossAt2(i, lo, hi, R1)); return c != null ? c : a.reduce((m, i) => ((R1 ? H[i] > H[m] : L[i] < L[m]) ? i : m)); });
  };
  // 突破有效（跌破有效）：最後一根收盤穿過這一列的 K 放量、收在高（低）檔 ≥60%，之後收盤都沒回到區間另一邊、之後平均量比 <1
  const brk = (row, R1) => {
    if (!row) return null;
    let i = -1;
    for (let k = last; k >= Math.max(w0, 1); k--) if (crossAt2(k, row.lo, row.hi, R1)) { i = k; break; }
    if (i < 0 || i === last || !bigV(i)) return null;
    const x = bar(i);
    if (R1 ? x.pos < 0.6 : x.pos > 0.4) return null;
    let sv = 0, kv = 0;
    for (let k = i + 1; k <= last; k++) { if (R1 ? C[k] < row.lo : C[k] > row.hi) return null; if (isN(vr[k])) { sv += vr[k]; kv++; } }
    return kv && sv / kv < 1 ? x : null;
  };
  const block = (row, s, flip) => {
    if (!row) return null;
    const R1 = s === "R", lo = row.lo, hi = row.hi;
    const tch = attacks(lo, hi, R1).slice(-3), met = tch.map(bar);
    const out = { lo, hi, row, tch, met };
    if (noVol) return { ...out, cls: "novol" };
    // 突破有效要看「剛被突破、已經翻到另一邊」的那一列（多方看最近支撐、空方看最近壓力），比這一列最後一次攻擊更近才用
    const bx = brk(flip, R1);
    if (bx && bx.i > (tch.length ? tch[tch.length - 1] : -1)) return { lo: flip.lo, hi: flip.hi, row: flip, tch: [bx.i], met: [bx], cls: "break", at: bx, flip: true };
    if (!tch.length) return { ...out, cls: "untouched" };
    const rev = met.slice().reverse();
    let m = rev.find((x) => crossAt2(x.i, lo, hi, R1) && small(x.i) && x.i + 1 <= last && (R1 ? C[x.i + 1] < lo : C[x.i + 1] > hi));
    if (m) return { ...out, cls: "fake", at: m };
    m = rev.find((x) => bigV(x.i) && (R1 ? x.h >= lo - tol && x.h <= hi + tol && x.c <= hi && x.up >= SHADOW && x.pos <= 0.5 : x.l >= lo - tol && x.l <= hi + tol && x.c >= lo && x.dn >= SHADOW && x.pos >= 0.5));
    if (m) return { ...out, cls: "reject", at: m };
    if (met.length >= 2 && met.every((x) => isN(x.vr)) && met.every((x, j) => !j || (x.vr < met[j - 1].vr && (R1 ? x.h < met[j - 1].h : x.l > met[j - 1].l)))) return { ...out, cls: "weaker" };
    if (met.length === 3) {   // 兩次攻擊之間回檔（反彈）的深度；≤0（沒回到區間下面）不算
      const deps = [0, 1].map((j) => { let e = R1 ? Infinity : -Infinity; for (let k = tch[j] + 1; k <= tch[j + 1]; k++) e = R1 ? Math.min(e, L[k]) : Math.max(e, H[k]); return R1 ? lo - e : e - hi; });
      out.deps = deps;
      if (deps[0] > 0 && deps[1] > 0 && deps[1] < deps[0]) return { ...out, cls: "eaten" };
    }
    const t0 = tch[tch.length - 1];   // 衰竭／消化看最近這一次攻擊之後
    const span = vr.slice(t0, last + 1).filter(isN), avg = span.length ? span.reduce((s, v) => s + v, 0) / span.length : null;
    out.avg = avg;
    if (isN(avg) && avg < 1) {
      if (R1 ? C[last] < C[t0] - 0.5 * a14 : C[last] > C[t0] + 0.5 * a14) return { ...out, cls: "exhaust" };
      let hh = -Infinity, ll = Infinity; for (let k = t0; k <= last; k++) { hh = Math.max(hh, H[k]); ll = Math.min(ll, L[k]); }
      if (hh - ll <= 1.5 * a14 && (R1 ? ll >= lo - a14 : hh <= hi + a14)) return { ...out, cls: "digest" };
    }
    return { ...out, cls: "none" };
  };
  const blk = { R: block(rowR, "R", S), S: block(rowS, "S", R) };
  const BIAS = { R: { break: 1, fake: -1, reject: -1, weaker: -1, eaten: 1, digest: 1, exhaust: -1 }, S: { break: -1, fake: 1, reject: 1, weaker: 1, eaten: -1, digest: -1, exhaust: 1 } };
  for (const s of ["R", "S"]) if (blk[s]) blk[s].bias = BIAS[s][blk[s].cls] || 0;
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
  // [P1] 力道×位階（指令-分析 第五節兩張表）：離最近壓力／支撐 ≤1 ATR 算接近（兩邊都近取近的），其他是中間；查表得到的各格加總取正負
  const fu = fs(force.up.sum), fd = fs(force.dn.sum), dR = R ? R.dist : Infinity, dS = S ? S.dist : Infinity;
  const zone = Math.min(dR, dS) <= a14 ? (dR <= dS ? "R" : "S") : "M", cells = [];
  if (zone === "M") { if (fu) cells.push(["up", fu]); if (fd) cells.push(["dn", -fd]); }
  else if (zone === "R") { if (fu) cells.push(["up", fu]); if (fd > 0) cells.push(["dn", -1]); else if (fd < 0 && fu) cells.push(["dnw", fu]); }
  else { if (fd) cells.push(["dn", -fd]); if (fu > 0) cells.push(["up", 1]); else if (fu < 0 && fd) cells.push(["upw", -fd]); }
  const pf = { zone, fu, fd, cells, dir: sgn(cells.reduce((s, x) => s + x[1], 0)), row: zone === "R" ? R : zone === "S" ? S : null };
  const short = [
    ["up", fu], ["dn", -fd], ["blkR", blk.R ? blk.R.bias : 0], ["blkS", blk.S ? blk.S.bias : 0],
    ["osc", sgn(osc[last])], ["kd", isN(K[last]) && isN(D[last]) ? sgn(K[last] - D[last]) : 0], ["pf", pf.dir],
  ];
  const tot = (a) => a.reduce((s, x) => s + x[1], 0), lab = (s) => (s >= 2 ? 1 : s <= -2 ? -1 : 0);
  const bigS = tot(big), shortS = tot(short), dirBig = lab(bigS), dirShort = lab(shortS);
  // [P1] 疊加／矛盾：力道×位階、背離、近 5 根 KD 交叉、位階那一邊的受阻判讀；≥2 項同向又沒有反向＝疊加，兩邊都有＝矛盾
  const zb = zone === "R" ? blk.R : zone === "S" ? blk.S : null;
  const sev = [["pf", pf.dir], ["div", div ? div.dir : 0], ["kd", kc && kc.ago <= 5 ? kc.dir : 0], ["blk", zb ? zb.bias || 0 : 0]];
  const ev = sev.map((x) => x[1]), pN = ev.filter((x) => x > 0).length, mN = ev.filter((x) => x < 0).length;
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
    concl: { big, short, bigS, shortS, dirBig, dirShort, stack, sev, pf, but, volR, upV, dnV, slope, seq, hs, ls: lsx },
  };
}

// 一定要看得到的列（D-30）：受阻判讀用到的那兩列、兩顆 ★
export const mustRows = (an) => (an && an.ok ? [an.block.R && an.block.R.row, an.block.S && an.block.S.row, an.starR, an.starS].filter(Boolean) : []);
// a＝同一邊、離現價近到遠；取前 max 列，must 裡的列不在就換掉最遠、不是 must 的那列（D-30）
export function capRows(a, must, max) {
  const top = a.slice(0, max);
  for (const l of a.slice(max)) {
    if (!must.includes(l)) continue;
    let k = top.length - 1;
    while (k >= 0 && must.includes(top[k])) k--;
    if (k >= 0) { top[k] = l; top.sort((x, y) => x.dist - y.dist); }
  }
  return top;
}
// D-44：面板文字（位階、接下來看、結論、受阻、證據句）講到的支撐壓力：最近壓力／支撐、受阻那兩列、兩顆 ★
export const textRows = (an) => (an && an.ok ? [an.R, an.S].concat(mustRows(an)).filter(Boolean) : []);
// 依勾選類別挑要顯示的列：該列至少有一個勾選的類別；每邊最多 SHOW_MAX 列（離現價近的先，受阻列、★ 一定留 D-30），回傳由上到下（價高到低）[S6]
// force（面板關鍵價位、圖下表＝tableLevels）：textRows＋force 陣列裡的列不管類別勾沒勾都列、優先留，擠掉最遠的非強制列（D-44）；圖上不帶 force，照舊只畫有勾的類別
export function pickLevels(an, cats, force) {
  if (!an || !an.ok) return [];
  const on = new Set(cats || CAT_DEF), out = [], must = force ? textRows(an).concat(Array.isArray(force) ? force : []) : mustRows(an);
  for (const s of ["R", "S"]) out.push(...capRows(an.levels.filter((l) => l.side === s && (l.cats.some((c) => on.has(c)) || (force && must.includes(l)))).sort((x, y) => x.dist - y.dist), must, SHOW_MAX));
  return out.sort((x, y) => y.hi - x.hi || y.lo - x.lo);
}

// 面板關鍵價位＝圖下表（D-44）：跟 renderAnalysis 的關鍵價位同一份（含文字講到的價位）
export const tableLevels = (an, cats) => { const r = renderAnalysis(an, { cats }); return r.ok ? r.levels.filter((x) => x.side !== "now").map((x) => x.l) : []; };

// ───────── 文字 ─────────
// 價格字：千分位；商品價位 ≥1000（看 ref＝現價）寫整數，其他寫到小數 2 位；−0 一律寫 0
export const fmtPx = (x, ref) => {
  if (!isN(x)) return "—";
  if (Math.abs(x) < 0.005) x = 0;
  return Math.abs(ref == null ? x : ref) >= 1000 ? (Math.round(x) || 0).toLocaleString("en-US") : x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};
export const fmtRange = (lo, hi, ref) => (fmtPx(lo, ref) === fmtPx(hi, ref) ? fmtPx(lo, ref) : fmtPx(lo, ref) + "～" + fmtPx(hi, ref));
const f1 = (x) => (isN(x) ? x.toFixed(1) : "—"), f2 = (x) => (isN(x) ? x.toFixed(2) : "—"), pc = (x) => (isN(x) ? Math.round(x * 100) + "%" : "—");
// 那根的量 [V1]（D-34 只寫一個量比）：日K／週K 前 20 根；1H／4H 同時段，湊不到的那根（fb）寫明是前 20 根
const isSlot = (tf) => tf === "1H" || tf === "4H";
const vrWord = (x, tf) => (!isSlot(tf) ? "" : x.fb ? "跟前 20 根比" : "同時段");
export function vrText(x, tf) {
  if (!x || !isN(x.vr)) return "";
  return !isSlot(tf) ? "量 " + f2(x.vr) + " 倍" : x.fb ? "量跟前 20 根比 " + f2(x.vr) + " 倍（這根湊不到同時段）" : "量是同時段的 " + f2(x.vr) + " 倍";
}
// 短版（偏多／偏空清單、出處、但是）
// weaker／fake 列量比時，湊不到同時段（fb）那根標出是跟前 20 根比
const fbW = (x, tf) => (isSlot(tf) && x.fb ? "跟前 20 根比" : "");
const hitText = (x, tf, w = "爆量") => w + (isSlot(tf) ? "（" + vrWord(x, tf) + " " + f2(x.vr) + " 倍）" : " " + f2(x.vr) + " 倍");
const unitOf = (mkt) => (mkt === "fut" || mkt === "idx" ? "點" : mkt === "tw" ? "元" : mkt === "us" ? "美元" : "點");
// 週K 日期後面接中文字不留空格（「06-12 那週起測過 5 次」）；「） → 」收成「）→ 」；「對上 」後面接中文字不留空格
const tidy = (s) => String(s).replace(/那週 (?=[一-鿿])/g, "那週").replace(/） → /g, "）→ ").replace(/對上 (?=[一-鿿])/g, "對上");
const closeW = (p) => (p <= 0.25 ? "收在低檔" : p >= 0.75 ? "收在高檔" : "收在中間");
// 日期：日K、週K 同一年只寫月-日（跨年才寫年）；1H／4H 寫 月-日 時:分
export function dt(t, tf, ref) {
  const s = String(t || ""), sameY = !ref || s.slice(0, 4) === String(ref).slice(0, 4);
  if (tf === "W") return (sameY ? s.slice(5, 10) : s.slice(0, 10)) + " 那週";
  if (tf === "D") return sameY ? s.slice(5, 10) : s.slice(0, 10);
  return s.slice(5, 16);
}
// 兩個時間接在一起：1H／4H 同一天的第二個只寫時:分
const span2 = (t0, t1, tf, ref) => dt(t0, tf, ref) + "→" + ((tf === "1H" || tf === "4H") && String(t0).slice(0, 10) === String(t1).slice(0, 10) ? String(t1).slice(11, 16) : dt(t1, tf, ref));
// 類別名：on＝使用者勾選的類別，先寫勾選的（沒勾的放浮框「也是」）；short＝圖上短名
const catsOn = (l, on) => { const k = on ? l.cats.filter((c) => on.includes(c)) : l.cats; return k.length ? k : l.cats; };
// D-40：型態短名照這一列實際的型態（[S2] 只產生這四種；同一列可能有好幾種，固定順序用「／」接）
const PAT_W = [["dbot", "雙底"], ["dtop", "雙頂"], ["dbot_neck", "雙底頸線"], ["dtop_neck", "雙頂頸線"]];
// D-43：型態出現在跟它天然角色相反的一邊時補「已站上的／已跌破的」（天然角色：雙底＝撐、雙底頸線＝壓、雙頂＝壓、雙頂頸線＝撐）；不用括號，免得疊在「（也是 …）」裡
const PAT_ROLE = { dbot: "S", dbot_neck: "R", dtop: "R", dtop_neck: "S" };
export const patSwap = (l, k) => (!PAT_ROLE[k] || PAT_ROLE[k] === l.side ? "" : l.side === "S" ? "已站上的" : l.side === "R" ? "已跌破的" : "");
const patName = (l) => PAT_W.filter(([k]) => l.src.some((s) => s.k === k)).map((x) => patSwap(l, x[0]) + x[1]).join("／") || "型態";
const cnm = (l, k, short) => (k === "test" && short ? "測試×" + l.N : k === "pattern" && short ? patName(l) : CATS.find((x) => x[0] === k)[short ? 2 : 1]);
export function catName(l, short, on) {
  const nm = catsOn(l, on).map((k) => cnm(l, k, short));
  if (l.conf && !short) nm.push("量價確認");   // 短名（圖上標籤）用 ◆ 表示
  return nm.join(short ? "・" : "＋");
}
export function catOther(l, on) { const k = catsOn(l, on); return l.cats.filter((c) => c !== "ma" && !k.includes(c)).map((c) => cnm(l, c, true)).join("・"); }   // D-38：均線不列
// D-37：表／面板類別欄後面補沒勾的類別（讀者才看得出 ★、◆ 從哪來）；圖上標籤不補（字數）
export function alsoText(l, on) { const a = catOther(l, on); return a ? "（也是 " + a + "）" : ""; }
// 圖上標籤用：只寫勾選類別裡最硬的一類（測試×N ＞ 雙底／雙頂 ＞ 高低點 ＞ 互換 ＞ 均線），其他類別在浮框
export function catShort(l, on) {
  const ks = catsOn(l, on), k = ["test", "pattern", "swing", "switch", "ma"].find((x) => ks.includes(x));
  if (k === "test") return "測試×" + l.N;
  if (k === "pattern") { const ps = l.src.filter((s) => /^dbot|^dtop/.test(s.k)), p = [...new Set(ps.map((s) => (s.k.startsWith("dbot") ? "雙底" : "雙頂")))];
    return p.length !== 1 ? "型態" : p[0] + (ps.every((s) => s.k.endsWith("_neck")) ? "頸線" : ""); }   // D-41：只有頸線的列照實際寫「雙底頸線／雙頂頸線」
  return CATS.find((x) => x[0] === k)[2];
}
// 「正在測」只給現價在區間裡的；離現價 ≤ 容差但還沒碰到寫「貼近」
export const testWord = (l) => (l.dist === 0 ? "正在測" : l.testing ? "貼近" : "");
// 量價確認那根：只寫事實（爆量幾倍、留長上影／下影），不寫擋住／承接（那根當時的角色可能跟現在相反）
const confFact = (l, tf, ref) => tidy(dt(l.conf.t, tf, ref) + " 在這裡" + hitText(l.conf, tf) + "、留長" + (l.conf.kind === "R" ? "上影" : "下影"));
// 結論、證據裡講一列價位的短說法（完整類別只留在關鍵價位表）
function lvDesc(l) {
  const role = l.side === "S" ? "支撐" : "壓力";
  if (l.N) return "測過 " + l.N + " 次的" + role;
  if (l.cats.includes("pattern")) { const s = l.src.find((x) => /^dbot|^dtop/.test(x.k)); return patSwap(l, s.k) + (s.k.startsWith("dbot") ? "雙底" : "雙頂") + (s.k.endsWith("_neck") ? "頸線" : "") + role; }
  if (l.cats.includes("swing")) return (l.side === "S" ? "前低" : "前高") + role;
  if (l.cats.includes("switch")) return l.side === "S" ? "站上後變支撐的價位" : "跌破後變壓力的價位";
  return "均線" + role;
}
// 出處的類別（只寫勾選類別的出處；都沒勾到就全寫）
const srcCat = (k) => (k === "high" || k === "low" ? "swing" : k === "test" ? "test" : /^dbot|^dtop/.test(k) ? "pattern" : k === "ma" ? "ma" : "switch");
export function srcText(l, tf, ref, on) {
  const d = (t) => dt(t, tf, ref), out = [], key = new Set(), ks = catsOn(l, on);
  const src = l.src.filter((s) => ks.includes(srcCat(s.k)));
  const tMax = src.filter((s) => s.k === "test").reduce((m, s) => (!m || s.N > m.N ? s : m), null);   // 好幾個測試區只寫次數最多的
  const neckT = new Set(src.filter((s) => /_neck$/.test(s.k)).map((s) => s.t));
  for (const s of src) {
    if (s.k === "test" && s !== tMax) continue;
    if ((s.k === "high" || s.k === "low") && neckT.has(s.t)) continue;   // 同一個點已經寫成頸線
    const kk = /broken|zone_up/.test(s.k) ? "sw|" + s.t2 : "";   // 同一根穿過的互換只寫一次
    if (kk && key.has(kk)) continue;
    if (kk) key.add(kk);
    const x = s.k === "high" ? d(s.t) + " 高點" : s.k === "low" ? d(s.t) + " 低點" : s.k === "test" ? d(s.t) + " 起測過 " + s.N + " 次"
      : s.k === "dbot" ? d(s.t) + "、" + d(s.t2) + " " + patSwap(l, s.k) + "雙底" : s.k === "dtop" ? d(s.t) + "、" + d(s.t2) + " " + patSwap(l, s.k) + "雙頂"
      : s.k === "dbot_neck" ? patSwap(l, s.k) + "雙底頸線（" + d(s.t) + " 高點）" : s.k === "dtop_neck" ? patSwap(l, s.k) + "雙頂頸線（" + d(s.t) + " 低點）"
      : s.k === "low_broken" ? d(s.t) + " 低點，" + d(s.t2) + " 跌破" : s.k === "high_broken" ? d(s.t) + " 高點，" + d(s.t2) + " 站上"
      : s.k === "zone_broken" ? d(s.t) + " 起的支撐區，" + d(s.t2) + " 跌破" : s.k === "zone_up" ? d(s.t) + " 起的壓力區，" + d(s.t2) + " 站上"
      : s.k === "ma" ? TF_ZH[tf].replace(" K", "") + " " + s.ns.join("／") + (s.ma === "ema" ? " EMA" : " 均線") : "";
    if (x && !out.includes(x)) out.push(x);
  }
  const top = out.slice(0, l.conf ? 2 : 3);   // 出處最多寫 3 條（量價確認那根一定寫）；全部的在 l.src
  if (l.conf) top.push(dt(l.conf.t, tf, ref) + " " + hitText(l.conf, tf) + "、留長" + (l.conf.kind === "R" ? "上影" : "下影"));
  return tidy(top.join("、") + (out.length > top.length - (l.conf ? 1 : 0) ? " 等" : ""));
}
const SUMW = { inc: "遞增", dec: "遞減", up: "轉強", down: "轉弱", flat: "持平", few: "段數不足，看不出變化" };
const BIASW = { R: { break: 1, fake: -1, reject: -1, weaker: -1, eaten: 1, digest: 1, exhaust: -1 }, S: { break: -1, fake: 1, reject: 1, weaker: 1, eaten: -1, digest: -1, exhaust: 1 } };
// 受阻句：long＝受阻判讀那段（帶那根的量、影線、收盤位置）；short＝偏多／偏空清單用的短版（價＋量 → 偏X）
function blockText(b, s, an, short) {
  const R1 = s === "R", row = b && b.row;
  if (!row) return (R1 ? "上方" : "下方") + "目前沒有整理出" + (R1 ? "壓力" : "支撐");
  const fp = (x) => fmtPx(x, an.px), rng = fmtRange(row.lo, row.hi, an.px), d = (t) => dt(t, an.tf, an.t), u = unitOf(an.mkt);
  const note = !b.flip && row !== (R1 ? an.R : an.S) ? (R1 ? "（最近一次上攻的高點）" : "（最近一次下殺的低點）") : "";
  const head = short ? rng + "：" : (b.cls === "break" ? (R1 ? "多方突破 " : "空方跌破 ") + rng : (R1 ? "多方受阻在 " : "空方受阻在 ") + rng + note) + "：";
  if (!b.met.length) return head + "這段期間還沒碰到" + (b.cls === "novol" ? "；這檔沒有成交量，量價不判讀" : "");
  const m = b.at || b.met[b.met.length - 1];
  const vt = (x) => vrText(x, an.tf);
  const kv = (x) => d(x.t) + (an.tf === "W" ? "" : " 那根") + (vt(x) ? vt(x) + "、" : "（這根沒有量）、") + (R1 ? "上影 " + pc(x.up) : "下影 " + pc(x.dn)) + "、" + closeW(x.pos);
  const avg = "平均量 " + f2(b.avg) + " 倍";
  const m0 = b.met[b.met.length - 1], bs = BIASW[s][b.cls] || 0;
  const lead = (bs > 0 ? m0.pos < 0.5 : m0.pos > 0.5) ? d(m0.t) + " 碰到；之後" : kv(m0) + "；之後";   // 例子那根跟結論方向相反就不放
  const aft = (desc, cl) => (m0.t === an.t ? kv(m0) + " → " + cl : lead + avg + "、" + desc + " → " + cl);   // 碰到那根就是最後一根：後面沒有 K，不寫「之後」
  let x;
  switch (b.cls) {
    case "break": x = short ? hitText(m, an.tf, "放量") + (R1 ? "收上去，之後沒跌回 → 突破有效，偏多" : "跌下去，之後沒站回 → 跌破有效，偏空")
      : kv(m) + "，之後收盤都沒" + (R1 ? "跌回區間下面、量縮 → 突破有效，偏多" : "站回區間上面、量縮 → 跌破有效，偏空"); break;
    case "fake": x = d(m.t) + (R1 ? " 收上去但量" : " 跌下去但量") + fbW(m, an.tf) + "只有 " + f2(m.vr) + " 倍，下一根就" + (R1 ? "跌回 → 假突破，偏空" : "站回 → 假跌破，偏多"); break;
    case "reject": x = short ? d(m.t) + " " + hitText(m, an.tf) + "、" + (R1 ? "上影 " + pc(m.up) + " → 被擋回，偏空" : "下影 " + pc(m.dn) + " → 有人承接，偏多")
      : kv(m) + " → " + (R1 ? "爆量過不去，被擋回，偏空" : "爆量跌不破，有人承接，偏多"); break;
    case "weaker": x = short ? "每" + (R1 ? "攻" : "殺") + "一次量都更小（" + b.met.map((y) => f2(y.vr)).join("→") + " 倍" + (b.met.some((y) => fbW(y, an.tf)) ? "，第 " + b.met.flatMap((y, j) => (fbW(y, an.tf) ? [j + 1] : [])).join("、") + " 次是跟前 20 根比" : "") + "）→ " + (R1 ? "越攻越弱，偏空" : "越殺越弱，偏多")
      : "最近 " + b.met.length + " 次" + (R1 ? "上攻：" : "下殺：") + b.met.map((y, j) => d(y.t) + ((R1 ? y.c > row.hi : y.c < row.lo) ? (R1 ? " 衝過到 " : " 跌穿到 ") : j ? " 只到 " : " 到 ") + fp(R1 ? y.h : y.l) + "（量" + (fbW(y, an.tf) ? fbW(y, an.tf) + " " : " ") + f2(y.vr) + " 倍）").join("、") + " → " + (R1 ? "越攻越弱，偏空" : "越殺越弱，偏多"); break;
    case "eaten": x = (short ? "" : "最近 3 次碰到，") + (R1 ? "中間回檔 " : "中間反彈 ") + b.deps.map(fp).join("→") + " " + u + " → " + (R1 ? "回檔越來越淺，壓力在被吃掉，偏多" : "反彈越來越弱，支撐在被吃掉，偏空"); break;
    case "digest": x = short ? "碰到後量縮（" + avg + "）、小幅整理 → " + (R1 ? "在消化，偏多" : "賣壓只是暫停，偏空")
      : R1 ? aft("在壓力下小幅整理、回得淺", "賣壓不大，在消化，偏多") : aft("在支撐上小幅整理、反彈弱", "只是賣壓暫停，偏空"); break;
    case "exhaust": x = short ? "碰到後量縮（" + avg + "）、" + (R1 ? "攻不上去又往下 → 衰竭，偏空" : "跌不下去又往上 → 衰竭，偏多")
      : R1 ? aft("攻不上去又慢慢往下", "多方沒力氣（衰竭），偏空") : aft("跌不下去又慢慢往上", "空方沒力氣（衰竭），偏多"); break;
    case "novol": x = d(m.t) + " 碰到；這檔沒有成交量，量價不判讀"; break;
    default: x = kv(m) + " → 量價沒有明確訊號";
  }
  return tidy(head + x);
}
const CLSW = { R: { break: "突破有效", fake: "假突破", reject: "被擋回", weaker: "越攻越弱", eaten: "壓力被吃掉", digest: "在消化", exhaust: "多方衰竭" },
  S: { break: "跌破有效", fake: "假跌破", reject: "有人承接", weaker: "越殺越弱", eaten: "支撐被吃掉", digest: "賣壓暫停", exhaust: "空方衰竭" } };
const BUTW = { R: { break: "多方放量站上 X、之後沒跌回", fake: "多方在 X 假突破、下一根就跌回", reject: "多方在 X 爆量被擋回", weaker: "多方每次攻到 X 量都更小",
    eaten: "X 這道壓力回檔越來越淺、在被吃掉", digest: "多方碰到 X 後量縮、小幅整理，像在消化", exhaust: "多方在 X 攻不上去、量縮又往下，像是沒力氣" },
  S: { break: "空方放量跌破 X、之後沒站回", fake: "空方在 X 假跌破、下一根就站回", reject: "X 這道支撐爆量跌不破、有人承接", weaker: "空方每次殺到 X 量都更小",
    eaten: "X 這道支撐反彈越來越弱、在被吃掉", digest: "空方碰到 X 後量縮、小幅整理，賣壓只是暫停", exhaust: "空方在 X 跌不下去、量縮又往上，像是沒力氣" } };
function legText(g, an) {
  const fp = (x) => fmtPx(x, an.px), u = unitOf(an.mkt), vv = an.noVol || !isN(g.vrAvg) ? "" : "量 " + f2(g.vrAvg) + " 倍";
  const w = g.dir === 1 ? "漲 " : "跌 ";
  return tidy(span2(g.t0, g.t1, an.tf, an.t) + (g.bars === 1 ? " 一根就" + w + fp(g.pts) + " " + u + (vv ? "（" + vv + "）" : "")
    : " " + g.bars + " 根" + w + fp(g.pts) + " " + u + "（每根 " + fp(g.pb) + " " + u + (vv ? "，" + vv : "") + "）") + (g.live ? "，進行中" : ""));
}
// 力道×位階那格的意思（指令-分析 第五節兩張表）
function pfCell(c, pf) {
  const [k, v] = c, fu = SUMW[pf.zfu], fd = SUMW[pf.zfd];
  const Z = pf.zone;
  if (k === "up") return "多方力道" + fu + " → " + (Z === "R" ? (v > 0 ? "有機會突破，偏多" : "容易被擋回，偏空") : Z === "S" ? "容易止跌反彈，偏多" : v > 0 ? "往壓力推進，偏多" : "往支撐回落，偏空");
  if (k === "dn") return "空方力道" + fd + " → " + (Z === "R" ? "容易回落，偏空" : Z === "S" ? (v > 0 ? "容易守住，偏多" : "容易跌破，偏空") : v > 0 ? "往壓力反彈，偏多" : "往支撐推進，偏空");
  if (k === "dnw") return "空方力道" + fd + "，但多方" + (v > 0 ? "在增強 → 容易突破，偏多" : "也弱 → 上不去，偏空");
  return "多方力道" + fu + "，但空方" + (v > 0 ? "也在衰退 → 守得住，偏多" : "在增強 → 容易跌破，偏空");
}
const cnN = (n) => ["", "一", "兩", "三", "四", "五", "六", "七", "八", "九"][n] || String(n);
const sideW = (s) => (s > 0 ? "偏多" : s < 0 ? "偏空" : "中性");
export function renderAnalysis(an, opt = {}) {
  if (!an || !an.ok) return { ok: false, why: (an && an.why) || "算不出來" };
  const fp = (x) => fmtPx(x, an.px), fr = (lo, hi) => fmtRange(lo, hi, an.px);
  const u = unitOf(an.mkt), d = (t) => dt(t, an.tf, an.t), c = an.concl, P = an.pos, nv = an.noVol, on = opt.cats;
  const pf = { ...c.pf, zfu: an.force.up.sum, zfd: an.force.dn.sum };
  // 力道
  const fl = (s) => {   // [Z4] 太短的最近一段照列在最後、標出來，不進彙整
    const f = an.force[s], a = f.seq.map((g) => legText(g, an) + (g.short ? "（太短，不列入比較）" : ""));   // D-42：每個太短的段都標
    return (s === "up" ? "多方：" : "空方：") + (a.length ? a.join(" → ") : "這段期間沒有完整的" + (s === "up" ? "上攻段" : "下殺段"));
  };
  const fu = an.force.up.sum, fd = an.force.dn.sum, weak = (x) => x === "dec" || x === "down";
  let fsum = "多方力道" + SUMW[fu] + "；空方力道" + SUMW[fd] + "。";
  if (weak(fu) && weak(fd)) fsum += nv ? "兩邊都在衰退，接下來看誰先走出這個區間。" : "兩邊都在衰退，接下來看誰先重新放量。";
  // 受阻
  const block = { up: blockText(an.block.R, "R", an), dn: blockText(an.block.S, "S", an) };
  // 位階
  const m = P.macd, k = P.kd, flatDif = Math.abs(m.dif) < 0.1 * an.atr;
  const dl = (L, R1) => {
    if (!L) return R1 ? "上方沒有整理出壓力" : "下方沒有整理出支撐";
    const h = (R1 ? "上方壓力 " : "下方支撐 ") + fr(L.lo, L.hi);
    return !L.dist ? h + "，正在測" : L.pct < 0.1 ? h + (R1 ? " 就貼在頭上" : " 就貼在腳下") + "（差 " + fp(L.dist) + " " + u + "）" : h + " 約 " + fp(L.dist) + " " + u + "（" + f1(L.pct) + "%）";
  };
  const xw = (x) => (x.dir > 0 ? "黃金交叉" : "死亡交叉"), crossTxt = (x) => (!x ? "" : x.ago === 0 ? "；最後一根剛" + xw(x) : "；" + d(x.t) + " " + xw(x) + "（" + x.ago + " 根前）");
  const mcTxt = "MACD：DIF " + (flatDif ? "貼著零軸（" + fp(m.dif) + "）" : fp(m.dif) + " 在零軸" + (m.zero > 0 ? "上" : "下")) + "，柱體" + (m.osc >= 0 ? "紅" : "綠") + "、"
    + (m.streak <= 1 ? "這根開始" : "連 " + m.streak + " 根") + (m.grow ? "放大" : "縮小") + crossTxt(m.cross);
  const kdTxt = "KD：K " + f1(k.k) + "、D " + f1(k.d) + "，" + (k.zone === "hi" ? "高檔" : k.zone === "lo" ? "低檔" : "在中間") + crossTxt(k.cross)
    + (k.dull === "hi" ? "；連 " + k.hiN + " 根在 80 以上，高檔鈍化（強勢）" : k.dull === "lo" ? "；連 " + k.loN + " 根在 20 以下，低檔鈍化（弱勢）" : "");
  const dv = P.div;
  const divLine = dv ? (dv.dir < 0 ? "頂背離：" : "底背離：") + d(dv.b.t) + " 價格比 " + d(dv.a.t) + (dv.dir < 0 ? " 高 " : " 低 ") + fp(Math.abs(dv.b.p - dv.a.p)) + " " + u + "，"
    + dv.by.map((x) => (x === "DIF" ? "DIF " + fp(dv.dif[0]) + "→" + fp(dv.dif[1]) : "K " + f1(dv.k[0]) + "→" + f1(dv.k[1]))).join("、") + (dv.dir < 0 ? " 沒跟上" : " 沒跟著破底") : "";
  const divShort = dv ? d(dv.b.t) + " 價格" + (dv.dir < 0 ? "創高" : "創低") + "，" + dv.by.join("、") + " 沒跟上（" + (dv.dir < 0 ? "頂背離" : "底背離") + "）" : "";
  // 力道×位階（第五節）
  const zw = pf.zone === "R" ? "接近壓力 " + fr(pf.row.lo, pf.row.hi) : pf.zone === "S" ? "接近支撐 " + fr(pf.row.lo, pf.row.hi) : "在壓力、支撐中間";
  const pfTxt = "力道×位階：" + zw + "，" + (pf.cells.length ? pf.cells.map((x) => pfCell(x, pf)).join("；") : "兩邊力道都看不出變化");
  const zs = pf.zone === "R" ? "接近壓力" : pf.zone === "S" ? "接近支撐" : "在中間";
  const zb = pf.zone === "R" ? an.block.R : pf.zone === "S" ? an.block.S : null;
  const svName = { pf: zs + "＋" + pf.cells.map((x) => (x[0] === "up" || x[0] === "upw" ? "多方力道" + SUMW[fu] : "空方力道" + SUMW[fd])).join("、"),
    div: dv ? (dv.dir < 0 ? "頂背離" : "底背離") : "", kd: k.cross ? "KD " + (k.zone === "hi" ? "高檔" : k.zone === "lo" ? "低檔" : "") + xw(k.cross) : "",
    blk: zb && zb.row ? fr(zb.row.lo, zb.row.hi) + " " + (CLSW[pf.zone][zb.cls] || "") : "" };
  const sp = c.sev.filter((x) => x[1] > 0).map((x) => svName[x[0]]), sm = c.sev.filter((x) => x[1] < 0).map((x) => svName[x[0]]);
  const stackTxt = c.stack === 1 ? "合起來偏多疊加（" + sp.join("、") + "），可信度比較高。" : c.stack === -1 ? "合起來偏空疊加（" + sm.join("、") + "），可信度比較高。"
    : c.stack === 0 ? "合起來有矛盾：" + sm.join("、") + "（偏空），對上 " + sp.join("、") + "（偏多），還沒分出方向。"
    : sp.length + sm.length === 1 ? "合起來只有「" + (sp[0] || sm[0]) + "」" + (sp.length ? "偏多" : "偏空") + "，其他項目還沒表態。" : "合起來沒有明顯的方向。";
  // 證據（價＋量 → 偏X）
  const ev = [];
  for (const s of ["R", "S"]) { const b = an.block[s]; if (b && b.bias) ev.push([b.bias, 1, blockText(b, s, an, true)]); }
  for (const s of ["R", "S"]) {   // 正在測的強撐壓：只有量價確認那根的方向跟現在角色一樣才算證據
    const l = s === "R" ? an.R : an.S;
    const b = an.block[s], dup = b && b.row === l && b.bias === (s === "S" ? 1 : -1);
    if (l && !dup && l.testing && l.conf && l.conf.kind === s) ev.push([s === "S" ? 1 : -1, 0, "價格" + (l.dist ? "貼近 " : s === "S" ? "壓在 " : "碰到 ") + fr(l.lo, l.hi) + "（" + lvDesc(l) + (l.dist ? "，差 " + fp(l.dist) + " " + u : "") + "），" + confFact(l, an.tf, an.t) + " → " + (s === "S" ? "下面有人接，偏多" : "上面有人賣，偏空")]);
  }
  if (pf.dir) ev.push([pf.dir, 2, zs + "，" + pf.cells.filter((x) => sgn(x[1]) === pf.dir).map((x) => pfCell(x, pf)).join("；")]);
  if (dv) ev.push([dv.dir, 2.5, divShort + " → " + (dv.dir < 0 ? "偏空" : "偏多")]);
  for (const s of ["up", "dn"]) {
    const f = an.force[s], g = f.legs[f.legs.length - 1], g0 = f.legs[f.legs.length - 2], sg = (s === "up" ? 1 : -1) * (f.sum === "inc" || f.sum === "up" ? 1 : f.sum === "dec" || f.sum === "down" ? -1 : 0);
    // D-36：引 [F1] 真正拿來判的三項（幅度、每根、量），各附前一段
    if (!g || !sg) continue;   // 這一邊沒有推進段（一路單邊、資料太短）就不出力道證據句
    // D-42：g、g0＝最近兩個不太短的段；kk＝g 之後太短的段數、mm＝g0 與 g 中間太短的段數，照實際寫，讀者對著力道那行數得到
    const sq = f.seq, kk = sq.length - 1 - sq.indexOf(g), mm = g0 ? sq.indexOf(g) - sq.indexOf(g0) - 1 : 0;
    const pw = mm ? "再往前一段" : kk ? "再前一段" : "前一段", w = s === "up" ? "漲 " : "跌 ", g01 = g0 && g0.bars === 1;   // D-41
    // [項目, 括號裡的前一段]；D-39：一根的段幅度＝每根，合成一項；D-41 A3：前一段一根時幅度括號寫「一根就漲／跌」、每根不帶括號
    const it = (g.bars === 1 ? [["一根就" + w + fp(g.pts) + " " + u, !g0 ? "" : g01 ? pw + "也是一根 " + fp(g0.pts) + " " + u : pw + " " + fp(g0.pts) + " " + u + "、每根 " + fp(g0.pb) + " " + u]]
      : [["幅度 " + fp(g.pts) + " " + u, !g0 ? "" : g01 ? pw + "一根就" + w + fp(g0.pts) + " " + u : pw + " " + fp(g0.pts)], ["每根 " + fp(g.pb) + " " + u, !g0 || g01 ? "" : pw + " " + fp(g0.pb)]])
      .concat(nv || !isN(g.vrAvg) ? [] : [["量 " + f2(g.vrAvg) + " 倍", !g0 || !isN(g0.vrAvg) ? "" : pw + " " + f2(g0.vrAvg)]]);
    const j0 = it.findIndex((x) => x[1]);   // 中間跳過的太短段在第一個括號講一次
    if (mm && j0 >= 0) it[j0][1] = (kk ? "再前" : "前") + cnN(mm) + "段太短不比，" + it[j0][1];
    ev.push([sg, 3, (s === "up" ? "多方" : "空方") + "力道" + SUMW[f.sum] + "：最近" + (kk ? cnN(kk) + "段太短不比，往前一段" : "一段") + (g.bars === 1 ? "，" : "") + it.map((x) => x[0] + (x[1] ? "（" + x[1] + "）" : "")).join("、") + " → " + sideW(sg)]);
  }
  if (isN(c.volR) && c.big[0][1]) ev.push([c.big[0][1], 4, "近 20 根，跌的時候量比漲的時候" + (c.volR > 1 ? "大（" + f2(c.volR) + " 倍）→ 賣盤比較主動，偏空" : "小（" + f2(c.volR) + " 倍）→ 賣壓不重，偏多")]);
  if (c.seq) {
    const q = (a) => a.map((x) => fp(x.p)).join(" → ");
    ev.push([c.seq, 5, c.seq > 0 ? "低點一路墊高（" + q(c.ls) + "）、高點也墊高（" + q(c.hs) + "）→ 偏多" : "高點一路降低（" + q(c.hs) + "）、低點也降低（" + q(c.ls) + "）→ 偏空"]);
  }
  if (!flatDif) ev.push([m.zero, 6, "MACD DIF 在零軸" + (m.zero > 0 ? "上（" + fp(m.dif) + "）→ 多頭格局，偏多" : "下（" + fp(m.dif) + "）→ 空頭格局，偏空")]);
  if (k.cross && k.cross.ago <= 5) ev.push([k.cross.dir, 7, "KD " + (k.zone === "hi" ? "高檔" : k.zone === "lo" ? "低檔" : "") + xw(k.cross) + "（K " + f1(k.k) + "）→ " + sideW(k.cross.dir)]);
  const pick = (s) => ev.filter((e) => e[0] === s).sort((x, y) => x[1] - y[1]).slice(0, 4).map((e) => tidy(e[2]));
  const bear = pick(-1), bull = pick(1);
  // 結論＋但是
  let but = "但是這只是依目前已收完的 K 整理，後面幾根還會改變";
  const B = c.but;
  if (B) {
    if (B.k === "level") { const L = B.lv;
      but = (L.dist ? "但是價格貼近 " + fr(L.lo, L.hi) + " 這道" + lvDesc(L) + "（差 " + fp(L.dist) + " " + u + "）" : "但是價格正" + (B.side === "S" ? "壓在 " : "碰到 ") + fr(L.lo, L.hi) + " 這道" + lvDesc(L) + (B.side === "S" ? "上" : ""))
        + (L.conf && L.conf.kind === B.side ? "，" + confFact(L, an.tf, an.t) : ""); }
    else if (B.k === "block") { const b = an.block[B.side]; const w = BUTW[B.side][b.cls]; but = "但是" + (w[0] === "X" ? " " : "") + w.replace("X", fr(b.row.lo, b.row.hi)); }
    else if (B.k === "div") but = "但是 " + divShort;
    else if (B.k === "force") but = "但是" + (B.side === "up" ? "多方" : "空方") + "力道" + SUMW[an.force[B.side].sum];
    else if (B.k === "macd0") but = "但是 MACD 還在零軸" + (m.zero > 0 ? "上" : "下");
    else if (B.k === "seq") but = "但是高點、低點還是一個比一個" + (c.seq > 0 ? "高" : "低");
  }
  const ds = c.dirShort, fph = ds < 0 ? (weak(fu) ? "、多方力道" + SUMW[fu] : fd === "inc" || fd === "up" ? "、空方力道" + SUMW[fd] : "")
    : ds > 0 ? (weak(fd) ? "、空方力道" + SUMW[fd] : fu === "inc" || fu === "up" ? "、多方力道" + SUMW[fu] : "") : "";
  const concl = tidy("大方向" + sideW(c.dirBig) + "，短線" + sideW(ds) + fph + "；" + but + "。");
  // 關鍵價位（勾選的類別）
  // D-44：結論、受阻、位階、證據句寫出來的價位字對得到的列（例：越殺越弱「跌穿到 124.30」剛好是前低那列）也一定進表；前後接數字、逗點、小數點、～ 的不算（是別的數字或區間的一端）
  const posDist = dl(P.R, true) + "；" + dl(P.S, false), said = [concl, block.up, block.dn, posDist, pfTxt, stackTxt, ...bear, ...bull].join("\n");
  const cited = an.levels.filter((l) => { const p = fr(l.lo, l.hi); for (let i = said.indexOf(p); i >= 0; i = said.indexOf(p, i + 1)) if (!/[\d,.～]/.test(said[i - 1] || "") && !/[\d,.～]/.test(said[i + p.length] || "")) return true; return false; });
  const rows = pickLevels(an, on, cited).map((l) => ({ side: l.side, px: fr(l.lo, l.hi), cat: catName(l, false, on), also: alsoText(l, on), src: srcText(l, an.tf, an.t, on), conf: !!l.conf, star: l.star, testing: l.testing, tw: testWord(l), l }));
  const now = { side: "now", px: fp(an.px) };
  const at = rows.findIndex((r) => r.side === "S");
  const levels = at < 0 ? rows.concat([now]) : rows.slice(0, at).concat([now], rows.slice(at));
  // 接下來看
  const shown = rows.map((r) => r.l);
  const next = [], below = (l) => shown.filter((x) => x !== l && !pureMA(x) && x.side === "S" && x.hi <= l.lo).sort((a, b) => b.hi - a.hi)[0], above = (l) => shown.filter((x) => x !== l && !pureMA(x) && x.side === "R" && x.lo >= l.hi).sort((a, b) => a.lo - b.lo)[0];
  const vw = nv ? "" : "放量";
  if (an.starS) { const y = below(an.starS); next.push([vw + "跌破 " + fr(an.starS.lo, an.starS.hi) + "、收在低檔", "支撐失守，偏空" + (y ? "，下一個看 " + fr(y.lo, y.hi) : "")]); }
  if (an.starR) { const y = above(an.starR); next.push([vw + "站上 " + fr(an.starR.lo, an.starR.hi) + "、收在高檔", "壓力被突破，偏多" + (y ? "，下一個看 " + fr(y.lo, y.hi) : "")]); }
  if (an.starS && an.starR && an.starR.lo - an.starS.hi <= 3 * an.atr) {   // D-33：兩條 ★ 差超過 3 ATR 不寫橫盤；太窄（或重疊）就改用兩個區間的外緣
    const narrow = an.starR.lo - an.starS.hi < an.tol;
    next.push([(nv ? "" : "量縮、") + "在 " + (narrow ? fp(an.starS.lo) + "～" + fp(an.starR.hi) + " 之間來回" : fp(an.starS.hi) + "～" + fp(an.starR.lo) + " 之間橫盤"), "還沒分勝負，看 KD 會不會" + (k.k >= k.d ? "死亡交叉" : "黃金交叉")]);
  }
  // 註腳
  const foot = [TF_ZH[an.tf] + "，用到 " + d(an.t) + (an.tf === "W" ? "" : " 那根")];
  if (an.partial && !/即時價/.test(opt.src || "")) foot.push("最後一根還沒收，沒算進來");   // D-35：期交所即時價那根，來源那句已寫
  if (nv) foot.push("這檔沒有成交量，量價部分不判讀");
  else foot.push(an.vol.mode === "slot" ? "量比跟前 10 天同一時段比" + (an.vol.fbN ? "（有 " + an.vol.fbN + " 根湊不到，量比用前 20 根平均）" : "") : "量比跟前 20 根平均比");
  foot.push("這是依規則自動整理，不是投資建議");
  if (opt.src) foot.push("資料：" + opt.src);   // 來源由頁面依引擎回的商品判定（page.jsx dataSrc）
  return { ok: true, concl, force: { up: fl("up"), dn: fl("dn"), sum: fsum }, block, pos: { dist: posDist, macd: tidy(mcTxt), kd: tidy(kdTxt), div: tidy(divLine), pf: tidy(pfTxt), sum: tidy(stackTxt) }, levels, bear, bull, next, foot: tidy(foot.join("；")) };
}
