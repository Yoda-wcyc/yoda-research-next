// /p 憑金鑰開啟的單頁（app/p、app/api/admin-put-private）。跑法：node tests/private_page.cjs（失敗 exit 1）
const fs = require("fs"), path = require("path"), crypto = require("crypto"), zlib = require("zlib"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const { transformSync } = require(path.join(ROOT, "node_modules", "next", "dist", "build", "swc"));
const store = {}; let broken = false;
const blob = {
  put: async (p, b) => { store[p] = Buffer.from(b); return { pathname: p }; },
  get: async (p, o) => { assert.strictEqual(o.useCache, false); if (broken) throw new Error("Blob 503"); return store[p] ? { stream: store[p] } : null; },
};
function esm(file) {
  const c = transformSync(fs.readFileSync(file, "utf8"), { jsc: { parser: { syntax: "ecmascript" }, target: "es2020" }, module: { type: "commonjs" } }).code;
  const m = { exports: {} };
  new Function("module", "exports", "require", c)(m, m.exports, (s) => s.endsWith("lib/data-blob") ? blob : s.startsWith(".") ? esm(path.resolve(path.dirname(file), s) + ".js") : require(s));
  return m.exports;
}
process.env.ADMIN_KEY = "k-" + crypto.randomBytes(8).toString("hex");
const page = esm(path.join(ROOT, "app", "p", "route.js")), admin = esm(path.join(ROOT, "app", "api", "admin-put-private", "route.js"));
const up = (o) => admin.POST(new Request("http://x/", { method: "POST", headers: { "x-yoda-encoding": "gzip" }, body: zlib.gzipSync(JSON.stringify({ key: process.env.ADMIN_KEY, ...o })) }));
const open = (o) => page.POST(new Request("http://x/", { method: "POST", body: typeof o === "string" ? o : JSON.stringify(o) }));
const newKey = () => crypto.randomBytes(32).toString("base64url"), sha = (k) => crypto.createHash("sha256").update(k).digest("hex");
const checkHeaders = (r) => {
  assert.ok(/noindex, nofollow, noarchive/.test(r.headers.get("x-robots-tag")));
  assert.strictEqual(r.headers.get("referrer-policy"), "no-referrer"); assert.strictEqual(r.headers.get("cache-control"), "no-store");
  assert.strictEqual(r.headers.get("access-control-allow-origin"), null);
};
const is404 = async (r) => { assert.strictEqual(r.status, 404); checkHeaders(r); assert.strictEqual(await r.text(), "Not found"); };

const K1 = newKey(), K2 = newKey(), HTML = "<html><head></head><body>中文</body></html>";
const T = [
  ["還沒登錄金鑰 → 404", async () => is404(await open({ key: K1, name: "page" }))],
  ["上傳：管理密碼錯／空 → 403，什麼都沒寫", async () => {
    for (const key of ["nope", "", null, undefined]) assert.strictEqual((await up({ key, name: "page", text: HTML })).status, 403);
    const keep = process.env.ADMIN_KEY; process.env.ADMIN_KEY = "";
    assert.strictEqual((await up({ key: "", name: "page", text: HTML })).status, 403); process.env.ADMIN_KEY = keep;
    assert.deepStrictEqual(Object.keys(store), []);
  }],
  ["上傳：名單外、路徑跳脫、空內容、壞 JSON、壞雜湊 → 400", async () => {
    for (const o of [{ name: "x", text: "a" }, { name: "../reports/_index", text: "a" }, { name: "page", text: "" }, { name: "page" }, { name: "data", text: "{" }, { name: "_auth", text: K1 }])
      assert.strictEqual((await up(o)).status, 400, JSON.stringify(o).slice(0, 60));
    assert.deepStrictEqual(Object.keys(store), []);
  }],
  ["超量：gzip 後超過上限 → 413；解開超過 20MB → 400", async () => {
    assert.strictEqual((await up({ name: "page", text: crypto.randomBytes(4.5e6).toString("base64") })).status, 413);
    assert.strictEqual((await up({ name: "page", text: "a".repeat(2.1e7) })).status, 400);
    assert.deepStrictEqual(Object.keys(store), []);
  }],
  ["正確金鑰 → 內容（gzip 原樣）；檔還沒傳 → 404", async () => {
    assert.strictEqual((await up({ name: "_auth", text: sha(K1) })).status, 200);
    assert.strictEqual((await up({ name: "page", text: HTML })).status, 200);
    const r = await open({ key: K1, name: "page" });
    assert.strictEqual(r.status, 200); checkHeaders(r); assert.strictEqual(r.headers.get("content-encoding"), "gzip");
    assert.strictEqual(zlib.gunzipSync(Buffer.from(await r.arrayBuffer())).toString(), HTML);
    await is404(await open({ key: K1, name: "data" }));
    assert.ok(Object.keys(store).every((p) => p.startsWith("private/")));
    assert.ok(!Object.values(store).some((b) => b.includes(K1)));   // Blob 只有雜湊
  }],
  ["金鑰錯、缺、型別錯、名單外檔名、壞 JSON → 同一個 404", async () => {
    for (const o of [{ key: K2, name: "page" }, { name: "page" }, { key: "", name: "page" }, { key: [K1], name: "page" }, { key: sha(K1), name: "page" }, { key: K1 }, { key: K1, name: "_auth" }, { key: K1, name: "../_auth" }, { key: K1, name: ["page"] }, "null", "{"])
      await is404(await open(o));
  }],
  ["輪換後：舊金鑰 404、新金鑰可開", async () => {
    assert.strictEqual((await up({ name: "_auth", text: sha(K2) })).status, 200);
    await is404(await open({ key: K1, name: "page" }));
    assert.strictEqual((await open({ key: K2, name: "page" })).status, 200);
  }],
  ["Blob 暫時讀不到 → 503", async () => { broken = true; const r = await open({ key: K2, name: "page" }); broken = false; assert.strictEqual(r.status, 503); checkHeaders(r); }],
  ["空殼：404、不含第三方網址、腳本語法正確", async () => {
    const r = page.GET(), h = await r.text();
    assert.strictEqual(r.status, 404); checkHeaders(r);
    assert.ok(!/https?:\/\//.test(h) && h.length > 512);   // 太短的 404 Chrome 會換成自己的錯誤頁
    new Function(h.match(/<script>([\s\S]*)<\/script>/)[1]);
  }],
];
(async () => {
  let fails = 0;
  for (const [n, f] of T) { try { await f(); console.log("ok  ", n); } catch (e) { fails++; console.log("FAIL", n, "→", e && e.message); } }
  process.exit(fails ? 1 : 0);
})();
