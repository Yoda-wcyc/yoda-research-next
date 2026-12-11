// 會員自助換卡（2026-12-11）。跑法：node tests/card_change.cjs（失敗 exit 1；不連網：GAS／Neon 都是假的）
//  1. lib/card-change：到期日規則（到期前／逾期／當天／月底 1-31）、價格（創始／退訂者／一般／方案空白）、資格、回拋記號
//  2. /api/card-change：沒密碼／密碼錯 → 401；GAS 查不動 → 503；非 active／PayPal／查無單號 → 403；
//     quote 價格與新到期日；go 建單帶 CC 記號＋舊單號、CheckMacValue 對得上、金額＝方案價
//  3. /api/ecpay-notify：換卡新單首期才把舊單號交給 GAS；續扣、一般訂單、失敗通知都不帶
const fs = require("fs"), path = require("path"), assert = require("assert"), Mod = require("module");
const ROOT = path.join(__dirname, "..");
Object.assign(process.env, {
  SALT: "salt", GAS_URL: "https://gas.test/exec", GAS_SHARED_SECRET: "shh",
  ECPAY_MERCHANT_ID: "3002607", ECPAY_HASHKEY: "pwFHCqoQZGmho4w6", ECPAY_HASHIV: "EkRm7iFT261dpevs", ECPAY_ENV: "stage",
});
const { transformSync } = require(path.join(ROOT, "node_modules", "next", "dist", "build", "swc"));
const opts = { jsc: { parser: { syntax: "ecmascript", jsx: false }, target: "es2020" }, module: { type: "commonjs" } };
const ld = (rel) => { const f = path.join(ROOT, rel); if (require.cache[f]) return require.cache[f].exports; const m = new Mod(f); m.filename = f; m.paths = Mod._nodeModulePaths(ROOT); m._compile(transformSync(fs.readFileSync(f, "utf8"), opts).code, f); require.cache[f] = m; m.loaded = true; return m.exports; };

// 假 Neon：members 查詢回 neonRow；其餘（ecpay_notify_log 寫入）回空
let neonRow = null;
const fakeDb = path.join(ROOT, "lib", "db.js");
{ const m = new Mod(fakeDb); m.filename = fakeDb; m.exports = { sql: (strs) => Promise.resolve(/FROM members/.test(strs.join("?")) && neonRow ? [neonRow] : []) }; m.loaded = true; require.cache[fakeDb] = m; }
for (const f of ["lib/pricing.js", "lib/jwt.js", "lib/cors.js", "lib/ecpay.js", "lib/auth.js"]) ld(f);
const DB = ld("lib/db.js");
Object.assign(DB, { logEcpayNotify: async () => 1, updateEcpayNotifyResult: async () => {}, upsertMember: async () => {} });
const CC = ld("lib/card-change.js"), EC = ld("lib/ecpay.js"), AU = ld("lib/auth.js");
const RT = ld("app/api/card-change/route.js"), NT = ld("app/api/ecpay-notify/route.js");

// 假 GAS：依 action 回應；記下每次呼叫
let gasCalls = [], gate = null, dashAuth = false, gasDown = false;
global.fetch = async (url, o) => {
  const b = JSON.parse(o.body);
  gasCalls.push(b);
  if (gasDown) throw new Error("down");
  if (b.action === "memberGateInfo") return Response.json(gate);
  if (b.action === "memberDashboard") return Response.json({ ok: true, auth: dashAuth });
  if (b.action === "markPaid") return Response.json({ ok: true, matched: true });
  return Response.json({ ok: true, member: null });
};
const G = (o) => Object.assign({ ok: true, email: "a@x.com", status: "active", ex_founding: "", plan: "創始", tradeNo: "YROLD1", payMethod: "ecpay", next_charge_date: "2026-12-20" }, o || {});
const call = async (body) => { const r = await RT.POST(new Request("http://t/api/card-change", { method: "POST", body: JSON.stringify(body) })); return { status: r.status, j: await r.json() }; };

let fails = 0;
async function t(name, fn) { try { await fn(); console.log("ok  ", name); } catch (e) { fails++; console.log("FAIL", name, "→", e && e.message); } }
const today = CC.todayTaipei();

(async () => {
  await t("newDueDate：到期前接在原到期日後、逾期／當天從今天起算、月底收斂", () => {
    assert.strictEqual(CC.newDueDate("2026-12-20", "2026-12-11"), "2027-01-20");
    assert.strictEqual(CC.newDueDate("2026-12-05", "2026-12-11"), "2027-01-11");
    assert.strictEqual(CC.newDueDate("2026-12-11", "2026-12-11"), "2027-01-11");
    assert.strictEqual(CC.newDueDate("2027-01-31", "2027-01-20"), "2027-02-28");
    assert.strictEqual(CC.newDueDate("2027-01-10", "2027-01-31"), "2027-02-28");
    assert.strictEqual(CC.newDueDate("2028-01-31 00:00:00", "2028-01-02"), "2028-02-29");
    assert.strictEqual(CC.newDueDate("", "2026-12-11"), "2027-01-11");
  });
  await t("addMonthsStr 與 GAS 同算法（月底收斂）", () => {
    assert.strictEqual(CC.addMonthsStr("2026-03-31", 1), "2026-04-30");
    assert.strictEqual(CC.addMonthsStr("2026-12-31", 2), "2027-02-28");
    assert.strictEqual(CC.addMonthsStr("bad", 1), "");
  });
  await t("價格：創始且沒退訂 459（保留）；退訂過／一般／方案空白 589", () => {
    assert.deepStrictEqual([CC.cardChangePlan(G()).price, CC.cardChangePlan(G()).founding, CC.cardChangePlan(G()).label], [459, true, "創始會員 459 元／月（保留）"]);
    assert.strictEqual(CC.cardChangePlan(G({ ex_founding: "Y" })).price, 589);
    assert.strictEqual(CC.cardChangePlan(G({ plan: "一般" })).price, 589);
    assert.strictEqual(CC.cardChangePlan(G({ plan: "" })).price, 589);
    // plan 空白：看最近一筆綠界金額
    assert.strictEqual(CC.cardChangePlan(G({ plan: "", lastAmount: 459 })).price, 459);
    assert.strictEqual(CC.cardChangePlan(G({ plan: "", lastAmount: "459" })).price, 459);
    assert.strictEqual(CC.cardChangePlan(G({ plan: "", lastAmount: 459 })).founding, true);
    assert.strictEqual(CC.cardChangePlan(G({ plan: "", lastAmount: 589 })).price, 589);
    assert.strictEqual(CC.cardChangePlan(G({ plan: "", lastAmount: null })).price, 589);
    assert.strictEqual(CC.cardChangePlan(G({ plan: "", lastAmount: 459, ex_founding: "Y" })).price, 589);
    // plan 有值時 lastAmount 不影響
    assert.strictEqual(CC.cardChangePlan(G({ plan: "一般", lastAmount: 459 })).price, 589);
    assert.strictEqual(CC.cardChangePlan(G({ plan: "內部", lastAmount: 459 })).price, 589);
    assert.strictEqual(CC.cardChangePlan(G({ plan: "創始", lastAmount: 589 })).price, 459);
    assert.strictEqual(CC.cardChangePlan(G({ plan: "一般" })).label, "一般方案 589 元／月");
    assert.strictEqual(CC.cardChangePlan(G()).tradeDesc, "Yoda Research 創始會員換卡");
  });
  await t("資格：只有 active＋綠界＋有單號", () => {
    assert.strictEqual(CC.cardChangeBlock(G()), "");
    assert.ok(CC.cardChangeBlock(G({ status: "cancelled" })));
    assert.ok(CC.cardChangeBlock(G({ payMethod: "paypal" })));
    assert.ok(CC.cardChangeBlock(G({ tradeNo: "" })));
    assert.ok(CC.cardChangeBlock(G({ tradeNo: "X'; drop" })));
  });
  await t("回拋記號：只有 CC 首期回舊單號", () => {
    assert.strictEqual(CC.cardChangeOldOf({ CustomField3: "CC", CustomField4: "YROLD1", MerchantTradeNo: "YRNEW1", TotalSuccessTimes: "1" }), "YROLD1");
    assert.strictEqual(CC.cardChangeOldOf({ CustomField3: "CC", CustomField4: "YROLD1", MerchantTradeNo: "YRNEW1" }), "YROLD1");
    assert.strictEqual(CC.cardChangeOldOf({ CustomField3: "CC", CustomField4: "YROLD1", MerchantTradeNo: "YRNEW1", TotalSuccessTimes: "2" }), "");
    assert.strictEqual(CC.cardChangeOldOf({ CustomField4: "YROLD1", MerchantTradeNo: "YRNEW1" }), "");
    assert.strictEqual(CC.cardChangeOldOf({ CustomField3: "CC", CustomField4: "YRNEW1", MerchantTradeNo: "YRNEW1" }), "");
  });

  // ── route ──
  const PW = "abc123";
  neonRow = { email: "a@x.com", password_hash: AU.hashPw(PW) };
  await t("沒帶密碼 → 401、不打 GAS", async () => {
    gasCalls = []; const r = await call({ email: "a@x.com", mode: "quote" });
    assert.strictEqual(r.status, 401); assert.strictEqual(gasCalls.length, 0);
  });
  await t("★只給 email（不給密碼）拿不到任何東西", async () => {
    const r = await call({ email: "a@x.com", password: "", mode: "go" });
    assert.strictEqual(r.status, 401); assert.strictEqual(r.j.fields, undefined);
  });
  await t("密碼錯（Neon 不符、GAS 也說不對）→ 401、不查名冊", async () => {
    gasCalls = []; dashAuth = false;
    const r = await call({ email: "a@x.com", password: "wrong", mode: "quote" });
    assert.strictEqual(r.status, 401);
    assert.deepStrictEqual(gasCalls.map((c) => c.action), ["memberDashboard"]);
  });
  await t("Neon 鏡像過舊但 GAS 認密碼 → 放行", async () => {
    gate = G(); dashAuth = true;
    const r = await call({ email: "a@x.com", password: "newpw", mode: "quote" });
    assert.strictEqual(r.status, 200); dashAuth = false;
  });
  await t("quote：創始 459、新到期日＝max(原到期日, 今天)+1 月、查名冊帶 withCard＋密鑰", async () => {
    gasCalls = []; gate = G({ next_charge_date: "2999-01-15" });
    const r = await call({ email: "a@x.com", password: PW, mode: "quote" });
    assert.deepStrictEqual([r.status, r.j.ok, r.j.price, r.j.newDue, r.j.today], [200, true, 459, "2999-02-15", today]);
    assert.deepStrictEqual([gasCalls[0].action, gasCalls[0].withCard, gasCalls[0].secret], ["memberGateInfo", true, "shh"]);
    assert.strictEqual(r.j.fields, undefined);
    gate = G({ next_charge_date: "2000-01-01" });
    assert.strictEqual((await call({ email: "a@x.com", password: PW })).j.newDue, CC.addMonthsStr(today, 1));
  });
  await t("quote：退訂過的創始 → 589", async () => {
    gate = G({ ex_founding: "Y" });
    assert.strictEqual((await call({ email: "a@x.com", password: PW, mode: "quote" })).j.price, 589);
  });
  await t("quote／go：方案空白＋最近綠界 459 → 459；方案空白＋589 → 589", async () => {
    gate = G({ plan: "", lastAmount: 459 });
    const q = (await call({ email: "a@x.com", password: PW, mode: "quote" })).j;
    assert.deepStrictEqual([q.price, q.founding, q.label], [459, true, "創始會員 459 元／月（保留）"]);
    const g = (await call({ email: "a@x.com", password: PW, mode: "go" })).j;
    assert.deepStrictEqual([g.fields.TotalAmount, g.fields.PeriodAmount], [459, 459]);
    gate = G({ plan: "", lastAmount: 589 });
    assert.strictEqual((await call({ email: "a@x.com", password: PW, mode: "quote" })).j.price, 589);
  });
  await t("非 active／PayPal／查無單號 → 403；GAS 查不動或回傳不對 → 503", async () => {
    for (const o of [{ status: "cancelled" }, { payMethod: "paypal" }, { tradeNo: "" }]) {
      gate = G(o); assert.strictEqual((await call({ email: "a@x.com", password: PW, mode: "go" })).status, 403);
    }
    gate = { ok: true, email: "a@x.com", status: "active", ex_founding: "", plan: "創始" };   // 舊版 GAS（沒 withCard）
    assert.strictEqual((await call({ email: "a@x.com", password: PW, mode: "go" })).status, 503);
    gate = { ok: false, error: "forbidden" };
    assert.strictEqual((await call({ email: "a@x.com", password: PW, mode: "go" })).status, 503);
    gasDown = true; neonRow = { email: "a@x.com", password_hash: AU.hashPw(PW) };
    assert.strictEqual((await call({ email: "a@x.com", password: PW, mode: "go" })).status, 503);
    gasDown = false;
  });
  await t("go：新單帶 CC＋舊單號、金額＝方案價、CheckMacValue 正確、導回會員專區", async () => {
    gate = G();
    const r = await call({ email: "a@x.com", password: PW, mode: "go" });
    const f = r.j.fields;
    assert.strictEqual(r.j.action, "https://payment-stage.ecpay.com.tw/Cashier/AioCheckOut/V5");
    assert.deepStrictEqual([f.CustomField1, f.CustomField3, f.CustomField4, f.TotalAmount, f.PeriodAmount, f.PeriodType, f.Frequency, f.ChoosePayment],
      ["a@x.com", "CC", "YROLD1", 459, 459, "M", 1, "Credit"]);
    assert.notStrictEqual(f.MerchantTradeNo, "YROLD1");
    assert.ok(/^YR[A-Z0-9]{1,18}$/.test(f.MerchantTradeNo));
    assert.strictEqual(f.CheckMacValue, EC.checkMacValue(f, process.env.ECPAY_HASHKEY, process.env.ECPAY_HASHIV));
    assert.ok(decodeURIComponent(f.ClientBackURL).includes("會員專區.html"));
    gate = G({ plan: "一般" });
    assert.strictEqual((await call({ email: "a@x.com", password: PW, mode: "go" })).j.fields.TotalAmount, 589);
  });

  // ── ecpay-notify ──
  const notify = async (p) => {
    p = Object.assign({ MerchantID: "3002607", RtnMsg: "x", CustomField1: "a@x.com", CustomField2: "" }, p);
    p.CheckMacValue = EC.checkMacValue(p, process.env.ECPAY_HASHKEY, process.env.ECPAY_HASHIV);
    gasCalls = [];
    const r = await NT.POST(new Request("http://t/api/ecpay-notify", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(p).toString() }));
    return { text: await r.text(), mark: gasCalls.find((c) => c.action === "markPaid") };
  };
  await t("notify：換卡新單首期 → markPaid 帶 cardChangeOld=舊單號", async () => {
    const r = await notify({ RtnCode: "1", MerchantTradeNo: "YRNEW1", TradeAmt: "459", Gwsr: "G1", TotalSuccessTimes: "1", CustomField3: "CC", CustomField4: "YROLD1" });
    assert.strictEqual(r.text, "1|OK"); assert.strictEqual(r.mark.cardChangeOld, "YROLD1");
  });
  await t("notify：換卡新單續扣（第 2 期）→ 不帶", async () => {
    const r = await notify({ RtnCode: "1", MerchantTradeNo: "YRNEW1", Amount: "459", gwsr: "G2", TotalSuccessTimes: "2", CustomField3: "CC", CustomField4: "YROLD1" });
    assert.strictEqual(r.mark.cardChangeOld, "");
  });
  await t("notify：一般訂單 → 不帶；其他欄位照舊", async () => {
    const r = await notify({ RtnCode: "1", MerchantTradeNo: "YRX", TradeAmt: "589", Gwsr: "G3", TotalSuccessTimes: "1" });
    assert.deepStrictEqual([r.mark.cardChangeOld, r.mark.email, r.mark.amount, r.mark.tradeNo, r.mark.gwsr], ["", "a@x.com", "589", "YRX", "G3"]);
  });
  await t("notify：換卡新單付款失敗 → 不打 markPaid（舊單不會被停）", async () => {
    const r = await notify({ RtnCode: "10100058", MerchantTradeNo: "YRNEW1", TradeAmt: "459", CustomField3: "CC", CustomField4: "YROLD1" });
    assert.strictEqual(r.text, "1|OK"); assert.strictEqual(r.mark, undefined);
  });
  await t("notify：記號被竄改 → 驗章不過、什麼都不做", async () => {
    const p = { MerchantID: "3002607", RtnCode: "1", MerchantTradeNo: "YRNEW1", CustomField1: "a@x.com", CustomField3: "CC", CustomField4: "YROLD1" };
    p.CheckMacValue = EC.checkMacValue(p, process.env.ECPAY_HASHKEY, process.env.ECPAY_HASHIV);
    p.CustomField4 = "YRSOMEONEELSE"; gasCalls = [];
    const r = await NT.POST(new Request("http://t/api/ecpay-notify", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(p).toString() }));
    assert.strictEqual(await r.text(), "0|CheckMacValue"); assert.strictEqual(gasCalls.length, 0);
  });

  console.log(fails ? `\n${fails} 項失敗` : "\n全部通過");
  process.exit(fails ? 1 : 0);
})();
