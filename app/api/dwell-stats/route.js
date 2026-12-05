import { sql } from '../../../lib/db';
import { J, preflight } from '../../../lib/cors';
import { taipeiDay } from '../../../lib/dwell';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function OPTIONS() { return preflight(); }

// 閱讀停留時間·唯讀查詢（2026-12-06）。ADMIN_KEY 保護（同 /api/admin-ta-access）。
//   POST {key, from?, to?, limit?, includeTest?}
//     from／to：台北日 yyyy-MM-dd（預設最近 30 天到今天）
//     limit：rows 上限（預設 5000、最多 20000）；byMember 是 SQL 彙總，不受 limit 影響
//     includeTest：預設 false＝排除 member_id='__TEST__'（驗證用的測試列）
//   → {ok, from, to, rows:[{day,member_id,report_id,seconds}],
//      byMember:[{day,member_id,seconds,reports}], truncated}
// 一律不回 email：這張表本來就只有會員代號與秒數。
const ymd = (v, dflt) => { const m = String(v || '').match(/^\d{4}-\d{2}-\d{2}$/); return m ? m[0] : dflt; };

export async function POST(req) {
  let body = {};
  try { body = await req.json(); } catch (e) {}
  if (!process.env.ADMIN_KEY || body.key !== process.env.ADMIN_KEY) return J({ ok: false, error: '管理密碼錯誤' }, 403);

  const to = ymd(body.to, taipeiDay());
  const from = ymd(body.from, taipeiDay(Date.now() - 30 * 86400 * 1000));
  const limit = Math.min(Math.max(Number(body.limit) || 5000, 1), 20000);
  const inclTest = body.includeTest === true;

  try {
    const rows = await sql`SELECT to_char(day,'YYYY-MM-DD') AS day, member_id, report_id, seconds
      FROM reader_dwell
      WHERE day BETWEEN ${from}::date AND ${to}::date AND (${inclTest}::boolean OR member_id <> '__TEST__')
      ORDER BY day DESC, member_id, report_id LIMIT ${limit}`;
    const byMember = await sql`SELECT to_char(day,'YYYY-MM-DD') AS day, member_id,
        sum(seconds)::int AS seconds, count(*)::int AS reports
      FROM reader_dwell
      WHERE day BETWEEN ${from}::date AND ${to}::date AND (${inclTest}::boolean OR member_id <> '__TEST__')
      GROUP BY day, member_id ORDER BY day DESC, member_id`;
    return J({ ok: true, from, to, rows, byMember, truncated: rows.length >= limit });
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (/reader_dwell/.test(msg) && /does not exist/.test(msg)) return J({ ok: false, error: 'reader_dwell 表還沒建立（還沒有任何回報）' });
    return J({ ok: false, error: msg });
  }
}
export async function GET() { return J({ ok: false, error: 'POST with admin key' }, 405); }
