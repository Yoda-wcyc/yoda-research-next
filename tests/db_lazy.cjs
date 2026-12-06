// lib/db.js 延遲連線：沒有 DATABASE_URL 時 import 不丟錯、第一次查詢才丟；有 URL 時 sql`...` 與 sql.transaction 都轉給 neon()
// 跑法：node tests/db_lazy.cjs（不連網：假 URL 只檢查形狀，不真的查）
const fs = require("fs"), path = require("path"), assert = require("assert"), Mod = require("module");
const ROOT = path.join(__dirname, "..");
const { transformSync } = require(path.join(ROOT, "node_modules", "next", "dist", "build", "swc"));
const load = () => { const f = path.join(ROOT, "lib", "db.js"), m = new Mod(f); m.filename = f; m.paths = Mod._nodeModulePaths(ROOT);
  m._compile(transformSync(fs.readFileSync(f, "utf8"), { jsc: { parser: { syntax: "ecmascript" }, target: "es2020" }, module: { type: "commonjs" } }).code, f); return m.exports; };
let fails = 0;
const t = async (name, fn) => { try { await fn(); console.log("ok  ", name); } catch (e) { fails++; console.log("FAIL", name, "→", e && e.message); } };
(async () => {
  await t("沒有 DATABASE_URL：import 不丟錯；查詢時才丟（呼叫端的 try/catch 接得到）", async () => {
    delete process.env.DATABASE_URL;
    const { sql } = load();
    assert.strictEqual(typeof sql, "function");
    await assert.rejects((async () => sql`SELECT 1`)(), /connection string/i);
  });
  await t("假 DATABASE_URL：tagged template 照樣回 neon 的查詢物件（不 await 就不連線）、transaction 是函式", async () => {
    process.env.DATABASE_URL = "postgresql://u:p@example.invalid/db";
    const { sql } = load(), q = sql`SELECT ${1}`;
    assert.strictEqual(typeof q.then, "function");
    assert.strictEqual(typeof sql.transaction, "function");
  });
  console.log(fails ? "FAILED " + fails : "all passed");
  process.exit(fails ? 1 : 0);
})();
