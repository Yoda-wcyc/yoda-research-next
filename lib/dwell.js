import { signJwt } from './jwt';

// 讀者閱讀停留時間（2026-12-06）：共用的台北日、上限、專用票、以及烤進付費報告正文的偵測腳本。
// 放在 lib 是為了讓 /api/dwell、/api/report 共用同一份常數與腳本，並且能在沒有 DB／Blob 的情況下單測。

// 專用票的 aud。先例：aud:'ta' 的 /ta 長效票（lib/ta-live.js、lib/jwt.js 的白名單）。
export const DWELL_AUD = 'dwell';

// 烤進正文的專用票（不是登入票）：
// 付費報告註定會被轉傳（浮水印存在的理由就是這個），把 12 小時登入票烤進正文＝在一份會外流的文件裡
// 附一張還能開任何付費報告的通行證。這張票只能寫秒數：帶 aud:'dwell'，/api/report、/api/report-list
// 等入口的 verifyJwt（不帶 allowAud）一律拒收；rid 綁死這份報告，所以回報不必也不能自己帶 reportId。
export function dwellToken(payload, reportId, secret) {
  const now = Math.floor(Date.now() / 1000);
  const exp = Math.min(now + 12 * 3600, Number(payload.exp) || Infinity);   // 12 小時，但不超過登入票自己的到期（登入票已被權益到期日截短）
  return signJwt({ sub: String(payload.sub || ''), rid: String(reportId), aud: DWELL_AUD, iat: now, exp }, secret);
}

// 單次回報上限：腳本 15 秒一格、5 分鐘主動送一次，正常一筆最多 300 秒。
// 7200 秒（2 小時）已遠超正常值 → 視為壞掉或偽造，直接拒絕整筆，不夾到上限：
// 夾了等於把假資料當真資料寫進統計，寧可丟掉這一筆。
export const MAX_SECONDS = 7200;

// 台北日（yyyy-MM-dd）。Vercel 跑 UTC，直接取日期會讓台北晚上 8 點後的閱讀被記到前一天。
// 同 lib/auth.js todayTaipei（那支沒 export，這裡不動它）。
export function taipeiDay(nowMs) {
  return new Date((nowMs === undefined ? Date.now() : nowMs) + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

// 字面值跳脫：正文若含 </script> 會把烤進去的腳本切斷，故 JSON.stringify 後再把 < 換成 <。
const lit = (v) => JSON.stringify(String(v)).replace(/</g, '\\u003c');

// 偵測腳本。origin 必須是絕對網址的來源（iframe 是 about:srcdoc、繼承 hub 的 origin，相對路徑會打到 hub 去）。
// token＝dwellToken 簽的專用票；報告是誰由票裡的 rid 決定，body 只有 {t, seconds}。
export function dwellScript({ origin, token }) {
  return '<script>(function(){try{'
    + 'var U=' + lit(String(origin).replace(/\/+$/, '') + '/api/dwell') + ',T=' + lit(token) + ',acc=0;'
    + 'function send(){if(acc<15)return;var n=acc;acc=0;'                  // 不足 15 秒不送（開一下就關的雜訊）
    + 'try{if(!navigator.sendBeacon(U,JSON.stringify({t:T,seconds:n})))acc=n}catch(e){acc=n}}'  // 沒送出就還回去，下一次再送
    + 'setInterval(function(){if(document.visibilityState===\'visible\')acc+=15},15000);'
    + 'setInterval(send,300000);'                                          // 手機直接殺掉 App 時 pagehide 不保證會跑，5 分鐘主動送一次
    + 'document.addEventListener(\'visibilitychange\',function(){if(document.visibilityState===\'hidden\')send()});'
    + 'window.addEventListener(\'pagehide\',send);'
    + '}catch(e){}})();</script>';
}

// 插在最後一個 </body> 之前；找不到就接在最後。
export function injectDwell(html, opts) {
  const s = dwellScript(opts);
  const i = String(html).lastIndexOf('</body>');
  return i < 0 ? html + s : html.slice(0, i) + s + html.slice(i);
}
