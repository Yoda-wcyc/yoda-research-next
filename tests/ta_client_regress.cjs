// /ta 登入後「Application error」回歸測試（2026-11-10）。跑法：node tests/ta_client_regress.cjs（失敗 exit 1）
//  1. public/sw.js：頁面一律先走網路（舊版先拿快取 → 舊頁面程式配新引擎資料 → overlays.gaps.forEach 崩潰）；
//     /_next/、/api/ 不經手；升版會清掉 yoda-v2 並重載開著的分頁。
//     navigate 不能放在 activate 的 waitUntil 裡（真瀏覽器的導覽要等 SW activated → 互等 5 分鐘），測試裡 navigate 故意永不完成。
//  1b. components/PwaRegister.jsx：controllerchange 重載一次（原本沒 controller 不重載；30 秒內不重複）。
//  2. app/ta/page.jsx：最近查過的 s／n 是物件時要收成字串（否則 React #31 整頁崩潰）；Boundary 出錯只顯示那一塊的錯誤摘要；
//     chart.bars 不是陣列也不崩（標題列在 Boundary 外面算）。
//  3. 訊號篩選（11-10）：全部／只看多方／只看空方只篩顯示（記號、線、清單、統計），統計＝子集重算；localStorage 壞值回「全部」。
//  4. 期貨／費半（11-10）：市場標籤、換月標籤（rolls 缺、壞值都不崩）、沒有成交量（has_volume=false 或量全 null）→ 量柱、③ 前五大量、
//     規則面板寫「此標的沒有成交量」、量的條件不套用（不改面板存的參數）；lib/ta-live.js 代號格式（期貨、^SOX、中文別名）與額度鍵。
//  5. 台指期／費半期（11-10，期交所）：市場標籤「台灣期貨・TAIFEX」、symbol.tfs → 1H／4H 停用＋「期交所只有日資料」、
//     期交所讀不到的註記、費半期「^SOX 是指數版」；欄位缺／壞值不崩；代號 TXF1!／TX／台指期／SXF1!／費半期 收得進來。
const fs = require("fs"), path = require("path"), vm = require("vm"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
let fails = 0;
async function t(name, fn) { try { await fn(); console.log("ok  ", name); } catch (e) { fails++; console.log("FAIL", name, "→", e && e.message); } }

// ---------- 1. service worker ----------
function loadSW({ online = true, cached = {}, cacheNames = ["yoda-v2"] } = {}) {
  const L = {}, fetched = [], deleted = [], navigated = [];
  const store = { ...cached };
  const cache = { addAll: async () => {}, put: async (req, res) => { store[req.url] = res; } };
  const sb = {
    self: null, URL, Promise, console,
    caches: {
      open: async () => cache, keys: async () => cacheNames.concat("yoda-v3"),
      delete: async (k) => { deleted.push(k); return true; },
      match: async (req) => store[req.url],
    },
    fetch: async (req) => { fetched.push(req.url); if (!online) throw new TypeError("offline"); return { ok: true, body: "NET " + req.url, clone() { return this; } }; },
  };
  sb.self = {
    location: { origin: "https://site.test" },
    addEventListener: (k, fn) => { L[k] = fn; }, skipWaiting: async () => {},
    clients: { claim: async () => {}, matchAll: async () => [{ url: "https://site.test/ta", navigate: (u) => { navigated.push(u); return new Promise(() => {}); } }] },
  };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, "public", "sw.js"), "utf8"), sb);
  const fire = async (url, { method = "GET", mode = "navigate" } = {}) => {
    let p = null;
    L.fetch({ request: { url, method, mode }, respondWith: (x) => { p = x; } });
    return p ? await p : "BYPASS";
  };
  // waitUntil 的 promise 必須自己完成（navigate 永不完成也一樣），之後再讓 microtask 跑完看有沒有重載
  const activate = async () => {
    let p; L.activate({ waitUntil: (x) => { p = x; } });
    const r = await Promise.race([p.then(() => "done"), new Promise((ok) => setTimeout(() => ok("HANG"), 300))]);
    assert.strictEqual(r, "done", "activate 的 waitUntil 卡住（navigate 被包進去了？）");
    await new Promise((ok) => setTimeout(ok, 20));
  };
  return { fire, activate, fetched, deleted, navigated };
}
const OLD = { body: "OLD cached /ta (page-eed625…js)" };

(async () => {
  await t("sw：/ta 有舊快取也先走網路", async () => {
    const s = loadSW({ cached: { "https://site.test/ta": OLD } });
    const r = await s.fire("https://site.test/ta");
    assert.strictEqual(r.body, "NET https://site.test/ta");
  });
  await t("sw：斷線才退回快取", async () => {
    const s = loadSW({ online: false, cached: { "https://site.test/ta": OLD } });
    assert.strictEqual(await s.fire("https://site.test/ta"), OLD);
  });
  await t("sw：/_next/ 程式檔、/api/、POST、外站都不經手", async () => {
    const s = loadSW({ cached: { "https://site.test/_next/static/chunks/app/ta/page-eed625fafa8085b7.js": OLD } });
    assert.strictEqual(await s.fire("https://site.test/_next/static/chunks/app/ta/page-eed625fafa8085b7.js", { mode: "no-cors" }), "BYPASS");
    assert.strictEqual(await s.fire("https://site.test/api/ta-live", { method: "GET", mode: "cors" }), "BYPASS");
    assert.strictEqual(await s.fire("https://site.test/api/ta-live", { method: "POST", mode: "cors" }), "BYPASS");
    assert.strictEqual(await s.fire("https://translate.googleapis.com/x.js", { mode: "no-cors" }), "BYPASS");
  });
  await t("sw：升版清掉 yoda-v2 並重載開著的分頁", async () => {
    const s = loadSW();
    await s.activate();
    assert.deepStrictEqual(s.deleted, ["yoda-v2"]);
    assert.deepStrictEqual(s.navigated, ["https://site.test/ta"]);
  });
  await t("sw：全新安裝（沒有舊快取）不重載", async () => {
    const s = loadSW({ cacheNames: [] });
    await s.activate();
    assert.deepStrictEqual(s.navigated, []);
  });

  // ---------- 1b. PwaRegister.jsx ----------
  const { transformSync: swc } = require(path.join(ROOT, "node_modules", "next", "dist", "build", "swc"));
  const swcOpts = { jsc: { parser: { syntax: "ecmascript", jsx: true }, transform: { react: { runtime: "classic" } }, target: "es2020" }, module: { type: "commonjs" } };
  const pwaCode = swc(fs.readFileSync(path.join(ROOT, "components", "PwaRegister.jsx"), "utf8"), swcOpts).code;
  function runPwa({ controller, ss = {}, now = 1e12 }) {
    const L = {}, out = { reloads: 0, registered: 0, L };
    const sb = {
      exports: {}, Date: { now: () => now }, Number, String,
      require: (m) => { if (m === "react") return { useEffect: (f) => f() }; throw new Error("unexpected require " + m); },
      navigator: { serviceWorker: { controller, addEventListener: (k, f) => { L[k] = f; }, register: () => { out.registered++; return Promise.resolve(); } } },
      sessionStorage: ss && { getItem: (k) => (k in ss ? ss[k] : null), setItem: (k, v) => { ss[k] = String(v); } },
      location: { reload: () => { out.reloads++; } },
    };
    sb.module = { exports: sb.exports };
    vm.runInNewContext(pwaCode, sb);
    (sb.module.exports.default || sb.exports.default)();
    return out;
  }
  await t("PwaRegister：舊 SW 被換掉（controllerchange）→ 重載一次，30 秒內不重複", async () => {
    const ss = {};
    const a = runPwa({ controller: {}, ss });
    assert.strictEqual(a.registered, 1);
    a.L.controllerchange(); assert.strictEqual(a.reloads, 1);
    const b = runPwa({ controller: {}, ss, now: 1e12 + 5000 });   // 重載後新頁面又收到一次 → 不能再重載（防迴圈）
    b.L.controllerchange(); assert.strictEqual(b.reloads, 0);
    const c = runPwa({ controller: {}, ss, now: 1e12 + 60000 });  // 很久以後的下一次升版照樣重載
    c.L.controllerchange(); assert.strictEqual(c.reloads, 1);
  });
  await t("PwaRegister：全新安裝（原本沒有 controller）不重載；sessionStorage 不能用時不重載", async () => {
    const a = runPwa({ controller: null });
    a.L.controllerchange(); assert.strictEqual(a.reloads, 0);
    const b = runPwa({ controller: {}, ss: null });
    b.L.controllerchange(); assert.strictEqual(b.reloads, 0);
  });

  // ---------- 2. page.jsx（用 next 內建 swc 轉成 CJS，不需另裝套件） ----------
  const { transformSync } = require(path.join(ROOT, "node_modules", "next", "dist", "build", "swc"));
  const opts = { jsc: { parser: { syntax: "ecmascript", jsx: true }, transform: { react: { runtime: "classic" } }, target: "es2020" }, module: { type: "commonjs" } };
  const src = 'const React = require("react");\n' + fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8")
    .replace('"../../lib/ta-trade"', JSON.stringify(path.join(ROOT, "lib", "ta-trade.js").replace(/\\/g, "/")))
    .replace('"../../lib/ta-rs"', JSON.stringify(path.join(ROOT, "lib", "ta-rs.js").replace(/\\/g, "/")))
    .replace('"../../lib/ta-opt"', JSON.stringify(path.join(ROOT, "lib", "ta-opt.js").replace(/\\/g, "/")))
    .replace('"../../lib/ta-scenario"', JSON.stringify(path.join(ROOT, "lib", "ta-scenario.js").replace(/\\/g, "/")))
    .replace('"../../lib/ta-critical"', JSON.stringify(path.join(ROOT, "lib", "ta-critical.js").replace(/\\/g, "/")))
    .replace('"../../lib/ta-kstop"', JSON.stringify(path.join(ROOT, "lib", "ta-kstop.js").replace(/\\/g, "/")))
    .replace('"../../lib/ta-overlay"', JSON.stringify(path.join(ROOT, "lib", "ta-overlay.js").replace(/\\/g, "/")))
    .replace('"../../lib/ta-analyze"', JSON.stringify(path.join(ROOT, "lib", "ta-analyze.js").replace(/\\/g, "/")))
    .replace('"../../lib/ta-smc"', JSON.stringify(path.join(ROOT, "lib", "ta-smc.js").replace(/\\/g, "/")))
    .replace('"../../lib/ta-smc-scen"', JSON.stringify(path.join(ROOT, "lib", "ta-smc-scen.js").replace(/\\/g, "/")))
    .replace('"./WaveView"', JSON.stringify(path.join(ROOT, "app", "ta", "WaveView.jsx").replace(/\\/g, "/")))
    .replace('"./ShortView"', JSON.stringify(path.join(ROOT, "app", "ta", "ShortView.jsx").replace(/\\/g, "/")))
    .replace('"./SwingView"', JSON.stringify(path.join(ROOT, "app", "ta", "SwingView.jsx").replace(/\\/g, "/"))) + "\nexport { toggleFs, readMarks, readPo, ScBtns, TbMenu, MnRow, nextSc, ScTabs, ScPlan, scInfo, SC_TFS, readCr, CritPanel, CritSum, crInfo, crStat, oldBuiltin, cleanRecent, readRecent, Boundary, headInfo, sideTrade, readSide, nextSide, Trade, BadBanner, noVolume, mktBadge, KChart, KeyKList, RulePanel, withTrade, fullSeries, TfTabs, FutInfo, RecentDrop, RsView, TtView, ttCols, readView, pastHalf, titleName, ChartArea, OptView, OptTry, optionCols, readOptSym, mtfBlink, tzMs, barEnd, readKk, readKs, keyKAll, dropOld4, maSetOf, pickMaSet, MA_SETS, Legend, migrateRules, cleanRules, hm, VIEWS, STALE_MS, rfViews, SUB_H, ksInfo, kfInfo, ksNear, SrLevels, AnView, readSr2, readSrCat, anOf, dataSrc, readSmcCat, SMC_CATS, SMC_NOTE, smcOf, smcScFmt, smcWord, smcLvRows, smcStateTxt, smcPanel, smcProtTxt, SmcView, Gaps, pxBy, pxRefOf, pxYue, pxTxt, crFp, kwMeasure };\n";
  const Mod = require("module");
  const libSrc = transformSync(fs.readFileSync(path.join(ROOT, "lib", "ta-trade.js"), "utf8"), opts).code;
  const lib = new Mod(path.join(ROOT, "lib", "ta-trade.js")); lib.paths = Mod._nodeModulePaths(ROOT); lib._compile(libSrc, lib.id);
  require.cache[lib.id] = lib; lib.loaded = true;
  const rsLib = new Mod(path.join(ROOT, "lib", "ta-rs.js")); rsLib._compile(transformSync(fs.readFileSync(rsLib.id, "utf8"), opts).code, rsLib.id);   // page.jsx 也 import lib/ta-rs（區間強弱，11-13）
  require.cache[rsLib.id] = rsLib; rsLib.loaded = true;
  const optLib = new Mod(path.join(ROOT, "lib", "ta-opt.js")); optLib._compile(transformSync(fs.readFileSync(optLib.id, "utf8"), opts).code, optLib.id);   // 選擇權（11-23）
  require.cache[optLib.id] = optLib; optLib.loaded = true;
  const scLib = new Mod(path.join(ROOT, "lib", "ta-scenario.js")); scLib.filename = scLib.id; scLib.paths = Mod._nodeModulePaths(ROOT);   // 劇本（11-24）
  scLib._compile(transformSync(fs.readFileSync(scLib.id, "utf8"), opts).code, scLib.id); require.cache[scLib.id] = scLib; scLib.loaded = true;
  const crLib = new Mod(path.join(ROOT, "lib", "ta-critical.js")); crLib._compile(transformSync(fs.readFileSync(crLib.id, "utf8"), opts).code, crLib.id);   // 抵扣價推演（12-02；算法測試在 tests/ta_critical.cjs）
  require.cache[crLib.id] = crLib; crLib.loaded = true;
  const ksLib = new Mod(path.join(ROOT, "lib", "ta-kstop.js")); ksLib._compile(transformSync(fs.readFileSync(ksLib.id, "utf8"), opts).code, ksLib.id);   // 止漲訊號（12-02；跟 kstop.py 的全歷史對帳在 scratchpad kstop_check.cjs）
  require.cache[ksLib.id] = ksLib; ksLib.loaded = true;
  const ovLib = new Mod(path.join(ROOT, "lib", "ta-overlay.js")); ovLib._compile(transformSync(fs.readFileSync(ovLib.id, "utf8"), opts).code, ovLib.id);   // 同一張 K 線第二期（12-03；測試在 tests/ta_overlay.cjs）
  require.cache[ovLib.id] = ovLib; ovLib.loaded = true;
  const anLib = new Mod(path.join(ROOT, "lib", "ta-analyze.js")); anLib._compile(transformSync(fs.readFileSync(anLib.id, "utf8"), opts).code, anLib.id);   // 〔分析線圖〕（12-04；算法測試在 tests/ta_analyze.cjs）
  require.cache[anLib.id] = anLib; anLib.loaded = true;
  for (const f of ["ta-smc.js", "ta-smc-scen.js"]) {   // 市場結構（SMC，12-04；算法測試在 tests/ta_smc.cjs）；ta-smc-scen 會 require ./ta-smc、./ta-scenario（上面已放進 cache）
    const sm = new Mod(path.join(ROOT, "lib", f)); sm.filename = sm.id; sm.paths = Mod._nodeModulePaths(ROOT);
    sm._compile(transformSync(fs.readFileSync(sm.id, "utf8"), opts).code, sm.id); require.cache[sm.id] = sm; sm.loaded = true;
  }
  const wvMod = new Mod(path.join(ROOT, "app", "ta", "WaveView.jsx")); wvMod.filename = wvMod.id; wvMod.paths = Mod._nodeModulePaths(ROOT);   // 波浪分頁（11-24）
  wvMod._compile(transformSync(fs.readFileSync(wvMod.id, "utf8"), opts).code, wvMod.id); require.cache[wvMod.id] = wvMod; wvMod.loaded = true;
  const shLib = new Mod(path.join(ROOT, "lib", "ta-short.js")); shLib._compile(transformSync(fs.readFileSync(shLib.id, "utf8"), opts).code, shLib.id); require.cache[shLib.id] = shLib; shLib.loaded = true;   // 作空試算子分頁（11-26；測試在 tests/ta_short.cjs）
  const shMod = new Mod(path.join(ROOT, "app", "ta", "ShortView.jsx")); shMod.filename = shMod.id; shMod.paths = Mod._nodeModulePaths(ROOT);
  shMod._compile(transformSync(fs.readFileSync(shMod.id, "utf8"), opts).code, shMod.id); require.cache[shMod.id] = shMod; shMod.loaded = true;
  const swMod = new Mod(path.join(ROOT, "app", "ta", "SwingView.jsx")); swMod.filename = swMod.id; swMod.paths = Mod._nodeModulePaths(ROOT);   // 多空波段分頁（11-26；測試在 tests/ta_swing.cjs）
  swMod._compile(transformSync(fs.readFileSync(swMod.id, "utf8"), opts).code, swMod.id); require.cache[swMod.id] = swMod; swMod.loaded = true;
  const m = new Mod(path.join(ROOT, "app", "ta", "page.cjs")); m.paths = Mod._nodeModulePaths(ROOT);
  m._compile(transformSync(src, opts).code, m.id);
  const P = m.exports;
  const React = require(path.join(ROOT, "node_modules", "react"));
  const { renderToString } = require(path.join(ROOT, "node_modules", "react-dom", "server"));

  await t("最近查過：物件 s／n 收成字串或丟掉", async () => {
    const got = P.cleanRecent([{ s: "2330", n: { zh: "x" } }, { s: { code: "2330" } }, { s: "NVDA" }, null, { x: 1 }, { s: "0050", n: "元大台灣50" }]);
    assert.deepStrictEqual(got, [{ s: "2330", n: "" }, { s: "NVDA", n: "" }, { s: "0050", n: "元大台灣50" }]);
    assert.deepStrictEqual(P.cleanRecent("2330"), []);
    assert.deepStrictEqual(P.cleanRecent({ s: "2330" }), []);
  });
  await t("最近查過：localStorage 壞值不崩", async () => {
    const st = {};
    globalThis.localStorage = { getItem: (k) => (k in st ? st[k] : null), setItem: (k, v) => { st[k] = String(v); }, removeItem: (k) => { delete st[k]; } };
    for (const v of ['[{"s":"2330","n":{"zh":"x"}}]', '[{"s":{"code":"2330"}}]', "not json", "", '"str"', "{}"]) {
      st.yoda_ta_recent = v;
      const r = P.readRecent();
      assert.ok(Array.isArray(r) && r.every((x) => typeof x.s === "string" && typeof x.n === "string"), v);
    }
  });
  await t("最近查過：改成輸入框下拉（11-13），點一筆就查；顯示代號＋名稱、反白、目前這檔", async () => {
    const picked = [];
    const el = P.RecentDrop({ items: [{ s: "2330", n: "" }, { s: "NVDA", n: "" }], hi: 1, cur: "2330", onPick: (s) => picked.push(s), onClear: () => {}, zh: { 2330: "台積電" } });
    const html = renderToString(el);
    assert.ok(html.includes("台積電") && html.includes('role="listbox"') && html.includes("清除紀錄"), html);
    assert.ok(html.includes('id="ta-dd-0"') && html.includes('id="ta-dd-1"'), "選項要有 id（輸入框 aria-activedescendant 指過去）");
    assert.ok(/class="ta-li on"[^>]*>.*2330/.test(html) && /aria-selected="true" class="ta-li hi"[^>]*>.*NVDA/.test(html), html);
    el.props.children[0][1].props.onClick(); assert.deepStrictEqual(picked, ["NVDA"]);
    let stopped = 0; el.props.onMouseDown({ preventDefault: () => stopped++ }); assert.strictEqual(stopped, 1, "mousedown 沒擋 → 輸入框 blur 先把清單收掉");
  });
  await t("最近查過下拉：台股用 zh 中文名（舊紀錄的英文名不顯示）、面板沒有的只顯示代號、美股照舊用 n；zh 沒拿到／壞值不崩", async () => {
    const items = [{ s: "2330", n: "Taiwan Semiconductor" }, { s: "00878", n: "Cathay ETF" }, { s: "NVDA", n: "NVIDIA Corporation" }, { s: "TXF1!", n: "台指期" }];
    const html = renderToString(P.RecentDrop({ items, hi: -1, cur: "", onPick: () => {}, onClear: () => {}, zh: { 2330: "台積電", "00878": { x: 1 } } }));
    assert.ok(html.includes("台積電") && html.includes("NVIDIA Corporation") && html.includes("台指期"), html);
    assert.ok(!html.includes("Taiwan Semiconductor") && !html.includes("Cathay") && html.includes("00878"), html);
    for (const zh of [null, undefined, {}]) {
      const h = renderToString(P.RecentDrop({ items, hi: 0, cur: "", onPick: () => {}, onClear: () => {}, zh }));
      assert.ok(h.includes(">2330<") && h.includes("NVIDIA Corporation") && !h.includes("Taiwan Semiconductor"), h);
    }
  });
  await t("標題列名稱（11-14）：台股有 zh 用中文名，沒有退回引擎名；美股、期貨不吃 zh；zh 沒拿到／壞值不崩", async () => {
    const zh = { 2330: "台積電", "0050": "元大台灣50", NVDA: "亂入", TXF1: "亂入", 2317: { x: 1 } };
    assert.strictEqual(P.titleName({ market: "tw", name: "TSMC" }, "2330", zh), "台積電");
    assert.strictEqual(P.titleName({ market: "tw", name: "Yuanta 50" }, "0050", zh), "元大台灣50");
    assert.strictEqual(P.titleName({ market: "tw", name: "Hon Hai" }, "2317", zh), "Hon Hai");
    assert.strictEqual(P.titleName({ market: "tw", name: "X" }, "9999", zh), "X");
    assert.strictEqual(P.titleName({ market: "us", name: "NVIDIA Corporation" }, "NVDA", zh), "NVIDIA Corporation");
    assert.strictEqual(P.titleName({ market: "fut", name: "台指期" }, "TXF1", zh), "台指期");
    for (const z of [null, undefined, {}]) assert.strictEqual(P.titleName({ market: "tw", name: "TSMC" }, "2330", z), "TSMC");
    assert.strictEqual(P.titleName({}, "2330", zh), "");
  });
  // ⛔ 2026-11-13 Yoda 永久刪除，不准重建：輸入框下的代號說明（台股打數字代號…指數只收 ^SOX）＋左欄底部「最近查過」清單
  await t("⛔ 輸入框代號說明、左欄底部最近查過清單已永久刪除", async () => {
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    for (const w of ["台股打數字代號", "指數只收", "美股打英文代號"]) assert.ok(!raw.includes(w), "page.jsx 又出現「" + w + "」");
    assert.ok(!/ta-rhead|ta-recent|>最近查過</.test(raw), "page.jsx 又出現底部最近查過區塊");
    // 換種寫法（{"最近查過"}、「最近查過：」小標）也擋：拿掉註解和下拉的 aria-label 之後，程式裡不准再出現這四個字
    const code = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'])\/\/.*$/gm, "$1").replace('aria-label="最近查過"', "");
    assert.ok(!code.includes("最近查過"), "page.jsx 程式裡（註解與下拉 aria-label 以外）又出現「最近查過」字樣");
  });
  await t("Boundary：子元件丟例外 → 顯示『這一塊顯示失敗』與錯誤摘要", async () => {
    const st = P.Boundary.getDerivedStateFromError(new TypeError("(x.gaps || []).forEach is not a function"));
    const b = new P.Boundary({ reset: 1, children: null }); b.state = { ...b.state, ...st };
    const html = renderToString(b.render());
    assert.ok(html.includes("這一塊顯示失敗") && html.includes("forEach is not a function"), html);
    assert.strictEqual(P.Boundary.getDerivedStateFromProps({ reset: 2 }, { err: st.err, reset: 1 }).err, null);   // 新資料就重試
    assert.strictEqual(P.Boundary.getDerivedStateFromProps({ reset: 1 }, { err: st.err, reset: 1 }), null);
    const ok = renderToString(React.createElement(P.Boundary, { reset: 1 }, React.createElement("b", null, "child")));
    assert.ok(ok.includes("child"));
  });

  await t("標題列：chart.bars 不是陣列／有壞元素、symbol 不是物件 → 不崩", async () => {
    for (const bars of [{}, "x", 5, null, [null, 3, { c: 10 }, { c: 11, final: false }]]) {
      const h = P.headInfo({ chart: { bars }, symbol: "2330" });
      assert.deepStrictEqual(h.symInfo, {});
    }
    assert.strictEqual(P.headInfo(null).lastB, undefined);
    const h = P.headInfo({ chart: { bars: [{ c: 100 }, { c: 110 }, { c: 120, final: false }] }, symbol: { code: "2330" } });
    assert.strictEqual(h.lastB.c, 110); assert.ok(Math.abs(h.chg - 10) < 1e-9); assert.strictEqual(h.unfB.c, 120); assert.strictEqual(h.symInfo.code, "2330");
  });

  // ---------- 3. 訊號篩選 ----------
  const lib3 = require(lib.id);
  const mk = (side, entry_i, exit_i, pct) => ({ side, entry_i, exit_i, entry: 100, exit_px: 100 + pct * side, stop: 90, entry_t: "e" + entry_i, exit_t: "x" + exit_i, pts: pct, pct, why: "停損", label: "停損" });
  const TT = [mk(1, 30, 35, 5), mk(-1, 40, 44, -2), mk(1, 50, 55, -3), mk(-1, 60, 62, 4), mk(-1, 70, 71, 1)];
  const OPEN = { side: 1, entry_i: 80, entry: 120, stop: 110, entry_t: "e80" };
  const base = { trades: TT, open: OPEN, stats: lib3.statsOf(TT, "s", "e", 100), banner: { bad: false }, ctx: {}, p: {} };
  const D = { tf: "D", trade: { ...base, ...lib3.chartMarks(base, 0) } };
  await t("訊號篩選：全部＝原樣；只看多方／空方的筆數、記號、持倉、統計子集", async () => {
    assert.strictEqual(P.sideTrade(D, "all"), D);
    const L = P.sideTrade(D, "long").trade, S = P.sideTrade(D, "short").trade;
    assert.strictEqual(L.trades.length, 2); assert.strictEqual(S.trades.length, 3);
    assert.ok(L.trades.every((x) => x.side === 1) && S.trades.every((x) => x.side === -1));
    assert.deepStrictEqual(S.trades.map((x) => x.no), [2, 4, 5]);   // # 仍是全期第幾筆
    assert.strictEqual(L.stats.n, 2); assert.strictEqual(L.stats.n_short, 0); assert.strictEqual(L.stats.wins, 1); assert.strictEqual(L.stats.sum_pct, 2);
    assert.strictEqual(S.stats.n, 3); assert.strictEqual(S.stats.n_long, 0); assert.strictEqual(S.stats.sum_pct, 3); assert.strictEqual(S.stats.start, "s"); assert.strictEqual(S.stats.bars, 100);
    assert.strictEqual(L.open, OPEN); assert.strictEqual(S.open, null);
    assert.strictEqual(L.markers.filter((m) => m.kind === "entry").length, 3);   // 2 筆＋持倉
    assert.strictEqual(S.markers.length, 6); assert.ok(!S.lines.some((x) => String(x.kind).startsWith("open_")));
    assert.strictEqual(L.sideLabel, "只看多方"); assert.strictEqual(S.sideNone, "空方");
    assert.strictEqual(D.trade.trades.length, 5);   // 原資料沒被改
    const html = renderToString(React.createElement(P.Trade, { d: P.sideTrade(D, "short") }));
    assert.ok(html.includes("只看空方：3 筆") && !html.includes("多 0"), html);
    assert.ok(renderToString(React.createElement(P.Trade, { d: D })).replace(/<!-- -->/g, "").includes("5（多 2／空 3）"));
  });
  await t("訊號篩選：沒有該方向 → 0 筆，① 顯示『區間內沒有空方訊號』", async () => {
    const only = TT.filter((x) => x.side === 1), b2 = { ...base, trades: only, stats: lib3.statsOf(only, "s", "e", 100) };
    const S = P.sideTrade({ tf: "D", trade: { ...b2, ...lib3.chartMarks(b2, 0) } }, "short");
    assert.strictEqual(S.trade.trades.length, 0); assert.strictEqual(S.trade.stats.n, 0); assert.strictEqual(S.trade.markers.length, 0);
    const html = renderToString(React.createElement(P.Trade, { d: S }));
    assert.ok(html.includes("區間內沒有空方訊號") && html.includes("只看空方：0 筆"), html);
    assert.strictEqual(P.sideTrade(null, "long"), null);
  });
  await t("訊號篩選：localStorage 壞值／不能用 → 全部", async () => {
    const st = {};
    globalThis.localStorage = { getItem: (k) => (k in st ? st[k] : null), setItem: (k, v) => { st[k] = String(v); }, removeItem: (k) => { delete st[k]; } };
    for (const [v, want] of [["long", "long"], ["short", "short"], ["all", "all"], ["LONG", "all"], ["", "all"], ['"long"', "all"], ["null", "all"]]) {
      st.yoda_ta_side = v; assert.strictEqual(P.readSide(), want, v);
    }
    delete st.yoda_ta_side; assert.strictEqual(P.readSide(), "all");
    globalThis.localStorage = { getItem: () => { throw new Error("blocked"); } };
    assert.strictEqual(P.readSide(), "all");
    assert.strictEqual(P.sideTrade(D, "bogus"), D);
  });

  // ---------- 4. 期貨／費半 ----------
  const mkD = (o = {}) => {
    const n = o.n || 60, t = [], O = [], H = [], Lo = [], C = [], V = [];
    for (let i = 0; i < n; i++) {
      const c = 100 + 10 * Math.sin(i / 5) + (i >= 40 ? 6 : 0);   // 第 40 根往上跳（當作換月）
      t.push("2026-0" + (1 + Math.floor(i / 28)) + "-" + String(1 + (i % 28)).padStart(2, "0")); O.push(c - 0.5); H.push(c + 1); Lo.push(c - 1); C.push(c);
      V.push(o.noVol ? null : 1000 + (i % 3) * 800);
    }
    const bars = t.slice(-40).map((x, k) => ({ t: x, o: O[n - 40 + k], h: H[n - 40 + k], l: Lo[n - 40 + k], c: C[n - 40 + k], v: V[n - 40 + k], final: true }));
    const d = { tf: "D", bars_completed: n, history: { n, t, o: O, h: H, l: Lo, c: C, v: V },
      symbol: o.symbol || { market: "fut", exchange: "CME", type: "FUTURE", code: "NQ1!", yahoo: "NQ=F", contract: "Nasdaq 100 Dec 26" },
      chart: { bars, ma_sets: { short: [5, 10, 20] }, overlays: { sr: [], gaps: { cols: [], rows: [] }, islands: [] }, legend: [] }, signals: {} };
    if ("rolls" in o) d.chart.overlays.rolls = o.rolls;
    if ("hv" in o) d.has_volume = o.hv;
    return d;
  };
  const chartHtml = (d) => { const full = P.fullSeries(d); return renderToString(React.createElement(P.KChart, { d, full, smas: [], a: 0, b: full.bars.length, gaps: [], islands: [], rolls: g4(d) })); };
  const g4 = (d) => (Array.isArray(d.chart.overlays.rolls) ? d.chart.overlays.rolls : []);
  await t("框選放大（11-23）：框選框＋「起～迄，共 N 根」，不到 10 根框變灰；重設鈕、雙擊；滾輪縮放 11-24 取消：滾輪不改變可見區間、不攔頁面捲動", async () => {
    const d = mkD(), full = P.fullSeries(d);
    const h = renderToString(React.createElement(P.KChart, { d, full, smas: [], a: 10, b: 60, gaps: [], islands: [], rolls: [], brush: [20, 34] })).replace(/<!-- -->/g, "");
    assert.ok(/class="brush"[^>]*data-n="15"/.test(h) && h.includes(full.bars[20].t + "～" + full.bars[34].t + "，共 15 根"), "框選框與根數");
    const h2 = renderToString(React.createElement(P.KChart, { d, full, smas: [], a: 10, b: 60, gaps: [], islands: [], rolls: [], brush: [20, 25] }));
    assert.ok(/class="brush"[^>]*fill="#8b95a3"/.test(h2), "不到 10 根框變灰");
    assert.ok(!renderToString(React.createElement(P.KChart, { d, full, smas: [], a: 10, b: 60, gaps: [], islands: [], rolls: [] })).includes('class="brush"'), "沒框選不畫");
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(raw.includes('matchMedia("(pointer: fine)")') && raw.includes('e.pointerType !== "mouse"'), "只桌機（觸控不啟用）");
    assert.ok(raw.includes('onDoubleClick={fine ? reset : undefined}') && raw.includes(">重設</button>"), "雙擊、重設鈕");
    // 滾輪（11-24 取消縮放）：page.jsx 不掛任何 wheel 處理、不 preventDefault 滾輪 → 可見區間不變、頁面照常捲
    assert.ok(!/wheel/i.test(raw) && !raw.includes("passive: false") && !("zoomAt" in P), "不得再有滾輪處理（wheel／onWheel／passive:false／zoomAt）");
  });
  await t("缺口不分類（12-02）：圖上一律「缺」、島狀反轉的寫「島」，滑過只看方向；引擎的分類字不上圖", async () => {
    const d = mkD(), full = P.fullSeries(d), c = full.bars[30].c;
    const gp = { i: 30, dir: "up", bottom: c * 0.99, top: c, fill: "none", open_bottom: c * 0.99, open_top: c, type: "突破缺口", type_short: "突" };
    const isl = { ...gp, i: 40, dir: "down", type: "逃逸缺口", type_short: "島", island: true };
    const h = renderToString(React.createElement(P.KChart, { d, full, smas: [], a: 0, b: full.bars.length, gaps: [gp, isl], islands: [], rolls: [] })).replace(/<!-- -->/g, "");
    const lab = [...h.matchAll(/class="gl [^"]*"[^>]*>([^<]*)<title>([^<]*)<\/title>/g)].map((m) => m[1] + "|" + m[2]);
    assert.deepStrictEqual(lab, ["缺|向上缺口", "島|向下缺口・島"], "缺口字：" + lab.join("、"));
    assert.ok(!/突破缺口|逃逸缺口|>突</.test(h), "不得出現引擎分類字");
  });
  await t("標記位置（12-02 ③）：「缺」字框不壓 K 棒（實體＋影線）；12-03 畫面內前五大量名次圈拿掉", async () => {
    const d = mkD(), full = P.fullSeries(d), n = full.bars.length, B = full.bars;
    Object.assign(B[29], { o: 100, c: 101, h: 101.2, l: 99.5 }); Object.assign(B[30], { o: 101.5, c: 103, h: 103.5, l: 101.3 });   // 窄缺口（< 字高）：原位置會壓到前一根
    const gp = { i: 30, dir: "up", bottom: 101.2, top: 101.3, fill: "none", open_bottom: 101.2, open_top: 101.3 };
    const h = renderToString(React.createElement(P.KChart, { d, full, smas: [["SMA5", full.c.map(() => NaN)], ["SMA10", full.c.map(() => NaN)]], a: 0, b: n, gaps: [gp], islands: [], rolls: [] })).replace(/<!-- -->/g, "");
    assert.ok(!/class="mk"|class="bd top|data-rank=/.test(h), "不再畫前五大量名次圈／金框");
    const K = [];
    for (const m of h.matchAll(/<path d="([^"]+)" stroke="#[0-9a-fA-F]+" stroke-width="1" fill="none"/g)) for (const z of m[1].matchAll(/M([\d.]+) ([\d.]+)V([\d.]+)/g)) K.push([+z[1] - 0.5, +z[2], +z[1] + 0.5, +z[3]]);
    for (const m of h.matchAll(/<path class="bd" d="([^"]*)"/g)) for (const z of m[1].matchAll(/M([\d.]+) ([\d.]+)h([\d.]+)v([\d.]+)/g)) K.push([+z[1], +z[2], +z[1] + +z[3], +z[2] + +z[4]]);
    assert.ok(K.length >= 2 * n, "K 棒框 " + K.length);
    const gl = [...h.matchAll(/<text class="gl [^"]*" x="([-\d.]+)" y="([-\d.]+)" text-anchor="end">缺/g)].map((m) => [+m[1] - 11, +m[2] - 10, +m[1], +m[2] + 2]);
    assert.strictEqual(gl.length, 1, "缺字");
    const hit = K.filter((k) => gl[0][0] < k[2] && gl[0][2] > k[0] && gl[0][1] < k[3] && gl[0][3] > k[1]);
    assert.strictEqual(hit.length, 0, "缺字框 " + gl[0].map(Math.round) + " 壓到 K 棒 " + JSON.stringify(hit));
  });
  await t("缺字被後放的字壓到（12-02 審查）：改到它別的候選位置（不壓 K、不被字蓋住）", async () => {
    const d = mkD(), full = P.fullSeries(d), n = full.bars.length, B = full.bars;
    const gp = { i: 30, dir: "up", bottom: 88.1, top: 88.3, fill: "none", open_bottom: 88.1, open_top: 88.3 };   // 缺口價放在 K 最低點下面（缺口不撐座標）：缺字原位貼圖底，正好被前兩根的「換月」字壓到
    const kc = (rolls) => renderToString(React.createElement(P.KChart, { d, full, smas: [], a: 0, b: n, gaps: [gp], islands: [], rolls })).replace(/<!-- -->/g, "");
    const glOf = (h) => [...h.matchAll(/<text class="gl [^"]*" x="([-\d.]+)" y="([-\d.]+)" text-anchor="end">缺/g)].map((m) => [+m[1] - 12, +m[2] - 11, +m[1], +m[2] + 3]);
    const h0 = kc([]), h = kc([{ i: 28, t: B[28].t }]);
    const rl = [...h.matchAll(/<text class="roll-t" x="([-\d.]+)" y="([-\d.]+)"/g)].map((m) => [+m[1], +m[2] - 11, +m[1] + 24, +m[2] + 4]);
    const g0 = glOf(h0), g = glOf(h);
    assert.ok(rl.length === 1 && g0.length === 1 && g.length === 1, "換月字、缺字各一");
    const ov = (u, v) => u[0] < v[2] && u[2] > v[0] && u[1] < v[3] && u[3] > v[1];
    assert.ok(ov(g0[0], rl[0]), "前提：缺字原位跟換月字重疊（" + g0[0].map(Math.round) + "／" + rl[0].map(Math.round) + "）");
    assert.ok(!ov(g[0], rl[0]), "缺字 " + g[0].map(Math.round) + " 仍被換月字 " + rl[0].map(Math.round) + " 蓋住");
    const K = [];
    for (const m of h.matchAll(/<path d="([^"]+)" stroke="#[0-9a-fA-F]+" stroke-width="1" fill="none"/g)) for (const z of m[1].matchAll(/M([\d.]+) ([\d.]+)V([\d.]+)/g)) K.push([+z[1] - 0.5, +z[2], +z[1] + 0.5, +z[3]]);
    for (const m of h.matchAll(/<path class="bd" d="([^"]*)"/g)) for (const z of m[1].matchAll(/M([\d.]+) ([\d.]+)h([\d.]+)v([\d.]+)/g)) K.push([+z[1], +z[2], +z[1] + +z[3], +z[2] + +z[4]]);
    assert.ok(K.length >= 2 * n - 1 && !K.some((k) => ov(g[0], k)), "搬過去的缺字不得壓 K 棒");
  });
  await t("缺字實際字框（12-02 量測）：不壓 K 棒實體／影線（字頂比舊估多 3px）、不畫進左邊價格軸欄、不出價格區（可見區第一根的缺口）", async () => {
    const d = mkD(), full = P.fullSeries(d), n = full.bars.length, B = full.bars, a = n - 34, T = 16, L = 62, PH = 400;   // 可見 34 根（同量測的台積電 34 根）
    const ov = (u, v) => u[0] < v[2] && u[2] > v[0] && u[1] < v[3] && u[3] > v[1];
    const bad = [];
    for (let i = a; i < n; i++) for (const dir of ["up", "dn"]) {
      // 真缺口、很窄（0.3）：第 i 根整根平移到前一根高點上方／低點下方，原位、外側幾格都擠在 K 旁邊
      const q = B[i], s = dir === "up" ? B[i - 1].h + 0.3 - q.l : B[i - 1].l - 0.3 - q.h, Bi = { ...q, o: q.o + s, h: q.h + s, l: q.l + s, c: q.c + s };
      const f2 = { ...full, bars: B.map((x, j) => (j === i ? Bi : x)) };
      const [p0, p1] = dir === "up" ? [B[i - 1].h, Bi.l] : [Bi.h, B[i - 1].l];
      const gp = { i, dir: dir === "up" ? "up" : "down", bottom: p0, top: p1, fill: "none", open_bottom: p0, open_top: p1 };
      const h = renderToString(React.createElement(P.KChart, { d, full: f2, smas: [], a, b: n, gaps: [gp], islands: [], rolls: [] })).replace(/<!-- -->/g, "");
      const K = [];
      for (const m of h.matchAll(/<path d="([^"]+)" stroke="#[0-9a-fA-F]+" stroke-width="1" fill="none"/g)) for (const z of m[1].matchAll(/M([\d.]+) ([\d.]+)V([\d.]+)/g)) K.push([+z[1] - 0.5, +z[2], +z[1] + 0.5, +z[3]]);
      for (const m of h.matchAll(/<path class="bd" d="([^"]*)"/g)) for (const z of m[1].matchAll(/M([\d.]+) ([\d.]+)h([\d.]+)v([\d.]+)/g)) K.push([+z[1], +z[2], +z[1] + +z[3], +z[2] + +z[4]]);
      const g = [...h.matchAll(/<text class="gl [^"]*" x="([-\d.]+)" y="([-\d.]+)" text-anchor="end">缺/g)].map((m) => [+m[1] - 12.1, +m[2] - 14.2, +m[1], +m[2] + 1.9])[0];
      if (!g) { bad.push(i + dir + " 沒字"); continue; }
      if (g[0] < L || g[1] < T || g[3] > T + PH) bad.push(i + dir + " 出界 " + g.map(Math.round));
      const hk = K.filter((k) => ov(g, k));
      if (hk.length) bad.push(i + dir + " 壓 K " + g.map((v) => v.toFixed(1)) + "／" + JSON.stringify(hk));
    }
    assert.deepStrictEqual(bad, [], bad.slice(0, 4).join("；"));
  });
  await t("標記開關（12-02 一顆；12-03 拿掉前五大量；12-04 撐壓線移到〔支撐壓力〕圖層）：關掉 → 缺口（含島字）、島狀反轉都從 svg 消失、撐壓線不受影響，關鍵K 照畫；打開三種都在、畫面內前五大量（金框＋名次）開關都不畫；撐壓不再撐大座標；yoda_ta_marks 只有 \"0\" 算關、沒存過沿用舊 yoda_ta_sr、不能用＝開", async () => {
    const d = mkD(), full = P.fullSeries(d), n = full.bars.length, c = full.bars[30].c, hi = Math.max(...full.bars.map((x) => x.h));
    d.signals = { sr_levels: { support: [{ price: full.bars[n - 1].l }], resistance: [{ price: hi * 1.02 }] } };   // 引擎撐壓（12-04 起頁面不畫）
    const lvR = { lo: hi * 1.02, hi: hi * 1.025, side: "R", cats: ["test"], N: 4, conf: null, score: 4, dist: 1, distPct: 1, testing: false, star: true, src: [{ k: "test", t: full.bars[5].t, N: 4 }], last: 5 };
    const lvS = { lo: full.bars[n - 1].l, hi: full.bars[n - 1].l, side: "S", cats: ["swing"], N: 0, conf: { i: 3, t: full.bars[3].t, vr: 2.1, sh: 0.5 }, score: 7, dist: 1, distPct: 1, testing: false, star: false, src: [{ k: "low", t: full.bars[3].t }], last: 3 };
    const srX = { rows: [lvR, lvS], tf: d.tf, t: full.bars[n - 1].t, px: full.bars[n - 1].c };
    const gp = { i: 30, dir: "up", bottom: c * 0.99, top: c, fill: "none", open_bottom: c * 0.99, open_top: c };
    const ig = { ...gp, i: 25, dir: "down", island: true };
    const isl = { i0: 20, i1: 22, high: full.bars[21].h, low: full.bars[21].l, kind: "top" };
    const kk = P.keyKAll(full, n);
    const kc = (o) => renderToString(React.createElement(P.KChart, { d, full, smas: [], a: 0, b: n, gaps: [gp, ig], islands: [isl], rolls: [], kk, sr: srX, ...o })).replace(/<!-- -->/g, "");
    const has = { gap: (h) => /class="gapbox"/.test(h) && /class="gl [^"]*"[^>]*>缺</.test(h), islGap: (h) => /class="gl [^"]*"[^>]*>島</.test(h),
      isl: (h) => /class="isl"/.test(h) && /class="isl-t"/.test(h),
      sr: (h) => /class="sr-line/.test(h) && h.includes(">撐 ") && h.includes(">壓 ") };
    const on = kc({}), off = kc({ mkOn: false }), noSr = kc({ sr: null });
    for (const k in has) { assert.ok(has[k](on), "開：" + k + " 在"); if (k !== "sr") assert.ok(!has[k](off), "關：" + k + " 應消失"); }
    assert.ok(has.sr(off) && !has.sr(noSr), "撐壓線只看〔支撐壓力〕圖層（sr），不看標記開關");
    assert.ok(/class="sr-band"/.test(on) && on.includes("測試×4★") && on.includes("高低點◆") && /class="srl mk-lab sr-t"/.test(on) && /data-tip="sr"/.test(on), "區間淡色帶、標籤帶類別短名＋◆★、標籤可滑過看浮框");
    assert.ok(!/觸\d/.test(on), "引擎 sr_levels 不再畫");
    for (const h of [on, off]) assert.ok(!/class="mk"|class="bd top|class="vb top|data-rank=/.test(h), "畫面內前五大量（金框、金色量柱、①～⑤）不再畫（12-03）");
    const kkMarks = (h) => (h.match(/class="kk[^"]*"/g) || []).length;
    assert.ok(kkMarks(on) > 0 && kkMarks(off) === kkMarks(on), "關鍵K 不受標記開關影響（" + kkMarks(on) + "／" + kkMarks(off) + "）");
    const axMax = (h) => Math.max(...[...h.matchAll(/class="ax"[^>]*text-anchor="end">([\d.,]+)</g)].map((m) => Number(m[1].replace(/,/g, ""))));
    assert.ok(axMax(noSr) < axMax(on), "關掉〔支撐壓力〕後撐壓不再撐大價格軸");
    const st = {};
    globalThis.localStorage = { getItem: (k) => (k in st ? st[k] : null), setItem: (k, v) => { st[k] = String(v); }, removeItem: (k) => { delete st[k]; } };
    assert.strictEqual(P.readMarks(), true, "沒存過＝開");
    st.yoda_ta_sr = "0"; assert.strictEqual(P.readMarks(), false, "沒存過標記、舊撐壓線關 → 沿用關");
    for (const [v, want] of [["0", false], ["1", true], ["", true], ["false", true]]) { st.yoda_ta_marks = v; assert.strictEqual(P.readMarks(), want, v); }
    Object.assign(st, { yoda_ta_marks: "1", yoda_ta_gap: "0", yoda_ta_isl: "0", yoda_ta_vol: "0" });
    assert.strictEqual(P.readMarks(), true, "舊的 gap／isl／vol key 不再讀");
    globalThis.localStorage = { getItem: () => { throw new Error("blocked"); } };
    assert.strictEqual(P.readMarks(), true, "localStorage 不能用＝開");
    delete globalThis.localStorage;
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(raw.includes('["mk", "標記", mkOn, pickMk, "", "缺口、島狀反轉", "缺口・島"]') && raw.includes("mkOn={mkOn} sr={srX} kkOn={kkOn}"), "〔圖層▾〕一列「標記」（只剩缺口・島）接到圖、支撐壓力另一層");
    assert.ok(!raw.includes(">撐壓線</button>") && !raw.includes("data-mk={k}") && !/yoda_ta_(gap|isl|vol)\b/.test(raw), "撐壓線鈕併進標記、三顆分開的鈕與舊 key 都拿掉");
  });
  await t("關鍵K（11-23）：大量 K＝之前 120 根前五大量；第一次收盤站上最高「破①↑」、跌破最低「破①↓」各只一次；框＋hover；開關記 localStorage；面板進場選項（沒量不可用）", async () => {
    // 30 根平盤（量 1000）→ 第 30 根爆量 9000（高 104、低 98）→ 第 36 根收 105 第一次站上 → 第 40 根又站上不算 → 第 45 根收 97 第一次跌破
    const n = 60, t = [], O = [], H = [], Lo = [], C = [], V = [];
    const put = (o, h, l, c, v) => { t.push("2026-0" + (1 + Math.floor(t.length / 28)) + "-" + String(1 + (t.length % 28)).padStart(2, "0")); O.push(o); H.push(h); Lo.push(l); C.push(c); V.push(v); };
    for (let i = 0; i < 30; i++) put(100, 100.5, 99.5, 100, 1000);
    put(100, 104, 98, 103, 9000);
    for (let i = 31; i < 36; i++) put(103, 103.4, 102, 103, 1000);
    put(103, 106, 102.5, 105, 1000);
    for (let i = 37; i < 39; i++) put(104, 104.3, 103.2, 103.5, 1000);
    put(103.5, 103.8, 103.1, 103.6, 1000);
    put(103.6, 106, 103.5, 105.5, 1000);
    for (let i = 41; i < 45; i++) put(102, 102.4, 101.5, 102, 1000);
    put(101, 101.2, 96, 97, 1000);
    while (t.length < n) put(97, 97.4, 96.6, 97, 1000);
    const d = { tf: "D", bars_completed: n, history: { n, t, o: O, h: H, l: Lo, c: C, v: V }, symbol: { market: "tw", yahoo: "2330.TW" },
      chart: { bars: [], ma_sets: { short: [5, 10, 20] }, overlays: { gaps: { cols: [], rows: [] }, islands: [] }, legend: [] }, signals: {} };
    const full = P.fullSeries(d), kk = P.keyKAll(full, n), ev30 = kk.ev.filter((e) => e.j === 30);
    assert.deepStrictEqual(ev30.map((e) => [e.k, e.dir, e.rank]), [[36, 1, 1], [45, -1, 1]], JSON.stringify(ev30));
    assert.ok(kk.cur.some((x) => x.j === 30 && x.rank === 1), "目前前五大量也框（第 30 根第 1 大）");
    assert.strictEqual(lib3.volMult(V, 30), 9, "量倍數＝÷前 20 根均量");
    const kc = (o) => renderToString(React.createElement(P.KChart, { d, full, smas: [], a: 0, b: n, gaps: [], islands: [], rolls: [], ...o })).replace(/<!-- -->/g, "");
    const on = kc({ kk }), off = kc({});
    assert.ok(/class="kk-box"[^>]*data-j="30"/.test(on) && on.includes("02/03 大量 K 最高 104.00 最低 98.00（量 9.0 倍）"), "第 30 根白框＋hover（12-05 B1：現價 97＜1000 寫 2 位）");
    assert.ok(/class="kk-b up"[^>]*data-k="36"[^>]*>破①↑<title>突破 02\/03 大量 K 最高 104\.00（量 9\.0 倍）<\/title>/.test(on), "第 36 根破①↑（紅）＋hover");
    assert.ok(/class="kk-b dn"[^>]*data-k="45"[^>]*>破①↓<title>跌破 02\/03 大量 K 最低 98.00（量 9.0 倍）<\/title>/.test(on), "第 45 根破①↓（綠）");
    assert.ok(!off.includes("kk-box") && !off.includes("kk-b"), "關掉不畫");
    // 進場選項：同一份事件 → 第 36 根多進（keyk），預設（均線排列）結果不變
    const pk = lib3.normParams({ entry: "keyk", stop: "pct", exit_ma: false, vol_exit: false }).p, r = lib3.backtest(d.history, n, pk);
    const all = r.trades.concat(r.open ? [r.open] : []), e0 = kk.ev.find((e) => e.k >= lib3.WARM);
    assert.ok(all.length && all[0].entry_i === e0.k && all[0].side === e0.dir && all.every((x) => kk.ev.some((e) => e.k === x.entry_i && e.dir === x.side)), "keyk：進場都在關鍵 K 事件那根、第一筆＝暖身後第一個事件");
    const ex = lib3.explainEntry(r, pk, all[0]);
    assert.ok(ex.rows[0][1].includes("大量 K 最") && !JSON.stringify(ex).match(/NaN|undefined/), JSON.stringify(ex));
    assert.strictEqual(lib3.normParams({}).p.entry, "ma"); assert.ok(lib3.normParams({ entry: "x" }).errors.entry);
    assert.ok(lib3.ruleText(pk).entry.startsWith("突破／跌破關鍵 K"), "規則文字");
    const draft = lib3.normParams({ entry: "keyk" }).p, props = { draft, set: () => {}, errors: {}, status: "", saved: [], active: null, nm: "", setNm: () => {}, rn: null, setRn: () => {}, msg: "" };
    const rp = renderToString(React.createElement(P.RulePanel, { ...props, noVol: false })), rpn = renderToString(React.createElement(P.RulePanel, { ...props, noVol: true }));
    assert.ok(rp.includes("突破／跌破關鍵 K") && /data-k="fresh_n" disabled=""/.test(rp) && /data-k="side_ma" disabled=""/.test(rp) && /data-k="vol_on" disabled=""/.test(rp), "選關鍵 K：排列／量比／同側停用");
    assert.ok(/disabled="" data-k="entry-keyk"/.test(rpn) && rpn.includes("此標的沒有成交量：突破／跌破關鍵 K 不可用"), "沒量：選項不可用");
    const st = {};
    globalThis.localStorage = { getItem: (k) => (k in st ? st[k] : null), setItem: (k, v) => { st[k] = String(v); }, removeItem: (k) => { delete st[k]; } };
    assert.strictEqual(P.readKk(), true, "沒存過＝開");
    st.yoda_ta_kk = "0"; assert.strictEqual(P.readKk(), false);
    globalThis.localStorage = { getItem: () => { throw new Error("blocked"); } };
    assert.strictEqual(P.readKk(), true);
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(raw.includes('["kk", "關鍵K", kkOn, pickKk, ') && raw.includes("kkOn={kkOn}") && raw.includes("kk={kk}"), "工具列按鈕接到圖");
  });
  await t("止漲訊號（12-02 v2；12-03 鈕改「止漲止跌」、改綠色系）：一顆開關預設關（yoda_ta_kstop 存 1 才開）、只在日K；只有確認寫綠字＋綠虛線到 ▲，等待中淡綠點／被推翻灰點（同一根往上疊）；說明有「回測都沒有有效」", async () => {
    const st = {};
    globalThis.localStorage = { getItem: (k) => (k in st ? st[k] : null), setItem: (k, v) => { st[k] = String(v); }, removeItem: (k) => { delete st[k]; } };
    assert.strictEqual(P.readKs(), false, "沒存過＝關");
    st.yoda_ta_kstop = "1"; assert.strictEqual(P.readKs(), true);
    globalThis.localStorage = { getItem: () => { throw new Error("blocked"); } };
    assert.strictEqual(P.readKs(), false);
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(raw.includes('["ks", "止漲止跌", ksOn, pickKs, tf === "D" ? "" : "只在日K"') && !raw.includes("止漲訊號\", ksOn") && raw.includes("ksOn={ksOn}") && raw.includes("ks={ks}"), "工具列按鈕接到圖");
    assert.ok(raw.includes('tf === "D" ? "" : "只在日K", tf === "D" ? KS_BTN : KS_ONLY_D]') && raw.includes('const KS_ONLY_D = "止漲止跌只在日K顯示（回測只做日K）";')
      && raw.includes('if (!(ksOn && d.tf === "D")) return null;'), "只在日K：非日K 不算、〔圖層▾〕那列變灰＋原因");
    const d = mkD(), full = P.fullSeries(d), N = full.bars.length, a = N - 40;
    const ks = [{ i: a + 5, t: full.bars[a + 5].t, type: "long_black", label: "長黑", hi: 1, lo: 1, high: true, stage: "confirm", si: a + 8 },
      { i: a + 5, t: full.bars[a + 5].t, type: "engulf", label: "吞噬", hi: 1, lo: 1, high: true, stage: "release", si: a + 6 },
      { i: a + 20, t: full.bars[a + 20].t, type: "doji", label: "十字", hi: 1, lo: 1, high: true, stage: "pending", si: null }];
    const h = renderToString(React.createElement(P.KChart, { d, full, smas: [], a, b: N, gaps: [], islands: [], rolls: [], ks })).replace(/<!-- -->/g, "");
    const txt = [...h.matchAll(/<text class="ks-t" x="([-\d.]+)" y="([-\d.]+)"[^>]*style="fill:(#\w+)"[^>]*>([^<]+)</g)].map((m) => [+m[1], +m[2], m[3], m[4]]);
    assert.deepStrictEqual(txt.map((x) => x[3] + x[2]), ["長黑#1fbf3f"], "只有確認寫字（深綠）：" + JSON.stringify(txt));
    const dots = [...h.matchAll(/<g class="ks-d"[^>]*data-stage="(\w+)"[^>]*><circle cx="([-\d.]+)" cy="([-\d.]+)" r="6"[^>]*><\/circle><circle[^>]*r="3" fill="(#\w+)"/g)].map((m) => [m[1], +m[2], +m[3], m[4]]);
    assert.deepStrictEqual(dots.map((x) => x[0] + x[3]).sort(), ["pending#c2f5b0", "release#8b96a5"], "等待中淡綠點、被推翻灰點：" + JSON.stringify(dots));
    assert.ok(/<g class="ks-d" data-tip="ks"/.test(h), "小點滑過有說明（data-tip）");
    const P2 = renderToString(React.createElement(P.KChart, { d, full, smas: [], a, b: N, gaps: [], islands: [], rolls: [],
      ks: [ks[0], { ...ks[1], stage: "pending", si: null }, { ...ks[1], type: "doji", label: "十字", stage: "release", si: a + 6 }] })).replace(/<!-- -->/g, "");
    const d2 = [...P2.matchAll(/<g class="ks-d"[^>]*><circle cx="([-\d.]+)" cy="([-\d.]+)"/g)].map((m) => [+m[1], +m[2]]);
    assert.ok(d2.length === 2 && d2[0][0] === d2[1][0] && Math.abs(d2[0][1] - d2[1][1]) >= 7, "同一根兩個點往上疊、不重疊：" + JSON.stringify(d2));
    assert.ok((h.match(/class="ks-ln"/g) || []).length === 1 && (h.match(/class="ks-a"/g) || []).length === 1, "只有確認那筆拉線＋▲");
    const off = renderToString(React.createElement(P.KChart, { d, full, smas: [], a, b: N, gaps: [], islands: [], rolls: [] }));
    assert.ok(!off.includes("ks-t") && !off.includes("ks-ln"), "關掉＝不畫");
    const lg = [...h.matchAll(/<(text|circle) class="ckey"[^>]*?(?:data-kslg=""[^>]*)?style="fill:(#\w+)"[^>]*>([^<]*)<|<circle cx="[-\d.]+" cy="[-\d.]+" r="3" fill="(#\w+)" stroke="#0b0f15" stroke-width="1"><\/circle>/g)]
      .map((m) => (m[4] ? "●" + m[4] : m[3])).filter((x) => /^●|止|確認|等待|推翻|｜/.test(x));
    lg.splice(lg.indexOf("被推翻") + 1);   // 後面是圖上的訊號小點
    assert.deepStrictEqual(lg, ["止漲", "●#1fbf3f", "確認", "●#c2f5b0", "等待", "｜止跌", "●#ff2a2a", "確認", "●#ffc2c2", "等待", "｜", "●#8b96a5", "被推翻"],
      "顏色說明一行（12-03）：止漲 ●確認 ●等待｜止跌 ●確認 ●等待｜●被推翻（真的色點）：" + JSON.stringify(lg));
    assert.ok(h.includes("data-kslg") && !off.includes("data-kslg") && !off.includes(">｜止跌<"), "開著（ks 有值＝開關開＋日K）圖上線名列多一行顏色說明；關掉／非日K（ks＝null）沒有");
    assert.ok(raw.includes("八種型態都沒有「有效」；只能當「該開始注意」，不是賣訊號"), "說明有回測結論");
  });
  await t("止漲訊號確認字再瘦身（12-02 v3；12-03 起綠色系）：確認距上一個確認字 ≤10 根改同段確認點（鏈式、錨＝上一個確認字；剛好 10 根＝點、11 根＝字）；點不拉線、滑過有說明", async () => {
    const { ksGroup } = ksLib.exports;
    const C = (i, type = "long_black", label = "長黑") => ({ i, t: "d" + i, type, label, stage: "confirm" });
    const g = ksGroup([C(0), C(0, "doji", "十字"), { ...C(3), stage: "release" }, C(10), C(11), { ...C(15), stage: "pending" }, C(21), C(22), C(32), C(33)]);
    assert.deepStrictEqual(g.map((e) => [e.i, e.stage, e.near ? e.near.i : null]),
      [[0, "confirm", null], [0, "confirm", 0], [3, "release", null], [10, "confirm", 0], [11, "confirm", null], [15, "pending", null], [21, "confirm", 11], [22, "confirm", null], [32, "confirm", 22], [33, "confirm", null]],
      "同根＝紅點；距錨 10 根＝紅點、11 根＝新紅字；錨只換成紅字（21 距 11＝10 → 紅點，22 距 11＝11 → 紅字）；現象／解除不參與");
    assert.ok(g[1].near.t === "d0" && g[1].near.label === "長黑", "near 帶錨的日期與型態");
    const d = mkD(), full = P.fullSeries(d), N = full.bars.length, a = N - 40;
    const K = (i, type, label, si) => ({ i: a + i, t: full.bars[a + i].t, type, label, hi: 1, lo: 1, high: true, stage: "confirm", si: a + si });
    const ks = ksGroup([K(2, "long_black", "長黑", 4), K(12, "upper_shadow", "上影", 14), K(13, "engulf", "吞噬", 15)]);
    const h = renderToString(React.createElement(P.KChart, { d, full, smas: [], a, b: N, gaps: [], islands: [], rolls: [], ks })).replace(/<!-- -->/g, "");
    const txt = [...h.matchAll(/<text class="ks-t"[^>]*>([^<]+)</g)].map((m) => m[1]);
    assert.deepStrictEqual(txt, ["長黑", "吞噬"], "10 根（上影）＝紅點、11 根（吞噬）＝紅字：" + JSON.stringify(txt));
    assert.ok((h.match(/class="ks-ln"/g) || []).length === 2 && (h.match(/class="ks-a"/g) || []).length === 2, "紅點那筆不拉線、不畫 ▲");
    assert.ok(/<g class="ks-d" data-tip="ks" data-i="\d+" data-type="upper_shadow" data-stage="confirm"><circle[^>]*><\/circle><circle[^>]*fill="#1fbf3f"/.test(h), "上影畫深綠點（12-03 改色）、滑過有說明");
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(raw.includes('...(e.near ? [["同一段前面已有確認", String(e.near.t) + " " + e.near.label]] : [])') && raw.includes("ksGroup(kstopSignals("), "說明加「同一段前面已有確認」、ChartArea 接 ksGroup");
  });
  await t("止跌訊號（Yoda 12-03）：止漲的價格翻轉鏡像（Python 正本小段對帳兩個方向 0 差異）；底部島讀引擎 bottom；畫在 K 下方、紅色系（紅字＋K 上方紅虛線到 ▼、淡紅點、灰點）；兩方向各自分組；說明有門檻與「不能當買進訊號」", async () => {
    const KS = require.cache[ksLib.id].exports;
    // 1. 對帳：tests/fixtures/ta_kstop_parity.json＝TWII／NDX 各 320 根，kstop.py＋kfall.py 直接在這段上跑（產生器 scratchpad kfall_ta/gen_fixture.py；全歷史 19,562＋21,335 筆對帳在 kfall_ta/kfall_check.cjs）
    const FX = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "fixtures", "ta_kstop_parity.json"), "utf8"));
    let nUp = 0, nDn = 0, nIsl = 0;
    for (const [code, f] of Object.entries(FX)) {
      const o = { market: f.market, islands: f.islands }, sd = (e) => (e.si == null ? null : f.bars[e.si].t);
      const key = (r) => JSON.stringify(r), srt = (a) => a.map(key).sort();
      const up = KS.kstopSignals(f.bars, o).map((e) => [e.t, e.type, e.stage, sd(e), e.hi, e.lo, e.high]);
      const dn = KS.kfallSignals(f.bars, o).map((e) => [e.t, e.type, e.stage, sd(e), e.hi, e.lo, e.low]);
      assert.deepStrictEqual(srt(up), srt(f.up), code + " 止漲逐筆");
      assert.deepStrictEqual(srt(dn), srt(f.dn), code + " 止跌逐筆");
      nUp += up.length; nDn += dn.length; nIsl += dn.filter((r) => r[1] === "island_bottom").length;
    }
    assert.ok(nUp > 300 && nDn > 400 && nIsl >= 5, "小段要有足夠訊號（含底部島）：" + [nUp, nDn, nIsl]);
    assert.deepStrictEqual(KS.KF_TYPES.map((x) => x[1]), ["下影線", "十字", "紡錘", "長紅", "倒錘", "多頭吞噬", "貫穿線", "晨星", "底部島"], "九種名稱");
    // 2. 底部島：訊號根＝i1＋1、推翻門檻（lo）＝i0…i1＋1 最低、確認門檻（hi）＝訊號日最高；頂部島不算進止跌
    const kb = Array.from({ length: 30 }, (_, i) => ({ t: "2026-01-" + String(i + 1).padStart(2, "0"), o: 200 - i, h: 201 - i, l: 199 - i, c: 199.5 - i }));
    const bi = (islands) => KS.kfallSignals(kb, { market: "tw", islands }).filter((e) => e.type === "island_bottom");
    assert.deepStrictEqual(bi([{ kind: "bottom", i0: 10, i1: 12 }]).map((e) => [e.i, e.lo, e.hi, e.label, e.dn]), [[13, 186, 188, "底部島", true]], "底部島：i1＋1、組合最低、訊號日最高");
    assert.deepStrictEqual(bi([{ kind: "top", i0: 10, i1: 12 }, { kind: "bottom", i0: 27, i1: 29 }]), [], "頂部島、B 缺口不在已定案 K 內的不算");
    assert.deepStrictEqual(bi(undefined), [], "沒給 islands＝沒有島訊號、不崩");
    // 3. 畫：同一根一個止漲確認＋一個止跌確認 → 止漲綠字在上、止跌紅字在下；止跌虛線往上走、▼ 朝下、紅色
    const d = mkD(), full = P.fullSeries(d), N = full.bars.length, a = N - 40;
    const S = (i, type, label, stage, si, dn) => ({ i: a + i, t: full.bars[a + i].t, type, label, hi: 1, lo: 1, [dn ? "low" : "high"]: true, stage, si: si == null ? null : a + si, ...(dn ? { dn: true } : {}) });
    const ks = [...KS.ksGroup([S(5, "long_black", "長黑", "confirm", 8)]),
      ...KS.ksGroup([S(5, "long_red", "長紅", "confirm", 9, 1), S(9, "doji", "十字", "confirm", 12, 1), S(20, "piercing", "貫穿線", "pending", null, 1), S(25, "engulf_bull", "多頭吞噬", "release", 27, 1)])];
    const h = renderToString(React.createElement(P.KChart, { d, full, smas: [], a, b: N, gaps: [], islands: [], rolls: [], ks })).replace(/<!-- -->/g, "");
    const txt = [...h.matchAll(/<text class="ks-t" x="([-\d.]+)" y="([-\d.]+)"[^>]*style="fill:(#\w+)"[^>]*>([^<]+)</g)].map((m) => [m[4], m[3], +m[2]]);
    assert.deepStrictEqual(txt.map((x) => x[0] + x[1]), ["長黑#1fbf3f", "長紅#ff2a2a"], "止跌確認寫紅字；十字距上一個止跌字 4 根＝紅點：" + JSON.stringify(txt));
    assert.ok(txt[0][2] < txt[1][2], "止漲字在上、止跌字在下：" + JSON.stringify(txt));
    const lb = full.bars[a + 5], X0 = /<path class="ks-ln" d="M([-\d.]+),([-\d.]+)V([-\d.]+)H/g, ln = [...h.matchAll(X0)].map((m) => [+m[2], +m[3]]);
    assert.ok(ln.length === 2 && ln[0][1] > ln[0][0] && ln[1][1] < ln[1][0], "止漲虛線往下、止跌虛線往上：" + JSON.stringify(ln) + lb.t);
    assert.ok(/<path class="ks-ln"[^>]*stroke="#ff2a2a"/.test(h) && /<path class="ks-ln"[^>]*stroke="#1fbf3f"/.test(h), "虛線顏色跟方向");
    assert.ok(/<path class="ks-a" d="M[-\d.]+,[-\d.]+l-4\.5,-7h9z" fill="#ff2a2a"[^>]*data-dn="1"/.test(h) && /<path class="ks-a" d="M[-\d.]+,[-\d.]+l-4\.5,7h9z" fill="#1fbf3f"/.test(h), "止跌 ▼ 紅、止漲 ▲ 綠");
    const dots = [...h.matchAll(/<g class="ks-d"[^>]*data-type="(\w+)" data-stage="(\w+)"( data-dn="1")?><circle cx="([-\d.]+)" cy="([-\d.]+)" r="6"[^>]*><\/circle><circle[^>]*r="3" fill="(#\w+)"/g)].map((m) => [m[1], m[2], !!m[3], +m[5], m[6]]);
    assert.deepStrictEqual(dots.map((x) => x[0] + ":" + x[4]).sort(), ["doji:#ff2a2a", "engulf_bull:#8b96a5", "piercing:#ffc2c2"], "止跌：同段確認紅點、等待中淡紅點、被推翻灰點：" + JSON.stringify(dots));
    const pierce = dots.find((x) => x[0] === "piercing"), up1 = renderToString(React.createElement(P.KChart, { d, full, smas: [], a, b: N, gaps: [], islands: [], rolls: [],
      ks: [{ ...ks.find((x) => x.type === "piercing"), dn: undefined }] })).replace(/<!-- -->/g, "");
    const upDot = +up1.match(/<g class="ks-d"[^>]*><circle cx="[-\d.]+" cy="([-\d.]+)"/)[1];
    assert.ok(pierce[3] > upDot, "同一根：止跌小點在 K 下方、止漲小點在 K 上方（" + pierce[3] + "／" + upDot + "）");
    // 4. 兩方向各自分組（頁面兩次 ksGroup）；說明
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(raw.includes("...ksGroup(kstopSignals(kb, o).filter((e) => e.high)), ...ksGroup(kfallSignals(kb, o).filter((e) => e.low))"), "ksGroup 兩方向各自算、只畫高檔止漲／低檔止跌");
    const info = P.kfInfo({ ...S(5, "long_red", "長紅", "confirm", 9, 1), hi: 123.4, lo: 110.5 }, full.bars, "D", N);
    const rows = Object.fromEntries(info.rows);
    assert.ok(info.title === full.bars[a + 5].t + "｜止跌訊號・長紅" && info.status === "確認" && info.cls === "kf-confirm" && rows["確認門檻"] === "訊號日最高 123.40" && rows["推翻門檻"] === "組合最低 110.50"
      && rows["訊號日"].includes("長紅") && rows["注意"] === "止跌訊號只是 K 線出現可能止跌的型態，提醒該開始注意；過去回測確認後的表現跟一般低檔日差不多，不能當買進訊號。", JSON.stringify(info));
    assert.strictEqual(P.kfInfo({ ...S(20, "piercing", "貫穿線", "pending", null, 1) }, full.bars, "D", N).status, "等待中");
    assert.strictEqual(P.kfInfo({ ...S(25, "engulf_bull", "多頭吞噬", "release", 27, 1) }, full.bars, "D", N).status, "被推翻");
    assert.strictEqual(P.ksInfo(ks[0], full.bars, "D", N).title, ks[0].t + "｜止漲訊號・長黑", "止漲說明不變");
    // 6. 止漲說明用語跟止跌、圖例統一（Yoda 12-03 全部做）：等待中／被推翻，10 天滿沒結果＝等待中（10 天內沒有結果）；確認那筆列「訊號日」
    const ksR = (o, nf) => P.ksInfo({ ...S(20, "doji", "十字", "pending", null), hi: 2, lo: 1, ...o }, full.bars, "D", nf);
    const kp = ksR({}, N), kr = ksR({ stage: "release", si: a + 23 }, N), kc = ksR({ stage: "confirm", si: a + 22 }, N), k10 = ksR({}, a + 31), kw = ksR({}, a + 25);
    assert.ok(kp.status === "等待中" && kr.status === "被推翻" && kc.status === "確認", [kp.status, kr.status, kc.status].join("／"));
    const r3 = (x) => Object.fromEntries(x.rows)["三段式"];
    assert.ok(r3(kr).endsWith("＝被推翻") && r3(k10).endsWith("＝等待中（10 天內沒有結果）") && r3(kw).includes("還沒確認也沒被推翻") && r3(kw).endsWith("＝被推翻"), [r3(kr), r3(k10), r3(kw)].join("｜"));
    assert.ok(Object.fromEntries(kc.rows)["訊號日"].includes("十字") && !("現象日" in Object.fromEntries(kc.rows)), "確認那筆列「訊號日」");
    assert.ok(!/現象|解除|未決/.test(JSON.stringify([kp, kr, kc, k10, kw])), "止漲說明不再有現象／解除／未決");
    // 7. 確認連線改點線（跟停損虛線 6-4 分開）：止漲、止跌都是 1 3＋圓頭
    for (const m of h.matchAll(/<path class="ks-ln"[^>]*>/g)) assert.ok(m[0].includes('stroke-dasharray="1 3"') && m[0].includes('stroke-linecap="round"') && !m[0].includes('"3 2"'), m[0]);
    // 8. 手機感應圈：每顆小點多一圈 r9 透明 .ks-hit（ta.css 平常 display:none、只在 pointer:coarse 顯示）；圈互疊時取最近的點
    const hits = [...h.matchAll(/<g class="ks-d"[^>]*>(.*?)<\/g>/g)].map((m) => m[1]);
    assert.ok(hits.length === 3 && hits.every((g) => /<circle class="ks-hit" cx="[-\d.]+" cy="[-\d.]+" r="9" fill="transparent" pointer-events="all"><\/circle>$/.test(g)), "每顆點最後一圈是 r9 感應圈：" + JSON.stringify(hits));
    const css = fs.readFileSync(path.join(ROOT, "app", "ta", "ta.css"), "utf8");
    assert.ok(css.includes("svg.ta-k .ks-hit{display:none} @media (pointer:coarse){svg.ta-k .ks-hit{display:inline}}"), "感應圈只在觸控（pointer:coarse）顯示，桌機滑鼠照舊");
    assert.strictEqual(P.ksNear([[10, 10, "A"], [10, 17, "B"], [10, 24, "C"]], 11, 15), "B", "最近的點（不是最上層的）");
    assert.strictEqual(P.ksNear([[10, 10, "A"], [10, 17, "B"]], 10, 12), "A");
    assert.strictEqual(P.ksNear([], 0, 0), null);
    assert.ok(raw.includes('ev.target.classList.contains("ks-hit")') && raw.includes("ksNear(dxy, p.x, p.y)"), "只有點到感應圈（手機）才改取最近，滑鼠滑過照舊");
    assert.ok(Object.fromEntries(P.kfInfo({ ...S(20, "piercing", "貫穿線", "pending", null, 1) }, full.bars, "D", a + 31).rows)["三段式"].endsWith("＝等待中（10 天內沒有結果）"), "10 天已滿沒結果：三段式跟狀態同一個詞（等待中）");
    // 5. ▼ 進避讓（12-03 審查）：兩個止跌確認同一天確認（同段不分組的情況直接給 near:null），第二個 ▼ 不能疊在第一個 ▼ 上（舊版只錯開橫線 5px、▼ 高 7px 會疊）
    const h2 = renderToString(React.createElement(P.KChart, { d, full, smas: [], a, b: N, gaps: [], islands: [], rolls: [],
      ks: [{ ...S(5, "long_red", "長紅", "confirm", 9, 1), near: null }, { ...S(7, "inv_hammer", "倒錘", "confirm", 9, 1), near: null }] })).replace(/<!-- -->/g, "");
    const av = [...h2.matchAll(/<path class="ks-a" d="M([-\d.]+),([-\d.]+)l-4\.5,-7h9z"/g)].map((m) => [+m[1], +m[2]]);
    assert.ok(av.length === 2 && av[0][0] === av[1][0] && Math.abs(av[0][1] - av[1][1]) >= 7, "同一根兩個 ▼ 不重疊：" + JSON.stringify(av));
  });
  await t("⛔ 四步永久刪（Yoda 11-24）：page.jsx／lib 不得再有「空方四步」「多方四步」「空1」「多1」標籤、ta-4step 匯入；舊 localStorage key 載入時刪", async () => {
    const files = [path.join(ROOT, "app", "ta", "page.jsx"), ...fs.readdirSync(path.join(ROOT, "lib")).filter((f) => /\.(js|jsx|mjs)$/.test(f)).map((f) => path.join(ROOT, "lib", f))];
    for (const f of files) {
      const x = fs.readFileSync(f, "utf8");
      for (const bad of ["空方四步", "多方四步", "空1", "多1", "ta-4step", "fourStep"]) assert.ok(!x.includes(bad), path.basename(f) + " 不該再有「" + bad + "」");
    }
    assert.ok(!fs.existsSync(path.join(ROOT, "lib", "ta-4step.js")), "lib/ta-4step.js 要刪掉");
    const st = { yoda_ta_s4: "1", yoda_ta_l4: "0", yoda_ta_b5: "1", yoda_ta_c5: "1", yoda_ta_b5co_gone: "[]", yoda_ta_kk: "1" };
    globalThis.localStorage = { getItem: (k) => (k in st ? st[k] : null), setItem: (k, v) => { st[k] = String(v); }, removeItem: (k) => { delete st[k]; } };
    P.dropOld4();
    assert.deepStrictEqual(st, { yoda_ta_kk: "1" }, "刪四步兩個＋五階段三個舊 key（12-03），別的不動");
    globalThis.localStorage = { removeItem: () => { throw new Error("blocked"); } };
    P.dropOld4();   // localStorage 不能用不崩
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(raw.includes("useEffect(dropOld4, [])"), "載入時刪");
  });
  await t("⛔ 五階段永久刪（Yoda 12-03）：反彈／修正兩顆鈕、組名「五階段」、圖上 1～5／彈均／彈線／修均／修線、支撐／防線／停損階梯、info5 浮框、反彈五階段共振（短／中閃爍）、yoda_ta_b5／c5／b5co_gone 讀寫、lib/ta-5stage.js 都不存在；1H／4H 共振照舊", async () => {
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8"), css = fs.readFileSync(path.join(ROOT, "app", "ta", "ta.css"), "utf8");
    assert.ok(!fs.existsSync(path.join(ROOT, "lib", "ta-5stage.js")), "lib/ta-5stage.js 要刪掉");
    for (const f of [path.join(ROOT, "app", "ta", "page.jsx"), ...fs.readdirSync(path.join(ROOT, "lib")).filter((f) => /\.(js|jsx|mjs)$/.test(f)).map((f) => path.join(ROOT, "lib", f))]) {
      const x = fs.readFileSync(f, "utf8");
      for (const bad of ["ta-5stage", "fiveStage", "co5Short", "info5", "line5Info", "step5Name", "b5On", "c5On", "co5", "S5C", "data-b5", "data-c5", "\"s5\""]) assert.ok(!x.includes(bad), path.basename(f) + " 不該再有「" + bad + "」");
    }
    assert.ok(!/>反彈<\/button>|>修正<\/button>|>五階段<|aria-label="反彈五階段"|aria-label="修正五階段"/.test(raw), "工具列不得再有反彈／修正鈕與組名「五階段」");
    assert.ok(!/B5_KEY|C5_KEY|CO5_GONE_KEY|readB5|readC5|readCo5Gone/.test(raw) && !/lsSet\("yoda_ta_(b5|c5|b5co_gone)"/.test(raw), "五階段的 localStorage 讀寫拿掉（只剩載入時刪舊 key）");
    assert.ok(!/s4t|s4box|s4lead|s4hit|s5l|s5co|s5t-|b-co5/.test(css), "ta.css 五階段樣式拿掉");
    assert.ok(raw.includes("mtfBlink(") && raw.includes("dropBlink"), "1H／4H 共振（交易規則回測）照舊");
    const G = JSON.parse(fs.readFileSync(path.join(__dirname, "ta_5stage_nq4h.json"), "utf8")), n = G.bars.length, col = (k) => G.bars.map((x) => x[k]);
    const d = { tf: "4H", bars_completed: n, history: { n, t: col(0), o: col(1), h: col(2), l: col(3), c: col(4), v: col(5) }, symbol: { market: "fut", yahoo: "NQ=F" },
      chart: { bars: [], overlays: { gaps: { cols: [], rows: [] }, islands: [] }, legend: [] }, signals: {} };
    const full = P.fullSeries(d), h = renderToString(React.createElement(P.KChart, { d, full, smas: [], a: n - 150, b: n, gaps: [], islands: [], rolls: [], onTip: () => {}, kk: P.keyKAll(full, n), f5: { s: [], l: [] } })).replace(/<!-- -->/g, "");
    assert.ok(!/s5l|s4t|data-step=|s5co|(彈|修)(均|線)</.test(h), "圖上不再畫五階段（舊 prop 傳進來也不畫）");
  });
  await t("市場標籤：美國期貨・CME／指數／台股／美股·NASDAQ·ETF；怪值不崩", async () => {
    assert.strictEqual(P.mktBadge({ market: "fut", exchange: "CME" }), "美國期貨・CME");
    assert.strictEqual(P.mktBadge({ market: "fut", exchange: "NYMEX" }), "美國期貨・NYMEX");
    assert.strictEqual(P.mktBadge({ market: "us", type: "INDEX", exchange: "Nasdaq" }), "指數");
    assert.strictEqual(P.mktBadge({ market: "tw", exchange: "Taipei Exchange" }), "台股·Taipei Exchange");
    assert.strictEqual(P.mktBadge({ market: "us", exchange: "NasdaqGS", type: "ETF" }), "美股·NasdaqGS·ETF");
    assert.strictEqual(P.mktBadge(null), ""); assert.strictEqual(P.mktBadge("x"), "");
  });
  await t("換月：rolls 在區間內 → 灰色虛線＋「換月」；沒有 rolls（舊回應）或壞值 → 照畫不崩", async () => {
    const html = chartHtml(mkD({ rolls: [{ i: 40, t: "2026-02-13", dir: "up", step_pct: 0.9, label: "換月" }] }));
    assert.ok(html.includes("換月") && html.includes('data-roll="2026-02-13"'), "沒畫換月");
    for (const r of [undefined, null, "x", [null, { i: "a" }, { i: 999 }, { i: -3 }]]) {
      const h = chartHtml(mkD(r === undefined ? {} : { rolls: r }));
      assert.ok(h.includes("<svg") && !h.includes("data-roll"), String(r));
    }
  });
  await t("沒有成交量：has_volume=false 或（舊回應）量全 null → 量區寫「此標的沒有成交量」；有量照舊", async () => {
    assert.strictEqual(P.noVolume(mkD({ hv: false })), true);
    assert.strictEqual(P.noVolume(mkD({ noVol: true })), true);
    assert.strictEqual(P.noVolume(mkD({})), false);
    assert.strictEqual(P.noVolume(mkD({ hv: true })), false);
    assert.strictEqual(P.noVolume({ chart: {} }), false); assert.strictEqual(P.noVolume(null), false);
    const h1 = chartHtml(mkD({ noVol: true, symbol: { market: "us", type: "INDEX" } }));
    assert.ok(h1.includes("此標的沒有成交量") && !h1.includes(">量<"), "量區沒換字");
    const h2 = chartHtml(mkD({}));
    assert.ok(!h2.includes("此標的沒有成交量") && h2.includes("量（口）"), "期貨量單位");
  });
  await t("沒有成交量：③ 關鍵K 顯示「此標的沒有成交量」；規則面板兩處提示、量的格子停用", async () => {
    const tv = renderToString(React.createElement(P.KeyKList, { view: { a: 0, b: 60, from: "a", to: "b", kk: null } }));
    assert.ok(tv.includes("此標的沒有成交量") && tv.includes("③ 關鍵K"), tv);
    const draft = lib3.normParams({}).p, props = { draft, set: () => {}, errors: {}, status: "", saved: [], active: null, nm: "", setNm: () => {}, rn: null, setRn: () => {}, msg: "" };
    const on = renderToString(React.createElement(P.RulePanel, { ...props, noVol: true }));
    assert.strictEqual((on.match(/此標的沒有成交量：量的條件不套用/g) || []).length, 2, "提示要在量比進場、爆量出場兩處");
    assert.ok(/data-k="vol_on" disabled=""/.test(on) && /data-k="vol_exit" disabled=""/.test(on), "勾選框要停用");
    const off = renderToString(React.createElement(P.RulePanel, { ...props, noVol: false }));
    assert.ok(!off.includes("此標的沒有成交量") && !/disabled=""/.test(off));
  });
  await t("沒有成交量：回測與規則文字不套用量的條件，面板參數不改；有交易", async () => {
    const p = lib3.normParams({}).p;
    const w = P.withTrade(mkD({ noVol: true }), p);
    assert.strictEqual(w.trade.p.vol_on, false); assert.strictEqual(w.trade.p.vol_exit, false); assert.strictEqual(p.vol_on, true);
    assert.ok(w.rules.entry.includes("不看量") && !w.rules.exit.includes("爆量"), w.rules.entry);
    const raw = lib3.backtest(w.history, w.bars_completed, p), off = lib3.backtest(w.history, w.bars_completed, { ...p, vol_on: false, vol_exit: false });
    assert.deepStrictEqual(raw.trades.map((x) => [x.entry_i, x.exit_i, x.why]), off.trades.map((x) => [x.entry_i, x.exit_i, x.why]));
    assert.strictEqual(lib3.hasVolume([null, 0, NaN]), false); assert.strictEqual(lib3.hasVolume([null, 5]), true); assert.strictEqual(lib3.hasVolume([null, 5], 1), false);
    const w2 = P.withTrade(mkD({}), p);
    assert.strictEqual(w2.trade.p.vol_on, true);
  });
  await t("記號旁的字（多進／出場原因）滑過也出說明：帶 data-tip＋滑鼠事件、aria-hidden、不可 tab（11-13）", async () => {
    const w = P.withTrade(mkD({}), { ...lib3.normParams({}).p, vol_on: false, fresh_n: 1 });
    assert.ok(w.trade.trades.length > 0, "測資沒有交易");
    const tips = [];
    const full = P.fullSeries(w);
    const el = P.KChart({ d: w, full, smas: [], a: 0, b: full.bars.length, gaps: [], islands: [], rolls: [], onTip: (k, t) => tips.push(k) });
    const flat = [], walk = (x) => { if (Array.isArray(x)) x.forEach(walk); else if (x && x.props) { flat.push(x); walk(x.props.children); } };
    walk(el);
    const labs = flat.filter((x) => x.type === "text" && /\bmk-lab\b/.test(x.props.className || ""));
    assert.ok(labs.some((x) => /\bte\b/.test(x.props.className)) && labs.some((x) => /\btx\b/.test(x.props.className)), "進場／出場字沒掛上");
    for (const x of labs) {
      assert.ok(x.props["data-tip"] && x.props["aria-hidden"] === "true" && x.props.tabIndex === undefined, JSON.stringify(Object.keys(x.props)));
      x.props.onMouseEnter({ clientX: 1, clientY: 1 });
    }
    assert.ok(tips.includes("entry") && tips.includes("exit"), tips.join());
  });
  await t("出場跟進場成對（11-17）：字寫多出／空出／多停損／空停損、✕＋字＋連線用進場色；每筆已平倉一條實線、持倉中不畫", async () => {
    const w = P.withTrade(mkD({}), { ...lib3.normParams({}).p, vol_on: false, fresh_n: 1 });
    const full = P.fullSeries(w), tr = w.trade.trades;
    const el = P.KChart({ d: w, full, smas: [], a: 0, b: full.bars.length, gaps: [], islands: [], rolls: [] });
    const flat = [], walk = (x) => { if (Array.isArray(x)) x.forEach(walk); else if (x && x.props) { flat.push(x); walk(x.props.children); } };
    walk(el);
    const col = (s) => (s === 1 ? "#e0525e" : "#3fae7a"), txt = (x) => [].concat(x.props.children).join("");
    const tx = flat.filter((x) => x.type === "text" && /\btx\b/.test(x.props.className || ""));
    assert.ok(tx.length > 0 && tx.every((x) => /^(多出|空出|多停損|空停損) |^(多|空)(停損)? [\d.,]+→/.test(txt(x))), tx.map(txt).join("|"));
    assert.ok(!tx.some((x) => /^(出場|停損) /.test(txt(x))), "還有舊的「出場／停損」字");
    assert.ok(tx.some((x) => txt(x)[0] === "多") && tx.some((x) => txt(x)[0] === "空"), "測資要有多單也有空單");
    const links = flat.filter((x) => x.type === "line" && x.props.className === "trlink");
    assert.strictEqual(links.length, tr.length, "每筆已平倉一條線");
    assert.ok(!flat.some((x) => x.props.className === "trbox"), "淡色框要拿掉");
    for (const L of links) assert.ok(L.props.stroke === col(L.props["data-side"]) && L.props.strokeWidth === "2.5" && !L.props.strokeDasharray, JSON.stringify(L.props));
    for (const x of tx) assert.strictEqual(x.props.fill || (x.props.style && x.props.style.fill), col(txt(x).startsWith("多") ? 1 : -1), txt(x));
    // 持倉中：把最後一筆改成未平倉 → 線少一條
    if (tr.length) {
      const w2 = { ...w, trade: { ...w.trade, trades: tr.slice(0, -1), open: { side: tr.at(-1).side, entry: tr.at(-1).entry, entry_i: tr.at(-1).entry_i, entry_t: tr.at(-1).entry_t, stop: tr.at(-1).stop } } };
      const f2 = []; (function wk(x) { if (Array.isArray(x)) x.forEach(wk); else if (x && x.props) { f2.push(x); wk(x.props.children); } })(P.KChart({ d: w2, full, smas: [], a: 0, b: full.bars.length, gaps: [], islands: [], rolls: [] }));
      assert.strictEqual(f2.filter((x) => x.type === "line" && x.props.className === "trlink").length, tr.length - 1, "持倉中不該畫連線");
    }
  });
  await t("出場記號／字／連線（11-17 第三版）：多單賠、空單賺、停損都用進場色；連線兩端＝▲▼ 中心與 ✕ 中心；隔 ≤2 根併成一串；擠遠有引線", async () => {
    const d = mkD({}), c = d.history.c, WS = "停損";
    const mkT = (side, ei, xi, why) => ({ side, entry_i: ei, exit_i: xi, entry: c[ei], exit_px: c[xi], stop: c[ei] * (1 - 0.05 * side), entry_t: "e" + ei, exit_t: "x" + xi,
      pct: ((c[xi] / c[ei] - 1) * 100) * side, pts: (c[xi] - c[ei]) * side, why, label: why });
    const TR = [mkT(1, 5, 15, "破均線"), mkT(-1, 17, 24, "破均線"), mkT(-1, 31, 33, WS), mkT(1, 38, 47, WS), mkT(1, 49, 50, "破均線")];
    assert.ok(TR[0].pct < 0 && TR[1].pct > 0, "測資要有多單賠、空單賺");
    const base = { trades: TR, open: null };
    const w = { ...d, trade: { ...base, ...lib3.chartMarks(base, 0), p: {} } };
    const full = P.fullSeries(w);
    const flat = [], walk = (x) => { if (Array.isArray(x)) x.forEach(walk); else if (x && x.props) { flat.push(x); walk(x.props.children); } };
    walk(P.KChart({ d: w, full, smas: [], a: 0, b: full.bars.length, gaps: [], islands: [], rolls: [] }));
    const col = (s) => (s === 1 ? "#e0525e" : "#3fae7a"), txt = (x) => [].concat(x.props.children).join("");
    const kid = (k, cls) => { const g = flat.find((x) => x.key === k); assert.ok(g, "找不到 " + k); return [].concat(g.props.children).find((x) => x && x.props && x.props.className === cls); };
    const M = (dd) => dd.match(/^M\s*([-\d.]+)\s+([-\d.]+)/).slice(1).map(Number);
    const lab = (cls, i) => flat.filter((x) => x.type === "text" && new RegExp("\\b" + cls + "\\b").test(x.props.className || "") && x.props["data-i"] === i);
    for (const tr of TR) {
      const s = tr.side, C = col(s), nm = JSON.stringify([tr.entry_i, tr.exit_i]);
      // ✕：進場色（不是賺賠色、不是白）
      const xp = kid("mx" + tr.exit_i, "mk-exit");
      assert.strictEqual(xp.props.stroke, C, "✕ 顏色 " + nm);
      // 連線：進場色實線，起點＝三角中心（尖端往內 7px）、終點＝✕ 中心
      const ln = flat.find((x) => x.key === "trk" + tr.entry_i), [ex, ey] = M(kid("me" + tr.entry_i, "mk-entry").props.d), [xx, xy] = M(xp.props.d);
      assert.ok(ln && ln.props.stroke === C && !ln.props.strokeDasharray, "連線顏色 " + nm);
      const close = (u, v) => Math.abs(u - v) < 0.11;
      assert.ok(close(ln.props.x1, ex) && close(ln.props.y1, ey + s * 7), "連線起點≠三角中心 " + nm + JSON.stringify([ln.props.x1, ln.props.y1, ex, ey]));
      assert.ok(close(ln.props.x2, xx + 5) && close(ln.props.y2, xy + 5), "連線終點≠✕ 中心 " + nm + JSON.stringify([ln.props.x2, ln.props.y2, xx + 5, xy + 5]));
      // 字：停損寫多停損／空停損；隔 ≤2 根併成一串（進場處不寫字）；其他分開寫多進／多出
      const te = lab("te", tr.entry_i), tx = lab("tx", tr.exit_i), sd = s === 1 ? "多" : "空";
      assert.strictEqual(tx.length, 1, "出場字 " + nm);
      const T0 = txt(tx[0]);
      assert.strictEqual(tx[0].props.style.fill, C, "出場字顏色 " + nm);
      if (tr.why === WS) assert.ok(T0.startsWith(sd + "停損 "), "停損字樣 " + T0);
      if (tr.exit_i - tr.entry_i <= 2) {
        assert.strictEqual(te.length, 0, "隔 ≤2 根不該另寫進場字 " + nm);
        assert.ok(new RegExp("^" + sd + (tr.why === WS ? "停損" : "") + " [\\d.,]+→[\\d.,]+ [-−+]?[\\d.]+%$").test(T0) && /\btm\b/.test(tx[0].props.className), "合併標籤 " + T0);
      } else {
        assert.strictEqual(te.length, 1, "分開時要有進場字 " + nm);
        assert.ok(txt(te[0]).startsWith(sd + "進 ") && !T0.includes("→"), "分開標籤 " + T0);
        if (tr.why !== WS) assert.ok(T0.startsWith(sd + "出 "), "出場字樣 " + T0);
      }
    }
    assert.ok(!flat.some((x) => x.props.className === "mk-exit" && x.props.stroke === "#ffffff"), "✕ 不能是白色");
    // ▲▼ 畫在 ✕ 後面（不被 ✕ 蓋住）
    const order = flat.filter((x) => /^m[ex]\d/.test(String(x.key))).map((x) => x.key[1]);
    assert.ok(order.lastIndexOf("x") < order.indexOf("e"), order.join(""));
  });
  await t("出場字被擠遠 >20px → 1px 同色引線從字連到記號；沒擠遠就不畫（11-17 第三版）", async () => {
    const d = mkD({}), c = d.history.c;
    // 連續幾筆空單在同一段、互相擠：字一定有被推遠的
    const TR = [];
    for (let i = 20; i < 58; i += 3) TR.push({ side: -1, entry_i: i, exit_i: i + 1, entry: c[i], exit_px: c[i + 1], stop: c[i] * 1.05, entry_t: "e", exit_t: "x", pct: 0.5, pts: 0.5, why: "破均線", label: "破均線" });
    const base = { trades: TR, open: null }, w = { ...d, trade: { ...base, ...lib3.chartMarks(base, 0), p: {} } }, full = P.fullSeries(w);
    const flat = [], walk = (x) => { if (Array.isArray(x)) x.forEach(walk); else if (x && x.props) { flat.push(x); walk(x.props.children); } };
    walk(P.KChart({ d: w, full, smas: [], a: 0, b: full.bars.length, gaps: [], islands: [], rolls: [] }));
    const leads = flat.filter((x) => x.type === "line" && x.props.className === "mk-lead");
    assert.ok(leads.length > 0, "擠在一起卻沒有引線");
    for (const L of leads) {
      assert.ok(L.props.stroke === "#3fae7a" && L.props.strokeWidth === "1", JSON.stringify(L.props));
      assert.ok(Math.hypot(L.props.x2 - L.props.x1, L.props.y2 - L.props.y1) > 12, "引線太短");
    }
    // 第一個測資（字都在原位附近）不畫引線
    const flat0 = []; (function wk(x) { if (Array.isArray(x)) x.forEach(wk); else if (x && x.props) { flat0.push(x); wk(x.props.children); } })(P.KChart({ d: { ...d, trade: { trades: [TR[0]], open: null, ...lib3.chartMarks({ trades: [TR[0]], open: null }, 0), p: {} } }, full, smas: [], a: 0, b: full.bars.length, gaps: [], islands: [], rolls: [] }));
    assert.strictEqual(flat0.filter((x) => x.props.className === "mk-lead").length, 0, "字沒被擠遠不該有引線");
  });
  await t("停損出場的說明多一列「停損由來」（沿用進場說明的寫法）；其他出場沒有", async () => {
    const res = { ctx: { O: [10, 10, 9], H: [11, 11, 10], L: [9, 9, 8], C: [10, 10, 8.5], T: ["a", "b", "c"], M: [[], [], []], XM: [], vr: [], atr: [1, 1, 1] } };
    const pp = { ...lib3.normParams({}).p, stop: "low_n", stop_n: 5, stop_on: "touch" };
    const st = lib3.explainExit(res, pp, { exit_i: 2, entry_i: 1, side: 1, why: "停損", stop: 9, entry: 10, exit_px: 9, pct: -10 });
    const row = st.rows.find((r) => r[0] === "停損由來");
    assert.ok(row && row[1] === "9＝進場時近 5 根（含進場根）的最低點", JSON.stringify(st.rows));
    const atrRow = lib3.explainExit(res, { ...pp, stop: "atr", atr_n: 14, atr_k: 2 }, { exit_i: 2, entry_i: 1, side: 1, why: "停損", stop: 8, entry: 10, exit_px: 8, pct: -20 }).rows.find((r) => r[0] === "停損由來");
    assert.ok(atrRow && atrRow[1].includes("ATR14 1 × 2 倍"), JSON.stringify(atrRow));
    const hold = lib3.explainExit(res, { ...pp, max_hold: 1 }, { exit_i: 2, entry_i: 1, side: 1, why: "持有到期", stop: 9, entry: 10, exit_px: 8.5, pct: -15 });
    assert.ok(!hold.rows.some((r) => r[0] === "停損由來"));
  });
  // lib/ta-live.js（swc 轉 CJS；jwt 同法載入）
  const ldMod = (rel) => { const f = path.join(ROOT, "lib", rel), mm = new Mod(f); mm.filename = f; mm.paths = Mod._nodeModulePaths(ROOT); mm._compile(transformSync(fs.readFileSync(f, "utf8"), opts).code, f); require.cache[f] = mm; mm.loaded = true; return mm.exports; };
  ldMod("jwt.js");
  const LV = ldMod("ta-live.js");
  await t("ta-live：代號格式收期貨／^SOX／中文別名，擋怪字；額度鍵 NQ1!／/NQ＝NQ=F", async () => {
    for (const x of ["2330", "brk.b", "ES=F", "nq1!", "/NQ", "^sox", "小那", "費半", "TXF1!", "2330.TWO"]) assert.ok(LV.cleanSym(x), x);
    for (const x of ["^^X", "A B", "<x>", "ES=F;DROP", "1234567890123", "小那斯達克期貨超長名字"]) assert.strictEqual(LV.cleanSym(x), "", x);
    assert.strictEqual(LV.symKey("NQ1!"), "NQ=F"); assert.strictEqual(LV.symKey("/nq"), "NQ=F"); assert.strictEqual(LV.symKey("NQ=F"), "NQ=F");
    assert.strictEqual(LV.symKey("2330.TW"), "2330"); assert.strictEqual(LV.symKey("BRK.B"), "BRK-B"); assert.strictEqual(LV.symKey("^SOX"), "^SOX");
  });
  await t("ta-live：引擎 ALIAS 裡每個中文別名都收得進來（直接讀 ta-engine/ta_engine.py，引擎加別名這裡自動跟上）", async () => {
    const src = fs.readFileSync(path.join(ROOT, "ta-engine", "ta_engine.py"), "utf8");
    const m = src.match(/^ALIAS = \{([\s\S]*?)\}\r?\n/m);
    assert.ok(m, "找不到 ALIAS");
    const keys = [...m[1].matchAll(/'([^']+)':/g)].map((x) => x[1]);
    assert.ok(keys.length >= 20 && keys.includes("台指期") && keys.includes("小那斯達克"), "ALIAS 解析：" + keys.length);
    const bad = keys.filter((k) => !LV.cleanSym(k));
    assert.deepStrictEqual(bad, [], "被擋掉的別名");
  });

  await t("^TWII 加權指數＋年線（11-19）：代號別名收得進來；指數量標「指數量」不換算張；年線 yr 有值才畫（不足 240 根＝NaN 不畫）、只在日K 算", async () => {
    for (const x of ["^TWII", "^twii", "加權", "加權指數", "大盤", "TAIEX", "TWII", "台灣加權指數", "台股加權指數", "台股加權", "台股大盤", "taiex"]) assert.ok(LV.cleanSym(x), x);
    assert.strictEqual(LV.cleanSym(" 台灣　加權 指數　"), "台灣加權指數"); assert.strictEqual(LV.cleanSym("A B"), "");
    assert.strictEqual(LV.symKey("^TWII"), "^TWII");
    const d = mkD({ symbol: { market: "tw", type: "INDEX", code: "^TWII", yahoo: "^TWII", exchange: "TWSE" } });
    const full = P.fullSeries(d), N = full.bars.length;
    const r = (yr) => renderToString(React.createElement(P.KChart, { d, full, smas: [], yr, a: 0, b: N, gaps: [], islands: [], rolls: [] }));
    const h0 = r(undefined);
    assert.ok(h0.includes("指數量") && !h0.includes("量（張）") && !h0.includes("年線") && !h0.includes('data-ma="sma240"'), "指數量標籤／沒給年線");
    const h1 = r(full.c.map((c, i) => (i < N / 2 ? NaN : c)));
    assert.ok(h1.includes(">年線<") && h1.includes('data-ma="sma240"'), "年線沒畫");
    assert.ok(!r(full.c.map(() => NaN)).includes("年線"), "整段不足 240 根也畫了年線");
    const tw = chartHtml(mkD({ symbol: { market: "tw", type: "EQUITY", code: "2330" } }));
    assert.ok(tw.includes("量（張）") && !tw.includes("指數量"), "個股量單位被改到");
    const src = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    // 11-24 劇本：開著時年線跟著示意 K 延伸（fullX＝實際 K＋示意 K；沒開＝full）
    assert.ok(/d\.tf === "D" \? smaSeq\(fullX\.c, 240\) : d\.tf === "W" \? smaSeq\(fullX\.c, 52\) : null/.test(src), "日K smaSeq(fullX.c, 240)、週K smaSeq(fullX.c, 52)、其他不算");
  });
  await t("週K 52 週線（11-19）：週K 畫 SMA52 標「52 週線」；日K 仍是 240 年線；1H/4H 都沒有；不足根數不畫", async () => {
    const ca = (tf, n) => { const d = mkD({ n }); d.tf = tf; const ce = console.error; console.error = () => {}; try { return renderToString(React.createElement(P.ChartArea, { d })); } finally { console.error = ce; } };   // 伺服端 render 的 useLayoutEffect 警告不印
    const w = ca("W", 60);
    assert.ok(w.includes(">52 週線<") && w.includes('data-ma="sma52"') && !w.includes("年線") && !w.includes('data-ma="sma240"'), "週K 沒畫 52 週線／混到年線");
    const dd = ca("D", 260);
    assert.ok(dd.includes(">年線<") && dd.includes('data-ma="sma240"') && !dd.includes("52 週線") && !dd.includes('data-ma="sma52"'), "日K 年線被改到");
    for (const tf of ["1H", "4H"]) { const h = ca(tf, 260); assert.ok(!h.includes("年線") && !h.includes("52 週線") && !/data-ma="sma(52|240)"/.test(h), tf + " 不該畫"); }
    const w0 = ca("W", 51);
    assert.ok(!w0.includes("52 週線") && !w0.includes('data-ma="sma52"'), "不足 52 根也畫了");
    const d0 = ca("D", 239);
    assert.ok(!d0.includes("年線") && !d0.includes('data-ma="sma240"'), "不足 240 根也畫了");
    // 面板填到跟年線／52 週線同週期：兩條都要畫、React key 不能撞（11-24 審查）
    for (const [tf, ns, m] of [["D", ["20", "60", "240"], 240], ["W", ["10", "20", "52"], 52]]) {
      const d = mkD({ n: 300 }); d.tf = tf;
      const ks = [], oc = React.createElement, ce = console.error;   // 伺服端 render 不報重複 key，自己收 polyline 的 key
      React.createElement = (ty, pr, ...r) => { if (ty === "polyline" && pr) ks.push(pr.key); return oc(ty, pr, ...r); }; console.error = () => {};
      let h; try { h = renderToString(oc(P.ChartArea, { d, p: lib3.normParams({ ma: "sma", ma_n: ns }).p })); } finally { React.createElement = oc; console.error = ce; }
      assert.ok((h.match(new RegExp('class="ma" data-ma="sma' + m + '"', "g")) || []).length >= 2, tf + " 交易線＋年線都要畫");
      assert.deepStrictEqual(ks.filter((k, i) => ks.indexOf(k) !== i), [], tf + " React key 撞了");
    }
  });
  // ---------- 5. 台指期／費半期（期交所） ----------
  const TWF = { market: "fut", exchange: "TAIFEX", type: "FUTURE", code: "TXF1!", yahoo: "TXF1!", contract: "202611", tfs: ["D", "W"], session: "含夜盤（夜盤算到隔天）" };
  const html0 = (el) => renderToString(el).replace(/<!-- -->/g, "");
  await t("台指期：市場標籤台灣期貨・TAIFEX；美國期貨照舊", async () => {
    assert.strictEqual(P.mktBadge(TWF), "台灣期貨・TAIFEX");
    assert.strictEqual(P.mktBadge({ market: "fut", exchange: "CME" }), "美國期貨・CME");
  });
  await t("台指期：symbol.tfs=[D,W] → 1H／4H 停用＋「期交所只有日資料」；沒有 tfs（舊回應、美股）或壞值全部可用", async () => {
    const on = html0(React.createElement(P.TfTabs, { tf: "D", tfs: TWF.tfs, onPick: () => {} }));
    assert.strictEqual((on.match(/disabled=""/g) || []).length, 2, on);
    assert.ok(/title="期交所只有日資料"[^>]*>1H</.test(on) && on.includes("ta-tfnote") && /aria-selected="true"[^>]*>日K</.test(on), on);
    for (const x of [undefined, null, "D", [], { a: 1 }]) {
      const h = html0(React.createElement(P.TfTabs, { tf: "1H", tfs: x, onPick: () => {} }));
      assert.ok(!h.includes("disabled") && !h.includes("期交所只有日資料") && h.includes(">週K<"), String(x));
    }
  });
  await t("台指期：期交所讀不到 → 黃色註記；費半期 → ^SOX 是指數版＋改看鈕；美股、欄位壞值不顯示也不崩", async () => {
    const st = html0(React.createElement(P.FutInfo, { s: { ...TWF, stale: "期交所最新資料暫時讀不到，資料到 2026-11-07" }, onPick: () => {} }));
    assert.ok(st.includes("ta-chip warn") && st.includes("資料到 2026-11-07"), st);
    const sx = html0(React.createElement(P.FutInfo, { s: { ...TWF, code: "SXF1!", see_also: { code: "^SOX", text: "^SOX 是指數版（費城半導體指數，Yahoo 資料）" } }, onPick: () => {} }));
    assert.ok(sx.includes("^SOX 是指數版") && sx.includes("改看 ^SOX"), sx);
    for (const s of [TWF, { market: "fut", exchange: "CME", stale: "x" }, null, "x", { ...TWF, see_also: "x", stale: 5 }, { ...TWF, see_also: { code: 3 } }]) {
      assert.strictEqual(html0(React.createElement(P.FutInfo, { s, onPick: () => {} })), "", JSON.stringify(s));
    }
  });
  await t("台指期：換月標籤、量（口）照畫", async () => {
    const h = chartHtml(mkD({ symbol: TWF, rolls: [{ i: 40, t: "2026-02-13", dir: null, step_pct: null, label: "換月" }] }));
    assert.ok(h.includes('data-roll="2026-02-13"') && h.includes("量（口）"), "台指期圖");
  });
  await t("ta-live：台指期／費半期代號收得進來、額度鍵 TXF1!＝TXF=F", async () => {
    for (const x of ["TXF1!", "txf1!", "TX", "台指期", "台指", "SXF1!", "SXF", "費半期"]) assert.ok(LV.cleanSym(x), x);
    assert.strictEqual(LV.symKey("TXF1!"), "TXF=F"); assert.strictEqual(LV.symKey("SXF1!"), "SXF=F");
  });

  // ---------- 6. 區間強弱台股／美股（11-13）、續票判斷 ----------
  await t("區間強弱：美股字（SPY 含息、百萬美元、交易所、13 族群註腳），台股字不變", async () => {
    const row = { code: "NVDA", name: "NVIDIA", mkt: "NASDAQ", ret: 5.2, rel: 3.1, avgAmt: 32000.4, groups: ["半導體"] };
    const d = { start: "2026-11-02", end: "2026-11-12", base: "2026-10-31", days: 9, bench: { tr: 2.1, px: 2.0 }, range: { min: "2023-11-14", max: "2026-11-12" },
      groups: [{ name: "半導體", rel: 3.1, ret: 5.2, n: 1, total: 1, members: [row] }], strong: [row], weak: [row], universe: { eligible: 1, total: 1 }, through: "2026-11-12" };
    const h = (mk) => renderToString(React.createElement(P.RsView, { mk, rs: { data: d }, run: () => {}, onCode: () => {} }));
    const us = h("us"), tw = h("tw");
    for (const x of ["SPY 含息", "SPY 不含息（參考）", "百萬美元", "交易所", "32,000", "標普 500 成分股", "SPY 含息同期報酬", "美股報告熱力圖 13 族群", "個族群，依相對大盤"]) assert.ok(us.includes(x), "美股少了 " + x);
    for (const x of ["加權報酬指數", "加權指數", "日均成交值（億）", "上市＋上櫃"]) assert.ok(!us.includes(x), "美股不該有 " + x);
    for (const x of ["加權報酬指數", "加權指數（價格，參考）", "日均成交值（億）", "市場", "v6 分類", 'value="5000"']) assert.ok(tw.includes(x), "台股少了 " + x);
    assert.ok(us.includes('value="0"') && !tw.includes("SPY"));
  });
  await t("趨勢樣板（11-17）：12-03 併進〔強弱名單〕當子分頁（區間強弱右邊）、記得住；多空兩張表七欄可排序＋十列視窗、點代號回 K 線；折線紅多綠空；註腳只寫事實", async () => {
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(raw.includes('const RSTT_SUBS = [["rs", "區間強弱"], ["tt", "趨勢樣板"]];'), "子分頁「趨勢樣板」在「區間強弱」右邊");
    assert.ok(raw.includes('calls.tt("/api/ta-rs", { op: "tt", market: mk })'), "要打 /api/ta-rs op:'tt' 帶 market");
    const st = {}; globalThis.localStorage = { getItem: (k) => (k in st ? st[k] : null), setItem: (k, v) => { st[k] = String(v); }, removeItem: (k) => { delete st[k]; } };
    st.yoda_ta_view = "tt"; assert.strictEqual(P.readView(), "tt");
    st.yoda_ta_view = "junk"; assert.strictEqual(P.readView(), "chart");
    const row = (code, rs) => ({ code, name: "名" + code, group: "半導體業", close: 123.5, dhi: -3.25, dlo: 80.1, rs });
    const x = { day: "20261116", long: [row("2330", 99), row("2454", 90)], short: [row("2233", 1)],
      history: [{ d: "20261113", nl: 88, ns: 33, n: 642 }, { d: "20261116", nl: 64, ns: 37, n: 643 }, null] };
    const picked = [];
    const el = React.createElement(P.TtView, { x, mk: "tw", onCode: (c) => picked.push(c) });
    const h = renderToString(el).replace(/<!-- -->/g, "");
    for (const w of ["資料日 2026-11-16", "母體 643 檔", "多方樣板 2 檔", "空方樣板 1 檔", "多方樣板檔數占比 %", "空方樣板檔數占比 %", "ta-win10", "上市＋上櫃普通股", "RS ≥ 70", "離 52 週高點三成以上、距 52 週低點兩成五以內、RS ≤ 30"]) assert.ok(h.includes(w), "少了 " + w);
    for (const w of ["代號", "名稱", "族群", "收盤", "距 52 週高", "離 52 週低", "RS"]) assert.ok(h.includes(">" + w + "<"), "表頭少了 " + w);
    assert.ok((h.match(/<th /g) || []).length === 18 && (h.match(/點一下排序/g) || []).length === 18, "兩張表各 9 欄、每欄都可排序");
    // 舊面板（沒有 since／days／exits）：訊號欄留空、沒有新進／跳出摘要與跳出表
    assert.ok(!h.includes("新進") && !h.includes("跳出") && !h.includes("ta-tt-new"), "舊面板不該出現訊號");
    assert.ok(h.includes('class="tt-l"') && h.includes('class="tt-s"') && h.includes("-3.3%") && h.includes("+80.1%"), h.slice(0, 400));
    const us = renderToString(React.createElement(P.TtView, { x, mk: "us", onCode: () => {} })).replace(/<!-- -->/g, "");
    assert.ok(us.includes("標普 500 現任成分股") && us.includes("80 百萬美元") && !us.includes("上市＋上櫃") && us.includes("距 52 週低點兩成五以內、RS ≤ 30") && !us.includes("八條反向"), "美股註腳");
    // 代號欄的按鈕點一下 → onCode（頁面接 rsCode＝切回 K 線查這檔）
    const btn = P.ttCols((c) => picked.push(c))[0].render(row("2454", 90));
    let stopped = 0; btn.props.onClick({ stopPropagation: () => stopped++ });
    assert.deepStrictEqual(picked, ["2454"]); assert.strictEqual(stopped, 1);
    assert.ok(/<TtView x=\{tt\[rsMkt\]\.data\} mk=\{rsMkt\} onCode=\{rsCode\} \/>/.test(raw), "名單點代號要接 rsCode（切回 K 線）");
    // 守門：這一頁不准出現已永久刪除的字、不做進出訊號、不給買賣建議
    for (const w of ["怎麼看", "最近查過", "加碼", "停利", "2R", "出一半", "移保本", "多空排列", "進場", "出場", "買進", "賣出", "建議", "優勢", "勝率"]) {
      assert.ok(!h.includes(w) && !us.includes(w), "趨勢樣板分頁出現「" + w + "」");
    }
    // 資料壞掉不崩：沒有 history／名單不是陣列
    for (const bad of [{ day: "20261116" }, { day: "x", long: "x", short: null, history: [{ d: "1", nl: 1, ns: 1, n: 0 }] }]) {
      const b = renderToString(React.createElement(P.TtView, { x: bad, mk: "tw", onCode: () => {} }));
      assert.ok(b.includes("歷史天數不足") && b.includes("今天沒有符合的個股"), b.slice(0, 300));
    }
    // 指數線（11-27）：沒有 ix（上面的舊面板）＝沒有右軸、沒有指數線、沒有圖例
    assert.ok(!h.includes("tt-ix") && !h.includes("右軸") && !us.includes("tt-ix"), "沒有 ix 不該畫指數線");
  });
  await t("趨勢樣板指數線（11-27）：有 ix＝白線＋右軸＋圖例（台股加權指數／美股標普 500）；缺日斷開不連；全 null＝不畫；亮色改深灰", async () => {
    const hs = [{ d: "20261112", nl: 80, ns: 30, n: 640, ix: 27000.5 }, { d: "20261113", nl: 88, ns: 33, n: 642, ix: 27500 }, { d: "20261114", nl: 70, ns: 35, n: 642, ix: null },
      { d: "20261115", nl: 60, ns: 36, n: 643 }, { d: "20261116", nl: 64, ns: 37, n: 643, ix: 28012.34 }, { d: "20261117", nl: 65, ns: 38, n: 643, ix: 28100 }];
    const r = (mk, history) => renderToString(React.createElement(P.TtView, { x: { day: "20261117", long: [], short: [], history }, mk, onCode: () => {} })).replace(/<!-- -->/g, "");
    const tw = r("tw", hs), us = r("us", hs);
    assert.ok(tw.includes('class="tt-ix"') && tw.includes("加權指數（右軸）") && !tw.includes("標普 500（右軸）"), "台股要有加權指數線與圖例");
    assert.ok(us.includes('class="tt-ix"') && us.includes("標普 500（右軸）") && !us.includes("加權指數（右軸）"), "美股要有標普 500 線與圖例");
    const d = (tw.match(/class="tt-ix" d="([^"]+)"/) || [])[1] || "";
    assert.strictEqual((d.match(/M/g) || []).length, 2, "缺 ix 的兩天要斷開成兩段：" + d);
    assert.strictEqual((d.match(/L/g) || []).length, 2, "每段兩點各一條：" + d);
    assert.ok(/text-anchor="start">27,000</.test(tw) && /text-anchor="start">28,500</.test(tw) && !/text-anchor="start">29,000</.test(tw), "右軸刻度（千分位、步距 500、包住最高最低）");
    assert.ok(tw.includes('class="tt-l"') && tw.includes('class="tt-s"'), "多空線照舊");
    // 全 null／非數字＝跟舊面板一樣不畫
    const none = r("tw", hs.map((h) => ({ ...h, ix: h.ix === undefined ? "x" : null })));
    assert.ok(!none.includes("tt-ix") && !none.includes("右軸"), "全 null 不該畫");
    const css = fs.readFileSync(path.join(ROOT, "app", "ta", "ta.css"), "utf8");
    assert.ok(/\.ta-tt-svg \.tt-ix\{stroke:#fff/.test(css) && /html\[data-theme="light"\] \.ta-tt-svg \.tt-ix\{stroke:var\(--text\);stroke-opacity:\.8\}/.test(css), "暗色白線、亮色深灰");
  });
  await t("趨勢樣板進出訊號（11-17）：天數＋符合以來 % 兩欄、新進排最前、摘要新進／跳出、今日跳出兩張表＋原因轉中文、沒有＝今天沒有；守門字", async () => {
    const row = (code, rs, days, chg, o) => ({ code, name: "名" + code, group: "半導體業", close: 100, dhi: -3, dlo: 80, rs, since: "20261101", days, chg, ...o });
    const x = { day: "20261116", history: [{ d: "20261113", nl: 3, ns: 1, n: 600 }, { d: "20261116", nl: 3, ns: 1, n: 600 }],
      long: [row("2330", 99, 12, 5.5), row("2454", 90, 1, 0), row("3008", 80, 300, 40, { trunc: true }), row("6234", 75, 1, 0)],
      short: [row("2233", 2, 4, -6.2)],
      exits_long: [row("3287", 60, 20, 5.62, { why: ["C7"] }), row("4903", 50, 9, -16.7, { why: ["C5", "C7", "U"] }), row("2881", 70, 5, null, { why: ["X"], close: null }), row("1101", 70, 1, -1, { why: ["C1", "C4", "C8"] })],
      exits_short: [] };
    const h = renderToString(React.createElement(P.TtView, { x, mk: "tw", onCode: () => {} })).replace(/<!-- -->/g, "");
    for (const w of [">天數<", ">符合以來 %<", "多方新進 2／跳出 4", "空方新進 0／跳出 0", "今日跳出・多方 4 檔", "今日跳出・空方 0 檔", "今天沒有<",
      ">符合天數<", ">符合期間 %<", ">跳出原因<", "距 52 週高超過兩成五", "沒站上 50 日線、距 52 週高超過兩成五、掉出母體",
      "沒站上 150 或 200 日線、50 日線沒在 150 或 200 日線之上、RS 不足 70", ">今天沒有收盤<", "≥300", "新進＝今天八條全部符合"]) assert.ok(h.includes(w), "少了 " + w);
    assert.ok((h.match(/<th /g) || []).length === 9 * 2 + 7, "名單 9 欄 ×2＋跳出表 7 欄（空方沒有＝不畫表）");
    // 新進排最前（2454、6234 照原順序），其餘照原順序；trunc 的 1 天不算新進
    const codes = [...h.split("多方樣板 4 檔")[1].split("空方樣板")[0].matchAll(/title="看 K 線">(\w+)</g)].map((m) => m[1]);
    assert.deepStrictEqual(codes, ["2454", "6234", "2330", "3008"]);
    assert.strictEqual((h.match(/class="ta-tt-new">新進</g) || []).length, 2, "跳出表 days=1 不標新進");
    assert.ok(h.includes('class="up">+5.5%') && h.includes('class="dn">-6.2%') && h.includes('class="up">+5.6%') && h.includes('class="dn">-16.7%'), "漲紅跌綠");
    assert.ok(/>2881<[^]*?<td class="r ">—<\/td>[^]*?<td class="r ">5<\/td><td class="r "><span class="">—<\/span>/.test(h), "沒收盤的跳出股：收盤、符合期間 % 顯示 —");
    const ttNewRow = P.ttCols(() => {})[7].render({ days: 1, trunc: true });
    assert.strictEqual(ttNewRow, "≥1", "trunc 的 1 天不標新進");
    const us = renderToString(React.createElement(P.TtView, { x: { ...x, exits_long: undefined, exits_short: [row("BSX", 50, 3, 2, { why: ["S1", "S4", "S5", "S8"] })] }, mk: "us", onCode: () => {} })).replace(/<!-- -->/g, "");
    assert.ok(us.includes("站上 150 或 200 日線、50 日線沒在 150 或 200 日線之下、沒跌破 50 日線、RS 高於 30") && us.includes("今日跳出・多方 0 檔") && us.includes("多方新進 2／跳出 0"), "美股空方跳出原因");
    for (const w of ["怎麼看", "最近查過", "加碼", "停利", "2R", "出一半", "移保本", "多空排列", "進場", "出場", "買進", "賣出", "建議", "優勢", "勝率"]) {
      assert.ok(!h.includes(w) && !us.includes(w), "訊號畫面出現「" + w + "」");
    }
    // 壞資料不崩：exits 裡有 null、why 不是陣列
    const b = renderToString(React.createElement(P.TtView, { x: { day: "x", long: [null, { code: "1" }], exits_long: [null, { code: "9", why: "C5" }], exits_short: "x" }, mk: "tw", onCode: () => {} })).replace(/<!-- -->/g, "");
    assert.ok(b.includes("今日跳出・多方 1 檔") && b.includes("今日跳出・空方 0 檔"), b.slice(0, 300));
  });
  await t("選擇權（11-23）：分頁在趨勢樣板右邊、記得住；下拉 11 檔分組；買 Call 表七欄可排序、預設報酬 % 高到低、十列視窗；試算最多賺；守門字", async () => {
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(/>強弱名單<\/button>\s*<button[^]*?pickView\(view === "opt" \? "chart" : "opt"\); }}>選擇權<\/button>/.test(raw), "分頁鈕「選擇權」要緊接在「強弱名單」右邊（12-03 區間強弱＋趨勢樣板併一顆）");
    assert.ok(raw.includes('calls.opt("/api/ta-opt", e ? { symbol: s, expiry: e } : { symbol: s })'), "要打 /api/ta-opt");
    const st = {}; globalThis.localStorage = { getItem: (k) => (k in st ? st[k] : null), setItem: (k, v) => { st[k] = String(v); }, removeItem: (k) => { delete st[k]; } };
    st.yoda_ta_view = "opt"; assert.strictEqual(P.readView(), "opt");
    assert.strictEqual(P.readOptSym(), "QQQ"); st.yoda_ta_opt_sym = "NVDA"; assert.strictEqual(P.readOptSym(), "NVDA"); st.yoda_ta_opt_sym = "AMD"; assert.strictEqual(P.readOptSym(), "QQQ");
    globalThis.localStorage = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => {} };
    assert.strictEqual(P.readOptSym(), "QQQ", "localStorage 不能用也不崩");
    const q = (b, a) => ({ b, a, iv: 0.5, oi: 10 });
    const rows = [100, 110, 120, 130, 140, 150, 170].map((k) => ({ k, c: k === 150 ? q(0, 1) : q(1, { 100: 31, 110: 22, 120: 14, 130: 9.2, 140: 3, 170: 0.1 }[k]), p: q(1, 2) }));
    const data = { symbol: "NVDA", price: 130, off: true, ts: "2026-11-23 01:38:43", last: "", expiries: ["2026-12-18", "2027-01-15"], expiry: "2026-12-18", rows };
    const h = renderToString(React.createElement(P.OptView, { opt: { sym: "NVDA", exp: "2026-12-18", data }, run: () => {} })).replace(/<!-- -->/g, "");
    const opts = [...h.matchAll(/<option value="([A-Z]{2,})"/g)].map((m) => m[1]);
    assert.deepStrictEqual(opts, ["QQQ", "SPY", "SOXX", "NVDA", "AAPL", "MSFT", "AMZN", "GOOGL", "META", "TSLA", "AVGO"]);
    for (const w of ['<optgroup label="ETF">', '<optgroup label="大型科技股">', "QQQ（那斯達克 100）", "SOXX（費半）", "CBOE 延遲報價（約 15 分鐘）", "資料時間 2026-11-23 09:38（台灣）", "看漲", "看跌", 'value="136.50"', "2026-12-18（剩", "ta-win10", "非正規盤時段，用上一個正規盤收盤價"]) assert.ok(h.includes(w), "少了 " + w);
    for (const w of ["選擇", "成本", "看對時賺賠", "報酬 %", "市場估的賺錢機率（用隱含波動率估）", "最多虧", "損益兩平"]) assert.ok(h.includes(">" + w + "<"), "表頭少了 " + w);
    assert.ok((h.match(/<th /g) || []).length === 7 && (h.match(/點一下排序/g) || []).length === 7, "七欄都可排序");
    assert.ok(/報酬 %<span class="arr">▼<\/span>/.test(h), "預設照報酬 % 由高到低（表頭箭頭）");
    const order = [...h.matchAll(/<td class="">買 (\d+) Call<\/td>/g)].map((m) => m[1]);
    assert.deepStrictEqual(order, ["110", "120", "100", "130", "140"], "只列有報價、±25% 內，照報酬 % 高到低");
    assert.ok(h.includes('class="up">+$450') && h.includes('class="dn">−$300') && h.includes("$2,200"), "看對時賺賠漲紅跌綠");
    // 試算：Call 最多賺無上限；Put＝(履約價 − 權利金) × 100 × 口數；到期價格的賺賠漲紅跌綠；口數打錯當 1
    const tc = renderToString(React.createElement(P.OptTry, { r: { k: 126, cp: "C", ask: 7.75, be: 133.75 }, price: 130, tgt: 136.5, n: "2", setN: () => {}, S: "135", setS: () => {} })).replace(/<!-- -->/g, "");
    assert.ok(tc.includes("無上限") && tc.includes('class="big up">+$250') && tc.includes("+16.1%") && tc.includes("$1,550") && tc.includes("133.75") && tc.includes('type="range"') && tc.includes("到期損益圖"), tc.slice(0, 600));
    for (const k of ["now", "be", "tg", "s"]) assert.ok(tc.includes('data-vx="' + k + '"'), "圖上少了 " + k);
    const tp = renderToString(React.createElement(P.OptTry, { r: { k: 100, cp: "P", ask: 4, be: 96 }, price: 100, tgt: 95, n: "0", setN: () => {}, S: "110", setS: () => {} })).replace(/<!-- -->/g, "");
    assert.ok(tp.includes("$9,600") && !tp.includes("無上限") && tp.includes('class="big dn">−$400') && tp.includes("-100.0%"), tp.slice(0, 600));
    // 抓不到：資料不足＋重試；不崩
    let re = 0;
    const he = renderToString(React.createElement(P.OptView, { opt: { sym: "QQQ", exp: "", error: "連線失敗，請再試一次" }, run: () => re++ }));
    assert.ok(he.includes("資料不足：連線失敗") && he.includes("重試"), he);
    const hb = renderToString(React.createElement(P.OptView, { opt: { sym: "QQQ", exp: "", data: { ...data, rows: [] } }, run: () => {} }));
    assert.ok(hb.includes("資料不足"), hb.slice(0, 300));
    // 守門：不做賣出／價差／Covered Call／Roll、不放專業欄位、不寫建議字、已永久刪除的字
    for (const s of [h, tc, tp]) for (const w of ["建議", "應該", "最佳", "推薦", "Delta", "Covered", "Roll", "賣出", "價差", "進場", "出場", "加碼", "停利", "2R", "出一半", "移保本", "怎麼看", "最近查過", "多空排列", "未平倉"]) assert.ok(!s.includes(w), "選擇權分頁出現「" + w + "」");
    assert.strictEqual((h.match(/隱含波動率/g) || []).length, 1, "隱含波動率只出現在機率欄名");
  });
  await t("共振閃爍（11-23）：1H／4H 同方向最近一次進場都在 8 小時內才閃；訊號篩選連動；時區換算；週期鈕 class／hover", async () => {
    const TP = "Asia/Taipei", H = 3600e3;
    assert.strictEqual(P.tzMs("2026-11-23 09:00", TP), Date.UTC(2026, 10, 23, 1, 0));
    assert.strictEqual(P.tzMs("2026-07-01 09:30", "America/New_York"), Date.UTC(2026, 6, 1, 13, 30));   // 夏令 UTC-4
    assert.strictEqual(P.tzMs("2026-12-01 09:30", "America/New_York"), Date.UTC(2026, 11, 1, 14, 30));   // 冬令 UTC-5
    assert.ok(Number.isNaN(P.tzMs("2026-11-23", TP)) && Number.isNaN(P.tzMs(null, TP)));
    const now = Date.UTC(2026, 10, 23, 6, 0);   // 台北 14:00
    const tr = (side, t) => ({ side, entry_t: t });
    const r1 = { trades: [tr(1, "2026-11-20 10:00"), tr(-1, "2026-11-23 12:00")], open: null };
    const r4 = { trades: [tr(-1, "2026-11-23 09:00")], open: { side: 1, entry_t: "2026-11-23 13:00" } };
    const b = P.mtfBlink(r1, r4, TP, "all", now);
    assert.ok(b && b.s === -1 && b.tip === "1H 空進 11/23 12:00、4H 空進 11/23 09:00" && b.key === "-1|2026-11-23 12:00|2026-11-23 09:00", JSON.stringify(b));
    assert.strictEqual(P.mtfBlink(r1, r4, TP, "long", now), null, "1H 多進在三天前");
    assert.ok(P.mtfBlink(r1, r4, TP, "short", now));
    // 8 小時從那根 K 收完起算：4H 09:00 那根收在 13:00、1H 12:00 那根也收在 13:00
    assert.strictEqual(P.mtfBlink(r1, r4, TP, "short", Date.UTC(2026, 10, 23, 5, 0) + 8 * H + 60e3), null, "4H 那根收完超過 8 小時就停");
    assert.ok(P.mtfBlink(r1, r4, TP, "short", Date.UTC(2026, 10, 23, 5, 0) + 8 * H), "收完後剛好 8 小時還閃");
    assert.ok(P.mtfBlink(r1, r4, TP, "short", Date.UTC(2026, 10, 23, 1, 0) + 8 * H + 60e3), "從 K 棒標的時間算已過 8 小時，但從收完算還沒");
    // 收盤那段取實際收盤、不超過當天收盤
    const NY = "America/New_York";
    assert.strictEqual(P.barEnd("2026-11-23 09:00", 4, TP), Date.UTC(2026, 10, 23, 5, 0), "台股 4H 09:00 → 13:00");
    assert.strictEqual(P.barEnd("2026-11-23 13:00", 4, TP), Date.UTC(2026, 10, 23, 5, 30), "台股 4H 13:00 → 13:30（不是 17:00）");
    assert.strictEqual(P.barEnd("2026-11-23 13:00", 1, TP), Date.UTC(2026, 10, 23, 5, 30), "台股 1H 13:00 → 13:30");
    assert.strictEqual(P.barEnd("2026-11-23 12:00", 1, TP), Date.UTC(2026, 10, 23, 5, 0), "台股 1H 12:00 → 13:00");
    assert.strictEqual(P.barEnd("2026-11-23 15:30", 1, NY), Date.UTC(2026, 10, 23, 21, 0), "美股 1H 15:30 → 16:00（冬令）");
    assert.strictEqual(P.barEnd("2026-07-01 15:30", 1, NY), Date.UTC(2026, 6, 1, 20, 0), "美股 1H 15:30 → 16:00（夏令）");
    assert.strictEqual(P.barEnd("2026-11-23 13:30", 4, NY), Date.UTC(2026, 10, 23, 21, 0), "美股 4H 13:30 → 16:00（不是 17:30）");
    assert.strictEqual(P.barEnd("2026-11-23 09:30", 4, NY), Date.UTC(2026, 10, 23, 18, 30), "美股 4H 09:30 → 13:30");
    assert.strictEqual(P.barEnd("2026-11-23 10:00", 1, "Asia/Tokyo"), P.tzMs("2026-11-23 10:00", "Asia/Tokyo") + H, "不認得的時區：只加週期");
    // 美國期貨（fut、紐約時區）：18:00 開、隔天 17:00 收；4H 切 18／22／02／06／10／14，不套股票 16:00
    const ft = (t) => P.tzMs(t, NY);
    assert.strictEqual(P.barEnd("2026-11-23 18:00", 4, NY, "fut"), ft("2026-11-23 22:00"), "期貨 4H 18:00 → 22:00");
    assert.strictEqual(P.barEnd("2026-11-23 22:00", 4, NY, "fut"), ft("2026-11-24 02:00"), "期貨 4H 22:00 → 隔天 02:00");
    assert.strictEqual(P.barEnd("2026-11-23 14:00", 4, NY, "fut"), ft("2026-11-23 17:00"), "期貨 4H 14:00 → 17:00（不是 16:00／18:00）");
    assert.strictEqual(P.barEnd("2026-11-23 23:00", 1, NY, "fut"), ft("2026-11-24 00:00"), "期貨 1H 23:00 → 00:00");
    assert.strictEqual(P.barEnd("2026-11-23 16:00", 1, NY, "fut"), ft("2026-11-23 17:00"), "期貨 1H 16:00 → 17:00");
    const r1f = { trades: [tr(1, "2026-11-24 01:00")], open: null }, r4f = { trades: [tr(1, "2026-11-23 22:00")], open: null };
    assert.ok(P.mtfBlink(r1f, r4f, NY, "all", ft("2026-11-24 02:20"), "fut"), "期貨 4H 22:00＋1H 01:00 多進，隔天 02:20 還閃");
    assert.ok(P.mtfBlink(r1f, r4f, NY, "all", ft("2026-11-24 10:00"), "fut") && !P.mtfBlink(r1f, r4f, NY, "all", ft("2026-11-24 10:01"), "fut"), "從 02:00 收完起算 8 小時（10:00）");
    // 台股 4H 13:00 那根：13:30 收完 → 21:30 還閃、21:31 停（1H 同在 13:00）
    const r1c = { trades: [], open: { side: 1, entry_t: "2026-11-23 13:00" } }, r4c = { trades: [tr(1, "2026-11-23 13:00")], open: null };
    assert.ok(P.mtfBlink(r1c, r4c, TP, "all", Date.UTC(2026, 10, 23, 13, 30)), "台股 13:30 收完後 8 小時（21:30）還閃");
    assert.strictEqual(P.mtfBlink(r1c, r4c, TP, "all", Date.UTC(2026, 10, 23, 13, 31)), null, "21:31 停");
    // 美股 1H 15:30、4H 13:30：都收在 16:00 → 隔天 00:00（紐約）還閃、00:01 停
    const r1u = { trades: [tr(-1, "2026-11-23 15:30")], open: null }, r4u = { trades: [tr(-1, "2026-11-23 13:30")], open: null };
    const bu = P.mtfBlink(r1u, r4u, NY, "all", Date.UTC(2026, 10, 24, 5, 0));
    assert.ok(bu && bu.tip === "1H 空進 11/23 15:30、4H 空進 11/23 13:30", "hover 仍顯示 K 棒標的時間：" + JSON.stringify(bu));
    assert.strictEqual(P.mtfBlink(r1u, r4u, NY, "all", Date.UTC(2026, 10, 24, 5, 1)), null, "美股收盤後超過 8 小時停");
    const r1b = { trades: [], open: { side: 1, entry_t: "2026-11-23 13:00" } };   // 兩邊都成立 → 取比較新的（多）
    const bb = P.mtfBlink(r1b, { trades: [tr(-1, "2026-11-23 12:00")], open: { side: 1, entry_t: "2026-11-23 12:00" } }, TP, "all", now);
    assert.ok(bb && bb.s === 1 && bb.tip.startsWith("1H 多進 11/23 13:00"), JSON.stringify(bb));
    assert.strictEqual(P.mtfBlink(null, r4, TP, "all", now), null);
    assert.strictEqual(P.mtfBlink({ trades: [], open: null }, r4, TP, "all", now), null);
    const h = html0(React.createElement(P.TfTabs, { tf: "D", tfs: undefined, onPick: () => {}, blink: b }));
    assert.strictEqual((h.match(/ta-blink b-dn/g) || []).length, 2, h);
    assert.ok(/ta-blink b-dn" title="1H 空進 11\/23 12:00、4H 空進 11\/23 09:00">1H</.test(h) && /ta-blink b-dn"[^>]*>4H</.test(h) && !/ta-blink[^>]*>日K</.test(h), h);
    assert.ok(html0(React.createElement(P.TfTabs, { tf: "D", tfs: undefined, onPick: () => {}, blink: { ...b, s: 1 } })).includes("ta-blink b-up"));
    assert.ok(!html0(React.createElement(P.TfTabs, { tf: "D", tfs: TWF.tfs, onPick: () => {}, blink: b })).includes("ta-blink"), "1H／4H 停用時不閃");
    assert.ok(!html0(React.createElement(P.TfTabs, { tf: "D", tfs: undefined, onPick: () => {} })).includes("ta-blink"));
    const css = fs.readFileSync(path.join(ROOT, "app", "ta", "ta.css"), "utf8");
    assert.ok(/prefers-reduced-motion:reduce\)\{\.ta-tab\.ta-blink\{animation:none/.test(css), "減少動態要停閃");
  });
  await t("均線組＝交易均線（11-24）：短／中／長＝applied 換成該組 SMA（回測筆數三組不同）、圖上畫線＝applied、非三組（EMA／手改）不亮、內建前四組（SMA5/10/20）亮「短」、長線 SMA 亮「長」、預設 SMA5/10/20 亮「短」", async () => {
    const def = lib3.normParams({}).p;
    assert.ok(def.ma === "sma" && def.ma_n.join() === "5,10,20" && P.maSetOf(def) === "short", "預設 SMA5/10/20 且「短」亮");
    const G = JSON.parse(fs.readFileSync(path.join(__dirname, "ta_5stage_nq4h.json"), "utf8")), n = G.bars.length, col = (k) => G.bars.map((x) => x[k]);   // NQ 4H（四步 fixture 11-24 刪了）
    const d = { tf: "4H", bars_completed: n, history: { n, t: col(0), o: col(1), h: col(2), l: col(3), c: col(4), v: col(5) }, symbol: { market: "fut", yahoo: "NQ=F" },
      chart: { bars: [], ma_sets: { short: [5, 10, 20] }, overlays: { gaps: { cols: [], rows: [] }, islands: [] }, legend: [] }, signals: {} };
    const ca = (p) => { const ce = console.error; console.error = () => {}; try { return renderToString(React.createElement(P.ChartArea, { d, p })); } finally { console.error = ce; } };
    const cnt = {}, draft0 = { ...def, ma: "ema", ma_n: ["7", "11", "30"], stop: "atr" };   // 面板上是字串、別的欄位要留著
    for (const [k, , ns] of P.MA_SETS) {
      const dr = P.pickMaSet(draft0, k), ap = lib3.normParams(dr, def).p;
      assert.ok(ap.ma === "sma" && ap.ma_n.join() === ns.join() && ap.stop === "atr" && P.maSetOf(ap) === k, k + " applied：" + JSON.stringify(ap));
      const w = P.withTrade(d, ap);
      cnt[k] = w.trade.trades.length;
      assert.ok(w.trade.p.ma === "sma" && w.trade.p.ma_n.join() === ns.join(), k + " 回測用的均線");
      const h = ca(ap).replace(/<!-- -->/g, "");
      for (const m of ns) assert.ok(h.includes('data-ma="sma' + m + '"') && h.includes(">SMA" + m + "<"), k + " 圖上要畫 SMA" + m);
      assert.ok(!/data-ma="ema\d/.test(h), k + " 不該畫 EMA");
    }
    assert.strictEqual(new Set(Object.values(cnt)).size, 3, "三組回測筆數要不同：" + JSON.stringify(cnt));
    const ema = { ...def, ma: "ema" }, he = ca(ema).replace(/<!-- -->/g, "");
    assert.ok(["5", "10", "20"].every((m) => he.includes('data-ma="ema' + m + '"') && he.includes(">EMA" + m + "<")) && !/data-ma="sma(5|10|20)"/.test(he), "EMA 時圖上畫 EMA、名稱也寫 EMA");
    const lg = renderToString(React.createElement(P.Legend, { d, p: ema })).replace(/<!-- -->/g, "");
    assert.ok(lg.includes("EMA5／EMA10／EMA20") && lg.includes("指數均線"), "圖例跟類型一致");
    assert.ok(renderToString(React.createElement(P.Legend, { d, p: def })).includes("SMA5／SMA10／SMA20"), "圖例 SMA");
    for (const p of [ema, { ...def, ma_n: [5, 10, 21] }, { ...def, ma_n: [8, 13, 35] }, null, {}]) assert.strictEqual(P.maSetOf(p), null, "不屬於三組要三顆不亮：" + JSON.stringify(p));
    const bi = lib3.PRESETS.map((x) => [x.name, P.maSetOf(lib3.normParams(x.p).p)]);
    assert.deepStrictEqual(bi, [["預設規則", "short"], ["短線快出", "short"], ["波段抱長", "short"], ["只做多・固定 5%", "short"], ["長線 SMA", "long"]], "內建策略：" + JSON.stringify(bi));
    const src = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(src.includes("const maSet = maSetOf(applied)") && !src.includes("setMaSet") && src.includes("setDraft((x) => pickMaSet(x, k))"), "按鈕亮＝由 applied 推、按下去改 draft");
    assert.ok(src.includes("p={applied}") && !/maSet=\{maSet\}/.test(src), "圖與圖例吃 applied");
  });
  await t("migrateRules（11-24 舊訪客）：存的 cur＝舊預設 EMA5/10/20 → 新預設 SMA（「短」亮）；改過一欄 → 保留；壞資料 → 新預設；新預設不變；saved 不動", async () => {
    const def = lib3.normParams({}).p;
    const old = { ma: "ema", ma_n: [5, 10, 20], fresh_n: 3, vol_on: true, vol_in: 1.2, vol_n: 10, side_ma: true,   // 改版前 DEFAULT_PARAMS 原文
      stop: "low_n", stop_n: 3, stop_pct: 5, atr_n: 14, atr_k: 2, stop_on: "touch", exit_ma: true, exit_k: 2, exit_delay: 0, vol_exit: true, vol_out: 2,
      max_hold_on: false, max_hold: 20, dir: "both", fee: 0, slip: 0, entry: "ma" };
    const m = P.migrateRules(old);
    assert.deepStrictEqual(m, def); assert.strictEqual(P.maSetOf(m), "short");
    const { entry, ...pre1123 } = old;   // 11-23 前存的沒有 entry 欄位＝當時也是預設
    assert.deepStrictEqual(P.migrateRules(pre1123), def);
    for (const [k, v] of [["ma_n", [5, 10, 21]], ["stop_n", 4], ["vol_on", false], ["dir", "long"], ["fee", 0.1], ["entry", "keyk"]]) {
      const c = { ...old, [k]: v }, r = P.migrateRules(c);
      assert.deepStrictEqual(r, lib3.normParams(c).p, "改過 " + k + " 要保留"); assert.strictEqual(r.ma, "ema"); assert.strictEqual(P.maSetOf(r), null);
    }
    for (const bad of [null, undefined, "x", 42, [], {}]) assert.deepStrictEqual(P.migrateRules(bad), def, "壞資料：" + JSON.stringify(bad));
    assert.deepStrictEqual(P.migrateRules(def), def, "新預設不變");
    const mine = { ...def, ma_n: [8, 13, 34] }; assert.deepStrictEqual(P.migrateRules(mine), mine);
    const sv = [{ name: "舊預設存一份", p: old }, { name: "我的", p: { ...old, stop_n: 5 } }];
    const cr = P.cleanRules({ cur: old, saved: sv, active: null });
    assert.deepStrictEqual(cr.cur, def);
    assert.deepStrictEqual(cr.saved, [{ name: "舊預設存一份", p: old }, { name: "我的", p: { ...old, stop_n: 5 } }], "saved 一律不動");
    assert.strictEqual(cr.active, null);
    const ca = P.cleanRules({ cur: old, saved: sv, active: "舊預設存一份" });   // 套用中的是自己存的規則 → cur 不遷移
    assert.deepStrictEqual(ca.cur, old, "套用自己存的規則不遷移"); assert.strictEqual(ca.active, "舊預設存一份");
    assert.deepStrictEqual(P.cleanRules({ cur: old, saved: sv, active: "內建：預設規則" }).cur, def, "套用內建預設照樣遷移");
  });
  await t("舊版內建策略遷移（11-24 Yoda）：cur＝舊版（EMA）短線快出／波段抱長／只做多・固定 5% → 新版同名、active 指向它；套用自己存的規則照舊；saved 不動", async () => {
    // 1edf010 lib/ta-trade.js 的 normParams(PRESETS[k].p).p 原文（git show 逐欄核對過）
    const base = { ma: "ema", ma_n: [5, 10, 20], fresh_n: 3, vol_on: true, vol_in: 1.2, vol_n: 10, side_ma: true, stop: "low_n", stop_n: 3, stop_pct: 5, atr_n: 14, atr_k: 2,
      stop_on: "touch", exit_ma: true, exit_k: 2, exit_delay: 0, vol_exit: true, vol_out: 2, max_hold_on: false, max_hold: 20, dir: "both", fee: 0, slip: 0, entry: "ma" };
    const OLD = { "短線快出": { ...base, stop_n: 2, exit_k: 1 }, "波段抱長": { ...base, stop: "atr", exit_k: 3, exit_delay: 3 }, "只做多・固定 5%": { ...base, stop: "pct", max_hold_on: true, dir: "long" } };
    const sv = [{ name: "我的", p: { ...base, stop_n: 5 } }];
    for (const [nm, o] of Object.entries(OLD)) {
      const nw = lib3.normParams(lib3.PRESETS.find((x) => x.name === nm).p).p;
      assert.strictEqual(nw.ma, "sma"); assert.deepStrictEqual({ ...nw, ma: "ema" }, o, nm + "：新版跟舊版只差 ma");
      for (const act of [null, "內建：" + nm, "內建：預設規則"]) {
        const r = P.cleanRules({ cur: o, saved: sv, active: act });
        assert.deepStrictEqual(r.cur, nw, nm + " active=" + act); assert.strictEqual(r.active, "內建：" + nm); assert.deepStrictEqual(r.saved, sv, "saved 不動");
        assert.strictEqual(P.maSetOf(r.cur), "short");
      }
      const { entry, ...noEntry } = o;   // 11-23 前存的沒有 entry
      assert.strictEqual(P.cleanRules({ cur: noEntry, saved: [], active: null }).active, "內建：" + nm);
      const mine = P.cleanRules({ cur: o, saved: [{ name: "我的", p: o }], active: "我的" });   // 套用自己存的規則 → 不遷移
      assert.deepStrictEqual([mine.cur, mine.active], [o, "我的"]);
      const tweak = P.cleanRules({ cur: { ...o, fee: 0.1 }, saved: [], active: "內建：" + nm });   // 改過一欄 → 不是舊版內建
      assert.strictEqual(tweak.cur.ma, "ema"); assert.strictEqual(tweak.cur.fee, 0.1);
      assert.deepStrictEqual(P.cleanRules({ cur: nw, saved: [], active: "內建：" + nm }).cur, nw, "新版不動");
    }
    const ls = P.cleanRules({ cur: lib3.normParams(lib3.PRESETS[4].p).p, saved: [], active: null });   // 長線 SMA 本來就是 SMA、沒變 → 不認成舊版
    assert.strictEqual(ls.active, null);
    assert.strictEqual(P.oldBuiltin(null), null); assert.strictEqual(P.oldBuiltin("x"), null);
  });
  await t("工具列（12-03 圖層選單）：第 1 行 週期｜均線｜顯示｜〔圖層▾〕｜劇本｜抵扣價推演、第 2 行〔副圖▾〕｜面板｜立刻更新；顯示鈕字「多／空」、全名留 aria-label 與 yoda_ta_side 不動", async () => {
    const src = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    const tb = src.slice(src.indexOf('<div className="ta-tabs" data-view={view}>'), src.indexOf("{rfBtn}"));
    const at = (x) => { const i = tb.indexOf(x); assert.ok(i >= 0, "工具列找不到 " + x); return i; };
    const order = ["<TfTabs ", 'aria-label="均線組"', 'aria-label="顯示"', '<TbMenu k="lay"', "<ScBtns sc={scOn} tf={tf} onPick={pickSc} />", "data-cr>抵扣價推演</button>", '<span className="ta-br"', '<TbMenu k="sub"', 'className="ta-seg ta-vseg"'];
    order.reduce((p, x) => { const i = at(x); assert.ok(i > p, x + " 順序不對"); return i; }, -1);
    assert.ok(!/data-(mk|ks|kk|lad|ol)[ >][^\n]*<\/button>/.test(tb) && !tb.includes("<select") && !tb.includes("疊圖"), "五顆分開的鈕、副圖下拉 select、「疊圖」組名都拿掉");
    for (const k of ["mk", "kk", "ks", "lad", "ol"]) assert.ok(src.includes('["' + k + '", '), "〔圖層▾〕有 " + k);
    assert.ok(src.includes('const MARKS_KEY = "yoda_ta_marks"') && src.includes('const KS_KEY = "yoda_ta_kstop"') && src.includes('const KK_KEY = "yoda_ta_kk"') && src.includes('LAD_KEY = "yoda_ta_lad", OL_KEY = "yoda_ta_ol"'), "各層 localStorage key 不變");
    assert.ok(src.includes('const SIDES = [["all", "全部", 0, "全部"], ["long", "多", 1, "只看多方"], ["short", "空", -1, "只看空方"]];') && src.includes('const SIDE_KEY = "yoda_ta_side";') && src.includes("data-side={k} aria-label={full}>{nm}</button>"), "鈕字多／空、aria-label 全名、localStorage 不動");
    assert.ok(/aria-label="顯示">\s*<span className="ta-seglab">顯示<\/span>\s*\{SIDES\.map/.test(src) && !src.includes('<span className="ta-seglab">訊號</span>'), "組名小字「顯示」");
  });
  await t("〔圖層▾〕〔副圖▾〕（12-03）：數字＝畫得出來又開著的層數；用不了的列灰掉、原因寫在列上；收著 hidden、開著 aria-expanded", async () => {
    const R = (o, rows) => renderToString(React.createElement(P.TbMenu, { k: "lay", open: "", setOpen: () => {}, label: "圖層", aria: "圖層", ...o },
      rows.map(([k, on, why]) => React.createElement(P.MnRow, { key: k, on, why, onPick: () => {}, nm: k, data: { "data-lay": k } })))).replace(/<!-- -->/g, "");
    const rows = [["mk", true, ""], ["ks", true, "只在日K"], ["ol", false, ""]];
    const shut = R({ n: 1, has: true }, rows), open = R({ n: 1, has: true, open: "lay" }, rows);
    assert.ok(shut.includes('aria-expanded="false"') && /class="ta-mnp"[^>]*hidden=""/.test(shut), "收著：aria-expanded=false、選單 hidden");
    assert.ok(open.includes('aria-expanded="true"') && !/class="ta-mnp"[^>]*hidden/.test(open) && open.includes('aria-controls="ta-mn-lay"') && open.includes('id="ta-mn-lay"'), "開著：aria-expanded=true、選單看得到");
    assert.ok(open.includes('<span class="n" aria-hidden="true">1</span>') && open.includes('aria-label="圖層，開著 1 層"'), "數字＝1");
    assert.ok(/<label class="off"><input type="checkbox" disabled="" data-lay="ks"\/><span>ks<\/span><small data-why="">只在日K<\/small><\/label>/.test(open), "用不了：灰、不勾、原因寫列上：" + open);
    assert.ok(/<label><input type="checkbox" data-lay="mk" checked=""\/>/.test(open) && /<label><input type="checkbox" data-lay="ol"\/>/.test(open), "能用的照開關狀態勾、沒有空 class：" + open);
    const dis = renderToString(React.createElement(P.TbMenu, { k: "sub", open: "sub", setOpen: () => {}, label: "副圖", aria: "副圖", dis: true, role: "radiogroup" }, null));
    assert.ok(dis.includes("disabled") && dis.includes('aria-expanded="false"') && /hidden=""/.test(dis) && !dis.includes('class="n"'), "整顆用不了：鈕灰、開著的狀態也收起、副圖沒有數字");
    const src = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(src.includes("const layN = layers.filter((x) => x[2] && !x[4] && x[7] !== false).length;"), "數字只算能畫的（第 8 欄 false＝開著但畫不出東西，例：支撐壓力類別全沒勾）");
    assert.ok(src.includes('["ks", "止漲止跌", ksOn, pickKs, tf === "D" ? "" : "只在日K"') && src.includes('["lad", "波段梯子", ladOn, pickLad, ladCan ? "" : dtf !== "D" ? "只在日K" : "只標美股指數（QQQ／SPY／NQ1!／^SOX）"'), "止漲止跌／梯子的灰掉原因");
    assert.ok(src.includes('["kk", "關鍵K", kkOn, pickKk, dv && noVolume(dv) ? "這檔沒有成交量" : ""]') && src.includes("const kkAll = useMemo(() => (noVolume(d) ? null :"), "沒成交量（^TWII 1H）關鍵K 畫不出來 → 那列灰掉＋原因、不算進數字");
    assert.ok(src.includes('if (k === "off") { setSubOn(false); lsSet(SUB_KEY, "0"); return; }'), "副圖選「不開」＝關、種類記著");
    assert.ok(src.includes('if (e.key !== "Escape" || !on) return;') && src.includes("e.nativeEvent.stopImmediatePropagation(); setOpen(\"\");") && src.includes('document.addEventListener("pointerdown", out); document.addEventListener("focusin", out);') && src.includes('el.querySelector(".ta-mnp input:not(:disabled)")'), "Esc 收起回按鈕（不連帶關 CSS 全螢幕）、點外面／焦點離開收起、打開時焦點到第一個能勾的");
  });
  await t("劇本（11-24）：工具列兩顆鈕在關鍵K 後面（12-03 五階段刪了）、用分隔；一次只開一顆、再按收起；週K 停用（說明在 title／aria）；不記 localStorage", async () => {
    const src = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(/<\/TbMenu>\s*<div className="ta-seg" role="group" aria-label="劇本與推演">\s*<ScBtns sc=\{scOn\} tf=\{tf\} onPick=\{pickSc\} \/>/.test(src), "鈕緊接在〔圖層▾〕後面");
    const html = (o) => renderToString(React.createElement("div", null, React.createElement(P.ScBtns, { sc: null, tf: "4H", onPick: () => {}, ...o }))).replace(/<!-- -->/g, "");
    const h0 = html({});
    assert.ok(/<span class="ta-vsep" aria-hidden="true"><\/span><span class="ta-seglab" aria-hidden="true">劇本<\/span><button[^>]*aria-label="空轉多劇本" data-sc="up"[^>]*>空轉多<\/button><button[^>]*aria-label="多轉空劇本" data-sc="dn"[^>]*>多轉空<\/button>/.test(h0), "分隔＋組名「劇本」＋兩顆鈕（11-24 縮短，aria-label 全名）：" + h0);
    assert.strictEqual((h0.match(/aria-pressed="true"/g) || []).length, 0, "預設都沒開");
    const hu = html({ sc: "up" });
    assert.ok(/aria-pressed="true" class="ta-tab on"[^>]*data-sc="up"/.test(hu) && /aria-pressed="false" class="ta-tab"[^>]*data-sc="dn"/.test(hu), "開空轉多：只有那顆亮");
    for (const tf of ["1H", "4H", "D"]) assert.ok(!html({ tf }).includes("disabled") && !html({ tf }).includes("劇本限"), tf + " 可用");
    const hw = html({ sc: "up", tf: "W" });
    assert.strictEqual((hw.match(/disabled=""/g) || []).length, 2, "週K 兩顆停用");
    assert.strictEqual((hw.match(/aria-pressed="true"/g) || []).length, 0, "週K 不顯示開著");
    assert.strictEqual((hw.match(/title="劇本限 1H／4H／日K"/g) || []).length, 2, "週K 說明只放停用鈕 title");
    assert.ok(hw.includes('aria-label="空轉多劇本，劇本限 1H／4H／日K"') && !hw.includes("data-sc-off"), "週K 說明放 aria、工具列不另放字（1440 排一行）");
    assert.strictEqual(P.nextSc(null, "up"), "up"); assert.strictEqual(P.nextSc("up", "dn"), "dn", "互斥：按另一顆＝換過去");
    assert.strictEqual(P.nextSc("up", "up"), null, "再按收起"); assert.strictEqual(P.nextSc("dn", "dn"), null);
    assert.ok(src.includes("const pickSc = (k) => { setScOn((x) => nextSc(x, k)); };"), "按下不切圖下面板（12-03：K 線永遠在）");
    assert.ok(!/yoda_ta_sc|lsSet\([^)]*[Ss]c[A-Z]?On/.test(src), "不記 localStorage");
    assert.ok(src.includes('sc={SC_TFS.includes(d.tf) ? scOn : null}'), "週K 不傳劇本給圖");
    assert.deepStrictEqual(P.SC_TFS, ["1H", "4H", "D"]);
  });
  await t("劇本（11-24）：圖上示意區（淡底 .022、虛線框 .32）、今天線、半透明示意 K、子分頁＋可能性高→低、點位表、示意不是預測只在圖下一行；算不出＝一行字", async () => {
    const fx = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "ta_5stage_nq4h.json"), "utf8"));
    const B = fx.bars, n = B.length, col = (j) => B.map((x) => x[j]);
    const d = { tf: "4H", symbol: { yahoo: "NQ=F", code: "NQ1!", market: "fut", timezone: "America/New_York" }, bars_completed: n,
      history: { t: col(0), o: col(1), h: col(2), l: col(3), c: col(4), v: col(5) }, chart: { bars: B.slice(-120).map((x) => ({ t: x[0], o: x[1], h: x[2], l: x[3], c: x[4], v: x[5] })) } };
    const p = lib3.normParams({ ma: "sma", ma_n: [8, 13, 34] }).p;
    const ca = (sc) => renderToString(React.createElement(P.ChartArea, { d, p, srOn: false, kkOn: false, sc })).replace(/<!-- -->/g, "");
    const off = ca(null);
    assert.ok(!off.includes("data-sim") && !off.includes("ta-sctl") && !off.includes("data-scpo") &&!off.includes("示意，不是預測"), "沒開不畫");
    const h = ca("up");
    assert.ok(/<rect class="sc-box"[^>]*fill="#9fb0c4" fill-opacity=".022" stroke="#9fb0c4" stroke-opacity=".32" stroke-dasharray="5 4"/.test(h), "示意區淡底＋虛線框");
    assert.ok(/<line class="sc-today"/.test(h) && h.includes("今天 " + B[n - 1][0].slice(5)), "今天線標最後一根收完的 K");
    assert.ok(/class="bd sim"[^>]*fill-opacity=".5"/.test(h), "示意 K 半透明");
    assert.ok(/role="tablist" aria-label="空轉多劇本"/.test(h) && h.includes("可能性高→低"), "子分頁＋可能性高→低");
    for (const nm of ["回踩 SMA34 再攻", "強勢上漲", "W 底回測多方關鍵K", "破底翻"]) assert.ok(h.includes(nm), "分頁名 " + nm);
    assert.strictEqual((h.match(/示意，不是預測/g) || []).length, 1, "只寫一次");
    assert.ok(/<div class="ta-scfoot">示意，不是預測<\/div>/.test(h), "寫在圖下");
    assert.ok(/data-scplan=""/.test(h) && h.includes("進場") && h.includes("出場1") && h.includes("出場2") && h.includes("停損"), "點位表");
    assert.ok(/data-n="(\d+)"/.test(h) && +h.match(/data-n="(\d+)"/)[1] > 120, "圖接上示意段");
    const hd = ca("dn");
    assert.ok(/aria-label="多轉空劇本"/.test(hd) && hd.includes("反彈測 SMA34 不過再跌") && hd.includes("假突破翻黑"), "多轉空四個分頁");
    for (const w of ["建議", "應該", "最佳", "推薦", "機率", "停利", "加碼", "出一半", "保本"]) assert.ok(!h.includes(w) && !hd.includes(w), "不寫「" + w + "」");
    // 算不出：沒有成交量 → 沒有多方關鍵K → W 底那條 null；ScPlan 寫一行字
    const nv = renderToString(React.createElement(P.ScPlan, { scr: { dir: 1, names: ["a", "b", "c", "d"], lv: [], list: [null, null, null, null] }, cur: null }));
    assert.ok(nv.includes("這檔目前算不出這個劇本") && !nv.includes("<table"), "算不出不硬畫");
    const tabs = renderToString(React.createElement(P.ScTabs, { scr: { dir: -1, names: ["a", "b", "c", "d"], list: [null, {}, null, null] }, k: 0, onPick: () => {} }));
    assert.ok(/class="ta-tab on none"/.test(tabs) && !/disabled/.test(tabs), "算不出的分頁照樣能點（點了顯示那行字）");
    const info = P.scInfo({ name: "x", dir: -1 }, { kind: "stop", name: "停損", cond: "c", p: 10, pnl: -2, pct: -1.5 });
    assert.strictEqual(info.sub, "示意段內未觸發（示意 K）"); assert.strictEqual(info.cls, "short");
    // 11-24 審查：開劇本時圖下的區間說明只算實際 K（結尾日期不空白、根數不含示意 K）；12-03 ③ 改關鍵K（不跟區間），改驗 ② 缺口的區間
    const ls0 = global.localStorage; global.localStorage = { getItem: (k) => (k === "yoda_ta_blk" ? "gap" : null), setItem() {} };
    const ce = console.error; console.error = () => {};
    let caps; try { caps = [null, "up"].map((sc) => (ca(sc).match(/② 跳空缺口 <span class="mut">區間 ([^<]*?) 全部/) || [])[1]); } finally { console.error = ce; global.localStorage = ls0; }
    assert.ok(caps[0] && caps[0].endsWith(B[n - 1][0] + "（120 根）"), "沒開劇本 " + caps[0]);
    assert.strictEqual(caps[1], caps[0], "開劇本後說明變了");
    // 11-24 審查：K 棒合併（grp>1）不跨「今天」：實際 K 那組只含實際 K
    const NN = 1600, AT = 1551, bb = [];
    let c0 = 100; for (let i = 0; i < NN; i++) { const o = c0; c0 = i >= AT ? c0 + 5 : c0 + Math.sin(i) * 0.5; bb.push({ t: "2026-01-01 00:00", o, h: Math.max(o, c0) + 0.3, l: Math.min(o, c0) - 0.3, c: c0, v: 10 }); }
    const kh = renderToString(React.createElement(P.KChart, { d: { tf: "1H", symbol: { yahoo: "X", market: "us", timezone: "America/New_York" }, chart: {} },
      full: { bars: bb, c: bb.map((x) => x.c), k0: 0 }, smas: [], yr: null, a: 0, b: NN, gaps: [], islands: [], rolls: [], sc: { at: AT, dir: 1, name: "x", plan: [] } }));
    const seg = (cls) => [...kh.matchAll(/<path class="(bd(?: sim)?)" d="([^"]*)"/g)].filter((x) => x[1] === cls).reduce((z, x) => z + (x[2].match(/M/g) || []).length, 0);
    assert.deepStrictEqual([seg("bd"), seg("bd sim")], [Math.ceil(AT / 2), Math.ceil((NN - AT) / 2)], "合併跨過今天");
    // 11-24 審查：在示意段裡放大再收起劇本 → 回預設區間（不是只剩 2 根）
    const srcCA = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(/const gone = rng\[0\] > NX - 2;\s*const b = gone \? NX : Math\.min\(rng\[1\], NX\), a = gone \? def0 :/.test(srcCA), "收起劇本後區間回預設");
  });
  await t("抵扣價（11-30 Yoda）：劇本開著（空轉多、多轉空都一樣）才在三條 SMA 的抵扣 K 收盤畫黃點＋週期；關劇本不畫；EMA 不畫、圖下一行小字；可見區間外不畫；滑過說明白話", async () => {
    const fx = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "ta_5stage_nq4h.json"), "utf8"));
    const B = fx.bars, n = B.length, col = (j) => B.map((x) => x[j]);
    const d = { tf: "4H", symbol: { yahoo: "NQ=F", code: "NQ1!", market: "fut", timezone: "America/New_York" }, bars_completed: n,
      history: { t: col(0), o: col(1), h: col(2), l: col(3), c: col(4), v: col(5) }, chart: { bars: B.slice(-120).map((x) => ({ t: x[0], o: x[1], h: x[2], l: x[3], c: x[4], v: x[5] })) } };
    const ca = (sc, p) => renderToString(React.createElement(P.ChartArea, { d, p, srOn: false, kkOn: false, sc })).replace(/<!-- -->/g, "");
    const sma = lib3.normParams({ ma: "sma", ma_n: [8, 13, 34] }).p, ema = lib3.normParams({ ma: "ema", ma_n: [8, 13, 34] }).p;
    const dots = (h) => [...h.matchAll(/<g class="dd-dot mk-hit" data-tip="dd" data-i="(\d+)" data-ns="([\d,]+)" data-p="([\d.]+)"/g)].map((m) => [+m[1], m[2], +m[3]]);
    assert.deepStrictEqual(dots(ca(null, sma)), [], "劇本關：不畫");
    const want = [[n - 34, "34", B[n - 34][4]], [n - 13, "13", B[n - 13][4]], [n - 8, "8", B[n - 8][4]]];
    const up = ca("up", sma), dn = ca("dn", sma);
    assert.deepStrictEqual(dots(up), want, "空轉多：三條 SMA 各一點，在抵扣 K 收盤");
    assert.deepStrictEqual(dots(dn), want, "多轉空：同一組");
    assert.ok(/<circle class="dd-c"[^>]*fill="#ffd21f" stroke="#0b0f15"/.test(up) && !up.includes('class="dd-t"'), "黃點＋深色描邊、旁邊不寫字（12-08）");
    assert.ok(!up.includes("EMA 沒有抵扣價"), "SMA 不寫 EMA 那行");
    const he = ca("up", ema);
    assert.deepStrictEqual(dots(he), [], "EMA：不畫");
    assert.strictEqual((he.match(/<div class="ta-scfoot" data-ddnote="">EMA 沒有抵扣價（改 SMA 才會顯示）<\/div>/g) || []).length, 1, "EMA：圖下一行小字");
    assert.ok(!ca(null, ema).includes("EMA 沒有抵扣價"), "劇本關：EMA 那行也不寫");
    // 可見區間外不畫（KChart 直接給 a：從 n-20 起，只剩 8、13 兩點）
    const full = P.fullSeries(d), dd = scLib.exports.deductionPoints(full.bars, [8, 13, 34], "sma");
    const kc = renderToString(React.createElement(P.KChart, { d, full, smas: [], yr: null, a: n - 20, b: n, srOn: false, dd })).replace(/<!-- -->/g, "");
    assert.deepStrictEqual(dots(kc).map((x) => x[1]), ["13", "8"], "34 那根在可見範圍外");
    // 合併：同一根 → 一個點、不寫字（12-08）；滑過說明每條一行
    let tip = null;
    const mg = [{ i: n - 13, c: B[n - 13][4], ns: [13, 34] }];
    const el = P.KChart({ d, full, smas: [], yr: null, a: n - 60, b: n, srOn: false, dd: mg, onTip: (k, t) => { tip = [k, t]; } });
    const find = (x) => (!x || typeof x !== "object" ? null : x.props && x.props.className === "dd-dot mk-hit" ? x : [].concat(x.props ? x.props.children : x).reduce((r, c) => r || find(c), null));
    const g = find(el);
    assert.ok(g && !renderToString(g).includes("<text"), "合併：只有點、不寫字");
    g.props.onMouseEnter({ clientX: 1, clientY: 1 });
    assert.strictEqual(tip[0], "dd"); assert.strictEqual(tip[1].rows.length, 2);
    const px = P.pxBy(P.pxRefOf(d))(B[n - 13][4]);   // 12-05 B1：全頁價位寫法（現價 ≥1000 寫整數）
    assert.deepStrictEqual(tip[1].rows[1], ["34 均線", "抵扣價 " + px + "（下一根扣掉這根；下一根收盤高於 " + px + "，均線上彎）"]);
  });
  await t("劇本點位一個數字（11-24）：同一點的價位虛線、右側標籤、點位表都是成交價；觸發價寫在條件欄（NQ 4H 兩個方向，進場成交價≠觸發價）", async () => {
    const fx = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "ta_5stage_nq4h.json"), "utf8"));
    // 11-24 稽核加距離上限後 NQ 4H 多轉空四條都算不出：多轉空改用上下翻轉的 NQ（＝原資料空轉多的鏡像，四條照樣有）
    const NB = fx.bars, K = scLib.exports.mirrorK(NB.map((x) => ({ h: x[2], l: x[3] })), scLib.exports.tickOf(NB.map((x) => ({ o: x[1], h: x[2], l: x[3], c: x[4] }))));
    const FB = NB.map(([t0, o, h, l, c, v]) => [t0, K - o, K - l, K - h, K - c, v]);
    const dOf = (B) => { const n = B.length, col = (j) => B.map((x) => x[j]); return { tf: "4H", symbol: { yahoo: "NQ=F", code: "NQ1!", market: "fut", timezone: "America/New_York" }, bars_completed: n,
      history: { t: col(0), o: col(1), h: col(2), l: col(3), c: col(4), v: col(5) }, chart: { bars: B.slice(-120).map((x) => ({ t: x[0], o: x[1], h: x[2], l: x[3], c: x[4], v: x[5] })) } }; };
    for (const ma_n of [[5, 10, 20], [8, 13, 34]]) for (const [sc, dir] of [["up", 1], ["dn", -1]]) {
      const p = lib3.normParams({ ma: "sma", ma_n }).p, nm = ma_n.join("/") + " " + sc, B = dir === 1 ? NB : FB, d = dOf(B);
      const fp = P.pxBy(P.pxRefOf(d));   // 12-05 B1：點位表、標籤、條件字裡的價位都是全頁價位寫法
      const h = renderToString(React.createElement(P.ChartArea, { d, p, srOn: false, kkOn: false, sc })).replace(/<!-- -->/g, "");
      const lines = Object.fromEntries([...h.matchAll(/<line class="sc-lv (\w+)"[^>]*data-p="([^"]+)"/g)].map((x) => [x[1], +x[2]]));
      // 11-24 稽核：右側標籤寫「劇本進場／劇本停損／劇本出場1／劇本出場2」（跟策略的停損、進場分開）；點位表欄名不變
      const labs = Object.fromEntries([...h.matchAll(/<text class="srl mk-lab"[^>]*>[↑↓]?劇本(進場|停損|出場1|出場2) ([^<]+)<\/text>/g)].map((x) => [x[1], x[2]]));
      const rows = [...h.matchAll(/<span class="sc-k (\w+)">([^<]*)<\/span><\/td><td[^>]*>([^<]*)<\/td><td[^>]*>([^<]*)<\/td>/g)].map((x) => ({ kind: x[1], name: x[2], cond: x[3], px: x[4] }));
      assert.strictEqual(rows.length, 4, nm + " 點位表四列");
      const plan = scLib.exports.scenarios(B.map((x) => ({ t: x[0], o: x[1], h: x[2], l: x[3], c: x[4], v: x[5] })), { tf: "4H", mkt: "fut", tz: "America/New_York", ma: "sma", ma_n, dir }).list[0].plan;
      for (const r of rows) {
        const pr = plan.find((z) => z.kind === r.kind);
        if (pr.level == null) { assert.ok(!(r.kind in lines) && !(r.name in labs), nm + " " + r.name + " 沒觸發價＝不畫線"); continue; }
        assert.strictEqual(labs[r.name], r.px, nm + " " + r.name + " 標籤 " + labs[r.name] + " ≠ 點位表 " + r.px);
        assert.strictEqual(fp(lines[r.kind]), r.px, nm + " " + r.name + " 虛線 " + lines[r.kind] + " ≠ 點位表 " + r.px);
        assert.ok(r.cond.includes(fp(pr.level)), nm + " " + r.name + " 條件要寫觸發價 " + fp(pr.level) + "：" + r.cond);
      }
      const en = plan.find((z) => z.kind === "entry");
      assert.ok(en.p !== en.level && labs["進場"] === fp(en.p) && !h.includes("劇本進場 " + fp(en.level) + "<"), nm + " 進場標籤是成交價、不是觸發價");
      const mk = [...h.matchAll(/<text class="sc-t mk-lab"[^>]*>([^<]+)<\/text>/g)].map((x) => x[1]);
      assert.deepStrictEqual(mk, ["劇本進場", "劇本出場1", "劇本出場2"], nm + " 記號文字");
      const cols = [...h.matchAll(/<line class="sc-lv \w+"[^>]*stroke="([^"]+)"/g)].map((x) => x[1].toLowerCase());
      assert.ok(cols.length === rows.filter((r) => plan.find((z) => z.kind === r.kind).level != null).length && cols.length >= 3 && cols.every((c) => c !== "#ff4d4d" && c !== "#9ad0ff" && c !== "#ffc94a"), nm + " 劇本線色跟策略停損紅／進場淡藍分開：" + cols);
    }
  });
  await t("劇本只看路徑（11-24）：亮＝只剩示意 K（示意區、今天線、延伸均線），沒有規劃點記號／虛線／右側標籤／點位表；熄＝照舊；記 localStorage、讀不到＝熄；劇本關時不顯示", async () => {
    const fx = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "ta_5stage_nq4h.json"), "utf8"));
    const NB = fx.bars, K = scLib.exports.mirrorK(NB.map((x) => ({ h: x[2], l: x[3] })), scLib.exports.tickOf(NB.map((x) => ({ o: x[1], h: x[2], l: x[3], c: x[4] }))));
    const dOf = (B) => { const n = B.length, col = (j) => B.map((x) => x[j]); return { tf: "4H", symbol: { yahoo: "NQ=F", code: "NQ1!", market: "fut", timezone: "America/New_York" }, bars_completed: n,
      history: { t: col(0), o: col(1), h: col(2), l: col(3), c: col(4), v: col(5) }, chart: { bars: B.slice(-120).map((x) => ({ t: x[0], o: x[1], h: x[2], l: x[3], c: x[4], v: x[5] })) } }; };
    // 多轉空用上下翻轉的 NQ（11-24 距離上限後原資料多轉空四條都算不出）
    const d = dOf(NB), dF = dOf(NB.map(([t0, o, h, l, c, v]) => [t0, K - o, K - l, K - h, K - c, v]));
    const p = lib3.normParams({ ma: "sma", ma_n: [8, 13, 34] }).p;
    const ls0 = global.localStorage, st = {};
    global.localStorage = { getItem: (k) => (k in st ? st[k] : null), setItem: (k, v) => { st[k] = String(v); }, removeItem: (k) => { delete st[k]; } };
    const ca = (sc) => renderToString(React.createElement(P.ChartArea, { d: sc === "dn" ? dF : d, p, srOn: false, kkOn: false, sc })).replace(/<!-- -->/g, "");
    try {
      for (const sc of ["up", "dn"]) {
        delete st.yoda_ta_path;
        const off = ca(sc);
        assert.ok(/aria-pressed="false" class="ta-tab ta-scpo" data-scpo="">只看路徑<\/button>/.test(off), sc + " 熄：鈕在子分頁那排");
        assert.ok(/sc-mk/.test(off) && /class="sc-lv /.test(off) && /data-scplan=""/.test(off), sc + " 熄：記號、虛線、點位表照舊");
        st.yoda_ta_path = "1";
        const on = ca(sc);
        assert.ok(/aria-pressed="true" class="ta-tab ta-scpo on"/.test(on), sc + " 亮");
        assert.ok(!/sc-mk|class="sc-lv |sc-t mk-lab|data-tip="sc"|data-scplan|ta-sclv/.test(on), sc + " 亮：不畫規劃點、虛線、標籤、點位表");
        assert.ok(/data-sim=""/.test(on) && /<line class="sc-today"/.test(on) && /class="bd sim"/.test(on) && on.includes("示意 K →"), sc + " 亮：示意區、今天線、示意 K 還在");
        assert.strictEqual(+on.match(/data-n="(\d+)"/)[1], +off.match(/data-n="(\d+)"/)[1], "示意段長度一樣（均線跟著延伸）");
        assert.ok(/<div class="ta-scfoot">示意，不是預測<\/div>/.test(on), "圖下那行照留");
      }
      assert.ok(!ca(null).includes("只看路徑"), "劇本關時不顯示");
      st.yoda_ta_path = "1"; assert.strictEqual(P.readPo(), true);
      st.yoda_ta_path = "x"; assert.strictEqual(P.readPo(), false);
      global.localStorage = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
      assert.strictEqual(P.readPo(), false, "讀不到＝熄");
    } finally { global.localStorage = ls0; }
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(raw.includes('const PO_KEY = "yoda_ta_path";') && raw.includes('const pickPo = () => { setPo(!po); lsSet(PO_KEY, po ? "0" : "1"); };'), "記 localStorage（兩種劇本同一個 key）");
  });
  await t("全螢幕（11-24）：鈕在圖上方「只看路徑」右邊（劇本關時那排只剩它）、工具列不再有 ⛶；有 API → requestFullscreen（含 webkit）、再按 exitFullscreen；沒有／被拒 → CSS 退路 class、再按還原", async () => {
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    const tb = raw.slice(raw.indexOf('<div className="ta-seg ta-vseg">'), raw.indexOf('<div className={"ta-pane" + (view !== "chart" && !fs ? " ta-sp" : "")} ref={paneRef}>'));
    assert.ok(tb.includes(">選擇權</button>") && !/ta-fsbtn|⛶|fsBtn/.test(tb.slice(0, tb.indexOf("計算中"))), "工具列不再有全螢幕鈕");
    assert.ok(/const fsBtn = \(\s*<button type="button" aria-pressed=\{!!fs\} className=\{"ta-tab ta-fsbtn"[^>]*aria-label="全螢幕"/.test(raw) && raw.includes("fsBtn={fsBtn} fs={!!fs} />"), "鈕交給 ChartArea");
    assert.ok(raw.includes('{fs && !d ? <div className="ta-sctabs">{fsBtn}</div> : null}'), "全螢幕中圖沒畫出來：離開鈕照樣在");
    const fx = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "ta_5stage_nq4h.json"), "utf8"));
    const B = fx.bars, n = B.length, col = (j) => B.map((x) => x[j]);
    const d = { tf: "4H", symbol: { yahoo: "NQ=F", code: "NQ1!", market: "fut", timezone: "America/New_York" }, bars_completed: n,
      history: { t: col(0), o: col(1), h: col(2), l: col(3), c: col(4), v: col(5) }, chart: { bars: B.slice(-120).map((x) => ({ t: x[0], o: x[1], h: x[2], l: x[3], c: x[4], v: x[5] })) } };
    const fb = React.createElement("button", { type: "button", className: "ta-tab ta-fsbtn", "data-fs": "" }, "⛶ 全螢幕");
    const ca = (sc) => renderToString(React.createElement(P.ChartArea, { d, p: lib3.normParams({ ma: "sma", ma_n: [8, 13, 34] }).p, srOn: false, kkOn: false, sc, fsBtn: fb })).replace(/<!-- -->/g, "");
    assert.ok(/data-scpo="">只看路徑<\/button><button type="button" class="ta-tab ta-fsbtn" data-fs="">⛶ 全螢幕<\/button><\/div>/.test(ca("up")), "劇本開：緊接在只看路徑右邊、同一排");
    assert.ok(/^<div class="ta-sctabs"><button type="button" class="ta-tab ta-fsbtn" data-fs="">⛶ 全螢幕<\/button><\/div>/.test(ca(null)), "劇本關：那排照樣在、只有全螢幕鈕");
    const css0 = fs.readFileSync(path.join(ROOT, "app", "ta", "ta.css"), "utf8");
    assert.ok(!css0.includes(".ta-tabs .ta-fsbtn") && !css0.includes(".ta-tabs{gap:4px;padding-right:4px}"), "工具列間距還原（組間 6、右留白 8）");
    assert.ok(raw.includes('<div ref={fsRef} className={"ta-right" + (fs ? " ta-fs" : "") + (fs === 2 ? " ta-fsfb" : "")}>'), "全螢幕的是右欄（工具列＋圖＋導覽列，不含左側面板）；退路 class ta-fsfb");
    assert.ok(raw.includes('document.addEventListener("fullscreenchange", sync)') && raw.includes('document.addEventListener("webkitfullscreenchange", sync)'), "狀態跟 document.fullscreenElement 同步");
    assert.ok(/document\.body\.style\.overflow = "hidden";[\s\S]{0,200}document\.body\.style\.overflow = ov;/.test(raw), "退路：body 不捲、離開還原");
    assert.ok(raw.includes("fs={!!fs} /></Boundary>"), "圖知道全螢幕（量寬高重畫）");
    const css = fs.readFileSync(path.join(ROOT, "app", "ta", "ta.css"), "utf8");
    assert.ok(/\.ta-right\.ta-fsfb\{position:fixed;inset:0;z-index:9000\}/.test(css), "CSS 退路鋪滿");
    const calls = [], got = [], set = (v) => got.push(v);
    const el = { requestFullscreen() { calls.push("req"); return Promise.resolve(); } }, doc = { fullscreenElement: null, exitFullscreen() { calls.push("exit"); } };
    P.toggleFs(el, 0, set, doc); assert.deepStrictEqual(calls, ["req"]); assert.deepStrictEqual(got, [], "API 成功：狀態由 fullscreenchange 設");
    doc.fullscreenElement = el; P.toggleFs(el, 1, set, doc); assert.deepStrictEqual(calls, ["req", "exit"], "再按離開");
    const wk = [], wel = { webkitRequestFullscreen() { wk.push("wreq"); } }, wdoc = { webkitFullscreenElement: null, webkitExitFullscreen() { wk.push("wexit"); } };
    P.toggleFs(wel, 0, set, wdoc); wdoc.webkitFullscreenElement = wel; P.toggleFs(wel, 1, set, wdoc); assert.deepStrictEqual(wk, ["wreq", "wexit"], "webkit 前綴");
    got.length = 0; P.toggleFs({}, 0, set, {}); assert.deepStrictEqual(got, [2], "不支援 → CSS 退路");
    got.length = 0; P.toggleFs({}, 2, set, {}); assert.deepStrictEqual(got, [0], "退路再按 → 還原");
    got.length = 0; P.toggleFs({ requestFullscreen() { throw new Error("x"); } }, 0, set, {}); assert.deepStrictEqual(got, [2], "丟例外 → 退路");
    got.length = 0; P.toggleFs({ requestFullscreen: () => Promise.reject(new Error("denied")) }, 0, set, {}); await new Promise((r) => setTimeout(r, 0)); assert.deepStrictEqual(got, [2], "被拒 → 退路");
    // 有 API 但一直不回（內嵌瀏覽器實測：promise 永遠 pending、沒 fullscreenchange）→ 1.5 秒後退路；成功的不會被誤退
    const g2 = [], g3 = [], g4 = [];
    P.toggleFs({ requestFullscreen: () => new Promise(() => {}) }, 0, (v) => g2.push(v), {});
    P.toggleFs({ requestFullscreen: () => Promise.resolve() }, 0, (v) => g3.push(v), {});
    P.toggleFs({ requestFullscreen: () => Promise.reject(new Error("denied")) }, 0, (v) => g4.push(v), {});
    await new Promise((r) => setTimeout(r, 1600));
    assert.deepStrictEqual(g2, [2], "不回應 → 退路"); assert.deepStrictEqual(g3, [], "成功（之後又離開）不誤退");
    assert.deepStrictEqual(g4, [2], "被拒只退一次（1.5 秒內按離開不會又跳回鋪滿）");
    assert.ok(/if \(e\.key === "Escape"\) setFs\(0\);/.test(raw), "退路 Esc 離開");
    assert.ok(/\(W - KL - KR\)/.test(raw) && /live\.current = \{ a, b, N: NX, W: kw, ext \}/.test(raw), "框選換算用目前的圖寬（12-01 加未來區 ext；12-02 抵扣價推演模擬沿用）");
    assert.ok(raw.includes("return Math.min(fs ? Infinity : KW_FIT, Math.max(KW, Math.round(((fs ? kh : KH) * el.clientWidth) / h)));") && raw.includes("const box = !pane ? null : fs ? pane : narrow() ? null : pane;") && raw.includes("const fit = () => setKw(kwMeasure(el, box, fs, kh));") && raw.includes("if (!box) { setKw(KW); return undefined; }"), "全螢幕量寬高反推圖寬；桌機平常縮進第一個畫面、開任何面板照整欄算（12-05 B2，圖不縮）；手機回 KW");
    const kh = (w) => renderToString(React.createElement(P.KChart, { d: { tf: "D", symbol: { yahoo: "X", market: "us" }, chart: {} }, full: { bars: [{ t: "2026-01-01", o: 1, h: 2, l: 0.5, c: 1.5, v: 1 }, { t: "2026-01-02", o: 1.5, h: 2.5, l: 1, c: 2, v: 1 }], c: [1.5, 2], k0: 0 }, smas: [], yr: null, a: 0, b: 2, gaps: [], islands: [], rolls: [], w }));
    assert.ok(kh(undefined).includes('viewBox="0 0 1000 526"') && kh(1600).includes('viewBox="0 0 1600 526"'), "KChart 依量到的寬重畫（高 526＝KH）");
  });
  await t("pastHalf：TA 票過半才續；普通票、壞票、沒期限 → 要問 status", async () => {
    const tk = (p) => "h." + Buffer.from(JSON.stringify(p)).toString("base64url") + ".s", n = Date.now() / 1000;
    assert.strictEqual(P.pastHalf(tk({ aud: "ta", iat: n - 86400, exp: n + 29 * 86400 })), false);
    assert.strictEqual(P.pastHalf(tk({ aud: "ta", iat: n - 16 * 86400, exp: n + 14 * 86400 })), true);
    assert.strictEqual(P.pastHalf(tk({ aud: "ta", iat: n - 40 * 86400, exp: n - 86400 })), true);   // 已過期
    assert.strictEqual(P.pastHalf(tk({ iat: n, exp: n + 3600 })), true);   // 普通票：換長效票
    assert.strictEqual(P.pastHalf(tk({ aud: "ta" })), true);
    assert.strictEqual(P.pastHalf("garbage"), true); assert.strictEqual(P.pastHalf(""), false);
  });
  await t("波浪分頁（11-24）：「指數位階」右邊有「波浪」鈕、readView 接受 wave、view===wave 才畫 WaveView（帶 call／gate）；工具列其他鈕照樣回 K 線", async () => {
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(raw.includes('import WaveView from "./WaveView";'), "import WaveView");
    assert.ok(/pickView\(view === "idx" \? "chart" : "idx"\)}>指數位階<\/button>\s*<button[^>]*aria-pressed={view === "wave"}[^>]*\s*onClick={\(\) => pickView\(view === "wave" \? "chart" : "wave"\)}>波浪<\/button>\s*<button[^]*?>強弱名單</.test(raw), "「波浪」緊接在「指數位階」右邊、「強弱名單」左邊");
    assert.ok(/{view === "wave" \? \(\s*<div className="ta-bpane" ref={bpRef} data-view={view}>\s*<Boundary reset={view}><WaveView key={rkOf\("wave"\)} rk={rkOf\("wave"\)} call={calls\.wave} gate={gate} \/><\/Boundary>/.test(raw), "view===wave 才畫，帶 call／gate");
    const st = {}; globalThis.localStorage = { getItem: (k) => (k in st ? st[k] : null), setItem: (k, v) => { st[k] = String(v); }, removeItem: (k) => { delete st[k]; } };
    st.yoda_ta_view = "wave"; assert.strictEqual(P.readView(), "wave");
    st.yoda_ta_view = "waves"; assert.strictEqual(P.readView(), "chart");
    assert.ok(!fs.readFileSync(path.join(ROOT, "app", "ta", "ta.css"), "utf8").includes('.ta-tabs:not([data-view="chart"])'), "12-03：K 線永遠在，開圖下面板時 K 線鈕照樣顯示選中");
  });

  await t("波段訊號分頁（11-26，12-01 由「多空波段」改名）：「選擇權」右邊有「波段訊號」鈕、readView 接受 swing、view===swing 才畫 SwingView（帶 call／gate）", async () => {
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(raw.includes('import SwingView from "./SwingView";'));
    assert.ok(/>選擇權<\/button>\s*<button[^>]*aria-pressed={view === "swing"}[^>]*\s*onClick={\(\) => pickView\(view === "swing" \? "chart" : "swing"\)}>波段訊號<\/button>/.test(raw), "「波段訊號」緊接在「選擇權」右邊");
    assert.ok(/{view === "swing" \? \(\s*<div className="ta-bpane" ref={bpRef} data-view={view}>\s*<Boundary reset={view}><SwingView key={rkOf\("swing"\)} call={calls\.swing} gate={gate} \/><\/Boundary>/.test(raw), "view===swing 才畫");
    const st = {}; globalThis.localStorage = { getItem: (k) => (k in st ? st[k] : null), setItem: (k, v) => { st[k] = String(v); }, removeItem: (k) => { delete st[k]; } };
    st.yoda_ta_view = "swing"; assert.strictEqual(P.readView(), "swing");
  });

  await t("同一張 K 線（12-03 Yoda）：六顆分頁鈕換圖下面板、K 線永遠在不卸載；K 線功能鈕不再切 view；面板在 K 線區塊外（換商品／週期不重載）；開面板時 ①②③ 讓位", async () => {
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(!raw.includes('hidden={view !== "chart"}') && raw.includes('<div className={"ta-pane" + (view !== "chart" && !fs ? " ta-sp" : "")} ref={paneRef}>'), "K 線那頁不再藏起來");
    assert.strictEqual((raw.match(/pickView\("chart"\)/g) || []).length, 0, "沒有任何地方強制切回 chart");
    assert.strictEqual((raw.match(/onClick=\{\(\) => pickView\(view === "(\w+)" \? "chart" : "\1"\)\}/g) || []).length, 5, "分析線圖／SMC／指數位階／波浪／波段訊號再按一次＝回 ①②③（12-04 加 SMC）");
    assert.ok(raw.includes('onClick={() => pickView(rsttOn ? "chart" : readRstt())} data-rstt="">強弱名單</button>') && raw.includes('pickView(view === "opt" ? "chart" : "opt"); }}>選擇權</button>'), "強弱名單、選擇權再按一次也回 ①②③（12-03 五顆面板鈕）");
    const pane = raw.slice(raw.indexOf('<div className={"ta-pane" + (view !== "chart" && !fs ? " ta-sp" : "")} ref={paneRef}>'), raw.indexOf('<div className="ta-foot">')).replace(/\r\n/g, "\n");   // autocrlf 簽出是 CRLF
    assert.strictEqual((pane.match(/<div className="ta-bpane" ref=\{bpRef\} data-view=\{view\}>/g) || []).length, 7, "七個面板都在 K 線那頁裡（12-03 區間強弱＋趨勢樣板併成強弱名單；12-04 加分析線圖、SMC）");
    assert.ok(pane.indexOf('<div className="ta-one"') < pane.indexOf("</Boundary>\n            ) : null}") && pane.indexOf("</Boundary>\n            ) : null}") < pane.indexOf('className="ta-bpane"'), "面板在 {d ? ... : null} 之後（K 線區塊外，換商品／週期不重掛）");
    assert.ok(raw.includes('blk={view === "chart"}') && raw.includes("{blk ? <BlockTabs d={d} view={view} /> : null}"), "開面板時 ①②③ 讓位");
    assert.ok(!raw.slice(raw.indexOf("{/* 全螢幕中圖沒畫出來"), raw.indexOf('<div className={"ta-pane" + (view !== "chart" && !fs ? " ta-sp" : "")} ref={paneRef}>')).includes("view ==="), "右欄不再有整頁換掉的分頁");
    // localStorage 舊值相容
    const st = {}; globalThis.localStorage = { getItem: (k) => (k in st ? st[k] : null), setItem: (k, v) => { st[k] = String(v); }, removeItem: (k) => { delete st[k]; } };
    for (const v of ["chart", "idx", "wave", "rs", "tt", "opt", "swing", "an"]) { st.yoda_ta_view = v; assert.strictEqual(P.readView(), v); }
    const css = fs.readFileSync(path.join(ROOT, "app", "ta", "ta.css"), "utf8");
    assert.ok(/\.ta-bpane\{[^}]*border-top:1px solid var\(--border\)/.test(css), "面板跟 K 線區之間一條分隔線");
    // 12-03 審查：桌機開面板＝兩格（K 線區 62%、面板自己捲），不再自動捲到 35%；關面板 K 線回頂；手機照舊單欄
    assert.ok(css.includes(".ta-pane.ta-sp{display:flex;flex-direction:column;overflow:hidden;padding:0}") && css.includes(".ta-sp>.ta-kreg{flex:0 0 62%;") && /\.ta-sp>\.ta-bw\{flex:1 1 0;min-height:0;overflow:auto/.test(css), "兩格版面");
    assert.ok(css.includes(".ta-pane.ta-sp{display:block;overflow:visible;"), "手機不分兩格");
    assert.ok(!css.includes(".ta-pane[hidden]"), "死規則拿掉");
    assert.ok(raw.includes('box = el && !fs && el.closest(".ta-sp > .ta-kreg")') && raw.includes("box.scrollTop = Math.max(0, Math.min(y0 + (r.height * 416) / kh - (box.clientHeight - 8), y0));"), "K 線區放不下價格區時捲到價格區整塊露出（kh＝開副圖時加 SUB_H，12-03 第二期）");
    assert.ok(!raw.includes("pr.height * 0.35") && raw.includes('if (view === "chart" || !el || !narrow() ||'), "只有手機才自動捲到面板");
    assert.ok(raw.indexOf('<div className="ta-bw">') < raw.indexOf('<div className="ta-bpane"') && raw.indexOf('<div className="ta-bw">') > raw.indexOf('<div className="ta-kreg" ref={kregRef}>'), "面板＋頁尾包一層、在 K 線區後面");
  });

  await t("同一張 K 線第二期（12-03）：副圖在量下方同一條 X 軸（圖變高 SUB_H）、梯子每段第一天紅字、選擇權價位線＋右軸標籤；週K／1H 不畫副圖與梯子；不適用的代號寫原因", async () => {
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    const d = mkD({ n: 60 }), full = P.fullSeries(d), N = full.bars.length, ds = full.bars.map((x) => x.t);
    const sw = { through: ds[N - 1], dates: ds, top: ds.map((_, i) => (i % 7) * 10), bottom: ds.map((_, i) => (i === 3 ? null : 50)),
      temp: { NQ: { name: "那斯達克", s: { dates: ds, c: ds.map(() => 33.3) }, l: null } },
      ladder: { "bear_止跌": { t: "止跌四項", d: "四項同一天", s: "0".repeat(N - 6) + "110011" }, "bull_翻多": { t: "翻空", d: "", s: "1" + "0".repeat(N - 1) } } };
    const ca = (dd, extra) => renderToString(React.createElement(P.ChartArea, { d: dd, p: lib3.normParams({}).p, kkOn: false, ...extra })).replace(/<!-- -->/g, "");
    const H0 = /viewBox="0 0 1000 (\d+)"/.exec(ca(d, {}))[1];
    const h = ca(d, { sub: { kind: "sw", mk: "NQ", data: sw }, lad: sw, ol: [{ p: 104, kind: "k", col: "#7fd1ff", dash: "6 4", t: "履約 104.00", info: { title: "x", rows: [] } }, { p: 101.5, kind: "be", col: "#ffb347", dash: "2 3", t: "兩平 101.50", info: { title: "x", rows: [] } }] });
    assert.strictEqual(+/viewBox="0 0 1000 (\d+)"/.exec(h)[1], +H0 + P.SUB_H, "開副圖圖變高 SUB_H，時間軸在最下面");
    assert.ok((h.match(/class="sub-l" data-sub="top"/g) || []).length >= 1 && h.includes('data-sub="bot"') && h.includes('data-sub="temp"') && h.includes('class="sub-hit" data-tip="sub"'), "三條線＋滑過感應區");
    assert.ok(h.includes(">波段訊號分數（美股）<") && h.includes(">頂部訊號<") && h.includes(">溫度・那斯達克<"), "左上寫名稱與線名");
    const lad = [...h.matchAll(/class="lad-t"[^>]*data-lad="([^"]+)" data-d="([^"]+)"[^>]*>([^<]+)</g)].map((m) => [m[1], m[2], m[3]]);
    assert.deepStrictEqual(lad.filter((x) => ds.slice(-40).includes(x[1])), [["bear_止跌", ds[N - 6], "止跌"], ["bear_止跌", ds[N - 2], "止跌"]], "每段只標第一天（可見區）");
    assert.ok(/class="lad-t"[^>]*style="fill:#ff5f6b"/.test(h), "亮＝紅");
    assert.ok(h.includes('data-ol="k" data-p="104"') && h.includes('data-ol="be" data-p="101.5"') && h.includes(">履約 104.00<") && h.includes(">兩平 101.50<"), "選擇權價位：兩條線＋右軸標籤");
    const w = ca({ ...d, tf: "W" }, { sub: { kind: "sw", mk: "NQ", data: sw }, lad: sw });
    assert.ok(w.includes('data-sub="top"') && !w.includes("lad-t"), "週K：副圖照畫（取該週最後一天）、梯子不畫");
    const i1 = ca({ ...d, tf: "1H" }, { sub: { kind: "sw", mk: "NQ", data: sw }, lad: sw });
    assert.ok(!i1.includes("sub-l") && !i1.includes("lad-t") && /viewBox="0 0 1000 526"/.test(i1), "1H：沒有副圖、沒有梯子");
    const f = ca(d, { ovFoot: ["副圖・波段訊號分數：讀取中…"] });
    assert.ok(f.includes('data-ovnote="">副圖・波段訊號分數：讀取中…<'), "讀取中／錯誤寫在圖下小字");
    assert.ok(raw.includes('[["off", "不開", ""], ["sw", "波段分數", usMk ? "" : "只美股指數"], ["tt", "樣板占比", ttMk ? "" : "這檔沒有"]]') && raw.includes('role="radiogroup" dis={!subEff}') && raw.includes('["lad", "波段梯子", ladOn, pickLad, ladCan ? ""'), "工具列：〔副圖▾〕單選（這檔／這個週期用不了就灰掉）、〔圖層▾〕波段梯子只日K＋美股指數（審查 12-03 改名，跟面板「波段訊號」分開）");
    // 審查 12-03：灰鈕不寫圖下說明、原因寫鈕旁小字；選的種類不適用就改畫可用的；開副圖寬度上限不放寬
    assert.ok(raw.includes('const subEff = subTf ? (subAv.includes(subK) ? subK : subAv[0] || null) : null, ladCan = dtf === "D" && !!usMk;') && raw.includes('data-ovwhy=""') && !raw.includes("foot.push(SUB_TF_TXT)") && !raw.includes("foot.push(LAD_TF_TXT)"), "灰鈕原因寫鈕旁、不進圖下；種類自動改可用的");
    assert.ok(raw.includes('"作空試算的結構還算不出來（見面板上的錯誤）"') && raw.includes("主圖不支援這個指數，看不到價位線"), "選擇權價位例外提示依來源分開");
    // 可見區沒資料：圖例淡化＋中央小字；資料源比可見區最後一根早：圖例寫「到 MM-DD」
    const sw2 = { ...sw, top: ds.map((_, i) => (i >= N - 5 ? null : 20)), bottom: ds.map(() => null) };
    const hm = ca(d, { sub: { kind: "sw", mk: "NQ", data: sw2 } });
    assert.ok(hm.includes(">頂部訊號 到 " + ds[N - 6].slice(5, 10) + "<"), "頂部訊號晚五天 → 圖例寫到哪天");
    assert.ok(/fill-opacity="0.35"[^>]*>底部訊號</.test(hm) && hm.includes('class="ckey sub-miss"') && hm.includes(">底部訊號 沒有資料<"), "底部訊號可見區沒值 → 淡化＋中央小字");
    assert.ok(raw.includes('const [olOn, setOlOn] = useState(() => lsGet(OL_KEY) === "1");'), "選擇權價位預設關");
  });

  await t("訊號開關式（11-24）：點亮著的那顆＝全關 none、全關點哪顆切哪顆；none 存得住；圖上無 ▲▼✕／停損線／出場線；不閃；① 只寫「訊號已全關」；回測照算", async () => {
    assert.strictEqual(P.nextSide("short", "short"), "none"); assert.strictEqual(P.nextSide("all", "all"), "none");
    assert.strictEqual(P.nextSide("none", "long"), "long"); assert.strictEqual(P.nextSide("none", "all"), "all"); assert.strictEqual(P.nextSide("long", "short"), "short");
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(raw.includes("const v = nextSide(side, k); setSide(v); lsSet(SIDE_KEY, v);"), "pickSide 走 nextSide 並存 localStorage");
    assert.ok(raw.includes("aria-pressed={side === k}"), "none 時三顆 aria-pressed 都 false");
    const st = {}; globalThis.localStorage = { getItem: (k) => (k in st ? st[k] : null), setItem: (k, v) => { st[k] = String(v); }, removeItem: (k) => { delete st[k]; } };
    st.yoda_ta_side = "none"; assert.strictEqual(P.readSide(), "none", "重新整理保留全關");
    for (const v of ["NONE", "off", " none"]) { st.yoda_ta_side = v; assert.strictEqual(P.readSide(), "all", v); }
    const w = P.withTrade(mkD({}), { ...lib3.normParams({}).p, vol_on: false, fresh_n: 1 });
    assert.ok(w.trade.trades.length > 0 && w.chart.exit_line, "測資要有交易與出場線");
    const kc = (d) => { const full = P.fullSeries(d); return renderToString(React.createElement(P.KChart, { d, full, smas: [], a: 0, b: full.bars.length, gaps: [], islands: [], rolls: [] })).replace(/<!-- -->/g, ""); };
    const on = kc(w), N = P.sideTrade(w, "none"), off = kc(N);
    assert.ok(/mk-entry|mk-exit/.test(on) && on.includes("exit_ma") && on.includes(">停損<") && /data-kind="stop"/.test(on), "全部：有記號、出場線、停損線");
    assert.ok(!/mk-entry|mk-exit|trlink|mk-lab|data-tip="(entry|exit)"/.test(off), "全關：沒有 ▲▼✕、連線、記號字");
    assert.ok(!off.includes("exit_ma") && !/data-kind="(stop|open_stop|open_entry)"/.test(off) && !off.includes(">停損<") && !off.includes(">出場線"), "全關：沒有停損線、出場線與線名");
    assert.ok(!off.includes("區間內沒有"), "全關不是「沒有某方訊號」");
    assert.strictEqual(w.trade.trades.length > 0 && N.trade.trades.length, 0); assert.ok(w.chart.exit_line, "原資料沒被改（回測照算，點回來立刻有）");
    assert.strictEqual(P.sideTrade(w, "all"), w);
    assert.strictEqual(renderToString(React.createElement(P.BadBanner, { d: { ...w, trade: { ...w.trade, banner: { bad: true, text: "表現不好" } } } })).includes("表現不好"), true);
    assert.strictEqual(renderToString(React.createElement(P.BadBanner, { d: P.sideTrade({ ...w, trade: { ...w.trade, banner: { bad: true, text: "表現不好" } } }, "none") })), "", "全關：圖上方規則表現橫幅不顯示");
    const th = renderToString(React.createElement(P.Trade, { d: N }));
    assert.ok(th.includes("訊號已全關") && !th.includes("<table") && !th.includes("回測期間"), th);
    // 11-24：全關時圖例拿掉交易項目（出場線、進場、停損、✕ 出場、進→出、持倉中、滑過記號），均線／關鍵K／島狀反轉／引擎給的照舊
    const wl = { ...w, chart: { ...w.chart, legend: [{ key: "gap", label: "缺口", desc: "方框" }] } };
    const lgOn = renderToString(React.createElement(P.Legend, { d: wl })).replace(/<!-- -->/g, ""), lgOff = renderToString(React.createElement(P.Legend, { d: P.sideTrade(wl, "none") })).replace(/<!-- -->/g, "");
    const TRL = ["（出場線）", "多進／空進", "</span>停損</dt>", "✕ 出場", "進→出", "持倉中", "滑過記號"], KEEP = ["均線", "關鍵K", "島狀反轉", "缺口", "右側標籤"];
    for (const x of [...TRL, ...KEEP]) assert.ok(lgOn.includes(x), "全部：圖例有 " + x);
    for (const x of TRL) assert.ok(!lgOff.includes(x), "全關：圖例不該有 " + x);
    for (const x of KEEP) assert.ok(lgOff.includes(x), "全關：圖例照留 " + x);
    assert.strictEqual(w.trade_legend.length, wl.trade_legend.length, "原資料圖例沒被改");
    const tr = (side, t) => ({ side, entry_t: t }), now = Date.UTC(2026, 10, 23, 6, 0);
    const r1 = { trades: [tr(-1, "2026-11-23 12:00")], open: { side: 1, entry_t: "2026-11-23 13:00" } }, r4 = { trades: [tr(-1, "2026-11-23 09:00")], open: { side: 1, entry_t: "2026-11-23 12:00" } };
    assert.ok(P.mtfBlink(r1, r4, "Asia/Taipei", "all", now), "測資 all 會閃");
    assert.strictEqual(P.mtfBlink(r1, r4, "Asia/Taipei", "none", now), null, "全關不閃");
  });

  // ---------- 〔立刻更新〕（12-01 Yoda「技術分析 網站 一打開就要全部自動更新 還要新增一個[立刻更新]按鈕」）----------
  await t("立刻更新：工具列有鈕（aria-label、更新中…／已更新 HH:MM／更新失敗：原因），按下＝refresh(目前分頁, true)", async () => {
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(/<button type="button" className="ta-tab ta-rfbtn" data-rf="" aria-label="立刻更新 K 線與目前面板的資料"[^>]*onClick=\{\(\) => \{ for \(const v of rfViews\(view\)\) refresh\(v, true\); \}\}>⟳ 立刻更新<\/button>/.test(raw), "鈕＋aria-label＋按下重抓 K 線＋目前面板");
    assert.ok(raw.includes('role="status" aria-live="polite"') && raw.includes('ns.n ? "更新中…" : ns.err ? "更新失敗：" + ns.err : pErr ? "面板更新失敗：" + pErr : ns.at ? "已更新 " + hm(ns.at)'), "狀態字");
    // 12-03 審查：K 線永遠在 → 面板開著也要更新 K 線；狀態字以 K 線為主、面板錯誤標「面板」、全螢幕不寫面板
    assert.deepStrictEqual(P.rfViews("chart"), ["chart"]); assert.deepStrictEqual(P.rfViews("rs"), ["chart", "rs"]); assert.deepStrictEqual(P.rfViews("swing"), ["chart", "swing"]);
    assert.ok(raw.includes('const nc = nt.chart || {}, nv = view === "chart" || fs ? {} : nt[view] || {};') && raw.includes("const ns = { n: (nc.n || 0) + (nv.n || 0), err: nc.err || \"\", at: nc.at };"), "狀態看 nt.chart（＋面板）");
    const bar = raw.slice(raw.indexOf('<div className="ta-tabs" data-view={view}>'), raw.indexOf("{/* 全螢幕中切到別的分頁"));
    assert.ok(bar.includes("{rfBtn}"), "鈕在工具列裡");
    assert.deepStrictEqual(P.VIEWS, ["chart", "idx", "wave", "rs", "tt", "opt", "swing"], "七個分頁都記時間");
    for (const v of P.VIEWS) if (v !== "chart") assert.ok(raw.includes("calls." + v + "(") || raw.includes("call={calls." + v + "}"), v + " 走 calls." + v + "（記更新時間）");
    assert.ok(raw.includes('(bg ? call : calls.chart)("/api/ta-live", { symbol: s, tf: t, ...(mode === "fresh" ? { fresh: true } : {}) })'), "K 線立刻更新帶 fresh:true");
    const rf = raw.slice(raw.indexOf("const refresh = (v, force) =>"), raw.indexOf("const rfRef = useRef(refresh)"));
    assert.ok(rf.includes('fetchTf(s, t, force ? "fresh" : "net")'), "K 線：按鈕跳過伺服器快取；自動重抓只跳過頁面記憶體");
    assert.ok(rf.includes("if (!j.ok) { gate(j); return; }"), "K 線重抓失敗：舊圖留著（不 setData(null)）");
    assert.ok(rf.includes("runRs(rsMkt, rsBody.current[rsMkt] || {})"), "區間強弱：用同一組條件重算");
    assert.ok(rf.includes('else if (v === "tt") loadTt(rsMkt);') && rf.includes("runOpt(opt.sym, opt.exp") && rf.includes('calls.idx("/api/ta-idx", {}).then((j) => { if (!gate(j) && j.ok) setIdx(') && rf.includes("else bump();"), "其他分頁都會重抓（指數位階、趨勢樣板抓到才換，失敗留舊內容）");
  });
  await t("立刻更新（審查修正）：記憶體命中也遞增 seq（舊回應不蓋新選的週期）；換代號清掉按鈕旁舊錯誤；背景 1H／4H、作空試算的門檻不記狀態；趨勢樣板 seq 守門", async () => {
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    const ld = raw.slice(raw.indexOf("const load = useCallback(async (s, t) =>"), raw.indexOf("const [mtf, setMtf] = useState(null);"));
    assert.ok(ld.includes("if (cache.current.has(ck)) { ++seq.current; setBusy(false); setData(cache.current.get(ck)); return; }"), "記憶體命中遞增 seq");
    assert.ok(ld.includes("setSym(s); setTf(t); setErr(null); clrChartSt();") && ld.includes("clrChartSt(); setErr({ reason"), "換代號／查詢失敗：清掉〔立刻更新〕旁的舊錯誤與節流提示");
    assert.ok(raw.includes('setRfNote(""); setNt((a) => (a.chart && a.chart.err ? { ...a, chart: { ...a.chart, err: "" } } : a));'), "clrChartSt 內容");
    assert.ok(raw.includes('(bg ? call : calls.chart)("/api/ta-live"') && raw.includes("MTF_TFS.map((k) => fetchTf(sym, k, undefined, true))"), "共振背景抓不記狀態");
    assert.ok(raw.includes("call={calls.opt} ckCall={call}"), "作空試算：門檻用不記狀態的 call");
    const sv = fs.readFileSync(path.join(ROOT, "app", "ta", "ShortView.jsx"), "utf8");
    assert.ok(sv.includes("ShortView({ call, ckCall = call,") && sv.includes('ckCall("/api/ta-swing", { op: "ck" })') && !sv.includes('call("/api/ta-swing"'), "ShortView 門檻走 ckCall");
    const tt = raw.slice(raw.indexOf("const loadTt = useCallback("), raw.indexOf("const runOpt = useCallback("));
    assert.ok(tt.includes("if (my !== ttSeq.current[mk]) return;") && tt.includes("a[mk] && a[mk].data ? a[mk] : { error:"), "趨勢樣板：只收最後一次、失敗留舊表");
    assert.ok(raw.includes('j.stale ? "行情來源沒回應，這次沿用上一次抓的"'), "引擎掛掉退回快取：照實說");
  });
  await t("立刻更新：開頁就向伺服器抓（no-store、子分頁記憶體只認這次開頁）；切回來距上次 ≥ 15 分鐘自動重抓目前分頁", async () => {
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(/fetch\(url, \{ method: "POST", headers, body: JSON\.stringify\(body\), cache: "no-store" \}\)/.test(raw), "瀏覽器不吃 fetch 快取");
    assert.strictEqual(P.STALE_MS, 15 * 60 * 1000);
    const ef = raw.slice(raw.indexOf("const ntRef = useRef(nt)"), raw.indexOf("const ns = nt[view] || {};"));
    assert.ok(ef.includes('document.addEventListener("visibilitychange", f)') && ef.includes("for (const v of rfViews(view)) {") && ef.includes("Date.now() - x.at >= STALE_MS) rfRef.current(v, false)") && ef.includes("}, [phase, view]);"), "背景切回／切分頁 15 分鐘自動重抓（不帶 force）");
    assert.ok(raw.includes("const [pid] = useState(() => String(Date.now()));") && raw.includes('<WaveView key={rkOf("wave")} rk={rkOf("wave")}') && raw.includes('<ShortView key={rkOf("opt")} rk={rkOf("opt")}') && raw.includes('<SwingView key={rkOf("swing")}'), "子分頁帶這次開頁＋第幾次更新");
    const wv = fs.readFileSync(path.join(ROOT, "app", "ta", "WaveView.jsx"), "utf8");
    assert.ok(wv.includes("useState(() => (memo && memo.rk === rk ? memo : null))") && wv.includes("memo = { rk, date: j.date, html: j.html }"), "波浪：rk 不同就重抓");
    // 作空試算：MEMO 只認同一個 rk（render 時就清，SSR 驗得到）
    global.React = React;   // ShortView 用 classic JSX 轉譯（這裡沒幫它補 require("react")）
    const SV = shMod.exports, sv = (rk) => renderToString(React.createElement(SV.default, { call: () => new Promise(() => {}), gate: () => false, SortTable: () => null, rk }));
    SV.MEMO.ZZZ = { base: { x: 1 } }; sv("p1.0");
    assert.ok(!SV.MEMO.ZZZ, "新的開頁／更新：舊報價清掉");
    SV.MEMO.ZZZ = { base: { x: 1 } }; sv("p1.0");
    assert.ok(SV.MEMO.ZZZ, "同一個 rk（切子分頁再回來）：留著不重抓");
    sv(undefined); assert.ok(SV.MEMO.ZZZ, "沒給 rk（舊呼叫法）不清");
    delete SV.MEMO.ZZZ; delete global.React;
  });
  await t("立刻更新：hm＝台灣時間 HH:MM（不是今天加 MM-DD）；K 線標題列有「HH:MM 抓取」；每個分頁寫資料到哪天／多久更新；手機寬不撐寬", async () => {
    const realNow = Date.now;
    try {
      Date.now = () => Date.UTC(2026, 11, 1, 2, 0);   // 台灣 12-01 10:00
      assert.strictEqual(P.hm(Date.UTC(2026, 11, 1, 1, 5)), "09:05");
      assert.strictEqual(P.hm(Date.UTC(2026, 10, 30, 13, 30)), "11-30 21:30");
      assert.strictEqual(P.hm(0), ""); assert.strictEqual(P.hm(undefined), "");
    } finally { Date.now = realNow; }
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(raw.includes('{d.fetched_at > 0 ? <span className="ta-chip" data-k="fetched"') && raw.includes("{hm(d.fetched_at * 1000)} 抓取</span>"), "K 線：引擎抓資料時間");
    assert.ok(raw.includes("第 02 章（新一期美股報告發佈後才會更新）") && raw.includes("資料到 {d.through}（收盤後每日上傳一次）") && raw.includes("資料到 {isoD(x.day)}（收盤後每日上傳一次）") && raw.includes("CBOE 延遲報價（約 15 分鐘）"), "指數位階／區間強弱／趨勢樣板／選擇權");
    assert.ok(fs.readFileSync(path.join(ROOT, "app", "ta", "WaveView.jsx"), "utf8").includes("（新一期報告發佈後才會更新）") && fs.readFileSync(path.join(ROOT, "app", "ta", "SwingView.jsx"), "utf8").includes("資料到 {x.through} 收盤（美股報告做完後上傳）"), "波浪／波段訊號");
    const css = fs.readFileSync(path.join(ROOT, "app", "ta", "ta.css"), "utf8"), mob = css.slice(css.lastIndexOf("@media (max-width:760px)"));
    assert.ok(/\.ta-rf\{[^}]*margin-left:0;flex-wrap:wrap;max-width:100%\}/.test(mob) && /\.ta-rfst\{white-space:normal;max-width:100%\}/.test(mob), "手機寬換行、不撐出水平捲動");
    // 12-05：桌機狀態字不換行——「面板更新失敗：…」長字不能把〔立刻更新〕擠到第 3 行（工具列變高、.ta-pane 變矮、圖寬重算）；單行截斷、完整字放 title；手機照舊 flex 換行
    { const csx = fs.readFileSync(path.join(ROOT, "app", "ta", "ta.css"), "utf8");
      assert.ok(/\n\.ta-rf\{display:grid;grid-template-columns:auto minmax\(0,max-content\);justify-content:end;[^}]*flex:1 1 0\}/.test(csx) && /\.ta-rfst\{[^}]*white-space:nowrap;overflow:hidden;text-overflow:ellipsis/.test(csx), "桌機：狀態欄最小寬 0、靠右、截斷加省略號");
      assert.ok(/\.ta-rf\{display:flex;flex:0 1 auto;margin-left:0;flex-wrap:wrap/.test(mob), "手機寬改回 flex 換行");
      assert.ok(raw.includes('role="status" aria-live="polite" title={rfSt || undefined}>{rfSt}</span>') && raw.includes('pErr ? "面板更新失敗：" + pErr'), "狀態字完整字放 title"); }
  });
  await t("抵扣價推演（12-02 Yoda，原均線臨界點）：改名、無三層線與 ② 勾選；a／b／c 線＋右軸大標籤＋摘要；〔▶ a／b／c〕三情境播放（rAF 平滑）；只用已收完的 K；EMA 不硬算；不綁劇本", async () => {
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(raw.includes('const CR_KEY = "yoda_ta_cr";') && raw.includes('function readCr() { return lsGet(CR_KEY) === "1"; }'), "記 localStorage（key 沿用 yoda_ta_cr、舊值照讀）、只有存了 1 才開");
    assert.strictEqual(P.readCr(), false, "沒存＝預設關");
    assert.ok(raw.includes('onClick={pickCr} data-cr>抵扣價推演</button>') && /crOn=\{crOn\}[^/]*fsBtn=\{fsBtn\}/.test(raw), "工具列鈕改名＋傳進圖");
    assert.ok(!/>均線臨界點</.test(raw) && !raw.includes("yoda_ta_cr2") && !raw.includes("data-cr2") && !/CR_LN|crLast|holdAt|X2all/.test(raw), "改名、② 勾選與三層線拿掉");
    assert.ok(/sc=\{SC_TFS\.includes\(d\.tf\) \? scOn : null\} crOn=\{crOn\}/.test(raw), "跟劇本各自獨立（週K 劇本停用、推演照樣傳）");
    // 換商品／週期：ChartArea key＝代號|週期 → 重掛、計時器跟著卸載清掉；換均線／多收完一根 K／關開關：crKey 換了 → 回到未模擬、計時器清掉
    assert.ok(raw.includes('<ChartArea key={(symInfo.yahoo || sym) + "|" + d.tf}'), "換商品／週期重掛 ChartArea");
    assert.ok(raw.includes('const crKey = crR ? [nf, crR.r.close, p.ma_n.join()].join("|") : "";') && raw.includes("const sim = crKey && simS.key === crKey ? simS : sim0;"), "key 換了就回到未模擬");
    assert.ok(raw.includes('useEffect(() => { pR.current = 0; setSimS((s) => (s.key === crKey ? s : { key: crKey, sc: "a", k: 0, on: false, play: false, run: 0 })); }, [crKey]);'), "關掉再打開／換回同一組均線：state 與播放位置都清掉，不接舊的（12-02 審查 med-1）");
    assert.ok(/if \(!sim\.play\) return undefined;[\s\S]{0,600}?id = requestAnimationFrame\(tick\);\s+return \(\) => cancelAnimationFrame\(id\);\s+\}, \[sim\.play, crKey, sim\.run\]\);/.test(raw) && !/setInterval\([^\n]*CR_MS/.test(raw), "rAF 迴圈：停下／換 key／重播／卸載都取消；不用 setInterval");
    assert.ok(raw.includes("if (n++ >= 2) pR.current = Math.min(CR_H, pR.current + Math.min(50, now - last) / CR_MS);") && raw.includes("if (scn) paintR.current(pR.current, crMv);"), "以時間為準、前兩幀只起算、單幀最多 50ms（12-02 審查）；每次 render 後照播放位置重畫 canvas");
    assert.ok(!/\bact\b/.test(raw.slice(raw.indexOf("function ChartArea("), raw.indexOf("function ChartArea(") + 300)) && raw.includes("s.play ? { ...s, play: false, k, fr: pR.current - k > 1e-9 } : { ...s, play: true }"), "12-03 圖下面板不停播（K 線永遠在）；暫停記下整數根＋是否停在兩根之間、繼續從播放位置接");
    // 12-02 審查：每幀只重畫疊在上面的 canvas，不改 SVG 屬性（整張 SVG 不重新 layout／paint）；移動中黃點只畫在 canvas、SVG 不畫；關掉推演 canvas 整個拿掉
    const pnt = raw.slice(raw.indexOf("paintR.current = (p, mv) => {"), raw.indexOf("useLayoutEffect(() => {   // 任何 render"));
    assert.ok(pnt.length > 500 && !/setAttribute|querySelectorAll|transform/.test(pnt) && pnt.includes('cv.getContext("2d")') && pnt.includes("lerpPts(P, p)"), "paintR 只畫 canvas（不 setAttribute／不每幀 querySelectorAll／不 transform）");
    assert.ok(raw.includes('{scn ? <canvas className="ta-crcv" data-crcv="" aria-hidden="true" /> : null}') && raw.includes("if (cr && cr.mv && q.lab) continue;") && raw.includes("mv: !!scn && crMv, g: crG"), "canvas 只在播放情境存在；移動中 SVG 不畫推演黃點");
    assert.ok(!raw.includes("data-crpts") && !raw.includes("data-crcut") && !raw.includes("data-k0"), "舊的 SVG transform／剪裁寬度做法拿掉（劇本黃點不會殘留位移）");
    assert.ok(raw.includes("const curC = sim.on ? null : cur;") && raw.includes("const kSc = useMemo(() => (curC ? {") && raw.includes("data-crsc"), "模擬中先收起劇本示意 K（12-02 審查 H1）");
    assert.ok(raw.includes('(crR ? " cr-on" : "")'), "推演開著：名次／關鍵K 字調淡");
    assert.ok(raw.includes('matchMedia("(prefers-reduced-motion: reduce)")') && raw.includes("pR.current = red ? CR_H : 0;") && raw.includes("setSimS((s) => crStart(s, crKey, sc, CR_H, red));"), "減少動態：直接到最後一根（crStart 見 tests/ta_critical.cjs）");
    assert.ok(/const CR_U = "#ff5a66", CR_D = "#3fcf86", CR_A = "#e6e9ee", CR_H = 20, CR_MS = 500;/.test(raw), "20 根、每根 0.5 秒");
    const fx = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "ta_5stage_nq4h.json"), "utf8"));
    const B = fx.bars.map((x) => x.slice()), n = B.length;
    B[n - 1][4] = B[n - 1][2] = B[n - 2][4] * 3;   // 最後一根盤中未定、價格亂跳：不能進推演
    const col = (j) => B.map((x) => x[j]);
    const dOf = (tf, nf) => ({ tf, symbol: { yahoo: "NQ=F", code: "NQ1!", market: "fut", timezone: "America/New_York" }, bars_completed: nf,
      history: { t: col(0), o: col(1), h: col(2), l: col(3), c: col(4), v: col(5) }, chart: { bars: B.slice(-120).map((x) => ({ t: x[0], o: x[1], h: x[2], l: x[3], c: x[4], v: x[5] })) } });
    const ce = console.error;
    const ca = (o) => { console.error = () => {}; try { return renderToString(React.createElement(P.ChartArea, { srOn: false, kkOn: false, ...o })).replace(/<!-- -->/g, ""); } finally { console.error = ce; } };
    const sma = lib3.normParams({ ma: "sma", ma_n: [5, 10, 20] }).p, ema = lib3.normParams({ ma: "ema", ma_n: [5, 10, 20] }).p;
    const d = dOf("4H", n - 1);
    const off = ca({ d, p: sma });
    assert.ok(!off.includes('class="cr-v"') && !off.includes("data-crsum") && !off.includes("data-crpanel") && !off.includes("dd-dot") && !off.includes("data-crgo"), "關：不畫線、沒摘要、沒模擬鈕、不畫黃點");
    const on = ca({ d, p: sma, crOn: true });
    const C = B.slice(0, n - 1).map((x) => x[4]), r = crLib.exports.crit(C, n - 2, [5, 10, 20]);
    const FP = P.pxBy(P.pxRefOf(d)), CF = P.crFp(r, FP);   // 12-05 B1：全頁價位寫法；b／c 整數時照方向取整（b 進位、c 捨去）
    assert.ok(on.includes("data-crsum") && on.includes(B[n - 2][0] + " 收盤 " + FP(B[n - 2][4]) + "（最後一根已收完的 K）"), "摘要的「今天」＝最後一根已收完的 K");
    assert.ok(on.indexOf("data-crsum") < on.indexOf('<svg class="ta-k"') && on.indexOf("data-crpanel") > on.indexOf('<svg class="ta-k"'), "摘要在圖上方、回看統計在圖下");
    assert.ok(!on.includes(lib3.fpx(B[n - 1][4])) && !on.includes(FP(B[n - 1][4])), "盤中未定那根不進");
    const tx = crLib.exports.crText(r, "根", CF), vs = [["b", tx.bv], ["a", r.close], ["c", tx.cv]].filter((z) => z[1] != null);   // b 進位、c 捨去
    assert.ok(vs.length >= 2 && vs.every(([k, v]) => on.includes(">" + k + " " + (k === "a" ? FP : CF)(v) + "</text>") && on.includes('data-abc="' + k + '"')), "右軸 a／b／c 大標籤＋摘要三列：" + vs.map((z) => z.join(" ")).join("、"));
    assert.ok(vs.every(([k, v]) => k === "a" || +CF(v).replace(/,/g, "") === (k === "b" ? Math.ceil(v) : Math.floor(v))), "12-05 B1：b／c 寫成整數時 b 進位、c 捨去（收在寫出來的價一定越過門檻）：" + vs.map(([k, v]) => k + " " + v + "→" + CF(v)).join("、"));
    assert.deepStrictEqual([...on.matchAll(/<tr data-abc="(\w)"/g)].map((x) => x[1]), ["b", "a", "c"], "摘要三列 b／a／c");
    assert.ok(on.includes(tx.b) && on.includes(tx.a) && on.includes(tx.c), "摘要三列＝crText");
    assert.ok(!/以上|以下|負價/.test(on.slice(on.indexOf("data-crsum"), on.indexOf('<svg class="ta-k"'))) && /收在(高於|低於|比現價)/.test(tx.b + tx.c), "白話一律高於／低於（12-02 審查）");
    assert.ok(/<line class="cr-v" data-cr="a"/.test(on) || on.includes('class="cr-box"'), "a 水平線");
    assert.deepStrictEqual([...on.matchAll(/data-crgo="(\w)"[^>]*>([^<]+)<\/button>/g)].map((x) => x[1] + x[2]), ["a▶ a 現價不變", "b▶ b 收在 b", "c▶ c 收在 c"], "三顆情境鈕");
    assert.strictEqual(/disabled="" data-crgo="b"/.test(on), tx.bv == null, "b 算不出 → b 鈕停用");
    assert.ok(!on.includes("data-crre") && !on.includes("data-crpause") && !on.includes('class="cr-zone"') && !on.includes('class="cr-ma"'), "未播放：只有三顆情境鈕、沒有未來區與推演線");
    assert.ok(!/[①②③]/.test(on.slice(on.indexOf("data-crsum") - 40, on.indexOf('<svg class="ta-k"'))) && !/[①②③]/.test(on.slice(on.indexOf("data-crpanel") - 40).split("</details>")[0]) && !/臨界/.test(on), "推演的字沒有 ①②③、沒有「臨界」");
    assert.ok(on.includes("收盤站上三個抵扣價的最高價之後…（回看統計）"), "回看統計標題白話");
    assert.ok(/<g class="dd-dot mk-hit"/.test(on), "抵扣黃點跟劇本共用、不綁劇本");
    assert.ok(on.includes("每根都收在") && ca({ d: dOf("D", n - 1), p: sma, crOn: true }).includes("之後每天都收在") && ca({ d: dOf("W", n - 1), p: sma, crOn: true }).includes("之後每週都收在"), "日K 天、週K 週、4H 根");
    assert.ok(on.includes("每次都算") && /aria-pressed="true" class="ta-tab on" data-nd="1">N 根內不重複計/.test(on) && on.includes("目前是「N 根內不重複計」"), "回看統計預設 N 根內不重複計（12-01 Yoda）");
    assert.ok(on.includes("全部 K") && !on.includes("全部日子") && ca({ d: dOf("D", n - 1), p: sma, crOn: true }).includes("全部日子"), "回看統計：日K 全部日子、其他全部 K");
    { // 驗證 blocking（12-05）：說明字跟顯示位數一致——整數檔寫「進位／捨去到整數」、不寫「到 2 位」「再加 0.01」；兩位檔維持原句
      const nt = (h) => { const m = h.match(/<p class="ta-crnote">([^<]*)<\/p>/); assert.ok(m, "說明段在"); return m[1]; };
      const pI = nt(on), B2 = B.map((x) => [x[0], ...x.slice(1, 5).map((v) => +(v / 100).toFixed(2)), x[5]]);
      const d2 = { ...d, history: { t: B2.map((x) => x[0]), o: B2.map((x) => x[1]), h: B2.map((x) => x[2]), l: B2.map((x) => x[3]), c: B2.map((x) => x[4]), v: B2.map((x) => x[5]) }, chart: { bars: B2.slice(-120).map((x) => ({ t: x[0], o: x[1], h: x[2], l: x[3], c: x[4], v: x[5] })) } };
      const p2 = ca({ d: d2, p: sma, crOn: true }), pD = nt(p2);
      assert.ok(FP(0.4) === "0" && pI.includes("b 已無條件進位到整數") && pI.includes("（捨去到整數）") && !pI.includes("到 2 位") && !pI.includes("再加 0.01"), "ref ≥1000：說明寫進位／捨去到整數，不出現「到 2 位」");
      assert.ok(P.pxBy(P.pxRefOf(d2))(0.4) !== "0" && pD.includes("b 已無條件進位到 2 位（剛好落在門檻上再加 0.01）") && pD.includes("（捨去到 2 位）") && !pD.includes("到整數"), "ref <1000：說明維持到 2 位");
    }
    const he = ca({ d, p: ema, crOn: true });
    assert.ok(!he.includes('class="cr-v"') && !he.includes("data-crsum") && !he.includes("data-crgo"), "EMA：不硬算");
    assert.strictEqual((he.match(/<div class="ta-scfoot" data-ddnote="">EMA 沒有抵扣價（改 SMA 才會顯示）<\/div>/g) || []).length, 1, "EMA：一行說明");
    const short = ca({ d: dOf("4H", 15), p: sma, crOn: true });
    assert.ok(short.includes("data-crnote") && short.includes("算不出抵扣價推演") && !short.includes("data-crsum"), "K 不夠：一行說明");
    // 模擬走到第 10 根（KChart 直接給 sk／on／ext）：未來區、感應區 10 塊、黃點落在 t+k+1−N（扣到推演 K 就在現價）；推演線／推演 K／目前位置的座標給 canvas（cr.g）
    const full = P.fullSeries(d), nf = n - 1, smas = lib3.maLines(full.c, sma).map((arr, k) => [lib3.maName(sma, k + 1), arr]);
    const ddAt = (k, s) => crLib.exports.dedAt(r, k).map(({ j, N, i }) => ({ i, c: i <= r.t ? C[i] : (s || r).close, ns: [N], lab: "短中長"[j], sim: i > r.t }));
    let G = null;
    const kc = (sk, s, mv) => { const g = { current: 1 }, h = renderToString(React.createElement(P.KChart, { d, full, smas, yr: null, a: nf - 40, b: full.bars.length, srOn: false, dd: ddAt(sk, s),
      cr: { at: nf, r, u: "根", sk, on: true, s, mv, g }, ext: Math.max(0, nf + 20 - full.bars.length) })).replace(/<!-- -->/g, ""); G = g.current; return h; };
    const s10 = kc(10);
    assert.ok(s10.includes('class="cr-zone"') && s10.includes(">未來 20 根</text>") && !s10.includes('class="cr-ma"') && !s10.includes('class="cr-simk"') && !s10.includes("<canvas"), "SVG：未來區＋未來 20 根；推演線／推演 K 不畫在 SVG");
    assert.ok(G && G.ma.length === 3 && G.ma.every(([, P]) => P.length === 21) && G.xs.length === 20 && G.dots.length === 3 && G.dots.every(([, P]) => P.length === 21), "canvas 座標：三條推演線（今天＋20 根）、20 根推演 K、三顆黃點各 21 個逐根座標");
    assert.ok(G.ma.every(([col], j) => col === ["#ff4d4f", "#f5c518", "#3d8bfd"][j]) && Math.abs(G.xs[0] - (G.x0 + G.st)) < 1e-6 && Math.abs(G.xs[19] - (G.x0 + 20 * G.st)) < 1e-6, "推演線顏色同均線；第 k 根在今天＋k 格");
    assert.strictEqual((s10.match(/class="cr-hit"/g) || []).length, 10, "走過的 10 根各一塊感應區");
    assert.deepStrictEqual([...s10.matchAll(/data-tip="dd" data-i="(\d+)"/g)].map((x) => +x[1]).sort((u, v) => u - v), [5, 10, 20].map((N) => r.t + 11 - N).sort((u, v) => u - v), "黃點＝第 10 根之後下一根要扣掉的那根");
    assert.ok(s10.includes('data-p="' + r.close + '"'), "扣到推演出來的 K：黃點落在現價");
    assert.ok(!s10.includes('class="dd-t"') && !raw.includes("x.fillText(lab"), "黃點旁不寫字（12-08 Yoda「抵扣價不用標示文字」）：SVG 與 canvas 都只有點");
    assert.ok(raw.includes("for (const u of g.xs) x.strokeRect(u - g.hw, g.ya - 3, 2 * g.hw, 6);") && s10.includes('class="cr-va"') && (s10.match(/class="cr-band"/g) || []).length >= 1, "推演 K 空心（canvas strokeRect）、未來區 a 線淡點線、b／c 底帶");
    // 黃點逐根座標：第 k 根＝下一根要扣掉的那根（t+k+1−N）；跟 SVG 底圖（停下來時）同一個位置
    const pos = (h) => Object.fromEntries([...h.matchAll(/data-ns="(\d+)"[^>]*>(?:<circle[^>]*>(?:<\/circle>)?)<circle class="dd-c" cx="([-\d.]+)" cy="([-\d.]+)"/g)].map((x) => [x[1], [+x[2], +x[3]]]));
    const p10 = pos(s10);
    assert.ok([5, 10, 20].every((N, j) => p10[N] && Math.abs(p10[N][0] - G.dots[j][1][10][0]) < 1e-6 && Math.abs(p10[N][1] - G.dots[j][1][10][1]) < 1e-6), "canvas 黃點第 10 根＝SVG 黃點位置 " + JSON.stringify(p10));
    assert.ok(!/class="dd-dot/.test(kc(10, null, true)) && /class="dd-dot/.test(s10), "移動中（mv）SVG 不畫推演黃點、停下來才畫");
    const g0 = { current: 1 };
    renderToString(React.createElement(P.KChart, { d, full, smas, yr: null, a: nf - 40, b: nf, srOn: false, cr: { at: nf, r, u: "根", sk: 0, on: false, g: g0 } }));
    assert.strictEqual(g0.current, null, "沒在播放：canvas 座標清空");
    const sb = crLib.exports.crScen(r, "b") || crLib.exports.crScen(r, "c");
    assert.ok(sb, "樣本要有 b 或 c");
    const sbh = kc(5, sb);
    assert.strictEqual((sbh.match(/class="cr-hit"/g) || []).length, 5, "b／c 情境：感應區照走過的根數");
    assert.ok(sbh.includes('data-p="' + sb.close + '"') && Math.abs(G.ya - G.dots[0][1][20][1]) < 1e-6, "b／c 情境：扣到推演 K 的黃點落在情境價（SVG 與 canvas）");
    assert.ok(sbh.includes("推演出來的 K（假設每根都收在 " + sb.sc + " " + CF(sb.close) + "）") || !sbh.includes("推演出來的 K"), "b／c 情境：推演黃點浮框寫收在 b／c 價（12-02 審查）");
    const cs = fs.readFileSync(path.join(ROOT, "app", "ta", "ta.css"), "utf8");
    assert.ok(cs.includes(".ta-crst{flex-basis:100%;min-height:2.9em}") && raw.includes('disabled={end} data-crpause=""'), "狀態字獨佔一列、暫停鈕播完只停用：播放中圖不上下跳（12-02 審查）");
    assert.strictEqual(P.crInfo(sb, 5, "根", FP).title, "第 5 根（假設每根都收在 " + sb.sc + " " + CF(sb.close) + "）", "b／c 浮框寫收在 b／c 價");
    const st = P.crStat(sb, 5, "根", FP);
    assert.ok(st[0] === "第 5 根／20" && st[1].startsWith(sb.sc + " 每根都收在 " + sb.sc + " " + CF(sb.close) + "：") && st[1].includes("｜短 " + FP(sb.path[4].ma[0])), "播放狀態字：第幾根＋三條均線值");
    { // 12-05 B 線第二次驗證 blocking：現價 ≥1000 播 b／c，同一句「收在 b X」的三條均線、推演 K 浮框的抵扣價都寫 X（不能 27,492 對 27,491）
      // 原夾具 b＝27,695.76、c＝25,293.49 四捨五入跟照方向取整剛好同字；整份加 0.5（b ≈ .26、c ≈ .99）才會分岔＝改之前會錯的情況
      const dl = (h) => [...h.matchAll(/data-i="(\d+)" data-ns="([\d,]+)" data-p="[^"]*"[^>]*aria-label="[^"]* 均線抵扣價 ([^"]+)"/g)];
      let nb = 0, split = 0;
      for (const off of [0, 0.5]) {
        const Bo = B.map((x) => [x[0], ...x.slice(1, 5).map((v) => v + off), x[5]]), co = (j) => Bo.map((x) => x[j]);
        const dO = { ...d, history: { t: co(0), o: co(1), h: co(2), l: co(3), c: co(4), v: co(5) }, chart: { bars: Bo.slice(-120).map((x) => ({ t: x[0], o: x[1], h: x[2], l: x[3], c: x[4], v: x[5] })) } };
        const CO = Bo.slice(0, n - 1).map((x) => x[4]), rO = crLib.exports.crit(CO, n - 2, [5, 10, 20]), FO = P.pxBy(P.pxRefOf(dO)), CFO = P.crFp(rO, FO);
        const fullO = P.fullSeries(dO), smasO = lib3.maLines(fullO.c, sma).map((arr, k) => [lib3.maName(sma, k + 1), arr]);
        const kcO = (sk, s) => renderToString(React.createElement(P.KChart, { d: dO, full: fullO, smas: smasO, yr: null, a: nf - 40, b: fullO.bars.length, srOn: false,
          dd: crLib.exports.dedAt(rO, sk).map(({ j, N, i }) => ({ i, c: i <= rO.t ? CO[i] : s.close, ns: [N], lab: "短中長"[j], sim: i > rO.t })),
          cr: { at: nf, r: rO, u: "根", sk, on: true, s, g: { current: 1 } }, ext: Math.max(0, nf + 20 - fullO.bars.length) })).replace(/<!-- -->/g, "");
        assert.strictEqual(FO(0.4), "0", "NQ 4H 夾具 ref ≥1000（印整數）");
        for (const sc of ["b", "c"]) {
          const s = crLib.exports.crScen(rO, sc);
          if (!s) continue;
          nb++;
          const pv = CFO(s.close), who = s.sc + " 每根都收在 " + s.sc + " " + pv, tag = "+" + off + " " + sc;
          if (FO(s.close) !== pv) split++;
          const [, t20] = P.crStat(s, 20, "根", FO), mm = (t20.split("｜短 ")[1] || "").split(/・[中長] /);
          assert.ok(t20.startsWith(who + "：") && mm.length === 3 && mm.every((x) => x === pv), tag + " 第 20 根：三條均線＝crWho 的價 " + pv + "：" + t20);
          assert.ok(P.crInfo(s, 20, "根", FO).rows.every(([, v]) => v === pv), tag + " 第 20 根浮框均線列＝" + pv);
          const simLab = dl(kcO(20, s)).filter((x) => +x[1] > rO.t);
          assert.ok(simLab.length === 3 && simLab.every((x) => x[3] === pv), tag + " 第 20 根推演 K 浮框標題價＝" + pv + "：" + simLab.map((x) => x[3]).join("、"));
          for (let k = 1; k < 20; k++) {   // 播放中途：等於情境價的均線一定寫情境價；狀態字跟浮框同一個寫法；推演 K 黃點寫情境價、實際 K 黃點照收盤
            const q = s.path[k - 1], [, tk] = P.crStat(s, k, "根", FO), shown = tk.split("｜短 ")[1].split(/・[中長] /), inf = P.crInfo(s, k, "根", FO);
            assert.ok(tk.startsWith(who + "：") && inf.title.includes("收在 " + s.sc + " " + pv), tag + " 第 " + k + " 根標題價");
            q.ma.forEach((m, j) => {
              if (Math.abs(m - s.close) <= 1e-6 * Math.abs(m)) assert.strictEqual(shown[j], pv, tag + " 第 " + k + " 根" + "短中長"[j] + "均線＝情境價");
              assert.strictEqual(shown[j], inf.rows[j][1], tag + " 第 " + k + " 根狀態字跟浮框同一個寫法");
            });
            const lk = dl(kcO(k, s));
            assert.ok(lk.length === 3 && lk.every((x) => (+x[1] > rO.t ? x[3] === pv : x[3] === FO(CO[+x[1]]))), tag + " 第 " + k + " 根黃點：" + lk.map((x) => x[1] + ":" + x[3]).join("、"));
          }
        }
        const bs = crLib.exports.crScen(rO, "b"), f = P.crFp(rO, FO);
        if (bs) assert.ok(f(bs.close * (1 + 5e-7)) === CFO(bs.close) && f(bs.close * (1 - 5e-7)) === CFO(bs.close), "crFp 容差：差 5e-7×v 也照 b 方向取整");
      }
      assert.ok(nb >= 3 && split >= 1, "夾具要有 b／c 情境，且至少一個四捨五入跟照方向取整分岔（nb " + nb + "、split " + split + "）");
    }
    const info = P.crInfo(r, 10, "根");
    assert.strictEqual(P.crInfo(r, 20, "根").sub, "三條均線疊在現價上、都走平", "第 20 根（長均線 20）：照實寫疊在現價上、走平");
    assert.ok(info.title.startsWith("第 10 根") && info.rows.length === 3 && [info.sub, ...info.rows.map(([, v]) => v)].every((v) => !/買|賣|做多|做空/.test(v)), "浮動說明只描述均線值與狀態");
    const cssRaw = fs.readFileSync(path.join(ROOT, "app", "ta", "ta.css"), "utf8");
    assert.ok(/html\[data-theme="light"\] \.ta-cr\{--cr-u:#d92b39;--cr-d:#17955a;/.test(cssRaw) && /\.ta-crabc th,\.ta-crabc td,\.ta-crlbt th,\.ta-crlbt td\{padding:4px 5px;white-space:normal\}/.test(cssRaw) && !cssRaw.includes(".ta-cr2"), "淺色主題、手機寬換行、② 勾選樣式拿掉");
    // ④ 12-02：b 剛好等於現價 a（例台積電 a＝b＝2,280）→ 右軸 a、b 標籤同一高度左右並排、框不重疊；b 線改虛線（a 細白實線疊在上面看得出兩條）
    const rb = { ...r, b: r.close, bk: r.bk || 1 };
    const ab = renderToString(React.createElement(P.KChart, { d, full, smas, yr: null, a: nf - 40, b: nf, srOn: false, cr: { at: nf, r: rb, u: "根", sk: 0, on: false } })).replace(/<!-- -->/g, "");
    const tag = {};
    for (const m of ab.matchAll(/<rect class="cr-tag" x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="18"[^>]*>(?:<\/rect>)?<text[^>]*data-cr="(\w)"[^>]*>([^<]+)</g)) tag[m[4]] = { bx: [+m[1], +m[2], +m[1] + +m[3], +m[2] + 18], t: m[5] };
    assert.ok(tag.a && tag.b && tag.a.t === "a " + lib3.fpx(r.close) && tag.b.t === "b " + lib3.fpx(r.close), "a、b 兩個標籤都在：" + JSON.stringify(tag));
    const [p, q] = [tag.a.bx, tag.b.bx];
    assert.ok(!(p[0] < q[2] && p[2] > q[0] && p[1] < q[3] && p[3] > q[1]), "a、b 標籤框重疊 " + JSON.stringify([p, q]));
    assert.ok(p[1] === q[1] && q[0] > p[2], "並排：同一高度、b 在 a 右邊");
    assert.ok(/<line class="cr-v" data-cr="b"[^>]*stroke-dasharray="9 5"/.test(ab) && !/<line class="cr-v" data-cr="a"[^>]*stroke-dasharray/.test(ab), "b 線虛線、a 線實線");
    const rf = { ...r, b: (r.close + Math.min(...full.bars.slice(nf - 40, nf).map((x) => x.l))) / 2 };   // b 在現價與區間最低的中間：離 a 遠（b＝nf：不含價格亂跳的盤中那根，座標才不會被壓扁）
    const far = renderToString(React.createElement(P.KChart, { d, full, smas, yr: null, a: nf - 40, b: nf, srOn: false, cr: { at: nf, r: rf, u: "根", sk: 0, on: false } }));
    assert.ok(/<line class="cr-v" data-cr="b"/.test(far) && !/<line class="cr-v" data-cr="b"[^>]*stroke-dasharray/.test(far) && !far.includes("data-side"), "b 離 a 遠：照舊實線、標籤不並排");
    // ⑤ 12-02 量測：b 只比 a 低約 11px（台積電 34 根 a 2,310／b 2,295）→ b 線旁白話字（實際框約 [y−14.2, y+4]）不得被 a 白線從中間穿過
    const lyOf = (h, k) => +((h.match(new RegExp('<line class="cr-v" data-cr="' + k + '" x1="[-\\d.]+" x2="[-\\d.]+" y1="([-\\d.]+)"')) || [])[1]);
    let tried = 0;
    for (let f = 0.0005; f <= 0.03; f += 0.0005) {
      const h = renderToString(React.createElement(P.KChart, { d, full, smas, yr: null, a: nf - 40, b: nf, srOn: false, cr: { at: nf, r: { ...r, b: r.close * (1 - f) }, u: "根", sk: 0, on: false } })).replace(/<!-- -->/g, "");
      const ya = lyOf(h, "a"), yb = lyOf(h, "b"), m = h.match(/<text class="cr-t" data-cr="b" x="[-\d.]+" y="([-\d.]+)"/);
      if (!m || !(yb - ya >= 3 && yb - ya <= 18)) continue;
      tried++;
      assert.ok(!(ya > +m[1] - 14.2 && ya < +m[1] + 4), "b 白話字 y=" + m[1] + " 被 a 線 y=" + ya + " 穿過（b 線 y=" + yb + "）");
    }
    assert.ok(tried >= 3, "b 貼近 a 的情況有測到：" + tried);
  });

  await t("工具精簡（Yoda 12-03）：黃條只留 K 線上方；③ 改關鍵K（目前框的 5 根＋之後突破／跌破日）、標記不再畫前五大量、圖例不列前五大量；強弱名單一顆＋子分頁 hidden 不卸載；選擇權帶主圖代號；止漲訊號頂部島讀引擎 islands", async () => {
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    // 1. 黃條
    assert.strictEqual((raw.match(/<BadBanner d=\{d\} \/>/g) || []).length, 1, "BadBanner 只剩一處");
    const w = P.withTrade(mkD({}), lib3.normParams({}).p), wb = { ...w, trade: { ...w.trade, banner: { bad: true, text: "這套規則表現不好XYZ" } } };
    assert.ok(!renderToString(React.createElement(P.Trade, { d: wb })).includes("這套規則表現不好XYZ"), "① 進出場分頁不再放黃條");
    assert.ok(raw.indexOf("<BadBanner d={d} />") < raw.indexOf("<ChartArea key="), "留下的那條在 K 線上方");
    // 6. 關鍵K 分頁
    const d = mkD({ n: 150 }), H = d.history.h, L = d.history.l, C = d.history.c, V = d.history.v;
    V[100] = 99999; H[100] = 200; L[100] = 50; V[120] = 88888;   // 第 100 根最大量、高低拉很開（之後收盤都在區間內）
    C[130] = 201; H[130] = 202;   // 第 130 根收盤站上第 100 根最高
    const full = P.fullSeries(d), kk = P.keyKAll(full, 150);
    assert.deepStrictEqual(kk.cur.map((x) => x.j).slice(0, 2), [100, 120], "目前框的前兩名");
    assert.deepStrictEqual(kk.cur.map((x) => x.j), lib3.bigVolIdx(kk.V, 150), "cur＝bigVolIdx（最近 120 根前五大量）");
    const tv = renderToString(React.createElement(P.KeyKList, { view: { kk } })).replace(/<!-- -->/g, "");
    assert.ok(tv.includes("③ 關鍵K") && !tv.includes("前五大量"), "分頁名改關鍵K");
    assert.strictEqual((tv.match(/<tr/g) || []).length - 1, 5, "列 5 根");
    assert.ok(kk.ev.some((e) => e.j === 100 && e.dir === 1 && e.k === 130) && tv.includes("突破 <span class=\"mut\">" + d.history.t[130] + "</span>"), "第 100 根突破日＝kk.ev 的第 130 根（同圖上破①↑）");
    assert.ok(raw.includes('["vol", "③ 關鍵K", KeyKList]'), "BLOCKS key 沿用 vol（yoda_ta_blk 舊值照用）");
    assert.ok(!/function topVolume|TopVolume|top=\{top\}/.test(raw), "畫面內前五大量程式拿掉");
    assert.ok(raw.includes('"缺口、島狀反轉", "缺口・島"]'), "標記說明（12-04 撐壓線移到〔支撐壓力〕圖層，只剩兩樣）");
    const lg = renderToString(React.createElement(P.Legend, { d: { ...d, chart: { ...d.chart, legend: [{ key: "top_volume", label: "前五大量", desc: "x" }, { key: "gap", label: "缺口", desc: "y" }] } } }));
    assert.ok(!lg.includes("</span>前五大量</dt>") && !lg.includes(">x</dd>") && lg.includes(">y</dd>"), "圖例濾掉引擎的 top_volume（右側標籤說明改寫「量＝最近 120 根量最大 5 根 K 的高低」）");
    // 2. 強弱名單
    assert.ok(raw.includes('onClick={() => pickView(rsttOn ? "chart" : readRstt())} data-rstt="">強弱名單</button>') && !/>區間強弱<\/button>|>趨勢樣板<\/button>/.test(raw), "一顆〔強弱名單〕取代兩顆");
    assert.ok(raw.includes('<div hidden={view !== "rs"} data-rstt-pane="rs">') && raw.includes('<div hidden={view !== "tt"} data-rstt-pane="tt">'), "子分頁用 hidden 切，不卸載（區間強弱的起訖日與結果留著）");
    assert.ok(raw.includes('if (v === "rs" || v === "tt") lsSet(RSTT_KEY, v);'), "記住最後看的子分頁");
    const st = {}; globalThis.localStorage = { getItem: (k) => (k in st ? st[k] : null), setItem: (k, v) => { st[k] = String(v); }, removeItem: (k) => { delete st[k]; } };
    for (const v of ["rs", "tt"]) { st.yoda_ta_view = v; assert.strictEqual(P.readView(), v, "yoda_ta_view 舊值 " + v + " 照用"); }
    assert.ok(raw.includes('const pickView = (v) => { if (view === "rs" || view === "tt") lsSet(RSTT_KEY, view);'), "離開強弱名單時也記子分頁（舊值 yoda_ta_view=tt 載入、關掉再開仍回趨勢樣板）");
    // 3. 選擇權帶主圖
    const SV = shMod.exports;
    assert.strictEqual(SV.shortFromChart("NQ=F"), "NQ"); assert.strictEqual(st.yoda_ta_short_sym, "NQ", "NQ=F → NQ（不是 MNQ），寫進作空試算記住的標的");
    assert.strictEqual(SV.shortFromChart("SMH"), "SMH"); assert.strictEqual(st.yoda_ta_short_sym, "SMH");
    assert.strictEqual(SV.shortFromChart("^TWII"), null); assert.strictEqual(st.yoda_ta_short_sym, "SMH", "主圖不支援＝維持原樣");
    delete globalThis.localStorage;
    assert.ok(raw.includes("const s = optSym(yk0);") && raw.includes("if (s && s !== opt.sym) runOpt(s, \"\");"), "原試算：主圖在清單內才帶入");
    assert.ok(raw.includes('onClick={() => { if (view !== "opt") optFromChart(optSub); pickView(') && raw.includes("onClick={() => { if (k !== optSub) optFromChart(k); pickOptSub(k); }}"), "只在打開面板／切子分頁那一刻帶入（面板開著主圖換檔不跟）");
    assert.ok(raw.includes('["ol", "選擇權價位", olOn, pickOl, ""'), "〔選擇權價位〕收進〔圖層▾〕");
    // 4b. 止漲訊號頂部島
    const kb = Array.from({ length: 30 }, (_, i) => ({ t: "2026-01-" + String(i + 1).padStart(2, "0"), o: 100 + i, h: 101 + i, l: 99 + i, c: 100.5 + i }));
    const KS = require.cache[ksLib.id].exports;
    const isl = (islands) => KS.kstopSignals(kb, { market: "tw", islands }).filter((e) => e.type === "island_top");
    assert.deepStrictEqual(isl([{ kind: "top", i0: 10, i1: 12 }]).map((e) => [e.i, e.hi]), [[13, 114]], "頂部島：訊號根＝i1＋1、組合最高＝i0…i1＋1 最高");
    assert.deepStrictEqual(isl([{ kind: "bottom", i0: 10, i1: 12 }, { kind: "top", i0: 27, i1: 29 }]), [], "底部島、B 缺口不在已定案 K 內的島不算");
    assert.deepStrictEqual(isl(undefined), [], "沒給 islands（舊回應）＝沒有島訊號、不崩");
    assert.ok(!/function topIslands/.test(fs.readFileSync(path.join(ROOT, "lib", "ta-kstop.js"), "utf8")) && raw.includes("islands: islAll }"), "重複的島偵測拿掉、頁面傳引擎 islands");
  });

  await t("關鍵K 方案 A（Yoda 12-03）：圖上白框只框目前 5 根（＝③ 5 列），過去的來源 K 不框只留破①字；③ 突破／跌破日＝kk.ev（同圖上破①、同回測）；價格越過但當時不在前五＝還沒有", async () => {
    // 300 根平盤（量 1000）；第 20 根爆量（舊來源，第 25 根破①↑）；第 140–144 根量 8000；第 250 根量 5000、第 255 根收盤站上它的最高但當時排第 6＝沒事件；
    // 第 270 根量 3000、第 275 根收盤跌破它的最低（當時第 2）＝事件
    const n = 300, t = [], O = [], H = [], Lo = [], C = [], V = [];
    const put = (o, h, l, c, v) => { t.push(new Date(Date.UTC(2025, 0, 1) + t.length * 864e5).toISOString().slice(0, 10)); O.push(o); H.push(h); Lo.push(l); C.push(c); V.push(v); };
    while (t.length < n) {
      const i = t.length;
      if (i === 20) put(100, 104, 98, 101, 50000);
      else if (i === 25) put(101, 105.5, 99.6, 105, 1000);
      else if (i >= 140 && i <= 144) put(100, 100.5, 99.5, 100, 8000);
      else if (i === 250) put(100, 103, 97, 100, 5000);
      else if (i === 255) put(100, 104.5, 99.8, 104, 1000);
      else if (i === 270) put(100, 101, 99, 100, 3000);
      else if (i === 275) put(100, 100.2, 98.2, 98.5, 1000);
      else put(100, 100.5, 99.5, 100, 1000);
    }
    const d = { tf: "D", bars_completed: n, history: { n, t, o: O, h: H, l: Lo, c: C, v: V }, symbol: { market: "tw", yahoo: "2330.TW" },
      chart: { bars: [], ma_sets: { short: [5, 10, 20] }, overlays: { gaps: { cols: [], rows: [] }, islands: [] }, legend: [] }, signals: {} };
    const full = P.fullSeries(d), kk = P.keyKAll(full, n), cj = kk.cur.map((x) => x.j);
    assert.deepStrictEqual(cj, [250, 270, 299, 298, 297], "目前 5 根");
    assert.ok(kk.ev.some((e) => e.j === 20 && e.k === 25 && e.dir === 1) && kk.ev.some((e) => !cj.includes(e.j)), "kk.ev 有不在目前 5 根裡的舊來源");
    assert.ok(!kk.ev.some((e) => e.j === 250) && C[255] > H[250], "第 255 根收盤越過第 250 根最高，但當時不在前五＝沒事件");
    const kc = (a, b) => renderToString(React.createElement(P.KChart, { d, full, smas: [], a, b, gaps: [], islands: [], rolls: [], kk })).replace(/<!-- -->/g, "");
    const all = kc(0, n), boxJ = [...all.matchAll(/class="kk-box"[^>]*data-j="(\d+)"/g)].map((m) => +m[1]);
    assert.deepStrictEqual(boxJ.sort((x, y) => x - y), cj.slice().sort((x, y) => x - y), "白框＝目前 5 根（舊來源不框）：" + boxJ);
    assert.strictEqual((all.match(/class="kk-b (up|dn)"/g) || []).length, kk.ev.length, "破① 事件一個都沒少（超過 250 根畫小點）");
    const z = kc(150, n);
    assert.strictEqual((z.match(/class="kk-box"/g) || []).length, 5, "近段也只有 5 個框");
    assert.strictEqual((z.match(/class="kk-n"/g) || []).length, 5, "名次也只有 5 個");
    for (const e of kk.ev.filter((e) => e.k >= 150)) assert.ok(new RegExp('data-k="' + e.k + '" data-dir="' + e.dir + '">破').test(z), "破① 字照留 k=" + e.k);
    const tv = renderToString(React.createElement(P.KeyKList, { view: { kk } })).replace(/<!-- -->/g, "");
    const row = (j) => tv.split("<tr").find((r) => r.includes(">" + t[j] + "<"));
    assert.strictEqual((tv.match(/<tr/g) || []).length - 1, 5, "③ 5 列＝5 個框");
    assert.ok(row(250).includes("—（越過時不在前五）") && (row(250).match(/還沒有/g) || []).length === 1 && !row(250).includes(t[255]), "價格越過但沒事件＝—（越過時不在前五）、沒越過的那邊＝還沒有（12-03 全部做）");
    assert.ok(row(270).includes("跌破 <span class=\"mut\">" + t[275] + "</span>") && kk.ev.some((e) => e.j === 270 && e.dir === -1 && e.k === 275), "跌破日＝kk.ev 的 k");
    for (const j of cj) for (const dir of [1, -1]) {
      const e = kk.ev.find((x) => x.j === j && x.dir === dir);
      if (e) assert.ok(row(j).includes((dir === 1 ? "突破" : "跌破") + " <span class=\"mut\">" + t[e.k] + "</span>"), "③ 日期＝kk.ev j=" + j);
    }
    assert.ok(tv.includes("＝圖上關鍵K 的 5 個白框") && !tv.includes("框比這裡多"), "表頭：5 列＝圖上 5 個白框，拿掉舊說明");
  });

  await t("窄螢幕審查修正（12-03）：手機上強弱名單子分頁＋台股／美股、選擇權子分頁加高；③ 關鍵K 價位整張表同一位數（補零）", async () => {
    const css = fs.readFileSync(path.join(ROOT, "app", "ta", "ta.css"), "utf8"), raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    const mob = css.slice(css.indexOf("@media (max-width:760px),(max-device-width:760px){")).split(/\r?\n\}/)[0];
    assert.ok(/\.ta-blktab\{min-height:64px\}/.test(mob) && /\.ta-rstt-bar \.ta-tab,\.ta-opt-sub \.ta-tab\{min-height:56px;padding:6px 14px\}/.test(mob), "手機 @media 裡子分頁鈕要 min-height:56px");
    assert.ok(/label: "最高", num: true, render: \(x\) => px\(x\.high\)/.test(raw) && /label: "最低", num: true, render: \(x\) => px\(x\.low\)/.test(raw) && /minimumFractionDigits: nd, maximumFractionDigits: nd/.test(raw), "③ 價位用補零的 px");
    const kk = { n: 3, t: ["2026-11-01", "2026-11-02", "2026-11-03"], H: [46565.7, 45972.26, 1], L: [46000, 45000.5, 1], C: [1, 1, 1], V: [1, 1, 1], cur: [{ j: 0, rank: 1 }, { j: 1, rank: 2 }], ev: [] };
    // 12-05 B1：改全頁價位寫法（現價 ≥1000 寫整數、其他 2 位；ref＝view.ref＝現價），不再看整張表補零
    const h = renderToString(React.createElement(P.KeyKList, { view: { a: 0, b: 3, from: "a", to: "b", kk, ref: 46100 } }));
    for (const v of ["46,566", "45,972", "46,000", "45,001"]) assert.ok(h.includes(">" + v + "<"), v + " 沒照全頁價位寫法：" + h);
    assert.ok(!/>4[56],\d{3}\.\d/.test(h), "≥1000 沒有小數：" + h);
    const hs = renderToString(React.createElement(P.KeyKList, { view: { a: 0, b: 3, from: "a", to: "b", kk: { ...kk, H: [152.3, 150, 1], L: [148, 147.456, 1] }, ref: 150.1 } }));
    for (const v of ["152.30", "150.00", "148.00", "147.46"]) assert.ok(hs.includes(">" + v + "<"), v + " ＜1000 寫 2 位：" + hs);
    // 全部整數（台指期）不補 .00
    const ki = { ...kk, H: [23456, 23400, 1], L: [23000, 22950, 1] };
    const hi = renderToString(React.createElement(P.KeyKList, { view: { a: 0, b: 3, from: "a", to: "b", kk: ki } }));
    for (const v of ["23,456", "23,400", "23,000", "22,950"]) assert.ok(hi.includes(">" + v + "<") && !hi.includes(v + ".00"), v + " 整數不該補零：" + hi);
  });
  await t("關鍵K／止漲止跌／支撐壓力 小修（Yoda 12-03 全部做）：破N 號碼＝現在名次、舊來源只寫破↑↓；③ 越過但當時不在前五；擠到另一側一律拉引線；支撐壓力價位千分位", async () => {
    // 1. 破N↑／↓ 號碼：用 kk.cur 現在的名次（同白框、③）；不在 kk.cur＝「破↑／破↓」不帶號碼，滑過說明寫當時名次
    const n = 300, t = [], O = [], H = [], Lo = [], C = [], V = [];
    const put = (o, h, l, c, v) => { t.push(new Date(Date.UTC(2025, 0, 1) + t.length * 864e5).toISOString().slice(0, 10)); O.push(o); H.push(h); Lo.push(l); C.push(c); V.push(v); };
    while (t.length < n) {
      const i = t.length;
      if (i === 20) put(100, 104, 98, 101, 50000);
      else if (i === 25) put(101, 105.5, 99.6, 105, 1000);
      else if (i >= 140 && i <= 144) put(100, 100.5, 99.5, 100, 8000);
      else if (i === 250) put(100, 103, 97, 100, 5000);
      else if (i === 255) put(100, 104.5, 99.8, 104, 1000);
      else if (i === 270) put(100, 101, 99, 100, 3000);
      else if (i === 275) put(100, 100.2, 98.2, 98.5, 1000);
      else put(100, 100.5, 99.5, 100, 1000);
    }
    const d = { tf: "D", bars_completed: n, history: { n, t, o: O, h: H, l: Lo, c: C, v: V }, symbol: { market: "tw", yahoo: "2330.TW" },
      chart: { bars: [], ma_sets: { short: [5, 10, 20] }, overlays: { gaps: { cols: [], rows: [] }, islands: [] }, legend: [] }, signals: {} };
    const full = P.fullSeries(d), kk = P.keyKAll(full, n);
    const e270 = kk.ev.find((e) => e.j === 270 && e.dir === -1), e20 = kk.ev.find((e) => e.j === 20 && e.dir === 1);
    assert.ok(e270 && e20 && !kk.cur.some((x) => x.j === 20), "fixture：j=270 在目前 5 根、j=20 已不在");
    const kc = (kx) => renderToString(React.createElement(P.KChart, { d, full, smas: [], a: 150, b: n, gaps: [], islands: [], rolls: [], kk: kx })).replace(/<!-- -->/g, "");
    const lab = (h, e) => (h.match(new RegExp('data-k="' + e.k + '" data-dir="' + e.dir + '">([^<]*)<title>([^<]*)</title>')) || []).slice(1);
    const cr270 = kk.cur.find((x) => x.j === 270).rank;
    assert.deepStrictEqual(lab(kc(kk), e270)[0], "破" + "①②③④⑤"[cr270 - 1] + "↓", "在目前 5 根：號碼＝現在名次");
    // 名次換了（現在排第 1、當時排第 2）→ 圖上跟著現在的名次
    const sw = { ...kk, cur: kk.cur.map((x) => (x.j === 270 ? { ...x, rank: 1 } : x.rank === 1 ? { ...x, rank: cr270 } : x)) };
    assert.strictEqual(e270.rank, 2, "當時第 2");
    const [s1, tip1] = lab(kc(sw), e270);
    assert.ok(s1 === "破①↓" && !tip1.includes("當時"), "現在第 1＝破①↓（不是當時的 ②）：" + s1 + "｜" + tip1);
    const kd = renderToString(React.createElement(P.KChart, { d, full, smas: [], a: 0, b: 60, gaps: [], islands: [], rolls: [], kk })).replace(/<!-- -->/g, "");
    const [s0, tip0] = lab(kd, e20);
    assert.ok(s0 === "破↑" && tip0.includes("當時排第 ①") && tip0.includes("現在已不在前五"), "舊來源：破↑ 不帶號碼、說明寫當時名次：" + s0 + "｜" + tip0);
    // 2. ③：收盤越過但當時不在前五＝—（越過時不在前五）；沒越過＝還沒有；欄名
    const tv = renderToString(React.createElement(P.KeyKList, { view: { kk } })).replace(/<!-- -->/g, "");
    const row = (j) => tv.split("<tr").find((r) => r.includes(">" + t[j] + "<"));
    assert.ok(C[255] > H[250] && !kk.ev.some((e) => e.j === 250 && e.dir === 1), "fixture：第 250 根收盤越過但沒事件");
    assert.ok(row(250).includes("—（越過時不在前五）") && row(250).includes("還沒有"), "越過沒事件 vs 真的沒越過：" + row(250));
    assert.ok(!row(270).includes("越過時不在前五") && row(270).includes("還沒有"), "第 270 根往上真的沒越過＝還沒有");
    assert.ok(tv.includes(">圖上破↑日<") && tv.includes(">圖上破↓日<") && !tv.includes("之後突破（"), "欄名改圖上破↑日／破↓日");
    // 3. 擠到另一側（止漲字在 K 下方／止跌字在 K 上方）一律有引線（至少 5px）；小點換邊又離 K 超過一格（7px）→ 短引線；同一根塞 5 個確認＋5 個等待中把原本那側擠滿
    const dm = mkD(), fm = P.fullSeries(dm), N = fm.bars.length, a = N - 40;
    let top = a, bot = a, hi = -Infinity, lo = Infinity;
    for (let i = a; i < N; i++) { if (fm.bars[i].h > fm.bars[top].h) top = i; if (fm.bars[i].l < fm.bars[bot].l) bot = i; hi = Math.max(hi, fm.bars[i].h); lo = Math.min(lo, fm.bars[i].l); }
    const pd = (hi - lo) * 0.05, Y = (p) => 16 + ((hi + pd - p) / (hi - lo + 2 * pd)) * 400;   // 同 KChart（T 16、PH 400、上下 5% 留白）
    const KS = (i, type, label, stage, si, dn) => ({ i, t: fm.bars[i].t, type, label, hi: 1, lo: 1, [dn ? "low" : "high"]: true, stage, si, near: null, ...(dn ? { dn: true } : {}) });
    const kh = (ks) => renderToString(React.createElement(P.KChart, { d: dm, full: fm, smas: [], a, b: N, gaps: [], islands: [], rolls: [], ks })).replace(/<!-- -->/g, "");
    const leads = (h) => [...h.matchAll(/<line class="ks-lead( ks-dlead)?" x1="([-\d.]+)" y1="([-\d.]+)" x2="([-\d.]+)" y2="([-\d.]+)"/g)].map((m) => ({ dot: !!m[1], x1: +m[2], y1: +m[3], y2: +m[5] }));
    const T5 = [["long_black", "長黑"], ["doji", "十字"], ["engulf", "吞噬"], ["harami", "孕線"], ["upper_shadow", "上影"]];
    for (const [k, dn] of [[top, 0], [bot, 1]]) {
      const ks = [...T5.map(([ty, lb]) => KS(k, ty, lb, "confirm", Math.min(k + 2, N - 1), dn)), ...T5.map(([ty, lb]) => KS(k, ty + "_p", lb, "pending", null, dn))];
      const h = kh(ks), L = leads(h), b = fm.bars[k], yh = Y(b.h), yl = Y(b.l);
      const txt = [...h.matchAll(/<text class="ks-t" x="([-\d.]+)" y="([-\d.]+)"/g)].map((m) => [+m[1], +m[2]]);
      const flip = txt.filter(([, y]) => (dn ? y < yh : y > yl));
      assert.ok(flip.length >= 1, (dn ? "止跌" : "止漲") + "：要有字被擠到另一側：" + JSON.stringify(txt) + " yh=" + yh + " yl=" + yl);
      for (const [x, y] of flip) {
        const py = dn ? y + 3 : y - 12, ln = L.find((q) => !q.dot && Math.abs(q.y1 - py) < 0.01);
        assert.ok(ln && Math.abs(ln.y1 - ln.y2) >= 5, (dn ? "止跌" : "止漲") + "：擠到另一側的字 (" + x + "," + y + ") 要有引線：" + JSON.stringify(L));
      }
      const dts = [...h.matchAll(/<g class="ks-d"[^>]*><circle cx="([-\d.]+)" cy="([-\d.]+)"/g)].map((m) => [+m[1], +m[2]]);
      const far = dts.filter(([, y]) => (dn ? yh - 2 - y : y - yl - 2) > 13);
      assert.ok(far.length >= 1, (dn ? "止跌" : "止漲") + "：要有換邊又離 K 超過一格的點：" + JSON.stringify(dts));
      for (const [x, y] of far) assert.ok(L.some((q) => q.dot && q.x1 === x && Math.abs(q.y2 - (dn ? yh - 2 : yl + 2)) < 0.01 && (dn ? q.y1 < q.y2 : q.y1 > q.y2)), "換邊的點 (" + x + "," + y + ") 要有連回 K 的短引線：" + JSON.stringify(L.filter((q) => q.dot)));
      assert.ok(L.filter((q) => q.dot).length === far.length, "只有離 K 超過一格的換邊點才拉：" + L.filter((q) => q.dot).length + "／" + far.length);
      assert.ok([...h.matchAll(/<g class="ks-d"[^>]*>(.*?)<\/g>/g)].every((m) => !m[1].includes("<line")), "引線不放進小點的 g（感應圈結構不變）");
    }
    // 4. 支撐／壓力價位：千分位、同一位數；全整數不補 .00
    const lv = (side, lo, hi) => ({ side, lo, hi, cats: ["swing"], N: 0, conf: null, score: 2, dist: 1, distPct: 1, testing: false, star: false, src: [{ k: side === "R" ? "high" : "low", t: "2026-12-01" }], last: 1 });
    const sr = (r, s, px) => renderToString(React.createElement(P.SrLevels, { an: { ok: true, tf: "D", t: "2026-12-03", tol: 1, atr: 2, px }, rows: [lv("R", r, r), lv("S", s, s)] }));
    const h1 = sr(45563.44, 44000, 44800);   // 12-05 B1：全頁價位寫法（an.px ≥1000 寫整數），不再整張表補零
    assert.ok(h1.includes("<b>45,563</b>") && h1.includes("<b>44,000</b>") && !h1.includes(".00"), "千分位＋現價 ≥1000 寫整數：" + h1);
    const h3 = sr(152.5, 148, 150);
    assert.ok(h3.includes("<b>152.50</b>") && h3.includes("<b>148.00</b>"), "現價＜1000 寫 2 位：" + h3);
    const h2 = sr(23456, 22950);
    assert.ok(h2.includes("<b>23,456</b>") && h2.includes("<b>22,950</b>") && !h2.includes(".00"), "整數不補 .00：" + h2);
  });
  await t("〔分析線圖〕面板＋〔支撐壓力〕圖層（12-04 Yoda）：面板鈕在「面板」組第一顆、再按回 ①②③；圖層一列支撐壓力＋五個類別縮排勾選（預設前四個）；圖下表讀分類價位加【類別】欄；只用 K 線、立刻更新只跑 K 線", async () => {
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(/<span className="ta-seglab" aria-hidden="true">面板<\/span>\s*<button type="button" aria-pressed=\{view === "an"\}[^>]*\s*onClick=\{\(\) => pickView\(view === "an" \? "chart" : "an"\)\} data-an="">分析線圖<\/button>/.test(raw), "〔分析線圖〕在面板組第一顆");
    assert.ok(raw.includes('<Boundary reset={an}><AnView an={an} cats={srCat} src={anSrc} /></Boundary>'), "面板內容＝AnView，用同一份類別勾選、註腳帶資料來源");
    assert.deepStrictEqual(P.rfViews("an"), ["chart"], "〔立刻更新〕只重抓 K 線，分析跟著重算");
    assert.ok(!P.VIEWS.includes("an"), "不打 API，不進 calls／更新時間");
    assert.ok(raw.includes('["sr2", "支撐壓力", srOn, pickSr, an && !an.ok ? "K 線太少" : ""') && raw.includes('CATS.map(([ck, cn]) => <MnRow key={ck} cls="ta-mnsub" on={srCat.includes(ck)} why={why || (!on ? "支撐壓力關著" : "")} onPick={() => pickSrCat(ck)} nm={cn} data={{ "data-srcat": ck, "aria-label": "支撐壓力：" + cn }} />)'), "圖層：支撐壓力一列＋五個類別勾選（支撐壓力關著／用不了時五類灰掉寫原因）");
    assert.ok(raw.includes('const SR2_KEY = "yoda_ta_sr2", SRCAT_KEY = "yoda_ta_srcat";') && raw.includes("<SrLevels an={an} rows={srRows} cats={srCat} />") && raw.includes("const srRows = useMemo(() => keyLevels(an, srCat), [an, srCat]);") && raw.includes("sr={srX}"), "localStorage key、圖下表＝面板＝圖上（keyLevels 三撐三壓，D-45；取代 D-44 的 srTbl＝tableLevels）、圖層接 srRows");
    const st = {}; globalThis.localStorage = { getItem: (k) => (k in st ? st[k] : null), setItem: (k, v) => { st[k] = String(v); }, removeItem: (k) => { delete st[k]; } };
    assert.strictEqual(P.readSr2(), true, "沒存過＝開");
    st.yoda_ta_sr2 = "0"; assert.strictEqual(P.readSr2(), false);
    // 12-04：sr2 沒存過 → 沿用舊開關（標記 "0"、或連標記都沒存過時舊撐壓線 yoda_ta_sr "0"）；存過 sr2 就只看 sr2
    delete st.yoda_ta_sr2; st.yoda_ta_marks = "0"; assert.strictEqual(P.readSr2(), false, "舊標記關 → 支撐壓力預設關");
    st.yoda_ta_sr2 = "1"; assert.strictEqual(P.readSr2(), true, "自己切過就照新 key");
    delete st.yoda_ta_sr2; delete st.yoda_ta_marks; st.yoda_ta_sr = "0"; assert.strictEqual(P.readSr2(), false, "標記沒存過、舊撐壓線關 → 關");
    st.yoda_ta_marks = "1"; assert.strictEqual(P.readSr2(), true, "標記開著就不看更舊的撐壓線");
    delete st.yoda_ta_marks; delete st.yoda_ta_sr;
    // 12-04 審查：sr2 沒存過時切標記，要先把沿用的撐壓開關存下來，重新整理後撐壓才不會跟著變
    assert.ok(raw.includes('const pickMk = () => { if (lsGet(SR2_KEY) === null) lsSet(SR2_KEY, srOn ? "1" : "0"); setMkOn(!mkOn); lsSet(MARKS_KEY, mkOn ? "0" : "1"); };'), "pickMk 先存 sr2");
    for (const mk0 of [null, "0"]) {
      if (mk0) st.yoda_ta_marks = mk0;
      const srOn = P.readSr2(), mkOn = P.readMarks();
      if (st.yoda_ta_sr2 === undefined) st.yoda_ta_sr2 = srOn ? "1" : "0";   // 跟 pickMk 同一行
      st.yoda_ta_marks = mkOn ? "0" : "1";
      assert.strictEqual(P.readSr2(), srOn, "切標記（" + mk0 + "→" + st.yoda_ta_marks + "）後撐壓不變");
      delete st.yoda_ta_sr2; delete st.yoda_ta_marks;
    }
    assert.ok(raw.includes("const pickSr = () => { setSrOn(!srOn); lsSet(SR2_KEY, srOn ? \"0\" : \"1\"); };"), "切換一律寫新 key");
    assert.deepStrictEqual(P.readSrCat(), ["swing", "test", "pattern", "switch"], "預設前四類、均線不勾");
    st.yoda_ta_srcat = '["ma","junk","swing"]'; assert.deepStrictEqual(P.readSrCat(), ["swing", "ma"], "只認五個 key、照固定順序");
    st.yoda_ta_srcat = "{bad"; assert.deepStrictEqual(P.readSrCat(), ["swing", "test", "pattern", "switch"], "壞掉＝預設");
    st.yoda_ta_srcat = "[]"; assert.deepStrictEqual(P.readSrCat(), [], "全不勾照存");
    delete globalThis.localStorage;
    // 類別列縮排、不灰
    const mn = renderToString(React.createElement(P.MnRow, { on: true, onPick: () => {}, nm: "均線", cls: "ta-mnsub", data: { "data-srcat": "ma" } }));
    assert.ok(mn.startsWith('<label class="ta-mnsub"><input type="checkbox" data-srcat="ma" checked=""/>'), mn);
    const mnOff = renderToString(React.createElement(P.MnRow, { on: true, why: "支撐壓力關著", onPick: () => {}, nm: "均線", cls: "ta-mnsub", data: { "data-srcat": "ma" } }));
    assert.ok(mnOff.startsWith('<label class="off ta-mnsub"><input type="checkbox" disabled="" data-srcat="ma"/>') && mnOff.includes("支撐壓力關著"), "支撐壓力關著：類別灰掉、寫原因 " + mnOff);
    // 實際資料跑一次：面板八段、表加類別欄
    const d = mkD({ n: 160 }), an = P.anOf(d, { ma: "sma", ma_n: [5, 10, 20] });
    assert.ok(an && an.ok, "anOf 算得出來");
    const h = renderToString(React.createElement(P.AnView, { an, cats: ["swing", "test", "pattern", "switch", "ma"] })).replace(/<!-- -->/g, "");
    for (const k of ["concl", "force", "block", "pos", "levels", "bear", "bull", "next", "foot"]) assert.ok(h.includes('data-an="' + k + '"'), "面板段落 " + k);
    assert.ok(h.includes("── 現價 ") && h.includes("規則自動整理，不是投資建議"), "現價一列＋註腳（D-45 註腳縮成一行：舊字「這是依規則自動整理」改「規則自動整理」）");
    assert.ok(/<span class="nw">(→ )?(偏多|偏空|中性)<\/span>/.test(h) && !/<li>[^<]*偏[多空]<\/li>/.test(h), "「偏X」包 nowrap span、不會斷行");
    const tb = renderToString(React.createElement(P.SrLevels, { an, rows: an.levels.slice(0, 3) })).replace(/<!-- -->/g, "");
    assert.ok(tb.includes(">類別<") && tb.includes(">出處<") && tb.includes("只挑〔圖層▾〕勾選的類別、每邊最重要的 3 條"), "圖下表有類別、出處欄；說明寫每邊 3 條（D-45）");
    // D-35：期交所即時價那根，註腳只寫一句「資料：期交所（圖上最後一根是即時價）」，不再同時寫「最後一根還沒收」；沒有即時價照舊
    const anP = { ...an, partial: true };
    const hs = renderToString(React.createElement(P.AnView, { an: anP, cats: ["swing"], src: P.dataSrc({ symbol: { source: "TAIFEX", session: "最後一根含即時價 10:21" } }) })).replace(/<!-- -->/g, "");
    assert.ok(hs.includes("不是投資建議；資料：期交所（圖上最後一根是即時價）") && !hs.includes("最後一根還沒收"), "期交所即時價：註腳只一句 " + hs.slice(hs.indexOf('data-an="foot"'), hs.indexOf('data-an="foot"') + 300));
    const hs0 = renderToString(React.createElement(P.AnView, { an: anP, cats: ["swing"], src: "期交所" })).replace(/<!-- -->/g, "");
    assert.ok(hs0.includes("最後一根沒收不算") && hs0.includes("不是投資建議；資料：期交所<"), "沒有即時價：照舊寫最後一根沒收（D-45 字縮短：舊字「最後一根還沒收，沒算進來」）");
    // D-45：「（也是 …）」退場（D-37／D-38／D-40／D-43 的也是）；類別欄改短名、只寫勾到的、照硬度排，用「・」分；型態只寫一個名字、反邊補已站上的／已跌破的
    const lvA = { side: "S", lo: 100, hi: 100, cats: ["test", "pattern", "switch", "ma"], N: 7, conf: null, score: 9, dist: 1, distPct: 1, testing: false, star: false, last: 1,
      src: [{ k: "test", t: "2026-11-01", N: 7 }, { k: "dbot", t: "2026-11-01" }, { k: "dtop_neck", t: "2026-11-20" }, { k: "high_broken", t: "2026-11-25", t2: "2026-11-28" }] };
    const A0 = anLib.exports, mini = { ok: true, tf: "D", t: "2026-12-03", tol: 1, atr: 2 };
    assert.strictEqual(A0.catKey(lvA, A0.CAT_KEYS), "測試×7・型態・原壓力・均線", "雙底＋雙頂頸線（不同底系）→ 只寫「型態」，不列一串；D-46 互換在撐那邊寫原壓力：" + A0.catKey(lvA, A0.CAT_KEYS));
    const lvD = { ...lvA, src: lvA.src.filter((x) => x.k !== "dtop_neck") };
    assert.strictEqual(A0.catKey(lvD, A0.CAT_KEYS), "測試×7・雙底・原壓力・均線", "只有一種型態 → 寫它的名字");
    assert.strictEqual(A0.catKey({ ...lvD, side: "R" }, A0.CAT_KEYS), "測試×7・已跌破的雙底・原支撐・均線", "D-43 壓那邊補已跌破的；D-46 互換在壓那邊寫原支撐");
    assert.strictEqual(A0.catKey(lvA, ["ma"]), "均線", "只勾均線：只寫勾到的（舊版會補「（也是 測試×7・雙底／雙頂頸線・互換）」）");
    const tA = renderToString(React.createElement(P.SrLevels, { an: mini, rows: [lvA], cats: A0.CAT_KEYS })).replace(/<!-- -->/g, "");
    assert.ok(tA.includes(">測試×7・型態・原壓力・均線</td>") && !tA.includes("也是") && !tA.includes('class="nw"'), "圖下表類別欄＝catKey、沒有也是、沒有 nowrap span " + tA);
    assert.ok(A0.zhLen(A0.srcKey(lvA, "D", "2026-12-03", A0.CAT_KEYS)) <= 16, "出處 ≤16 字：" + A0.srcKey(lvA, "D", "2026-12-03", A0.CAT_KEYS));
    assert.ok(!/alsoNw|alsoText|tableLevels|pickLevels|mustRows|chartLv/.test(raw.split("\n").filter((x) => !/^\s*\/\//.test(x)).join("\n")), "舊的也是／六列表／圖上 3 條函式都拿掉了（檔頭沿革註解不算）");
    const hM = renderToString(React.createElement(P.AnView, { an, cats: A0.CAT_KEYS })).replace(/<!-- -->/g, "");
    assert.ok(!hM.includes("也是") && /<span class="an-c1">[^<]*・<\/span><span class="an-c1">/.test(hM), "面板類別：每個類別一個 an-c1 span、只在「・」後面斷");
    // D-46：圖下表出處跟面板同一份（keySrc：同一根 ◆ 只給一列當出處）；page.jsx 不再直接叫 srcKey
    { const rD = A0.keyLevels(an, A0.CAT_DEF), sx = A0.keySrc(an, rD, A0.CAT_DEF);
      const tD = renderToString(React.createElement(P.SrLevels, { an, rows: rD, cats: A0.CAT_DEF })).replace(/<!-- -->/g, ""), hD = renderToString(React.createElement(P.AnView, { an, cats: A0.CAT_DEF })).replace(/<!-- -->/g, "");
      for (const l of rD) assert.ok(tD.includes(">" + sx.get(l) + "</td>") && hD.includes(">" + sx.get(l) + "</td>"), "表、面板出處都是 keySrc：" + sx.get(l));
      assert.ok(!/\bsrcKey\(/.test(raw), "page.jsx 改用 keySrc"); }
    // 只勾均線（舊 D-37 例：NVDA 日K ★ 支撐＝均線＋測試區合併列）：面板、表都只寫「均線」，不補也是
    { const x = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "ta_analyze_bars_t5.json"), "utf8")).cases.NVDA_D, A = anLib.exports;
      const a5 = A.analyze(x.bars.map(([t, o, hh, l, c, v]) => ({ t, o, h: hh, l, c, v })), { tf: x.tf, k0: x.k0, ma: "sma", ma_n: [5, 10, 20], mkt: x.mkt });
      const rows = A.keyLevels(a5, ["ma"]), mg = rows.filter((l) => l.cats.length > 1);
      assert.ok(mg.length, "NVDA 日K 只勾均線有合併列");
      const hv = renderToString(React.createElement(P.AnView, { an: a5, cats: ["ma"] })).replace(/<!-- -->/g, ""), tv = renderToString(React.createElement(P.SrLevels, { an: a5, rows, cats: ["ma"] })).replace(/<!-- -->/g, "");
      assert.ok(!hv.includes("也是") && !tv.includes("也是"), "只勾均線：面板、表都沒有也是");
      for (const l of mg) assert.ok(tv.includes(">" + A.catKey(l, ["ma"]) + "</td>") && hv.includes('<span class="an-c1">' + A.catKey(l, ["ma"]) + "</span>"), "面板、表都寫 " + A.catKey(l, ["ma"])); }
    assert.strictEqual(P.anOf(mkD({ n: 30 }), { ma: "sma", ma_n: [5, 10, 20] }).ok, false, "K 線太少不丟例外");
    const css = fs.readFileSync(path.join(ROOT, "app", "ta", "ta.css"), "utf8");
    assert.ok(css.includes(".ta-mnp label.ta-mnsub{padding-left:30px") && css.includes(".ta-an .an-grid{display:grid;grid-template-columns:1fr 1fr"), "類別縮排、面板兩欄");
    assert.ok(!/@media[^{]*\{[^}]*\.ta-an/.test(css), "不加依螢幕寬度換版的樣式");
  });
  await t("〔支撐壓力〕三撐三壓（12-06 D-45，取代 D-30 圖上 3 條／D-44 表 6 條）：圖上＝表＝面板（keyLevels 每邊 ≤3、只挑有勾類別、由上到下）、受阻判讀那兩列和 ★ 有勾到類別就一定在；面板註腳的資料來源照引擎回的商品（期交所／期交所即時價／Yahoo Finance／看不出來不寫）", async () => {
    // D-45 取代 D-30／D-44：舊版圖上 chartLv 每邊 3 條、面板／表 tableLevels 每邊 ≤6（文字講到的不管勾沒勾都列）；新版三處都用 keyLevels（每邊 ≤3、只挑有勾類別）
    const A = anLib.exports, FX = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "ta_analyze_bars.json"), "utf8")).cases;
    let nMust = 0;
    for (const [c, x] of Object.entries(FX)) {
      const an = A.analyze(x.bars.map(([t, o, h, l, c2, v]) => ({ t, o, h, l, c: c2, v })), { tf: x.tf, k0: x.k0, ma: "sma", ma_n: [5, 10, 20], noVol: x.noVol, mkt: x.mkt });
      const must = [an.starR, an.starS, an.block.R && an.block.R.row, an.block.S && an.block.S.row].filter(Boolean);
      for (const cats of [A.CAT_DEF, A.CAT_KEYS, ["swing"], ["ma"], []]) {
        const rows = A.keyLevels(an, cats), pan = A.renderAnalysis(an, { cats }).levels.filter((y) => y.side !== "now").map((y) => y.l);
        assert.deepStrictEqual(pan, rows, c + " " + cats.join() + " 面板關鍵價位＝keyLevels");
        const tv = renderToString(React.createElement(P.SrLevels, { an, rows, cats })).replace(/<!-- -->/g, "");
        if (rows.length) assert.strictEqual((tv.match(/<tr/g) || []).length - 1, rows.length, c + " " + cats.join() + " 圖下表列數＝keyLevels");
        assert.ok(rows.every((l) => l.cats.some((k) => cats.includes(k))), c + " 只挑有勾的類別");
        for (const s of ["R", "S"]) assert.ok(rows.filter((l) => l.side === s).length <= 3, c + " " + s + " 每邊 ≤3");
        for (let k = 1; k < rows.length; k++) assert.ok(rows[k].hi <= rows[k - 1].hi, c + " 由上到下");
        for (const l of must) if (l.cats.some((k) => cats.includes(k)) && (cats.length === 1 && cats[0] === "ma" || l.cats.some((k) => k !== "ma"))) { nMust++; assert.ok(rows.includes(l), c + " " + cats.join() + " 有勾到類別的受阻列／★ 一定在"); }
      }
    }
    assert.ok(nMust >= 10, "樣本裡必帶列 " + nMust);
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    assert.ok(raw.includes("{ rows: srRows, tf: an.tf") && raw.includes("<SrLevels an={an} rows={srRows} cats={srCat} />") && raw.includes("renderAnalysis(an, { cats, src })"), "圖層、圖下表都吃 srRows（＝keyLevels(an, srCat)）；面板 renderAnalysis 用同一份 cats");
    assert.strictEqual(P.dataSrc({ symbol: { market: "fut", exchange: "TAIFEX", source: "TAIFEX", yahoo: "TXF1!", session: "含夜盤（夜盤算到隔天）；最後一根含即時價 10:21" } }), "期交所（圖上最後一根是即時價）");
    assert.strictEqual(P.dataSrc({ symbol: { market: "fut", exchange: "TAIFEX", source: "TAIFEX", yahoo: "TXF1!", session: "含夜盤（夜盤算到隔天）" } }), "期交所");
    assert.strictEqual(P.dataSrc({ symbol: { market: "fut", exchange: "CME", yahoo: "NQ=F" } }), "Yahoo Finance");
    assert.strictEqual(P.dataSrc({ symbol: { market: "tw", type: "INDEX", yahoo: "^TWII" } }), "Yahoo Finance");
    assert.strictEqual(P.dataSrc({ symbol: {} }), "", "看不出來源就不寫");
    assert.strictEqual(P.dataSrc(null), "");
    assert.ok(raw.includes("const anSrc = useMemo(() => dataSrc(dv), [dv]);"), "來源跟著目前資料");
  });
  await t("〔SMC〕面板（12-04 Yoda「分析線圖跟 SMC 是分開的頁面」）：面板鈕在〔分析線圖〕旁、面板關＝圖上沒有 SMC；子項勾選在面板最上面（缺口區預設不勾）；〔圖層▾〕〔劇本〕沒有 SMC；面板五段由上到下；禁字與英文術語；6 倍平均波動上限；週K 與算不出的句子", async () => {
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    // 面板鈕：緊接在〔分析線圖〕右邊，開關照其他面板（view，記在 yoda_ta_view）；〔立刻更新〕跟著 K 線重算
    assert.ok(/data-an="">分析線圖<\/button>\s*<button type="button" aria-pressed=\{view === "smc"\}[^>]*\s*onClick=\{\(\) => pickView\(view === "smc" \? "chart" : "smc"\)\} data-smcbtn="">SMC<\/button>/.test(raw), "〔SMC〕在〔分析線圖〕旁");
    const st = {}; globalThis.localStorage = { getItem: (k) => (k in st ? st[k] : null), setItem: (k, v) => { st[k] = String(v); }, removeItem: (k) => { delete st[k]; } };
    st.yoda_ta_view = "smc"; assert.strictEqual(P.readView(), "smc", "面板開關記在 yoda_ta_view");
    assert.deepStrictEqual(P.rfViews("smc"), ["chart"], "〔立刻更新〕跟著 K 線重算");
    // 子項：沿用 yoda_ta_smccat，預設前五個、缺口區（FVG）不勾
    assert.deepStrictEqual(P.SMC_CATS.map((x) => x[1]), ["高低點", "結構線", "掃流動性", "訂單塊（OB）", "溢價／折價區", "缺口區（FVG）"], "六個子項");
    assert.deepStrictEqual(P.readSmcCat(), ["sw", "brk", "liq", "ob", "pd"], "沒存過＝前五個、缺口區不勾");
    st.yoda_ta_smccat = '["fvg","junk","sw"]'; assert.deepStrictEqual(P.readSmcCat(), ["sw", "fvg"], "只認六個 key、照固定順序");
    st.yoda_ta_smccat = "{bad"; assert.deepStrictEqual(P.readSmcCat(), ["sw", "brk", "liq", "ob", "pd"], "壞掉＝預設");
    st.yoda_ta_smccat = "[]"; assert.deepStrictEqual(P.readSmcCat(), [], "全不勾照存");
    delete globalThis.localStorage;
    assert.ok(raw.includes('const SMCCAT_KEY = "yoda_ta_smccat";') && raw.includes("lsSet(SMCCAT_KEY, JSON.stringify(v))"), "勾選存 yoda_ta_smccat");
    // 面板開著才算、才畫
    assert.ok(raw.includes('const smcD = useMemo(() => (view === "smc" ? smcOf(dv) : null), [view, dv]);') && raw.includes("smc={smcX} sub={ov.sub}") && !raw.includes("smcV"), "面板開著才算，圖吃 smcX");
    assert.ok(raw.includes('<SmcView d={dv} s={smcD} cats={smcCat} onCat={pickSmcCat} />'), "面板內容");
    // 〔圖層▾〕沒有 SMC、圖層數字不算；〔劇本〕沒有〔型態｜SMC〕
    const l0 = raw.indexOf("  const layers = ["), lay = raw.slice(l0, raw.indexOf("\n  ];", l0));
    assert.ok(l0 > 0 && !/smc|SMC|市場結構/.test(lay), "〔圖層▾〕沒有 SMC 那列");
    const m0 = raw.indexOf('<TbMenu k="lay"'), menu = raw.slice(m0, raw.indexOf("</TbMenu>", m0));
    assert.ok(m0 > 0 && !/smc|SMC/.test(menu), "〔圖層▾〕選單裡沒有 SMC 子項");
    for (const w of ["yoda_ta_scmethod", "SC_METHODS", "data-scm", '"yoda_ta_smc"', "readSmc()", "smcScenarios(fb"]) assert.ok(!raw.includes(w), "不再有「" + w + "」");
    const tp = renderToString(React.createElement(P.ScTabs, { scr: { dir: 1, names: ["a", "b", "c"], list: [null, {}, null] }, k: 0, onPick: () => {} }));
    assert.ok(!tp.includes("劇本方法") && !tp.includes("SMC") && tp.includes("可能性高→低"), "〔劇本〕只有型態：" + tp);
    // 圖：實際算一次（加權指數日K 400 根，畫最後 200 根）
    const FXS = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "fixtures", "ta_smc_parity.json"), "utf8")).cases;
    const mkD = (c, cut = 0, tf = c.tf) => {
      const bs = c.bars.slice(0, c.bars.length - cut), n = bs.length, col = (k) => bs.map((b) => b[k]);
      return { tf, bars_completed: n, history: { n, t: col(0), o: col(1), h: col(2), l: col(3), c: col(4), v: col(5) }, symbol: { market: c.mkt, timezone: c.tz, code: c.name, yahoo: c.name },
        chart: { bars: bs.slice(-120).map((b) => ({ t: b[0], o: b[1], h: b[2], l: b[3], c: b[4], v: b[5], final: true })), ma_sets: { short: [5, 10, 20] }, overlays: { sr: [], gaps: { cols: [], rows: [] }, islands: [] }, legend: [] }, signals: {} };
    };
    const tw = FXS.find((c) => c.name === "TWII_1d_n10"), d = mkD(tw), n = tw.bars.length;
    const sd = P.smcOf(d);
    assert.ok(sd && sd.ok && sd.ext === 10 && sd.bars.length === n, "smcOf 算得出來、日K 外部寬度 10");
    const full = P.fullSeries(d), kc = (smc) => renderToString(React.createElement(P.KChart, { d, full, smas: [], a: n - 200, b: n, gaps: [], islands: [], rolls: [], smc })).replace(/<!-- -->/g, "");
    const all = kc({ det: sd.det, cats: P.SMC_CATS.map((x) => x[0]), ext: sd.ext }), def = kc({ det: sd.det, cats: ["sw", "brk", "liq", "ob", "pd"], ext: sd.ext }), off = kc(null);
    assert.ok(!off.includes("data-smc") && !off.includes("smc-t") && !off.includes('data-tip="smc"'), "面板關＝圖上完全沒有 SMC");
    for (const k of ["pp", "pd", "ote", "ob"]) assert.ok(all.includes('data-smc="' + k + '"'), "畫出 " + k);
    assert.ok(/data-smc="(choch|bos)"/.test(all) && /data-smc="(sweep-h|sweep-l)"/.test(all), "結構線、掃流動性");
    assert.ok(all.includes('data-smc="fvg"') && !def.includes('data-smc="fvg"'), "缺口區只有勾了才畫（預設不勾）");
    const kOnly = kc({ det: sd.det, cats: ["brk"], ext: sd.ext });
    assert.ok(/data-smc="(choch|bos)"/.test(kOnly) && !kOnly.includes('data-smc="ob"') && !/>(高|低)[↑↓]</.test(kOnly), "只畫勾選的子項");
    assert.ok(/class="smc-t[^"]*"[^>]*>結構(轉多|轉空|延續)/.test(all) && /class="smc-t[^"]*"[^>]*>(高|低)[↑↓]</.test(all), "結構線字、高低點標籤（中文）");
    assert.strictEqual(kc({ det: sd.det, cats: [], ext: sd.ext }).match(/data-smc=/g), null, "全不勾＝圖上沒有 SMC");
    // 圖上字不出框：SMC 字都在價格區內（左右、上下）
    const smY = [...all.matchAll(/<text[^>]*class="smc-t[^"]*"[^>]*x="([\d.-]+)" y="([\d.-]+)"/g)];
    assert.ok(smY.length > 5, "圖上有 SMC 字 " + smY.length);
    for (const m of smY) assert.ok(+m[2] >= 16 && +m[2] <= 16 + 400 + 2, "SMC 字在價格區內 y=" + m[2]);
    // 縱軸不被撐大：開不開 SMC，縱軸刻度一樣
    const ax = (h) => (h.match(/class="ax"[^>]*>[^<]+</g) || []).join("|");
    assert.ok(ax(off).length > 0 && ax(all) === ax(off), "SMC 開著縱軸不變");
    // SMC＋〔劇本〕空轉多／多轉空＋關鍵K 同時開：SMC 字不蓋到圖上其他字（含「今天 …」「示意 K →」）；找不到空位的 SMC 字不畫（12-04 審查）
    const FS = { "smc-t sm": 10.5, "smc-t": 11, "kk-n": 11, "dd-t": 10.5, "ks-t": 11.5, "lad-t": 11.5, gl: 11, unf: 11, "roll-t": 10, ckey: 11 };
    const tbox = (m) => {
      const cls = (m[1].match(/class="([^"]*)"/) || [, ""])[1], x = +(m[1].match(/ x="([\d.-]+)"/) || [])[1], y = +(m[1].match(/ y="([\d.-]+)"/) || [])[1];
      const an = (m[1].match(/text-anchor="(\w+)"/) || [, "start"])[1], s = m[2].replace(/<title>[\s\S]*?<\/title>/g, "").replace(/<[^>]+>/g, "").replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");
      const fs0 = FS[cls] || FS[cls.split(" ")[0]] || 12, w = [...s].reduce((z, ch) => z + (ch.charCodeAt(0) > 255 ? 12 : 6.8), 0) * fs0 / 12, x0 = an === "middle" ? x - w / 2 : an === "end" ? x - w : x;
      return { cls, s, b: [x0, y - fs0 * 0.8, x0 + w, y + fs0 * 0.15] };
    };
    let nSm = 0, nSc = 0;
    for (const [nm, tf] of [["NQ_4h_n12", "1H"], ["NQ_4h_n10", "4H"], ["2330_1d_n10", "D"], ["QQQ_1d_n8", "D"], ["TWII_1d_n10", "D"]]) for (const scd of ["up", "dn"]) for (const cut of [0, 50, 80, 100, 110, 140]) {   // 這幾個切點改之前會撞：掃▲×破①↑、結構延續×今天、缺口區×示意 K →
      const c = FXS.find((x) => x.name === nm), dd = mkD(c, cut, tf), s2 = P.smcOf(dd), ce = console.error; console.error = () => {};
      let h; try { h = renderToString(React.createElement(P.ChartArea, { d: dd, sc: scd, kkOn: true, smc: { det: s2.det, cats: P.SMC_CATS.map((x) => x[0]), ext: s2.ext } })).replace(/<!-- -->/g, ""); } finally { console.error = ce; }
      const svg = h.slice(h.indexOf('<svg class="ta-k"'), h.indexOf("</svg>", h.indexOf('<svg class="ta-k"')));
      const ts = [...svg.matchAll(/<text([^>]*)>([\s\S]*?)<\/text>/g)].map(tbox).filter((z) => z.s.trim() && !/\b(ax|srl|srn)\b/.test(z.cls));
      const sm = ts.filter((z) => z.cls.startsWith("smc-t"));
      nSm += sm.length;
      if (svg.includes('class="sc-simt"')) nSc++;
      for (const u of sm) for (const v of ts) {
        if (u === v) continue;
        const q = u.b, r = v.b, ov = Math.min(q[2], r[2]) - Math.max(q[0], r[0]), oh = Math.min(q[3], r[3]) - Math.max(q[1], r[1]);
        assert.ok(!(ov > 2 && oh > 2), nm + " " + tf + " " + scd + " @-" + cut + "：SMC 字「" + u.s + "」蓋到「" + v.s + "」(" + v.cls + ")");
      }
    }
    assert.ok(nSm > 10 && nSc >= 20, "有畫出 SMC 字 " + nSm + "、劇本有畫 " + nSc + " 組");
    // 英文術語：SMC 相關程式裡帶中文的字串（浮框、面板、圖上字）不准出現英文縮寫；子項勾選標籤例外（中文後括號附一次）
    const ENG = /OTE|ICT|swing|CHoCH|BOS|EQH|EQL|ATR|\bOB\b|FVG|\bHH\b|\bHL\b|\bLH\b|\bLL\b|SMC/;
    const k0 = raw.indexOf("// 市場結構（SMC，12-04；畫法照 demo"), k1 = raw.indexOf("// K 棒（收 ≥ 開＝紅）", k0), k2 = raw.indexOf("// 市場結構的線（SMC）"), k3 = raw.indexOf("// 選擇權價位（12-03）", k2);
    const p0 = raw.indexOf("// 〔SMC〕面板（12-04 Yoda"), p1 = raw.indexOf("// 分析只用已收完的 K", p0);
    assert.ok(k0 > 0 && k1 > k0 && k2 > 0 && k3 > k2 && p0 > 0 && p1 > p0, "找得到 SMC 程式段");
    const lits = [raw.slice(k0, k1), raw.slice(k2, k3), raw.slice(p0, p1)].join("\n").split(/\r?\n/).filter((l) => !/^\s*\/\//.test(l) && !l.includes("const SMC_CATS") && !l.includes("const SMC_WORDS"))
      .flatMap((l) => l.match(/"(?:[^"\\]|\\.)*"/g) || []).filter((x) => /[\u4e00-\u9fff]/.test(x));
    for (const x of lits) assert.ok(!ENG.test(x), "帶中文的字串不准有英文術語：" + x);
    for (const x of lits) for (const w of ["翻多", "翻空", "停損", "買進", "賣出", "建議", "機率"]) assert.ok(!x.includes(w) || x.includes("不是投資建議"), "不出現「" + w + "」：" + x);
    // 劇本字的轉換
    assert.strictEqual(P.smcWord("停損 26,000 離進場 26,500 有 6.2 倍的平均波動，太遠"), "失效價 26,000 離成立價有 6.2 倍平均波動，超過 5 倍的上限");
    // 面板不畫示意 K：算不出的原因不提「示意」、等不到成立改成「這一步一直沒出現」；日內時間不寫年
    assert.strictEqual(P.smcWord("畫不出合理的示意走勢：最常是要走的步驟太多，示意段的根數放不下"), "條件要走的步驟太多，近期內排不出合理的走法");
    assert.strictEqual(P.smcWord("畫不出合理的示意走勢：最常是要走到條件，示意 K 得出現比平常大很多的一根"), "要出現比平常大很多的一根 K 才走得到");
    assert.strictEqual(P.smcWord("畫不出合理的示意走勢：最常是等不到進場（回到多方 OB 內收紅（收盤 > 開盤））"), "回到多方訂單塊內收紅（收盤 > 開盤），這一步一直沒出現");
    assert.strictEqual(P.smcWord("畫不出合理的示意走勢：最常是示意走勢在出場前先收盤跌破停損"), "照目前走勢推，碰到對面的流動性前會先收盤跌破失效價");
    assert.strictEqual(P.smcWord("畫不出合理的示意走勢：最常是示意段內走不到對面的流動性"), "照目前走勢推不出這條劇本：最常是近期內走不到對面的流動性");
    assert.strictEqual(P.smcWord("下方最近的外部低點 25,027.5（2026-11-25 06:00）離現價"), "下方最近的外部低點 25,027.5（11-25 06:00）離現價");
    assert.strictEqual(P.smcWord("結構延續，回測 HL"), "結構延續，回測較高的低點");
    assert.strictEqual(P.smcWord("回到多方 OB 26,000～26,100 內收紅（收盤 > 開盤）"), "回到多方訂單塊 26,000～26,100 內收紅（收盤 > 開盤）");
    assert.strictEqual(P.smcWord("收盤跌到 50% 平衡價之下（有進到 OTE 0.62～0.79）"), "收盤跌到 50% 平衡價之下（有進到 0.62～0.79 回檔區）");
    assert.strictEqual(P.smcWord("上方沒有對面的流動性可當出場"), "上方沒有對面的流動性");
    assert.strictEqual(P.smcWord("平均波動（ATR）算不出來"), "平均波動算不出來");
    // 面板：五段由上到下、固定說明、結構狀態一句、註腳；多個樣本、多個切點跑一遍，劇本字掃禁字
    const text = (h) => h.replace(/<[^>]+>/g, " ").replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");
    const BAN = ["建議", "應該", "最佳", "推薦", "機率", "%的", "停利", "2R", "加碼", "出一半", "保本", "買進", "賣出", "停損", "翻多", "翻空"];
    let nOk = 0, nNo = 0, nYet = 0, nAsm = 0, nHid = 0;
    const atr14 = require.cache[path.join(ROOT, "lib", "ta-smc.js")].exports.atr14, num = (x) => +String(x).replace(/,/g, "");
    for (const c of FXS) for (const cut of [0, 20, 40, 60, 80, 120]) {
      const dd = mkD(c, cut), s = P.smcOf(dd), h = renderToString(React.createElement(P.SmcView, { d: dd, s, cats: ["sw", "brk", "liq", "ob", "pd"], onCat: () => {} })).replace(/<!-- -->/g, ""), tag = c.name + "@-" + cut;
      const at = (k) => h.indexOf(k);
      assert.ok(at('class="ta-smccats"') >= 0 && at('class="ta-smccats"') < at('data-smc-sec="note"') && at('data-smc-sec="note"') < at('data-smc-sec="state"') && at('data-smc-sec="state"') < at('data-smc-sec="sc"')
        && at('data-smc-sec="sc"') < at('data-smc-sec="lv"') && at('data-smc-sec="lv"') < at('data-smc-sec="foot"'), tag + " 勾選列→說明→結構→劇本→價位→註腳");
      assert.strictEqual((h.match(/data-smccat=/g) || []).length, 6, tag + " 六個勾選");
      const ckd = (h.match(/<input[^>]*>/g) || []).filter((x) => x.includes('checked=""')).map((x) => x.match(/data-smccat="(\w+)"/)[1]);
      assert.deepStrictEqual(ckd, ["sw", "brk", "liq", "ob", "pd"], tag + " 缺口區不勾、其他照 cats");
      assert.ok(h.includes(">" + P.SMC_NOTE + "<") && P.SMC_NOTE === "回測跟隨機比沒有比較好，只當成該注意的價位，不是訊號。", tag + " 固定說明");
      assert.ok(/data-smc-sec="state">(日 K|4 小時 K) 結構：(最近一次是結構(轉多|轉空|延續)（[^）]*(站上|跌破)(受保護|外部)(高點|低點) [\d,.]+）|最近 \d+ 根還沒有外部突破)/.test(h), tag + " 結構狀態一句：" + (h.match(/data-smc-sec="state">[^<]*/) || [""])[0]);
      assert.ok(/data-smc-sec="foot">週期：(日 K|4 小時 K)；資料到 [\d: -]+ 那根（只用已收完的 K）；這是依規則自動整理，不是投資建議。</.test(h), tag + " 註腳");
      const tx = text(h), sc = text(h.slice(at('data-smc-sec="sc"'), at('data-smc-sec="lv"')));
      // 主對話 12-04 S2-1：還沒發生的步驟只寫條件（不寫示意 K 的實體倍數／佔全長／量比），名稱後標「（還沒發生）」；只靠示意段算得出的價位一律「假設 …（示意）」
      const lis = [...h.slice(at('data-smc-sec="sc"'), at('data-smc-sec="lv"')).matchAll(/<li>([^<]*)<\/li>/g)].map((m) => text(m[1]));
      for (const li of lis.filter((x) => x.includes("（還沒發生）"))) { nYet++; assert.ok(!/實體|佔全長|無量|量 [\d.]+ 倍|量比|倍平均波動|回檔區/.test(li), tag + " 還沒發生的步驟不寫示意 K 的統計：" + li); }
      for (const li of lis.filter((x) => /^[^：]*（已發生，/.test(x))) assert.ok(!li.includes("（還沒發生）") && !li.includes("示意"), tag + " 已發生的步驟寫實際：" + li);
      assert.strictEqual((sc.match(/示意/g) || []).length, (sc.match(/；假設[^；]*（示意）/g) || []).length, tag + " 劇本的「示意」都寫在「；假設 …（示意）」裡：" + sc.slice(Math.max(0, sc.indexOf("示意") - 60), sc.indexOf("示意") + 10));
      nAsm += (sc.match(/；假設[^；]*（示意）/g) || []).length;
      assert.ok(!/\d{4}-\d\d-\d\d \d\d:/.test(sc), tag + " 日內時間不寫年");
      for (const w of BAN) assert.ok(!sc.includes(w), tag + " 劇本不出現「" + w + "」：" + sc.slice(Math.max(0, sc.indexOf(w) - 40), sc.indexOf(w) + 20));
      for (const w of ["翻多", "翻空", "停損", "買進", "賣出"]) assert.ok(!tx.includes(w), tag + " 面板不出現「" + w + "」");
      assert.ok(!ENG.test(tx.replace("訂單塊（OB）", "").replace("缺口區（FVG）", "").replace(/>?SMC</g, "")), tag + " 面板沒有英文術語：" + (tx.match(ENG) || [])[0]);
      nOk += (h.match(/成立條件：/g) || []).length; nNo += (sc.match(/：[^：]*(太遠|沒有|找不到|走完|失效|畫不出|未定)/g) || []).length;
      assert.ok(/data-smc-lv="(ob|liq|pd)"/.test(h) || h.includes("目前沒有還沒失效的訂單塊") || h.includes("離現價 6 倍平均波動以內沒有關鍵價位"), tag + " 關鍵價位表");
      // 主對話 12-04 S2-3：小表只列離現價 6 倍平均波動以內（跟劇本同一把尺：最後 320 根的平均波動）；有省略才寫那句
      const wb = s.bars.slice(-320), A = atr14(wb.map((b) => b.h), wb.map((b) => b.l), wb.map((b) => b.c)).pop(), c0 = s.bars[s.bars.length - 1].c;
      for (const m of h.matchAll(/data-smc-lv="[^"]+"><td>[^<]*<\/td><td class="mono">([^<]+)</g)) { const [lo, hi = lo] = m[1].replace(/^約 /, "").split("～").map(num), rd = 0.5 * Math.pow(10, -((m[1].split(".")[1] || "").length));   // 12-05 B1：價位照面板位數四捨五入（≥1000 整數），差在半個尾數內
        assert.ok((c0 >= lo && c0 <= hi ? 0 : Math.min(Math.abs(c0 - lo), Math.abs(c0 - hi))) <= 6 * A + rd + 1e-9, tag + " 小表價位離現價在 6 倍平均波動內：" + m[1] + "（現價 " + c0 + "，平均波動 " + A + "）"); }
      const all0 = s.det.obs.length + Math.min(3, s.det.liquidity.sweeps.length) + (s.det.pd ? 1 : 0), shown = (h.match(/data-smc-lv=/g) || []).length;
      assert.strictEqual(h.includes(">離現價超過 6 倍平均波動的不列<"), shown < all0 && shown > 0, tag + " 有省略（" + shown + "/" + all0 + "）、還有剩才寫那句；一列都沒有只寫一句");
      if (shown < all0) nHid++;
      // 分界那列寫明是哪一段推進（起訖日期），跟劇本裡的 50% 平衡價分得開
      const pdr = h.match(/data-smc-lv="pd"><td>[^<]*<\/td><td class="mono">[^<]+<\/td><td class="mut">([^<]+)</);
      if (pdr) assert.ok(/^(\d{4}-\d\d-\d\d|\d\d-\d\d \d\d:\d\d)～(\d{4}-\d\d-\d\d|\d\d-\d\d \d\d:\d\d) 那段推進（[\d,.]+～[\d,.]+）的一半；現價 [\d,.]+ 在(溢價區|折價區)|剛好在一半/.test(pdr[1]), tag + " 分界列出處有推進起訖：" + pdr[1]);
      for (const m of h.matchAll(/data-smc-lv="[^"]+"><td>[^<]*<\/td><td class="mono">([^<]+)</g)) assert.ok(/^(約 )?[\d,.]+(～[\d,.]+)?$/.test(m[1]) && (!/\d{4}/.test(m[1].replace(/^約 /, "").split("～")[0].split(".")[0]) || m[1].includes(",")), tag + " 價位千分位（衍生值除不盡帶「約」，12-05 B1）：" + m[1]);
      const dc = [...h.matchAll(/data-smc-lv="[^"]+"><td>[^<]*<\/td><td class="mono">([^<]+)</g)].flatMap((m) => m[1].split("～").map((v) => (v.split(".")[1] || "").length));
      assert.ok(new Set(dc).size <= 1, tag + " 小表價位補零到同一位數：" + dc);
    }
    assert.ok(nOk > 0 && nNo > 0, "樣本裡有算得出的劇本（" + nOk + "）也有算不出的原因（" + nNo + "）");
    assert.ok(nYet > 5 && nAsm > 3 && nHid > 3, "樣本裡有還沒發生的步驟（" + nYet + "）、示意價位（" + nAsm + "）、小表有省略（" + nHid + "）");
    // 台積電日K（12-03）：50% 平衡價要靠示意段才算得出＝寫假設；小表的分界是另一段實際推進
    { const c = FXS.find((x) => x.name === "2330_1d_n10"), dd = mkD(c), s = P.smcOf(dd), h = text(renderToString(React.createElement(P.SmcView, { d: dd, s, cats: [], onCat: () => {} })).replace(/<!-- -->/g, ""));
      assert.ok(h.includes("成立條件：收盤站回 50% 平衡價以上；假設推進到 2,780，一半約 2,375（示意）"), "2330 示意平衡價寫假設");
      assert.ok(h.includes("進折價區（還沒發生）：收盤跌到 50% 平衡價之下 ") && h.includes("推進起點（已發生，2026-11-20）：1,970，受保護的高點之後到現在的最低點"), "2330 還沒發生／已發生（已發生寫實際價位；結構轉多還沒發生＝不指那段推進）");
      assert.ok(/溢價／折價分界 +2,280 +2026-10-06～2026-11-20 那段推進（2,590～1,970）的一半/.test(h), "2330 分界列寫明推進起訖：" + h.slice(h.indexOf("溢價／折價分界"), h.indexOf("溢價／折價分界") + 80)); }
    // 還沒發生的步驟：示意 K 的統計拿掉、只留條件（假資料沒給 K 線＝不判價位示意）
    const yet = P.smcScFmt("1H", [{ dir: 1, names: ["甲"], nos: [null], list: [{ id: "sweep_ob", steps: [
      { name: "掃低點", sim: true, p: 100, cond: "最低價刺破外部低點 100 後收回（刺破 0.38 倍平均波動，等低）" },
      { name: "結構轉多", sim: true, p: 120, cond: "收盤站上受保護的高點 120，有力的突破（實體 1.33 倍平均波動、佔全長 86%，無量）" },
      { name: "多方 OB", sim: true, p: 112, cond: "有力的突破那根之前最後一根收黑 K 的區間 108～112" }],
      plan: [{ kind: "entry", cond: "回到多方 OB 108～112 內收紅（收盤 > 開盤）" }, { kind: "stop", cond: "進場後收盤跌破被掃的低點 100" }, { kind: "ex1", cond: "最高價碰到上方流動性 140（這段推進的最高點）" }],
      lv: [{ name: "對面的流動性", p: 140, why: "這段推進的最高點（2026-12-05 10:00，示意）" }] }] }]).dirs[0].items[0];
    assert.deepStrictEqual(yet, { name: "甲", steps: ["掃低點（還沒發生）：最低價刺破外部低點 100 後收回（跟前一個低點差不多高）", "結構轉多（還沒發生）：收盤站上受保護的高點 120，有力的突破", "多方訂單塊（還沒發生）：有力的突破那根之前最後一根收黑 K 的區間"],
      when: "回到多方訂單塊內收紅（收盤 > 開盤）；假設訂單塊在 108～112（示意）", fail: "成立後收盤跌破被掃的低點 100", tgt: "最高價碰到上方流動性（這段推進的最高點）；假設推進到 140（示意）" });
    // 週K：不出劇本，寫一句
    const wd = mkD(FXS.find((c) => c.name === "QQQ_1d_n8"), 0, "W"), ws = P.smcOf(wd);
    assert.ok(ws && ws.ok && ws.ext === 8, "週K 外部寬度 8");
    const wh = renderToString(React.createElement(P.SmcView, { d: wd, s: ws, cats: [], onCat: () => {} }));
    assert.ok(wh.includes("週K 波段太少，不出劇本。") && !wh.includes("成立條件"), "週K 沒有劇本");
    assert.deepStrictEqual(P.smcScFmt("W", []), { msg: "週K 波段太少，不出劇本。", dirs: [] });
    // 算不出：六條都是距離太遠 → 一句；有別的原因 → 另一句；有一條算得出 → 不寫
    const fk = (dir, nos, list = [null, null, null]) => ({ dir, names: ["甲", "乙", "丙"], list, nos });
    const far = "離現價 27,000 有 6.5 倍的平均波動，太遠";
    const f1 = P.smcScFmt("D", [fk(1, [far, far, far]), fk(-1, [far, far, far])]);
    assert.strictEqual(f1.msg, "現價離最近的結構價位都超過 6 倍平均波動，這檔目前不列劇本。");
    assert.ok(f1.dirs.length === 2 && f1.dirs[0].nm === "空轉多" && f1.dirs[1].nm === "多轉空" && f1.dirs[0].items[0].why === far, "各條原因照列");
    assert.strictEqual(P.smcScFmt("4H", [fk(1, [far, "最近 160 根還沒有任何外部突破，結構方向未定", far]), fk(-1, [far, far, far])]).msg, "這檔目前算不出劇本，各條原因如下。");
    // 失效價離成立價太遠（5 倍那把尺）混在裡面＝不寫「都超過 6 倍」
    const sf = "停損 24,976.5 離進場 26,300 有 5.4 倍的平均波動，太遠", f4 = P.smcScFmt("1H", [fk(1, [far, far, far]), fk(-1, [far, far, sf])]);
    assert.strictEqual(f4.msg, "這檔目前算不出劇本，各條原因如下。");
    assert.strictEqual(f4.dirs[1].items[2].why, "失效價 24,976.5 離成立價有 5.4 倍平均波動，超過 5 倍的上限");
    const okIt = { steps: [{ name: "結構延續", cond: "收盤站上外部高點 100（方向不變）", sim: true }, { name: "HL", cond: "結構延續前最近的外部低點", sim: false, t: "2026-12-01", p: 95 }],
      plan: [{ kind: "entry", cond: "收盤站上回測那根的高點 99" }, { kind: "stop", cond: "進場後收盤跌破 HL 95" }, { kind: "ex1", cond: "最高價碰到上方流動性 110（外部高點）" }] };
    const f3 = P.smcScFmt("D", [fk(1, [far, far, null], [null, null, okIt]), fk(-1, [far, far, far])]);
    assert.strictEqual(f3.msg, "", "有一條算得出就不寫總句");
    assert.deepStrictEqual(f3.dirs[0].items[2], { name: "丙", steps: ["結構延續（還沒發生）：收盤站上外部高點 100（方向不變）", "較高的低點（已發生，2026-12-01）：95，結構延續前最近的外部低點"], when: "收盤站上回測那根的高點 99", fail: "成立後收盤跌破較高的低點 95", tgt: "最高價碰到上方流動性 110（外部高點）" });
    // 12-05 B4：劇本裡的結構轉多（轉空）門檻跟面板最上面那句不同 → 那一步照實際原因補一句（示意段先收盤越過外部低點／高點＝結構延續，受保護點換掉）；相同就不補
    const smcTx = (c, cut) => { const dd = mkD(c, cut), s = P.smcOf(dd); return text(renderToString(React.createElement(P.SmcView, { d: dd, s, cats: [], onCat: () => {} })).replace(/<!-- -->/g, "")).replace(/ +/g, " "); };
    const F2330 = FXS.find((x) => x.name === "2330_1d_n10"), FQQQ = FXS.find((x) => x.name === "QQQ_1d_n8"), FTW = FXS.find((x) => x.name === "TWII_1d_n10"), FNQ = FXS.find((x) => x.name === "NQ_4h_n10");
    { const h = smcTx(F2330, 45);
      assert.ok(h.includes("要收盤站上受保護高點 2,535 才是結構轉多") && h.includes("結構轉多（還沒發生）：收盤站上受保護的高點 2,510，有力的突破（照這條劇本的走法，會先收盤跌破 2,375、結構往下延續一次，受保護的高點就換成 2,510）"), "2330@-45 門檻 2,535→2,510 補實際原因：" + h.slice(h.indexOf("結構轉多（還沒發生）"), h.indexOf("結構轉多（還沒發生）") + 90)); }
    { const h = smcTx(FQQQ, 240);
      assert.ok(h.includes("要收盤跌破受保護低點 558.84 才是結構轉空") && h.includes("結構轉空（還沒發生）：收盤跌破受保護的低點 600.28，有力的突破（照這條劇本的走法，會先收盤站上 629.21、結構往上延續一次，受保護的低點就換成 600.28）"), "QQQ@-240 空方鏡像"); }
    { const h = smcTx(FNQ, 322);   // 換成的門檻本身是示意價位：不寫數字（數字已經在「假設 …（示意）」裡）
      assert.ok(/結構轉多（還沒發生）：收盤站上受保護的高點，有力的突破；假設這個價位在 [\d,.]+（示意）（照這條劇本的走法，會先收盤跌破 29,053、結構往下延續一次，受保護的高點就換成這個價位）/.test(h), "NQ@-322 示意門檻不寫數字"); }
    let nNote = 0, nSame = 0;
    for (const [c, cuts] of [[F2330, [0, 20, 43, 44, 46, 60, 90, 441]], [FQQQ, [0, 166, 167, 192, 193, 239, 241]], [FTW, [0, 45, 47]], [FNQ, [0, 321, 323, 324, 346, 347, 348]]]) for (const cut of cuts) {
      const h = smcTx(c, cut), hd = h.match(/要收盤(站上|跌破)受保護(高|低)點 ([\d,.]+) 才是結構(轉多|轉空)/);
      for (const m of h.matchAll(/\n?(結構(轉多|轉空))（[^）]*）：收盤(站上|跌破)受保護的(高|低)點( [\d,.]+)?，[^\n]*?(?=失效條件|成立條件|多方訂單塊|空方訂單塊|推進起點|$)/g)) {
        const y = m[5] ? num(m[5]) : num((m[0].match(/假設這個價位在 ([\d,.]+)（示意）/) || [])[1]), same = !hd || hd[4] !== m[2] || num(hd[3]) === y, has = /（照這條劇本的走法，會先收盤|（照這條劇本假設的走法，|（劇本只看近期走勢，/.test(m[0]);
        assert.strictEqual(has, !same, c.name + "@-" + cut + " " + m[1] + " 門檻 " + y + " vs 標頭 " + (hd && hd[3]) + "：不同才補一句｜" + m[0].slice(0, 120));
        if (has) nNote++; else nSame++;
      }
    }
    assert.ok(nNote >= 15 && nSame >= 5, "門檻不同 " + nNote + " 處、相同 " + nSame + " 處");
    // 12-05 B5：回測較高的低點（較低的高點）的失效價在標頭門檻外側：成立時受保護點還是 A＝改寫成先到的 A；受保護點已換成 B（示意段才結構延續）＝照實際原因補一句，不改寫
    { const h = smcTx(F2330, 90);
      assert.ok(h.includes("失效條件：成立後收盤跌破 2,210 就失效（跌破 2,210 已經是結構轉空；較高的低點 2,185 在更下面）"), "2330@-90 失效價取先到的 2,210");
      assert.ok(h.includes("回測（還沒發生）：最低價回到較高的低點之上半個平均波動之內，收盤守住 2,210（較高的低點 2,185 在更下面）") && !h.includes("收盤守住較高的低點"), "12-05 B3：回測守的也是 2,210（收在 2,185～2,210 已經結構轉空），整條劇本只有一個要守的價位"); }
    // B3 掃過所有改寫成 A 的切點（多方 2330、空方鏡像 TWII／NQ 有就驗）：回測那步守的價＝失效價
    for (const [c, cuts] of [[F2330, [87, 88, 89, 90, 91, 92]], [FTW, [0, 40, 41, 42, 43, 44, 45, 46, 47, 48]], [FNQ, [318, 319, 320, 321, 322]]]) for (const cut of cuts) {
      const h = smcTx(c, cut);
      for (const m of h.matchAll(/失效條件：成立後收盤(跌破|站上) ([\d,.]+) 就失效（/g)) {
        const blk = h.slice(h.lastIndexOf("回測（", m.index), m.index);
        assert.ok(blk.includes("收盤守住 " + m[2] + "（較") && !/收盤守住較(高的低|低的高)點/.test(blk), c.name + "@-" + cut + " 回測守 " + m[2] + "｜" + blk.slice(0, 120));
      }
    }
    { const h = smcTx(FTW, 45);
      assert.ok(h.includes("失效條件：成立後收盤站上較低的高點 48,602（收盤跌破外部低點 45,398、結構延續後，受保護的高點換成 48,602；站上它就是結構轉多）") && !h.includes("就失效（") && h.includes("收盤守住較低的高點"), "TWII@-45 結構延續還沒發生：失效價 48,602 本身就是新門檻，不改寫成 48,219（回測照舊守較低的高點）"); }
    // 12-05 B6：整個 SMC 面板（目前結構、劇本每一行、小表）價位補到同一位數
    const PXRE = /(?<![\d.,:\-])(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?![\d.,:\-A-Za-z]| ?(?:倍|%|根|小時))/g;
    for (const [c, cut] of [[F2330, 90], [F2330, 0], [FTW, 47], [FNQ, 0], [FNQ, 323], [FQQQ, 158]]) {
      const h = smcTx(c, cut), body = h.slice(h.indexOf("結構："), h.indexOf("週期："));
      const ds = new Set((body.match(PXRE) || []).filter((m) => m !== "0.62" && m !== "0.79").map((m) => (m.split(".")[1] || "").length));
      assert.ok(ds.size === 1, c.name + "@-" + cut + " 面板價位位數一致：" + [...ds]);
    }
    // 12-05 B1：位數跟〔分析線圖〕同一套（lib fmtPx：現價 ≥1000 寫整數、其他 2 位），由現價決定，不被 50% 分界、一半帶動：2330 不會一天 2,210、隔天 2,210.0，也不補出 1,970.00
    assert.ok(smcTx(F2330, 90).includes("要收盤跌破受保護低點 2,210 才是結構轉空") && !/\d,\d{3}\.\d/.test(smcTx(F2330, 90).replace(/\d{4}-\d\d-\d\d/g, "")), "2330@-90 整數（不因分界 2,372.5 補成 2,210.0）");
    assert.ok(smcTx(FNQ, 323).includes("假設這個價位在 29,848（示意）") && smcTx(FQQQ, 240).includes("收盤跌破受保護的低點 600.28"), "NQ 現價 ≥1000 寫整數；QQQ 現價 <1000 寫 2 位");
    { const ND = (c, cut, tf) => { const dd = mkD(c, cut, tf), s2 = P.smcOf(dd); return P.smcPanel(s2, { msg: "", dirs: [], eqs: [] }).nd; };
      for (const [c, cuts] of [[F2330, [0, 45, 60, 66, 87, 90, 222]], [FTW, [0, 1, 45]], [FNQ, [0, 48, 323]], [FQQQ, [0, 158, 240]]]) for (const cut of cuts) {
        const bs = c.bars.slice(0, c.bars.length - cut), c0 = bs[bs.length - 1][4];
        assert.strictEqual(ND(c, cut), c0 >= 1000 ? 0 : 2, c.name + "@-" + cut + " 位數只看現價 " + c0);
      } }
    // 衍生值（50% 平衡價、分界、一半）在這個位數下不是剛好＝四捨五入加「約」；同一個數整個面板同一種寫法
    { const h = smcTx(F2330, 90); assert.ok(h.includes("溢價／折價分界 約 2,373 ") && h.includes("一半約 2,285（示意）"), "2330@-90 分界 (2,210＋2,535)/2＝2,372.5 → 約 2,373"); }
    for (const [c, cuts] of [[F2330, [0, 45, 66, 90, 222]], [FTW, [0, 1, 45, 87]], [FNQ, [0, 48, 322]], [FQQQ, [0, 158, 240]]]) for (const cut of cuts) {
      const h = smcTx(c, cut), seen = {}, rest = h.replace(/約 [\d,.]+/g, "").replace(/\d{4}-\d\d-\d\d|\d\d-\d\d \d\d:\d\d/g, "");
      for (const m of h.matchAll(/約 ([\d,.]+)/g)) seen[m[1]] = 1;
      const bare = (t, v) => { for (let i = t.indexOf(v); i >= 0; i = t.indexOf(v, i + 1)) if (!/[\d,.]/.test(t[i - 1] || "") && !/[\d,.]/.test(t[i + v.length] || "")) return true; return false; };
      for (const v in seen) assert.ok(!bare(rest, v), c.name + "@-" + cut + " " + v + " 有「約」也有不帶約的寫法");
    }
    // 12-05 B7：開 SMC 不動其他東西——SMC 開關前後，非 SMC 的元素（刻度、縱軸、關鍵K 字、缺口字、撐壓標籤…）完全一樣（缺字重排在 SMC 字之前；關鍵K 字不因 SMC 改畫小點）
    const gapsOf = (c, cut) => { const bs = c.bars.slice(0, c.bars.length - cut), rows = [];
      for (let i = 1; i < bs.length; i++) { const up = bs[i][3] > bs[i - 1][2], dn = bs[i][2] < bs[i - 1][3]; if (!up && !dn) continue;
        const top = up ? bs[i][3] : bs[i - 1][3], bot = up ? bs[i - 1][2] : bs[i][2]; let fi = null, fill = "none";
        for (let k = i + 1; k < bs.length; k++) { if (up ? bs[k][3] <= bot : bs[k][2] >= top) { fi = k; fill = "full"; break; } if (up ? bs[k][3] < top : bs[k][2] > bot) fill = "partial"; }
        rows.push([i, up ? "up" : "down", top, bot, fill, fi, fill === "full" ? null : top, fill === "full" ? null : bot]); }
      return { cols: ["i", "dir", "top", "bottom", "fill", "fill_i", "open_top", "open_bottom"], rows }; };
    const nonSmc = (h) => { const svg = h.slice(h.indexOf('<svg class="ta-k"'), h.indexOf("</svg>", h.indexOf('<svg class="ta-k"'))).replace(/<pattern[^>]*ote"[\s\S]*?<\/pattern>/g, "");   // 0.62～0.79 回檔區的斜線底紋＝SMC
      return [...svg.matchAll(/<(text|rect|line|circle|path|polyline|g|pattern)\b([^>]*)>([^<]*)/g)].filter((m) => !/smc/.test(m[2])).map((m) => m[1] + m[2] + "|" + m[3]); };
    let nCmp = 0, nGl = 0;
    for (const [c, tf, cuts] of [[F2330, "D", [0, 45, 90]], [FQQQ, "D", [0, 158, 240]], [FTW, "D", [0, 47]], [FNQ, "4H", [0, 322]]]) for (const cut of cuts) for (const scd of [null, "up", "dn"]) {
      const dd = mkD(c, cut, tf); dd.chart.overlays.gaps = gapsOf(c, cut);
      const s2 = P.smcOf(dd), ce = console.error; console.error = () => {};
      let off, on; try { off = renderToString(React.createElement(P.ChartArea, { d: dd, sc: scd, kkOn: true, smc: null })); on = renderToString(React.createElement(P.ChartArea, { d: dd, sc: scd, kkOn: true, smc: { det: s2.det, cats: P.SMC_CATS.map((x) => x[0]), ext: s2.ext } })); } finally { console.error = ce; }
      const a0 = nonSmc(off.replace(/<!-- -->/g, "")), a1 = nonSmc(on.replace(/<!-- -->/g, ""));
      const d0 = a0.filter((x, i) => x !== a1[i]);
      assert.ok(a0.length === a1.length && d0.length === 0, c.name + "@-" + cut + " " + tf + " 劇本" + scd + "：SMC 開關前後非 SMC 元素一樣（" + a0.length + " vs " + a1.length + "）" + d0.slice(0, 2).join(" ｜ "));
      assert.ok(/class="smc-t/.test(on), c.name + "@-" + cut + " 有 SMC 字");
      nCmp++; nGl += (off.match(/class="gl /g) || []).length;
    }
    assert.ok(nCmp >= 30 && nGl > 30, "比了 " + nCmp + " 組、缺字 " + nGl + " 個");
    const kcSrc = raw.slice(raw.indexOf("function KChart("), raw.indexOf("function ChartArea("));
    assert.ok(!/!free && smc/.test(kcSrc) && kcSrc.indexOf("for (const g of glAt)") < kcSrc.indexOf("for (const z of smMust) smPut(z, true)"), "關鍵K 字不因 SMC 改點；缺字重排在 SMC 字之前");
    const caSrc = raw.slice(raw.indexOf("function ChartArea("), raw.indexOf("function Legend("));
    // 12-05 主對話撤回：所有面板一致（12-03 兩格版面量上面那格），SMC 不另算；KChart 裡兩個排字根因（關鍵K 字照畫、缺字先排）保留
    assert.ok(!raw.includes("smcV") && caSrc.includes("setKw(kwMeasure(el, box, fs, kh))") && !caSrc.includes('el.closest(".ta-kreg") : pane') && /\[fs, !!scr, blk, kh,/.test(caSrc), "SMC 跟分析線圖等面板同一套 kw 算法（12-05 B2：一律照整欄 .ta-pane 算＝跟線圖同一個圖寬）");
    // 12-05 審查：「一半約」用原始值 (起點＋推進)/2、照面板位數四捨五入（不准先取整再補零）
    { const h = smcTx(F2330, 66); assert.ok(h.includes("假設推進到 2,645，一半約 2,413（示意）") && !h.includes("2,413.0"), "2330@-66 一半＝(2,180＋2,645)/2＝2,412.5，整數面板四捨五入成約 2,413（不補 .0）"); }
    assert.ok(smcTx(FNQ, 48).includes("假設推進到 28,840，一半約 27,420（示意）"), "NQ@-48 整數面板：27,419.75 四捨五入成約 27,420（不帶動整面板位數）");
    // 12-05 審查：小表分界跟劇本成立條件同一段推進（比起訖價，不比一半）→ 同一個字串；不同段不硬套
    { const h = smcTx(FTW, 1); assert.ok(h.includes("收盤跌回 50% 平衡價約 42,706 以下") && h.includes("溢價／折價分界 約 42,706 ") && !h.includes("42,705"), "TWII@-1 劇本跟小表同一個數、同一種寫法（約 42,706）"); }
    { const h = smcTx(F2330, 222); assert.ok(h.includes("溢價／折價分界 約 1,463 ") && h.includes("一半約 1,460（示意）"), "2330@-222 劇本那段（1,360～1,560）跟分界那段（1,375～1,550）不同：分界照自己的 1,462.5（約 1,463）"); }
    // 12-05 C5：出場＝這段推進的最低（高）點、極值在示意段 → 寫假設（實際 K 別處剛好同價也算示意，不能只比價位）；② 50% 平衡價兩端都是實際 K → 不寫示意
    { const F12 = FXS.find((x) => x.name === "NQ_4h_n12"), dd = mkD(F12, 454, "1H"), h = text(renderToString(React.createElement(P.SmcView, { d: dd, s: P.smcOf(dd), cats: [], onCat: () => {} })).replace(/<!-- -->/g, "")).replace(/ +/g, " ");
      assert.ok(h.includes("假設推進到 29,122，一半約 29,733（示意）") && h.includes("對面的流動性：最低價碰到下方流動性（這段推進的最低點）；假設推進到 29,122（示意）") && !h.includes("下方流動性 29,122"), "NQ 1H@-454 成立條件跟對面的流動性同一個示意價，兩行都寫假設"); }
    { const h = smcTx(F2330, 444); assert.ok(h.includes("最低價碰到下方流動性（這段推進的最低點）；假設推進到 960（示意）") && !h.includes("下方流動性 960"), "2330@-444 推進最低點 960 在示意段（實際 K 別處也有 960）"); }
    { const h = smcTx(F2330, 419); assert.ok(h.includes("收盤跌回 50% 平衡價 1,057.50 以下") && h.includes("下方流動性 955.00（外部低點）") && !h.includes("1,058.00") && !/1,057\.50?（示意）/.test(h), "2330@-419 50% 平衡價＝(1,160＋955)/2＝1,057.5（起訖原始值的一半照面板 2 位印，不是劇本庫先取整的 1,058 再補零），兩端都是實際 K，不寫示意"); }
    for (const [cut, v] of [[12, "704.96"], [23, "723.16"]]) { const h = smcTx(FQQQ, cut);   // 除不盡：(762.86＋647.05)/2＝704.955、(762.86＋683.45)/2＝723.155 → 四捨五入加「約」，小表分界同字（舊版劇本庫先取到 2 位、不加約）
      assert.ok(h.includes("收盤跌回 50% 平衡價約 " + v + " 以下") && h.includes("溢價／折價分界 約 " + v + " ") && !/平衡價 7\d\d\.\d\d 以下/.test(h), "QQQ@-" + cut + " 50% 平衡價約 " + v); }
    // 12-05 B2／B4：門檻補註三種句子（假的偵測結果直接餵 smcProtTxt）：劇本走法寫明是假設的走法、另外兩種不提根數
    { const dd = (prot, b0) => ({ state: { prot: prot == null ? null : { p: prot } }, breaks: { ext: b0 ? [b0] : [] } });
      assert.strictEqual(P.smcProtTxt(dd(105, { i: 330, swing_i: 300, type: "BOS", dir: "down", level: 90 }), 320, true, 105, 1, 1, " 105"), "（照這條劇本的走法，會先收盤跌破 90、結構往下延續一次，受保護的高點就換成 105）", "① 示意段裡往下延續一次（被跌破的低點是實際 K）");
      assert.strictEqual(P.smcProtTxt(dd(95, { i: 330, swing_i: 325, type: "BOS", dir: "up", level: 120 }), 320, true, 95, -1, 1, "這個價位"), "（照這條劇本的走法，會先收盤站上示意走法裡的一個高點、結構往上延續一次，受保護的低點就換成這個價位）", "① 空方鏡像、被站上的高點也是示意（不寫數字）");
      const t2 = P.smcProtTxt(dd(110, { i: 300, swing_i: 290, type: "BOS", dir: "down", level: 90 }), 320, true, 105, 1, 1, " 105");
      assert.strictEqual(t2, "（照這條劇本假設的走法，走到這一步受保護的高點會是 105）", "② 還沒發生、偵測的受保護點對不上");
      const t3 = P.smcProtTxt(dd(105, { i: 300, swing_i: 290, type: "BOS", dir: "down", level: 90 }), 320, false, 105, 1, 1, " 105");
      assert.strictEqual(t3, "（劇本只看近期走勢，近期的受保護高點是 105）", "③ 結構延續在實際 K 裡（不是劇本走法）＝近期走勢");
      assert.strictEqual(P.smcProtTxt(dd(null, null), 320, false, 95, -1, 1, " 95"), "（劇本只看近期走勢，近期的受保護低點是 95）", "③ 空方、已發生的步驟");
      assert.strictEqual(P.smcProtTxt(dd(105, { i: 330, swing_i: 300, type: "CHoCH", dir: "down", level: 90 }), 320, true, 105, 1, 1, " 105"), "（劇本只看近期走勢，近期的受保護高點是 105）", "示意段裡是結構轉空（不是延續）不套①");
      for (const t of [t2, t3]) assert.ok(!/\d+ 根|最近 \d|320/.test(t), "不提根數：" + t); }
    // 距離上限：三個週期一律 6 倍平均波動
    const scSrc = fs.readFileSync(path.join(ROOT, "lib", "ta-smc-scen.js"), "utf8");
    assert.ok(scSrc.includes('const FARTF = { "1H": 6, "4H": 6, D: 6 }'), "距離上限 6 倍平均波動");
    // 樣式：不加依螢幕寬度換版
    const css = fs.readFileSync(path.join(ROOT, "app", "ta", "ta.css"), "utf8");
    assert.ok(css.includes("svg.ta-k .smc-t{") && css.includes(".ta-smccats{") && css.includes(".ta-smcnote{") && !/@media[^{]*\{[^}]*smc/.test(css) && !css.includes(".ta-scm{"), "樣式");
  });
  await t("12-05 B1 全頁價位寫法：跟〔分析線圖〕〔SMC〕同一套（現價 ≥1000 寫整數、其他 2 位）；同一個價位全頁一種寫法；回測、選擇權、頁首、刻度、距離、量不動；B2 開面板 kw 不變", async () => {
    const raw = fs.readFileSync(path.join(ROOT, "app", "ta", "page.jsx"), "utf8");
    // 1. 規則＝lib fmtPx；ref＝最後一根已收完 K 的收盤（盤中未定那根不算）
    const f4 = P.pxBy(27119.25), f2 = P.pxBy(150.57);
    assert.deepStrictEqual([f4(27627.5), f4(26443.75), f4(999.996), f4(null), f4("x")], ["27,628", "26,444", "1,000", "—", "—"], "≥1000 寫整數");
    assert.deepStrictEqual([f2(123.4), f2(1234.5), f2(0)], ["123.40", "1,234.50", "0.00"], "＜1000 寫 2 位（看現價，不看這個數自己）");
    assert.strictEqual(P.pxRefOf({ bars_completed: 2, history: { c: [10, 1200.5, 900] }, chart: { bars: [] } }), 1200.5, "ref＝第 bars_completed 根的收盤（盤中未定那根不算）");
    assert.strictEqual(P.pxRefOf({ chart: { bars: [{ c: 5 }, { c: 6 }] } }), 6, "沒有 history 用 chart.bars");
    assert.deepStrictEqual([P.pxYue(f4)(27419.75), P.pxYue(f4)(27420), P.pxYue(f2)(652.125), P.pxYue(f2)(652.13)], ["約 27,420", "27,420", "約 652.13", "652.13"], "衍生的中點不是剛好＝四捨五入加「約」");
    // 2. lib 印好的字裡的價位：換寫法；出場1、SMA20、第 1 條、倍、ATR、根、%、日期時間不動
    const s0 = "收盤站上反彈頂 27,792.75 且量 ≥ 前 20 根均量 1.5 倍；出場1 之後收盤跌破 SMA20（進場那根 SMA20 27,628.49）；最低價觸及進場 − 5 ATR 26,436.5（回落底 24,976.5 太遠）；第 1 條交易均線（11-20 14:00，量 3.6 倍、實體 2.8 ATR）；停損 157.91（10.6%）比出場1 遠太多；最近 60 根";
    assert.strictEqual(P.pxTxt(s0, f4), "收盤站上反彈頂 27,793 且量 ≥ 前 20 根均量 1.5 倍；出場1 之後收盤跌破 SMA20（進場那根 SMA20 27,628）；最低價觸及進場 − 5 ATR 26,437（回落底 24,977 太遠）；第 1 條交易均線（11-20 14:00，量 3.6 倍、實體 2.8 ATR）；停損 158（10.6%）比出場1 遠太多；最近 60 根", "≥1000");
    assert.strictEqual(P.pxTxt("收盤站上反彈頂 152.3 且量 ≥ 前 20 根均量 1.5 倍；出場2 之後收盤跌破 SMA10；停損 148（3.1%）", f2), "收盤站上反彈頂 152.30 且量 ≥ 前 20 根均量 1.5 倍；出場2 之後收盤跌破 SMA10；停損 148.00（3.1%）", "＜1000");
    // 3. 同一個價位在撐壓表、③ 關鍵K、② 缺口、劇本（標籤浮框、點位表、條件字、由來）、止漲止跌、抵扣價全頁同一種寫法
    const strip = (h) => h.replace(/<!-- -->/g, "");
    for (const [ref, v, want, bad] of [[2300, 2350.5, "2,351", "2,350.5"], [150, 123.4, "123.40", "123.4<"]]) {
      const fp = P.pxBy(ref), lvR = { side: "R", lo: v, hi: v, cats: ["swing"], N: 0, conf: null, score: 2, dist: 1, distPct: 1, testing: false, star: false, src: [{ k: "high", t: "2026-12-01" }], last: 1 };
      const kk = { n: 2, t: ["2026-11-01", "2026-11-02"], H: [v, 1], L: [v - 10, 1], C: [1, 1], V: [1, 1], cur: [{ j: 0, rank: 1 }], ev: [] };
      const view = { a: 0, b: 2, from: "a", to: "b", kk, ref, gaps: [{ i: 0, date: "2026-11-01", dir: "up", bottom: v - 20, top: v, fill: "none", open_bottom: v - 20, open_top: v }], islands: [] };
      const plan = { kind: "entry", name: "進場", cond: "收盤站上反彈頂 " + v.toLocaleString("en-US", { maximumFractionDigits: 4 }), p: v, t: "", level: v };
      const scr = { lv: [{ k: "T", name: "反彈頂", p: v, why: "低點之後的最高點" }, { k: "ATR", name: "ATR20", p: 28.29, why: "近 20 根" }, { k: "V20", name: "前 20 根均量", p: 110872, why: "量" }] };
      const out = {
        sr: strip(renderToString(React.createElement(P.SrLevels, { an: { ok: true, tf: "D", t: "2026-12-03", tol: 1, atr: 2, px: ref }, rows: [lvR] }))),
        kk: strip(renderToString(React.createElement(P.KeyKList, { view }))),
        gap: strip(renderToString(React.createElement(P.Gaps || (() => null), { view }))),
        plan: strip(renderToString(React.createElement(P.ScPlan, { scr, cur: { plan: [plan] }, fp }))),
        tip: JSON.stringify(P.scInfo({ name: "x", dir: 1 }, plan, fp).rows),
        ks: JSON.stringify(P.ksInfo({ t: "2026-11-01", i: 0, si: 1, stage: "release", label: "x", type: "doji", hi: v, lo: v - 10 }, [{ t: "a" }, { t: "b" }], "D", 2, fp).rows),
      };
      for (const [k, h] of Object.entries(out)) if (k !== "gap" || P.Gaps) assert.ok(h.includes(want) && !h.includes(bad), k + " 要寫 " + want + "：" + h.slice(0, 600));
      assert.ok(out.plan.includes(">28.29<") && out.plan.includes(">110,872<"), "ATR20（距離）、前 20 根均量（量）照舊寫法：" + out.plan);
    }
    // 4. 實際資料整頁掃：NQ 4H（現價 ≥1000）劇本＋抵扣價推演＋關鍵K＋撐壓表＋分析線圖，千分位的價位一律沒有小數；同一份資料縮成百分之一（＜1000）一律 2 位
    const fx = JSON.parse(fs.readFileSync(path.join(ROOT, "tests", "ta_5stage_nq4h.json"), "utf8"));
    const dOf = (B) => { const n = B.length, col = (j) => B.map((x) => x[j]); return { tf: "4H", symbol: { yahoo: "NQ=F", code: "NQ1!", market: "fut", timezone: "America/New_York" }, bars_completed: n,
      history: { t: col(0), o: col(1), h: col(2), l: col(3), c: col(4), v: col(5) }, chart: { bars: B.slice(-120).map((x) => ({ t: x[0], o: x[1], h: x[2], l: x[3], c: x[4], v: x[5] })), overlays: { gaps: { cols: [], rows: [] }, islands: [] } } }; };
    const ce = console.error;
    const page = (B) => { const d = dOf(B), p = lib3.normParams({ ma: "sma", ma_n: [5, 10, 20] }).p, an = P.anOf(d, p); console.error = () => {};
      try { return [d, strip(renderToString(React.createElement(P.ChartArea, { d, p, srOn: false, kkOn: true, sc: "up", crOn: true, sr: an ? { rows: an.levels, tf: an.tf, t: an.t, px: an.px, cats: P.readSrCat() } : null })))
        + strip(renderToString(React.createElement(P.SrLevels, { an, rows: an.levels.slice(0, 8) }))) + strip(renderToString(React.createElement(P.AnView, { an, cats: ["swing", "vol", "gap", "test", "pat"] })))]; } finally { console.error = ce; } };
    const txt = (h) => h.replace(/<text class="ax"[^>]*>[^<]*<\/text>/g, " ").replace(/<[^>]+>/g, " ").replace(/&[a-z]+;/g, " ");   // 縱軸刻度不走這套
    const [d4, h4] = page(fx.bars), t4 = txt(h4.replace(/容差 [^）]*）/g, ""));
    const dec4 = [...t4.matchAll(/(?<![\d.,])\d{1,3}(?:,\d{3})+\.\d+/g)].map((m) => t4.slice(m.index - 12, m.index + m[0].length + 4));
    assert.ok(t4.includes("劇本") && h4.includes("data-crsum") && h4.includes("data-scplan") && dec4.length === 0, "≥1000 的價位沒有小數（" + P.pxRefOf(d4) + "）：" + JSON.stringify(dec4.slice(0, 8)));
    const SB = fx.bars.map(([t0, o, h, l, c, v]) => [t0, o / 100, h / 100, l / 100, c / 100, v]), lo = Math.min(...SB.map((x) => x[3])) * 0.8, hi = Math.max(...SB.map((x) => x[2])) * 1.2;
    const [, h2] = page(SB), t2 = txt(h2.replace(/容差 [^）]*）/g, ""));
    const bad2 = [...t2.matchAll(/(?<![\d.,:\-A-Za-z])\d[\d,]*(?:\.\d+)?(?![\d.,:\-]| ?(?:倍|%|根|天|ATR|點|x))/g)].filter((m) => { const v = +m[0].replace(/,/g, ""); return v >= lo && v <= hi && !/^\d[\d,]*\.\d\d$/.test(m[0]); }).map((m) => t2.slice(m.index - 12, m.index + m[0].length + 4));
    assert.ok(t2.includes("劇本") && bad2.length === 0, "＜1000 的價位一律 2 位小數：" + JSON.stringify(bad2.slice(0, 8)));
    // 5. 不走這套的：回測（圖上進出場字、持倉標籤、表）、選擇權、頁首報價、縱軸刻度、刺破點數、損益點數
    assert.ok(raw.includes('fpx(it.p)') && raw.includes('{fnum(p, hi - lo < 50 ? 1 : 0)}') && raw.includes('["刺破", fpx(q.pen) + " 點"'), "選擇權、刻度、距離照舊");
    // 5a. 回測價位、頁首報價（12-06 第 12 項）改走這套（舊斷言：圖上「多進 」fpx、持倉標籤 fpx、回測表 fnum、頁首 fnum 照舊——已改）
    assert.ok(raw.includes('(s === 1 ? "多進 " : "空進 ") + fp(t.entry)') && raw.includes('(stop ? "停損 " : "出 ") + fp(t.exit_px)') && raw.includes('fp(t.entry) + "→" + fp(t.exit_px)') && raw.includes('t: w + fp(v), col, nt: "", tip')
      && raw.includes("{pxBy(pxRefOf(d))(lastB && lastB.c)}") && raw.includes("{pxBy(pxRefOf(d))(unfB.c)}") && !raw.includes("{fnum(lastB && lastB.c)}") && !raw.includes("fnum(t.entry)") && !raw.includes("fnum(p.entry)"), "圖上進出場字、持倉標籤、頁首報價走全頁價位寫法");
    { const mkT = (ref, e, st, x, oe, os) => { const tr = [{ no: 1, k: 0, side: 1, entry_i: 0, exit_i: 1, entry_t: "11-01", exit_t: "11-02", entry: e, stop: st, exit_px: x, pct: 0.6, why: "exit", label: "出場線" }];
        return strip(renderToString(React.createElement(P.Trade, { d: { tf: "D", chart: { bars: [{ t: "a", o: ref, h: ref, l: ref, c: ref }] }, trade: { trades: tr, open: { side: 1, entry_t: "11-03", entry: oe, stop: os }, stats: lib3.statsOf(tr, "s", "e", 100) } } }))); };
      const h4 = mkT(27119.25, 27627.5, 27400.25, 27800.75, 27500.5, 27300.25), h2 = mkT(150.57, 152.3, 148, 160.5, 151, 147.25);
      assert.ok(["27,628", "27,400", "27,801 出場線", "27,501", "27,300"].every((x) => h4.includes(x)) && !/27627\.5|27800\.75|27500\.5/.test(h4), "回測表 ≥1000 整數千分位：" + h4.slice(0, 800));
      assert.ok(["152.30", "148.00", "160.50 出場線", "151.00", "147.25"].every((x) => h2.includes(x)), "回測表 ＜1000 兩位：" + h2.slice(0, 800)); }
    // 5b. 劇本損益點數（12-06 第 11 項）改走全頁價位寫法：現價 ≥1000 整數、其他 2 位；寫出來是 0 不帶正負號（舊：fpx 最多 2 位，27,119 那檔會寫 −312.25 點）
    const pr = (ref, pnl, pct) => JSON.stringify(P.scInfo({ name: "x", dir: 1 }, { kind: "stop", name: "停損", cond: "c", p: 1, pnl, pct }, P.pxBy(ref)).rows.find((x) => x[0] === "損益"));
    assert.strictEqual(pr(27119.25, -312.25, -1.2), JSON.stringify(["損益", "−312 點（−1.2%）"]), "≥1000 整數");
    assert.strictEqual(pr(150.57, 12.5, 8.3), JSON.stringify(["損益", "+12.50 點（+8.3%）"]), "＜1000 兩位");
    assert.strictEqual(pr(27119.25, 0.3, 0.001), JSON.stringify(["損益", "0 點（+0.0%）"]), "寫出來是 0 不帶正負號");
    assert.ok(!raw.includes("fpx(Math.abs(r.pnl))"), "劇本損益不再用 fpx");
    { const a0 = raw.indexOf("function smcProtTxt("), a1 = raw.indexOf("function SmcView(");   // SMC 面板的字由 smcPanel 整段改寫成面板位數（另有測試）
      let o = 0; const left = raw.split("\n").map((l) => { const z = [l, o]; o += l.length + 1; return z; }).filter(([l, o0]) => l.includes("fpx(") && !(o0 >= a0 && o0 < a1) && !l.startsWith("import "))
        .filter(([l]) => l.split("fpx(").slice(1).some((x) => !/^(?:q\.pen\)|Math\.abs\(r\.pnl\)\)|t\.entry\)|t\.exit_px\)|it\.p\)|v\), col|x\.p\) : fp\(x\.p\))/.test(x)));
      assert.ok(!raw.includes("pxFmt(") && left.length === 0, "顯示用的價位不再直接用 fpx／pxFmt（只剩回測、持倉、選擇權、刺破／損益點數、ATR20／均量）：" + left.map(([l]) => l.trim().slice(0, 120)).join(" ｜ ")); }
    // 6. B2：開面板（兩格）也照整欄 .ta-pane 的高算＝跟線圖同一個 kw（上面那格自己捲），全螢幕照舊
    const box = (top, extra = {}) => ({ getBoundingClientRect: () => ({ top }), scrollTop: 0, clientHeight: 600, ...extra });
    const sib = { className: "ta-navw", offsetHeight: 40, nextElementSibling: null };
    const mk = (sp, kTop, kScroll) => { const kreg = box(100, { scrollTop: kScroll }), pane = box(100, { classList: { contains: (c) => sp && c === "ta-sp" } });
      return [{ getBoundingClientRect: () => ({ top: kTop }), clientWidth: 1200, nextElementSibling: sib, closest: (q) => (q === ".ta-kreg" ? kreg : null) }, pane]; };
    const [elL, paneL] = mk(false, 160, 0), kwL = P.kwMeasure(elL, paneL, false, 526);
    for (const sc of [0, 37, 120]) { const [el, pane] = mk(true, 160 - sc, sc); assert.strictEqual(P.kwMeasure(el, pane, false, 526), kwL, "開面板（上面那格捲 " + sc + "）kw＝線圖 " + kwL); }
    assert.strictEqual(kwL, Math.min(1600, Math.max(1000, Math.round((526 * 1200) / (600 - 60 - 40 - 28)))), "kw＝KH×寬÷（欄高−上方−圖下−28）");
    assert.ok(kwL > 1000 && kwL < 1600, "假資料的 kw 不能卡在上下限（不然測不出差別）：" + kwL);
    const [elF, paneF] = mk(false, 160, 0); assert.strictEqual(P.kwMeasure(elF, paneF, true, 632), Math.max(1000, Math.round((632 * 1200) / (600 - 60 - 40 - 28))), "全螢幕照舊（kh、不封頂）");
  });
  console.log(fails ? "FAILED " + fails : "all passed");
  process.exit(fails ? 1 : 0);
})();
