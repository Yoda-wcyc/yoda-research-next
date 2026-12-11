import { ecpayConfig, checkMacValue, makeTradeNo, tradeDate } from '../../../lib/ecpay';
import { memberByEmail, hashPw } from '../../../lib/auth';
import { J, preflight } from '../../../lib/cors';
import { CC_MARK, todayTaipei, newDueDate, cardChangePlan, cardChangeBlock } from '../../../lib/card-change';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function OPTIONS() { return preflight(); }

// 會員自助換卡（2026-12-11）。會員專區用同一組 email＋密碼（跟 member-dashboard／setNotifyPref 一樣）呼叫：
//   { email, password, mode:'quote' } → { ok, label, price, today, nextChargeDate, newDue }   對話框顯示用
//   { email, password, mode:'go' }    → { ok, action, fields }  前端組 form POST 到綠界（CheckMacValue 在這裡簽，改不了）
// ★不用登入票（JWT）：過了寬限期的人拿不到票，但他們正是最需要換卡的人。
// ★資格、價格、舊單號一律以 GAS 正本為準（memberGateInfo withCard），查不到／查不動就擋（fail closed）。
// ★這支只建新單，不動舊單也不動名冊；舊單由 GAS 在新單首期入帳後停用（markPaid cardChangeOld）。
const MEMBER_AREA = 'https://yoda-wcyc.github.io/-/' + encodeURIComponent('會員專區') + '.html?card=1';

async function gas(body) {
  const url = (process.env.GAS_URL || '').trim();
  if (!url) throw new Error('GAS_URL 未設定');
  const r = await fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    signal: (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(20000) : undefined,
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

// 密碼：先比 Neon 鏡像，不符／查無再問 GAS（鏡像可能過舊；GAS 端有嘗試次數限制）
async function passwordOk(email, password) {
  let m = null;
  try { m = await memberByEmail(email); } catch (e) { m = null; }
  if (m && String(m.password_hash) === hashPw(password)) return true;
  try { const d = await gas({ action: 'memberDashboard', email, password }); return !!(d && d.auth === true); }
  catch (e) { return false; }
}

export async function POST(req) {
  let body = {};
  try { body = await req.json(); } catch (e) {}
  const email = String(body.email || '').trim(), password = String(body.password || '');
  const mode = body.mode === 'go' ? 'go' : 'quote';
  if (!email || !password) return J({ ok: false, auth: false, error: '請重新登入' }, 401);
  if (!(await passwordOk(email, password))) return J({ ok: false, auth: false, error: '請重新登入' }, 401);

  let g = null;
  try { g = await gas({ action: 'memberGateInfo', secret: (process.env.GAS_SHARED_SECRET || '').trim(), email, withCard: true }); }
  catch (e) { g = null; }
  if (!g || g.ok !== true || typeof g.status !== 'string' || typeof g.tradeNo !== 'string') {
    return J({ ok: false, error: '會員資料查詢失敗，請稍後再試。' }, 503);
  }
  const block = cardChangeBlock(g);
  if (block) return J({ ok: false, error: block }, 403);

  const plan = cardChangePlan(g);
  if (!plan.price) return J({ ok: false, error: '價目表未設定' }, 500);
  const today = todayTaipei();
  const quote = { label: plan.label, price: plan.price, founding: plan.founding, today, nextChargeDate: g.next_charge_date || '', newDue: newDueDate(g.next_charge_date, today) };
  if (mode === 'quote') return J({ ok: true, ...quote });

  const cfg = ecpayConfig();
  if (!cfg.MerchantID || !cfg.HashKey || !cfg.HashIV) return J({ ok: false, error: 'ECPay 環境變數未設定' }, 500);
  const origin = new URL(req.url).origin;
  const returnURL = (process.env.ECPAY_RETURN_URL || origin + '/api/ecpay-notify').trim();
  const mail = g.email || email;
  const fields = {
    MerchantID: cfg.MerchantID,
    MerchantTradeNo: makeTradeNo(),
    MerchantTradeDate: tradeDate(),
    PaymentType: 'aio',
    TotalAmount: plan.price,
    TradeDesc: plan.tradeDesc,
    ItemName: plan.itemName,
    ReturnURL: returnURL,
    ChoosePayment: 'Credit',
    ClientBackURL: (process.env.CARD_CHANGE_BACK_URL || MEMBER_AREA).trim(),   // staging 用 env 指到測試頁；正式站不設
    CustomField1: mail.slice(0, 50),
    CustomField2: mail.length > 50 ? mail.slice(50, 100) : '',
    CustomField3: CC_MARK,          // 換卡記號
    CustomField4: g.tradeNo,        // 要停用的舊單號
    EncryptType: 1,
    PeriodAmount: plan.price,
    PeriodType: 'M',
    Frequency: 1,
    ExecTimes: 99,
    PeriodReturnURL: returnURL,
  };
  fields.CheckMacValue = checkMacValue(fields, cfg.HashKey, cfg.HashIV);
  console.log('[card-change] 建新單', { tradeNo: fields.MerchantTradeNo, oldTradeNo: g.tradeNo, price: plan.price, env: cfg.env });
  return J({ ok: true, ...quote, action: cfg.aioUrl, fields });
}
