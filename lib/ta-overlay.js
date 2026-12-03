// /ta 同一張 K 線第二期（Yoda 12-03）：副圖（波段訊號分數／趨勢樣板占比）、波段訊號梯子標記、選擇權價位 —— 疊在主 K 線上用的純函式。
// 不碰網路與 DOM；呼叫端 app/ta/page.jsx。測試 tests/ta_overlay.cjs

// 代號（引擎的 symbol.yahoo）→ 波段訊號溫度用哪個市場。波段條件分數本身是美股口徑（那指一百為主），只給美股大盤指數類
export const US_IDX = { QQQ: "NQ", QQQM: "NQ", "NQ=F": "NQ", "^NDX": "NQ", SPY: "SP", VOO: "SP", IVV: "SP", "ES=F": "SP", "^GSPC": "SP", "^SOX": "SOX", SOXX: "SOX", SMH: "SOX" };
// 趨勢樣板占比：台股面板（加權、台指期）／美股面板（S&P 500 成分）
export const TW_IDX = { "^TWII": 1, "TXF1!": 1 };
export const ttMkOf = (y) => (TW_IDX[y] ? "tw" : US_IDX[y] ? "us" : null);

// 'YYYY-MM-DD…' 或 'YYYYMMDD' → 'YYYY-MM-DD'
export function isoDay(s) {
  const t = String(s == null ? "" : s);
  return /^\d{8}$/.test(t) ? t.slice(0, 4) + "-" + t.slice(4, 6) + "-" + t.slice(6) : t.slice(0, 10);
}
// 週鍵：那一週的週一（UTC 日期，不受時區影響）
export function weekKey(s) {
  const ms = Date.parse(isoDay(s) + "T00:00:00Z");
  if (!Number.isFinite(ms)) return "";
  return new Date(ms - ((new Date(ms).getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10);
}

// 資料（dates, vals）對到 K 棒：日K＝同一個交易日；週K＝該週最後一個交易日（那天沒值就是沒值，不往前找）。
// → {v: 每根的值（沒有＝null）, d: 每根用的資料日（沒有＝null）}
export function align(bars, tf, dates, vals) {
  const key = tf === "W" ? weekKey : isoDay, m = new Map();
  for (let i = 0; i < dates.length; i++) {
    const k = key(dates[i]), x = vals[i], v = x === null || x === undefined || !Number.isFinite(Number(x)) ? null : Number(x);
    const o = m.get(k);
    if (!o || o[0] <= isoDay(dates[i])) m.set(k, [isoDay(dates[i]), v]);   // 同一週留最後一天
  }
  const v = new Array(bars.length), d = new Array(bars.length);
  bars.forEach((b, i) => { const o = b && m.get(key(b.t)); v[i] = o ? o[1] : null; d[i] = o ? o[0] : null; });
  return { v, d };
}

// 逐日字串（1 成立／0 不成立／- 無法判斷）→ 每一段連續成立的第一天 {d, e（最後一天）, n（交易日數）}
export function runStarts(dates, s) {
  const out = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== "1" || (i > 0 && s[i - 1] === "1")) continue;
    let j = i;
    while (j + 1 < s.length && s[j + 1] === "1") j++;
    out.push({ d: dates[i], e: dates[j], n: j - i + 1 });
  }
  return out;
}

// 日期 → K 棒位置：同一天；K 棒沒有那天（期貨休市日不同）就用之後 4 天內第一根；都沒有＝-1
export function barAt(bars, d) {
  const t = isoDay(d), lim = Date.parse(t + "T00:00:00Z") + 4 * 864e5;
  let lo = 0, hi = bars.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (isoDay(bars[mid].t) < t) lo = mid + 1; else hi = mid; }
  return lo < bars.length && Date.parse(isoDay(bars[lo].t) + "T00:00:00Z") <= lim ? lo : -1;
}
