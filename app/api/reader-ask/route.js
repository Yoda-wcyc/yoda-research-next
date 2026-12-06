import crypto from 'crypto';
import { verifyJwt } from '../../../lib/jwt';
import { memberBySub } from '../../../lib/auth';
import { sql } from '../../../lib/db';
import { J, preflight } from '../../../lib/cors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;   // GAS 冷啟動＋寄兩封信（Resend 每封後 sleep 0.55s）＋寫 Notify，預設 10 秒不夠

export function OPTIONS() { return preflight(); }

// 讀者「問 Yoda」（2026-12-06）：付費會員在報告裡送一則問題／格式建議／想看的內容。
// 流程：驗票 → 檢查輸入 → Neon reader_asks 佔當天名額（每人每台北日 1 則＋全站上限）
//       → 轉 GAS readerAsk 寄兩封信（給 Yoda、給會員的「已收到」）→ 寄不出就撤銷名額讓讀者重送。
// 寄信走 GAS：沿用會員系統既有的 Resend＋Gmail 備援、寄件人與後台收件人設定，Vercel 不必多設任何金鑰。
// 付費判斷：登入票只發給付費會員，票有效＝付費會員（同 /api/report）。TA 長效票（aud:'ta'）verifyJwt 預設拒收。
// 只存最少資料：不存原文、不存 email（原文只在 Yoda 與會員的信箱）。
const TYPES = { question: '問問題', format: '格式建議', content: '想看的內容' };
const MAX_TEXT = 1000;
const SITE_DAILY_CAP = 200;   // 全站每天上限：票外洩或被灌時，保護 Yoda 的信箱與寄信額度
const SHELL = 'https://yoda-wcyc.github.io/-/report-shell.html';

const fail = (error, message) => J({ ok: false, error, message });

// 一律台北時間（Vercel 跑 UTC，直接取本地日期會在深夜差一天；同 lib/auth.js todayTaipei）
function taipeiNow() {
  const s = new Date(Date.now() + 8 * 3600 * 1000).toISOString();
  return { date: s.slice(0, 10), time: s.slice(0, 16).replace('T', ' ') };
}
const oneLine = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
// 去控制字元（保留換行／Tab），統一換行
const cleanText = (s) => String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();

// 「綜合 12/4」：去「付費_」前綴，取尾端 8 碼日期
function reportLabel(reportId) {
  const s = String(reportId).replace(/^付費[_-]/, '');
  const m = s.match(/^(.*?)[_-]?(\d{4})(\d{2})(\d{2})/);
  const name = ((m ? m[1] : s).replace(/_/g, ' ').trim()) || '報告';
  return m ? name + ' ' + Number(m[3]) + '/' + Number(m[4]) : name;
}
function shortUA(ua) {
  ua = String(ua || '');
  const dev = /iPad/.test(ua) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : '其他';
  const br = / Line\//.test(ua) ? 'LINE 內建' : /FBAN|FBAV/.test(ua) ? 'FB 內建' : /Edg\//.test(ua) ? 'Edge' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '其他';
  return dev + ' · ' + br;
}

// 兩封信的文字（純文字；讀者原文不會被當 HTML 解析）。email 一律不進內文。
function buildMails(d) {
  const label = reportLabel(d.reportId), kind = TYPES[d.type];
  const link = SHELL + '?id=' + encodeURIComponent(d.reportId) + (d.anchor ? '#' + d.anchor : '');
  const bar = '────────────────';
  const subject = (d.lang === 'en' ? '[EN] ' : '') + '[讀者發問] ' + label + '｜' + kind;   // 英文介面讀者加 [EN] 方便分（2026-12-06 Yoda 定）
  const body = [
    '類型：' + kind,
    '報告：' + label + '（' + d.reportId + '）',
    '段落：' + (d.sectionLabel || '（讀者沒有指定）') + (d.anchor ? '（#' + d.anchor + '）' : ''),
    '直接打開這段：' + link,
    bar, '讀者原文：', '', d.text, '', bar,
    '會員編號：' + d.memberId,
    '介面語言：' + (d.lang === 'en' ? '英文' : '中文'),
    '送出時間：' + d.time + '（台北）',
    '裝置：' + shortUA(d.ua),
    '',
    '直接按「回覆」就會寄到這位會員的信箱（Reply-To 由伺服器依會員編號查得，信裡不放 email）。',
    '提醒：回覆不提供個股買賣建議。',
  ].join('\n');
  const ackSubject = 'Yoda Research｜已收到你的' + kind;
  const ackBody = [
    '你好，',
    '',
    '已收到你在「' + label + '」送出的' + kind + '，Yoda 會親自閱讀。',
    '回覆會寄到這個信箱，可能需要幾天，請耐心等候。',
    '回覆內容是 Yoda 的個人看法，不構成任何投資或買賣建議。',
    '',
    '你送出的內容（留存備查）：',
    bar, d.text, bar,
    '送出時間：' + d.time + '（台北）',
    '',
    'Yoda Research',
  ].join('\n');
  return { subject, body, ackSubject, ackBody };
}

// 第一次用到時建表（冪等）。UNIQUE (member_id, taipei_date)＝每人每台北日 1 則，由資料庫原子保證，連按兩次也只收一則。
// ★日後要放寬每日則數，得先 DROP 這個 unique 約束，改成計數判斷。
let tableReady = null;
function ensureTable() {
  if (!tableReady) {
    tableReady = sql`CREATE TABLE IF NOT EXISTS reader_asks (
      id          bigserial   PRIMARY KEY,
      member_id   text        NOT NULL,
      report_id   text        NOT NULL,
      type        text        NOT NULL,
      text_hash   text        NOT NULL,
      created_at  timestamptz NOT NULL DEFAULT now(),
      taipei_date date        NOT NULL,
      UNIQUE (member_id, taipei_date)
    )`.catch((e) => { tableReady = null; throw e; });
  }
  return tableReady;
}

async function relayToGas(payload) {
  const gasUrl = (process.env.GAS_URL || '').trim();
  const gasSecret = (process.env.GAS_SHARED_SECRET || '').trim();
  if (!gasUrl || !gasSecret) return { ok: false, error: 'GAS_URL／GAS_SHARED_SECRET 未設定' };
  try {
    const r = await fetch(gasUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'readerAsk', secret: gasSecret, ...payload }),
      signal: AbortSignal.timeout(50000),
    });
    const j = await r.json().catch(() => null);
    return j && j.ok === true ? { ok: true } : { ok: false, error: (j && j.error) || 'HTTP ' + r.status };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

export async function POST(req) {
  let body = {};
  try { body = await req.json(); } catch (e) {}

  const reportId = oneLine(String(body.reportId || '').replace(/\.html?$/i, ''), 200);
  if (/^免費[_-]/.test(reportId)) return fail('invalid', '「問 Yoda」只開放付費會員報告使用。');

  const payload = verifyJwt(body.token, process.env.JWT_SECRET || '');
  if (!payload || !payload.sub) return fail('auth', '登入已過期，請重新登入後再送出。');

  if (!reportId || reportId.length > 120 || /[\/\\<>]/.test(reportId)) return fail('invalid', '讀不到這份報告的編號，請重新整理頁面再試。');
  const type = String(body.type || '');
  if (!TYPES[type]) return fail('invalid', '請選擇類型：問問題、格式建議或想看的內容。');
  const text = cleanText(body.text);
  if (!text) return fail('invalid', '內容是空的，寫點什麼再送出吧。');
  if (Array.from(text).length > MAX_TEXT) return fail('invalid', '內容超過 ' + MAX_TEXT + ' 字，請精簡一些再送出。');
  const anchor = /^[A-Za-z0-9_-]{1,80}$/.test(String(body.anchor || '')) ? String(body.anchor) : '';
  const sectionLabel = oneLine(body.sectionLabel, 120);
  const lang = body.lang === 'en' ? 'en' : 'zh';
  const ua = oneLine(body.ua || req.headers.get('user-agent') || '', 300);

  let member;
  try { member = await memberBySub(payload.sub); }
  catch (e) { return fail('server', '伺服器忙碌，請稍後再試。'); }
  const memberId = String((member && member.member_id) || '').trim();
  const email = String((member && member.email) || '').trim();
  if (!memberId || !email) return fail('auth', '查不到你的會員資料，請重新登入後再試。');

  const now = taipeiNow();
  const textHash = crypto.createHash('sha256').update(memberId + '|' + text, 'utf8').digest('hex');
  let rowId;
  try {
    await ensureTable();
    // shortcut: 全站上限是先數再寫，同一瞬間湧入可能多收幾則；每人 1 則由 UNIQUE 原子保證，不受影響
    const all = await sql`SELECT count(*)::int AS n FROM reader_asks WHERE taipei_date = ${now.date}::date`;
    if (((all[0] && all[0].n) || 0) >= SITE_DAILY_CAP) return fail('limit', '今天的發問名額已滿，請明天再來。');
    const ins = await sql`INSERT INTO reader_asks (member_id, report_id, type, text_hash, taipei_date)
      VALUES (${memberId}, ${reportId}, ${type}, ${textHash}, ${now.date}::date)
      ON CONFLICT (member_id, taipei_date) DO NOTHING RETURNING id`;
    if (!ins.length) return fail('limit', '每天可以問一次，今天已經送過了，明天再來吧。');
    rowId = ins[0].id;
  } catch (e) {
    console.error('[reader-ask] db', String((e && e.message) || e).slice(0, 200));
    return fail('server', '伺服器忙碌，請稍後再試。');   // 查不到限流狀態就不寄，避免失控灌信
  }

  const mails = buildMails({ reportId, type, text, anchor, sectionLabel, lang, ua, memberId, time: now.time });
  const g = await relayToGas({ email, memberId, reportId, ...mails });
  if (!g.ok) {
    // 寄信失敗不算次數：撤銷當天名額，讀者可直接重送（逾時但 GAS 其實寄出時，重送會讓 Yoda 收到兩封；寧可多一封也不吃掉讀者的問題）
    try { await sql`DELETE FROM reader_asks WHERE id = ${rowId}`; } catch (e) {}
    console.error('[reader-ask] gas', rowId, String(g.error).slice(0, 200));
    return fail('server', '信沒有寄出，請稍後再試（內容還在，不用重打）。');
  }
  return J({ ok: true });
}
