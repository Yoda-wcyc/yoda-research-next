import { verifyJwt } from '../../../lib/jwt';
import { sql } from '../../../lib/db';
import { J, preflight } from '../../../lib/cors';
import { DWELL_AUD, MAX_SECONDS, taipeiDay } from '../../../lib/dwell';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function OPTIONS() { return preflight(); }

// 讀者閱讀停留時間·記錄端（2026-12-06）：付費報告正文裡的偵測腳本（lib/dwell.js，由 /api/report 烤進去）
// 用 navigator.sendBeacon 回報「這段新增了幾秒」，累加進 reader_dwell 的 (台北日, 會員, 報告) 那一列。
// body 只有 {t, seconds}：t 是 aud:'dwell' 的專用票（登入票與 aud:'ta' 票一律拒），報告是哪一份由票裡的 rid 決定——
// 不信 body 傳來的 reportId，少一個要驗的輸入，也擋掉拿 A 報告的票去灌 B 報告的停留時間。
// 驗不過一律拒絕，不記匿名列（免費報告沒有會員可歸屬，所以根本不注入腳本）。
// 只存秒數：不存 email、不存 IP、不存段落。member_id 存票的 sub（＝pub_id，沒有才是 member_id，同 ta_access 的比法）。
//
// 第一次用到時建表（冪等）。主鍵 (day, member_id, report_id)＋ON CONFLICT 累加，所以多視窗／重送都只是加總。
let tableReady = null;
function ensureTable() {
  if (!tableReady) {
    tableReady = sql`CREATE TABLE IF NOT EXISTS reader_dwell (
      day        date        NOT NULL,
      member_id  text        NOT NULL,
      report_id  text        NOT NULL,
      seconds    int         NOT NULL DEFAULT 0,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (day, member_id, report_id)
    )`.catch((e) => { tableReady = null; throw e; });   // 建表失敗就清旗標，下一次請求還會再試
  }
  return tableReady;
}

export async function POST(req) {
  // sendBeacon 送出的 Content-Type 是 text/plain，req.json() 會炸 → 自己讀文字再 parse
  let body = null;
  try { body = JSON.parse(await req.text()); } catch (e) {}
  if (!body || typeof body !== 'object') return J({ ok: false, error: 'bad-body' }, 400);

  // allowAud 讓 verifyJwt 收 aud:'dwell'；它對「沒有 aud 的票」照舊放行，所以這裡自己再要求 aud 必須是 dwell（登入票拒收）
  const payload = verifyJwt(body.t, process.env.JWT_SECRET || '', { allowAud: DWELL_AUD });
  if (!payload || payload.aud !== DWELL_AUD || !payload.sub || !payload.rid) return J({ ok: false, error: 'need-login' }, 401);

  const reportId = String(payload.rid).trim();   // 報告來自票，不是 body
  if (!reportId || reportId.length > 200) return J({ ok: false, error: 'bad-token' }, 401);

  const seconds = body.seconds;   // NaN／小數／負數／字串一律拒（Number.isInteger 把 NaN 也擋掉）
  if (typeof seconds !== 'number' || !Number.isInteger(seconds) || seconds <= 0 || seconds > MAX_SECONDS) {
    return J({ ok: false, error: 'bad-seconds' }, 400);
  }

  try {
    await ensureTable();
    await sql`INSERT INTO reader_dwell (day, member_id, report_id, seconds, updated_at)
      VALUES (${taipeiDay()}, ${String(payload.sub)}, ${reportId}, ${seconds}, now())
      ON CONFLICT (day, member_id, report_id) DO UPDATE SET
        seconds = reader_dwell.seconds + EXCLUDED.seconds, updated_at = now()`;
  } catch (e) {
    return J({ ok: false, error: 'db' }, 500);   // 細節不外流給讀者；Vercel log 另有堆疊
  }
  return J({ ok: true });   // 不回任何讀者資料
}
export async function GET() { return J({ ok: false, error: 'POST only' }, 405); }
