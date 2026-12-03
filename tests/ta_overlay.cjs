// /ta 同一張 K 線第二期（12-03）：lib/ta-overlay.js（副圖對日期、梯子每段第一天）＋lib/ta-swing.js series()。跑法：node tests/ta_overlay.cjs（失敗 exit 1）
// 真資料（唯讀，不在就略過）：Skill\swing_page\out\swing_data.json、Skill\data\swing_score\scores.json／matrix.json
//   副圖逐日分數＝帳本 scores.json（全部天數）；溫度＝cdt 原值；梯子每段第一天＝直接從帳本 matrix.json 算（全量）
const fs = require("fs"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const { transformSync } = require(path.join(ROOT, "node_modules", "next", "dist", "build", "swc"));
function esm(file) {
  const c = transformSync(fs.readFileSync(file, "utf8"), { jsc: { parser: { syntax: "ecmascript" }, target: "es2020" }, module: { type: "commonjs" } }).code;
  const mm = { exports: {} };
  new Function("module", "exports", "require", c)(mm, mm.exports, require);
  return mm.exports;
}
const O = esm(path.join(ROOT, "lib", "ta-overlay.js")), S = esm(path.join(ROOT, "lib", "ta-swing.js"));
let fails = 0;
const t = (name, fn) => { try { fn(); console.log("ok  ", name); } catch (e) { fails++; console.log("FAIL", name, "→", e && e.message); } };

t("isoDay／weekKey：YYYYMMDD 轉 ISO；週鍵＝週一（週日算前一週）", () => {
  assert.strictEqual(O.isoDay("20261203"), "2026-12-03");
  assert.strictEqual(O.isoDay("2026-12-03 09:30"), "2026-12-03");
  assert.strictEqual(O.weekKey("2026-12-03"), "2026-11-30");
  assert.strictEqual(O.weekKey("2026-11-30"), "2026-11-30");
  assert.strictEqual(O.weekKey("2026-12-06"), "2026-11-30");
  assert.strictEqual(O.weekKey("x"), "");
});
t("align：日K 同一天、沒有＝null；週K 取該週最後一天（那天 null 就 null）", () => {
  const bars = [{ t: "2026-11-27" }, { t: "2026-11-30" }, { t: "2026-12-01" }];
  const a = O.align(bars, "D", ["2026-11-27", "2026-12-01"], [1.5, null]);
  assert.deepStrictEqual(a.v, [1.5, null, null]);
  assert.deepStrictEqual(a.d, ["2026-11-27", null, "2026-12-01"]);
  const wb = [{ t: "2026-11-23" }, { t: "2026-11-30" }];
  const w = O.align(wb, "W", ["20261124", "20261127", "20261130", "20261202"], [1, 2, 3, null]);
  assert.deepStrictEqual(w.v, [2, null]);
  assert.deepStrictEqual(w.d, ["2026-11-27", "2026-12-02"]);
});
t("runStarts：每段連續 1 的第一天、最後一天、天數；- 會斷開", () => {
  const ds = ["a", "b", "c", "d", "e", "f"];
  assert.deepStrictEqual(O.runStarts(ds, "110-11"), [{ d: "a", e: "b", n: 2 }, { d: "e", e: "f", n: 2 }]);
  assert.deepStrictEqual(O.runStarts(ds, "000000"), []);
});
t("barAt：同一天；沒有就用之後 4 天內第一根；超過＝-1", () => {
  const bars = [{ t: "2026-11-26" }, { t: "2026-11-28" }, { t: "2026-12-08" }];
  assert.strictEqual(O.barAt(bars, "2026-11-26"), 0);
  assert.strictEqual(O.barAt(bars, "2026-11-27"), 1);
  assert.strictEqual(O.barAt(bars, "2026-12-01"), -1);
  assert.strictEqual(O.barAt(bars, "2026-12-09"), -1);
});
t("適用代號：QQQ／NQ=F→NQ、SPY／ES=F→SP、^SOX→SOX；樣板 ^TWII／TXF1!→tw、美股指數→us、個股＝null", () => {
  assert.strictEqual(O.US_IDX["NQ=F"], "NQ"); assert.strictEqual(O.US_IDX["ES=F"], "SP"); assert.strictEqual(O.US_IDX["^SOX"], "SOX");
  assert.strictEqual(O.ttMkOf("^TWII"), "tw"); assert.strictEqual(O.ttMkOf("TXF1!"), "tw"); assert.strictEqual(O.ttMkOf("SPY"), "us");
  assert.strictEqual(O.ttMkOf("2330"), null); assert.strictEqual(O.US_IDX["2330"], undefined);
});

const REAL = "G:/Yoda x Claude/Skill/swing_page/out/swing_data.json", SCORES = "G:/Yoda x Claude/Skill/data/swing_score/scores.json", MATRIX = "G:/Yoda x Claude/Skill/data/swing_score/matrix.json";
if (fs.existsSync(REAL) && fs.existsSync(SCORES) && fs.existsSync(MATRIX)) {
  const d = JSON.parse(fs.readFileSync(REAL, "utf8")), x = S.series(d);
  t("真資料 series：逐日頂部／底部分數＝帳本 scores.json（全部天數，差 ≤ 0.0051）", () => {
    const sd = new Map(JSON.parse(fs.readFileSync(SCORES, "utf8")).days.map((z) => [z.d, z]));
    let n = 0;
    x.dates.forEach((dd, i) => {
      const o = sd.get(dd);
      assert.ok(o, "scores.json 沒有 " + dd);
      for (const [a, b] of [[x.top[i], o.bull], [x.bottom[i], o.bear]]) {
        assert.ok((a === null) === (b === null || b === undefined) && (a === null || Math.abs(a - b) <= 0.0051), dd + " " + a + " vs " + b);
        n++;
      }
    });
    assert.ok(n > 900);
  });
  t("真資料 series：溫度＝cdt 原值（四個市場的日、週）", () => {
    for (const k of ["TW", "SP", "NQ", "SOX"]) {
      assert.deepStrictEqual(x.temp[k].s.c, d.cdt[k].short.c); assert.deepStrictEqual(x.temp[k].s.dates, d.cdt[k].short.dates);
      assert.deepStrictEqual(x.temp[k].l.c, d.cdt[k].long.c);
    }
  });
  t("真資料 梯子：六階每段第一天＝直接從帳本 matrix.json 算（全量）", () => {
    const M = JSON.parse(fs.readFileSync(MATRIX, "utf8")).days, ds = M.map((z) => z.d);
    assert.deepStrictEqual(x.dates, ds, "swing_data 跟帳本日期不同（不是同一次 compose？）");
    for (const k of S.LADDER) {
      const raw = M.map((z) => (z.m[k] === null || z.m[k] === undefined ? "-" : z.m[k] ? "1" : "0")).join("");
      const want = [];
      for (let i = 0; i < raw.length; i++) if (raw[i] === "1" && (i === 0 || raw[i - 1] !== "1")) want.push(ds[i]);
      assert.ok(x.ladder[k], "series 沒有 " + k);
      assert.deepStrictEqual(O.runStarts(x.dates, x.ladder[k].s).map((r) => r.d), want, k);
    }
  });
} else console.log("     （真資料不在，略過真資料對帳）");

console.log(fails ? "\n" + fails + " 項失敗" : "\n全部通過");
process.exit(fails ? 1 : 0);
