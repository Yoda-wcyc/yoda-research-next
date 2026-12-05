// 讀者閱讀停留時間（2026-12-06）。跑法：node tests/dwell.cjs（失敗 exit 1）
//  1. taipeiDay：跨日邊界（UTC 16:00 ＝台北隔天 00:00）、月底跨月、沒傳參數
//  2. 專用票 dwellToken：aud:'dwell'＋rid＋12 小時（不超過登入票到期）；報告式驗票（不帶 allowAud）拒收它＝外流也開不了報告
//  3. /api/dwell 只收 aud:'dwell'：沒票、一般登入票（無 aud）、aud:'ta' 長效票、簽錯、過期、缺 rid／sub 一律 401
//  4. 參數把關：body 不是 JSON、seconds 非整數／負／0／超 7200 一律擋在進 DB 之前（超限是拒絕整筆，不是夾到上限）
//  5. 寫入（lib/db 換成會錄下 SQL 的假 sql）：day＝台北日、member_id＝票的 sub、report_id＝票的 rid
//     （body 塞別的 reportId 不影響）、ON CONFLICT 是加總不是覆蓋、主鍵 (day, member_id, report_id)
//  6. 偵測腳本：絕對網址、body 只有 {t, seconds}、</script> 跳脫、15 秒門檻／可見才累加／三個送出時機、插在最後一個 </body> 前
//  7. /api/report：只有驗票成功才注入、烤進去的是專用票不是登入票、浮水印與 ta-pick 兩行一字未改
const fs = require("fs"), path = require("path"), assert = require("assert"), Mod = require("module");
const ROOT = path.join(__dirname, "..");
process.env.JWT_SECRET = "test-secret-only";
const { transformSync } = require(path.join(ROOT, "node_modules", "next", "dist", "build", "swc"));
const opts = { jsc: { parser: { syntax: "ecmascript", jsx: false }, target: "es2020" }, module: { type: "commonjs" } };
const ld = (rel) => { const f = path.join(ROOT, rel); if (require.cache[f]) return require.cache[f].exports; const m = new Mod(f); m.filename = f; m.paths = Mod._nodeModulePaths(ROOT); m._compile(transformSync(fs.readFileSync(f, "utf8"), opts).code, f); require.cache[f] = m; m.loaded = true; return m.exports; };
const src = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

// lib/db.js 換成假的：真的那支在模組層就 neon(DATABASE_URL)，本機沒 URL 會丟；換掉還能逐句檢查寫了什麼 SQL
const calls = [];
const fakeDb = path.join(ROOT, "lib", "db.js");
{ const m = new Mod(fakeDb); m.filename = fakeDb; m.exports = { sql: (strs, ...vals) => { calls.push({ q: strs.join("?").replace(/\s+/g, " ").trim(), vals }); return Promise.resolve([]); } }; m.loaded = true; require.cache[fakeDb] = m; }

const JW = ld("lib/jwt.js"); ld("lib/cors.js");
const D = ld("lib/dwell.js"), RT = ld("app/api/dwell/route.js");
let fails = 0;
async function t(name, fn) { try { await fn(); console.log("ok  ", name); } catch (e) { fails++; console.log("FAIL", name, "→", e && e.message); } }
const S = process.env.JWT_SECRET, now = () => Math.floor(Date.now() / 1000);
const login = (sub) => ({ sub: sub || "__TEST__", wm: "W", iat: now(), exp: now() + 12 * 3600 });
const dtok = (rid, sub) => D.dwellToken(login(sub), rid || "付費_測試_20261206", S);
// sendBeacon 一樣送 text/plain，故這裡刻意不帶 application/json
const post = async (obj, raw) => {
  const r = await RT.POST(new Request("http://t/api/dwell", { method: "POST", headers: { "content-type": "text/plain" }, body: raw === undefined ? JSON.stringify(obj) : raw }));
  return { status: r.status, j: await r.json() };
};

(async () => {
  await t("taipeiDay：UTC 16:00 ＝台北隔天；15:59 還是當天；跨月；沒傳參數＝現在", () => {
    assert.strictEqual(D.taipeiDay(Date.parse("2026-12-06T16:00:00Z")), "2026-12-07");
    assert.strictEqual(D.taipeiDay(Date.parse("2026-12-06T15:59:59Z")), "2026-12-06");
    assert.strictEqual(D.taipeiDay(Date.parse("2026-12-06T00:00:00Z")), "2026-12-06");
    assert.strictEqual(D.taipeiDay(Date.parse("2026-11-30T16:00:00Z")), "2026-12-01");
    assert.strictEqual(D.taipeiDay(Date.parse("2026-12-31T16:00:00Z")), "2027-01-01");
    assert.strictEqual(D.taipeiDay(), new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10));
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(D.taipeiDay()));
  });

  await t("專用票：aud:'dwell'＋sub＋rid、12 小時、不超過登入票到期；報告式驗票拒收它（外流也開不了報告）", () => {
    const p = JSON.parse(Buffer.from(dtok("付費_綜合_20261206", "M7").split(".")[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    assert.strictEqual(p.aud, "dwell"); assert.strictEqual(p.sub, "M7"); assert.strictEqual(p.rid, "付費_綜合_20261206");
    assert.ok(p.exp - p.iat <= 12 * 3600 && p.exp - p.iat > 12 * 3600 - 5, "12 小時");
    assert.ok(!("wm" in p), "浮水印字串不必跟著進正文");
    // 登入票只剩 1 小時 → 專用票跟著 1 小時，不會比登入票活更久
    const short = D.dwellToken({ sub: "M7", exp: now() + 3600 }, "r", S);
    const sp = JSON.parse(Buffer.from(short.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    assert.ok(sp.exp - sp.iat <= 3600 + 1, "被登入票到期截短");
    // 關鍵：這張票在報告／報告清單的驗法下無效（lib/jwt.js 預設拒收帶 aud 的票）
    assert.strictEqual(JW.verifyJwt(dtok(), S), null);
    assert.strictEqual(JW.verifyJwt(dtok(), S, {}), null);
    assert.strictEqual(JW.verifyJwt(dtok(), S, { allowAud: "ta" }), null);
    assert.strictEqual(JW.verifyJwt(dtok(), S, { allowAud: "dwell" }).rid, "付費_測試_20261206");
  });

  await t("/api/dwell 只收專用票：一般登入票（無 aud）、aud:'ta' 票、沒票、簽錯、過期、缺 rid／sub → 401", async () => {
    const bad = [
      { seconds: 15 },                                                                      // 沒票
      { t: JW.signJwt(login(), S), seconds: 15 },                                           // 一般登入票（無 aud）
      { t: JW.signJwt({ ...login(), aud: "ta" }, S), seconds: 15 },                         // /ta 長效票
      { t: JW.signJwt({ ...login(), aud: "DWELL" }, S), seconds: 15 },                      // aud 大小寫不同＝不是它
      { t: dtok() + "x", seconds: 15 },                                                     // 簽章被動過
      { t: D.dwellToken({ sub: "A", exp: now() + 12 * 3600 }, "r", "other-secret"), seconds: 15 },  // 別的 secret 簽的
      { t: JW.signJwt({ sub: "A", rid: "r", aud: "dwell", exp: now() - 1 }, S), seconds: 15 },      // 過期
      { t: JW.signJwt({ sub: "A", aud: "dwell", exp: now() + 3600 }, S), seconds: 15 },             // 缺 rid
      { t: JW.signJwt({ rid: "r", aud: "dwell", exp: now() + 3600 }, S), seconds: 15 },             // 缺 sub
      { token: dtok(), seconds: 15 },                                                       // 票放錯欄位（舊 body 形狀）
    ];
    const before = calls.length;
    for (const p of bad) {
      const { status, j } = await post(p);
      assert.strictEqual(status, 401, JSON.stringify(p).slice(0, 70));
      assert.strictEqual(j.error, "need-login", JSON.stringify(p).slice(0, 70));
    }
    assert.strictEqual(calls.length, before, "驗不過不可以碰 DB（不記匿名列）");
  });

  await t("body 不是 JSON／不是物件 → 400 bad-body（sendBeacon 的 text/plain 也要能 parse）", async () => {
    for (const raw of ["", "not-json", "null", '"x"', "123"]) {
      const { status, j } = await post(null, raw);
      assert.strictEqual(status, 400, raw); assert.strictEqual(j.error, "bad-body", raw);
    }
  });

  await t("seconds：負／0／NaN／小數／字串／null／超 7200 → 400 bad-seconds（超限是拒絕，不是夾到上限）", async () => {
    const before = calls.length;
    for (const seconds of [-1, -7200, 0, NaN, 1.5, 14.9, "15", null, undefined, true, 7201, 86400, Infinity, 1e9]) {
      const { status, j } = await post({ t: dtok(), seconds });
      assert.strictEqual(status, 400, String(seconds)); assert.strictEqual(j.error, "bad-seconds", String(seconds));
    }
    assert.strictEqual(calls.length, before, "非法秒數不可以碰 DB");
    assert.strictEqual(D.MAX_SECONDS, 7200);
    for (const seconds of [1, 15, 300, 7200]) {
      const { status, j } = await post({ t: dtok(), seconds });
      assert.strictEqual(status, 200, String(seconds)); assert.deepStrictEqual(j, { ok: true }, "成功只回 ok，不回讀者資料");
    }
  });

  await t("寫入：day＝台北日、member_id＝票的 sub、report_id＝票的 rid（body 的 reportId 完全不影響）", async () => {
    calls.length = 0;
    const { status, j } = await post({ t: dtok("付費_台股_20261206", "M42"), reportId: "付費_別人的報告_20260101", seconds: 300 });
    assert.strictEqual(status, 200); assert.deepStrictEqual(j, { ok: true });
    const ins = calls.find((c) => /INSERT INTO reader_dwell/.test(c.q));
    assert.ok(ins, "有 INSERT");
    assert.deepStrictEqual(ins.vals, [D.taipeiDay(), "M42", "付費_台股_20261206", 300]);
    assert.ok(!JSON.stringify(calls).includes("別人的報告"), "body 的 reportId 不可能進 DB");
    assert.ok(!/body\.reportId/.test(src("app/api/dwell/route.js")), "原始碼不再讀 body.reportId");
  });

  await t("寫入是累加不是覆蓋；建表主鍵 (day, member_id, report_id)；旗標只建一次但失敗會重試", async () => {
    calls.length = 0;
    await post({ t: dtok(), seconds: 15 });
    await post({ t: dtok(), seconds: 15 });
    const ins = calls.filter((c) => /INSERT INTO reader_dwell/.test(c.q));
    assert.strictEqual(ins.length, 2, "兩次回報兩次 INSERT");
    assert.ok(/ON CONFLICT \(day, member_id, report_id\) DO UPDATE SET seconds = reader_dwell\.seconds \+ EXCLUDED\.seconds/.test(ins[0].q), "累加");
    assert.ok(!/DO UPDATE SET seconds = EXCLUDED\.seconds/.test(ins[0].q), "不可覆蓋");
    assert.strictEqual(calls.filter((c) => /CREATE TABLE IF NOT EXISTS reader_dwell/.test(c.q)).length, 0, "同一冷啟動只建一次（前面已建過）");
    const s = src("app/api/dwell/route.js").replace(/\s+/g, " ");
    assert.ok(/CREATE TABLE IF NOT EXISTS reader_dwell \( day date NOT NULL/.test(s) && /PRIMARY KEY \(day, member_id, report_id\)/.test(s), "建表");
    assert.ok(/tableReady = null; throw e/.test(s), "建表失敗要清旗標讓下次重試");
  });

  await t("偵測腳本：絕對網址、body 只有 {t, seconds}、15 秒門檻、可見才累加、三個送出時機", () => {
    const js = D.dwellScript({ origin: "https://api.example.com", token: "TOK" });
    assert.ok(js.startsWith("<script>") && js.endsWith("</script>"));
    assert.ok(js.includes('"https://api.example.com/api/dwell"'), "絕對網址");
    assert.ok(!/U="\/api\/dwell"/.test(js), "不可是相對路徑");
    assert.ok(D.dwellScript({ origin: "https://a.b/", token: "t" }).includes('"https://a.b/api/dwell"'), "結尾斜線");
    assert.ok(/navigator\.sendBeacon\(U,JSON\.stringify\(\{t:T,seconds:n\}\)\)/.test(js), "body 只有 {t, seconds}");
    assert.ok(!/reportId/.test(js), "腳本不帶 reportId");
    assert.ok(/acc<15/.test(js), "不足 15 秒不送");
    assert.ok(/visibilityState==='visible'\)acc\+=15\},15000\)/.test(js), "15 秒一格、可見才累加");
    assert.ok(/setInterval\(send,300000\)/.test(js), "5 分鐘主動送");
    assert.ok(/visibilitychange/.test(js) && /pagehide/.test(js), "兩個送出時機");
    assert.ok(/var n=acc;acc=0/.test(js), "送完歸零");
  });

  await t("跳脫：票裡含 </script> 或引號不會切斷腳本", () => {
    const evil = '</script><img src=x onerror=alert(1)>';
    const js = D.dwellScript({ origin: "https://a.b", token: evil });
    assert.ok(!/<\/script>/i.test(js.slice(0, -9)), "正文裡不得出現 </script>");
    assert.ok(js.includes("\\u003c/script>"), "< 換成 \\u003c（> 不必換）");
    assert.strictEqual(js.match(/<script>/g).length, 1);
    assert.strictEqual((js.match(/<\/script>/g) || []).length, 1);
    const m = js.match(/T=("(?:[^"\\]|\\.)*")/);
    assert.strictEqual(JSON.parse(m[1]), evil, "跳脫後仍還原成原字串");
  });

  await t("注入位置：插在最後一個 </body> 前；沒有 </body> 就接在最後", () => {
    const o = { origin: "https://a.b", token: "t" };
    const js = D.dwellScript(o);
    const h = "<html><body><p>x</p><pre>&lt;/body&gt;</pre></body></html>";
    assert.strictEqual(D.injectDwell(h, o), "<html><body><p>x</p><pre>&lt;/body&gt;</pre>" + js + "</body></html>");
    assert.strictEqual(D.injectDwell("<body>a</body><body>b</body>", o), "<body>a</body><body>b" + js + "</body>");
    assert.strictEqual(D.injectDwell("<p>no body tag</p>", o), "<p>no body tag</p>" + js);
  });

  await t("/api/report：只有驗票成功才注入、烤的是專用票不是登入票、浮水印與 ta-pick 兩行一字未改", () => {
    const s = src("app/api/report/route.js");
    assert.ok(s.includes("const t = dwellToken(payload, reportId, process.env.JWT_SECRET || '');"), "簽專用票");
    assert.ok(s.includes("html = injectDwell(html, { origin: new URL(req.url).origin, token: t });"), "注入用專用票");
    assert.ok(!/injectDwell\([^)]*body\.token/.test(s), "登入票不可進正文");
    assert.ok(/if \(payload\) \{/.test(s), "只在驗票成功時注入");
    assert.ok(!/isFree[^\n]*injectDwell/.test(s), "免費通道不注入");
    assert.ok(s.includes("html = html.split('{{WATERMARK}}').join(wm);"), "浮水印那行原封不動");
    assert.ok(s.includes("html = html.replace(/<script\\b[^>]*ta-pick\\.js[^>]*>\\s*<\\/script>/gi, '');"), "ta-pick 那行原封不動");
    assert.ok(s.indexOf("injectDwell(html,") > s.indexOf("ta-pick"), "注入排在浮水印與 ta-pick 之後");
    assert.ok(s.includes("verifyJwt(body.token, process.env.JWT_SECRET || '')") && !s.includes("allowAud"), "驗票方式沒變");
  });

  await t("/api/dwell-stats：ADMIN_KEY 把關、排除 __TEST__ 是預設、不回 email", async () => {
    const s = src("app/api/dwell-stats/route.js");
    assert.ok(s.includes("body.key !== process.env.ADMIN_KEY"), "ADMIN_KEY");
    assert.ok(/includeTest === true/.test(s) && /member_id <> '__TEST__'/.test(s), "預設排除測試列");
    const ST = ld("app/api/dwell-stats/route.js");
    const r = await ST.POST(new Request("http://t/api/dwell-stats", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: "wrong" }) }));
    assert.strictEqual(r.status, 403);
  });

  console.log(fails ? "\n" + fails + " FAILED" : "\nall ok");
  process.exit(fails ? 1 : 0);
})();
