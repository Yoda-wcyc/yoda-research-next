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
const { crit, dedAt, alignAt, lookback, crText, pathTxt, crScen, crShow, simPath, lerpPts, crStart, pxUp, pxDn, wigPath } = m.exports;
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

t("播放三情境（a 現價／b／c）：每一根三條 SMA 與狀態＝把 X 接在後面直接算（0 差異）；a＝crit 的 a 路徑；多頭排列 ⇔ X > U(k)、空頭 ⇔ X < D(k)；b／c 在摘要寫的那根第一次成排列", () => {
  let n = 0, hb = 0, hc = 0;
  for (const s of FX.series) for (const c of s.cases) for (const d of c.days) {
    const r = crit(s.c, d.t, c.ns), tag = s.sym + " " + s.tf + " " + c.ns.join("/") + " t=" + d.t;
    assert.deepStrictEqual(crScen(r, "a").path, r.path, "a 情境＝a 路徑 " + tag);
    assert.strictEqual(crScen(r, "b") == null, r.b == null); assert.strictEqual(crScen(r, "c") == null, r.c == null);
    for (const sc of ["a", "b", "c"]) {
      const q = crScen(r, sc);
      if (!q) continue;
      const X = sc === "a" ? r.close : crShow(r, sc === "b" ? 1 : -1).v, Cx = s.c.slice(0, d.t + 1).concat(Array(20).fill(X));
      assert.strictEqual(q.close, X); assert.strictEqual(q.path.length, 20); assert.strictEqual(q.S, r.S);
      q.path.forEach((p, z) => {
        const i = d.t + p.k;
        c.ns.forEach((N, j) => { let x = 0; for (let y = i - N + 1; y <= i; y++) x += Cx[y]; n++; assert.strictEqual(p.ma[j], x / N, tag + " " + sc + " k=" + p.k); });
        assert.deepStrictEqual(p.al, alignAt(Cx, i, c.ns), tag + " " + sc + " 狀態 k=" + p.k);
        const U = r.ks[z].U, D = r.ks[z].D;
        assert.strictEqual(p.al[0] === 1, U != null && X > U, tag + " " + sc + " 多頭 k=" + p.k);
        assert.strictEqual(p.al[0] === -1, D != null && X < D, tag + " " + sc + " 空頭 k=" + p.k);
      });
      if (sc !== "a") {   // 12-02 審查：不再跳過「顯示價＝門檻」；摘要寫的第幾根＝播放路徑上第一次成排列的那根
        const sg = sc === "b" ? 1 : -1, w = crShow(r, sg), k = q.path.findIndex((z) => z.al[0] === sg) + 1;
        assert.ok(k > 0 && k === w.k && (sg > 0 ? X > r.b && X <= pxUp(r.b) + 0.03 + 1e-9 : X < r.c && X >= pxDn(r.c) - 0.03 - 1e-9), tag + " " + sc + " 播放第 " + k + " 根成排列、摘要第 " + w.k + " 根");
        if (sg > 0) hb++; else hc++;
      }
      assert.ok(pathTxt(q, 1).length > 0);
    }
  }
  assert.ok(n > 9000 && hb > 0 && hc > 0, n + " 個值、b 成立 " + hb + "、c 成立 " + hc);
  assert.deepStrictEqual(simPath(FX.series[0].c, 100, [5, 10, 20], 1, 3).map((p) => p.k), [1, 2, 3]);
});

t("全 t 掃描（12-02 審查）：每個樣本、每一根 t，b／c 算得出 → 收在顯示價播放 20 根一定出現排列，第一次出現＝摘要寫的第幾根；顯示價嚴格在門檻外、最多多兩檔", () => {
  const fmt = (x) => Number(x).toLocaleString("en-US", { maximumFractionDigits: 2 });
  let n = 0, eq = 0, early = 0;
  for (const s of FX.series) for (const c of s.cases) for (let tt = c.ns[2]; tt < s.c.length; tt++) {
    const r = crit(s.c, tt, c.ns), x = crText(r, "天", fmt), tag = s.sym + " " + s.tf + " " + c.ns.join("/") + " t=" + tt;
    for (const sg of [1, -1]) {
      const th = sg > 0 ? r.b : r.c;
      if (th == null) { assert.strictEqual(crScen(r, sg > 0 ? "b" : "c"), null, tag); continue; }
      const q = crScen(r, sg > 0 ? "b" : "c"), k = q.path.findIndex((z) => z.al[0] === sg) + 1, w = crShow(r, sg), v0 = sg > 0 ? pxUp(th) : pxDn(th);
      n++; if (q.close !== v0) eq++; if (k !== (sg > 0 ? r.bk : r.ck)) early++;
      assert.ok(k > 0, tag + " " + sg + " 播放 20 根都沒成排列（顯示價 " + q.close + "、門檻 " + th + "）");
      assert.ok(w.k === k && q.close === w.v && (sg > 0 ? x.bv : x.cv) === w.v, tag + " 摘要／播放同一個價與同一根");
      assert.ok((sg > 0 ? x.b : x.c).includes("第 " + k + " 天"), tag + " 摘要寫第 " + k + " 天：" + (sg > 0 ? x.b : x.c));
      assert.ok(sg * (q.close - th) > 0 && Math.abs(q.close - v0) <= 0.02 + 1e-9, tag + " 顯示價嚴格在門檻外");
    }
  }
  console.log("  掃 " + n + " 個 b／c；顯示價多加一檔 " + eq + " 個；摘要根數比數學最早根晚／早（收在顯示價那條路徑） " + early + " 個");
  assert.ok(n > 2000 && eq > 0, n + "／" + eq);
});

t("內插 lerpPts：t=0／0.5／1 落在第 0 根、兩根中點、第 1 根；中段小數、超出範圍夾住", () => {
  const P = [[10, 100], [30, 80], [50, 120]];
  assert.deepStrictEqual(lerpPts(P, 0), [10, 100]);
  assert.deepStrictEqual(lerpPts(P, 0.5), [20, 90]);
  assert.deepStrictEqual(lerpPts(P, 1), [30, 80]);
  assert.deepStrictEqual(lerpPts(P, 1.25), [35, 90]);
  assert.deepStrictEqual(lerpPts(P, 2), [50, 120]);
  assert.deepStrictEqual(lerpPts(P, 9), [50, 120]); assert.deepStrictEqual(lerpPts(P, -1), [10, 100]);
  // 連續：每 1/60 根的位移都不超過相鄰兩根距離的 1/60（無跳格）
  for (let p = 0; p < 2; p += 1 / 60) { const u = lerpPts(P, p), v = lerpPts(P, p + 1 / 60); assert.ok(Math.hypot(v[0] - u[0], v[1] - u[1]) <= Math.hypot(20, 40) / 60 + 1e-9); }
});

t("情境鈕 crStart：換情境／同一顆再按都從第 0 根重播、run＋1；換 key 時 run 重算；減少動態直接到最後一根不播", () => {
  const s = { key: "K", sc: "a", k: 12, on: true, play: true, run: 3 };
  assert.deepStrictEqual(crStart(s, "K", "b", 20, false), { key: "K", sc: "b", k: 0, on: true, play: true, run: 4 });
  assert.deepStrictEqual(crStart({ ...s, k: 20, play: false }, "K", "a", 20, false), { key: "K", sc: "a", k: 0, on: true, play: true, run: 4 });
  assert.deepStrictEqual(crStart(s, "K2", "c", 20, false), { key: "K2", sc: "c", k: 0, on: true, play: true, run: 1 });
  assert.deepStrictEqual(crStart(s, "K", "c", 20, true), { key: "K", sc: "c", k: 20, on: true, play: false, run: 4 });
});

t("模擬價 wigPath（12-10 白色虛線）：第 0 根＝最後收完那根收盤、第 H 根＝情境價、同 seed 同形、幅度≈0.35×近 20 根平均漲跌、跟 量價分析.html 參考一致", () => {
  const s = FX.series[0], C = s.c, tt = C.length - 1, X = C[tt] * 1.02, H = 20;
  // 參考（reports/量價分析.html wigPath 原式，另抄一份比對）
  const ref = (seed) => {
    let h = 2166136261; for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
    const rnd = () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
    let d = 0, m = 0; for (let j = Math.max(1, tt - 19); j <= tt; j++) { d += Math.abs(C[j] - C[j - 1]); m++; }
    const amp = 0.35 * d / (m || 1), ns = [0]; let z = 0;
    for (let k = 1; k <= H; k++) { z = 0.55 * z + amp * (rnd() * 2 - 1); ns.push(z); }
    return { amp, w: ns.map((v, k) => (k ? X + v - ns[H] * k / H : C[tt])) };
  };
  const w = wigPath(C, tt, "ES=F|D|b", X, H, "2026-12-09");
  const { amp, w: rw } = ref("ES=F|D|b");
  assert.strictEqual(w.length, H + 1);
  assert.strictEqual(w[0], C[tt], "第 0 根＝最後收完那根收盤");
  assert.strictEqual(w[H], X, "第 H 根剛好＝情境價");
  w.forEach((v, k) => assert.ok(Math.abs(v - rw[k]) <= 1e-9 * Math.abs(X), "跟參考一致 k=" + k));
  assert.deepStrictEqual(wigPath(C.slice(), tt, "ES=F|D|b", X, H, "2026-12-09"), w, "同 seed 同資料＝同一條（決定性）");
  const dev = w.slice(1, H).map((v, k) => Math.abs(v - X));
  assert.ok(Math.max(...dev) > 0.2 * amp && Math.max(...dev) < 6 * amp, "有起伏、量級跟 amp 一樣：max " + Math.max(...dev) + " amp " + amp);
  const w2 = wigPath(C, tt, "ES=F|D|c", X, H, "2026-12-09");
  assert.ok(w2.some((v, k) => k > 0 && k < H && v !== w[k]), "換情境＝換 seed，起伏不同");
  const C3 = C.slice(); C3[tt] += 7;
  const w3 = wigPath(C3, tt, "ES=F|D|b", X, H, "2026-12-09");
  assert.strictEqual(w3[0], C3[tt], "最後那根收盤變了（即時 K 換進來）不吃舊快取");
});

console.log(fails ? "FAILED " + fails : "all passed");
process.exit(fails ? 1 : 0);
