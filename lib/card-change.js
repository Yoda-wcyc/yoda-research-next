import { priceOf, currentPrice } from './pricing';

// ====== 會員自助換卡（2026-12-11）======
// 綠界定期定額不能換卡 → 新卡開一張新單（當天先扣一期）＋新單首期入帳後由 GAS 停用舊單。
// 新單用 CustomField3='CC'、CustomField4=舊單號 做記號（兩欄都在 CheckMacValue 裡，回拋時改不了）。
export const CC_MARK = 'CC';

// 與 GAS addMonthsStr 同算法（純 UTC、月底收斂：1/31 +1 月 → 2/28）。★兩邊要一起改。
export function addMonthsStr(s, n) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const day = Number(m[3]);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, day));
  d.setUTCMonth(d.getUTCMonth() + n);
  if (d.getUTCDate() < day) d.setUTCDate(0);
  return d.toISOString().slice(0, 10);
}
export function todayTaipei(now = Date.now()) {
  return new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10);
}
const ymd = (v) => { const m = String(v || '').match(/\d{4}-\d{2}-\d{2}/); return m ? m[0] : ''; };

// 換卡後的到期日：與 GAS markPaid_ 同規則 max(現有到期日, 扣款日) + 1 個月 —— 沒到期的天數一天都不少。
export function newDueDate(curDue, today) {
  const d = ymd(curDue);
  return addMonthsStr(d && d > today ? d : today, 1);
}

// 價格：創始會員保留 459；其餘一律現行一般價。
//   創始＝（plan=創始，或 plan 空白且最近一筆綠界付款＝創始價）且沒退訂過（ex_founding 空白）。
//   lastAmount 由 GAS memberGateInfo withCard 給（最近一筆非 PayPal Payments 列的金額，讀不出＝null）。
export function cardChangePlan(gate) {
  const plan = String(gate.plan || '').trim();
  const foundingPlan = plan === '創始' || (plan === '' && gate.lastAmount != null && Number(gate.lastAmount) === priceOf('創始'));
  const founding = foundingPlan && String(gate.ex_founding || '').trim() === '';
  const price = founding ? priceOf('創始') : currentPrice();
  return {
    founding, price,
    label: founding ? `創始會員 ${price} 元／月（保留）` : `一般方案 ${price} 元／月`,
    tradeDesc: founding ? 'Yoda Research 創始會員換卡' : 'Yoda Research 會員換卡',
    itemName: founding ? 'Yoda Research 創始會員(每月自動續扣)' : 'Yoda Research 會員(每月自動續扣)',
  };
}

// 能不能換卡：回錯誤訊息，或 '' ＝可以。只認 GAS 正本（memberGateInfo withCard）。
export function cardChangeBlock(gate) {
  if (String(gate.status || '').trim() !== 'active') return '目前不是訂閱中狀態，無法換卡；要重新訂閱請到訂閱方案頁。';
  if (gate.payMethod === 'paypal') return 'PayPal 一次付清方案沒有綁信用卡，不需要換卡。';
  if (!/^[A-Za-z0-9]{1,20}$/.test(String(gate.tradeNo || ''))) return '查不到你的綠界訂閱單號，請到客服表單聯絡我們處理。';
  return '';
}

// 回拋裡的換卡記號：只有新單【首期】才回舊單號（續扣也帶同樣的 CustomField，不能每期都去停舊單）。
export function cardChangeOldOf(params) {
  if (String(params.CustomField3 || '') !== CC_MARK) return '';
  if ((Number(params.TotalSuccessTimes) || 0) > 1) return '';
  const old = String(params.CustomField4 || '').trim();
  return old && old !== String(params.MerchantTradeNo || '') ? old : '';
}
