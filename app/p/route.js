import { get } from '../../lib/data-blob';
import { NAMES, AUTH_PATH, HEADERS, filePath, isHash, keyHash, keyShape, same } from '../../lib/private-page';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// 憑金鑰開啟的單頁。用 route handler 不用 page.jsx：不套 app/layout.jsx（那裡有 GA，會把含金鑰的網址送出去）。
//   GET  /p                        → 空殼，狀態碼固定 404（跟不存在的路徑一樣；sw.js 只存 r.ok 的回應，所以也不會被存下來）
//   POST /p  {key, name}           → 內容（Blob 裡的 gzip 原樣送出）；金鑰錯、缺金鑰、名單外、沒有檔案一律同一個 404
// 內容放 blob: 網址的 iframe（不用 srcdoc）：srcdoc 的網址是 about:srcdoc，內頁的 history.replaceState('#…') 會丟錯、
// <a href="#…"> 會解析成外層網址；blob: 兩者都正常，而且同源，localStorage 可用。
// data 以全域變數 window.__PAGE_DATA__ 注入內頁 <head> 最前面（沒有 data 檔＝null）。

// 內頁補丁：對外連結開新分頁且不帶 referrer；replaceState 給了 blob: 不允許的路徑時退回只改 #
const INNER = `addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href]');if(a&&/^https?:$/.test(a.protocol)){a.target='_blank';a.rel='noopener noreferrer'}},true);
['pushState','replaceState'].forEach(function(n){var f=history[n];history[n]=function(s,t,u){try{f.call(history,s,t,u)}catch(e){f.call(history,s,t,'#')}}});`;

const SHELL = `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow,noarchive">
<meta name="referrer" content="no-referrer">
<title>404</title>
<style>:root{color-scheme:light dark}html,body{margin:0;height:100%}p{margin:0;padding:40vh 16px 0;text-align:center;font:16px system-ui,sans-serif}iframe{position:fixed;inset:0;width:100%;height:100%;border:0}</style>
</head>
<body>
<p id="m">找不到頁面</p>
<script>
(function () {
  var m = document.getElementById('m'), key = location.hash.slice(1), bad = m.textContent;
  addEventListener('hashchange', function () { location.reload(); });
  if (!key) return;
  m.textContent = '';
  function load(name) {
    return fetch(location.pathname, { method: 'POST', cache: 'no-store', credentials: 'omit', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: key, name: name }) })
      .then(function (r) { if (r.status >= 500) throw 0; return r.ok ? r.text() : null; });
  }
  Promise.all([load('page'), load('data')]).then(function (r) {
    if (r[0] === null) { m.textContent = bad; return; }
    var data = (r[1] || 'null').replace(/</g, '\\\\u003c').replace(/\\u2028/g, '\\\\u2028').replace(/\\u2029/g, '\\\\u2029');
    var head = '<script>window.__PAGE_DATA__=' + data + ';\\n' + ${JSON.stringify(INNER)} + '<\\/script>';
    var html = /<head(\\s[^>]*)?>/i.test(r[0]) ? r[0].replace(/<head(\\s[^>]*)?>/i, function (h) { return h + head; }) : head + r[0];
    var f = document.createElement('iframe');
    f.onload = function () { document.title = f.contentDocument.title || ' '; f.contentWindow.focus(); };
    f.src = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    m.remove();
    document.body.appendChild(f);
  }).catch(function () { m.textContent = '連線失敗，請重新整理'; });
})();
</script>
</body>
</html>`;

const notFound = () => new Response('Not found', { status: 404, headers: HEADERS });

export function GET() {
  return new Response(SHELL, {
    status: 404,
    headers: {
      ...HEADERS,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "script-src 'unsafe-inline'; object-src 'none'; base-uri 'none'",   // 內頁會繼承：外部腳本一律載不進來
    },
  });
}

export async function POST(req) {
  let b = null;
  try { b = await req.json(); } catch (e) { b = null; }
  if (!b || !NAMES.has(b.name) || !keyShape(b.key)) return notFound();
  try {
    const r = await get(AUTH_PATH, { access: 'private', useCache: false });   // 回源讀：換金鑰後舊的立刻失效
    const want = r ? JSON.parse(await new Response(r.stream).text()).sha256 : null;
    if (!isHash(want) || !same(keyHash(b.key), want)) return notFound();
    const f = await get(filePath(b.name), { access: 'private', useCache: false });
    if (!f) return notFound();
    return new Response(await new Response(f.stream).arrayBuffer(), {
      headers: { ...HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Content-Encoding': 'gzip' },
    });
  } catch (e) {
    console.error('p', e);
    return new Response('Unavailable', { status: 503, headers: HEADERS });
  }
}
