// /ta「多空波段」（2026-11-26 Yoda 定：不放報告，整個搬到 /ta）：外殼（lib/ta-swing-shell.js）＋每天一份資料 swing_data.json。
// 資料合約（compose_swing.py --data）：{v:1, through:'YYYY-MM-DD', built_at, ck:{static:{layers,rows,evn,note_d,note}, dyn:{dates,ndx,m}}, cdt:{...}}
// 純函式、不碰檔案與網路；呼叫端 app/api/ta-swing/route.js。測試 tests/ta_swing.cjs
export const PH_CK = '"__SW_CK_DATA__"', PH_CDT = '"__SW_CDT_DATA__"';

export function valid(d) {
  const ck = d && d.ck, s = ck && ck.static, y = ck && ck.dyn;
  return !!(d && d.v === 1 && typeof d.through === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.through)
    && s && Array.isArray(s.rows) && y && Array.isArray(y.dates) && y.dates.length && y.m && typeof y.m === 'object'
    && d.cdt && typeof d.cdt === 'object');
}

const once = (s, p) => s.indexOf(p) >= 0 && s.indexOf(p) === s.lastIndexOf(p);
// 資料放進 <script> 裡：</ 與 <!-- 改寫成 <（JS 字串／JSON 內等值），資料不會提前關掉 script；compose 本來就擋，這裡再保一次
const js = (o) => JSON.stringify(o).replace(/<(?=\/|!--)/g, '\\u003c');

// 外殼＋資料 → 完整頁；佔位不是剛好各一次 → null
export function inject(shell, d) {
  const s = String(shell || '');
  if (!once(s, PH_CK) || !once(s, PH_CDT)) return null;
  // 照外殼裡的位置一次換兩處：資料裡就算有佔位字串也不會被第二次替換吃到
  const p = [[s.indexOf(PH_CK), PH_CK.length, js(d.ck)], [s.indexOf(PH_CDT), PH_CDT.length, js(d.cdt)]].sort((a, b) => a[0] - b[0]);
  let out = '', at = 0;
  for (const [i, n, v] of p) { out += s.slice(at, i) + v; at = i + n; }
  return out + s.slice(at);
}

// 同外殼的條件分數：Σ(權重×當天成立)÷Σ(當天可判斷條件的權重)×100，預設權重；流程規則、帳本沒有的條件不算
export const W = { 有效: 3, 偏有效: 2, 資料不足: 1, 無效: 0.5 };
export const SIDE = { bull: 'top', bear: 'bottom' };   // bull＝頂部訊號、bear＝底部訊號

// op:'ck'：{through, score:{top,bottom}, conds:{bull_1a:{side,no,t,grade,on(true/false/null＝無法判斷),last_on}}}
// 計分的條件：[頂部或底部, 權重, 逐日字串, 條件代碼, 條目]（流程規則、帳本沒有的不算）
function scored(d) {
  const { m } = d.ck.dyn, out = [];
  for (const r of d.ck.static.rows) for (const s of ['bull', 'bear']) {
    const it = r[s], k = s + '_' + r.no, str = m[k];
    if (it && it.g !== '流程' && typeof str === 'string') out.push([SIDE[s], W[it.g] || 0, str, k, it, r.no]);
  }
  return out;
}
// 第 i 天的條件分數（頂部、底部）；沒有可判斷的條件＝null
function scoreAt(cs, i, nd) {
  const acc = { top: [0, 0], bottom: [0, 0] };
  for (const [side, w, str] of cs) {
    const ch = str[i];
    if (ch === '-' || ch === undefined) continue;
    acc[side][1] += w; if (ch === '1') acc[side][0] += w;
  }
  const f = Math.pow(10, nd), sc = (a) => (a[1] > 0 ? Math.round((a[0] / a[1]) * 100 * f) / f : null);
  return { top: sc(acc.top), bottom: sc(acc.bottom) };
}

export function summary(d) {
  const { dates } = d.ck.dyn, last = dates.length - 1, cs = scored(d), conds = {};
  for (const [side, , str, k, it, no] of cs) {
    const ch = str[last], i = str.lastIndexOf('1');
    conds[k] = { side, no, t: it.t, grade: it.g, on: ch === '1' ? true : ch === '0' ? false : null, last_on: i >= 0 ? dates[i] : null };
  }
  return { through: d.through, built_at: d.built_at || '', day: dates[last], score: scoreAt(cs, last, 1), conds };
}

// op:'series'（12-03 同一張 K 線第二期）：K 線副圖與梯子標記用，不送外殼頁
//   {through, dates, top[], bottom[]（逐日條件分數，小數 2 位＝帳本 scores.json 口徑）,
//    temp:{TW|SP|NQ|SOX:{name, s:{dates,c}（日）, l:{dates,c,partial}（週）}},
//    ladder:{bear_15a|bear_止跌|bear_另|bear_翻多|bull_另|bull_翻多: {t（條件名）, d（定義）, s（逐日 1／0／-）}}}
//   梯子各階（Yoda 12-03）：底部 反彈 bear_15a → 止跌 bear_止跌 → 回升 bear_另 → 翻多 bear_翻多；頂部 轉弱確認 bull_另 → 翻空 bull_翻多
export const LADDER = ['bear_15a', 'bear_止跌', 'bear_另', 'bear_翻多', 'bull_另', 'bull_翻多'];
export function series(d) {
  const { dates, m } = d.ck.dyn, cs = scored(d), top = [], bottom = [];
  for (let i = 0; i < dates.length; i++) { const x = scoreAt(cs, i, 2); top.push(x.top); bottom.push(x.bottom); }
  const temp = {};
  for (const [k, c] of Object.entries(d.cdt || {})) {
    const sh = c && c.short, lg = c && c.long;
    if (!sh || !Array.isArray(sh.dates) || !Array.isArray(sh.c)) continue;
    temp[k] = { name: c.title || k, s: { dates: sh.dates, c: sh.c }, l: lg && Array.isArray(lg.dates) && Array.isArray(lg.c) ? { dates: lg.dates, c: lg.c, partial: !!lg.partial } : null };
  }
  const ladder = {};
  for (const k of LADDER) {
    if (typeof m[k] !== 'string') continue;
    const [s, no] = [k.slice(0, 4), k.slice(5)], r = d.ck.static.rows.find((x) => x.no === no), it = r && r[s];
    ladder[k] = { t: it ? it.t : k, d: it && it.d ? it.d : '', s: m[k] };
  }
  return { through: d.through, dates, top, bottom, temp, ladder };
}
