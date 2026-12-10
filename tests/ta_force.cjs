// 多空力道（lib/ta-force.js，12-10）。跑法：node tests/ta_force.cjs（失敗 exit 1）
//  移植 A4 報告的 force_test.js：不變量 check()、真實 K（tests/fixtures/ta_analyze_bars.json 五檔×四週期）無前視（只給前 i+1 根算出來的第 i 根＝全量）、
//  七條件每條一正一負的手造案例；另驗網站轉接 forceLevels（引擎 sr_levels → {side, price}）與浮框 forceTip。
const fs = require("fs"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const { transformSync } = require(path.join(ROOT, "node_modules", "next", "dist", "build", "swc"));
const Mod = require("module");
const m = new Mod(path.join(ROOT, "lib", "ta-force.js")); m.filename = m.id;
m._compile(transformSync(fs.readFileSync(m.id, "utf8"), { jsc: { parser: { syntax: "ecmascript" }, target: "es2020" }, module: { type: "commonjs" } }).code, m.id);
const { forceScore, forceLevels, forceTip, FORCE_CFG, FORCE_TITLE, FORCE_NOTE } = m.exports;
const fm = new Mod(path.join(ROOT, "lib", "ta-fmt.js")); fm.filename = fm.id;
fm._compile(transformSync(fs.readFileSync(fm.id, "utf8"), { jsc: { parser: { syntax: "ecmascript" }, target: "es2020" }, module: { type: "commonjs" } }).code, fm.id);
const pxBy = (ref) => (x) => fm.exports.fmtPx(x, ref);   // 同 page.jsx pxBy（現價 ≥1000 寫整數、其他 2 位）
let fails = 0;
function t(name, fn) { try { fn(); console.log("ok  ", name); } catch (e) { fails++; console.log("FAIL", name, "→", e && e.message); } }

function check(res, bars, label) {
  assert.strictEqual(res.length, bars.length, label + " length");
  res.forEach((r, i) => {
    let s = 0; const seen = {};
    r.hits.forEach((h) => {
      assert.ok(h.dir === 1 || h.dir === -1, label + " dir@" + i);
      assert.ok(!seen[h.k], label + " dup " + h.k + "@" + i); seen[h.k] = 1;
      assert.ok(typeof h.t === "string" && h.t.length <= 20 && !/NaN|Infinity/.test(h.t), label + " t@" + i + " " + h.t);
      s += h.dir;
    });
    assert.ok(Number.isInteger(r.v) && r.v >= -7 && r.v <= 7, label + " range@" + i);
    assert.strictEqual(r.v, s, label + " sum@" + i);
  });
}

const AN = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "ta_analyze_bars.json"), "utf8")).cases;
t("真實 K（五檔：期貨 4H、指數 1H／日、ETF 週、個股日）：不變量＋無前視；撐壓用最後收盤 ±3% 各一條（同引擎每側一條）", () => {
  let nb = 0, nl = 0; const ks = {};
  for (const [id, c] of Object.entries(AN)) {
    const bars = c.bars.map(([t0, o, h, l, cc, v]) => ({ t: t0, o, h, l, c: cc, v }));
    const lc = bars[bars.length - 1].c;
    const lv = forceLevels({ support: [{ price: lc * 0.97 }], resistance: [{ price: lc * 1.03 }] }, pxBy(lc));
    const res = forceScore(bars, lv);
    check(res, bars, id);
    for (let i = 0; i < bars.length; i++) assert.deepStrictEqual(forceScore(bars.slice(0, i + 1), lv)[i], res[i], id + " lookahead@" + i);
    res.forEach((r) => r.hits.forEach((h) => { ks[h.k] = 1; }));
    nb += bars.length; nl += res.filter((r) => r.v !== 0).length;
  }
  assert.ok(nb === 2000 && nl > 1000, "K 數 " + nb + "、非 0 的 " + nl);
  assert.deepStrictEqual(Object.keys(ks).sort(), ["價量", "型態", "多次測試", "支撐壓力互換", "波段高低點", "站上/跌破均線", "長紅/長黑"].sort(), "七條件真實資料都有命中過：" + Object.keys(ks));
});

// ---- 手造小樣本：每條一正一負（force_test.js 原樣） ----
function B(o, h, l, c, v) { return { t: "", o, h, l, c, v }; }
function flat(n, o, c) { const a = []; for (let i = 0; i < n; i++) a.push(B(o, 102, 98, c, 100)); return a; }
function hitOf(bars, levels, k) {
  const r = forceScore(bars, levels || []); check(r, bars, "unit " + k);
  const h = r[r.length - 1].hits.filter((x) => x.k === k);
  return h.length ? h[0].dir : 0;
}
const T = [
  ["價量", flat(25, 100, 100).concat([B(100, 102, 99, 101, 150)]), null, 1],
  ["價量", flat(25, 100, 100).concat([B(100, 101, 98, 99, 150)]), null, -1],
  ["價量", flat(25, 100, 100).concat([B(100, 102, 99, 101, 110)]), null, 0],   // 量不夠
  ["價量", flat(25, 100, 100).concat([B(100, 102, 99, 101, 0)]), null, 0],     // 沒量
  ["價量", flat(25, 100, 100).map((x) => ({ ...x, v: null })).concat([B(100, 102, 99, 101, 150)]), null, 0],   // 前面缺量（^SOX）→ 均量不算
  ["站上/跌破均線", flat(19, 100, 100).concat([B(100, 111, 99, 110, 100)]), null, 1],
  ["站上/跌破均線", flat(19, 100, 100).concat([B(100, 101, 89, 90, 100)]), null, -1],
  ["站上/跌破均線", flat(18, 100, 100).concat([B(100, 111, 99, 110, 100)]), null, 0], // 不足 20 根
  ["長紅/長黑", flat(20, 100, 101).concat([B(100, 102.5, 99.5, 102, 100)]), null, 1],
  ["長紅/長黑", flat(20, 100, 101).concat([B(101, 101.5, 98.5, 99, 100)]), null, -1],
  ["長紅/長黑", flat(20, 100, 101).concat([B(100, 102, 99, 101.4, 100)]), null, 0],
  ["型態", flat(10, 100, 100).concat([B(100, 103, 99, 102.5, 100)]), null, 1],
  ["型態", flat(10, 100, 100).concat([B(100, 101, 97, 97.5, 100)]), null, -1],
  ["多次測試", flat(3, 100, 100).concat([B(98, 98, 95.5, 97, 100)]), [{ side: "撐", price: "95～96" }], 1],
  ["多次測試", flat(3, 100, 100).concat([B(102, 104.2, 102, 103, 100)]), [{ side: "壓", price: "104～105" }], -1],
  ["多次測試", flat(3, 100, 100).concat([B(98, 98, 97, 97.5, 100)]), [{ side: "撐", price: "95～96" }], 0], // 沒碰到
  ["多次測試", flat(3, 100, 100).concat([B(98, 98, 95.5, 97, 100)]), [{ side: "現", price: "96" }], 0],     // 現 忽略
  ["支撐壓力互換", flat(3, 100, 100).concat([B(100, 102.5, 100, 102, 100)]), [{ side: "壓", price: "100.5～101" }], 1],
  ["支撐壓力互換", flat(3, 100, 100).concat([B(100, 100, 98, 98.5, 100)]), [{ side: "撐", price: "99～99.5" }], -1],
  ["支撐壓力互換", flat(3, 100, 100).concat([B(100, 102.5, 100, 102, 100)]), [{ side: "壓", price: "101" }], 1], // 單一價
  // 網站轉接：引擎 sr_levels 的數字價 → 單一價小區，規則同上
  ["支撐壓力互換", flat(3, 100, 100).concat([B(100, 102.5, 100, 102, 100)]), forceLevels({ resistance: [{ price: 101 }] }), 1],
  ["多次測試", flat(3, 100, 100).concat([B(98, 98, 95.5, 97, 100)]), forceLevels({ support: [{ price: 96 }] }), 1],
];
// 波段：index 3 高點 105／低點 95，index 6 確認，index 7 突破／跌破，index 8 不再算
function swing(dir) {
  return [100, 101, 102, 105, 102, 101, 100].map((h) => (dir > 0 ? B(99, h, 98, 99, 100) : B(101, 102, 200 - h, 101, 100)));
}
T.push(["波段高低點", swing(1).concat([B(100, 107, 99, 106, 100)]), null, 1]);
T.push(["波段高低點", swing(-1).concat([B(100, 101, 93, 94, 100)]), null, -1]);
T.push(["波段高低點", swing(1).concat([B(100, 107, 99, 106, 100), B(106, 108, 105, 107, 100)]), null, 0]); // 只算突破那根
T.push(["波段高低點", swing(1).slice(0, 6).concat([B(100, 107, 99, 106, 100)]), null, 0]);                 // 未確認（右邊只 2 根）不算
T.forEach((c, i) => t("手造 #" + i + " " + c[0] + " → " + c[3], () => assert.strictEqual(hitOf(c[1], c[2], c[0]), c[3])));

t("FORCE_CFG 常數＝參考版", () => assert.deepStrictEqual(FORCE_CFG, { VOL_LOOKBACK: 20, VOL_MULT: 1.2, VOL_MIN_VALID: 10, MA_LEN: 20, BODY_LOOKBACK: 20, BODY_MULT: 1.5, BOX_LOOKBACK: 10, TOUCH_TOL: 0.003, ZONE_PAD: 0.0005, PIVOT_SIDE: 3 }));
t("forceLevels：引擎每側最多一條；缺欄位／非數字丟掉；沒資料＝[]", () => {
  assert.deepStrictEqual(forceLevels({ support: [{ price: 27012.5, kind: "x" }], resistance: [{ price: 28000 }] }), [{ side: "撐", price: "27012.5" }, { side: "壓", price: "28000" }]);
  assert.deepStrictEqual(forceLevels({ support: [null, { price: null }, { price: "x" }] }), []);
  assert.deepStrictEqual(forceLevels({ support: [{ price: 27012.4 }], resistance: [{ price: 152.456 }] }, pxBy(27000)), [{ side: "撐", price: "27,012" }, { side: "壓", price: "152" }]);
  assert.deepStrictEqual(forceLevels({ resistance: [{ price: 152.456 }] }, pxBy(150)), [{ side: "壓", price: "152.46" }]);
  assert.deepStrictEqual(forceLevels(null), []);
  assert.deepStrictEqual(forceLevels(undefined), []);
});
t("forceTip：標題寫時間＋力道（＋／−）、未收標「還沒收」；每條 ✓多／✓空＋條件名（/ 換全形）；沒命中寫一句", () => {
  const q = { v: -1, hits: [{ k: "站上/跌破均線", dir: -1, t: "跌破 20 均 100" }, { k: "型態", dir: 1, t: "突破 10 根高 99" }, { k: "價量", dir: -1, t: "量 1.5 倍下跌" }] };
  const a = forceTip(q, "2026-12-09 13:00:00", true);
  assert.strictEqual(a.title, "2026-12-09 13:00（還沒收）｜多空力道 −1");
  assert.strictEqual(a.cls, "fc");
  assert.deepStrictEqual(a.rows, [["✓空", "站上／跌破均線：跌破 20 均 100"], ["✓多", "型態：突破 10 根高 99"], ["✓空", "價量：量 1.5 倍下跌"]]);
  assert.strictEqual(forceTip({ v: 2, hits: [] }, "2026-12-09", false).title, "2026-12-09｜多空力道 +2");
  assert.deepStrictEqual(forceTip({ v: 0, hits: [] }, "2026-12-09", false).rows, [["—", "七個條件這根都沒成立"]]);
});
t("圖上字：標題照 Yoda 原字；圖說講明撐壓是現在的價位回頭對照", () => {
  assert.strictEqual(FORCE_TITLE, "多空力道（七條件：多方成立幾條 − 空方成立幾條）");
  assert.ok(FORCE_NOTE.includes("多次測試") && FORCE_NOTE.includes("回頭對照"));
});

if (fails) { console.log("\n" + fails + " failed"); process.exit(1); }
console.log("\nall passed");
