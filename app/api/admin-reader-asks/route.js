import { sql } from '../../../lib/db';
import { J, preflight } from '../../../lib/cors';
import { ensureReaderAsks } from '../../../lib/reader-asks';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function OPTIONS() { return preflight(); }

// 主控台「讀者發問」分頁（2026-12-06）。ADMIN_KEY 保護（同 /api/admin-data、/api/dwell-stats）。
//   POST {key, op:'list', status?, type?, report?, limit?}
//     → {ok, rows:[{id, created_at, member_id, name, email, report_id, type, text, section_label, anchor, lang, ua, status, replied_at, note}], truncated}
//     新到舊；status／type／report 留空＝不篩；limit 預設 200、最多 1000。email／暱稱即時 JOIN members（表裡不存）。
//   POST {key, op:'update', id, status?:'未回'|'已回', note?}
//     → {ok, row}；改成已回時記 replied_at（已有就保留），改回未回清掉。
const STATUSES = ['未回', '已回'];

export async function POST(req) {
  let body = {};
  try { body = await req.json(); } catch (e) {}
  if (!process.env.ADMIN_KEY || body.key !== process.env.ADMIN_KEY) return J({ ok: false, error: '管理密碼錯誤' }, 403);

  try {
    await ensureReaderAsks();
    if (body.op === 'list') {
      const st = String(body.status || ''), ty = String(body.type || ''), rp = String(body.report || '');
      const limit = Math.min(Math.max(Number(body.limit) || 200, 1), 1000);
      const rows = await sql`SELECT a.id, a.created_at, a.member_id, COALESCE(m.fb_name, '') AS name, COALESCE(m.email, '') AS email,
        a.report_id, a.type, a.text, a.section_label, a.anchor, a.lang, a.ua, a.status, a.replied_at, a.note FROM reader_asks a LEFT JOIN members m ON m.member_id = a.member_id
        WHERE (${st}::text = '' OR a.status = ${st}) AND (${ty}::text = '' OR a.type = ${ty}) AND (${rp}::text = '' OR a.report_id = ${rp})
        ORDER BY a.created_at DESC, a.id DESC LIMIT ${limit}`;
      return J({ ok: true, rows, truncated: rows.length >= limit });
    }
    if (body.op === 'update') {
      const id = Number(body.id);
      if (!Number.isInteger(id) || id < 1) return J({ ok: false, error: 'id 不對' });
      const hasSt = body.status !== undefined, hasNote = body.note !== undefined;
      if (!hasSt && !hasNote) return J({ ok: false, error: '沒有要改的欄位' });
      if (hasSt && !STATUSES.includes(body.status)) return J({ ok: false, error: '狀態只能是 未回／已回' });
      const note = hasNote ? String(body.note == null ? '' : body.note).slice(0, 2000) : null;
      if (hasSt) await sql`UPDATE reader_asks SET status = ${body.status},
        replied_at = CASE WHEN ${body.status}::text = '已回' THEN COALESCE(replied_at, now()) ELSE NULL END WHERE id = ${id}`;
      if (hasNote) await sql`UPDATE reader_asks SET note = ${note} WHERE id = ${id}`;
      const rows = await sql`SELECT a.id, a.created_at, a.member_id, COALESCE(m.fb_name, '') AS name, COALESCE(m.email, '') AS email,
        a.report_id, a.type, a.text, a.section_label, a.anchor, a.lang, a.ua, a.status, a.replied_at, a.note FROM reader_asks a LEFT JOIN members m ON m.member_id = a.member_id WHERE a.id = ${id}`;
      return rows.length ? J({ ok: true, row: rows[0] }) : J({ ok: false, error: '找不到這則發問' });
    }
    return J({ ok: false, error: 'op 只能是 list／update' });
  } catch (e) {
    return J({ ok: false, error: String((e && e.message) || e).slice(0, 300) });
  }
}
export async function GET() { return J({ ok: false, error: 'POST with admin key' }, 405); }
