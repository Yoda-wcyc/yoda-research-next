// /ta〔立刻更新〕伺服器端（2026-12-01 Yoda「技術分析 網站 一打開就要全部自動更新 還要新增一個[立刻更新]按鈕」）。跑法：node tests/ta_refresh.cjs（失敗 exit 1）
//  1. /api/ta-live fresh:true 跳過伺服器 15 分鐘快取；同一會員同一檔 60 秒內只真的打一次引擎（其餘回快取、cached:true）；全站同一檔同一週期 60 秒內抓過也回快取
//  3. fresh 打不到引擎：15 分鐘內有快取就退回（stale:true），查無代號照實回
//  2. 同一天同一檔重抓（含 fresh）不另扣每日額度；額度滿了，今天查過的那檔照樣能〔立刻更新〕，新的代號照擋
// 引擎（fetch）換成假的；名單／額度用 TA_MOCK_STORE（記憶體），不碰 Neon。頁面端守門在 tests/ta_client_regress.cjs。
const fs = require("fs"), path = require("path"), assert = require("assert"), Mod = require("module");
const ROOT = path.join(__dirname, "..");
process.env.JWT_SECRET = "test-secret-only";
process.env.TA_ENGINE_KEY = "test-engine-key";
process.env.TA_MOCK_STORE = "1"; delete process.env.VERCEL;
process.env.TA_MOCK_ACCESS = "M1:1,M2:1,M3:1";
const { transformSync } = require(path.join(ROOT, "node_modules", "next", "dist", "build", "swc"));
const opts = { jsc: { parser: { syntax: "ecmascript", jsx: false }, target: "es2020" }, module: { type: "commonjs" } };
const ld = (rel) => { const f = path.join(ROOT, "lib", rel), m = new Mod(f); m.filename = f; m.paths = Mod._nodeModulePaths(ROOT); m._compile(transformSync(fs.readFileSync(f, "utf8"), opts).code, f); require.cache[f] = m; m.loaded = true; return m.exports; };
const J = ld("jwt.js"), LV = ld("ta-live.js"), RT = ld("../app/api/ta-live/route.js");

let T = Date.UTC(2026, 11, 1, 4, 0);   // 台灣 12-01 中午（不跨日）
const realNow = Date.now;
Date.now = () => T;
let hits = [];
global.fetch = async (url) => {
  hits.push(String(url));
  const sym = decodeURIComponent(String(url).match(/symbol=([^&]+)/)[1]);
  return { status: 200, json: async () => ({ ok: true, symbol: { yahoo: sym === "2330" ? "2330.TW" : sym, code: sym }, fetched_at: Math.floor(T / 1000), chart: { bars: [] } }) };
};
const tok = (sub) => J.signJwt({ sub, wm: "W", iat: Math.floor(T / 1000), exp: Math.floor(T / 1000) + 3600, aud: "ta" }, process.env.JWT_SECRET);
const ask = async (sub, body) => { const r = await RT.POST(new Request("http://t/api/ta-live", { method: "POST", headers: { authorization: "Bearer " + tok(sub) }, body: JSON.stringify(body) })); return { status: r.status, j: await r.json() }; };

let fails = 0;
async function t(name, fn) { try { await fn(); console.log("ok  ", name); } catch (e) { fails++; console.log("FAIL", name, "→", e && e.message); } }

(async () => {
  await t("freshOk：同一會員同一檔 60 秒一次；別的會員／別檔各算各的", async () => {
    assert.strictEqual(LV.FRESH_MS, 60000);
    assert.strictEqual(LV.freshOk("u", "AAA", 1000), true);
    assert.strictEqual(LV.freshOk("u", "AAA", 60999), false);
    assert.strictEqual(LV.freshOk("u", "AAA", 61000), true);
    assert.strictEqual(LV.freshOk("v", "AAA", 61001), true);
    assert.strictEqual(LV.freshOk("u", "BBB", 61001), true);
  });

  await t("fresh:true 跳過 15 分鐘快取；60 秒內再按回快取（cached:true、不打引擎）；過 60 秒再放行；同日同檔都不另扣額度", async () => {
    hits = [];
    let r = await ask("M1", { symbol: "2330", tf: "D" });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.j.quota.used, 1); assert.strictEqual(hits.length, 1); assert.strictEqual(r.j.cached, false);
    r = await ask("M1", { symbol: "2330", tf: "D" });
    assert.strictEqual(hits.length, 1, "一般重抓：吃伺服器快取"); assert.strictEqual(r.j.cached, true); assert.strictEqual(r.j.quota.used, 1);
    T += 5000;
    r = await ask("M1", { symbol: "2330", tf: "D", fresh: true });
    assert.strictEqual(hits.length, 1, "伺服器 60 秒內才抓過：照回快取"); assert.strictEqual(r.j.cached, true);
    T += 60000;
    r = await ask("M1", { symbol: "2330", tf: "D", fresh: true });
    assert.strictEqual(hits.length, 2, "立刻更新：真的打引擎"); assert.strictEqual(r.j.cached, false); assert.strictEqual(r.j.quota.used, 1, "同日同檔不另扣");
    assert.strictEqual(r.j.data.fetched_at, Math.floor(T / 1000));
    T += 10000;
    r = await ask("M1", { symbol: "2330", tf: "D", fresh: true });
    assert.strictEqual(hits.length, 2, "60 秒內連按：不打引擎"); assert.strictEqual(r.j.ok, true); assert.strictEqual(r.j.cached, true); assert.strictEqual(r.j.quota.used, 1);
    r = await ask("M1", { symbol: "2330.TW", tf: "D", fresh: true });
    assert.strictEqual(hits.length, 2, "2330.TW＝同一檔，一樣節流"); assert.strictEqual(r.j.quota.used, 1);
    r = await ask("M2", { symbol: "2330", tf: "D", fresh: true });
    assert.strictEqual(hits.length, 2, "別的會員 60 秒內也按：全站同一檔同一週期 60 秒內抓過就回快取"); assert.strictEqual(r.j.cached, true); assert.strictEqual(r.j.quota.used, 1);
    T += 60000;
    r = await ask("M1", { symbol: "2330", tf: "D", fresh: true });
    assert.strictEqual(hits.length, 3, "過 60 秒再放行一次"); assert.strictEqual(r.j.quota.used, 1, "一整天重抓同一檔都只算 1 檔");
    r = await ask("M1", { symbol: "2330", tf: "D", fresh: "yes" });
    assert.strictEqual(hits.length, 3, "fresh 只認 true"); assert.strictEqual(r.j.cached, true);
  });

  await t("額度滿 30 檔：今天查過的那檔照樣能立刻更新（不扣、不擋），新的代號照擋 429", async () => {
    const st = await LV.store(), day = LV.todayTaipei();
    for (let i = 0; i < 29; i++) await st.add("M3", day, "X" + i);
    await st.add("M3", day, "NVDA");
    hits = [];
    let r = await ask("M3", { symbol: "NVDA", tf: "1H", fresh: true });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.j.quota.used, 30); assert.strictEqual(r.j.quota.left, 0); assert.strictEqual(hits.length, 1);
    r = await ask("M3", { symbol: "AAPL", tf: "D", fresh: true });
    assert.strictEqual(r.status, 429); assert.strictEqual(r.j.reason, "quota-exceeded"); assert.strictEqual(hits.length, 1, "被擋的不打引擎");
  });

  await t("立刻更新打不到引擎：15 分鐘內有快取就退回快取（stale:true）；查無代號照實回；沒快取照回 502", async () => {
    hits = [];
    let r = await ask("M2", { symbol: "MSFT", tf: "D" });
    assert.strictEqual(r.status, 200); assert.strictEqual(hits.length, 1);
    const ok = global.fetch;
    T += 61000;
    global.fetch = async (url) => { hits.push(String(url)); throw new Error("timeout"); };
    r = await ask("M2", { symbol: "MSFT", tf: "D", fresh: true });
    assert.strictEqual(r.status, 200); assert.strictEqual(r.j.cached, true); assert.strictEqual(r.j.stale, true); assert.strictEqual(hits.length, 2, "有真的試打引擎");
    r = await ask("M2", { symbol: "AMZN", tf: "D", fresh: true });
    assert.strictEqual(r.status, 502, "沒快取：照實回失敗");
    T += 61000;
    global.fetch = async (url) => { hits.push(String(url)); return { status: 404, json: async () => ({ ok: false, error: { code: "not_found", message: "查無" } }) }; };
    r = await ask("M2", { symbol: "MSFT", tf: "D", fresh: true });
    assert.strictEqual(r.status, 404, "引擎說查無：不退回快取");
    global.fetch = ok;
  });

  Date.now = realNow;
  console.log(fails ? "\n" + fails + " FAIL" : "\nall ok");
  process.exit(fails ? 1 : 0);
})();
