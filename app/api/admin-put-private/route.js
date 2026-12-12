import { put } from '../../../lib/data-blob';
import { NAMES, AUTH_PATH, GZ_MAX, HEADERS, filePath, isHash, same } from '../../../lib/private-page';
import { gunzipSync, gzipSync } from 'zlib';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// /p 的內容與金鑰雜湊上傳（ADMIN_KEY）。只有本機工具會打，不開 CORS。
//   POST  x-yoda-encoding: gzip，body＝gzip 過的 JSON {key, name, text}
//   name＝page（HTML）｜data（JSON）｜_auth（text＝金鑰的 SHA-256 hex，換掉後舊金鑰立刻失效）
const R = (data, status = 200) => Response.json(data, { status, headers: HEADERS });

export async function POST(req) {
  let b = null;
  try {
    const raw = Buffer.from(await req.arrayBuffer());
    const gz = (req.headers.get('x-yoda-encoding') || '').toLowerCase() === 'gzip';
    b = JSON.parse((gz ? gunzipSync(raw, { maxOutputLength: 2e7 }) : raw).toString('utf8'));
  } catch (e) {
    return R({ ok: false, error: '請求內容無法解析：' + String((e && e.message) || e) }, 400);
  }
  if (!b || !same(b.key, process.env.ADMIN_KEY)) return R({ ok: false, error: '管理密碼錯誤' }, 403);
  const { name, text } = b;
  if (typeof text !== 'string' || !text) return R({ ok: false, error: 'text 內容為空' }, 400);

  let path, body, contentType = 'application/octet-stream';
  if (name === '_auth') {
    if (!isHash(text)) return R({ ok: false, error: '_auth 要是 SHA-256 hex' }, 400);
    path = AUTH_PATH; body = JSON.stringify({ sha256: text }); contentType = 'application/json';
  } else if (NAMES.has(name)) {
    if (name === 'data') { try { JSON.parse(text); } catch (e) { return R({ ok: false, error: 'data 不是合法 JSON' }, 400); } }
    path = filePath(name); body = gzipSync(text);
    if (body.length > GZ_MAX) return R({ ok: false, error: 'gzip 後 ' + body.length + ' bytes，超過上限 ' + GZ_MAX }, 413);
  } else {
    return R({ ok: false, error: '名單外的 name' }, 400);
  }
  try {
    await put(path, body, { access: 'private', contentType, addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 60 });
    return R({ ok: true, name, bytes: body.length });
  } catch (e) {
    return R({ ok: false, error: 'Blob 上傳失敗：' + String((e && e.message) || e) }, 502);
  }
}
