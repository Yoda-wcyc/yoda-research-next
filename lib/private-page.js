import crypto from 'crypto';

// 憑金鑰開啟的單頁（/p#<金鑰>）：app/p/route.js 讀、app/api/admin-put-private/route.js 寫。
// Blob 放獨立前綴 private/（不進 reports/ 與報告索引）。_auth.json 只存金鑰的 SHA-256；換金鑰＝覆寫它，舊網址立刻失效。
export const NAMES = new Set(['page', 'data']);   // page＝單檔 HTML；data＝每日更新的 JSON
export const AUTH_PATH = 'private/_auth.json';
export const filePath = (name) => 'private/' + name + '.gz';
export const GZ_MAX = 4.2e6;   // Vercel 請求／回應上限約 4.5MB（十進位），看 gzip 後大小

export const HEADERS = {
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

// 固定時間比對；空值一律不過
export function same(got, want) {
  if (typeof got !== 'string' || typeof want !== 'string' || !want.trim()) return false;
  const a = Buffer.from(got), b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const keyShape = (k) => typeof k === 'string' && /^[A-Za-z0-9_-]{43}$/.test(k);   // 32 bytes 的 base64url
export const keyHash = (k) => crypto.createHash('sha256').update(k).digest('hex');
export const isHash = (h) => typeof h === 'string' && /^[0-9a-f]{64}$/.test(h);
