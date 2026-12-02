// 抵扣價推演（lib/ta-critical.js，Yoda 12-02）。跑法：node tests/ta_critical.cjs（失敗 exit 1）
//  固定樣本 tests/fixtures/ta_critical_ref.json＝python 參考實作（demo 夾 ref.py＋gen_fixture_1202.py，跟 js 分開寫）算的：
//  ES=F 日K 400 根、2330 週K 300 根、NQ=F 4H 300 根 × 短／中／長均線組，抽幾天逐值比 k=1..20 的 U／D、a／b／第幾根／c／第幾根、
//  a 路徑（每根收在現價時三條 SMA 與網站狀態）、現在排列；整段回看統計（每次都算 ev／不重複計 nd／全部日子 base）整組比。另加邊界。
const fs = require("fs"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const { transformSync } = require(path.join(ROOT, "node_modules", "next", "dist", "build", "swc"));
const Mod = require("module");
const m = new Mod(path.join(ROOT, "lib", "ta-critical.js")); m.filename = m.id;
m._compile(transformSync(fs.readFileSync(m.id, "utf8"), { jsc: { parser: { syntax: "ecmascript" }, target: "es2020" }, module: { type: "commonjs" } }).code, m.id);
const { crit, dedAt, alignAt, lookback, crText, pathTxt } = m.exports;
let fails = 0;
function t(name, fn) { try { fn(); console.log("ok  ", name); } catch (e) { fails++; console.log("FAIL", name, "→", e && e.message); } }

const FX = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "ta_critical_ref.json"), "utf8"));
const close = (a, b) => (a == null || b == null ? a == null && b == null : Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b), 1e-300));

t("U／D（k=1..20）、a／b／第幾根／c／第幾根、a 路徑三條 SMA 與狀態、現在排列：跟 python 參考逐值一致", () => {
  let n = 0, bad = 0, nulls = 0, nb = 0, nc = 0;
  const cmp = (v, w, tag) => { n++; if (v == null && w == null) nulls++; if (!close(v, w)) { bad++; if (bad <= 3) console.log("  mismatch", tag, v, w); } };
  for (const s of FX.series) for (const c of s.cases) for (const d of c.days) {
    const r = crit(s.c, d.t, c.ns), tag = s.sym + " " + s.tf + " " + c.ns.join("/") + " t=" + d.t;
    assert.ok(r, tag);
    assert.strictEqual(r.ks.length, 20);
    assert.deepStrictEqual(alignAt(s.c, d.t, c.ns), d.now, "現在排列 " + tag);
    assert.deepStrictEqual([r.now, r.now1, r.now2], d.now);
    r.ks.forEach((q, z) => { cmp(q.U, d.ud[z][0], tag + " U k=" + q.k); cmp(q.D, d.ud[z][1], tag + " D k=" + q.k); });
    const [a, b, bk, cc, ck] = d.abc;
    cmp(r.close, a, tag + " a"); cmp(r.b, b, tag + " b"); cmp(r.c, cc, tag + " c");
    assert.strictEqual(r.bk, bk, "b 第幾根 " + tag); assert.strictEqual(r.ck, ck, "c 第幾根 " + tag);
    if (b != null) nb++; if (cc != null) nc++;
    assert.strictEqual(r.path.length, 20);
    r.path.forEach((p, z) => { p.ma.forEach((v, j) => cmp(v, d.path[z][0][j], tag + " path k=" + p.k)); assert.deepStrictEqual(p.al, d.path[z][1], "a 路徑狀態 " + tag + " k=" + p.k); });
  }
  assert.strictEqual(bad, 0, bad + " 個值不一致");
  assert.ok(n > 9000 && nulls > 0 && nb > 0 && nc > 0, "比對 " + n + " 個值（含 " + nulls + " 個都算不出；有 b " + nb + "、有 c " + nc + "）");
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

t("一致性：每根都收在現價時，第 k 根多頭排列 ⇔ 現價 > U(k)、空頭排列 ⇔ 現價 < D(k)；b、c 一定出現在 k < 短均線週期", () => {
  let steps = 0;
  for (const s of FX.series) for (const c of s.cases) for (const d of c.days) {
    const r = crit(s.c, d.t, c.ns), a = r.close;
    r.ks.forEach((q, z) => {
      steps++;
      assert.strictEqual(r.path[z].al[0] === 1, q.U != null && a > q.U, "多頭 " + c.ns + " t=" + d.t + " k=" + q.k);
      assert.strictEqual(r.path[z].al[0] === -1, q.D != null && a < q.D, "空頭 " + c.ns + " t=" + d.t + " k=" + q.k);
    });
    if (r.bk != null) assert.ok(r.bk < c.ns[0]); if (r.ck != null) assert.ok(r.ck < c.ns[0]);
    assert.ok(r.path[19].ma.every((v) => close(v, a)) || c.ns[2] > 20, "第 20 根三條 SMA 都等於現價（長均線 ≤ 20 時）");
  }
  assert.ok(steps > 1000, steps + " 步");
});

t("dedAt：第 k 根之後下一根要扣掉的那根＝t+k+1−N（k=0＝今天的抵扣 K）", () => {
  const C = FX.series[0].c, r = crit(C, C.length - 1, [5, 10, 20]), t0 = C.length - 1;
  assert.deepStrictEqual(dedAt(r, 0).map((x) => x.i), [5, 10, 20].map((N) => t0 + 1 - N));
  assert.deepStrictEqual(dedAt(r, 10).map((x) => x.i), [5, 10, 20].map((N) => t0 + 11 - N));
  assert.deepStrictEqual(dedAt(r, 20).map((x) => x.N), [5, 10, 20]);
});

t("邊界：t 不到長均線週期回 null；短組第 s 根起 U／D 都算不出；b ≤ 任何 U、c ≥ 任何 D", () => {
  const C = FX.series[0].c;
  assert.strictEqual(crit(C, 19, [5, 10, 20]), null);
  assert.strictEqual(crit(C, C.length, [5, 10, 20]), null);
  assert.ok(crit(C, 20, [5, 10, 20]));
  const r = crit(C, C.length - 1, [5, 10, 20]);
  assert.deepStrictEqual(r.ks.map((q) => q.k), Array.from({ length: 20 }, (_, i) => i + 1));
  assert.ok(r.ks.slice(4).every((q) => q.U == null && q.D == null && q.Uw && q.Dw));
  assert.ok(r.ks.every((q) => q.U == null || r.b <= q.U * (1 + 1e-9)) && r.ks.every((q) => q.D == null || r.c >= q.D * (1 - 1e-9)));
  assert.strictEqual(crit(C, C.length - 1, [5, 10, 20], 5).ks.length, 5, "H 可調");
});

t("邊界：價格往下跌到 0 附近時空方要收負價 → c＝null、why＝neg；不改輸入", () => {
  const C = Array.from({ length: 30 }, (_, i) => 100 - i * 3.3), c0 = C.slice();
  const r = crit(C, 29, [5, 10, 20]);
  assert.deepStrictEqual(C, c0);
  assert.ok(r.ks.every((q) => q.D == null || q.D > 0), "空方價位一定 > 0");
  const lo = Array.from({ length: 30 }, (_, i) => (i < 25 ? 1 : 1000));   // 最近五根很高 → 空頭排列要收負價
  const r2 = crit(lo, 29, [5, 10, 20]);
  assert.strictEqual(r2.ks[0].D, null); assert.strictEqual(r2.ks[0].Dw.type, "neg");
  assert.strictEqual(r2.c, null); assert.strictEqual(r2.ck, null);
});

t("摘要白話 crText：一律高於／低於；b 進位、c 捨去；現在已是排列寫仍是／維持；現價本身會觸發時 b／c 列跟 a 列一致；第 20 根疊在現價上走平", () => {
  const fmt = (x) => Number(x).toLocaleString("en-US", { maximumFractionDigits: 2 });
  let n = 0;
  for (const s of FX.series) for (const c of s.cases) for (const d of c.days) {
    const r = crit(s.c, d.t, c.ns), x = crText(r, "天", fmt), hit = r.path.find((q) => q.al[0] !== 0); n++;
    assert.ok(!/以上|以下|負價/.test(x.a + x.b + x.c));
    if (r.b != null) assert.ok(x.bv >= r.b - 1e-9 && x.bv - r.b < 0.01 + 1e-9 && x.b.includes(fmt(x.bv)));
    if (r.c != null) assert.ok(x.cv <= r.c + 1e-9 && r.c - x.cv < 0.01 + 1e-9 && x.c.includes(fmt(x.cv)));
    if (r.now === 1) assert.ok(x.a.startsWith("現在已是多頭排列") && (r.b == null || x.b.includes("仍是多頭排列")));
    if (r.now === -1) assert.ok(x.a.startsWith("現在已是空頭排列") && (r.c == null || x.c.includes("仍是空頭排列")));
    if (r.now === 0) {
      assert.strictEqual(x.b.includes("現價已高於"), !!(hit && hit.al[0] === 1 && r.b != null));
      assert.strictEqual(x.c.includes("現價已低於"), !!(hit && hit.al[0] === -1 && r.c != null));
    }
    if (c.ns[2] <= 20) assert.strictEqual(pathTxt(r, 20), "三條均線疊在現價上、都走平");
  }
  const lo = Array.from({ length: 30 }, (_, i) => (i < 25 ? 1 : 1000)), x2 = crText(crit(lo, 29, [5, 10, 20]), "天", fmt);
  assert.strictEqual(x2.c, "20 天內不會變空頭排列");
  assert.ok(n >= 90);
});

console.log(fails ? "FAILED " + fails : "all passed");
process.exit(fails ? 1 : 0);
