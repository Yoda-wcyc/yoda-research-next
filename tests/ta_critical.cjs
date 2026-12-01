// 均線臨界點（lib/ta-critical.js，Yoda 12-01）。跑法：node tests/ta_critical.cjs（失敗 exit 1）
//  固定樣本 tests/fixtures/ta_critical_ref.json＝python 參考實作（demo 夾 ref.py，跟 js 分開寫）算的：
//  ES=F 日K 400 根、2330 週K 300 根、NQ=F 4H 300 根 × 短／中／長均線組，抽幾天逐值比三層門檻（U／D／U1／D1／X2／X2all）、
//  每根收在現價第幾根成立、現在排列；整段回看統計（每次都算 ev／不重複計 nd／全部日子 base）整組比。另加邊界。
const fs = require("fs"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const { transformSync } = require(path.join(ROOT, "node_modules", "next", "dist", "build", "swc"));
const Mod = require("module");
const m = new Mod(path.join(ROOT, "lib", "ta-critical.js")); m.filename = m.id;
m._compile(transformSync(fs.readFileSync(m.id, "utf8"), { jsc: { parser: { syntax: "ecmascript" }, target: "es2020" }, module: { type: "commonjs" } }).code, m.id);
const { crit, holdAt, alignAt, lookback } = m.exports;
let fails = 0;
function t(name, fn) { try { fn(); console.log("ok  ", name); } catch (e) { fails++; console.log("FAIL", name, "→", e && e.message); } }

const FX = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "ta_critical_ref.json"), "utf8"));
const close = (a, b) => (a == null || b == null ? a == null && b == null : Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b), 1e-300));
const HQ = ["u3", "d3", "u2", "d2", "u1", "d1"];

t("三層門檻、每根收在現價、現在排列：跟 python 參考逐值一致", () => {
  let n = 0, bad = 0, nulls = 0;
  for (const s of FX.series) for (const c of s.cases) for (const d of c.days) {
    const r = crit(s.c, d.t, c.ns);
    assert.ok(r, "t=" + d.t);
    assert.strictEqual(r.ks.length, d.ks.length);
    assert.deepStrictEqual(alignAt(s.c, d.t, c.ns), d.now, "現在排列 t=" + d.t);
    assert.strictEqual(r.now, d.now[0]);
    r.ks.forEach((q, z) => {
      const want = d.ks[z], got = [q.U, q.D, q.U1, q.D1, q.X2, q.X2all];
      got.forEach((v, j) => {
        n++;
        if (j === 5) { if (v !== want[j]) bad++; return; }
        if (v == null && want[j] == null) nulls++;
        if (!close(v, want[j])) { bad++; if (bad <= 3) console.log("  mismatch", c.ns.join("/"), d.t, q.k, j, v, want[j]); }
      });
    });
    const h = holdAt(r);
    assert.deepStrictEqual(HQ.map((k) => h[k]), d.hold, "每根收在現價 " + c.ns.join("/") + " t=" + d.t);
  }
  assert.strictEqual(bad, 0, bad + " 個值不一致");
  assert.ok(n > 3000 && nulls > 0, "比對 " + n + " 個值（含 " + nulls + " 個都算不出）");
});

t("回看統計（每次都算／不重複計／全部日子）：跟 python 參考整組一致；不重複計樣本 ≤ 每次都算", () => {
  let rows = 0, diff = 0;
  for (const s of FX.series) for (const c of s.cases) {
    const L = lookback(s.c, c.ns, [5, 10, 20]);
    for (const sg of ["1", "-1"]) L[sg].forEach((z, j) => {
      assert.deepStrictEqual(z, c.lb[sg][j], c.ns.join("/") + " " + sg + " H=" + z.H);
      assert.ok(z.nd[0] <= z.ev[0] && z.nd[1] <= z.ev[1] && z.nd[2] <= z.ev[2]);
      rows++; if (z.nd[0] !== z.ev[0]) diff++;
    });
  }
  assert.ok(rows === 48 && diff > 0, rows + " 列、兩版不同 " + diff + " 列");
});

t("邊界：ES 日K 短組最後一根，每根收在現價時第 9 根短＝中，不算「之下」（d2＝null）", () => {
  const C = FX.series[0].c, r = crit(C, C.length - 1, [5, 10, 20]);
  assert.strictEqual(holdAt(r).d2, null);
});

t("邊界：t 不到長均線週期回 null；holdAt(null)＝null；短組算到第 m−1 根、①只到第 s 根、③第 s 根起不可能（收盤＝短均線）", () => {
  const C = FX.series[0].c;
  assert.strictEqual(crit(C, 19, [5, 10, 20]), null);
  assert.strictEqual(crit(C, C.length, [5, 10, 20]), null);
  assert.ok(crit(C, 20, [5, 10, 20]));
  assert.strictEqual(holdAt(null), null);
  const r = crit(C, C.length - 1, [5, 10, 20]);
  assert.deepStrictEqual(r.ks.map((q) => q.k), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.ok(r.ks.slice(0, 5).every((q) => q.U1 != null && q.D1 != null) && r.ks.slice(5).every((q) => q.U1 == null && q.D1 == null));
  assert.ok(r.ks.slice(4).every((q) => q.U == null && q.D == null && q.Uw && q.Dw));
  assert.deepStrictEqual(r.ded.map((x) => [x.N, x.i, x.c]), [5, 10, 20].map((N) => [N, C.length - N, C[C.length - N]]), "抵扣 K＝下一根要扣掉的那根");
  // ①：第 1 根的上下緣＝三個抵扣價的最高／最低
  const dc = [5, 10, 20].map((N) => C[C.length - N]);
  assert.strictEqual(r.ks[0].U1, Math.max(...dc)); assert.strictEqual(r.ks[0].D1, Math.min(...dc));
});

t("邊界：價格往下跌到 0 附近時空方要收負價 → D＝null、why＝neg；不改輸入", () => {
  const C = Array.from({ length: 30 }, (_, i) => 100 - i * 3.3), c0 = C.slice();   // 一路跌：前幾根很高，抵扣價高
  const r = crit(C, 29, [5, 10, 20]);
  assert.deepStrictEqual(C, c0);
  assert.ok(r.ks.every((q) => q.D == null || q.D > 0), "空方臨界價一定 > 0");
  const lo = Array.from({ length: 30 }, (_, i) => (i < 25 ? 1 : 1000));   // 最近五根很高 → 空頭排列要收負價
  const q = crit(lo, 29, [5, 10, 20]).ks[0];
  assert.strictEqual(q.D, null); assert.strictEqual(q.Dw.type, "neg");
});

console.log(fails ? "FAILED " + fails : "all passed");
process.exit(fails ? 1 : 0);
