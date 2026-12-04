// 市場結構（SMC，12-04 Yoda）算法測試。跑法：node tests/ta_smc.cjs（失敗 exit 1）
//  1. lib/ta-smc.js 偵測跟 Python 參考實作（smc.py）0 差異：tests/fixtures/ta_smc_parity.json 五段（NQ 4H、2330 日K、加權指數日K 無量、NQ 4H 用 n=12、QQQ 日K 用 n=8）
//     浮點相對誤差 ≤1e-6，其餘（標籤、時間、狀態、索引、null）完全相等，鍵多一個少一個都算。
//  2. lib/ta-smc-scen.js 劇本：決定性、示意 K 的 OHLC 合法＋時間遞增、多轉空＝把 K 翻過來跑空轉多（鏡像）、算不出要有白話原因、每次 <300ms、
//     文字不出現禁用字／守門字串；規劃點＝條件第一次成立那根（測試裡另外寫一份條件，不呼叫劇本的掃描函式）。
//  3. FVG 只標價位：把偵測結果的 FVG 亂改，劇本輸出一模一樣（FVG 不是理由、條件或分數）。
const fs = require("fs"), path = require("path"), assert = require("assert"), Mod = require("module");
const ROOT = path.join(__dirname, "..");
const { transformSync } = require(path.join(ROOT, "node_modules", "next", "dist", "build", "swc"));
const OPTS = { jsc: { parser: { syntax: "ecmascript" }, target: "es2020" }, module: { type: "commonjs" } };
const load = (f) => {
  const m = new Mod(path.join(ROOT, "lib", f)); m.filename = m.id; m.paths = Mod._nodeModulePaths(ROOT);
  m._compile(transformSync(fs.readFileSync(m.id, "utf8"), OPTS).code, m.id); require.cache[m.id] = m; m.loaded = true; return m;
};
load("ta-scenario.js"); const smcMod = load("ta-smc.js"), SMC = smcMod.exports; let S = load("ta-smc-scen.js").exports;
const FX = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "ta_smc_parity.json"), "utf8")).cases;
const AN = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "ta_analyze_bars.json"), "utf8")).cases;
const toBars = (rows) => rows.map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v }));
let fails = 0;
function t(name, fn) { try { fn(); console.log("ok  ", name); } catch (e) { fails++; console.log("FAIL", name, "→", e && e.message); } }

// ---------- 1. 跟 Python 對帳 ----------
function diff(a, b, p, out) {
  if (out.length > 50) return;
  if (typeof a === "number" && typeof b === "number") {
    if (a !== b && Math.abs(a - b) > Math.max(1e-9, 1e-6 * Math.max(Math.abs(a), Math.abs(b)))) out.push(p + ": " + a + " vs " + b);
    return;
  }
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") { if (a !== b) out.push(p + ": " + JSON.stringify(a) + " vs " + JSON.stringify(b)); return; }
  if (Array.isArray(a) !== Array.isArray(b)) { out.push(p + ": 型別不同"); return; }
  if (Array.isArray(a)) {
    if (a.length !== b.length) out.push(p + ": 長度 " + a.length + " vs " + b.length);
    for (let i = 0; i < Math.min(a.length, b.length); i++) diff(a[i], b[i], p + "[" + i + "]", out);
    return;
  }
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!(k in a)) out.push(p + "." + k + ": JS 沒有");
    else if (!(k in b)) out.push(p + "." + k + ": Python 沒有");
    else diff(a[k], b[k], p ? p + "." + k : k, out);
  }
}
t("偵測跟 smc.py 0 差異（五段固定樣本，含 n=12、n=8、無量）", () => {
  for (const c of FX) {
    const r = SMC.smc(toBars(c.bars), { ext: c.ext }), js = Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith("_")));
    const out = []; diff(JSON.parse(JSON.stringify(js)), c.py, "", out);
    assert.strictEqual(out.length, 0, c.name + " 差異：" + out.slice(0, 5).join(" ｜ "));
  }
});
t("外部 n 照週期：日K 10、4H 10、週K 8、1H 12；內部 3", () => {
  assert.deepStrictEqual(SMC.SMC_EXT, { "1H": 12, "4H": 10, D: 10, W: 8 });
  assert.strictEqual(SMC.EXT, 10); assert.strictEqual(SMC.INT, 3);
  const b = toBars(AN.IDX_TWII_1H.bars), r = SMC.smc(b, { ext: 12, noInternal: true });
  assert.ok(r.swings.ext.length > 0, "1H 算得出外部高低點");
  for (const q of r.swings.ext) for (let j = Math.max(0, q.i - 12); j <= Math.min(b.length - 1, q.i + 12); j++)
    assert.ok(q.kind === "H" ? b[j].h <= b[q.i].h : b[j].l >= b[q.i].l, "左右各 12 根沒有更高／更低 @" + q.i);
});

// ---------- 2. 劇本 ----------
const SCEN_BAN = ["建議", "應該", "最佳", "推薦", "機率", "%的", "停利", "2R", "加碼", "出一半", "保本"];
const GUARD = ["空1", "多1", "五階段", "彈均", "彈線", "修均", "修線", "翻多", "翻空", "回升", "分界線", "CHoCH", "BOS", "FVG"];
const texts = (r) => [...r.names, ...r.nos.filter(Boolean), ...r.lv.flatMap((x) => [x.name, x.why]),
  ...r.list.filter(Boolean).flatMap((it) => [it.name, ...it.plan.flatMap((p) => [p.name, p.cond, p.note || ""]), ...it.steps.flatMap((s) => [s.name, s.cond]), ...it.lv.flatMap((x) => [x.name, x.why])])].join("\n");
const strip = (r) => JSON.stringify({ ...r, ms: 0 });
const flipBar = (K, dd) => (b) => ({ t: b.t, o: +(K - b.o).toFixed(dd), h: +(K - b.l).toFixed(dd), l: +(K - b.h).toFixed(dd), c: +(K - b.c).toFixed(dd), v: b.v });
const near = (a, b) => Math.abs(a - b) < 1e-6 * Math.max(1, Math.abs(a));
const ddOf = (r) => (String(r.tick).split(".")[1] || "").length;
// 樣本：五段固定樣本＋加權指數 1H（n=12）；每段最後一根＋往回每 40 根切一次（6 個切點）、兩個方向
const SAMPLES = FX.map((c) => ({ name: c.name, bars: toBars(c.bars), opt: { tf: c.tf, mkt: c.mkt, tz: c.tz, ext: c.ext } }))
  .concat([{ name: "TWII_1H_n12", bars: toBars(AN.IDX_TWII_1H.bars), opt: { tf: "1H", mkt: "idx", tz: "Asia/Taipei", ext: 12 } }]);
const RUNS = [];
for (const s of SAMPLES) for (let cut = 0; cut < 6; cut++) {
  const bars = s.bars.slice(0, s.bars.length - cut * 40);
  for (const dir of [1, -1]) RUNS.push({ tag: s.name + "@" + bars[bars.length - 1].t + " dir" + dir, bars, opt: { ...s.opt, dir }, r: S.smcScenarios(bars, { ...s.opt, dir }) });
}
const ITEMS = RUNS.flatMap((x) => x.r.list.map((it, si) => ({ ...x, it, si })).filter((z) => z.it));

// 條件另外寫一份（canonical＝空轉多；多轉空先把實際 K 翻過來）
function checkItem(win, it, si, dir, K, dd, ext, tag) {
  const conv = dir === 1 ? (b) => b : flipBar(K, dd), cp = (p) => (dir === 1 ? p : K - p);
  const X = win.map(conv).concat(it.sim.map(conv)), NA = win.length;
  const O = X.map((b) => b.o), H = X.map((b) => b.h), L = X.map((b) => b.l), C = X.map((b) => b.c);
  const det = SMC.smc(X, { lite: true, ext });
  const [ent, stop, ex] = it.plan, k = ent.k, st = cp(stop.level), tg = cp(ex.level);
  assert.ok(k >= NA, tag + " 進場在示意段內");
  assert.ok(near(C[k], cp(ent.p)), tag + " 進場價＝進場那根收盤");
  let first = null;
  for (let j = k + 1; j < X.length; j++) { assert.ok(!(C[j] < st), tag + " 出場前沒碰停損 @" + j); if (H[j] >= tg) { first = j; break; } }
  assert.strictEqual(first, ex.k, tag + " 出場＝第一根碰到對面流動性");
  assert.ok(H[k] < tg, tag + " 進場那根沒碰到出場");
  const sk = it.steps.map((x) => x.k);
  if (si === 0) {
    const [swK, chK] = sk, ch = det.breaks.ext.find((b) => b.i === chK);
    assert.ok(ch && ch.dir === "up" && ch.type === "CHoCH" && ch.disp.ok, tag + " 結構轉多＋有力的突破");
    assert.ok(det.liquidity.sweeps.some((x) => x.i === swK && x.side === "low" && near(x.level, st)), tag + " 掃低點＝停損價位");
    assert.ok(swK <= chK && swK >= chK - 30, tag + " 掃低點在結構轉多前 30 根內");
    const obHi = Math.max(cp(it.steps[2].p), cp(it.steps[2].p2)), obLo = Math.min(cp(it.steps[2].p), cp(it.steps[2].p2));
    const pred = (j) => L[j] <= obHi && C[j] > O[j] && C[j] >= obLo;
    assert.ok(pred(k), tag + " 進場那根：OB 內收紅");
    for (let j = chK + 1; j < k; j++) assert.ok(!pred(j), tag + " 進場前沒有更早成立的 @" + j);
  } else if (si === 1) {
    const [chK, ogK] = sk, og = L[ogK], ch = det.breaks.ext.find((b) => b.i === chK);
    assert.ok(near(og, st), tag + " 推進起點＝停損");
    assert.ok(ch && ch.dir === "up" && ch.type === "CHoCH", tag + " 結構轉多");
    let top = -Infinity; for (let j = ogK; j <= chK; j++) top = Math.max(top, H[j]);
    let j0 = null, entK = null;
    for (let j = chK + 1; j < X.length; j++) {
      top = Math.max(top, H[j]); const eq = (og + top) / 2;
      if (j0 == null) { if (C[j] < eq) j0 = j; continue; }
      if (C[j] > eq) { entK = j; break; }
    }
    assert.strictEqual(entK, k, tag + " 進場＝進折價區後第一根收盤站回 50%");
  } else {
    const [bsK, hlK] = sk, hl = L[hlK], bs = det.breaks.ext.find((b) => b.i === bsK);
    assert.ok(near(hl, st), tag + " HL＝停損");
    assert.ok(bs && bs.dir === "up" && bs.type === "BOS", tag + " 結構延續");
    const lim = hl + 0.5 * SMC.atr14(H, L, C)[bsK];
    let r = null, entK = null;
    for (let j = bsK + 1; j < X.length; j++) {
      if (r == null) { if (L[j] <= lim) r = j; continue; }
      if (C[j] > H[r]) { entK = j; break; }
      if (L[j] <= L[r]) r = j;
    }
    assert.strictEqual(entK, k, tag + " 進場＝回測後第一根收盤站上回測那根高點");
  }
}

t("劇本：三條都有算得出的樣本（覆蓋檢查）", () => {
  for (const si of [0, 1, 2]) assert.ok(ITEMS.some((z) => z.si === si), "①②③"[si] + " 沒有算得出的樣本");
  console.log("     樣本", RUNS.length, "次；算得出", ITEMS.length, "條、算不出", RUNS.length * 3 - ITEMS.length, "條");
});
t("劇本：決定性（同一份 K 跑兩次一模一樣）、每次 <300ms", () => {
  for (const x of RUNS) {
    assert.strictEqual(strip(x.r), strip(S.smcScenarios(x.bars, x.opt)), x.tag + " 決定性");
    assert.ok(x.r.ms < 300, x.tag + " 效能 " + x.r.ms.toFixed(0) + "ms");
  }
});
t("劇本：示意 K 的 OHLC 合法、時間接在最後一根之後遞增；算不出要有白話原因、算得出 nos＝null", () => {
  for (const x of RUNS) x.r.list.forEach((it, si) => {
    const tag = x.tag + " " + "①②③"[si];
    if (!it) { assert.ok(typeof x.r.nos[si] === "string" && x.r.nos[si].length >= 6, tag + " 原因句"); return; }
    assert.strictEqual(x.r.nos[si], null, tag);
    const win = x.bars.slice(-S.WIN);
    let prevT = win[win.length - 1].t;
    for (const b of it.sim) {
      assert.ok(b.l <= Math.min(b.o, b.c) && Math.max(b.o, b.c) <= b.h, tag + " OHLC " + b.t);
      assert.ok(String(b.t) > String(prevT), tag + " 時間遞增 " + b.t);
      prevT = b.t;
    }
  });
});
t("劇本：規劃點＝條件第一次成立那根（進場、停損、出場、①掃低點＋結構轉多＋OB、②50%、③回測）", () => {
  for (const z of ITEMS) checkItem(z.bars.slice(-S.WIN), z.it, z.si, z.opt.dir, z.r.K, ddOf(z.r), z.opt.ext, z.tag + " " + "①②③"[z.si]);
});
t("劇本：多轉空＝把 K 翻過來跑空轉多（鏡像）", () => {
  for (const x of RUNS.filter((q) => q.opt.dir === -1)) {
    const rm = x.r, win = x.bars.slice(-S.WIN), rf = S.smcScenarios(win.map(flipBar(rm.K, ddOf(rm))), { ...x.opt, dir: 1 });
    rm.list.forEach((it, si) => {
      const jt = rf.list[si], tag = x.tag + " 鏡像" + "①②③"[si];
      assert.strictEqual(!!it, !!jt, tag + " 算得出／算不出一致");
      if (!it) return;
      assert.ok(it.seed === jt.seed && it.sim.length === jt.sim.length, tag + " 種子、根數");
      it.sim.forEach((b, q) => { const c = jt.sim[q]; assert.ok(near(b.o, rm.K - c.o) && near(b.h, rm.K - c.l) && near(b.l, rm.K - c.h) && near(b.c, rm.K - c.c) && b.t === c.t, tag + " 示意 K " + q); });
      it.plan.forEach((p, q) => assert.ok(p.k === jt.plan[q].k && Math.abs(p.level - (rm.K - jt.plan[q].level)) <= rm.tick + 1e-9, tag + " 點位 " + p.kind));
    });
  }
});
t("劇本：文字不出現禁用字、守門字串（含 CHoCH／BOS／FVG；結構轉多≠翻多）", () => {
  for (const x of RUNS) { const tx = texts(x.r); for (const w of [...SCEN_BAN, ...GUARD]) assert.ok(!tx.includes(w), x.tag + " 「" + w + "」"); }
  const src = fs.readFileSync(path.join(ROOT, "lib", "ta-smc-scen.js"), "utf8").replace(/\/\/.*$/gm, "");
  for (const w of SCEN_BAN) assert.ok(!src.includes(w), "程式字串「" + w + "」");
});
t("劇本：名稱照 SPEC §2", () => {
  const up = RUNS.find((x) => x.opt.dir === 1).r, dn = RUNS.find((x) => x.opt.dir === -1).r;
  assert.deepStrictEqual(up.names, ["掃低點後結構轉多，回測 OB", "結構轉多後回到折價區", "結構延續，回測 HL"]);
  assert.deepStrictEqual(dn.names, ["掃高點後結構轉空，回測 OB", "結構轉空後回到溢價區", "結構延續，回測 LH"]);
});

// ---------- 3. FVG 不影響劇本 ----------
t("FVG 只標價位：把偵測結果的 FVG 亂改（加假的、改區間、清掉），劇本輸出一模一樣", () => {
  const real = SMC.smc, sid = smcMod.id, keep = require.cache[sid];
  const fake = new Mod(sid); fake.filename = sid; fake.loaded = true;
  let hit = 0;
  fake.exports = { ...SMC, __esModule: true, smc: (bars, opt) => {
    hit++; const r = real(bars, opt), b = bars[bars.length - 1];
    const junk = (side, i) => ({ side, i, t: bars[i].t, lo: b.l * 0.97, hi: b.h * 1.03, mid: (b.l + b.h) / 2, status: "未回補", part_t: null });
    r.fvgs = [junk("bull", bars.length - 3), junk("bear", bars.length - 5)]; r.fvgAll = r.fvgs.slice();
    return r;
  } };
  require.cache[sid] = fake;
  let S2;
  try { S2 = load("ta-smc-scen.js").exports; } finally { require.cache[sid] = keep; }
  let n = 0;
  for (const x of RUNS) { assert.strictEqual(strip(S2.smcScenarios(x.bars, x.opt)), strip(x.r), x.tag); n++; }
  assert.ok(n > 50 && hit > n, "假的偵測有被劇本用到 " + hit);
  S = load("ta-smc-scen.js").exports;   // 換回正常的
});

console.log(fails ? "FAILED " + fails : "all passed");
process.exit(fails ? 1 : 0);
