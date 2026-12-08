// 全頁價位寫法（12-05 B1；12-08 從 lib/ta-analyze.js 搬出來，〔分析線圖〕永久刪後頁面報價、回測、劇本、SMC 共用）
// 價格字：千分位；商品價位 ≥1000（看 ref＝現價）寫整數，其他寫到小數 2 位；−0 一律寫 0
const isN = (x) => typeof x === "number" && x === x;
export const fmtPx = (x, ref) => {
  if (!isN(x)) return "—";
  if (Math.abs(x) < 0.005) x = 0;
  return Math.abs(ref == null ? x : ref) >= 1000 ? (Math.round(x) || 0).toLocaleString("en-US") : x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};
