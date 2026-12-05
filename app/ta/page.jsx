"use client";
import { Component, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { normParams, backtest, chartMarks, exitLine, ruleText, maName, maLines, smaSeq, PRESETS, explainEntry, explainExit, fpx, fpc, statsOf, hasVolume, effParams, keyKEvents, volMult, bigVolIdx, KEYK_N, KEYK_TOP } from "../../lib/ta-trade";
import { presetStart } from "../../lib/ta-rs";
import { OPT_GROUPS, optSym, dte, fmtTs, candidates, cost as optCost, pnl as optPnl, retPct, maxGain, lots } from "../../lib/ta-opt";
import WaveView from "./WaveView";
import ShortView, { shortFromChart } from "./ShortView";
import SwingView from "./SwingView";
import { scenarios, deductionPoints } from "../../lib/ta-scenario";
import { crit, dedAt, lookback, stateTxt, pathTxt, crText, crScen, crShow, lerpPts, crStart } from "../../lib/ta-critical";
import { kstopSignals, kfallSignals, ksGroup } from "../../lib/ta-kstop";
import { US_IDX, ttMkOf, isoDay, align, runStarts, barAt } from "../../lib/ta-overlay";
import { analyze, pickLevels, tableLevels, renderAnalysis, catName, catShort, catOther, alsoText, srcText, testWord, fmtPx, fmtRange, vrText, dt as anDt, CATS, CAT_DEF, CAT_KEYS, capRows, mustRows } from "../../lib/ta-analyze";
import { smc as smcDetect, SMC_EXT, atr14 } from "../../lib/ta-smc";
import { smcScenarios, WIN as SMC_WIN } from "../../lib/ta-smc-scen";

// 會員技術分析（獨立網站版·2026-11-08 Yoda 定）
//
//   會員登入（/api/member-login，票存 localStorage）→ /api/ta-live 每次都重驗：站長（OWNER_PUB_IDS）或 ta_access 有開通
//   左 1/4：輸入代號（點輸入框下拉最近查過，11-13）＋今日額度（會員每天 30 檔、站長不限）；輸入框下的代號說明 11-13 永久刪（守門見 tests/ta_client_regress.cjs）
//   期貨（11-10）：換月那根圖上標「換月」（引擎 chart.overlays.rolls）；沒有成交量的標的（^SOX）量的條件停用、量柱與 ③ 關鍵K 改寫「此標的沒有成交量」。
//   台指期／費半期（11-10，期交所日資料）：只有日K／週K（symbol.tfs → 1H／4H 停用、寫「期交所只有日資料」；選著 1H 查會自動改日K）、
//           標題列「含夜盤（夜盤算到隔天）」、期交所讀不到時的黃色註記、費半期旁「^SOX 是指數版」可一鍵改看。
//   新欄位（has_volume、rolls、symbol.contract／tfs／session／stale／see_also）一律可缺：舊引擎回應照舊畫。
//   右 3/4：週期分頁 1H／4H／日K／週K ＋ 均線組 短（SMA5/10/20，預設）中（8/13/34）長（20/60/120）＝直接換交易規則的均線（11-24）＋ K 線圖（撐壓、缺口、島狀反轉、關鍵K、
//           進出場、停損、出場 ✕；均線紅黃藍＝短到長；圖下「時間區間導覽列」拖曳看整段歷史）
//           ＋ 緊貼圖下三個大分頁 ①進出場 ②跳空缺口 ③關鍵K（11-09；12-03 ③ 由前五大量改列關鍵K 目前框的 5 根；原本的均線排列分頁已永久刪除，守門見 Skill\tests\ta_engine_check.py）＋ 圖例（預設收合）＋ 支撐壓力
//   左欄「交易規則」面板（11-09）：勾選／填數字 → 瀏覽器用 lib/ta-trade.js 即時重算進出場與回測（不打伺服器、不扣額度）；
//           5 組內建策略（唯讀）＋自己存的策略，只存在自己的瀏覽器（localStorage）。手機寬（≤760px）面板排到圖下方。
//   圖上進出場記號：滑過（手機點一下）出自製浮動說明，逐條列進出場條件的實際數值（lib/ta-trade.js explainEntry／explainExit）。
//   右上分頁「指數位階」「波浪」（11-24：會員版波浪理論互動圖，app/ta/WaveView.jsx＋/api/ta-wave）「強弱名單」（12-03 由「區間強弱」「趨勢樣板」兩顆併成一顆，面板頂端子分頁
//           〔區間強弱｜趨勢樣板〕；view 值照舊 rs／tt，最後看的子分頁記 localStorage yoda_ta_rstt；趨勢樣板＝多空樣板檔數占比折線＋今天多空名單，/api/ta-rs op:'tt'；台股｜美股切換兩個子分頁共用）
//           「選擇權」（11-23）：下拉 11 檔美股／ETF（12-03：打開面板或切子分頁那一刻，主圖代號在清單內就帶入主圖、面板開著主圖換檔不跟）→ 看漲買 Call／看跌買 Put 的到期損益表＋試算（/api/ta-opt，CBOE 延遲報價；計算在 lib/ta-opt.js）
//   週期列共振閃爍（11-23）：背景另抓同一檔的 1H、4H（跟點週期共用同一次請求），用面板規則回測、只看定案 K；同方向最近一次進場都在 8 小時內 → 1H／4H 鈕一起閃
//           （多紅空綠，跟訊號篩選連動；hover 列兩邊進場時間；過 8 小時或點過那次就停，新訊號再閃；減少動態＝不閃、改外框）
//   關鍵K（11-23）：工具列「關鍵K」鈕（記 localStorage yoda_ta_kk，預設開）；大量 K＝每根之前 120 根量最大 5 根（「當時可得」，跟面板進場選項
//           「突破／跌破關鍵 K」同一份 lib/ta-trade.js keyKEvents，不跟可見區間走）；K 棒白框＋名次只框目前 5 根（12-03＝③ 那 5 列），收盤第一次站上最高標「破①↑」（紅）、跌破最低「破①↓」（綠；號碼＝來源 K 現在的名次，過去的來源 K 不框、字改「破↑／破↓」不帶號碼）
//   標記開關（12-02）：工具列一顆「標記」同時開關缺口（含島字）、島狀反轉（12-04 起撐壓線移到〔支撐壓力〕圖層；12-03 畫面內前五大量金框拿掉，大量 K 只留關鍵K）；預設開（localStorage yoda_ta_marks）；只管圖上標記，關鍵K 另一顆
//   〔分析線圖〕＋〔支撐壓力〕圖層（12-04 Yoda「把這個分析功能做到 /ta，名稱〔分析線圖〕，支撐壓力要讓我選擇要顯示哪一類別」；方法＝Skill\指令-分析.md）：
//           lib/ta-analyze.js 只用已收完的 K 算量比、波段、推進段力道、支撐壓力（波段高低點／多次測試區／型態／支撐壓力互換／均線＋量價確認◆、最關鍵★）、受阻、位階、結論；
//           面板〔分析線圖〕照 指令-分析 第八節統整；〔圖層▾〕「支撐壓力」（yoda_ta_sr2，預設開）＋五個類別勾選（yoda_ta_srcat，預設前四個），
//           圖上的線、面板的關鍵價位、圖下「支撐／壓力」表用同一份勾選。取代引擎 signals.sr_levels 那兩條撐壓線（引擎照算照傳，頁面不再畫）。
//           12-04「全部做」：圖上每邊只畫 3 條（chartLv：最近 3 列、★ 不在就換掉第 3 條），面板、表照 6 列；yoda_ta_sr2 沒存過就沿用舊的標記／撐壓線開關（readSr2）；
//           面板註腳加「資料：…」（dataSrc，照引擎實際抓的來源）。
//           12-04 第四輪（D-30、D-35）：圖上 3 條也一定帶受阻判讀那兩列、★（有勾到類別時；chartLv 換掉最遠的非必帶列）；期交所即時價時註腳只寫「資料：期交所（圖上最後一根是即時價）」。
//           退回：〔圖層▾〕勾掉「支撐壓力」＝圖上不畫；要回到引擎撐壓線＝revert 這次的 commit。
//   止漲止跌（12-02 止漲；12-03 加止跌、改色）：工具列「止漲止跌」一顆（localStorage yoda_ta_kstop，預設關；只在日K，其他週期鈕變灰）；止漲九型只標高檔（K 上方，綠色系），
//           止跌九型（止漲的價格翻轉鏡像）只標低檔（K 下方，紅色系）；確認寫字、等待中／被推翻只畫小點（lib/ta-kstop.js，跟 kstop.py／kfall.py 全歷史對帳 0 差異）；台股未定那根標「Yahoo 盤中值，尚未定案」（引擎 14:30 才定案）
//   市場結構（SMC，12-04 Yoda「分析線圖跟 SMC 是分開的頁面」；demo ta_SMC市場結構_demo.html 移植）：面板列〔SMC〕一顆（跟〔分析線圖〕並排、各自一顆鈕、一次開一個，view＝"smc"，記在 yoda_ta_view）；
//           面板開著才算、才畫：面板關＝圖上完全沒有 SMC。子項勾選在面板最上面一列（yoda_ta_smccat，預設前五個、缺口區（FVG）不勾）；不放〔圖層▾〕、不算進圖層數字，〔劇本〕只有型態。
//           偵測＝lib/ta-smc.js（跟 Python 參考實作對帳 0 差異；外部波段寬度照週期：日K／4H 10、1H 12、週K 8），只用已收完的 K；面板劇本＝lib/ta-smc-scen.js 空轉多／多轉空各三條（距離上限 6 倍平均波動），
//           只出文字、不畫示意 K；週K 不出劇本。FVG 只畫價位，不進任何條件（tests/ta_smc.cjs 守著）。用詞：結構轉多／轉空／延續，不寫英文術語（tests/ta_client_regress.cjs〔SMC〕那段守著）。
//   四步（空方／多方）11-24 永久刪（舊 localStorage yoda_ta_s4／yoda_ta_l4 載入時刪；守門見 tests/ta_client_regress.cjs）
//   反彈五階段／修正五階段（11-24）＋反彈五階段共振閃爍：12-03 Yoda 永久刪（不准重建；舊 localStorage yoda_ta_b5／yoda_ta_c5／yoda_ta_b5co_gone 載入時刪；守門見 tests/ta_client_regress.cjs）
//   劇本（11-24）：工具列「空轉多劇本」「多轉空劇本」一次只開一顆、再按收起（不記 localStorage）；週K 停用。按下才算（lib/ta-scenario.js，結果 memo），
//           圖右邊接半透明示意 K＋「今天」線＋四個子分頁（可能性高→低）＋圖下點位表與價位由來；示意 K 只上圖，不進回測、訊號、共振
//   抵扣價（11-30 Yoda）：劇本（任一顆）開著才畫；交易的三條 SMA 各在「下一根要扣掉的那根」實際 K 收盤畫黃色圓點＋週期（同一根合併「13／34」），
//           滑過看白話說明；算法 lib/ta-scenario.js deductionPoints；可見區間外不畫；EMA 沒有抵扣價 → 圖下一行小字
//   抵扣價推演（12-02 Yoda「我看不懂你在畫什麼」，demo ta_抵扣價推演_demo.html 移植；取代 12-01 均線臨界點的三層線）：工具列獨立開關〔抵扣價推演〕
//           （記 localStorage yoda_ta_cr，預設關；不綁劇本）。交易的三條 SMA、只用已收完的 K（lib/ta-critical.js）：圖上 a 現價（白）／b（紅，之後每根都收在高於 b → 第 k 根變多頭排列）／
//           c（綠，收在低於 c → 第 k 根變空頭排列）三條水平線＋右軸大標籤（畫面外改虛框加 ↑↓）＋圖上方三列摘要；〔開始模擬〕：拉近、右邊接未來 20 根，每 0.45 秒走一根
//           （小空心 K＝收在現價的推演 K、三條均線虛線往右延伸、黃色抵扣點移到下一根要扣掉的那根、旁邊寫短／中／長），〔暫停〕〔繼續〕〔再播一次〕〔重來〕；減少動態＝一次畫完；
//           換商品／週期（ChartArea 重掛）、換均線、多收完一根 K、關開關（再打開也從頭）都回到未模擬；切到其他分頁先停；模擬中先收起劇本的示意 K；
//           開推演時關鍵K 的名次字調淡（不跟黃色抵扣點搶）。圖下可收合回看統計（預設 N 根內不重複計）；EMA → 圖下一行小字、不硬算
//           12-02 審查：白話一律「高於／低於」（判法嚴格大於／小於）、b 進位 c 捨去到 2 位、現在已是排列寫「仍是／維持到」（lib/ta-critical crText）
//           12-02 Yoda「a／b／c 三種情況推演動畫、抵扣價移動要無段絲滑」：〔▶ a 現價不變〕〔▶ b 收在 b〕〔▶ c 收在 c〕三顆（同時只播一個、換情境從頭播、再按＝重播）＋〔暫停／繼續〕〔重播〕；
//           情境＝lib crScen（之後每根都收在 a／顯示的 b／顯示的 c，simPath 算三條 SMA）。播放用 requestAnimationFrame、以時間為準（每根 0.5 秒、線性），
//           不每幀 setState：KChart 只算好 20 根推演線／推演 K／三顆黃點的逐根座標（cr.g），會動的東西全畫在疊在 SVG 上的一張 canvas（每幀只重畫這張，
//           整張 SVG 不重新 layout／paint）；黃點在逐根座標間內插（lerpPts），第幾根與狀態字換根才改 DOM；React 只在播完／暫停時記整數根，每次 render 後 useLayoutEffect 再畫一次
//           12-02 審查：b／c 顯示價＝播放價（lib crShow，剛好落在門檻上再往外一檔）、摘要第幾根＝播放路徑第一次成排列；移動中黃點只畫在 canvas（SVG 黃點佔位不畫），
//           停下來（播完／停在整數根）才回 SVG（浮框、碰撞避讓照舊）；前兩幀只起算、單幀最多算 50ms；狀態字獨佔一列、暫停鈕播完只停用不拿掉（圖不上下跳）
//   工具列（12-03 demo ta_圖層選單_demo.html）：標記／關鍵K／止漲止跌／波段梯子／選擇權價位收進〔圖層▾〕勾選（key 不變、用不了的原因寫在列上）；
//           副圖改〔副圖▾〕單選；第 1 行 週期｜均線｜顯示（全部／多／空）｜圖層｜劇本｜抵扣價推演，第 2 行 副圖｜面板｜立刻更新。
// 資料全部來自 Python 計算引擎（ta-engine，契約見 docs/ta-engine-contract.md）；最後一根盤中未定只上圖，不進訊號與回測。

const TOK_KEY = "yoda_ta_jwt";
const RECENT_KEY = "yoda_ta_recent";
const RECENT_MAX = 15;
const TFS = [["1H", "1H"], ["4H", "4H"], ["D", "日K"], ["W", "週K"]];
const TF_ZH = { "1H": "1 小時 K", "4H": "4 小時 K", D: "日 K", W: "週 K" };
// 均線組（11-24 Yoda：按短／中／長＝把交易規則的均線換成這組 SMA，立即生效；圖上畫的三條＝交易用的三條）
const MA_SETS = [["short", "短", [5, 10, 20]], ["mid", "中", [8, 13, 34]], ["long", "長", [20, 60, 120]]];
// 參數剛好是某組 SMA → 那組的 key；EMA 或不屬於三組 → null（三顆都不亮）
function maSetOf(p) {
  const s = p && p.ma === "sma" && Array.isArray(p.ma_n) && MA_SETS.find((x) => x[2].join() === p.ma_n.join());
  return s ? s[0] : null;
}
const pickMaSet = (draft, k) => ({ ...draft, ma: "sma", ma_n: MA_SETS.find((x) => x[0] === k)[2].slice() });

// ───────── 小工具 ─────────
function fnum(x, nd = 2) {
  if (x === null || x === undefined || x === "") return "—";
  const v = Number(x);
  if (!Number.isFinite(v)) return String(x);
  if (Math.abs(v - Math.round(v)) < 1e-9 && Math.abs(v) >= 1) return String(Math.round(v));
  const s = v.toFixed(nd);
  return s.indexOf(".") >= 0 ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}
function fpct(x, sign = true) {
  if (x === null || x === undefined || x === "") return "—";
  const v = Number(x);
  if (!Number.isFinite(v)) return "—";
  return (sign && v > 0 ? "+" : "") + fnum(v) + "%";
}
function f1(x) { const v = Number(x); return x === null || x === undefined || !Number.isFinite(v) ? "—" : v.toFixed(1); }
function fvol(v, market) {
  const x = Number(v);
  if (v === null || v === undefined || !Number.isFinite(x)) return "—";
  if (market === "tw") return Math.round(x / 1000).toLocaleString("en-US");   // 股 → 張
  if (market === "fut") return Math.round(x).toLocaleString("en-US");        // 口
  return (x / 1e6).toFixed(1) + "M";
}
const volUnit = (market) => (market === "idx" ? "量（Yahoo 指數量）" : market === "tw" ? "量（張）" : market === "fut" ? "量（口）" : "量（股）");
// 指數（^TWII，11-19）的量是 Yahoo 自己的指數量：不是股、張、筆（單位未公開，只看相對大小）→ 不換算張、照原值 M 顯示
const volMkt = (d) => (g(d, "symbol", "type") === "INDEX" ? "idx" : g(d, "symbol", "market"));
// 沒有成交量（^SOX 指數）：引擎 has_volume=false，或舊回應沒這欄但定案 K 的量全是 null／0
const NOVOL_TXT = "此標的沒有成交量";
function noVolume(d) {
  if (!d || typeof d !== "object") return false;
  if (d.has_volume === false) return true;
  const v = g(d, "history", "v");
  return Array.isArray(v) && v.length > 0 && !hasVolume(v, d.bars_completed != null ? d.bars_completed : v.length);
}
// 標題列的市場標籤：台股／美股（·交易所·ETF）、美國期貨・CME、台灣期貨・TAIFEX、指數
function mktBadge(s) {
  if (!s || typeof s !== "object") return "";
  if (s.market === "fut") return (s.exchange === "TAIFEX" ? "台灣期貨・" : "美國期貨・") + (s.exchange || "CME");
  if (s.type === "INDEX") return "指數";
  return (s.market === "tw" ? "台股" : "美股") + (s.exchange ? "·" + s.exchange : "") + (s.type === "ETF" ? "·ETF" : "");
}
// 週期分頁：引擎有給 symbol.tfs（台指期／費半期＝["D","W"]）時其他週期停用並註明；舊回應沒有 tfs＝全部可用
const TWF_ONLY_TXT = "期交所只有日資料";
// 輸入框下拉的最近查過（11-13，取代左欄底部清單）：整塊 onMouseDown 擋掉，輸入框才不會先 blur 把清單收掉
// 台股（數字開頭的代號）名稱改用 zh（台股面板的中文名，/api/ta-rs op:names）；面板沒有的（ETF 等）只顯示代號，不用引擎的英文名
// 標題列（11-14）：台股有 zh 中文名就用，沒有照舊用引擎回的名稱；美股、期貨不變
const titleName = (s, code, zh) => (s.market === "tw" && zh && typeof zh[code] === "string" && zh[code] ? zh[code] : s.name || "");
const recentName = (r, zh) => (/^\d/.test(r.s) ? (zh && typeof zh[r.s] === "string" ? zh[r.s] : "") : r.n);
function RecentDrop({ items, hi, cur, onPick, onClear, zh }) {
  return (
    <div id="ta-dd" className="ta-dd" role="listbox" aria-label="最近查過" onMouseDown={(e) => e.preventDefault()}>
      {items.map((r, i) => { const n = recentName(r, zh); return (
        <div key={r.s} id={"ta-dd-" + i} role="option" aria-selected={i === hi} className={"ta-li" + (r.s === cur ? " on" : "") + (i === hi ? " hi" : "")} onClick={() => onPick(r.s)}>
          <div className="l1"><b className="mono">{r.s}</b><span className="nm" title={n}>{n}</span></div>
        </div>
      ); })}
      <div className="ta-ddfoot"><button type="button" className="ta-link" onClick={onClear}>清除紀錄</button></div>
    </div>
  );
}

// 共振閃爍（Yoda 11-23）：同一檔的 1H、4H 用面板規則回測（只用定案 K），同方向最近一次進場都在 8 小時內（以現在時間）→ 1H／4H 鈕一起閃
const MTF_WIN = 8 * 3600e3, MTF_TFS = ["1H", "4H"], GONE_KEY = "yoda_ta_blink_gone";
// 交易所當地時間 "YYYY-MM-DD HH:MM"（引擎契約）→ epoch 毫秒；兩次修正夏令時間
function tzMs(t, tz) {
  const m = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)/.exec(String(t || ""));
  if (!m) return NaN;
  const u = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]);
  try {
    const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
    const off = (x) => { const q = {}; for (const p of f.formatToParts(x)) q[p.type] = +p.value; return Date.UTC(q.year, q.month - 1, q.day, q.hour % 24, q.minute) - x; };
    return u - off(u - off(u));
  } catch (e) { return NaN; }
}
// 那根 K 收完的時間（11-23）：開始＋週期小時，遇收盤那段取收盤（台股 4H 13:00 那根到 13:30、美股 1H 15:30 到 16:00），不超過當天收盤
// 期貨（market fut，同引擎 _fut_1h／bars_4h）：18:00 開、隔天 17:00 收 → 上限 17:00，且只套在 17:00 前開始的 K（18:00 後的屬隔天交易日）
// shortcut: 美股提早收盤日（13:00 收）不認得，12:30／09:30 那根算到 13:30（多閃 30 分，跟引擎 end 一樣），要準得接休市日曆
const MTF_CLOSE = { "Asia/Taipei": "13:30", "America/New_York": "16:00" };
function barEnd(t, h, tz, mkt) {
  const s = tzMs(t, tz), e = s + h * 3600e3, cl = mkt === "fut" ? "17:00" : MTF_CLOSE[tz];
  const c = cl ? tzMs(String(t).slice(0, 10) + " " + cl, tz) : NaN;
  return c > s && c < e ? c : e;
}
function lastEntry(r, s) {   // 某方向最近一次進場的 K 時間（持倉中的那筆一定最新）
  if (r.open && r.open.side === s) return r.open.entry_t;
  for (let k = r.trades.length - 1; k >= 0; k--) if (r.trades[k].side === s) return r.trades[k].entry_t;
  return null;
}
// r1／r4＝backtest 結果；side＝訊號篩選（all 兩邊都看，同時成立取比較新的；none 全關不閃）→ {s, key, tip}｜null
function mtfBlink(r1, r4, tz, side, now, mkt) {
  if (!r1 || !r4) return null;
  let best = null;
  for (const s of side === "long" ? [1] : side === "short" ? [-1] : side === "none" ? [] : [1, -1]) {
    const t1 = lastEntry(r1, s), t4 = lastEntry(r4, s);
    if (!t1 || !t4) continue;
    const a = barEnd(t1, 1, tz, mkt), b = barEnd(t4, 4, tz, mkt);
    if (!(now - a <= MTF_WIN && now - b <= MTF_WIN)) continue;
    const nm = s === 1 ? "多進" : "空進", hm = (t) => String(t).slice(5, 16).replace("-", "/");
    if (!best || Math.min(a, b) > best.m) best = { s, m: Math.min(a, b), key: s + "|" + t1 + "|" + t4, tip: "1H " + nm + " " + hm(t1) + "、4H " + nm + " " + hm(t4) };
  }
  return best;
}
function readGone() { try { const a = JSON.parse(lsGet(GONE_KEY) || "[]"); return Array.isArray(a) ? a.filter((x) => typeof x === "string") : []; } catch (e) { return []; } }

function TfTabs({ tf, tfs, onPick, blink }) {
  const ok = Array.isArray(tfs) && tfs.length ? tfs : null;
  return (
    <div className="ta-seg" role="tablist" aria-label="週期">
      {TFS.map(([k, nm]) => {
        const off = !!ok && !ok.includes(k);
        const bl = !!blink && !off && MTF_TFS.includes(k);
        return (
          <button key={k} type="button" role="tab" aria-selected={tf === k} className={"ta-tab" + (tf === k ? " on" : "") + (bl ? " ta-blink " + (blink.s === 1 ? "b-up" : "b-dn") : "")} disabled={off}
            title={off ? TWF_ONLY_TXT : bl ? blink.tip : undefined} onClick={() => onPick(k)}>{nm}</button>
        );
      })}
      {ok && TFS.some(([k]) => !ok.includes(k)) ? <span className="ta-seglab ta-tfnote">{TWF_ONLY_TXT}</span> : null}
    </div>
  );
}
// 標題列下的期交所說明（台指期／費半期才有，欄位都可缺）：盤別、期交所暫時讀不到、同標的的指數版（費半期 → ^SOX）
function FutInfo({ s, onPick }) {
  if (!s || typeof s !== "object" || s.exchange !== "TAIFEX") return null;
  const see = s.see_also && typeof s.see_also === "object" && typeof s.see_also.code === "string" ? s.see_also : null;
  if (!see && !(typeof s.stale === "string" && s.stale)) return null;
  return (
    <div className="ta-finfo">
      {typeof s.stale === "string" && s.stale ? <span className="ta-chip warn">{s.stale}</span> : null}
      {see ? <span className="ta-fsee">{typeof see.text === "string" ? see.text : see.code}<button type="button" className="ta-link" onClick={() => onPick(see.code)}>改看 {see.code}</button></span> : null}
    </div>
  );
}
function ud(x) { const v = Number(x); return x === null || x === undefined || !Number.isFinite(v) || v === 0 ? "" : v > 0 ? "up" : "dn"; }
function g(o, ...path) { let x = o; for (const p of path) { if (!x || typeof x !== "object") return undefined; x = x[p]; } return x; }
function nz(x) { return x === null || x === undefined || x === "" ? null : Number(x); }
const has = (v) => v !== null && v !== undefined && v !== "";
const txt = (v) => (has(v) ? (typeof v === "object" ? JSON.stringify(v) : String(v)) : "—");
const md = (t) => String(t || "").slice(5);   // 2026-11-06 → 11-06；2026-11-06 13:00 → 11-06 13:00
function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
// 票過了一半壽命（或不是 aud:'ta' 長效票、或讀不出期限）→ 該問 status 續票；只看期限、不驗簽（驗簽在伺服器）
function pastHalf(t) {
  try {
    const p = JSON.parse(atob(String(t).split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return p.aud !== "ta" || !(p.iat && p.exp) || Date.now() / 1000 - p.iat >= (p.exp - p.iat) / 2;
  } catch (e) { return !!t; }
}
function lsSet(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
// 最近查過：s／n 一律收成字串（物件直接放進 JSX 會讓整頁崩潰＝React #31）
function cleanRecent(a) { return Array.isArray(a) ? a.filter((x) => x && typeof x.s === "string" && x.s).map((x) => ({ s: x.s, n: typeof x.n === "string" ? x.n : "" })) : []; }
function readRecent() { try { return cleanRecent(JSON.parse(lsGet(RECENT_KEY) || "[]")); } catch (e) { return []; } }
// 圖表區的保險：某一塊 render 丟例外時只把那一塊換成錯誤摘要，登入框、左欄、其他區塊照常；reset 一換（新資料／新參數）就重試
class Boundary extends Component {
  constructor(props) { super(props); this.state = { err: null, reset: props.reset }; }
  static getDerivedStateFromError(err) { return { err }; }
  static getDerivedStateFromProps(p, s) { return p.reset !== s.reset ? { err: null, reset: p.reset } : null; }
  componentDidCatch(err) { console.error("[ta] 區塊顯示失敗", err); }
  render() {
    const e = this.state.err;
    if (!e) return this.props.children;
    return <div className="ta-err" role="alert"><span>這一塊顯示失敗：{String((e && e.message) || e).slice(0, 200)}（重新整理頁面，或換一檔再試）</span></div>;
  }
}
// 標題列用的數字；在所有 Boundary 外面算，所以資料格式怪也不能丟例外（bars 不是陣列、symbol 不是物件）
function headInfo(d) {
  const bars = (Array.isArray(g(d, "chart", "bars")) ? d.chart.bars : []).filter((b) => b && typeof b === "object");
  const fin = bars.filter((b) => b.final !== false);
  const lastB = fin[fin.length - 1], prevB = fin[fin.length - 2];
  const chg = lastB && prevB && prevB.c ? (lastB.c / prevB.c - 1) * 100 : null;
  const unfB = bars.length && bars[bars.length - 1].final === false ? bars[bars.length - 1] : null;
  const symInfo = d && d.symbol && typeof d.symbol === "object" ? d.symbol : {};
  return { lastB, chg, unfB, symInfo };
}
function readHash() {
  try {
    const q = new URLSearchParams((location.hash || "").replace(/^#/, ""));
    return { s: (q.get("s") || "").trim().toUpperCase(), tf: q.get("tf") || "" };
  } catch (e) { return { s: "", tf: "" }; }
}

// ───────── 可排序表格（每一欄都能排序）─────────
function SortTable({ cols, rows, rowKey, className, rowClass, onRow, init }) {   // init＝[第幾欄, 1 升／-1 降]：一開始就照這欄排（表頭帶箭頭）
  const [sk, setSk] = useState(init ? init[0] : null);
  const [dir, setDir] = useState(init ? init[1] : 1);
  const sorted = useMemo(() => {
    if (sk === null) return rows;
    const c = cols[sk];
    const val = (r) => (c.sort ? c.sort(r) : null);
    const out = rows.slice();
    out.sort((a, b) => {
      const x = val(a), y = val(b);
      const xn = x === null || x === undefined || x === "" || (typeof x === "number" && !Number.isFinite(x));
      const yn = y === null || y === undefined || y === "" || (typeof y === "number" && !Number.isFinite(y));
      if (xn && yn) return 0;
      if (xn) return 1;           // 空值一律排最後
      if (yn) return -1;
      if (typeof x === "number" && typeof y === "number") return (x - y) * dir;
      return String(x).localeCompare(String(y), "zh-Hant", { numeric: true }) * dir;
    });
    return out;
  }, [rows, cols, sk, dir]);
  const click = (i) => {
    if (sk === i) setDir(-dir);
    else { setSk(i); setDir(cols[i].num ? -1 : 1); }
  };
  return (
    <table className={"ta-tbl " + (className || "")}>
      <thead>
        <tr>
          {cols.map((c, i) => (
            <th key={i} className={c.num ? "r" : ""} onClick={() => click(i)} title={c.title || "點一下排序"}>
              {c.label}
              {sk === i ? <span className="arr">{dir > 0 ? "▲" : "▼"}</span> : null}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {sorted.map((r, ri) => (
          <tr key={rowKey ? rowKey(r) : ri} className={rowClass ? rowClass(r) : ""} onClick={onRow ? () => onRow(r) : undefined}>
            {cols.map((c, i) => (
              <td key={i} className={(c.num ? "r " : "") + (c.cls || "")}>{c.render(r)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ───────── K 線圖（同 ta_local 的記號語言；底色固定深色，白色撐壓線才看得見）─────────
const K_UP = "#e0525e", K_DN = "#3fae7a", GOLD = "#ffc94a";
const MA_COL = ["#ff4d4f", "#f5c518", "#3d8bfd"];   // 均線由短到長：紅、黃、藍（Yoda 2026-11-09）
const EMA_COL = "#ff5ce1";
const YR_COL = "#b9a3ff";   // 年線 SMA240（11-19）：日K 常駐細線；週K 對應 52 週線 SMA52（11-19）；不屬於均線組、不進交易計算
const TR_STOP = "#ff4d4d", TR_ENT = "#9ad0ff";
const SC_COL = { entry: "#c4b5fd", stop: "#e879f9", ex1: "#a78bfa", ex2: "#a78bfa" };   // 劇本價位線（紫色系，深色底看得清楚；跟策略的 TR_STOP／TR_ENT 分開）
const LINE_STYLE = { stop: [TR_STOP, "5 3"], open_entry: [TR_ENT, ""], open_stop: [TR_STOP, "5 3"] };
const MARKS = "①②③④⑤";
function mark(rank) { return rank >= 1 && rank <= MARKS.length ? MARKS[rank - 1] : String(rank || "?"); }

// 整段歷史（history 每欄一個陣列）→ 圖用的 K；沒有 history 就只有引擎的 chart.bars。k0＝chart.bars[0] 在整段裡的位置
function fullSeries(d) {
  const cb = g(d, "chart", "bars") || [], h = d.history;
  if (!h || !Array.isArray(h.c) || h.c.length < cb.length) return { bars: cb, c: cb.map((b) => Number(b.c)), k0: 0 };
  const N = h.c.length, nf = d.bars_completed != null ? d.bars_completed : N, bars = new Array(N);
  for (let i = 0; i < N; i++) bars[i] = { t: h.t[i], o: h.o[i], h: h.h[i], l: h.l[i], c: h.c[i], v: h.v ? h.v[i] : null, final: i < nf };
  return { bars, c: h.c.map(Number), k0: N - cb.length };
}

// 全頁價位寫法（12-05 B1）：跟〔分析線圖〕〔SMC〕同一套 lib fmtPx（這檔現價 ≥1000 寫整數、其他寫 2 位）＝同一檔同一個價位全頁只有一種寫法。
//   ref＝現價＝最後一根已收完 K 的收盤（同 an.px、SMC 的現價；跟 fullSeries／anOf 同一個 nf）。只改顯示、不改拿來算的值；
//   不走這套：交易規則回測（圖上進出場字、持倉標籤、浮框、表）、選擇權、頁首報價列、縱軸刻度、距離（損益點數、刺破、容差、ATR）、量
function pxRefOf(d) {
  const cb = g(d, "chart", "bars"), h = d && d.history, cbn = Array.isArray(cb) ? cb.length : 0;
  const c = h && Array.isArray(h.c) && h.c.length >= cbn ? h.c : (cb || []).map((b) => b.c), nf = d && d.bars_completed != null ? Math.min(d.bars_completed, c.length) : c.length;
  return nf > 0 ? Number(c[nf - 1]) : null;
}
const pxBy = (ref) => (x) => (x == null || x === "" || !Number.isFinite(Number(x)) ? "—" : fmtPx(Number(x), ref));
// 衍生的中點（50% 平衡價、區間的 50%、0.62／0.79 回檔區）：照這套位數不是剛好＝四捨五入、前面加「約」（同 SMC 面板）
const pxYue = (fp) => (x) => { const s = fp(x); return s !== "—" && Math.abs(Number(s.replace(/,/g, "")) - Number(x)) > 1e-9 ? "約 " + s : s; };
// lib 印好的字（型態劇本的條件、由來、算不出的原因）裡的價位改寫成這套：千分位數字、前面不是中英文字（出場1、SMA20 不算）、
//   後面不接 倍／%／根／條／ATR…、不在日期時間裡、不是「第／前／近 N」
const PX_TXT = /(?<![\p{Script=Han}\d.,:\-A-Za-z])(?<!(?:第|前|近) )(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?![\d.,:\-A-Za-z]| ?(?:倍|%|根|條|小時|天|週|個|次|ATR|點))/gu;
const pxTxt = (s, fp) => String(s == null ? "" : s).replace(PX_TXT, (m) => fp(Number(m.replace(/,/g, ""))));

// 引擎 overlays.gaps（cols＋enums＋rows，整段歷史、i＝history 絕對位置）→ 每筆一個物件，補上日期
function decodeGaps(G, bars) {
  if (!G || !Array.isArray(G.cols) || !Array.isArray(G.rows)) return [];
  const en = G.enums || {}, tAt = (i) => (i != null && bars[i] ? bars[i].t : null);
  return G.rows.map((r) => {
    const x = {};
    G.cols.forEach((c, k) => { const v = r[k]; x[c] = en[c] && v != null ? en[c][v] : v; });
    x.date = tAt(x.i); x.fill_date = tAt(x.fill_i);
    return x;
  });
}

// 缺口一律只說「缺口」不分類（Yoda 12-02）：引擎的 type／type_short 照算照傳（給其他程式），頁面只看方向＋島狀反轉；notes 只留守住／壓住兩句
const isIslGap = (x) => !!(x && (x.island || x.type_short === "島"));
const gapName = (x) => (x.dir === "up" ? "向上缺口" : "向下缺口") + (isIslGap(x) ? "・島" : "");
const GAP_NOTES = ["缺口守住，洗盤後可能發動", "缺口壓住，反彈後可能續跌"];
const gapNotes = (x) => [].concat((x && x.notes) || []).filter((s) => GAP_NOTES.includes(s));

// 關鍵K（11-23）：已定案 K 的 keyKEvents（ev）＋目前（最後定案那根之後）的前五大量（cur＝圖上白框＝③ 5 列，方案 A 12-03）；j／k＝history 絕對位置
function keyKAll(full, nf) {
  const n = Math.min(nf, full.bars.length), col = (f) => full.bars.slice(0, n).map((x) => (x[f] == null ? NaN : Number(x[f])));
  const H = col("h"), L = col("l"), C = col("c"), V = col("v");
  return { ev: keyKEvents(H, L, C, V, n), cur: bigVolIdx(V, n).map((j, r) => ({ j, rank: r + 1 })), H, L, C, V, n, t: full.bars.slice(0, n).map((x) => x.t) };
}

// K 線圖畫整段歷史的 [a, b) 這一段；Y 軸依區間內高低。K 棒與量柱併成幾條 path（1H 五千根拖曳才不卡）
// 框選放大（11-23，只桌機；滾輪縮放 11-24 取消，滾輪在圖上＝一般頁面捲動）：KW／KL／KR＝K 線圖 viewBox 寬與價格區左右留白，ChartArea 用來把滑鼠位置換成第幾根
// KH＝KChart 的 T+PH+GP+VH+B（全螢幕時用它和容器寬高反推 viewBox 寬）；開副圖再加 SUB_H（間隔 14＋副圖 SUB_PH）
const KW = 1000, KH = 526, KL = 62, KR = 178, ZOOM_MIN = 10;
const SUB_PH = 92, SUB_H = 14 + SUB_PH;
// 同一張 K 線第二期（12-03）：副圖線色（K 線圖底色固定深色，同波段訊號頁深色版）、梯子標記紅（亮＝紅）、選擇權價位線
const SW_COL = { top: "#d58cff", bot: "#3fd0c0", temp: "#6fa8e6" }, LAD_COL = "#ff5f6b", OL_COL = { k: "#7fd1ff", be: "#ffb347" };
// 梯子各階：[帳本條件代碼, 圖上字, 頂部(標 K 上方), 梯子說明]
const LAD = [["bear_15a", "反彈", 0, "底部：反彈 → 止跌 → 回升 → 翻多（第 1 階）"], ["bear_止跌", "止跌", 0, "底部：反彈 → 止跌 → 回升 → 翻多（第 2 階）"],
  ["bear_另", "回升", 0, "底部：反彈 → 止跌 → 回升 → 翻多（第 3 階）"], ["bear_翻多", "翻多", 0, "底部：反彈 → 止跌 → 回升 → 翻多（第 4 階）"],
  ["bull_另", "轉弱", 1, "頂部：轉弱確認 → 翻空（第 1 階）"], ["bull_翻多", "翻空", 1, "頂部：轉弱確認 → 翻空（第 2 階）"]];
// 非全螢幕縮進畫面時 viewBox 最寬 1.6 倍（圖上字至少 6 成大；再矮就讓導覽列在 K 線區裡捲，價格區照樣整塊看得到）
const KW_FIT = 1600;

// 圖寬（viewBox 寬，12-05 B2）：照整欄 .ta-pane 的高反推＝開任何面板都跟線圖同一個值（上面那格 K 線區自己捲，圖不縮）。
//   top＝圖框頂到欄頂（開面板時加回上面那格的捲動量＝跟線圖時同一個數）；below＝圖下示意那行與導覽列
//   平常照沒開副圖的高度算寬：開副圖字不縮，放不下就讓導覽列在 K 線區裡捲（審查 12-03）；全螢幕整張塞進一個畫面
function kwMeasure(el, pane, fs, kh) {
  const kreg = pane.classList.contains("ta-sp") ? el.closest(".ta-kreg") : null;
  const top = el.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop + (kreg ? kreg.scrollTop : 0);
  let below = 0;
  for (let s = el.nextElementSibling; s && /ta-scfoot|ta-navw/.test(s.className); s = s.nextElementSibling) below += s.offsetHeight;
  const h = Math.max(fs ? 300 : 160, pane.clientHeight - top - below - 28);
  return Math.min(fs ? Infinity : KW_FIT, Math.max(KW, Math.round(((fs ? kh : KH) * el.clientWidth) / h)));
}

// 抵扣價推演（12-02）：b 紅、a 白（K 線圖底色固定深色）、c 綠；往後推 20 根、動畫每根 0.45 秒
const CR_U = "#ff5a66", CR_D = "#3fcf86", CR_A = "#e6e9ee", CR_H = 20, CR_MS = 500;
const crUnit = (tf) => (tf === "D" ? "天" : tf === "W" ? "週" : "根");   // 週K 一根＝一週、1H／4H 一根不是一天
// 狀態一句、摘要與線旁白話：lib/ta-critical 的 stateTxt／pathTxt／crText（demo 同一份）
// 推演第 k 根的浮動說明（r＝crit 結果或 crScen 情境；b／c 情境寫「收在 b 價」）
// fp＝全頁價位寫法（pxBy）；b／c 是門檻（lib crShow：b 無條件進位、c 無條件捨去），寫成整數時也照方向取整（收在寫出來的價一定越過門檻），不四捨五入
const CR_BC = new WeakMap();   // r.C（crit 與 crScen 共用同一個收盤陣列）→ [b, c] 顯示價
function crFp(r, fp) {
  if (fp(0.4) !== "0") return fp;   // 寫 2 位小數＝b／c 本來就是取到 0.01 的顯示價
  let bc = CR_BC.get(r.C);
  if (!bc) { const b = crShow(r, 1), c = crShow(r, -1); bc = [b && b.v, c && c.v]; CR_BC.set(r.C, bc); }
  // 推演出來的均線（20 根同價的 SMA）有浮點誤差：差在 1e-6×|v| 內就算同一價，照方向取整（12-05 B 線驗證：同句「收在 b 27,492」三條均線不能寫 27,491）
  const near = (v, t) => t != null && Math.abs(v - t) <= 1e-6 * Math.abs(v);
  return (v) => fp(v == null ? v : near(v, bc[0]) ? Math.ceil(bc[0]) : near(v, bc[1]) ? Math.floor(bc[1]) : v);
}
const crWho = (r, u, fp = pxBy(null)) => "每" + u + "都收在" + (r.sc && r.sc !== "a" ? " " + r.sc + " " : "現價 ") + crFp(r, fp)(r.close);
function crInfo(r, k, u, fp = pxBy(null)) {
  const q = r.path[k - 1];
  return { title: "第 " + k + " " + u + "（假設" + crWho(r, u, fp) + "）", sub: pathTxt(r, k), cls: "cr",
    rows: r.ns.map((N, j) => ["短中長"[j] + "均線 SMA" + N, crFp(r, fp)(q.ma[j])]) };
}

// 播放中「第 k 根」與那根三條均線值／狀態（React 首畫與 rAF 直接改 DOM 共用同一份字）
function crStat(s, k, u, fp = pxBy(null)) {
  const who = s.sc + " " + crWho(s, u, fp) + "：";
  if (!k) return ["第 0 " + u + "／" + CR_H, who + "從今天出發"];
  const m = s.path[k - 1].ma, f = crFp(s, fp);
  return ["第 " + k + " " + u + "／" + CR_H, who + pathTxt(s, k) + "｜短 " + f(m[0]) + "・中 " + f(m[1]) + "・長 " + f(m[2])];
}

// 止漲訊號（12-02）：說明浮框白話＋回測結論（五個標的八種型態都沒有「有效」）
// 12-03 Yoda「止漲改綠色系列，止跌改紅色系列」（台灣紅漲綠跌）：確認＝深綠／紅（字＋虛線＋同段確認的點）、等待中＝淡綠／淡紅點、被推翻＝灰點；
// 色值跟圖上既有的色分得開（深底 #0b0f15 對比：#1fbf3f 7.8、#c2f5b0 15.5、#ff2a2a 5.1、#ffc2c2 12.6；離 K 棒綠 #3fae7a／關鍵K 綠字 #6fd6a0、梯子紅字 #ff5f6b／關鍵K 紅字 #ff8f96 都夠遠）
const KS_COL = { pending: "#c2f5b0", confirm: "#1fbf3f", release: "#8b96a5" }, KS_STN = { pending: "等待中", confirm: "確認", release: "被推翻" };
const KF_COL = { pending: "#ffc2c2", confirm: "#ff2a2a", release: "#8b96a5" }, KF_STN = { pending: "等待中", confirm: "確認", release: "被推翻" };
const KS_DESC = {
  upper_shadow: "上影線比實體長，盤中衝高後被賣回", doji: "開盤、收盤幾乎一樣，買賣力道拉平", spinning: "實體很小、上下都有影線，力道變弱",
  long_black: "一根大黑 K，收在當天低檔附近", hanging: "漲了一段後出現下影線長、實體小的 K 棒", engulf: "黑 K 實體把前一根的紅 K 整根包住",
  dark_cloud: "開高後一路收進前一根紅 K 實體的一半以下", evening_star: "紅 K、小實體、黑 K 三根連起來，漲勢停住後轉跌", island_top: "跳空上去後又跳空下來，中間的 K 棒像一座孤島",
};
const KS_NOTE = "回測台股加權、標普 500、那指一百、費半、台積電五個標的，八種型態都沒有「有效」；只能當「該開始注意」，不是賣訊號";
const KF_DESC = {
  lower_shadow: "下影線比實體長，盤中殺低後被買回", doji: "開盤、收盤幾乎一樣，買賣力道拉平", spinning: "實體很小、上下都有影線，力道變弱",
  long_red: "一根大紅 K，收在當天高檔附近", inv_hammer: "跌了一段後出現上影線長、實體小的 K 棒", engulf_bull: "紅 K 實體把前一根的黑 K 整根包住",
  piercing: "開低後一路收進前一根黑 K 實體的一半以上", morning_star: "黑 K、小實體、紅 K 三根連起來，跌勢停住後轉漲", island_bottom: "跳空下去後又跳空上來，中間的 K 棒像一座孤島",
};
const KF_NOTE = "止跌訊號只是 K 線出現可能止跌的型態，提醒該開始注意；過去回測確認後的表現跟一般低檔日差不多，不能當買進訊號。";
const KS_BTN = "K 線止漲／止跌訊號：止漲只標高檔（K 上方）、綠字＝確認（下方綠線連到確認那根 ▲）；止跌只標低檔（K 下方）、紅字＝確認（上方紅線連到確認那根 ▼）。"
  + "前面 10 根內已有同方向確認字的改深綠／紅點；淡綠／淡紅點＝等待中、灰點＝被推翻，滑過看說明。" + KS_NOTE + "。" + KF_NOTE;
const KS_ONLY_D = "止漲止跌只在日K顯示（回測只做日K）";
function ksInfo(e, bars, tf, nf, fp = pxBy(null)) {
  const u = tf === "D" ? "天" : tf === "W" ? "週" : "根", ma = tf === "D" ? "五日線、十日線" : "MA5、MA10", n = e.si != null ? e.si - e.i : null, left = (nf != null ? Math.min(nf, bars.length) : bars.length) - 1 - e.i;
  const sd = e.si != null && bars[e.si] ? String(bars[e.si].t) : "";
  const st = e.stage === "confirm" ? "之後第 " + n + " " + u + "（" + sd + "）收盤同時跌破" + ma + "和這根低點 " + fp(e.lo) + "＝確認"
    : e.stage === "release" ? "之後第 " + n + " " + u + "（" + sd + "）收盤站上 " + fp(e.hi) + "（這組 K 線最高）＝被推翻"
    : left >= 10 ? "之後 10 " + u + "內既沒跌破" + ma + "和這根低點 " + fp(e.lo) + "，也沒站上 " + fp(e.hi) + "＝等待中（10 " + u + "內沒有結果）"
    : "到最新（之後第 " + left + " " + u + "）還沒確認也沒被推翻：10 " + u + "內收盤同時跌破" + ma + "和 " + fp(e.lo) + "＝確認；先站上 " + fp(e.hi) + "＝被推翻";
  return { title: String(e.t) + "｜止漲訊號・" + e.label, status: KS_STN[e.stage], sub: KS_DESC[e.type] || "", cls: "ks-" + e.stage,
    rows: [...(e.stage === "confirm" ? [["訊號日", String(e.t) + "（" + e.label + "）"]] : []), ...(e.near ? [["同一段前面已有確認", String(e.near.t) + " " + e.near.label]] : []), ["三段式", st], ["位置", "前一" + u + "在高檔（連漲 ≥5 " + u + "，或離 60 " + u + "最低 ≥ 6 倍 ATR）"], ["注意", KS_NOTE]] };
}
// 止跌訊號說明（12-03）：hi＝確認門檻（訊號日最高）、lo＝推翻門檻（組合最低）
function kfInfo(e, bars, tf, nf, fp = pxBy(null)) {
  const u = tf === "D" ? "天" : tf === "W" ? "週" : "根", ma = tf === "D" ? "五日線、十日線" : "MA5、MA10", n = e.si != null ? e.si - e.i : null, left = (nf != null ? Math.min(nf, bars.length) : bars.length) - 1 - e.i;
  const sd = e.si != null && bars[e.si] ? String(bars[e.si].t) : "", hi = fp(e.hi), lo = fp(e.lo);
  const st = e.stage === "confirm" ? "之後第 " + n + " " + u + "（" + sd + "）收盤同時站上" + ma + "和 " + hi + "＝確認"
    : e.stage === "release" ? "之後第 " + n + " " + u + "（" + sd + "）收盤跌破 " + lo + "＝被推翻"
    : left >= 10 ? "之後 10 " + u + "內既沒站上" + ma + "和 " + hi + "，也沒跌破 " + lo + "＝等待中（10 " + u + "內沒有結果）"
    : "到最新（之後第 " + left + " " + u + "）還沒確認也沒被推翻：10 " + u + "內收盤同時站上" + ma + "和 " + hi + "＝確認；先跌破 " + lo + "＝被推翻";
  return { title: String(e.t) + "｜止跌訊號・" + e.label, status: KF_STN[e.stage], sub: KF_DESC[e.type] || "", cls: "kf-" + e.stage,
    rows: [["訊號日", String(e.t) + "（" + e.label + "）"], ...(e.near ? [["同一段前面已有確認", String(e.near.t) + " " + e.near.label]] : []),
      ["確認門檻", "訊號日最高 " + hi], ["推翻門檻", "組合最低 " + lo], ["三段式", st], ["位置", "前一" + u + "在低檔（連跌 ≥5 " + u + "，或離 60 " + u + "最高 ≥ 6 倍 ATR）"], ["注意", KF_NOTE]] };
}
// 小點 [x, y, info] 裡離 (px, py) 最近那顆的 info（手機感應圈互疊時用）
let ksLastP = null;   // 最近一次 pointerdown [clientX, clientY, timeStamp]（KChart near() 用）
function ksNear(list, px, py) {
  let best = null, bd = Infinity;
  for (const [x, y, info] of list) { const d = (x - px) ** 2 + (y - py) ** 2; if (d < bd) { bd = d; best = info; } }
  return best;
}

function KChart({ d, full, smas, yr, a, b, onTip, gaps, islands, rolls, brush, mkOn = true, sr = null, kk = null, sc = null, dd = null, cr = null, ks = null, ext = 0, w = KW, sub = null, lad = null, ol = null, smc = null }) {
  const ch = d.chart || {};
  const bars = full.bars.slice(a, b), n = bars.length;
  if (n < 2) return <div className="ta-nochart">沒有 K 線資料</div>;
  const fp = pxBy(pxRefOf(d)), fpY = pxYue(fp);   // 全頁價位寫法（12-05 B1）；fpY＝衍生的中點（不是剛好加「約」）
  const market = volMkt(d);
  const intra = d.tf === "1H" || d.tf === "4H";
  const oi = (i) => (i == null ? null : i - a);   // 缺口、島的 i 都是整段 history 的絕對位置
  const srl = sr ? sr.rows : [];   // 〔支撐壓力〕圖層（12-04，lib/ta-analyze pickLevels，已照勾選的類別挑好）
  const trd = d.trade || {};
  const tlines = (trd.lines || []).filter((ln) => (ln.i1 == null || ln.i1 >= a) && (ln.i0 == null || ln.i0 < b));
  const marks = (trd.markers || []).filter((m) => m.i != null && m.i >= a && m.i < b);
  const W = w, L = KL, R = KR, T = 16, PH = 400, GP = 14, VH = 72, B = 24, SH = SUB_PH;
  const H = T + PH + GP + VH + (sub ? SUB_H : 0) + B, pw = W - L - R, xr = L + pw;
  const vals = [];
  for (const x of bars) { if (x.h != null) vals.push(x.h); if (x.l != null) vals.push(x.l); }
  if (!vals.length) return <div className="ta-nochart">沒有 K 線資料</div>;
  let lo = Math.min(...vals), hi = Math.max(...vals);
  // 撐壓、進出場的線離 K 棒太遠就不撐大座標：線裁掉、右側標籤貼邊加 ↑／↓；一律跟 K 棒本身的範圍比（12-04 審查：跟撐大後的比會一條接一條連鎖撐開，蠟燭被擠扁）
  const reach = (hi - lo) * 0.2, lo0 = lo, hi0 = hi;
  // 劇本（11-24）：sc＝{at（第一根示意 K 的位置）, dir, name, plan}；有觸發價的規劃點畫虛線（從「今天」到右緣），線與標籤都在成交價 r.p（＝點位表；觸發價寫在條件裡）
  const scL = sc ? sc.plan.filter((r) => r.level != null && r.p != null) : [];
  // 抵扣價推演（12-02）：cr＝{ at（未來第 1 根的位置＝最後一根已收完的 K 的下一格）, r（lib/ta-critical crit）, u（天／週／根）, sk（播放記下的整數根）, on（按過播放）, s（播放中的情境 crScen，沒給＝a） }；
  // ext＝右邊多留的空格（未來區還沒有 K 的那幾根）；a／b／c 跟撐壓一樣，離 K 太遠不撐大座標（右軸虛框＋↑↓）；已走過的推演均線要看得到
  const bE = b + ext;
  const crF = cr ? crFp(cr.r, fp) : null, crT = cr ? crText(cr.r, cr.u, crF) : null;   // b 無條件進位、c 無條件捨去（顯示的價）
  const crV = cr ? [["b", crT.bv, CR_U], ["a", cr.r.close, CR_A], ["c", crT.cv, CR_D]].filter((z) => z[1] != null) : [];
  const crS = cr && cr.on ? cr.s || cr.r : null, crP = crS ? crS.path : [];   // 播放：20 根推演整段先畫好，用 clipPath 剪到播放位置（rAF 改剪裁寬度，不重畫）
  for (const y of [...srl.flatMap((l) => [l.lo, l.hi]), ...tlines.map((ln) => ln.y), ...scL.map((r) => r.p), ...crV.map((z) => z[1]), ...crP.flatMap((q) => q.ma), ...(ol || []).map((z) => z.p)]) {
    if (y != null && y >= lo0 - reach && y <= hi0 + reach) { lo = Math.min(lo, y); hi = Math.max(hi, y); }
  }
  const pad = (hi - lo) * 0.05 || hi * 0.01 || 1;
  lo -= pad; hi += pad;
  const step = pw / (n + ext), bw = Math.max(1.2, step * 0.62);
  const Y = (p) => T + ((hi - p) / (hi - lo)) * PH;
  const X = (i) => L + step * (i + 0.5);
  const XL = (i) => (i == null || i < 0 ? L : X(i));   // 在區間左邊 → 從左緣畫起
  let vmax = 1;
  for (const x of bars) { const v = Number(x.v) || 0; if (v > vmax) vmax = v; }
  const VB = T + PH + GP + VH;
  const VY = (v) => VB - (v / vmax) * VH;
  const cid = "tac-" + String(g(d, "symbol", "yahoo") || "x").replace(/[^0-9A-Za-z]/g, "_") + d.tf;
  const clip = "url(#" + cid + ")";
  const els = [];
  // 格線＋價格軸＋時間軸（標籤間距跟著區間根數變）
  for (let k = 0; k < 6; k++) {
    const p = lo + ((hi - lo) * (k + 0.5)) / 6, y = Y(p);
    els.push(<line key={"g" + k} className="grid" x1={L} x2={xr} y1={y} y2={y} />);
    els.push(<text key={"gt" + k} className="ax" x={L - 6} y={y + 4} textAnchor="end">{fnum(p, hi - lo < 50 ? 1 : 0)}</text>);
  }
  els.push(<line key="vbase" className="grid" x1={L} x2={xr} y1={VB} y2={VB} />);
  // 示意區：很淡的底＋虛線框（K 線圖底色深）；跟實際 K 之間畫「今天」直線
  const scX = sc && sc.at < b ? (sc.at > a ? X(sc.at - a) - step / 2 : L) : null;
  if (scX != null) {
    els.push(<rect key="scbox" className="sc-box" x={scX} y={T} width={xr - scX} height={VB - T} fill="#9fb0c4" fillOpacity=".022" stroke="#9fb0c4" strokeOpacity=".32" strokeDasharray="5 4" pointerEvents="none" data-sim="" />);
    if (sc.at > a) {
      els.push(<line key="sctoday" className="sc-today" x1={scX} x2={scX} y1={T - 2} y2={VB} stroke="#ffffff" strokeWidth="1.4" strokeOpacity=".9" pointerEvents="none" data-today="" />);
      els.push(<text key="sctodayt" className="sc-todayt" x={scX - 5} y={T + 26} textAnchor="end">{"今天 " + md(full.bars[sc.at - 1].t)}</text>);
    }
    els.push(<text key="scsim" className="sc-simt" x={scX + 6} y={T + 26}>示意 K →</text>);
  }
  // 抵扣價推演的未來區（按過開始模擬才有）：淡底＋分隔虛線（劇本開著＝示意區已有框，不另畫）；走過的每根一塊感應區，滑過看那一根三條均線的值（壓在 K 棒與記號下面）
  const crX = cr && cr.on && cr.at < bE ? (cr.at > a ? X(cr.at - a) - step / 2 : L) : null;
  if (crX != null) {
    if (!sc) {
      els.push(<rect key="crz" className="cr-zone" x={crX} y={T} width={Math.max(0, xr - crX)} height={PH} fill="#9fb0c4" fillOpacity=".06" pointerEvents="none" />);
      if (cr.at > a) els.push(<line key="crsep" className="cr-sep" x1={crX} x2={crX} y1={T} y2={T + PH} stroke="#9aa4b2" strokeWidth="1" strokeDasharray="4 4" pointerEvents="none" />);
    }
    for (let k = 1; k <= cr.sk; k++) {
      const i = cr.at + k - 1;
      if (i < a || i >= bE) continue;
      const info = crInfo(crS, k, cr.u, fp);
      els.push(<rect key={"crh" + k} className="cr-hit" data-tip="cr" data-k={k} x={X(i - a) - step / 2} y={T} width={step} height={PH} fill="transparent"
        onMouseEnter={(e) => onTip && onTip("cr", info, e, false)} onMouseLeave={() => onTip && onTip(null)} onClick={(e) => { e.stopPropagation(); onTip && onTip("cr", info, e, true); }} />);
    }
  }
  const longD = !intra && n > 250;
  const tl = (i) => { const t = String(bars[i].t || ""); return intra ? (n > 200 ? t.slice(2, 10) : md(t)) : longD ? t.slice(0, 7) : i === 0 ? t.slice(2) : md(t); };
  const every = Math.max(1, Math.ceil(((n + ext) * 100) / pw));   // 未來區開著每根變窄，日期間距照實際寬度算
  for (let i = 0; i < n - every; i += every) els.push(<text key={"d" + i} className="ax" x={X(i)} y={H - 7} textAnchor="middle">{tl(i)}</text>);
  els.push(<text key="dl" className="ax" x={ext ? X(n - 1) + step / 2 : xr} y={H - 7} textAnchor="end">{longD ? String(bars[n - 1].t).slice(0, 10) : md(bars[n - 1].t)}</text>);
  const noVol = noVolume(d);
  if (noVol) els.push(<text key="nov" className="ax" data-novol="" x={L + pw / 2} y={T + PH + GP + VH / 2 + 4} textAnchor="middle">{NOVOL_TXT}</text>);
  else els.push(<text key="vl" className="ax" x={L - 6} y={T + PH + GP + 10} textAnchor="end">{market === "idx" ? "指數量" : market === "tw" ? "量（張）" : market === "fut" ? "量（口）" : "量"}</text>);
  // 圖上文字／記號佔的位置（缺口代號、島狀反轉的字、圖左上線名、進出場記號先放，進出場標籤再找不撞的位置）；tw＝字寬估計（中文 12、英數 6.8）
  const placed = [];
  const tw = (s) => [...s].reduce((w, ch) => w + (ch.charCodeAt(0) > 255 ? 12 : 6.8), 0);
  // 重疊面積（四邊各多留 1px，字的描邊才不會貼在一起）
  const hitArea = (bx) => placed.reduce((z, r) => z + Math.max(0, Math.min(bx[2], r[2] + 1) - Math.max(bx[0], r[0] - 1)) * Math.max(0, Math.min(bx[3], r[3] + 1) - Math.max(bx[1], r[1] - 1)), 0);
  const busyAt = (bx) => placed.some((p) => bx[0] < p[2] && bx[2] > p[0] && bx[1] < p[3] && bx[3] > p[1]);
  // 圖左上線名（三條均線、出場線、停損）：先佔位，後面的島狀反轉、盤中未定、進出場標籤才會避開；字最後才畫（蓋在 K 棒上面）
  const yrOn = !!yr && yr.slice(a, b).some(Number.isFinite);   // 不足 240／52 根那段 NaN 不畫；整個區間都不足就連線名都不寫
  const yrW = d.tf === "W", yrName = yrW ? "52 週線" : "年線";
  const ckey = [...smas.map(([m], k) => [m, MA_COL[k], ""]), ...(yrOn ? [[yrName, YR_COL, ""]] : []),
    ...(ch.exit_line ? [["出場線 " + (trd.p ? maName(trd.p, trd.p.exit_k) : ""), EMA_COL, ""]] : []), ...(marks.length || trd.open ? [["停損", TR_STOP, "4 3"]] : [])];
  const kels = [];
  let kx = L + 6;
  ckey.forEach(([s, col, dash], k) => {
    if (!s) return;
    kels.push(<line key={"ky" + k} x1={kx} x2={kx + 14} y1={T + 9} y2={T + 9} stroke={col} strokeWidth="2" strokeDasharray={dash || undefined} />);
    kels.push(<text key={"kyt" + k} className="ckey" x={kx + 18} y={T + 13} style={{ fill: col }}>{s}</text>);
    placed.push([kx, T + 1, kx + 18 + tw(s), T + 15]);
    kx += 26 + tw(s);
  });
  // 止漲止跌顏色說明（12-03）：ks 只在開關開＋日K 才有值；接在線名後面，同一列放不下換第二列。[字]＝灰字、[色, 字]＝色點＋同色字
  if (ks) {
    const lg = [["止漲"], [KS_COL.confirm, "確認"], [KS_COL.pending, "等待"], ["｜止跌"], [KF_COL.confirm, "確認"], [KF_COL.pending, "等待"], ["｜"], [KS_COL.release, "被推翻"]];
    const wOf = ([c, s]) => (s == null ? tw(c) + 4 : 14 + tw(s));
    let ky = T + 13;
    if (kx + lg.reduce((z, it) => z + wOf(it), 0) > xr) { kx = L + 6; ky += 16; }
    const x0 = kx;
    lg.forEach((it, k) => {
      const [col, s] = it;
      if (s == null) kels.push(<text key={"kslg" + k} className="ckey" data-kslg="" x={kx} y={ky} style={{ fill: "#9aa4b2" }}>{col}</text>);
      else {
        kels.push(<circle key={"kslc" + k} cx={kx + 4} cy={ky - 4} r="3" fill={col} stroke="#0b0f15" strokeWidth="1" />);
        kels.push(<text key={"kslt" + k} className="ckey" x={kx + 10} y={ky} style={{ fill: col }}>{s}</text>);
      }
      kx += wOf(it);
    });
    placed.push([x0, ky - 12, kx, ky + 2]);
  }
  // 缺口框（整段歷史，只畫跟區間有交集的）：未補／部分回補＝剩下的區間畫到右緣（部分回補的原缺口淡淡畫到回補那根）；已補＝缺口那根畫到回補那根。
  // 缺口旁的字（一律「缺」，島狀反轉的兩個寫「島」）：區間超過 250 根就不寫（同進出場 ✕ 的規則，十年日K 五百多個缺口字會糊成一片），框照畫
  // K 棒佔的框（影線左右各 1px、實體）：缺口字找位置用；超過 250 根不寫字就不算
  const kBox = [], glAt = [];
  if (mkOn && n <= 250) bars.forEach((q, i) => {
    if (q.c == null) return;
    const op = q.o != null ? q.o : q.c, x = X(i);
    kBox.push([x - 1, Y(q.h != null ? q.h : Math.max(op, q.c)), x + 1, Y(q.l != null ? q.l : Math.min(op, q.c))], [x - bw / 2, Y(Math.max(op, q.c)), x + bw / 2, Y(Math.min(op, q.c))]);
  });
  (mkOn ? gaps || [] : []).forEach((x, k) => {
    if (x.top == null || x.bottom == null || x.i >= b) return;
    const gi = oi(x.i), fi = x.fill_i != null ? oi(x.fill_i) : null;
    const fill = x.dir === "up" ? K_UP : K_DN;
    const x0 = gi < 0 ? L : X(gi) - step / 2;
    if (x0 > xr) return;
    const xf = fi != null ? X(fi) + step / 2 : x0 + step;
    if (x.fill === "full") {
      if (xf < L) return;
      els.push(<rect key={"gf" + k} className="gapbox0" x={x0} y={Y(x.top)} width={Math.max(1, xf - x0)} height={Math.max(1, Y(x.bottom) - Y(x.top))}
        fill={fill} fillOpacity=".10" clipPath={clip} data-t={x.date} />);
    } else {
      if (x.fill === "partial" && fi != null && xf >= L) {
        els.push(<rect key={"ga" + k} className="gapbox0" x={x0} y={Y(x.top)} width={Math.max(1, xf - x0)} height={Math.max(1, Y(x.bottom) - Y(x.top))}
          fill={fill} fillOpacity=".10" clipPath={clip} />);
      }
      if (x.open_top != null && x.open_bottom != null) {
        els.push(<rect key={"gb" + k} className="gapbox" x={x0} y={Y(x.open_top)} width={Math.max(1, xr - x0)} height={Math.max(1, Y(x.open_bottom) - Y(x.open_top))}
          fill={fill} fillOpacity=".22" clipPath={clip} data-t={x.date} data-dir={x.dir} data-fill={x.fill} />);
      }
    }
    const ts = isIslGap(x) ? "島" : "缺";
    if (gi >= 0 && gi < n && n <= 250) {
      // 12-02：字不壓 K 棒（實體＋影線）。先試原位（缺口左邊、垂直置中）；撞到就貼前一根 K 的缺口那端外側（向上缺口＝前一根最高點上方、向下＝最低點下方），再往外錯開；再試缺口起點右邊、缺口外側（向上缺口＝缺口下方、向下＝上方，那根 K 在另一側；可見區第一根的缺口左邊沒位置就靠這個），最後試缺口那根右邊
      const wd = tw(String(ts)), up = x.dir === "up", edge = up ? Y(x.bottom) - 4 : Y(x.top) + 12, out = up ? -14 : 14;
      const gb = ([gx, gy]) => [gx - wd - 1, gy - 15, gx + 1, gy + 3];   // 字實際框約 [gy−14.2, gy+1.9]，外加 ~1px
      const mid = (Y(x.top) + Y(x.bottom)) / 2 + 4, inY = up ? Y(x.bottom) + 15 : Y(x.top) - 3, J = [0, 1, 2, 3, 4];
      const all = [[x0 - 3, mid], ...J.map((j) => [x0 - 3, edge + j * out]), ...J.map((j) => [x0 + 1 + wd, inY - j * out]), [x0 + step / 2 + bw / 2 + 3 + wd, mid]];
      // 夾進價格區：不畫進左邊價格軸欄、不出價格區頂底（可見區第一根的缺口左邊沒位置）
      const cands = all.map(([gx, gy]) => [Math.max(gx, L + wd + 1), Math.min(Math.max(gy, T + 15), T + PH - 3)]);
      const kHit = (bx) => kBox.reduce((z, r) => z + Math.max(0, Math.min(bx[2], r[2]) - Math.max(bx[0], r[0])) * Math.max(0, Math.min(bx[3], r[3]) - Math.max(bx[1], r[1])), 0);
      const [gx, gy] = cands.find((c) => kHit(gb(c)) === 0 && !busyAt(gb(c))) || cands.find((c) => kHit(gb(c)) === 0) || cands.reduce((u, c) => (kHit(gb(c)) < kHit(gb(u)) ? c : u), cands[0]);   // 也不疊到別的缺口字、圖左上線名
      const mk = ([gx, gy]) => <text key={"gl" + k} className={"gl " + (x.dir === "up" ? "up" : "dn") + (x.fill === "full" ? " filled" : "")} x={gx}
        y={gy} textAnchor="end">{ts}<title>{gapName(x)}</title></text>;
      glAt.push({ key: "gl" + k, pi: placed.length, cands, gb, kHit, mk });
      placed.push(gb([gx, gy]));
      els.push(mk([gx, gy]));
    }
  });
  const islWant = [];
  // 島狀反轉：金色虛線框＋直接標字（頂部島標在框上方、底部島標在框下方；沒有 kind 時看島開頭那個缺口：向上＝頂部）
  (mkOn ? islands || [] : []).forEach((x, k) => {
    if (x.high == null || x.low == null || x.i0 == null || x.i1 == null || x.i1 < a || x.i0 >= b) return;   // 跟區間沒交集
    const i0 = oi(x.i0), i1 = oi(x.i1);
    const x0 = i0 < 0 ? L : X(i0) - step / 2;
    const top = x.kind ? x.kind === "top" : ((gaps || []).find((gp) => gp.i === x.i0) || {}).dir === "up";
    const yt = Y(x.high) - 3, yb = Y(x.low) + 3, x1 = X(i1) + step / 2;
    els.push(<rect key={"is" + k} className="isl" x={x0} y={yt} width={Math.max(2, x1 - x0)} height={Math.max(2, yb - yt)}
      fill="none" stroke={GOLD} strokeWidth="1.2" strokeDasharray="3 3" clipPath={clip} data-kind={top ? "top" : "bottom"} />);
    islWant.push([x0, x1, yt, yb, top, k]);   // 字等進出場記號放好再找位置（不會被 ▲▼✕ 蓋住）
  });
  // 期貨換月（引擎 chart.overlays.rolls，i＝history 絕對位置）：灰色細虛直線＋底部小字「換月」；字太擠（相鄰 < 30px）只畫線
  let lastRx = -1e9;
  (rolls || []).forEach((r, k) => {
    if (!r || !Number.isFinite(Number(r.i)) || r.i < a || r.i >= b) return;
    const x = X(r.i - a);
    els.push(<line key={"rl" + k} className="roll" x1={x} x2={x} y1={T} y2={T + PH} stroke="#8b95a3" strokeWidth="1" strokeDasharray="2 3" data-roll={r.t} />);
    if (x - lastRx >= 30) {
      const lab = r.label || "換月";
      els.push(<text key={"rlt" + k} className="roll-t" x={x + 3} y={T + PH - 4}>{lab}{r.step_pct != null ? <title>{"換到下一個合約，價差 " + fpct(r.step_pct)}</title> : null}</text>);
      placed.push([x + 3, T + PH - 15, x + 3 + tw(lab), T + PH]);
      lastRx = x;
    }
  });
  // 市場結構（SMC，12-04；畫法照 demo ta_SMC市場結構_demo.html）：smc＝{det（lib/ta-smc，整段已收完的 K）, cats（勾選的子項）, ext}。
  // 只畫實際 K：區塊右緣停在示意段／推演未來區之前（smX）。區塊（溢價／折價、FVG、OB）壓在 K 棒下面；線、字在後面畫。
  // 字：結構線字、掃流動性記號先佔位（一定畫，撞到先往外挪）；高低點標籤、等高等低、區塊名稱最後才放（撞到就移一兩格、還是撞到就不畫）
  const smOn = (k) => !!smc && smc.cats.includes(k), smShow = n <= 250;
  const smX = scX != null ? scX : crX != null ? crX : xr;
  const smVis = (i) => i >= a && i < b && (!sc || i < sc.at);
  const smT = (t) => String(t || "").slice(0, intra ? 16 : 10);
  const smTip = (info) => ({ "data-tip": "smc", onMouseEnter: (e) => onTip && onTip("smc", info, e, false), onMouseLeave: () => onTip && onTip(null), onClick: (e) => { e.stopPropagation(); onTip && onTip("smc", info, e, true); } });
  const SM_SW = { HH: "高↑", LH: "高↓", HL: "低↑", LL: "低↓" };   // 圖上高低點標籤（不寫英文縮寫）：↑＝比前一個同類點高、↓＝比前一個低
  const SM_UPL = "#ff8f96", SM_DNL = "#6fd6a0", SM_AMB = "#ffb547", SM_PUR = "#bf8cff", SM_GRY = "#9aa4b2";
  const smLate = [], smMust = [];   // 最後才放的字 {key, s, x, y, an, fs, away, col, tip}；smMust＝一定畫的（別的字都放好才放，先找空位）
  const smDet = smc ? smc.det : null;
  if (smDet) {
    const inX = (i) => (i < a ? L : X(i - a) - step / 2);
    if (smOn("pd") && smDet.pd && !sc) {
      const pd = smDet.pd, x0 = Math.max(L, inX(Math.min(pd.lo.i, pd.hi.i))), up = pd.dir === "up", w = smX - x0;
      const leg = up ? "推進 " + fp(pd.lo.p) + "（" + smT(pd.lo.t) + " 外部低點）→ " + fp(pd.hi.p) + "（" + smT(pd.hi.t) + " 之後最高）" : "推進 " + fp(pd.hi.p) + "（" + smT(pd.hi.t) + " 外部高點）→ " + fp(pd.lo.p) + "（" + smT(pd.lo.t) + " 之後最低）";
      const zone = pd.zone === "premium" ? "在溢價區" : pd.zone === "discount" ? "在折價區" : "剛好在 50%";
      const eqW = ("50% 平衡價 " + fpY(pd.eq)).replace("平衡價 約 ", "平衡價約 ");
      const iP = { title: "溢價區", sub: eqW + " 以上", cls: "smc-pp", rows: [["推進段", leg], ["白話", up ? "多方結構裡，這段推進的上半部＝相對貴的位置" : "空方結構裡，這段推進的上半部＝反彈到相對貴的位置"], ["現價", fp(pd.c) + "（" + zone + "）"]] };
      const iD = { title: "折價區", sub: eqW + " 以下", cls: "smc-pd", rows: [["推進段", leg], ["白話", up ? "多方結構裡，這段推進的下半部＝回檔到相對便宜的位置" : "空方結構裡，這段推進的下半部＝相對便宜的位置"], ["現價", fp(pd.c)]] };
      const o0 = Math.min(...pd.ote), o1 = Math.max(...pd.ote);
      const iO = { title: "0.62～0.79 回檔區", sub: fpY(o0) + "～" + fpY(o1), cls: "smc-pd", rows: [["白話", "回檔（反彈）到推進段的 0.62～0.79 那一帶"], ["推進段", leg]] };
      if (w > 0) {
        els.push(<rect key="smpp" className="smc-z" data-smc="pp" x={x0} y={Y(pd.hi.p)} width={w} height={Math.max(0, Y(pd.eq) - Y(pd.hi.p))} fill="#ff9f0a" fillOpacity=".07" clipPath={clip} {...smTip(iP)} />,
          <rect key="smpd" className="smc-z" data-smc="pd" x={x0} y={Y(pd.eq)} width={w} height={Math.max(0, Y(pd.lo.p) - Y(pd.eq))} fill="#2997ff" fillOpacity=".07" clipPath={clip} {...smTip(iD)} />,
          <rect key="smote" className="smc-z" data-smc="ote" x={x0} y={Y(o1)} width={w} height={Math.max(0, Y(o0) - Y(o1))} fill={"url(#" + cid + "ote)"} clipPath={clip} {...smTip(iO)} />,
          <line key="smeq" className="smc-eq" x1={x0} x2={smX} y1={Y(pd.eq)} y2={Y(pd.eq)} stroke="#8fa3bb" strokeWidth="1" strokeDasharray="6 4" clipPath={clip} pointerEvents="none" />);
        smLate.push({ key: "smeqt", s: eqW, x: smX - 4, y: Y(pd.eq) - 4, an: "end", fs: 11, away: -1, col: "#8fa3bb", tip: smTip(iD) },
          { key: "smppt", s: "溢價區", x: smX - 4, y: Y(pd.hi.p) + 12, an: "end", fs: 10.5, away: 1, col: "#ffb36b", tip: smTip(iP) },
          { key: "smpdt", s: "折價區", x: smX - 4, y: Y(pd.lo.p) - 5, an: "end", fs: 10.5, away: -1, col: "#7cb8ff", tip: smTip(iD) });
      }
    }
    // FVG（只標價位）：不當作任何轉多、轉空、止跌的理由
    if (smOn("fvg")) for (const f of smDet.fvgs) {
      if (!smVis(f.i)) continue;
      const x0 = Math.max(L, inX(f.i - 2)), up = f.side === "bull";
      if (x0 >= smX) continue;
      const info = { title: (up ? "向上" : "向下") + "缺口區", sub: smT(f.t) + " 那根形成", cls: "smc-fvg", rows: [["區間", fp(f.lo) + "～" + fp(f.hi) + "，50% " + fpY(f.mid)], ["回補", f.status + (f.part_t ? "（" + smT(f.part_t) + " 開始碰到）" : "")],
        ["白話", (up ? "第 1 根最高與第 3 根最低之間沒有成交" : "第 1 根最低與第 3 根最高之間沒有成交") + "。只標價位，不當作轉多、轉空或止跌的理由"]] };
      els.push(<rect key={"smf" + f.side + f.i} className="smc-z" data-smc="fvg" x={x0} y={Y(f.hi)} width={smX - x0} height={Math.max(1, Y(f.lo) - Y(f.hi))} fill={SM_PUR} fillOpacity=".10" stroke={SM_PUR} strokeDasharray="3 3" strokeWidth=".8" clipPath={clip} {...smTip(info)} />);
      smLate.push({ key: "smft" + f.side + f.i, s: "缺口區", x: x0 + 3, y: Y(f.hi) - 2, an: "start", fs: 10.5, away: -1, col: SM_PUR, tip: smTip(info) });
    }
    if (smOn("ob")) for (const o of smDet.obs) {
      if (!smVis(o.b)) continue;
      const up = o.side === "bull", x0 = inX(Math.max(o.i, a)), x1 = o.inv_i != null && smVis(o.inv_i) ? X(o.inv_i - a) : smX, hong = up ? "收黑" : "收紅";
      if (x1 <= x0) continue;
      const info = { title: up ? "多方訂單塊" : "空方訂單塊", sub: smT(o.t) + " 那根（" + hong + "）", cls: up ? "long" : "short",
        rows: [["區間", fp(o.lo) + "～" + fp(o.hi) + "，50% " + fpY(o.mid)], ["由來", (o.brk === "BOS" ? "結構延續" : up ? "結構轉多" : "結構轉空") + "（" + smT(o.b_t) + "）的有力突破那根之前，" + (o.start ? "一路沒有" + hong + " K，用推進起點那根" : "最後一根" + hong + "的 K")],
          ["狀態", o.status + (o.touch_t ? "（第一次碰到 " + smT(o.touch_t) + "）" : "")], ["失效條件", up ? "收盤跌破 " + fp(o.lo) : "收盤站上 " + fp(o.hi)]] };
      els.push(<rect key={"smo" + o.side + o.i} className="smc-z" data-smc="ob" x={x0} y={Y(o.hi)} width={x1 - x0} height={Math.max(1.5, Y(o.lo) - Y(o.hi))} fill={up ? "#ff4d4f" : "#30d158"} fillOpacity=".13" stroke={up ? K_UP : K_DN} strokeWidth="1" clipPath={clip} {...smTip(info)} />);
      smLate.push({ key: "smot" + o.side + o.i, s: (up ? "多方訂單塊" : "空方訂單塊") + "・" + o.status, x: x0 + 3, y: up ? Y(o.lo) + 11 : Y(o.hi) - 3, an: "start", fs: 10.5, away: up ? 1 : -1, col: up ? SM_UPL : SM_DNL, tip: smTip(info) });
    }
  }
  // K 棒（收 ≥ 開＝紅）＋量柱：一般的併成 path；盤中未定那根單獨畫（12-03 前五大量金框拿掉）
  const pth = { wu: "", wd: "", bu: "", bd: "", vu: "", vd: "", Swu: "", Swd: "", Sbu: "", Sbd: "", Svu: "", Svd: "" };   // S＝示意 K（半透明）
  const one = [], unfAt = [];
  const f1d = (x) => x.toFixed(1);
  const addBar = (x, w, op, h, l, c, v, q = "") => {
    const s = c >= op ? "u" : "d", y1 = Y(Math.max(op, c)), bh = Math.max(1, Y(Math.min(op, c)) - y1);
    pth[q + "w" + s] += "M" + f1d(x) + " " + f1d(Y(h)) + "V" + f1d(Y(l));
    pth[q + "b" + s] += "M" + f1d(x - w / 2) + " " + f1d(y1) + "h" + w.toFixed(2) + "v" + f1d(bh) + "h" + (-w).toFixed(2) + "z";
    if (v > 0) pth[q + "v" + s] += "M" + f1d(x - w / 2) + " " + f1d(VY(v)) + "h" + w.toFixed(2) + "v" + Math.max(0.5, VB - VY(v)).toFixed(1) + "h" + (-w).toFixed(2) + "z";
  };
  const simQ = (i) => (sc && a + i >= sc.at ? "S" : "");
  // 一個寬度單位塞超過一根時，每 grp 根併成一根（開＝第一根開、收＝最後一根收、高低取極值、量取最大），path 才不會長到拖曳卡頓
  const grp = Math.max(1, Math.floor(1 / step));
  if (grp > 1) {
    for (let i0 = 0, i9; i0 < n; i0 = i9) {
      i9 = Math.min(n, i0 + grp, sc && a + i0 < sc.at ? sc.at - a : n);   // 合併不跨「今天」：實際 K 和示意 K 不併在同一根
      let o = null, h = -Infinity, l = Infinity, c = null, v = 0;
      for (let i = i0; i < i9; i++) {
        const x = bars[i];
        if (x.c == null) continue;
        const op = x.o != null ? x.o : x.c;
        if (o == null) o = op;
        c = x.c; h = Math.max(h, x.h != null ? x.h : Math.max(op, x.c)); l = Math.min(l, x.l != null ? x.l : Math.min(op, x.c));
        v = Math.max(v, Number(x.v) || 0);
      }
      if (c != null) addBar(L + step * ((i0 + i9) / 2), Math.max(1, (i9 - i0) * step * 0.7), o, h, l, c, v, simQ(i0));
    }
  }
  bars.forEach((x0b, i) => {
    const c = x0b.c;
    if (c == null) return;
    const op = x0b.o != null ? x0b.o : c;
    const h = x0b.h != null ? x0b.h : Math.max(op, c);
    const l = x0b.l != null ? x0b.l : Math.min(op, c);
    const up = c >= op, col = up ? K_UP : K_DN;
    const x = X(i), unf = x0b.final === false;
    const y1 = Y(Math.max(op, c)), bh = Math.max(1, Y(Math.min(op, c)) - y1);
    const v = Number(x0b.v);
    if (!unf) { if (grp === 1) addBar(x, bw, op, h, l, c, v, simQ(i)); return; }
    one.push(<line key={"w" + i} x1={x} x2={x} y1={Y(h)} y2={Y(l)} stroke={col} strokeWidth="1" opacity={0.55} />);
    one.push(<rect key={"b" + i} className="bd unf" x={x - bw / 2} y={y1} width={bw} height={bh}
      fill={col} fillOpacity={0.35} stroke={col} strokeWidth={1} strokeDasharray="2 2" data-t={x0b.t} />);
    if (v > 0) one.push(<rect key={"v" + i} className="vb" x={x - bw / 2} y={VY(v)} width={bw} height={Math.max(0.5, VB - VY(v))} fill={col} fillOpacity={0.3} />);
    unfAt.push([i, x]);
  });
  els.push(<path key="wu" d={pth.wu} stroke={K_UP} strokeWidth="1" fill="none" />, <path key="wd" d={pth.wd} stroke={K_DN} strokeWidth="1" fill="none" />);
  els.push(<path key="bu" className="bd" d={pth.bu} fill={K_UP} />, <path key="bd" className="bd" d={pth.bd} fill={K_DN} />);
  els.push(<path key="vu" className="vb" d={pth.vu} fill={K_UP} fillOpacity=".55" />, <path key="vd" className="vb" d={pth.vd} fill={K_DN} fillOpacity=".55" />);
  if (sc) els.push(<path key="Swu" d={pth.Swu} stroke={K_UP} strokeWidth="1" strokeOpacity=".7" fill="none" />, <path key="Swd" d={pth.Swd} stroke={K_DN} strokeWidth="1" strokeOpacity=".7" fill="none" />,
    <path key="Sbu" className="bd sim" d={pth.Sbu} fill={K_UP} fillOpacity=".5" />, <path key="Sbd" className="bd sim" d={pth.Sbd} fill={K_DN} fillOpacity=".5" />,
    <path key="Svu" className="vb sim" d={pth.Svu} fill={K_UP} fillOpacity=".28" />, <path key="Svd" className="vb sim" d={pth.Svd} fill={K_DN} fillOpacity=".28" />);
  els.push(...one);
  // 均線（交易規則用的三條，名稱如 SMA5／EMA5，紅黃藍＝短到長，底下墊一條深色描邊才不會跟紅 K 糊在一起）＋ 出場線（面板選的那條，細線）
  const poly = (arr, key, col, w, casing, rk = key) => {   // rk＝React key（data-ma 可能跟交易線同名，例如面板填 SMA240）
    const segs = []; let cur = [];
    for (let i = 0; i < n; i = i + grp < n || i === n - 1 ? i + grp : n - 1) {   // K 棒有合併時線也每 grp 根取一點（含最後一根）
      const v = arr ? arr[a + i] : null;
      if (v == null || !Number.isFinite(v)) { if (cur.length > 1) segs.push(cur); cur = []; }
      else cur.push(f1d(X(i)) + "," + f1d(Y(v)));
    }
    if (cur.length > 1) segs.push(cur);
    segs.forEach((sg, k) => {
      const pts = sg.join(" ");
      if (casing) els.push(<polyline key={rk + "c" + k} points={pts} fill="none" stroke="#0b0f15" strokeWidth={w + 2} strokeOpacity=".7" clipPath={clip} />);
      els.push(<polyline key={rk + k} className="ma" data-ma={key} points={pts} fill="none" stroke={col} strokeWidth={w} strokeOpacity=".95" clipPath={clip} />);
    });
  };
  smas.forEach(([m, arr], k) => poly(arr, m.toLowerCase(), MA_COL[k], 1.6, true));
  if (yrOn) poly(yr, yrW ? "sma52" : "sma240", YR_COL, 1.2, true, "yr");
  poly(sc && ch.exit_line ? ch.exit_line.slice(0, sc.at) : ch.exit_line, "exit_ma", EMA_COL, 1, false);   // 出場線是引擎算的（實際 K），不畫進示意段
  // 抵扣價（11-30）：dd＝ChartArea 算好的 deductionPoints（只有劇本開著才給）；黃點畫在那根實際 K 的收盤、壓在 K 棒與均線上面，旁邊寫週期；
  // 佔位先記進 placed（後面進出場等記號的字避開它）；點本身最後才畫（跟 ✕ 同價也看得到），感應區只比點大一點，旁邊記號照樣滑得到；可見區間外不畫
  const ddEls = [];
  for (const q of dd || []) {
    if (q.i < a || q.i >= bE) continue;   // 抵扣價推演模擬時黃點會走進未來區（推演出來、收在現價的那根）
    const x = X(q.i - a), y = Y(q.c), s = q.lab || q.ns.join("／"), w = tw(s) * 0.88, px = q.sim ? crFp(crS || cr.r, fp)(q.c) : fp(q.c);   // 推演 K 收在情境價：跟 crWho 同一個寫法   // 推演時寫短／中／長（週期數字會被看成第幾天）
    const info = { title: "均線抵扣價 " + px, sub: q.sim ? "推演出來的 K（假設" + crWho(crS || cr.r, cr.u, fp) + "）" : String(full.bars[q.i].t) + " 這根的收盤", cls: "dd",
      rows: q.ns.map((n) => [n + " 均線", "抵扣價 " + px + "（下一根扣掉這根；下一根收盤高於 " + px + "，均線上彎）"]) };
    const show = (pin) => (e) => { if (pin) e.stopPropagation(); onTip && onTip("dd", info, e, pin); };
    const bx = ([lx, ly, an]) => { const x0 = an === "start" ? lx : an === "end" ? lx - w : lx - w / 2; return [x0, ly - 10, x0 + w, ly + 2]; };
    const cands = [[x + 7, y + 4, "start"], [x - 7, y + 4, "end"], [x, y - 8, "middle"], [x, y + 15, "middle"]];
    const [lx, ly, an] = cands.find((c) => !busyAt(bx(c))) || cands[0];
    placed.push([x - 5, y - 5, x + 5, y + 5], bx([lx, ly, an]));
    if (cr && cr.mv && q.lab) continue;   // 播放中／停在兩根之間：推演黃點畫在 canvas（佔位照記，別的字不因開始播放而換位置）
    ddEls.push(<g key={"dd" + q.i} className="dd-dot mk-hit" data-tip="dd" data-i={q.i} data-ns={q.ns.join()} data-p={q.c} onMouseEnter={show(false)} onMouseLeave={() => onTip && onTip(null)}
      onClick={show(true)} onFocus={show(false)} onBlur={() => onTip && onTip(null)} tabIndex={0} role="button" aria-label={q.ns.join("／") + " 均線抵扣價 " + px}>
      <circle cx={x} cy={y} r="6" fill="transparent" />
      <circle className="dd-c" cx={x} cy={y} r="4.2" fill="#ffd21f" stroke="#0b0f15" strokeWidth="1.4" />
      <text className="dd-t" x={lx} y={ly} textAnchor={an}>{s}</text>
    </g>);
  }
  // 支撐（白實線）／壓力（白虛線）；區間畫淡色帶、線在靠現價那一緣；標籤＝撐／壓＋價位＋類別短名（◆量價確認、★最關鍵），滑過看類別全名、出處、測過幾次、量價確認那根
  const lab = [];   // {y, t, col, nt}
  srl.forEach((l, k) => {
    const R1 = l.side === "R", ye = Y(R1 ? l.lo : l.hi), yt = Y(l.hi), yb = Y(l.lo), rg = fmtRange(l.lo, l.hi, sr.px);
    if (l.hi > l.lo) els.push(<rect key={"srb" + k} className="sr-band" x={L} width={pw} y={yt} height={Math.max(1, yb - yt)} fill="#ffffff" fillOpacity=".07" clipPath={clip} pointerEvents="none" />);
    els.push(<line key={"sr" + k} className={"sr-line " + (R1 ? "res" : "sup")} x1={L} x2={xr} y1={ye} y2={ye} stroke="#ffffff" strokeWidth={l.star ? 2.2 : 1.6}
      strokeDasharray={R1 ? "7 5" : undefined} clipPath={clip} data-kind={R1 ? "res" : "sup"} data-lo={l.lo} data-hi={l.hi} data-cats={l.cats.join()} />);
    const also = catOther(l, sr.cats);   // 沒勾的類別只放浮框
    const info = { title: (R1 ? "壓力 " : "支撐 ") + rg + (l.star ? " ★ 最關鍵" : ""), sub: testWord(l), cls: "sr",
      rows: [["類別", catName(l, false, sr.cats)], ...(also ? [["也是", also]] : []), ["出處", srcText(l, sr.tf, sr.t, sr.cats)], ["測過", l.N ? l.N + " 次" : "—"],
        ["量價確認", l.conf ? anDt(l.conf.t, sr.tf, sr.t) + " " + vrText(l.conf, sr.tf) + "、" + (l.conf.kind === "R" ? "上影 " : "下影 ") + Math.round(l.conf.sh * 100) + "%" : "沒有"]] };
    const tip = { "data-tip": "sr", onMouseEnter: (e) => onTip && onTip("sr", info, e, false), onMouseLeave: () => onTip && onTip(null), onClick: (e) => { e.stopPropagation(); onTip && onTip("sr", info, e, true); } };
    lab.push({ y: (yt + yb) / 2, t: (R1 ? "壓 " : "撐 ") + rg + " " + catShort(l, sr.cats) + (l.conf ? "◆" : "") + (l.star ? "★" : ""), col: "#ffffff", nt: "", tip, sr: 1 });
  });
  // 市場結構的線（SMC）：結構線（結構延續虛線、結構轉多／轉空實線，從被突破的高低點畫到突破那根）、等高等低點線、掃流動性短橫線；滑過有說明
  const smTxt = [];
  // 字的框（dx 往左右挪、dy 往上下挪）
  const smBox = (z, dy, dx = 0) => { const w = (tw(z.s) * z.fs) / 12, x0 = (z.an === "middle" ? z.x - w / 2 : z.an === "end" ? z.x - w : z.x) + dx, y = z.y + dy; return [x0 - 1, y - z.fs * 0.9 - 1, x0 + w + 1, y + z.fs * 0.25 + 1]; };
  const smSrY = srl.map((l) => Y(l.side === "R" ? l.lo : l.hi));   // 撐壓線畫在壓力區下緣／支撐區上緣
  const smIn = (bx) => bx[0] >= L && bx[2] <= xr && bx[1] >= T && bx[3] <= T + PH;
  const smPad = (bx) => [bx[0] - 2, bx[1] - 2, bx[2] + 2, bx[3] + 2];   // 別的字的框估得比字形緊，多留 2px
  const smFree = (bx) => { const q = smPad(bx); return smIn(bx) && !busyAt(q) && !kkTall.some((p) => q[0] < p[2] && q[2] > p[0] && q[1] < p[3] && q[3] > p[1]); };   // 關鍵K 字用實際字形比（kkTall，只給 SMC 字看）
  const smNoSr = (bx) => !smSrY.some((u) => u > bx[1] - 2 && u < bx[3] + 2);
  // 原位、往外一格、往內一格、往外兩格、往內兩格：找不撞字也不被撐壓線穿過（上下多留 2px）的；找不到 → 一般的字不畫。
  // must（結構線字、掃流動性記號）多試：再加往外第三格、左右挪半個字寬，先找不撞字也不穿線的、再找不撞字的；都撞就不畫字（線和滑過的感應區照留）
  const smPut = (z, must) => {
    const dys = [0, 12 * z.away, -12 * z.away, 24 * z.away, -24 * z.away].concat(must ? [36 * z.away, -36 * z.away] : []);
    const hw = (tw(z.s) * z.fs) / 24, cs = dys.flatMap((q) => (must ? [[q, 0], [q, -hw], [q, hw]] : [[q, 0]]));
    let c = cs.find(([q, x]) => smFree(smBox(z, q, x)) && smNoSr(smBox(z, q, x)));
    if (!c && must) c = cs.find(([q, x]) => smFree(smBox(z, q, x)));
    if (!c) return;
    const [dy, dx] = c;
    placed.push(smBox(z, dy, dx));
    smTxt.push(<text key={z.key} className={"smc-t" + (z.fs < 11 ? " sm" : "")} x={z.x + dx} y={z.y + dy} textAnchor={z.an} style={{ fill: z.col }} data-must={must ? "" : undefined} {...z.tip}>{z.s}</text>);
  };
  if (smDet) {
    if (smOn("brk")) for (const e of smDet.breaks.ext) {
      if (!smVis(e.i)) continue;
      const up = e.dir === "up", ch = e.type === "CHoCH", y = Y(e.level), x0 = X(Math.max(e.swing_i, a) - a), x1 = X(e.i - a), dp = e.disp, hl = up ? "高點" : "低點";
      const nm = e.type === "BOS" ? "結構延續" : up ? "結構轉多" : "結構轉空";
      const info = { title: nm, sub: smT(e.t) + " 收盤 " + fp(full.bars[e.i].c), cls: up ? "long" : "short",
        rows: [["價位", fp(e.level) + "（外部" + hl + " " + smT(e.swing_t) + "）"],
          ["白話", ch ? (up ? "收盤站上" : "收盤跌破") + "受保護的" + hl + "（推出上一段結構延續的那個" + hl + "，只有影線越過不算），方向翻過來＝" + nm
            : (up ? "收盤站上" : "收盤跌破") + "還沒被突破的最近外部" + hl + "（只有影線越過不算），方向不變＝結構延續"],
          ["有力的突破", dp.ok ? "有：" + smT(full.bars[dp.i].t) + " 那根實體 " + dp.body_atr.toFixed(2) + " 倍平均波動、佔全長 " + Math.round(dp.body_frac * 100) + "%" + (dp.noVol ? "（無量）" : "，量 " + dp.vr.toFixed(2) + " 倍（量只標出來，不算條件）")
            : "沒有（突破那根和前 2 根都沒有實體 ≥1 倍平均波動、而且實體佔全長 ≥六成的同向 K）"]] };
      const tip = smTip(info);
      els.push(<line key={"smb" + e.i + e.dir} className="smc-brk" data-smc={ch ? "choch" : "bos"} x1={x0} x2={x1} y1={y} y2={y} stroke={up ? K_UP : K_DN} strokeWidth={ch ? 1.8 : 1.2} strokeDasharray={ch ? undefined : "5 3"} clipPath={clip} pointerEvents="none" />,
        <line key={"smbh" + e.i + e.dir} className="smc-hit" x1={x0} x2={x1} y1={y} y2={y} stroke="transparent" strokeWidth="8" {...tip} />);
      if (!smShow) continue;
      const z = { key: "smbt" + e.i + e.dir, s: nm + (dp.ok ? "・有力" : ""), x: x1 - 2, y: up ? y - 3 : y + 11, an: "end", fs: 10.5, away: up ? -1 : 1, col: up ? SM_UPL : SM_DNL, tip };
      if (smBox(z, 0)[0] < L) { z.x = L + 2; z.an = "start"; }
      smMust.push(z);
    }
    if (smOn("liq")) {
      for (const q of smDet.liquidity.eqh.concat(smDet.liquidity.eql)) {
        if (!smVis(q.i2)) continue;
        const hiE = q.kind === "EQH", x0 = X(Math.max(q.i1, a) - a), x1 = X(q.i2 - a), y = Y(q.level), w = hiE ? "高點" : "低點";
        const info = { title: hiE ? "等高" : "等低", sub: smT(q.t1) + " 與 " + smT(q.t2), cls: "smc-liq",
          rows: [["價位", fp(q.p1) + " ／ " + fp(q.p2) + "（差 " + q.diff_atr.toFixed(2) + " 倍平均波動）"], ["白話", "兩個外部" + w + "相鄰、差不到 0.1 倍平均波動，中間沒有更" + (hiE ? "高" : "低") + "的 K，" + (hiE ? "上方" : "下方") + "堆著掛單＝流動性"]] };
        els.push(<line key={"sme" + q.kind + q.i2} className="smc-eqh" data-smc={hiE ? "eqh" : "eql"} x1={x0} x2={x1} y1={y} y2={y} stroke={SM_AMB} strokeWidth="1.2" strokeDasharray="1 3" strokeLinecap="round" clipPath={clip} pointerEvents="none" />,
          <line key={"smeh" + q.kind + q.i2} className="smc-hit" x1={x0} x2={x1} y1={y} y2={y} stroke="transparent" strokeWidth="8" {...smTip(info)} />);
        if (smShow) smLate.push({ key: "smet" + q.kind + q.i2, s: hiE ? "等高" : "等低", x: (x0 + x1) / 2, y: hiE ? y - 3 : y + 11, an: "middle", fs: 10.5, away: hiE ? -1 : 1, col: SM_AMB, tip: smTip(info) });
      }
      for (const q of smDet.liquidity.sweeps) {
        if (!smVis(q.i)) continue;
        const hiS = q.side === "high", x = X(q.i - a), bk = full.bars[q.i], w = hiS ? "高點" : "低點";
        const info = { title: hiS ? "掃高點（掃流動性）" : "掃低點（掃流動性）", sub: smT(q.t), cls: "smc-liq",
          rows: [["被掃的價位", fp(q.level) + (q.n > 1 ? "，同一根掃了 " + q.n + " 個" : "")], ["來源", (q.src === "swing" ? "外部" + w : hiS ? "等高" : "等低") + "，" + smT(q.swing_t)],
            ["刺破", fpx(q.pen) + " 點" + (q.pen_atr != null ? "（" + q.pen_atr.toFixed(2) + " 倍平均波動）" : "")], ["量", q.vr != null ? q.vr.toFixed(2) + " 倍（前 20 根均量）" : "無量"],
            ["白話", (hiS ? "最高價越過前高，但收盤收回前高之下" : "最低價跌破前低，但收盤收回前低之上") + "：把那裡的掛單掃掉後又回來"]] };
        const tip = smTip(info);
        els.push(<line key={"sms" + q.i + q.side} className="smc-sw" data-smc={hiS ? "sweep-h" : "sweep-l"} x1={x - step * 1.2} x2={x + step * 1.2} y1={Y(q.level)} y2={Y(q.level)} stroke={SM_AMB} strokeWidth="1.5" clipPath={clip} pointerEvents="none" />,
          <line key={"smsh" + q.i + q.side} className="smc-hit" x1={x - step * 1.2} x2={x + step * 1.2} y1={Y(q.level)} y2={Y(q.level)} stroke="transparent" strokeWidth="8" {...tip} />);
        if (smShow) smMust.push({ key: "smst" + q.i + q.side, s: hiS ? "掃▲" : "掃▼", x, y: hiS ? Y(bk.h) - 5 : Y(bk.l) + 14, an: "middle", fs: 11, away: hiS ? -1 : 1, col: SM_AMB, tip });
      }
    }
    if (smOn("sw") && smShow) for (const q of smDet.swings.ext) {
      if (!smVis(q.i)) continue;
      const hiS = q.kind === "H", bull = q.label === "HH" || q.label === "HL", col = q.label ? (bull ? SM_UPL : SM_DNL) : SM_GRY;
      const word = { HH: "比前一個高點高", LH: "沒有比前一個高點高", HL: "沒有比前一個低點低", LL: "比前一個低點低" }[q.label] || "這一層第一個" + (hiS ? "高點" : "低點");
      const info = { title: "外部" + (hiS ? "高點" : "低點"), sub: smT(q.t), cls: q.label ? (bull ? "long" : "short") : "smc-n",
        rows: [["價位", fp(q.p)], ["白話", word], ["確認", "左右各 " + smc.ext + " 根都沒有更" + (hiS ? "高" : "低") + "，" + smT(q.conf_t) + " 收完才算數"]] };
      smLate.unshift({ key: "smw" + q.kind + q.i, s: SM_SW[q.label] || (hiS ? "高" : "低"), x: X(q.i - a), y: hiS ? Y(q.p) - 6 : Y(q.p) + 15, an: "middle", fs: 11, away: hiS ? -1 : 1, col, tip: smTip(info) });
    }
  }
  // 選擇權價位（12-03）：選擇權面板的試算（標的＝主圖）→ 履約價（淡藍虛線）／損益兩平（橘點線）整段橫跨，標籤在右軸跟撐壓一起避讓，滑過看試算內容
  (ol || []).forEach((z, k) => {
    if (z.p == null || !Number.isFinite(z.p)) return;
    const y = Y(z.p), tip = { "data-tip": "ol", onMouseEnter: (e) => onTip && onTip("ol", z.info, e, false), onMouseLeave: () => onTip && onTip(null), onClick: (e) => { e.stopPropagation(); onTip && onTip("ol", z.info, e, true); } };
    els.push(<line key={"ol" + k} className="ol-line" x1={L} x2={xr} y1={y} y2={y} stroke={z.col} strokeWidth="1.3" strokeDasharray={z.dash} strokeOpacity=".9" clipPath={clip} pointerEvents="none" data-ol={z.kind} data-p={z.p} />);
    lab.push({ y, t: z.t, col: z.col, nt: "", tip });
  });
  // 進出場的線：停損紅虛線（抱著期間不動）；持倉中的線 i1=null → 延伸到右緣
  tlines.forEach((ln, k) => {
    if (ln.y == null) return;
    const [col, dash] = LINE_STYLE[ln.kind] || ["#ffffff", ""];
    const open = String(ln.kind).startsWith("open_");
    const x0 = XL(ln.i0 == null ? null : ln.i0 - a), x1 = ln.i1 == null ? xr : X(ln.i1 - a);
    if (x1 <= x0 && ln.i1 != null) return;
    els.push(<line key={"tl" + k} className={"trl " + ln.kind} x1={x0} x2={x1} y1={Y(ln.y)} y2={Y(ln.y)} stroke={col} strokeWidth={open ? 1.6 : 1.3}
      strokeDasharray={dash || undefined} clipPath={clip} data-kind={ln.kind} />);
  });
  // 劇本規劃點的價位線：統一紫色系（跟策略的停損紅、進場淡藍分開），從「今天」畫到右緣；右側標籤寫「劇本進場／劇本停損…」、滑過出那一點的說明
  const scCol = SC_COL;
  const scTip = (r) => {
    const info = scInfo(sc, r, fp);
    return { "data-tip": "sc", onMouseEnter: (e) => onTip && onTip("sc", info, e, false), onMouseLeave: () => onTip && onTip(null), onClick: (e) => { e.stopPropagation(); onTip && onTip("sc", info, e, true); } };
  };
  if (scX != null) scL.forEach((r) => {
    els.push(<line key={"scl" + r.kind} className={"sc-lv " + r.kind} x1={scX} x2={xr} y1={Y(r.p)} y2={Y(r.p)} stroke={scCol[r.kind]} strokeWidth="1.2"
      strokeDasharray={r.kind === "entry" ? "2 3" : "6 4"} strokeOpacity=".85" clipPath={clip} pointerEvents="none" data-kind={r.kind} data-p={r.p} />);
    lab.push({ y: Y(r.p), t: "劇本" + r.name + " " + fp(r.p), col: scCol[r.kind], nt: "", tip: scTip(r) });
  });
  // 抵扣價推演：a／b／c 三條水平線整段橫跨＋右軸大標籤（畫面外的改虛框，右側標籤本來就會補 ↑／↓）；b、c 線旁寫白話（放不下就縮短）
  // 12-02：b／c 跟 a 幾乎同價（線距 < 字高 14px，例 a＝b＝2,280）→ 右軸標籤跟 a 同一高度左右並排（不往下錯開，免得看成 b 比 a 低）、b／c 線改虛線（a 細白實線疊在上面，看得出兩條）
  const crA = crV.find((z) => z[0] === "a"), crIn = (v) => v <= hi && v >= lo;
  let crW = crA ? tw("a " + crF(crA[1])) + 8 : 0;   // 並排的標籤要塞得進右側欄（塞不下照舊上下錯開）
  const crNear = (k, v) => k !== "a" && crA && crIn(v) && crIn(crA[1]) && Math.abs(Y(v) - Y(crA[1])) < 14 && crW + tw(k + " " + crF(v)) + 12 <= R - 9 && (crW += tw(k + " " + crF(v)) + 12);
  const crSide = [];
  for (const [k, v, col] of crV) {
    const o = v > hi || v < lo, near = crNear(k, v);
    if (near) crSide.push({ t: k + " " + crF(v), col, cr: k });
    else lab.push({ y: Y(v), t: k + " " + crF(v), col, nt: "", box: o, big: !o, cr: k, side: k === "a" ? crSide : null });
    if (o) continue;
    // b／c 加淡色底帶（跟 SMA 紅、下跌 K 綠分得開）；模擬時未來區的 a 線改淡點線，推演 K 才看得到
    if (k !== "a") els.push(<rect key={"crb" + k} className="cr-band" x={L} y={Y(v) - 4} width={xr - L} height={8} fill={col} fillOpacity=".12" pointerEvents="none" />);
    const xa = k === "a" && crX != null ? crX : xr;
    els.push(<line key={"crv" + k} className="cr-v" data-cr={k} x1={L} x2={xa} y1={Y(v)} y2={Y(v)} stroke={col} strokeWidth={k === "a" ? 1.4 : 2.6} strokeOpacity={k === "a" ? 0.8 : 0.9}
      strokeDasharray={near ? "9 5" : undefined} pointerEvents="none" />);
    if (xa < xr) els.push(<line key="crafut" className="cr-va" x1={xa} x2={xr} y1={Y(v)} y2={Y(v)} stroke={col} strokeWidth="1.4" strokeOpacity=".35" strokeDasharray="2 4" pointerEvents="none" />);
    if (k === "a") continue;
    let s = crT.line[k][0];
    if (tw(s) > pw - 16) s = crT.line[k][1];
    const w = tw(s), y = Y(v);
    const ya = crA && crIn(crA[1]) ? Y(crA[1]) : y;
    const cands = [[L + 8, y - 6], [L + 8, y + 16], [xr - 8 - w, y - 6], [xr - 8 - w, y + 16], [L + 8, Math.min(y, ya) - 6], [L + 8, Math.max(y, ya) + 16]];   // 先左邊、b 線上方／c 線下方，撞到圖左上線名等就換；最後跨到 a 線外側
    if (k === "c") cands.unshift(cands.splice(1, 1)[0]);
    // 別條 a／b／c 線不從字中間穿過（字實際框約 [y−14, y+4]；例 b 只比 a 低 11px）；撐壓白線盡量也不穿過
    const crY = crV.filter(([k2, v2]) => k2 !== k && crIn(v2)).map(([, v2]) => Y(v2)), srY = srl.flatMap((l) => [l.lo, l.hi]).filter(crIn).map(Y);
    const cut = (ys) => ([, y0]) => ys.some((u) => u > y0 - 15 && u < y0 + 5), cutCr = cut(crY), cutSr = cut(srY);
    const ok = ([x0, y0]) => y0 - 12 >= T && y0 <= T + PH && !busyAt([x0, y0 - 12, x0 + w, y0 + 2]) && !cutCr([x0, y0]);
    const [lx, ly] = cands.find((c) => ok(c) && !cutSr(c)) || cands.find(ok) || cands.find((c) => !cutCr(c)) || cands[0];
    placed.push([lx, ly - 12, lx + w, ly + 2]);
    els.push(<text key={"crt" + k} className="cr-t" data-cr={k} x={lx} y={ly} style={{ fill: col }} pointerEvents="none">{s}</text>);
  }
  // 播放：推演 K＝收在情境價的淡色空心 K、三條均線從今天接出去的虛線（同色）、目前位置的直線、移動中的三顆黃點——都畫在疊在上面的 canvas（ChartArea 的 paintR），
  // 這裡只給逐根座標（viewBox 單位）；SVG 只留「未來 20 天」字
  if (cr && cr.g) cr.g.current = crS ? (() => {
    const x0 = X(cr.at - 1 - a), xs = crP.map((q) => X(cr.at + q.k - 1 - a));
    return { W, H, L, T, PH, xr, x0, st: step, ya: Y(crS.close), hw: Math.max(2.5, step * 0.3), xs,
      ma: cr.r.ns.map((N, j) => [MA_COL[j], [[x0, Y(cr.r.S[j])], ...crP.map((q, z) => [xs[z], Y(q.ma[j])])]]),
      dots: cr.r.ns.map((N, j) => ["短中長"[j], Array.from({ length: cr.r.H + 1 }, (_, k) => { const i = cr.r.t + k + 1 - N; return [X(i - a), Y(i <= cr.r.t ? cr.r.C[i] : crS.close)]; })]) };
  })() : null;
  if (crX != null) {
    if (!sc) {
      const x1 = Math.min(xr, X(cr.at + CR_H - 1 - a) + step / 2), cx = (crX + x1) / 2, f = "未來 " + CR_H + " " + cr.u, yb = T + PH - 6;
      if (tw(f) <= x1 - crX - 6) els.push(<text key="crf" className="cr-f" x={cx} y={yb} textAnchor="middle">{f}</text>);
      else els.push(<text key="crf" className="cr-f" x={cx} y={yb - 14} textAnchor="middle">未來</text>, <text key="crf2" className="cr-f" x={cx} y={yb} textAnchor="middle">{CR_H + " " + cr.u}</text>);
    }
  }
  // 持倉中：右側標籤（跟撐壓一起避讓）
  const op = trd.open;
  if (op) {
    const ly = (kind) => { const ln = (trd.lines || []).find((x) => x.kind === kind); return ln && ln.y != null ? ln.y : null; };
    const tag = op.side === 1 ? "多" : "空";
    // 兩個標籤滑過都出這筆持倉的進場說明（含停損怎麼來的）
    const tip = { "data-tip": "entry", onMouseEnter: (e) => onTip && onTip("entry", op, e, false), onMouseLeave: () => onTip && onTip(null),
      onClick: (e) => { e.stopPropagation(); onTip && onTip("entry", op, e, true); }, "aria-hidden": "true" };
    for (const [kind, w, col] of [["open_entry", tag + "單進場 ", TR_ENT], ["open_stop", "停損 ", TR_STOP]]) {
      const v = ly(kind);
      if (v != null) lab.push({ y: Y(v), t: w + fpx(v), col, nt: "", tip });
    }
  }
  // 進出場：每筆一條 2.5px 實線，從進場三角中心連到 ✕ 中心，顏色＝這筆的進場色（多紅、空綠），底下墊深色描邊浮在 K 棒上。
  // 11-17 Yoda：淡色框跟缺口框同色易混、價差小時只剩一條，改成跟進場同色的線才對得回去。持倉中的不畫
  const byEntry = new Map(), byExit = new Map(), sideCol = (s) => (s === 1 ? K_UP : K_DN);
  for (const t of trd.trades || []) {
    byEntry.set(t.entry_i, t); byExit.set(t.exit_i, t);
    if (t.exit_i < a || t.entry_i >= b) continue;
    const eb = full.bars[t.entry_i], s = t.side;
    const y1 = eb ? (s === 1 ? Y(eb.l) + 12 : Y(eb.h) - 12) : Y(t.entry); // 進場三角中心（同下面記號的位置）
    const lk = { x1: X(t.entry_i - a), y1, x2: X(t.exit_i - a), y2: Y(t.exit_px), clipPath: clip, strokeLinecap: "round", "data-side": s };
    els.push(<line key={"trh" + t.entry_i} className="trlink-bg" {...lk} stroke="#0b0f15" strokeWidth="6" strokeOpacity=".85" />,
      <line key={"trk" + t.entry_i} className="trlink" {...lk} stroke={sideCol(s)} strokeWidth="2.5" />);
  }
  if (op) byEntry.set(op.entry_i, op);
  // 記號：▲多進（紅大三角，K 低點下）／▼空進（綠大三角，K 高點上）、✕出場（同進場色）；旁邊標「多進 價格」「多出（或多停損） 價格 報酬%」（空單同理），原因滑過看。
  // 可見根數 > 250 只留圖形。標籤依序試幾個靠近記號的位置（原位→記號左右→另一側→往外錯開），選第一個不撞任何字／記號的；
  // 都撞就選重疊最少的。標籤夾在價格區內（右緣不超過 xr，不會蓋到右側撐壓標籤）
  // ✕ 先畫、▲▼ 後畫（entMk 最後才放進 els），出場隔一兩根就碰到下一筆進場時 ✕ 不會蓋掉三角
  const showLab = n <= 250, tlab = [], want = [], entMk = [];
  marks.forEach((m) => {
    const li = m.i - a, bb = bars[li], x = X(li);
    const t = m.kind === "entry" ? byEntry.get(m.i) : byExit.get(m.i);
    if (!t) return;
    const hit = { "data-tip": m.kind, "data-i": m.i, onMouseEnter: (e) => onTip && onTip(m.kind, t, e, false), onMouseLeave: () => onTip && onTip(null),
      onClick: (e) => { e.stopPropagation(); onTip && onTip(m.kind, t, e, true); }, onFocus: (e) => onTip && onTip(m.kind, t, e, false),
      onBlur: () => onTip && onTip(null), tabIndex: 0, role: "button",
      "aria-label": (t.side === 1 ? "多單" : "空單") + (m.kind === "entry" ? "進場 " + t.entry_t : "出場 " + t.exit_t) };
    // 旁邊的字（多進 價格／原因 價格 報酬%）滑過也出同一個說明；不另給 tabIndex（鍵盤焦點留在記號上，免得一筆聚焦兩次）
    const lt = { "data-tip": m.kind, "data-i": m.i, onMouseEnter: hit.onMouseEnter, onMouseLeave: hit.onMouseLeave, onClick: hit.onClick, "aria-hidden": "true" };
    if (m.kind === "entry") {
      const s = t.side, y = s === 1 ? Y(bb.l) + 5 : Y(bb.h) - 5, col = s === 1 ? K_UP : K_DN;
      entMk.push(<g key={"me" + m.i} className="mk-hit" {...hit}>
        <circle cx={x} cy={y + s * 7} r="12" fill="transparent" />
        <path className="mk-entry" d={`M${x.toFixed(1)} ${y.toFixed(1)} l-7 ${s * 12} h14 z`} fill={col} stroke="#0b0f15" strokeWidth="1" />
      </g>);
      placed.push([x - 7, Math.min(y, y + s * 12), x + 7, Math.max(y, y + s * 12)]);
      const y0 = s === 1 ? y + 26 : y - 16, ym = y + s * 6 + 4;
      want.push([(s === 1 ? "多進 " : "空進 ") + fpx(t.entry), col, "te", [[x, y0, "middle"], [x + 10, ym, "start"], [x - 10, ym, "end"],
        [x, y0 + s * 13, "middle"], [x + 10, ym + s * 13, "start"], [x - 10, ym + s * 13, "end"], [x, y0 + s * 26, "middle"], [x, y0 + s * 39, "middle"]], lt, t, x, y + s * 7]);
    } else {
      const col = sideCol(t.side), y = Y(m.px); // ✕ 和字都用這筆的進場色，一眼對回它的多進／空進
      // ✕ 縮回 10px、描邊 2.4（墊底 4.5）：加大版會蓋到隔壁 K 的 ▲
      els.push(<g key={"mx" + m.i} className="mk-hit" {...hit}>
        <circle cx={x} cy={y} r="11" fill="transparent" />
        <path className="mk-exit-bg" d={`M${(x - 5).toFixed(1)} ${(y - 5).toFixed(1)}l10 10m0 -10l-10 10`} stroke="#0b0f15" strokeWidth="4.5" strokeLinecap="round" />
        <path className="mk-exit" d={`M${(x - 5).toFixed(1)} ${(y - 5).toFixed(1)}l10 10m0 -10l-10 10`} stroke={col} strokeWidth="2.4" strokeLinecap="round" />
      </g>);
      placed.push([x - 6, y - 6, x + 6, y + 6]);
      const dy = t.side === 1 ? 13 : -13, yb = y + (t.side === 1 ? 16 : -9), yo = y + (t.side === 1 ? -9 : 16);
      const sd = t.side === 1 ? "多" : "空", stop = m.tone === "stop";
      want.push([sd + (stop ? "停損 " : "出 ") + fpx(t.exit_px) + " " + fpc(t.pct), col, "tx", [[x + 9, yb, "start"], [x - 9, yb, "end"],
        [x + 10, y + 4, "start"], [x - 10, y + 4, "end"], [x + 9, yo, "start"], [x - 9, yo, "end"],
        [x + 9, yb + dy, "start"], [x - 9, yb + dy, "end"], [x + 9, yb + 2 * dy, "start"], [x - 9, yb + 2 * dy, "end"], [x + 9, yb + 3 * dy, "start"]], lt, t, x, y,
        sd + (stop ? "停損 " : " ") + fpx(t.entry) + "→" + fpx(t.exit_px) + " " + fpc(t.pct)]);   // 跟進場字合併時用
    }
  });
  els.push(...entMk);
  // 關鍵K：目前的 5 根（kk.cur＝③ 那 5 列）白框＋名次（框下方）；突破那根「破①↑」（紅，K 上方）／跌破「破①↓」（綠，K 下方），號碼＝來源 K 現在的名次；過去的來源 K 不框、字改「破↑／破↓」不帶號碼；滑過看日期價位量倍數；超過 250 根只留框和小點
  const kkEls = [], kkTall = [];
  if (kk) {
    const dt = (i) => md(full.bars[i].t).replace("-", "/"), mul = (j) => { const m = volMult(kk.V, j); return m ? "（量 " + m.toFixed(1) + " 倍）" : ""; };
    const curRk = new Map(kk.cur.map((x) => [x.j, x.rank]));
    for (const { j, rank } of kk.cur) {
      if (j < a || j >= b) continue;
      const x = X(j - a), y0 = Y(kk.H[j]) - 3, y1 = Y(kk.L[j]) + 3, lab = mark(rank);
      kkEls.push(<rect key={"kb" + j} className="kk-box" x={x - step / 2 - 1} y={y0} width={step + 2} height={Math.max(2, y1 - y0)} fill="none" stroke="#ffffff"
        strokeWidth="1.2" strokeOpacity=".85" clipPath={clip} data-j={j}><title>{dt(j) + " 大量 K 最高 " + fp(kk.H[j]) + " 最低 " + fp(kk.L[j]) + mul(j)}</title></rect>);
      if (!showLab) continue;
      let ly = y1 + 13;
      for (let k = 0; k < 4 && busyAt([x - 8, ly - 11, x + 8, ly + 2]); k++) ly += 13;
      placed.push([x - 8, ly - 11, x + 8, ly + 2]);
      kkEls.push(<text key={"kn" + j} className="kk-n" x={x} y={ly} textAnchor="middle">{lab}</text>);
    }
    for (const e of kk.ev) {
      if (e.k < a || e.k >= b) continue;
      // 號碼＝來源 K「現在」的名次（同白框、③）；已不在目前 5 根＝不寫號碼（當時名次寫在滑過說明）
      const bk = full.bars[e.k], x = X(e.k - a), up = e.dir === 1, cr = curRk.get(e.j), s = "破" + (cr ? mark(cr) : "") + (up ? "↑" : "↓");
      const tip = <title>{(up ? "突破 " : "跌破 ") + dt(e.j) + " 大量 K " + (up ? "最高 " + fp(kk.H[e.j]) : "最低 " + fp(kk.L[e.j])) + mul(e.j) + (cr ? "" : "；當時排第 " + mark(e.rank) + "，現在已不在前五")}</title>;
      if (!showLab) { kkEls.push(<circle key={"kd" + e.k + "_" + e.dir + "_" + e.j} className={"kk-b " + (up ? "up" : "dn")} cx={x} cy={up ? Y(bk.h) - 5 : Y(bk.l) + 5} r="2.5" fill={up ? K_UP : K_DN}>{tip}</circle>); continue; }
      // 位置：K 外側往外疊 5 層 × 原位／右／左，第一個不撞的；都撞就選重疊最少的（夾在價格區內，貼底貼頂時才不會兩個疊在一起）
      const w = tw(s), y0 = up ? Y(bk.h) - 6 : Y(bk.l) + 15, cands = [];
      for (let k = 0; k < 5; k++) for (const dx of [0, w * 0.6, -w * 0.6]) cands.push([Math.min(xr - w / 2, Math.max(L + w / 2, x + dx)), Math.min(T + PH - 2, Math.max(T + 12, y0 + (up ? -13 : 13) * k))]);
      const bx = ([cx, cy]) => [cx - w / 2, cy - 11, cx + w / 2, cy + 2];
      const free = cands.find((c) => !busyAt(bx(c)));
      const [lx, ly] = free || cands.reduce((u, c) => (hitArea(bx(c)) < hitArea(bx(u)) ? c : u), cands[0]);
      placed.push(bx([lx, ly]));
      if (smc) kkTall.push([lx - w / 2, ly - 13, lx + w / 2, ly + 4]);   // 實際字形（12px 粗體加描邊，量過上 13、下 4）：只給 SMC 字避開用；關鍵K 字本身不管 SMC 開關都放在同一個位置（12-05 B7）
      kkEls.push(<text key={"kt" + e.k + "_" + e.dir + "_" + e.j} className={"kk-b " + (up ? "up" : "dn")} x={lx} y={ly} textAnchor="middle" data-k={e.k} data-dir={e.dir}>{s}{tip}</text>);
    }
  }
  // 劇本規劃點記號：進場 ▲（空轉多，K 低點下）／▼（多轉空，K 高點上）、出場 ✕（在成交價）；旁邊寫「進場／出場1／出場2」，滑過看條件與損益。停損在示意段沒觸發＝只有虛線
  const scEls = [];
  if (sc) for (const r of sc.plan) {
    if (r.k == null || r.k < a || r.k >= b || r.kind === "stop") continue;
    const bk = full.bars[r.k], x = X(r.k - a), s = sc.dir, col = s === 1 ? K_UP : K_DN, h = scTip(r);
    const aria = { tabIndex: 0, role: "button", "aria-label": sc.name + " " + r.name + " " + bk.t, onFocus: h.onMouseEnter, onBlur: h.onMouseLeave };
    let y, ly;
    if (r.kind === "entry") {
      y = s === 1 ? Y(bk.l) + 5 : Y(bk.h) - 5;
      scEls.push(<g key={"scm" + r.kind} className="mk-hit sc-mk" data-sc={r.kind} data-k={r.k} {...h} {...aria}><circle cx={x} cy={y + s * 7} r="12" fill="transparent" />
        <path d={`M${x.toFixed(1)} ${y.toFixed(1)} l-7 ${s * 12} h14 z`} fill={col} stroke="#0b0f15" strokeWidth="1" /></g>);
      placed.push([x - 7, Math.min(y, y + s * 12), x + 7, Math.max(y, y + s * 12)]);
      ly = s === 1 ? y + 26 : y - 16;
    } else {
      y = Y(r.p);
      const dd = `M${(x - 5).toFixed(1)} ${(y - 5).toFixed(1)}l10 10m0 -10l-10 10`;
      scEls.push(<g key={"scm" + r.kind} className="mk-hit sc-mk" data-sc={r.kind} data-k={r.k} {...h} {...aria}><circle cx={x} cy={y} r="11" fill="transparent" />
        <path d={dd} stroke="#0b0f15" strokeWidth="4.5" strokeLinecap="round" /><path d={dd} stroke={col} strokeWidth="2.4" strokeLinecap="round" /></g>);
      placed.push([x - 6, y - 6, x + 6, y + 6]);
      ly = s === 1 ? y - 10 : y + 19;
    }
    const w = tw("劇本" + r.name);
    for (let q = 0; q < 4 && busyAt([x - w / 2, ly - 12, x + w / 2, ly + 3]); q++) ly += (r.kind === "entry" ? s : -s) * 13;
    ly = Math.min(T + PH - 2, Math.max(T + 12, ly));
    placed.push([x - w / 2, ly - 12, x + w / 2, ly + 3]);
    scEls.push(<text key={"sct" + r.kind} className="sc-t mk-lab" x={x} y={ly} textAnchor="middle" style={{ fill: col }} {...h}>{"劇本" + r.name}</text>);
  }
  // 島狀反轉的字：進出場記號放好之後才放，畫在 K 棒和記號上面
  const islEls = [];
  for (const [x0, x1, yt, yb, top, k] of islWant) {
    // 島挨太近或碰到左上線名：字先往外疊開，外面沒位置（貼到圖頂／圖底）就改放框的另一側、再左右挪；都撞就選重疊最少的
    const cl = (y) => Math.min(T + PH - 3, Math.max(T + 11, y));
    const out = top ? [yt - 5, yt - 19, yt - 33, yt - 47] : [yb + 14, yb + 28, yb + 42, yb + 56], inn = top ? [yb + 14, yb + 28, yb + 42] : [yt - 5, yt - 19, yt - 33];
    const cx = Math.min(xr - 40, Math.max(L + 40, (x0 + x1) / 2));
    let best = null;
    for (const dx of [0, 76, -76]) {
      const lx0 = Math.min(xr - 40, Math.max(L + 40, cx + dx));
      for (const y of [...out, ...inn].map(cl)) {
        const bx = [lx0 - 36, y - 12, lx0 + 36, y + 4], o = hitArea(bx);
        if (!best || o < best[2]) best = [lx0, y, o, bx];
        if (!o) break;
      }
      if (!best[2]) break;
    }
    const [lx, ly] = best;
    placed.push(best[3]);
    islEls.push(<text key={"ist" + k} className="isl-t" x={lx} y={ly} textAnchor="middle">{top ? "頂部島狀反轉" : "底部島狀反轉"}</text>);
  }
  // 盤中未定（進出場記號放好之後才找位置，不會蓋到 ▲▼✕）：字往左寫會蓋到前幾根 K 和均線 → 放在字底下那幾根的最高點（含均線）上方，沒位置就放最低點下方；墊一塊底色、最後才畫
  const unfEls = [];
  for (const [i, x] of unfAt) {
    const s = String(d.unfinished_label || "盤中未定").split("（")[0], w = tw(s) + 4;   // 台股「Yahoo 盤中值，尚未定案（以證交所收盤為準）」圖上只寫括號前，全文在標題列
    let hiP = -Infinity, loP = Infinity;
    for (let j = Math.max(0, Math.floor(i - (w + step) / step)); j <= i; j++) {
      const bj = bars[j];
      for (const v of [bj.h, bj.l, bj.c, ch.exit_line ? ch.exit_line[a + j] : null, yr ? yr[a + j] : null, ...smas.map(([, arr]) => (arr ? arr[a + j] : null))]) {
        if (v != null && Number.isFinite(v)) { hiP = Math.max(hiP, v); loP = Math.min(loP, v); }
      }
    }
    if (!Number.isFinite(hiP)) continue;
    const cl = (y) => Math.min(T + PH - 3, Math.max(T + 12, y));
    const cands = [Y(hiP) - 6, Y(hiP) - 20, Y(hiP) - 34, Y(loP) + 16, Y(loP) + 30].map(cl);
    const box = (y) => [x - w + 2, y - 12, x + 2, y + 3];
    const uy = cands.reduce((u, y) => (hitArea(box(y)) < hitArea(box(u)) ? y : u), cands[0]);   // 第一個不撞的；都撞就選重疊最少的
    placed.push(box(uy));
    unfEls.push(<rect key={"ufb" + i} className="unf-bg" x={x - w + 2} y={uy - 12} width={w} height={15} rx="2" fill="#0b0f15" fillOpacity=".85" />,
      <text key={"uf" + i} className="unf" x={x} y={uy} textAnchor="end">{s}</text>);
  }
  els.push(...kels);   // 圖上直接寫線的名字（不用點開圖例；位置上面已佔好）
  if (trd.sideLabel && !marks.length) els.push(<text key="sidenone" className="ckey" data-side-empty="" x={xr - 6} y={T + 13} textAnchor="end" style={{ fill: "#ffffff" }}>{"區間內沒有" + trd.sideNone + "訊號"}</text>);
  // 同一筆的出場字若貼到（8px 內）它的進場字、或進出只隔 ≤2 根：拿掉進場字（▲ 留著），出場處改寫一個「多 進價→出價 報酬%」（停損：「多停損 …」）
  const near = (p, q, g) => p[0] < q[2] + g && p[2] > q[0] - g && p[1] < q[3] + g && p[3] > q[1] - g;
  const ents = new Map(), labs = [];
  if (showLab) want.forEach(([s0, col, cls0, cands, lt, t, mx, my, ms]) => {
    const fit = (s) => {
      const w = tw(s);
      let best = null;
      for (const [x, y, anchor] of cands) {
        const x0 = Math.min(xr - 2 - w, Math.max(L + 2, anchor === "middle" ? x - w / 2 : anchor === "end" ? x - w : x));
        const yy = Math.min(T + PH - 2, Math.max(T + 12, y)), bx = [x0, yy - 12, x0 + w, yy + 4], o = hitArea(bx);
        if (!best || o < best[2]) best = [x0, yy, o, bx];
        if (o === 0) break;
      }
      return best;
    };
    let s = s0, cls = cls0, best = fit(s);
    const e = cls0 === "tx" ? ents.get(t.entry_i) : null;
    if (e && !e.gone && (t.exit_i - t.entry_i <= 2 || near(best[3], e.bx, 8))) {
      e.gone = true; placed[e.pi] = [-1e9, -1e9, -1e9, -1e9]; tlab[e.ti] = null;
      s = ms; cls = "tx tm"; best = fit(s);
    }
    const r = { bx: best[3], pi: placed.length, ti: tlab.length, mx, my, col };
    if (cls0 === "te") ents.set(t.entry_i, r);
    labs.push(r);
    placed.push(best[3]);
    tlab.push(<text key={"tlb" + tlab.length} className={cls + " mk-lab"} {...lt} x={best[0]} y={best[1]} textAnchor="start" style={{ fill: col }} data-ov={best[2] ? Math.round(best[2]) : undefined}>{s}</text>);
  });
  // 止漲訊號（12-02，lib/ta-kstop.js；v2 瘦身）：只畫高檔出現的。確認＝綠字（K 上方，避開別的字）＋K 下方綠虛線連到確認那根 ▲；
  // 等待中（淡綠）／被推翻（灰）不寫字，只在那根 K 上方畫小點，滑過小點才跳說明；確認距上一個同方向確認字 ≤10 根（lib ksGroup）也只畫深綠點、不拉線；可見超過 250 根確認也改小點
  // 止跌（12-03，e.dn）＝整套上下鏡像、紅色系：字優先 K 下方、紅虛線在 K 上方連到確認那根 ▼、小點先往下疊
  const ksEls = [];
  if (ks) {
    const brsU = [], brsD = [], dots = [], dxy = [];
    // 手機（12-03）：小點多一圈 r9 感應圈（.ks-hit，只在 pointer:coarse 顯示），圈會互疊 → 點到感應圈改取離手指最近的點，不是最上層那顆
    // Chromium 觸控會把合成的 mousedown／click 座標吸到感應圈中心（touch adjustment），pointerdown 是手指真正位置 → 600ms 內有就用它
    const near = (ev, info) => { const m = ev.target && ev.target.classList && ev.target.classList.contains("ks-hit") && ev.target.ownerSVGElement && ev.target.ownerSVGElement.getScreenCTM();
      if (!m) return info; const lp = ksLastP && ev.timeStamp - ksLastP[2] < 600 ? ksLastP : [ev.clientX, ev.clientY];
      const p = new DOMPoint(lp[0], lp[1]).matrixTransform(m.inverse()); return ksNear(dxy, p.x, p.y) || info; };
    const hOf = (e, info) => ({ "data-tip": "ks", "data-i": e.i, "data-type": e.type, "data-stage": e.stage, "data-dn": e.dn ? "1" : undefined, onMouseEnter: (ev) => onTip && onTip("ks", near(ev, info), ev, false), onMouseLeave: () => onTip && onTip(null),
      onPointerDown: (ev) => { ksLastP = [ev.clientX, ev.clientY, ev.timeStamp]; }, onClick: (ev) => { ev.stopPropagation(); onTip && onTip("ks", near(ev, info), ev, true); } });
    for (const e of ks) {
      if (e.i < a || e.i >= b) continue;
      const dn = !!e.dn, CO = dn ? KF_COL : KS_COL, li = e.i - a, x = X(li), col = CO[e.stage], inf = (dn ? kfInfo : ksInfo)(e, full.bars, d.tf, d.bars_completed, fp), h = hOf(e, inf);
      if (e.stage !== "confirm" || e.near || !showLab) { dots.push([e, li, x, col, h, inf]); if (e.stage !== "confirm" || e.near) continue; }   // e.near＝同一段前面 10 根內已有同方向確認字：只畫點
      if (e.si != null) {
        // 止漲：K 下方（最低價再往下 8px）橫線、▲ 朝上指確認那根；止跌（sg＝−1）：K 上方、▼ 朝下
        const c = Math.min(e.si, b - 1) - a, sg = dn ? -1 : 1, brs = dn ? brsD : brsU, edge = (q) => Y(dn ? q.h : q.l) + 2 * sg;
        let yy = -Infinity;
        for (let j = li; j <= c; j++) yy = Math.max(yy, sg * Y(dn ? bars[j].h : bars[j].l));
        yy = sg * yy + 8 * sg;
        const xb = e.si < b ? X(e.si - a) : xr;
        // ▲▼ 的框也進避讓：撞到先放好的字／交易記號（關鍵K「破N↑」常落在確認那根）就連同橫線再往外挪，最多 8 步；都撞退回重疊最少那格（12-03 審查）
        // 框四邊多留 2px（別的字的佔位框是估的，同 ks-t 找位置）
        const ab = (v) => (dn ? [xb - 6.5, v - 4, xb + 6.5, v + 7] : [xb - 6.5, v - 7, xb + 6.5, v + 4]), room = (v) => (dn ? v - 7 >= T : v + 7 <= T + PH);
        for (let moved = true, k = 0, best = null; moved;) {
          moved = false;
          for (const r of brs) if (r[0] - 3 < xb && x < r[1] + 3 && Math.abs(r[2] - yy) < 4.5) { yy = r[2] + 5 * sg; moved = true; }   // 4.5 不是 5：浮點誤差會無窮迴圈（同 demo）
          if (moved || e.si >= b || !busyAt(ab(yy))) continue;
          const o = hitArea(ab(yy));
          if (!best || o < best[1]) best = [yy, o];   // 這格已過同方向橫線檢查，退回來不會疊線
          if (k < 8 && room(yy + 5 * sg)) { yy += 5 * sg; k++; moved = true; } else yy = best[0];
        }
        brs.push([x, xb, yy]);
        if (e.si < b) placed.push(ab(yy));
        els.push(<path key={"ksl" + e.i + e.type + (e.dn ? "v" : "")} className="ks-ln" d={"M" + f1d(x) + "," + f1d(edge(bars[li])) + "V" + f1d(yy) + "H" + f1d(xb) + (e.si < b ? "V" + f1d(edge(bars[e.si - a])) : "")}
          fill="none" stroke={CO.confirm} strokeWidth="1" strokeDasharray="1 3" strokeLinecap="round" strokeOpacity=".85" clipPath={clip} pointerEvents="none" />);
        if (e.si < b) ksEls.push(<path key={"ksa" + e.i + e.type + (e.dn ? "v" : "")} className="ks-a" d={"M" + f1d(xb) + "," + f1d(yy - 5 * sg) + "l-4.5," + 7 * sg + "h9z"} fill={CO.confirm} {...h} />);
      }
      if (!showLab) continue;
      // 位置：K 上方往上疊 × 原位／左右錯開，貼頂放不下改 K 下方往下疊；第一個不壓 K 棒（影線）、不撞別的字的；都撞選重疊最少的。離 K 遠就拉細引線
      // 找位置的框比字實際框（約 [v−13, v+3]）四邊再多留 2px：別的字的佔位框是估的字寬，留邊才不會擦到（NQ1! 12-02 擦邊 1–2px）
      const w = tw(e.label) * 0.92 + 2, cands = [];
      const bx = ([u, v]) => [u - w / 2 - 2, v - 15, u + w / 2 + 2, v + 5];
      const kHit = (r) => {
        let z = 0;
        for (let j = Math.max(0, Math.floor((r[0] - L) / step - 1)); j <= Math.min(n - 1, Math.ceil((r[2] - L) / step)); j++) {
          const q = bars[j], cx = X(j);
          if (q.h == null || cx + bw / 2 < r[0] || cx - bw / 2 > r[2]) continue;
          z += Math.max(0, Math.min(r[3], Y(q.l)) - Math.max(r[1], Y(q.h)));
        }
        return z;
      };
      const cx = (dx) => Math.min(xr - w / 2, Math.max(L + w / 2, x + dx * w));
      for (let r = 0; r < 12; r++) for (const dx of [0, 0.7, -0.7, 1.4, -1.4]) {
        const ya = Y(bars[li].h) - 4 - 13 * r, yb = Y(bars[li].l) + 15 + 13 * r;
        if (ya - 13 >= T) cands.push([cx(dx), ya, r * 13 + Math.abs(dx * w) * 1.5 + (dn ? 40 : 0)]);
        if (yb + 3 <= T + PH) cands.push([cx(dx), yb, r * 13 + Math.abs(dx * w) * 1.5 + (dn ? 0 : 40)]);   // 離自己那一側（止漲上方、止跌下方）：多 40px 成本
      }
      if (!cands.length) cands.push([x, T + 13, 0]);
      cands.sort((u, v) => u[2] - v[2]);
      const free = cands.find((c) => !busyAt(bx(c)) && !kHit(bx(c))) || cands.find((c) => !busyAt(bx(c)));
      const [lx, ly] = free || cands.reduce((u, c) => (hitArea(bx(c)) < hitArea(bx(u)) ? c : u), cands[0]);
      placed.push(bx([lx, ly]));
      // 被擠到另一側（止漲在 K 下方／止跌在 K 上方）一律拉引線，至少 5px 看得到（12-03 Yoda：不然會看成隔壁 K 的字）
      const up = ly < Y(bars[li].h), flip = up === dn, py = up ? ly + 3 : ly - 12;
      let ay = up ? Y(bars[li].h) - 2 : Y(bars[li].l) + 2;
      if (flip && Math.abs(py - ay) < 5) ay = py + (up ? 5 : -5);
      if (flip || Math.abs(py - ay) > 14 || Math.abs(lx - x) > 8) ksEls.unshift(<line key={"ksp" + e.i + e.type + (e.dn ? "v" : "")} className="ks-lead" x1={lx} y1={py} x2={x} y2={ay} stroke={col} strokeWidth="1" strokeOpacity=".6" pointerEvents="none" />);
      ksEls.push(<text key={"kst" + e.i + e.type + (e.dn ? "v" : "")} className="ks-t" x={lx} y={ly} textAnchor="middle" style={{ fill: col }} {...h}>{e.label}</text>);
    }
    // 小點：確認字放好之後才放，K 上方往上疊（同一根幾個點、或撞到字就往上 7px）；上方貼頂沒位置改 K 下方往下疊；都撞選重疊最少的。滑過的感應圈比點大
    for (const [e, li, x, col, h, inf] of dots) {
      const db = (y) => [x - 4.5, y - 4.5, x + 4.5, y + 4.5], ys = [], yd = [];
      for (let k = 0, y = Y(bars[li].h) - 6; k < 12 && y - 4 >= T; k++, y -= 7) ys.push(y);
      for (let k = 0, y = Y(bars[li].l) + 6; k < 12 && y + 4 <= T + PH; k++, y += 7) yd.push(y);
      if (e.dn) ys.unshift(...yd); else ys.push(...yd);   // 止跌先往下疊
      if (!ys.length) ys.push(T + 4);
      const y = ys.find((v) => !busyAt(db(v))) ?? ys.reduce((u, v) => (hitArea(db(v)) < hitArea(db(u)) ? v : u), ys[0]);
      placed.push(db(y));
      // 換到另一側（止漲點在 K 下方／止跌點在 K 上方）又離 K 超過一格（7px）：短引線連回 K（12-03）
      const yh = Y(bars[li].h), yl = Y(bars[li].l), fl = e.dn ? y < yh : y > yl, ke = y < yh ? yh - 2 : yl + 2;
      if (fl && Math.abs(y - ke) > 6 + 7) ksEls.unshift(<line key={"kspd" + e.i + e.type + (e.dn ? "v" : "")} className="ks-lead ks-dlead" x1={x} y1={y + (y < ke ? 3.5 : -3.5)} x2={x} y2={ke} stroke={col} strokeWidth="1" strokeOpacity=".6" pointerEvents="none" />);
      dxy.push([x, y, inf]);
      ksEls.push(<g key={"ksd" + e.i + e.type + (e.dn ? "v" : "")} className="ks-d" {...h}><circle cx={x} cy={y} r="6" fill="transparent" /><circle cx={x} cy={y} r="3" fill={col} stroke="#0b0f15" strokeWidth="1" /><circle className="ks-hit" cx={x} cy={y} r="9" fill="transparent" pointerEvents="all" /></g>);
    }
  }
  // 波段訊號梯子（12-03）：每段連續成立只標第一天；底部四階標 K 下方、頂部兩階標 K 上方，一律紅字（亮＝紅）；可見超過 250 根只畫紅點；滑過看說明
  const ladEls = [];
  for (const e of lad || []) {
    if (e.i < a || e.i >= b) continue;
    const li = e.i - a, x = X(li), bk = bars[li], up = !!e.top;
    if (bk.h == null || bk.l == null) continue;
    const h = { "data-tip": "lad", "data-lad": e.key, "data-d": e.d, onMouseEnter: (ev) => onTip && onTip("lad", e.info, ev, false), onMouseLeave: () => onTip && onTip(null),
      onClick: (ev) => { ev.stopPropagation(); onTip && onTip("lad", e.info, ev, true); } };
    // 字：先找原本那側，沒空位再找另一側；兩側都沒空位（例如 K 貼底又有關鍵K 名次字）→ 跟關掉文字時一樣只畫紅點，不硬壓別的字
    const w = tw(e.lab) * 0.92 + 4, bx = ([u, v]) => [u - w / 2, v - 12, u + w / 2, v + 3], cands = [];
    if (showLab) for (const ab of [up, !up]) for (let r = 0; r < 8; r++) for (const dx of [0, 0.8, -0.8]) {
      const yy = ab ? Y(bk.h) - 6 - 13 * r : Y(bk.l) + 16 + 13 * r;
      if (yy - 12 >= T && yy + 3 <= T + PH) cands.push([Math.min(xr - w / 2, Math.max(L + w / 2, x + dx * w)), yy]);
    }
    const hit = cands.find((c) => !busyAt(bx(c)));
    if (!hit) {
      const y = up ? Y(bk.h) - 9 : Y(bk.l) + 9;
      ladEls.push(<g key={"lad" + e.key + e.i} className="lad-d" {...h}><circle cx={x} cy={y} r="6" fill="transparent" /><circle cx={x} cy={y} r="3" fill={LAD_COL} stroke="#0b0f15" strokeWidth="1" /></g>);
      continue;
    }
    const [lx, ly] = hit, ab = ly < Y(bk.h);
    placed.push(bx([lx, ly]));
    const ay = ab ? Y(bk.h) - 2 : Y(bk.l) + 2, py = ab ? ly + 3 : ly - 11;
    if (Math.abs(py - ay) > 14 || Math.abs(lx - x) > 8) ladEls.unshift(<line key={"ladl" + e.key + e.i} className="lad-lead" x1={lx} y1={py} x2={x} y2={ay} stroke={LAD_COL} strokeWidth="1" strokeOpacity=".6" pointerEvents="none" />);
    ladEls.push(<text key={"lad" + e.key + e.i} className="lad-t" x={lx} y={ly} textAnchor="middle" style={{ fill: LAD_COL }} {...h}>{e.lab}</text>);
  }
  // 字被擠到離記號 >20px：畫 1px 同色細引線，從字框最近的點連到記號（停在記號外 8px，不蓋到記號）
  const leads = [];
  for (const { bx, mx, my, col, gone } of labs) {
    if (gone) continue;
    const px = Math.min(bx[2], Math.max(bx[0], mx)), py = Math.min(bx[3], Math.max(bx[1], my)), dd = Math.hypot(mx - px, my - py);
    if (dd <= 20) continue;
    const f = (dd - 8) / dd;
    leads.push(<line key={"ld" + leads.length} className="mk-lead" x1={px} y1={py} x2={px + (mx - px) * f} y2={py + (my - py) * f} stroke={col} strokeWidth="1" />);
  }
  // 12-02：缺字先放、後面的字（停損、進出場、島狀反轉…）擠不下時會壓到它 → 被壓到的缺字改到它別的候選位置（不壓 K、不撞任何字）；都沒空位就留原位
  for (const g of glAt) {
    const ov = (bx) => placed.some((p, j) => j !== g.pi && bx[0] < p[2] && bx[2] > p[0] && bx[1] < p[3] && bx[3] > p[1]);
    if (!ov(placed[g.pi])) continue;
    const c = g.cands.find((u) => g.kHit(g.gb(u)) === 0 && !ov(g.gb(u)));
    if (!c) continue;
    placed[g.pi] = g.gb(c);
    els[els.findIndex((e) => e && e.key === g.key)] = g.mk(c);
  }
  // 12-05 B7：缺字重排要在 SMC 字之前做完——SMC 字（和只為 SMC 登記的「今天／示意 K →」框）放進 placed 之後才重排，缺字會因 SMC 開關換位置
  if (scX != null && smTxt.length + smMust.length + smLate.length) {   // 劇本的「今天 …」「示意 K →」沒登記在 placed：SMC 的字要避開它們
    const ts = sc.at > a ? "今天 " + md(full.bars[sc.at - 1].t) : "";
    if (ts) placed.push([scX - 7 - tw(ts), T + 12, scX - 3, T + 30]);
    placed.push([scX + 4, T + 12, scX + 8 + tw("示意 K →"), T + 30]);
  }
  for (const z of smMust) smPut(z, true);   // SMC 的字等別的字（盤中未定、進出場、缺口…）都放好了才找空位：結構線字、掃流動性一定畫
  for (const z of smLate) smPut(z, false);   // 其他 SMC 字撞到就不畫
  els.push(...smTxt, ...kkEls, ...islEls, ...ksEls, ...ladEls, ...unfEls, ...leads, ...tlab, ...scEls, ...ddEls);  // 右側標籤避讓（由上到下排、不重疊、不超出價格區）；圖外的價位貼邊、加 ↑／↓
  for (const z of lab) {
    if (z.y < T) { z.y = T; z.t = "↑" + z.t; }
    else if (z.y > T + PH) { z.y = T + PH; z.t = "↓" + z.t; }
  }
  lab.sort((u, w) => u.y - w.y);
  const hs = lab.map((z) => (z.cr ? 20 : 14) + (z.nt ? 13 : 0));   // 抵扣價推演的 a／b／c 大標籤高一點
  const ys = []; let last = -1e9, lh = 0;
  lab.forEach((z, k) => { const ny = Math.max(z.y, last + lh); ys.push(ny); last = ny; lh = hs[k]; });
  const over = ys.length ? ys[ys.length - 1] + hs[hs.length - 1] - 14 - (T + PH) : 0;
  if (over > 0) {
    ys[ys.length - 1] -= over;   // 12-01：只把最底下那個往上推、上面的碰到才跟著推（原本整排一起上移，貼頂的標籤會被推出圖外）
    for (let k = ys.length - 2; k >= 0; k--) ys[k] = Math.min(ys[k], ys[k + 1] - hs[k]);
  }
  // D-41：撐壓標籤實際量起來超出右緣才把字距壓進去（例：美股兩位小數＋雙頂頸線◆★）；沒超出的一律不動
  const fitR = (el) => { if (!el) return; el.removeAttribute("textLength"); el.removeAttribute("lengthAdjust"); const room = R - 13;
    if (el.getComputedTextLength() > room) { el.setAttribute("textLength", room); el.setAttribute("lengthAdjust", "spacingAndGlyphs"); } };
  lab.forEach((z, k) => {
    const ty = ys[k];
    els.push(<line key={"lk" + k} x1={xr} x2={xr + 7} y1={z.y} y2={ty} stroke={z.col} strokeWidth="1" strokeOpacity=".6" />);
    if (z.box || z.big) els.push(<rect key={"lb" + k} className={z.big ? "cr-tag" : "cr-box"} x={xr + 7} y={ty - 9} width={tw(z.t) * (z.cr ? 1 : 0.92) + 8} height={18} rx="3"
      fill={z.big ? z.col : "#0b0f15"} stroke={z.col} strokeDasharray={z.big ? undefined : "3 2"} />);
    els.push(<text key={"lt" + k} className={"srl" + (z.cr ? " cr-tt" : "") + (z.tip ? " mk-lab" : "") + (z.sr ? " sr-t" : "")} {...z.tip} x={xr + 11} y={ty + 4} style={{ fill: z.big ? "#0b0f15" : z.col }} data-cr={z.cr} ref={z.sr ? fitR : undefined}>{z.t}</text>);
    let sx = xr + 7 + tw(z.t) + 8 + 4;   // 跟 a 幾乎同價的 b／c：同一高度接在 a 標籤右邊
    for (const q of z.side || []) {
      els.push(<rect key={"lb" + k + q.cr} className="cr-tag" x={sx} y={ty - 9} width={tw(q.t) + 8} height={18} rx="3" fill={q.col} stroke={q.col} />);
      els.push(<text key={"lt" + k + q.cr} className="srl cr-tt" x={sx + 4} y={ty + 4} style={{ fill: "#0b0f15" }} data-cr={q.cr} data-side="">{q.t}</text>);
      sx += tw(q.t) + 12;
    }
    if (z.nt) els.push(<text key={"ln" + k} className="srn" x={xr + 10} y={ty + 17}>{z.nt}</text>);
  });
  const lc = bars[n - 1].c;
  if (lc != null && b === full.bars.length && !sc) els.push(<circle key="lc" className="lastc" cx={X(n - 1)} cy={Y(lc)} r="3" fill="#ffffff" />);
  // 副圖（12-03）：成交量下方、同一條 X 軸（跟縮放、拖曳、導覽列同步），一次一種；左上寫名稱與線名、右軸寫可見區最後一根的值；滑過看那根各線的值
  const S0 = VB + 14, S1 = S0 + SH;
  if (sub) {
    const sy = (v) => S1 - ((Math.min(sub.hi, Math.max(sub.lo, v)) - sub.lo) / (sub.hi - sub.lo || 1)) * SH, sfx = sub.pct ? "%" : "";
    els.push(<rect key="sbg" x={L} y={S0} width={pw} height={SH} fill="#ffffff" fillOpacity=".025" />);
    for (const v of sub.ticks) {
      els.push(<line key={"sg" + v} className="grid" x1={L} x2={xr} y1={sy(v)} y2={sy(v)} />);
      els.push(<text key={"sgt" + v} className="ax" x={L - 6} y={sy(v) + 4} textAnchor="end">{v + sfx}</text>);
    }
    const sl = [];
    sub.lines.forEach(([k, , col, al]) => {
      const segs = []; let cur = [];
      for (let i = 0; i < n; i = i + grp < n || i === n - 1 ? i + grp : n - 1) {
        const v = al.v[a + i];
        if (v == null) { if (cur.length > 1) segs.push(cur); else if (cur.length === 1) sl.push(<circle key={"sd" + k + i} cx={cur[0].split(",")[0]} cy={cur[0].split(",")[1]} r="1.6" fill={col} />); cur = []; }
        else cur.push(f1d(X(i)) + "," + f1d(sy(v)));
        if (i === n - 1) break;
      }
      if (cur.length > 1) segs.push(cur); else if (cur.length === 1) sl.push(<circle key={"sde" + k} cx={cur[0].split(",")[0]} cy={cur[0].split(",")[1]} r="1.6" fill={col} />);
      segs.forEach((sg, j) => sl.push(<polyline key={"sl" + k + j} className="sub-l" data-sub={k} points={sg.join(" ")} fill="none" stroke={col} strokeWidth="1.6" strokeOpacity=".95" />));
    });
    els.push(<g key="subl" clipPath={"url(#" + cid + "s)"}>{sl}</g>);
    // 各線在可見區最後一個有值的位置：比可見區最後一根早＝資料源晚一天以上，圖例寫「到 MM-DD」（右軸數字是那天的值）；可見區整段沒值＝圖例淡化＋中央一行小字
    const lastI = (al) => { for (let i = b - 1; i >= a; i--) if (al.v[i] != null) return i; return -1; };
    const dOf = (al, i) => al.d[i] || isoDay(full.bars[i].t);
    const lk = sub.lines.map(([k, nm, col, al]) => { const i = lastI(al); return [k, nm, col, al, i]; });
    const miss = [];
    let sx = L + 6;
    for (const [, nm, col, al, i] of [[null, sub.name, "#9aa4b2", null, 0], ...lk]) {
      const t = al && i >= 0 && i < b - 1 ? nm + " 到 " + md(dOf(al, i)) : nm;
      if (al && i < 0) { const f0 = al.v.findIndex((v) => v != null); miss.push(nm + (f0 >= b ? " " + dOf(al, f0) + " 起" : f0 < 0 ? " 沒有資料" : " 這段沒有資料")); }
      els.push(<text key={"sk" + nm} className="ckey sub-k" x={sx} y={S0 + 12} style={{ fill: col }} fillOpacity={al && i < 0 ? 0.35 : 1}>{t}</text>);
      sx += tw(t) * 0.92 + 12;
    }
    if (miss.length) els.push(<text key="smiss" className="ckey sub-miss" x={L + pw / 2} y={S0 + SH / 2 + 8} textAnchor="middle" style={{ fill: "#9aa4b2" }}>{miss.join("；")}</text>);
    const rl = lk.filter((z) => z[4] >= 0).map(([k, , col, al, i]) => [k, col, al.v[i]]).sort((u, w2) => sy(u[2]) - sy(w2[2]));
    const rys = [];   // 由上往下排、間距 12；最底下超出副圖就往上推（同右側價格標籤）
    rl.forEach(([, , v], k) => rys.push(Math.max(sy(v) + 4, k ? rys[k - 1] + 12 : S0 + 8)));
    for (let k = rys.length - 1; k >= 0; k--) rys[k] = Math.min(rys[k], k === rys.length - 1 ? S1 + 4 : rys[k + 1] - 12);
    rl.forEach(([k, col, v], j) => els.push(<text key={"sr" + k} className="srl sub-v" x={xr + 6} y={rys[j]} style={{ fill: col }} data-sub={k}>{v.toFixed(sub.nd) + sfx}</text>));
    const subAt = (ev) => {
      const sv = ev.currentTarget.ownerSVGElement, m = sv && sv.getScreenCTM && sv.getScreenCTM();
      return m && m.a ? Math.max(0, Math.min(n - 1, Math.floor(((ev.clientX - m.e) / m.a - L) / step))) : null;
    };
    const subTip = (pin) => (ev) => {
      const i = subAt(ev);
      if (i == null || (!pin && ev.currentTarget.dataset.hi === String(i))) return;
      ev.currentTarget.dataset.hi = String(i);
      if (pin) ev.stopPropagation();
      onTip && onTip("sub", sub.info(a + i), ev, pin);
    };
    els.push(<rect key="shit" className="sub-hit" data-tip="sub" x={L} y={S0} width={pw} height={SH} fill="transparent" onMouseMove={subTip(false)}
      onMouseLeave={(ev) => { ev.currentTarget.dataset.hi = ""; onTip && onTip(null); }} onClick={subTip(true)} />);
  }
  // 框選中：半透明框＋「起～迄，共 N 根」；不到 10 根（放開不會放大）框改灰
  if (brush) {
    const u0 = Math.max(0, brush[0] - a), u1 = Math.min(n - 1, brush[1] - a), cnt = u1 - u0 + 1, ok = cnt >= ZOOM_MIN;
    const bx0 = X(u0) - step / 2, bx1 = X(u1) + step / 2;
    const s = String(bars[u0].t || "").slice(0, 16) + "～" + String(bars[u1].t || "").slice(0, 16) + "，共 " + cnt + " 根";
    const cx = Math.min(xr - tw(s) / 2 - 4, Math.max(L + tw(s) / 2 + 4, (bx0 + bx1) / 2));
    els.push(<rect key="brush" className="brush" x={bx0} y={T} width={Math.max(1, bx1 - bx0)} height={(sub ? S1 : VB) - T} fill={ok ? "#3d8bfd" : "#8b95a3"} fillOpacity=".16"
      stroke={ok ? "#9ad0ff" : "#8b95a3"} strokeWidth="1" data-n={cnt} />);
    els.push(<text key="brusht" className="brush-t" x={cx} y={T + 30} textAnchor="middle" style={{ fill: ok ? "#ffffff" : "#9aa4b2" }}>{s}</text>);
  }
  return (
    <svg className="ta-k" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={TF_ZH[d.tf] + "線圖"} data-n={n} data-a={a} data-b={b}>
      <rect x="0" y="0" width={W} height={H} fill="#0b0f15" />
      <defs><clipPath id={cid}><rect x={L} y={T} width={pw} height={PH} /></clipPath>{sub ? <clipPath id={cid + "s"}><rect x={L} y={S0} width={pw} height={SH} /></clipPath> : null}
        {smOn("pd") ? <pattern id={cid + "ote"} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2" height="6" fill="#2997ff" fillOpacity=".28" /></pattern> : null}</defs>
      {els}
    </svg>
  );
}

// ───────── 劇本（11-24）─────────
// 工具列兩顆鈕：一次只開一顆、再按收起；週K 停用（說明只放鈕的 title／aria-label，工具列不另放字，1440 才排得下一行）
const SC_DIRS = [["up", "空轉多劇本"], ["dn", "多轉空劇本"]], SC_TFS = ["1H", "4H", "D"], SC_ONLY_TXT = "劇本限 1H／4H／日K";
const nextSc = (cur, k) => (cur === k ? null : k);
function ScBtns({ sc, tf, onPick }) {
  const off = !SC_TFS.includes(tf);
  return (
    <>
      <span className="ta-vsep" aria-hidden="true" />
      <span className="ta-seglab" aria-hidden="true">劇本</span>
      {SC_DIRS.map(([k, nm]) => (
        <button key={k} type="button" aria-pressed={!off && sc === k} className={"ta-tab" + (!off && sc === k ? " on" : "")} disabled={off} title={off ? SC_ONLY_TXT : undefined}
          onClick={() => onPick(k)} aria-label={off ? nm + "，" + SC_ONLY_TXT : nm} data-sc={k}>{nm.replace("劇本", "")}</button>
      ))}
    </>
  );
}
// 工具列下拉（12-03 demo ta_圖層選單_demo.html）：〔圖層▾〕勾選、〔副圖▾〕單選；用不了的列灰掉、原因寫在列上（平板沒有 title）。
// 打開時焦點到第一個能勾的、Tab 照順序走；Esc／點外面／焦點離開就收起，Esc 回到按鈕（不連帶關掉 CSS 全螢幕）
function TbMenu({ k, open, setOpen, label, n = null, aria, dis = false, has = false, role = "group", title, children }) {
  const box = useRef(null), on = open === k && !dis;
  useEffect(() => {
    if (!on) return undefined;
    const el = box.current, f = el && el.querySelector(".ta-mnp input:not(:disabled)");
    if (f) f.focus();
    const out = (e) => { if (el && !el.contains(e.target)) setOpen(""); };
    document.addEventListener("pointerdown", out); document.addEventListener("focusin", out);
    return () => { document.removeEventListener("pointerdown", out); document.removeEventListener("focusin", out); };
  }, [on, setOpen]);
  const esc = (e) => {
    if (e.key !== "Escape" || !on) return;
    e.nativeEvent.stopImmediatePropagation(); setOpen("");   // React 掛在 document（app router），要擋同一層後掛的全螢幕 Esc
    const b = box.current && box.current.querySelector(".ta-mbtn"); if (b) b.focus();
  };
  return (
    <div className="ta-mnu" ref={box} data-mnu={k} onKeyDown={esc}>
      <button type="button" className={"ta-tab ta-mbtn" + (has ? " has" : "")} aria-haspopup="true" aria-expanded={on} aria-controls={"ta-mn-" + k}
        aria-label={n === null ? undefined : label + "，開著 " + n + " 層"} title={title} disabled={dis} onClick={() => setOpen(on ? "" : k)} data-open={k}>
        {label}<span className="car" aria-hidden="true">▾</span>{n === null ? null : <span className="n" aria-hidden="true">{n}</span>}</button>
      <div className="ta-mnp" id={"ta-mn-" + k} role={role} aria-label={aria} hidden={!on}>{children}</div>
    </div>
  );
}
// 選單一列：why＝這檔／這個週期用不了的原因（灰掉、寫在列上）
function MnRow({ type = "checkbox", name, on, why = "", onPick, nm, sub = "", title, data, cls = "" }) {
  return (
    <label className={[why ? "off" : "", cls].filter(Boolean).join(" ") || undefined} title={title}>
      <input type={type} name={name} checked={on && !why} disabled={!!why} onChange={onPick} {...data} />
      <span>{nm}{sub ? <small>（{sub}）</small> : null}</span>{why ? <small data-why="">{why}</small> : null}
    </label>
  );
}
// 全螢幕（11-24）：右欄（工具列＋圖＋導覽列，不含左側面板）用 Fullscreen API；不支援／被拒（iPhone Safari 等）改 CSS 鋪滿（fs＝2）
const fsEl = (doc) => doc.fullscreenElement || doc.webkitFullscreenElement || null;
const FS_WAIT = 1500;
function toggleFs(el, fs, setFs, doc = document) {
  if (fs === 2) { setFs(0); return; }
  if (fsEl(doc)) { const ex = doc.exitFullscreen || doc.webkitExitFullscreen; if (ex) ex.call(doc); return; }
  const req = el && (el.requestFullscreen || el.webkitRequestFullscreen);
  if (!req) { setFs(2); return; }
  let ok = false;
  // 被拒已退路：ok＝true，1.5 秒計時不再補設（不然 1.5 秒內按離開會又跳回鋪滿）
  try { const r = req.call(el); if (r && r.then) r.then(() => { ok = true; }, () => { ok = true; setFs(2); }); } catch (e) { setFs(2); return; }
  // 有 API 但一直不回、也沒進全螢幕（內嵌瀏覽器／App 內 webview、舊 webkit 默默失敗）→ 1.5 秒後改 CSS 退路
  setTimeout(() => { if (!ok && !fsEl(doc)) setFs(2); }, FS_WAIT);
}
// 同商品同週期同資料不重算（換回來直接拿）；最多留 24 份
const SC_CACHE = new Map();
function scCached(key, fn) {
  if (!SC_CACHE.has(key)) {
    if (SC_CACHE.size >= 24) SC_CACHE.delete(SC_CACHE.keys().next().value);
    SC_CACHE.set(key, fn());
  }
  return SC_CACHE.get(key);
}
const pnlTxt = (r) => (r.pnl == null ? "—" : (r.pnl > 0 ? "+" : r.pnl < 0 ? "−" : "") + fpx(Math.abs(r.pnl)) + " 點（" + fpc(r.pct) + "）");   // 損益是點數（距離），不走價位寫法
// 規劃點的浮動說明（圖上記號、右側價位標籤共用）；fp＝全頁價位寫法（劇本庫印好的條件字裡的價位也換成同一套）
function scInfo(sc, r, fp = pxBy(null)) {
  return {
    title: sc.name + "・" + r.name, sub: (r.t || "示意段內未觸發") + "（示意 K）", cls: sc.dir === 1 ? "long" : "short",
    rows: [["條件", pxTxt(r.cond, fp)], ["價位", fp(r.p)], ...(r.kind === "entry" ? (r.vmul ? [["量", r.vmul.toFixed(1) + " 倍前 20 根均量"]] : []) : [["損益", pnlTxt(r)]]), ...(r.note ? [["時段", r.note]] : [])],
  };
}
// 圖上方四個子分頁（可能性高→低）
// 右邊「只看路徑」（11-24）：亮＝圖上只留示意 K，不畫規劃點記號／價位虛線與標籤、收起點位表；兩種劇本共用、記 localStorage
const PO_KEY = "yoda_ta_path";
function readPo() { return lsGet(PO_KEY) === "1"; }
// 全螢幕鈕（11-24 Yoda）緊接在「只看路徑」右邊；劇本關時這排照樣在、只剩全螢幕鈕靠右（開關劇本圖不跳）
function ScTabs({ scr, k, onPick, po = false, onPo = null, fsBtn = null }) {
  return (
    <div className="ta-sctabs">
      {scr ? (
        <>
          <div className="ta-sctl" role="tablist" aria-label={scr.dir === 1 ? "空轉多劇本" : "多轉空劇本"} data-scdir={scr.dir}>
            {scr.names.map((nm, i) => (
              <button key={i} type="button" role="tab" aria-selected={k === i} className={"ta-tab" + (k === i ? " on" : "") + (scr.list[i] ? "" : " none")} onClick={() => onPick(i)} data-sck={i}>
                {MARKS[i]} {nm}</button>
            ))}
            <span className="ta-seglab ta-scord">可能性高→低</span>
          </div>
          <button type="button" aria-pressed={po} className={"ta-tab ta-scpo" + (po ? " on" : "")} onClick={onPo} data-scpo="">只看路徑</button>
        </>
      ) : null}
      {fsBtn}
    </div>
  );
}
// 圖下：點位表（進場、停損、出場1、出場2）＋關鍵價位由來；算不出＝一行字、不畫
const scCols = (fp) => [
  { label: "點位", render: (r) => <span className={"sc-k " + r.kind}>{r.name}</span>, sort: (r) => ["entry", "stop", "ex1", "ex2"].indexOf(r.kind) },
  { label: "觸發條件", render: (r) => pxTxt(r.cond, fp), sort: (r) => r.cond },
  { label: "價位", num: true, render: (r) => fp(r.p), sort: (r) => r.p },
  { label: "時間（當地）", render: (r) => (r.t ? <span className="mono">{r.t}</span> : <span className="mut">示意段內未觸發</span>), sort: (r) => r.t || "" },
  { label: "損益", num: true, render: (r) => (r.kind === "entry" ? (r.vmul ? <span className="mut">量 {r.vmul.toFixed(1)} 倍</span> : "—") : <span className={ud(r.pnl)}>{pnlTxt(r)}</span>), sort: (r) => r.pnl },
];
// 關鍵價位由來：ATR20（距離）、前 20 根均量（量）不是價位，照舊寫法
function ScPlan({ scr, cur, no, fp = pxBy(null) }) {
  return (
    <div className="ta-scplan" data-scplan="">
      {cur ? <SortTable cols={scCols(fp)} rows={cur.plan} rowKey={(r) => r.kind} className="ta-sctbl" /> : <div className="ta-scnone" role="status">{no ? pxTxt(no, fp) : "這檔目前算不出這個劇本"}</div>}
      {scr.lv.length ? (
        <dl className="ta-sclv">
          {scr.lv.map((x) => <div key={x.k} className="ta-rule"><dt>{x.name} <b className="mono">{x.p == null ? "—" : x.k === "ATR" || x.k === "V20" ? fpx(x.p) : fp(x.p)}</b></dt><dd>{pxTxt(x.why, fp)}</dd></div>)}
        </dl>
      ) : null}
    </div>
  );
}

// 抵扣價推演（12-02）圖上方：三列摘要（b／a／c、價位、離現價、白話）＋〔▶ a 現價不變〕〔▶ b 收在 b〕〔▶ c 收在 c〕〔暫停／繼續〕〔重播〕＋播到第幾根的狀態一句
// （狀態字 data-crday／data-crtxt 播放中由 ChartArea 的 rAF 直接改，JSX 裡各只放一個字串）
const crPct = (v, a) => { const x = (v / a - 1) * 100; return (x > 0 ? "+" : x < 0 ? "−" : "") + Math.abs(x).toFixed(1) + "%"; };
const CR_GO = { a: "現價不變", b: "收在 b", c: "收在 c" };
function CritSum({ r, u, bars, sim, scn, onGo, onPause, onRe, sref, fp = pxBy(null) }) {
  const cf = crFp(r, fp), a = r.close, tAt = (i) => String((bars[i] || {}).t || ""), txt = crText(r, u, cf);
  const v = { b: txt.bv, a, c: txt.cv };
  const st = scn ? crStat(scn, sim.k, u, fp) : null, end = sim.k >= CR_H;
  return (
    <div ref={sref} className="ta-cr ta-crsum" data-crsum="">
      <div className="ta-crhd"><b>抵扣價推演</b><span className="mut">SMA{r.ns.join("／")}｜{tAt(r.t)} 收盤 {fp(a)}（最後一根已收完的 K）</span></div>
      <div className="ta-crnow">現在：<b>{stateTxt([r.now, r.now1, r.now2])}</b></div>
      <table className="ta-tbl ta-crabc">
        <thead><tr><th></th><th>價位</th><th>離現價</th><th>意思</th></tr></thead>
        <tbody>{["b", "a", "c"].map((k) => (
          <tr key={k} data-abc={k}><td><span className={"ta-crtg " + k}>{k}</span></td><td className="px">{v[k] != null ? (k === "a" ? fp : cf)(v[k]) : "—"}</td>
            <td className="pc">{k === "a" ? "現價" : v[k] != null ? crPct(v[k], a) : "—"}</td><td>{txt[k]}</td></tr>
        ))}</tbody>
      </table>
      <div className="ta-crsim">
        {["a", "b", "c"].map((k) => (
          <button key={k} type="button" className={"ta-tab ta-crgo" + (scn && scn.sc === k ? " on" : "")} onClick={() => onGo(k)} disabled={v[k] == null} data-crgo={k}
            title={v[k] == null ? txt[k] : "假設之後每" + u + "都收在 " + (k === "a" ? fp : cf)(v[k]) + "，播 " + CR_H + " " + u + "（再按＝重播）"}>{"▶ " + k + " " + CR_GO[k]}</button>
        ))}
        {scn ? <button type="button" className="ta-tab" onClick={onPause} disabled={end} data-crpause="">{sim.play || end ? "暫停" : "繼續"}</button> : null}
        {scn ? <button type="button" className="ta-tab" onClick={onRe} data-crre="">重播</button> : null}
        <span className="ta-crst" aria-live="polite" data-crk={sim.k}>{!scn ? <span className="mut">按 ▶ 播放：假設之後每{u}都收在同一價（a 現價／b／c），三條均線怎麼走、黃色抵扣點怎麼往右移</span>
          : <><b data-crday="">{st[0]}</b>　<span data-crtxt="">{st[1]}</span></>}</span>
      </div>
    </div>
  );
}
// 抵扣價推演圖下：可收合回看統計（計法切換：每次都算／N 根內不重複計，不記）＋說明
const CR_LB = [5, 10, 20];
function CritPanel({ cr, u, bars, tf, fp = pxBy(null) }) {
  const p2 = fp(0.4) !== "0";   // 這檔價位寫 2 位小數（否則寫整數，b／c 照方向取整，見 crFp）
  const [nd, setNd] = useState(true);   // 12-01 Yoda：預設 N 根內不重複計（觀察期不重疊）
  const { r, lb } = cr, l = r.ns[2], f = nd ? "nd" : "ev";
  const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) + "%" : "—"), tAt = (i) => String((bars[i] || {}).t || "");
  const allW = tf === "D" ? "全部日子" : "全部 K";   // 週K／1H／4H 一根不是一天
  const tb = (sg) => (
    <table className="ta-tbl ta-crlbt" data-sg={sg}>
      <thead><tr><th>之後</th><th>樣本</th><th>期間內出現{sg > 0 ? "多頭" : "空頭"}排列</th><th>第 N 根時三條均線都{sg > 0 ? "往上彎" : "往下彎"}</th></tr></thead>
      <tbody>{lb[sg].map((z) => (
        <tr key={z.H}><td>{z.H} 根</td>
          <td>{z[f][0]}{z[f][0] < 30 ? <span className="ta-crfew">樣本少</span> : null}<span className="ta-crb">{allW} {z.base[0]}</span></td>
          <td>{pct(z[f][1], z[f][0])}<span className="ta-crb">{allW} {pct(z.base[1], z.base[0])}</span></td>
          <td>{pct(z[f][2], z[f][0])}<span className="ta-crb">{allW} {pct(z.base[2], z.base[0])}</span></td></tr>
      ))}</tbody>
    </table>
  );
  return (
    <div className="ta-cr" data-crpanel="">
      <details className="ta-crlb">
        <summary>收盤站上三個抵扣價的最高價之後…（回看統計）</summary>
        <div className="ta-seg" role="group" aria-label="計法">
          <span className="ta-seglab">計法</span>
          {[[false, "每次都算"], [true, "N 根內不重複計"]].map(([v, nm]) => (
            <button key={nm} type="button" aria-pressed={nd === v} className={"ta-tab" + (nd === v ? " on" : "")} onClick={() => setNd(v)} data-nd={v ? 1 : 0}>{nm}</button>
          ))}
        </div>
        <p className="ta-crcap">{TF_ZH[tf] || tf}｜均線 {r.ns.join("/")}｜{tAt(l + 1)}～{tAt(r.t)} 全部已收完的 K。站上＝前一根收盤還在三個抵扣價的最高價以下、這根收盤站上它（收在這個價以上，三條均線就全部往上彎）；跌破＝前一根還在三個抵扣價的最低價以上、這根跌破它。N＝之後第幾根；「{allW}」＝每一根都算一次，當對照。
          {nd ? "目前是「N 根內不重複計」：算進去的那次之後 N 根內又站上／跌破，不另算一次（N＝那一列的 5／10／20），每次的觀察期不重疊。" : "目前是「每次都算」：連續幾根反覆站上／跌破，每次都算一筆，觀察期會重疊。"}只統計歷史次數。</p>
        <b className="u">收盤站上三個抵扣價的最高價之後</b>{tb(1)}
        <b className="d">收盤跌破三個抵扣價的最低價之後</b>{tb(-1)}
      </details>
      <p className="ta-crnote">多頭排列＝收盤＞短均線＞中均線＞長均線，且三條都往上彎（跟「排」徽章同一個定義），空頭排列反過來。a＝最後一根已收完的 K 的收盤；b＝假設之後每{u}都收在同一價，{CR_H} {u}內會出現多頭排列的最低價，b 已無條件進位到{p2 ? " 2 位（剛好落在門檻上再加 0.01）" : "整數"}，寫的「第幾{u}」是每{u}都收在 b 時第一次出現多頭排列的那{u}，收得更高可能更早；c 對稱：會出現空頭排列的最高價（捨去到{p2 ? " 2 位" : "整數"}）。往後數到短均線週期那一根起，短均線裡全是同一價、等於收盤，排列只可能出現在前面幾根。黃點＝每條均線下一根要扣掉的那根 K（抵扣價）；按〔▶ a／b／c〕播放：假設之後每{u}都收在現價／b／c，黃點跟著連續往右移，扣到推演出來的 K 時就落在那個價上。只用已收完的 K，只描述價位與排列條件。</p>
    </div>
  );
}

// 時間區間導覽列：整段收盤縮圖＋可拖的視窗（拖中間＝平移、拖兩邊把手＝縮放、點軌道＝跳過去）；鍵盤 ←→、Shift 加大步距
const NAV_MIN = 20;
function RangeNav({ bars, a, b, onChange }) {
  const N = bars.length, MIN = Math.min(ZOOM_MIN, N);   // 跟框選同一個下限
  const box = useRef(null), drag = useRef(null), raf = useRef(0), pend = useRef(null);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  const line = useMemo(() => {
    let lo = Infinity, hi = -Infinity;
    for (const x of bars) { const c = Number(x.c); if (Number.isFinite(c)) { if (c < lo) lo = c; if (c > hi) hi = c; } }
    const st = Math.max(1, Math.ceil(N / 600)), pts = [];
    for (let i = 0; i < N; i += st) {
      const c = Number(bars[i].c);
      if (Number.isFinite(c)) pts.push(((i / Math.max(1, N - 1)) * 1000).toFixed(1) + "," + (38 - ((c - lo) / (hi - lo || 1)) * 34).toFixed(1));
    }
    return pts.join(" ");
  }, [bars, N]);
  const fix = (m, x, y) => {
    if (m === "p") { const w = y - x; x = Math.max(0, Math.min(x, N - w)); return [x, x + w]; }
    if (m === "l") return [Math.max(0, Math.min(x, y - MIN)), y];
    return [x, Math.min(N, Math.max(y, x + MIN))];
  };
  const push = (r) => {   // 拖曳時每個畫面最多重畫一次
    pend.current = r;
    if (!raf.current) raf.current = requestAnimationFrame(() => { raf.current = 0; onChange(pend.current); });
  };
  const down = (e) => {
    if (e.button !== 0 || !box.current) return;
    const rc = box.current.getBoundingClientRect();
    let m = e.target.dataset ? e.target.dataset.nav : undefined, a0 = a, b0 = b;
    if (m) e.target.focus({ preventScroll: true });
    else {   // 點在軌道上：視窗中心跳過去，接著可以直接拖
      const w = b - a, c = Math.round(((e.clientX - rc.left) / rc.width) * N) - Math.round(w / 2);
      [a0, b0] = fix("p", c, c + w);
      onChange([a0, b0]); m = "p";
    }
    e.preventDefault();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (er) {}
    drag.current = { m, x: e.clientX, a: a0, b: b0, w: rc.width || 1 };
  };
  const move = (e) => {
    const s = drag.current;
    if (!s) return;
    const db = Math.round(((e.clientX - s.x) / s.w) * N);
    push(fix(s.m, s.a + (s.m !== "r" ? db : 0), s.b + (s.m !== "l" ? db : 0)));
  };
  const up = () => { drag.current = null; };
  const key = (m) => (e) => {
    const dir = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
    if (!dir) return;
    e.preventDefault(); e.stopPropagation();
    const st = dir * Math.max(1, Math.round((b - a) / 20)) * (e.shiftKey ? 5 : 1);
    onChange(fix(m, a + (m !== "r" ? st : 0), b + (m !== "l" ? st : 0)));
  };
  const dt = (i) => String(bars[Math.max(0, Math.min(N - 1, i))].t || "").slice(0, 10);
  const pa = (a / N) * 100, pb = (b / N) * 100;
  const tip = "（左右鍵調整，Shift 加大步距）";
  return (
    <div className="ta-navw">
      <div ref={box} className="ta-nav" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <svg viewBox="0 0 1000 40" preserveAspectRatio="none" aria-hidden="true">
          <polyline points={line} fill="none" stroke="#6d8196" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="ta-navwin" data-nav="p" role="slider" tabIndex={0} aria-label={"平移時間區間" + tip} aria-valuemin={0} aria-valuemax={N - (b - a)}
          aria-valuenow={a} aria-valuetext={dt(a) + " 到 " + dt(b - 1)} onKeyDown={key("p")} style={{ left: pa + "%", width: pb - pa + "%" }}>
          <span className="ta-navh l" data-nav="l" role="slider" tabIndex={0} aria-label={"區間起點" + tip} aria-valuemin={0} aria-valuemax={b - MIN}
            aria-valuenow={a} aria-valuetext={dt(a)} onKeyDown={key("l")} />
          <span className="ta-navh r" data-nav="r" role="slider" tabIndex={0} aria-label={"區間終點" + tip} aria-valuemin={a + MIN} aria-valuemax={N}
            aria-valuenow={b} aria-valuetext={dt(b - 1)} onKeyDown={key("r")} />
        </div>
      </div>
      <div className="ta-navt" data-range>區間 {dt(a)} ～ {dt(b - 1)}，{b - a} 根 <span className="mut">拖中間平移、拖兩邊縮放；① 進出場的回測統計仍算整段歷史</span></div>
    </div>
  );
}

// 圖＋導覽列＋圖下三個分頁：區間狀態放這裡（② 缺口的表跟著區間變；③ 關鍵K 固定最近 120 根）；父層用 key＝代號|週期，換代號或週期就重新掛載＝回到預設區間
const KChartM = memo(KChart);
const NO_ARR = [];
function ChartArea({ d, p = DEF_P, mkOn = true, sr = null, ksOn = false, kkOn = true, sc = null, crOn = false, fsBtn = null, fs = false, blk = true, sub = null, lad = null, ol = null, ovFoot = null, smc = null }) {
  const ch = d.chart || {};
  const full = useMemo(() => fullSeries(d), [d.history, ch.bars, d.bars_completed]);   // eslint-disable-line react-hooks/exhaustive-deps
  const N = full.bars.length;
  const nf = d.bars_completed != null ? Math.min(d.bars_completed, N) : N;
  const pxRef = pxRefOf(d), fp = useMemo(() => pxBy(pxRef), [pxRef]);   // 全頁價位寫法（12-05 B1）
  // 劇本（11-24）：按下才算（只用已收完的 K），同商品同週期同資料走快取；選中的那條接在最後一根收完的 K 後面（盤中未定那根不畫）
  const scr = useMemo(() => {
    if (!sc || !SC_TFS.includes(d.tf) || nf < 2) return null;
    const fb = full.bars.slice(0, nf), last = fb[nf - 1];
    const key = [g(d, "symbol", "yahoo") || g(d, "symbol", "code"), d.tf, nf, last.t, last.c, p.ma, p.ma_n.join(), sc].join("|");
    return scCached(key, () => scenarios(fb, { tf: d.tf, mkt: g(d, "symbol", "market"), tz: g(d, "symbol", "timezone"), ma: p.ma, ma_n: p.ma_n, dir: sc === "dn" ? -1 : 1 }));
  }, [sc, full, nf, d.tf, p.ma, p.ma_n.join()]);   // eslint-disable-line react-hooks/exhaustive-deps
  // 選中的子分頁：換方向／換資料（scr 換了）就回到第一條算得出的
  const [scPick, setScPick] = useState([null, 0]);
  const scK = !scr ? 0 : scPick[0] === scr ? scPick[1] : Math.max(0, scr.list.findIndex(Boolean));
  const setScK = (i) => setScPick([scr, i]);
  const cur = scr ? scr.list[scK] : null;
  // 抵扣價（11-30）：劇本開著才算，只用已收完的實際 K；跟方向、子分頁無關
  // 抵扣價推演（12-02）：開關開著＋交易均線是三條 SMA 才算（EMA 沒有抵扣價，不硬算）；只用已收完的 K、最後一根收完的 K＝「今天」
  const crR = useMemo(() => {
    if (!crOn || p.ma !== "sma" || p.ma_n.length !== 3) return null;
    const C = full.c.slice(0, nf), r = crit(C, nf - 1, p.ma_n, CR_H);
    return r ? { r, lb: lookback(C, p.ma_n, CR_LB) } : null;
  }, [crOn, full, nf, p.ma, p.ma_n.join()]);   // eslint-disable-line react-hooks/exhaustive-deps
  const crU = crUnit(d.tf);
  // 播放：sc＝哪個情境（a／b／c）、k＝記下的整數根（播完／暫停才更新）、on＝按過（右邊留未來區）、play＝播放中。crKey 換了（換均線、多收完一根 K、關開關）就回到未播放；
  // 換商品／週期 ChartArea 整個重掛。播放位置（帶小數）在 pR，rAF 每幀只重畫疊在圖上的 canvas（推演線、推演 K、目前位置直線、黃點）與換根時的狀態字，不 setState；
  // fr＝暫停在兩根之間（黃點留在 canvas）
  const crKey = crR ? [nf, crR.r.close, p.ma_n.join()].join("|") : "";
  // run＝第幾次按情境鈕／重播：播放迴圈重新起算（12-03 起 K 線永遠在，切圖下面板不停播）
  const sim0 = { key: crKey, sc: "a", k: 0, on: false, play: false, run: 0 };
  const [simS, setSimS] = useState(sim0);
  const sim = crKey && simS.key === crKey ? simS : sim0;
  const pR = useRef(0), sref = useRef(null), paintR = useRef(null), crG = useRef(null), cvR = useRef(null);
  useEffect(() => { pR.current = 0; setSimS((s) => (s.key === crKey ? s : { key: crKey, sc: "a", k: 0, on: false, play: false, run: 0 })); }, [crKey]);   // 關掉再打開、換回同一組均線：從頭來，不接舊的
  const scn = useMemo(() => (crR && sim.on ? crScen(crR.r, sim.sc) : null), [crR, sim.on, sim.sc]);
  const crMv = sim.play || !!sim.fr;   // 黃點在動／停在兩根之間 → canvas 畫黃點、SVG 不畫
  // 把播放位置 p 畫到 canvas（crG＝KChart 給的逐根座標、viewBox 單位）：推演線／推演 K 剪到 x0＋p·step、目前位置直線、mv 時三顆黃點內插；第幾根與狀態字換根才改
  paintR.current = (p, mv) => {
    const cv = cvR.current, g = crG.current;
    if (!cv || !g || !scn) return;
    const cw = cv.clientWidth, chh = cv.clientHeight, dpr = window.devicePixelRatio || 1, bw = Math.round(cw * dpr), bh = Math.round(chh * dpr), s = cw / g.W;
    if (cv.width !== bw || cv.height !== bh) { cv.width = bw; cv.height = bh; }
    const x = cv.getContext("2d");
    if (!x) return;
    x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, bw, bh);
    x.setTransform(s * dpr, 0, 0, s * dpr, 0, ((chh - g.H * s) / 2) * dpr);
    const xp = g.x0 + p * g.st, plot = (x1) => { x.beginPath(); x.rect(g.L, g.T, Math.max(0, x1 - g.L), g.PH); x.clip(); };
    x.save(); plot(Math.min(g.xr, xp));
    x.lineWidth = 2.2; x.setLineDash([6, 4]); x.lineJoin = "round";
    for (const [col, P] of g.ma) { x.strokeStyle = col; x.beginPath(); P.forEach(([u, v], i) => (i ? x.lineTo(u, v) : x.moveTo(u, v))); x.stroke(); }
    x.setLineDash([]); x.lineWidth = 1.3; x.strokeStyle = CR_A; x.globalAlpha = 0.85;
    for (const u of g.xs) x.strokeRect(u - g.hw, g.ya - 3, 2 * g.hw, 6);
    x.restore();
    if (xp >= g.L && xp <= g.xr) { x.globalAlpha = 0.5; x.strokeStyle = CR_A; x.lineWidth = 1; x.beginPath(); x.moveTo(xp, g.T); x.lineTo(xp, g.T + g.PH); x.stroke(); x.globalAlpha = 1; }
    if (mv) {
      x.save(); plot(g.xr);
      x.font = "700 10.5px " + (cv.dataset.ff || "sans-serif"); x.lineJoin = "round";
      for (const [lab, P] of g.dots) {
        const [u, v] = lerpPts(P, p);
        x.beginPath(); x.arc(u, v, 4.2, 0, 2 * Math.PI); x.fillStyle = "#ffd21f"; x.fill(); x.lineWidth = 1.4; x.strokeStyle = "#0b0f15"; x.stroke();
        x.lineWidth = 3; x.strokeText(lab, u + 7, v + 4); x.fillText(lab, u + 7, v + 4);   // 字固定在點的右邊，跟著點走
      }
      x.restore();
    }
    const k = Math.floor(p + 1e-9), sm = sref.current;
    if (sm && sm.dataset.crk !== k + scn.sc) {
      const [d0, t0] = crStat(scn, k, crU, fp), bd = sm.querySelector("[data-crday]"), tx = sm.querySelector("[data-crtxt]");
      if (bd) bd.textContent = d0;
      if (tx) tx.textContent = t0;
      sm.dataset.crk = k + scn.sc;
    }
  };
  useLayoutEffect(() => {   // 任何 render（縮放、拖曳、浮框、視窗寬度）之後都照目前播放位置重畫一次
    const cv = kref.current && kref.current.querySelector("canvas[data-crcv]");
    if (cv && cv !== cvR.current) try { cv.dataset.ff = getComputedStyle(cv).fontFamily; } catch (er) {}
    cvR.current = cv;
    if (scn) paintR.current(pR.current, crMv);
  });
  useEffect(() => {
    if (!sim.play) return undefined;
    let id = 0, last = 0, n = 0;
    const tick = (now) => {
      // 以時間為準（每幀依經過的時間前進）；前兩幀只起算（按下去那次整張 SVG 重畫、第一次點陣化不算），單幀最多算 50ms（卡一下黃點不跳一段）
      if (n++ >= 2) pR.current = Math.min(CR_H, pR.current + Math.min(50, now - last) / CR_MS);
      last = now;
      paintR.current(pR.current, true);
      if (pR.current >= CR_H) setSimS((s) => ({ ...s, k: CR_H, play: false, fr: false }));
      else id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [sim.play, crKey, sim.run]);
  // 抵扣價：劇本開著或抵扣價推演開著才畫；播放時底圖畫在記下的第 k 根（> 最後一根已收完的 K＝推演出來、收在情境價的那根），播放中再由 rAF 平移
  const dd = useMemo(() => (crR ? dedAt(crR.r, sim.k).map(({ j, N, i }) => ({ i, c: i <= crR.r.t ? crR.r.C[i] : (scn || crR.r).close, ns: [N], lab: "短中長"[j], sim: i > crR.r.t }))
    : scr ? deductionPoints(full.bars.slice(0, nf), p.ma_n, p.ma) : null), [!!scr, crR, scn, sim.k, full, nf, p.ma, p.ma_n.join()]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [po, setPo] = useState(readPo);
  const pickPo = () => { setPo(!po); lsSet(PO_KEY, po ? "0" : "1"); };
  // 推演模擬時先收起劇本的示意 K（兩條「未來」不疊在同一段時間軸上）；劇本的子分頁與規劃表照舊
  const curC = sim.on ? null : cur;
  const fullX = useMemo(() => {
    const cur = curC;
    if (!cur) return full;
    const bars = full.bars.slice(0, nf).concat(cur.sim.map((x) => ({ ...x, final: true, sim: 1 })));
    return { bars, c: bars.map((x) => Number(x.c)), k0: full.k0 };
  }, [curC, full, nf]);
  const NX = fullX.bars.length;
  // 圖上三條均線＝交易規則 applied 的那三條（類型、週期都一樣；11-24）；開劇本時跟著示意 K 延伸
  const smas = useMemo(() => maLines(fullX.c, p).map((arr, k) => [maName(p, k + 1), arr]), [fullX, p.ma, p.ma_n.join()]);   // eslint-disable-line react-hooks/exhaustive-deps
  const yr = useMemo(() => (d.tf === "D" ? smaSeq(fullX.c, 240) : d.tf === "W" ? smaSeq(fullX.c, 52) : null), [fullX, d.tf]);   // 日K 年線＝240 日線、週K 52 週線；1H/4H 不畫
  // 副圖（12-03）：sub＝{kind:"sw"（波段訊號分數）｜"tt"（趨勢樣板占比）, mk, data}；資料按交易日對到每根 K（週K＝該週最後一個交易日，lib/ta-overlay align）
  const subD = useMemo(() => {
    if (!sub || !sub.data || (d.tf !== "D" && d.tf !== "W")) return null;
    const bars = fullX.bars, x = sub.data, W = d.tf === "W";
    let lines, name, hi = 100, ticks = [0, 50, 100], pct = false;
    if (sub.kind === "sw") {
      const t = x.temp && x.temp[sub.mk], tS = t ? (W ? t.l : t.s) : null;
      lines = [["top", "頂部訊號", SW_COL.top, align(bars, d.tf, x.dates, x.top)], ["bot", "底部訊號", SW_COL.bot, align(bars, d.tf, x.dates, x.bottom)],
        ...(tS ? [["temp", "溫度・" + t.name, SW_COL.temp, align(bars, d.tf, tS.dates, tS.c)]] : [])];
      name = "波段訊號分數（美股）";
    } else {
      const h = (Array.isArray(x.history) ? x.history : []).filter((r) => r && r.n > 0), ds = h.map((r) => r.d);
      lines = [["pl", "多方樣板", K_UP, align(bars, d.tf, ds, h.map((r) => (r.nl / r.n) * 100))], ["ps", "空方樣板", K_DN, align(bars, d.tf, ds, h.map((r) => (r.ns / r.n) * 100))]];
      const mx = Math.max(5, ...lines.flatMap((l) => l[3].v.filter((v) => v != null)));
      hi = Math.ceil(mx / 5) * 5; ticks = [0, hi / 2, hi]; pct = true;
      name = "趨勢樣板檔數占比（" + (sub.mk === "us" ? "美股 S&P 500 成分" : "台股") + "）";
    }
    const info = (i) => {
      const t0 = isoDay(bars[i].t);
      return { title: t0 + (W ? " 那週" : "") + "｜" + name, sub: W ? "週K 取該週最後一個交易日的值" : "", cls: "sub",
        rows: lines.map(([, nm, , al]) => [nm, al.v[i] == null ? "—（這天沒有資料）" : al.v[i].toFixed(1) + (pct ? "%" : "") + (al.d[i] && al.d[i] !== t0 ? "（" + al.d[i] + "）" : "")]) };
    };
    return { name, lo: 0, hi, ticks, pct, nd: 1, lines, info };
  }, [sub, fullX, d.tf]);
  // 波段訊號梯子（12-03）：只日K；每段連續成立的第一天（lib/ta-overlay runStarts）→ K 棒位置（同一天；期貨休市日不同就用之後 4 天內第一根）
  const ladM = useMemo(() => {
    if (!lad || d.tf !== "D" || !Array.isArray(lad.dates)) return null;
    const out = [];
    for (const [key, lab, top, step] of LAD) {
      const L0 = lad.ladder && lad.ladder[key];
      if (!L0 || typeof L0.s !== "string") continue;
      for (const r of runStarts(lad.dates, L0.s)) {
        const i = barAt(full.bars, r.d);
        if (i < 0) continue;
        out.push({ i, key, lab, top, d: r.d, info: { title: r.d + "｜波段訊號・" + lab, status: "亮", sub: L0.t, cls: "lad",
          rows: [["梯子", step], ["這一段", r.n > 1 ? md(r.d) + "～" + md(r.e) + " 連 " + r.n + " 個交易日（只標第一天）" : "只亮這一天"], ...(L0.d ? [["條件", L0.d]] : []),
            ["資料", "美股口徑（那指一百為主），波段訊號帳本到 " + lad.through + (isoDay(full.bars[i].t) !== r.d ? "；這檔 " + r.d + " 沒有 K，標在下一根" : "")]] } });
      }
    }
    return out;
  }, [lad, full, d.tf]);
  const def0 = Math.max(0, Math.min(full.k0, N - 2));
  // 右端 Infinity＝貼著最右邊（開關劇本時跟著延伸／縮回）
  const [rng, setRng] = useState(() => [def0, Infinity]);   // 預設＝引擎的圖視窗（近 120 根）
  const setR = (r) => setRng([r[0], r[1] >= NX ? Infinity : r[1]]);
  // 在示意段裡放大後收起劇本：區間整段落在已經沒有的 K 上 → 回到預設區間
  const gone = rng[0] > NX - 2;
  const b = gone ? NX : Math.min(rng[1], NX), a = gone ? def0 : Math.max(0, Math.min(rng[0], b - 2));
  // 抵扣價推演的未來區：按過開始模擬、看到最右邊時，右邊補到「最後一根收完的 K＋20 根」（盤中未定那根／示意 K 已佔的格不重補）
  const ext = crR && sim.on && b >= NX ? Math.max(0, nf + CR_H - NX) : 0;
  const simRun = (sc) => {
    let red = false;
    try { red = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (er) {}
    if (!sim.on) {   // 第一次按：拉近（桌機至少 40 根、手機 25 根，一定含長均線的抵扣 K），捲到看得到未來區
      const vis = Math.max(window.innerWidth < 700 ? 25 : 40, p.ma_n[2] + 3);
      setRng([Math.max(0, nf - vis), Infinity]);
      try { kref.current.scrollIntoView({ block: "nearest", behavior: red ? "auto" : "smooth" }); } catch (er) {}
    }
    pR.current = red ? CR_H : 0;   // 減少動態：直接到最後一根
    setSimS((s) => crStart(s, crKey, sc, CR_H, red));
  };
  const simPause = () => setSimS((s) => { const k = Math.floor(pR.current + 1e-9); return s.play ? { ...s, play: false, k, fr: pR.current - k > 1e-9 } : { ...s, play: true }; });
  // 框選放大＋雙擊／重設（只桌機：pointer: fine；框選另外只認滑鼠）。位移不到 5px 當點擊，標記的 hover／點擊照舊
  const [fine, setFine] = useState(false);
  useEffect(() => { try { setFine(window.matchMedia("(pointer: fine)").matches); } catch (er) {} }, []);
  const [brush, setBrush] = useState(null);
  const kref = useRef(null), drg = useRef(null), ate = useRef(false), live = useRef(null);
  // 全螢幕（11-24）：量圖框寬＋捲動區剩下的高（扣掉圖下示意那行與導覽列），反推 viewBox 寬＝圖鋪滿一個畫面；平常固定 KW
  const [kw, setKw] = useState(KW);
  const kh = KH + (subD ? SUB_H : 0);
  useEffect(() => {
    // 12-03 審查起桌機平常也縮進第一個畫面（只縮不放大：大螢幕照舊 KW）；手機整頁捲＝固定 KW
    // 12-05 B2：開任何面板（分析線圖、SMC、指數位階…）都照整欄 .ta-pane 的高算（kwMeasure）＝跟線圖同一個圖寬、圖不縮，上面那格 K 線區自己捲
    const el = kref.current, pane = el && el.closest(".ta-pane");
    const box = !pane ? null : fs ? pane : narrow() ? null : pane;
    if (!box) { setKw(KW); return undefined; }
    const fit = () => setKw(kwMeasure(el, box, fs, kh));
    fit();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
    if (ro) ro.observe(box);
    window.addEventListener("resize", fit);
    return () => { if (ro) ro.disconnect(); window.removeEventListener("resize", fit); };
  }, [fs, !!scr, blk, kh, (ovFoot || []).length]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {   // 開面板（兩格）時 K 線區放不下價格區：K 線區捲到價格區剛好整塊露出（標題列往上捲得回來）；算絕對位置，第一次開跟第二次開一樣
    const el = kref.current, box = el && !fs && el.closest(".ta-sp > .ta-kreg"), sv = el && (el.querySelector("svg.ta-k") || el);
    if (!box) return;
    const r = sv.getBoundingClientRect(), y0 = r.top - box.getBoundingClientRect().top + box.scrollTop;
    box.scrollTop = Math.max(0, Math.min(y0 + (r.height * 416) / kh - (box.clientHeight - 8), y0));   // 416＝KChart 的 T＋PH（價格區底）
  }, [kw, blk, fs, kh]);
  live.current = { a, b, N: NX, W: kw, ext };
  const kAt = (e) => {   // 滑鼠 → 第幾根（絕對位置、帶小數）；viewBox 是 meet 縮放，用 getScreenCTM 換算；未來區（ext）夾回最後一根
    const svg = kref.current && kref.current.querySelector("svg.ta-k"), m = svg && svg.getScreenCTM && svg.getScreenCTM();
    if (!m || !m.a) return null;
    const { a: a0, b: b0, W, ext: x0 } = live.current, w = b0 - a0;
    return a0 + Math.max(0, Math.min(w - 1e-6, (((e.clientX - m.e) / m.a - KL) * (w + x0)) / (W - KL - KR)));
  };
  const span = (s, c) => [Math.floor(Math.min(s.c, c)), Math.floor(Math.max(s.c, c))];
  const kDown = (e) => {
    ate.current = false;
    if (!fine || e.pointerType !== "mouse" || e.button !== 0) return;
    const c = kAt(e);
    if (c != null) drg.current = { x: e.clientX, c, on: false, el: e.currentTarget, id: e.pointerId };
  };
  const kMove = (e) => {
    if (drg.current && !(e.buttons & 1)) { drg.current = null; setBrush(null); return; }   // 在圖外放開、圖沒收到 pointerup
    const s = drg.current, c = s && kAt(e);
    if (c == null) return;
    if (!s.on) {
      if (Math.abs(e.clientX - s.x) < 5) return;
      s.on = true;
      try { s.el.setPointerCapture(s.id); } catch (er) {}
    }
    setBrush(span(s, c));
  };
  const kUp = (e) => {
    const s = drg.current;
    drg.current = null;
    setBrush(null);
    if (!s || !s.on) return;
    ate.current = true;   // 放開後的 click 不要再觸發標記
    const c = kAt(e), r = c == null ? null : span(s, c);
    if (r && r[1] - r[0] + 1 >= ZOOM_MIN) setR([r[0], r[1] + 1]);
  };
  useEffect(() => {
    if (!brush) return undefined;
    const esc = (e) => {
      if (e.key !== "Escape" || !drg.current) return;
      try { drg.current.el.releasePointerCapture(drg.current.id); } catch (er) {}
      drg.current = null; setBrush(null);
    };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [brush]);
  const reset = () => setRng([def0, Infinity]);
  const gapsAll = useMemo(() => decodeGaps(g(ch, "overlays", "gaps"), full.bars), [ch.overlays, full]);   // eslint-disable-line react-hooks/exhaustive-deps
  const islAll = g(ch, "overlays", "islands") || NO_ARR;
  const rollsAll = Array.isArray(g(ch, "overlays", "rolls")) ? ch.overlays.rolls : NO_ARR;   // 舊回應沒有 rolls；空陣列用同一個（KChart memo）
  // 關鍵K：圖上（開關開著才畫）與圖下 ③ 共用同一份（③ 開關關著也列）
  const kkAll = useMemo(() => (noVolume(d) ? null : keyKAll(full, nf)), [full, nf]);   // eslint-disable-line react-hooks/exhaustive-deps
  const kk = kkOn ? kkAll : null;
  // 止漲止跌（12-02／12-03）：只用已收完的 K、整段 history 算（假開盤年份要整年看）；頂部／底部島讀引擎的 islands（期貨換月那根引擎已排除）
  // ksGroup 兩個方向各自算：確認距上一個同方向確認字 ≤10 根改點（整段歷史鏈式，平移縮放不會變）；止跌那份帶 dn
  const ks = useMemo(() => {
    if (!(ksOn && d.tf === "D")) return null;
    const kb = full.bars.slice(0, nf), o = { market: g(d, "symbol", "market"), islands: islAll };
    return [...ksGroup(kstopSignals(kb, o).filter((e) => e.high)), ...ksGroup(kfallSignals(kb, o).filter((e) => e.low))];
  }, [ksOn, full, nf, d.tf, islAll]);   // eslint-disable-line react-hooks/exhaustive-deps
  const view = useMemo(() => {
    const bv = curC ? Math.min(b, nf) : b, av = Math.min(a, bv);   // 圖下說明只算實際 K（示意段不算進區間根數）
    return {
      a: av, b: bv, from: av < bv && full.bars[av] ? full.bars[av].t : "", to: full.bars[bv - 1] ? full.bars[bv - 1].t : "", kk: kkAll, ref: pxRef,
      gaps: gapsAll.filter((x) => x.i >= av && x.i < bv), islands: islAll.filter((x) => x.i1 >= av && x.i0 < bv),
    };
  }, [a, b, curC, nf, full, kkAll, gapsAll, islAll, pxRef]);
  // 進出場記號的浮動說明：滑鼠移上去／鍵盤聚焦就出現、離開就收；點一下（手機）會釘住，點別處或 Esc 才關
  const [tip, setTip] = useState(null);   // {kind, t, x, y, pin}
  const box = useRef(null);
  const onTip = useCallback((kind, t, e, pin) => {
    if (!kind) { setTip((v) => (v && v.pin ? v : null)); return; }
    let x = e.clientX, y = e.clientY;
    if (!x && !y && e.currentTarget) { const r = e.currentTarget.getBoundingClientRect(); x = r.right; y = r.bottom; }
    setTip({ kind, t, x, y, pin });
  }, []);
  useEffect(() => {
    if (!tip) return undefined;
    const off = (e) => { if (!(e.target.closest && (e.target.closest("[data-tip]") || e.target.closest(".ta-tipbox")))) setTip(null); };
    const esc = (e) => { if (e.key === "Escape") setTip(null); };
    const gone = () => setTip(null);
    document.addEventListener("pointerdown", off);
    document.addEventListener("keydown", esc);
    window.addEventListener("scroll", gone, true);
    return () => { document.removeEventListener("pointerdown", off); document.removeEventListener("keydown", esc); window.removeEventListener("scroll", gone, true); };
  }, [tip]);
  // 量好框的大小再擺：預設在游標右下，超出畫面就翻到左／上，再不行貼邊。
  // 用 visualViewport＝實際看得到的那塊（手機 viewport 1200、放大後只看得到一部分，框要落在看得到的範圍）
  useLayoutEffect(() => {
    const el = box.current;
    if (!tip || !el) return;
    const vv = window.visualViewport;
    const ox = vv ? vv.offsetLeft : 0, oy = vv ? vv.offsetTop : 0;
    const vw = vv ? vv.width : document.documentElement.clientWidth, vh = vv ? vv.height : window.innerHeight;
    el.style.maxWidth = Math.max(160, Math.min(440, vw - 16)) + "px";
    const w = el.offsetWidth, h = el.offsetHeight;
    let x = tip.x + 14, y = tip.y + 14;
    if (x + w > ox + vw - 8) x = tip.x - 14 - w;
    if (y + h > oy + vh - 8) y = tip.y - 14 - h;
    el.style.left = Math.max(ox + 8, Math.min(x, ox + vw - w - 8)) + "px";
    el.style.top = Math.max(oy + 8, Math.min(y, oy + vh - h - 8)) + "px";
    el.style.visibility = "visible";
  }, [tip]);
  const trd = d.trade || {};
  useEffect(() => setTip(null), [d.trade]);   // 參數一改、交易就換了，舊的說明作廢
  // KChart 包 memo：滑過副圖只換浮框（setTip），不重畫整張 SVG（整段歷史每次約 40ms；審查 12-03）→ 傳進去的物件要穩定
  const kGaps = useMemo(() => (curC ? gapsAll.filter((x) => x.i < nf) : gapsAll), [curC, gapsAll, nf]);
  const kIsl = useMemo(() => (curC ? islAll.filter((x) => x.i1 < nf) : islAll), [curC, islAll, nf]);
  const kSc = useMemo(() => (curC ? { at: nf, dir: scr.dir, name: curC.name, plan: po ? [] : curC.plan } : null), [curC, nf, scr, po]);
  const kCr = useMemo(() => (crR ? { at: nf, r: crR.r, u: crU, sk: sim.k, on: !!scn, s: scn, mv: !!scn && crMv, g: crG } : null), [crR, nf, crU, sim.k, scn, crMv, crG]);
  const info = !tip ? null : tip.kind === "sc" || tip.kind === "dd" || tip.kind === "cr" || tip.kind === "ks" || tip.kind === "sub" || tip.kind === "lad" || tip.kind === "ol" || tip.kind === "sr" || tip.kind === "smc" ? tip.t : trd.ctx && trd.p ? (tip.kind === "entry" ? explainEntry(trd, trd.p, tip.t) : explainExit(trd, trd.p, tip.t)) : null;
  return (
    <>
      <ScTabs scr={scr} k={scK} onPick={setScK} po={po} onPo={pickPo} fsBtn={fsBtn} />
      {crR ? <CritSum r={crR.r} u={crU} bars={full.bars} sim={sim} scn={scn} onGo={simRun} onPause={simPause} onRe={() => simRun(sim.sc)} sref={sref} fp={fp} /> : null}
      <div ref={kref} className={"ta-kwrap" + (fine ? " fine" : "") + (crR ? " cr-on" : "")} onPointerDown={kDown} onPointerMove={kMove} onPointerUp={kUp} onPointerCancel={kUp}
        onClickCapture={(e) => { if (ate.current) { ate.current = false; e.stopPropagation(); } }} onDoubleClick={fine ? reset : undefined}>
        <KChartM d={d} full={fullX} smas={smas} yr={yr} a={a} b={b} onTip={onTip} gaps={kGaps} islands={kIsl}
          rolls={rollsAll} brush={brush} mkOn={mkOn} sr={sr} kk={kk} sc={kSc} dd={dd}
          cr={kCr} ks={ks} ext={ext} w={kw} sub={subD} lad={ladM} ol={ol} smc={smc} />
        {scn ? <canvas className="ta-crcv" data-crcv="" aria-hidden="true" /> : null}
        {fine && (a !== def0 || b !== NX) ? <button type="button" className="ta-kreset" onPointerDown={(e) => e.stopPropagation()} onClick={reset}>重設</button> : null}
      </div>
      {curC ? <div className="ta-scfoot">示意，不是預測</div> : null}
      {cur && !curC ? <div className="ta-scfoot" data-crsc="">抵扣價推演模擬中，先收起劇本的示意 K（關掉〔抵扣價推演〕就會回來）</div> : null}
      {(scr || crOn) && p.ma !== "sma" ? <div className="ta-scfoot" data-ddnote="">EMA 沒有抵扣價（改 SMA 才會顯示）</div> : null}
      {crOn && p.ma === "sma" && !crR ? <div className="ta-scfoot" data-crnote="">已收完的 K 不到 {p.ma_n[2] + 1} 根，算不出抵扣價推演</div> : null}
      {(ovFoot || []).map((t) => <div key={t} className="ta-scfoot" data-ovnote="">{t}</div>)}
      {NX > NAV_MIN ? <RangeNav bars={fullX.bars} a={a} b={b} onChange={setR} /> : null}
      {crR ? <CritPanel cr={crR} u={crU} bars={full.bars} tf={d.tf} fp={fp} /> : null}
      {scr && !po ? <ScPlan scr={scr} cur={cur} no={scr.nos && scr.nos[scK]} fp={fp} /> : null}
      {blk ? <BlockTabs d={d} view={view} /> : null}
      {info ? (
        <div ref={box} className={"ta-tipbox " + (tip.kind === "sc" || tip.kind === "dd" || tip.kind === "cr" || tip.kind === "ks" || tip.kind === "sub" || tip.kind === "lad" || tip.kind === "ol" || tip.kind === "sr" || tip.kind === "smc" ? info.cls : tip.t.side === 1 ? "long" : "short")} role="tooltip" style={{ left: 0, top: 0, visibility: "hidden" }}>
          <div className="tt">{info.title}{tip.kind === "entry" && trd.open && trd.open.entry_i === tip.t.entry_i ? <span className="hold">持倉中</span>
            : (tip.kind === "ks" || tip.kind === "lad") && info.status ? <span className="hold">{info.status}</span> : null}</div>
          {info.sub ? <div className="ts">{info.sub}</div> : null}
          <dl>{info.rows.map(([k, v], j) => <div key={j} className="ta-rule"><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        </div>
      ) : null}
    </>
  );
}

// 圖例：預設收合（點「圖例」才展開）；引擎給的 legend 逐項列（兩欄：記號→說明）＋目前畫的三條均線
const SW = {
  support: <i className="sw" style={{ color: "#fff" }} />,
  resistance: <i className="sw dash" style={{ color: "#fff" }} />,
  gap: <><i className="bx" style={{ background: K_UP }} /><i className="bx" style={{ background: K_DN }} /></>,
  exit_ma: <i className="sw" style={{ color: EMA_COL }} />,
  entry: <><b style={{ color: K_UP }}>▲</b><b style={{ color: K_DN }}>▼</b></>,
  stop: <i className="sw dash" style={{ color: TR_STOP }} />,
  exit: <><b style={{ color: K_UP }}>✕</b><b style={{ color: K_DN }}>✕</b></>,
  open: <i className="sw" style={{ color: TR_ENT }} />,
  link: <><i className="sw" style={{ color: K_UP }} /><i className="sw" style={{ color: K_DN }} /></>,
  island: <i className="bx isl" />,
  unfinished: <i className="bx unf" />,
  roll: <i className="sw dash" style={{ color: "#8b95a3" }} />,
};
function Legend({ d, p = DEF_P }) {
  const set = p.ma_n.map((m, k) => maName(p, k + 1));
  // top_volume（畫面內前五大量）12-03 不畫了，引擎還在給 → 這裡濾掉
  const eng = (g(d, "chart", "legend") || []).filter((x) => x.key !== "top_volume" && (x.key !== "unfinished" || d.unfinished));
  const items = [...eng.filter((x) => x.key !== "unfinished"), ...(d.trade_legend || []), ...eng.filter((x) => x.key === "unfinished")];
  return (
    <details className="ta-legend">
      <summary>圖例</summary>
      <dl>
        <div className="ta-rule"><dt><span className="lg">{set.map((m, k) => <i key={m} className="sw" style={{ color: MA_COL[k] }} />)}</span>均線</dt>
          <dd>{set.join("／")}（紅→黃→藍＝短到長；{p.ma === "sma" ? "簡單均線" : "指數均線"}＝交易規則用的三條，上方「均線」短／中／長切換或在左側面板改）；K 棒紅漲綠跌，下方是成交量</dd></div>
        {d.tf === "D" ? <div className="ta-rule"><dt><span className="lg"><i className="sw" style={{ color: YR_COL }} /></span>年線</dt><dd>SMA240（240 日均線），日K 常駐；不屬於均線組、不進交易規則；不足 240 根那段不畫</dd></div>
          : d.tf === "W" ? <div className="ta-rule"><dt><span className="lg"><i className="sw" style={{ color: YR_COL }} /></span>52 週線</dt><dd>SMA52（52 週均線），週K 常駐；不屬於均線組、不進交易規則；不足 52 根那段不畫</dd></div> : null}
        {items.map((x) => (
          <div key={x.key} className="ta-rule"><dt><span className="lg">{SW[x.key] || null}</span>{x.label}</dt><dd>{x.desc}</dd></div>
        ))}
        <div className="ta-rule"><dt>右側標籤</dt><dd>撐／壓價位＋來源：量＝最近 120 根量最大 5 根 K 的高低、缺＝未補缺口邊緣、觸N＝觸及 N 根、測＝正在測試；缺口旁的「缺」＝跳空缺口、「島」＝島狀反轉的缺口（滑過看方向）</dd></div>
      </dl>
    </details>
  );
}

// ───────── 圖下的表 ─────────
const FILL_ZH = { none: "未補", partial: "部分回補", full: "已補" };
const REL_CLS = { "在上方": "up", "在下方": "dn" };
function optCols(rows, specs) {
  return specs.filter((c) => rows.some((x) => has(x[c.f]))).map((c) => ({
    label: c.label, title: c.title, num: c.num, cls: c.cls,
    render: c.render || ((x) => txt(x[c.f])),
    sort: c.sort || ((x) => (has(x[c.f]) ? (typeof x[c.f] === "number" ? x[c.f] : String(x[c.f])) : null)),
  }));
}
function islandText(x) {
  if (!x || typeof x !== "object") return txt(x);
  return [x.name, (x.start || "?") + "～" + (x.end || "?"), has(x.bars) ? x.bars + " 根" : ""].filter(Boolean).join(" ");
}

// 固定 nd 位小數、千分位（SMC 面板用；③ 關鍵K、支撐／壓力 12-05 B1 起改全頁價位寫法 pxBy）
const pxNd = (nd) => (v) => (v == null || !Number.isFinite(Number(v)) ? "—" : Number(v).toLocaleString("en-US", { minimumFractionDigits: nd, maximumFractionDigits: nd }));
const rangeTxt = (v) => (v.from === v.to ? v.from : v.from + " ～ " + v.to) + "（" + (v.b - v.a) + " 根）";
// ③ 關鍵K（12-03 取代前五大量）：圖上關鍵K 白框的那 5 根（最近 120 根已定案 K 量最大 5 根，keyKAll 的 cur＝lib/ta-trade bigVolIdx）；
// 突破／跌破日＝圖上「破①↑／↓」同一份 kk.ev（＝回測 keyk 進場）；收盤已越過但當時不在前五＝沒有事件＝「—（越過時不在前五）」；真的還沒越過才寫「還沒有」
function KeyKList({ view }) {
  const kk = view.kk;
  if (!kk) {
    return (
      <div className="ta-block" data-blk="vol">
        <div className="ta-cap">③ 關鍵K</div>
        <div className="ta-empty" data-novol="">{NOVOL_TXT}（Yahoo 不給指數的量），沒有關鍵K 可列</div>
      </div>
    );
  }
  const C0 = kk.n ? kk.C[kk.n - 1] : NaN;
  const evAt = (j, dir) => { const e = kk.ev.find((x) => x.j === j && x.dir === dir); return e ? String(kk.t[e.k]) : null; };
  const crossed = (j, dir) => { for (let x = j + 1; x < kk.n; x++) if (dir === 1 ? kk.C[x] > kk.H[j] : kk.C[x] < kk.L[j]) return true; return false; };
  const rows = kk.cur.map(({ j, rank }) => {
    const hi = kk.H[j], lo = kk.L[j];
    return { rank, j, date: String(kk.t[j]), high: hi, low: lo, mult: volMult(kk.V, j),
      up: evAt(j, 1), dn: evAt(j, -1), upX: crossed(j, 1), dnX: crossed(j, -1), rel: C0 > hi ? "在上方" : C0 < lo ? "在下方" : "區間內" };
  });
  const px = pxBy(view.ref);   // 全頁價位寫法（12-05 B1；ref＝現價）
  const brk = (t, x, cls, w) => (t ? <span className={cls}>{w} <span className="mut">{t}</span></span> : <span className="mut">{x ? "—（越過時不在前五）" : "還沒有"}</span>);
  const cols = [
    { label: "#", render: (x) => mark(x.rank), sort: (x) => x.rank },
    { label: "時間", render: (x) => x.date, sort: (x) => x.date },
    { label: "最高", num: true, render: (x) => px(x.high), sort: (x) => nz(x.high) },
    { label: "最低", num: true, render: (x) => px(x.low), sort: (x) => nz(x.low) },
    { label: "量倍數", num: true, title: "這根量 ÷ 之前 20 根均量", render: (x) => (x.mult == null ? "—" : f1(x.mult) + "x"), sort: (x) => nz(x.mult) },
    { label: "圖上破↑日", title: "收盤第一次高於這根最高、而且當時它在前五＝圖上「破↑」那根", render: (x) => brk(x.up, x.upX, "up", "突破"), sort: (x) => x.up || "" },
    { label: "圖上破↓日", title: "收盤第一次低於這根最低、而且當時它在前五＝圖上「破↓」那根", render: (x) => brk(x.dn, x.dnX, "dn", "跌破"), sort: (x) => x.dn || "" },
    { label: "現價在", render: (x) => <b className={REL_CLS[x.rel] || ""}>{x.rel}</b>, sort: (x) => ({ "在上方": 1, "區間內": 0, "在下方": -1 })[x.rel] },
  ];
  return (
    <div className="ta-block" data-blk="vol">
      <div className="ta-cap">③ 關鍵K <span className="mut">這 {rows.length} 列＝圖上關鍵K 的 {rows.length} 個白框：最近 {KEYK_N} 根已定案 K 裡量最大的 {KEYK_TOP} 根；圖上破↑／破↓日＝圖上「破①↑／↓」那根的日期（號碼同這裡的 #）</span></div>
      {rows.length ? <div className="ta-hs"><SortTable className="ta-dt" cols={cols} rows={rows} rowKey={(x) => "k" + x.j} /></div>
        : <div className="ta-empty">最近沒有成交量資料</div>}
    </div>
  );
}

function Gaps({ view }) {
  const rows = view.gaps, isl = view.islands, px = pxBy(view.ref);   // 整段歷史裡落在區間的缺口；順序同引擎（未補依離現價近到遠、已補依時間新到舊）；價位＝全頁寫法
  const nOpen = rows.filter((x) => x.fill !== "full").length;
  const cols = [
    { label: "時間", render: (x) => x.date, sort: (x) => x.date },
    { label: "方向", render: (x) => <span className={x.dir === "up" ? "up" : "dn"}>{x.dir === "up" ? "向上" : "向下"}</span>, sort: (x) => x.dir },
    ...optCols(rows, [
      { f: "trend", label: "趨勢" },
      { f: "position_zh", label: "位置" },
      { f: "seq", label: "第幾個", num: true },
      { f: "type", label: "類型", sort: (x) => gapName(x), render: (x) => { const nt = gapNotes(x); return (
        <span className={nt.length ? "ta-tip" : ""} title={nt.length ? nt.join("；") : undefined}>{gapName(x)}</span>
      ); } },
    ]),
    { label: "缺口（下緣～上緣）", num: true, title: "缺口原本的區間；排序依下緣", render: (x) => px(x.bottom) + "～" + px(x.top), sort: (x) => nz(x.bottom) },
    { label: "幅度", num: true, render: (x) => fpct(x.size_pct, false), sort: (x) => nz(x.size_pct) },
    { label: "量倍數", num: true, title: "缺口那根量 ÷ 之前 20 根均量", render: (x) => (x.vol_ratio == null ? "—" : f1(x.vol_ratio) + "x"), sort: (x) => nz(x.vol_ratio) },
    { label: "回補（時間）", title: "部分回補＝第一次碰進缺口那根；已補＝完全補上那根", render: (x) => (
      <>{FILL_ZH[x.fill] || x.fill || "—"}{x.fill_date ? <span className="mut"> {x.fill_date}</span> : null}</>
    ), sort: (x) => ({ none: 0, partial: 1, full: 2 })[x.fill] * 1e13 + (x.fill_date ? Number(String(x.fill_date).replace(/\D/g, "")) : 0) },
    { label: "未補區間", num: true, render: (x) => (x.fill !== "full" && x.open_bottom != null ? px(x.open_bottom) + "～" + px(x.open_top) : "—"), sort: (x) => (x.fill !== "full" ? nz(x.open_bottom) : null) },
    { label: "距現價", num: true, render: (x) => <span className={ud(x.dist_pct)}>{fpct(x.dist_pct)}</span>, sort: (x) => (x.dist_pct == null ? null : Math.abs(Number(x.dist_pct))) },
  ];
  return (
    <div className="ta-block" data-blk="gap">
      <div className="ta-cap">② 跳空缺口 <span className="mut">區間 {rangeTxt(view)} 全部 {rows.length} 個（未補／部分回補 {nOpen}、已補 {rows.length - nOpen}）；未補依離現價近到遠、已補依時間新到舊；回補狀態算到最後一根</span></div>
      {rows.length ? (
        <div className="ta-win10"><SortTable className="ta-dt" cols={cols} rows={rows} rowKey={(x) => x.date + x.dir} rowClass={(x) => (x.fill === "full" ? "filled" : "")} /></div>
      ) : <div className="ta-empty">區間內沒有跳空缺口</div>}
      {isl.length ? (
        <div className="ta-islands">區間內島狀反轉 {isl.length} 個：{isl.map((x, i) => <span key={i}>{i ? "；" : ""}{islandText(x)}</span>)}</div>
      ) : null}
    </div>
  );
}

const MA_NM = { short: "短（SMA5／10／20）：交易規則改用這組", mid: "中（SMA8／13／34）：交易規則改用這組", long: "長（SMA20／60／120）：交易規則改用這組" };

// 圖下「支撐／壓力」表（12-04 改讀 lib/ta-analyze 的分類價位；只列〔圖層▾〕勾選的類別，每邊最多 6 條；跟面板關鍵價位同一份；面板文字講到的價位不管勾沒勾都列 D-44，圖上不強制）
function SrLevels({ an, rows, cats }) {
  if (!an || !an.ok) return null;
  const px = pxBy(an.px), rg = (x) => (px(x.lo) === px(x.hi) ? px(x.lo) : px(x.lo) + " ～ " + px(x.hi));
  const cols = [
    { label: "種類", render: (x) => <b className={x.side === "R" ? "dn" : "up"}>{x.side === "R" ? "壓力" : "支撐"}</b>, sort: (x) => x.side },
    { label: "價位", num: true, render: (x) => <b>{rg(x)}</b>, sort: (x) => x.hi },
    { label: "類別", cls: "wrap", render: (x) => <>{catName(x, false, cats)}{alsoNw(alsoText(x, cats))}</>, sort: (x) => x.cats.length + (x.conf ? 1 : 0) },
    { label: "距現價", num: true, render: (x) => (x.dist ? fpct(x.side === "R" ? x.distPct : -x.distPct) : "0%"), sort: (x) => (x.side === "R" ? x.distPct : -x.distPct) },
    { label: "出處", cls: "wrap", render: (x) => srcText(x, an.tf, an.t, cats), sort: (x) => x.last },
    { label: "註", cls: "wrap warn", render: (x) => [x.star ? "★ 最關鍵" : "", x.conf ? "◆ 量價確認" : "", testWord(x)].filter(Boolean).join("、"), sort: (x) => (x.star ? 4 : 0) + (x.conf ? 2 : 0) + (x.testing ? 1 : 0) },
  ];
  const miss = [!rows.some((x) => x.side === "R") ? "上方沒有勾選類別的壓力" : "", !rows.some((x) => x.side === "S") ? "下方沒有勾選類別的支撐" : ""].filter(Boolean);
  return (
    <div className="ta-block" data-blk="sr">
      <div className="ta-cap">支撐／壓力 <span className="mut">依規則分五類，只列〔圖層▾〕勾選的類別（面板文字講到的價位一定列）、每邊最多 6 條；容差 {fnum(an.tol)}（ATR14 {fnum(an.atr)}）；★ 最關鍵、◆ 量價確認</span></div>
      {rows.length ? <div className="ta-hs"><SortTable className="ta-dt" cols={cols} rows={rows} rowKey={(x) => x.side + x.lo + "|" + x.hi} /></div> : null}
      {miss.length ? <div className="ta-empty">{miss.join("、")}</div> : null}
    </div>
  );
}

// 「→ 偏多／偏空／中性」整段不斷行（只包 span 排版，字不動）
const NW_RE = /(→ (?:偏多|偏空|中性)|偏多|偏空|中性)/g;
const nw = (s) => (typeof s === "string" ? s.split(NW_RE).map((x, i) => (i % 2 ? <span key={i} className="nw">{x}</span> : x)) : s);
// 「（也是 雙底／雙頂頸線・測試×7）」每項各自不斷行，分隔符跟在前一項尾巴：只在「／」「・」後面斷，不會「雙／頂」或新行用「／」開頭（只包 span，字不動）
const alsoNw = (s) => (s ? s.split(/(?<=[／・])/).map((x, i) => <span key={i} className="nw">{x}</span>) : null);

// 〔分析線圖〕面板（12-04）：指令-分析 第八節統整格式；字全部由 lib/ta-analyze renderAnalysis 產生，這裡只排版
function AnView({ an, cats, src }) {
  const r = useMemo(() => (an ? renderAnalysis(an, { cats, src }) : null), [an, cats, src]);
  if (!an) return <div className="ta-ph">還沒有 K 線資料</div>;
  if (!r.ok) return <div className="ta-empty">{r.why}</div>;
  const sec = (k, h, body) => <div className="an-sec" data-an={k}><h3>{h}</h3>{body}</div>;   // 不用 <section>：站內全域 section 有上下大留白
  const li = (a, emp) => (a.length ? <ul>{a.map((x, i) => <li key={i}>{nw(x)}</li>)}</ul> : <p className="mut">{emp}</p>);
  return (
    <div className="ta-an">
      <p className="an-concl" data-an="concl"><b>結論</b>{nw(r.concl)}</p>
      <div className="an-grid">
        <div>
          {sec("force", "力道變化", <><ul><li>{nw(r.force.up)}</li><li>{nw(r.force.dn)}</li></ul><p>{nw(r.force.sum)}</p></>)}
          {sec("block", "受阻判讀", <ul><li>{nw(r.block.up)}</li><li>{nw(r.block.dn)}</li></ul>)}
          {sec("pos", "位階", <ul><li>{nw(r.pos.dist)}</li><li>{nw(r.pos.macd)}</li><li>{nw(r.pos.kd)}</li>{r.pos.div ? <li>{nw(r.pos.div)}</li> : null}<li>{nw(r.pos.pf)}</li><li>{nw(r.pos.sum)}</li></ul>)}
          {sec("bear", "偏空", li(r.bear, "目前沒有明顯偏空的量價證據"))}
          {sec("bull", "偏多", li(r.bull, "目前沒有明顯偏多的量價證據"))}
        </div>
        <div>
          {sec("levels", "關鍵價位", (<>
            <table className="an-lv"><tbody>
              {r.levels.map((x, i) => x.side === "now" ? <tr key={i} className="now"><td colSpan={4}>── 現價 {x.px} ──</td></tr> : (
                <tr key={i} className={x.side === "R" ? "res" : "sup"}>
                  <td><b className={x.side === "R" ? "dn" : "up"}>{x.side === "R" ? "壓" : "撐"}</b></td>
                  <td className="mono">{x.px}</td>
                  <td>{x.cat.split("＋").map((c, j, A) => <span key={j} className="an-c1">{(j ? "＋" : "【") + c + (j === A.length - 1 ? "】" : "")}</span>)}{x.also ? <span className="mut">{alsoNw(x.also)}</span> : null}{x.star ? <span className="an-star" title="最關鍵">★</span> : null}{x.tw ? <span className="mut an-tw">{x.tw}</span> : null}</td>
                  <td className="mut">{x.src}</td>
                </tr>))}
            </tbody></table>
            {r.levels.length < 2 ? <p className="mut" data-an="nocat">沒有勾選的類別；在〔圖層▾〕支撐壓力底下勾要看的類別</p> : null}</>))}
          {sec("next", "接下來看", (
            <table className="an-next"><thead><tr><th>量價情況</th><th>代表什麼</th></tr></thead>
              <tbody>{r.next.map((x, i) => <tr key={i}><td>{nw(x[0])}</td><td>{nw(x[1])}</td></tr>)}</tbody></table>))}
        </div>
      </div>
      <p className="an-foot mut" data-an="foot">{r.foot}</p>
    </div>
  );
}

function BadBanner({ d }) {
  const b = g(d, "trade", "banner");
  return b && b.bad && b.text ? <div className="ta-bad" role="note">{b.text}</div> : null;
}

function Trade({ d }) {
  const trd = d.trade;
  if (!trd) return null;
  if (trd.off) return <div className="ta-block" data-blk="trade"><div className="ta-empty" data-side-off="">訊號已全關</div></div>;
  const st = trd.stats || {};
  const p = trd.open;
  const tt = trd.trades || [];
  const bars = g(d, "chart", "bars") || [];
  const lastFinal = [...bars].reverse().find((b) => b.final !== false);
  const close = lastFinal ? lastFinal.c : null;
  const side = (s) => <b className={s === 1 ? "up" : "dn"}>{s === 1 ? "多" : "空"}</b>;
  const recent = [];
  for (let k = tt.length - 1; k >= Math.max(0, tt.length - 10); k--) recent.push({ k, ...tt[k] });
  const cols = [
    { label: "#", num: true, render: (t) => t.no || t.k + 1, sort: (t) => t.k },
    { label: "方向", render: (t) => side(t.side), sort: (t) => t.side },
    { label: "進場", render: (t) => t.entry_t, sort: (t) => t.entry_t },
    { label: "進場價", num: true, render: (t) => fnum(t.entry), sort: (t) => nz(t.entry) },
    { label: "停損", num: true, render: (t) => fnum(t.stop), sort: (t) => nz(t.stop) },
    { label: "出場（價 原因）", cls: "wrap small", render: (t) => fnum(t.exit_px) + " " + (t.label || t.why), sort: (t) => t.why },
    { label: "出場", render: (t) => t.exit_t, sort: (t) => t.exit_t },
    { label: "損益", num: true, render: (t) => <span className={ud(t.pct)}>{fpct(t.pct)}</span>, sort: (t) => nz(t.pct) },
  ];
  return (
    <div className="ta-block" data-blk="trade">
      <div className="ta-cap">① 進出場 <span className="mut">依左邊「交易規則」面板即時回測（在你的瀏覽器算，不扣額度）</span></div>
      {d.rules ? (
        <div className="ta-cur" data-rules>
          <div className="ta-curh">目前套用的規則</div>
          <dl>
            <div className="ta-rule"><dt>進場</dt><dd>{d.rules.entry}</dd></div>
            <div className="ta-rule"><dt>停損</dt><dd>{d.rules.stop}</dd></div>
            <div className="ta-rule"><dt>出場</dt><dd>{d.rules.exit}</dd></div>
            <div className="ta-rule"><dt>成本</dt><dd>{d.rules.cost}</dd></div>
          </dl>
        </div>
      ) : null}
      <div className="ta-hs">
        <table className="ta-tbl ta-dt">
          <thead><tr><th>目前持倉</th><th>進場</th><th className="r">進場價</th><th className="r">停損</th><th className="r">停損距今收</th></tr></thead>
          <tbody>
            {p ? (
              <tr>
                <td>{side(p.side)}</td><td>{p.entry_t}</td><td className="r">{fnum(p.entry)}</td>
                <td className="r">{fnum(p.stop)}</td><td className="r">{close ? fpct((p.stop / close - 1) * 100) : "—"}</td>
              </tr>
            ) : <tr><td colSpan={5} className="mut">目前無持倉</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="ta-hs">
        <table className="ta-tbl ta-dt">
          <thead><tr><th>回測期間</th><th className="r">筆數</th><th className="r">勝率</th><th className="r">總報酬</th><th className="r" title="各筆報酬累加（不複利）從高點回落最多幾個百分點">最大回撤</th><th className="r">平均賺</th><th className="r">平均賠</th><th className="r" title="平均賺 ÷ 平均賠（絕對值）">賺賠比</th><th className="r">最大連續虧損</th></tr></thead>
          <tbody><tr>
            <td>{st.start || "—"}～{st.end || "—"}（{st.bars || "—"} 根{TF_ZH[d.tf]}）</td>
            <td className="r" data-stat="n">{trd.sideLabel ? trd.sideLabel + "：" + (st.n || 0) + " 筆" : <>{st.n || 0}（多 {st.n_long || 0}／空 {st.n_short || 0}）</>}</td>
            <td className="r">{st.n ? fpct(st.win_rate, false) + "（" + st.wins + "/" + st.n + "）" : "—"}</td>
            <td className={"r " + ud(st.sum_pct)} data-stat="sum">{fpct(st.sum_pct)}</td>
            <td className="r" data-stat="mdd">{st.n ? (st.mdd_pct > 0 ? "−" : "") + fnum(st.mdd_pct) + "%" : "—"}</td>
            <td className="r up">{fpct(st.avg_win_pct)}</td><td className="r dn">{fpct(st.avg_loss_pct)}</td>
            <td className="r">{st.payoff == null ? "—" : fnum(st.payoff)}</td>
            <td className="r">{st.max_consec_loss || 0} 筆</td>
          </tr></tbody>
        </table>
      </div>
      <div className="ta-note">{trd.note || "樣本內統計，不代表未來；未計手續費與滑價"}</div>
      <div className="ta-cap ta-sub">最近 10 筆 <span className="mut">新到舊；#＝全期第幾筆；損益＝（出場價 − 進場價）÷ 進場價（空單反過來）</span></div>
      {recent.length ? <div className="ta-win10"><SortTable className="ta-dt" cols={cols} rows={recent} rowKey={(t) => "t" + t.k} /></div>
        : <div className="ta-empty" data-side-empty={trd.sideLabel ? "" : undefined}>{trd.sideLabel ? "區間內沒有" + trd.sideNone + "訊號" : "期間內沒有成交"}</div>}
    </div>
  );
}

// 圖下三個大分頁（Yoda 2026-11-09）：[key, 分頁名, 區塊]；預設 ①。舊存的 vol／gap／trade 照對應，其他（含已刪的 ma）回預設
const BLOCKS = [
  ["trade", "① 進出場", Trade],
  ["gap", "② 跳空缺口", Gaps],
  ["vol", "③ 關鍵K", KeyKList],
];
const BLK_KEY = "yoda_ta_blk";

function BlockTabs({ d, view }) {
  const [cur, setCur] = useState(() => { const v = lsGet(BLK_KEY); return BLOCKS.some(([k]) => k === v) ? v : BLOCKS[0][0]; });
  const pick = (k) => { setCur(k); lsSet(BLK_KEY, k); };
  const onKey = (e) => {   // ←／→／Home／End 換分頁（WAI-ARIA tabs）
    const i = BLOCKS.findIndex(([k]) => k === cur), n = BLOCKS.length;
    const j = { ArrowRight: (i + 1) % n, ArrowLeft: (i - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
    if (j === undefined) return;
    e.preventDefault();
    pick(BLOCKS[j][0]);
    document.getElementById("ta-blk-tab-" + BLOCKS[j][0])?.focus();
  };
  const Blk = BLOCKS.find(([k]) => k === cur)[2];
  return (
    <div className="ta-blks">
      <div className="ta-blktabs" role="tablist" aria-label="圖下資料" onKeyDown={onKey}>
        {BLOCKS.map(([k, nm]) => (
          <button key={k} id={"ta-blk-tab-" + k} type="button" role="tab" aria-selected={cur === k} aria-controls="ta-blk-panel"
            tabIndex={cur === k ? 0 : -1} className={"ta-blktab" + (cur === k ? " on" : "")} onClick={() => pick(k)}>{nm}</button>
        ))}
      </div>
      <div id="ta-blk-panel" role="tabpanel" aria-labelledby={"ta-blk-tab-" + cur} tabIndex={0}>
        <Blk d={d} view={view} />
      </div>
    </div>
  );
}

// ───────── 交易規則面板（11-09）：參數 → 瀏覽器回測 ─────────
const RULES_KEY = "yoda_ta_rules_v1";   // {cur, saved:[{name, p}], active}；只在這台瀏覽器
const SAVED_MAX = 30, NAME_MAX = 24;
const copyP = (p) => ({ ...p, ma_n: p.ma_n.slice() });
const sameP = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const DEF_P = normParams({}).p;
const BI = "內建：";   // active＝"內建：名稱"＝目前套用內建策略；自己存的名稱不能用這個開頭
const BUILTINS = PRESETS.map((x) => ({ name: x.name, p: normParams(x.p).p }));
// 讀回來的東西不信任：壞欄位回預設、壞策略丟掉；JSON 壞掉整個回預設
function cleanRules(o) {
  const x = o && typeof o === "object" ? o : {};
  const saved = (Array.isArray(x.saved) ? x.saved : [])
    .filter((s) => s && typeof s.name === "string" && s.name.trim() && !s.name.trim().startsWith(BI))
    .map((s) => ({ name: s.name.trim().slice(0, NAME_MAX), p: normParams(s.p).p }))
    .filter((s, i, a) => a.findIndex((y) => y.name === s.name) === i).slice(0, SAVED_MAX);
  const active = typeof x.active === "string" && (saved.some((s) => s.name === x.active) || BUILTINS.some((s) => BI + s.name === x.active)) ? x.active : null;
  // 目前套用的是自己存的規則＝自己選的，不遷移（不然一進頁面就變「名稱（未存的修改）」）
  const mine = active && saved.some((s) => s.name === active);
  if (mine) return { cur: normParams(x.cur).p, saved, active };
  const old = oldBuiltin(x.cur);   // 套用過舊版（EMA）內建策略 → 換成新版同名的、active 指向它
  return old ? { cur: copyP(old.p), saved, active: BI + old.name } : { cur: migrateRules(x.cur), saved, active };
}
// 舊訪客遷移（Yoda 11-24）：頁面會自動把 cur 寫回 localStorage，11-24 前開過 /ta 的都存著舊預設 EMA5/10/20。
// 存的 cur（缺的欄位補舊預設）跟舊預設每一欄都一樣＝沒自訂過 → 換新預設；有任何一欄不同＝自己改過 → 照舊。saved 不經過這裡、不動
const OLD_DEF_P = normParams({ ma: "ema" }).p;   // 改版前 DEFAULT_PARAMS＝現在的預設只差 ma
function migrateRules(cur) {
  return sameP(normParams(cur, OLD_DEF_P).p, OLD_DEF_P) ? copyP(DEF_P) : normParams(cur).p;
}
// 舊版內建策略（1edf010 lib/ta-trade.js：PRESETS 沒寫的欄位＝舊預設 EMA；長線 SMA 本來就寫死 SMA、沒變）。cur 每一欄都等於其中一組 → 那組的新版
const OLD_BUILTINS = ["短線快出", "波段抱長", "只做多・固定 5%"].map((nm) => ({ name: nm, old: normParams(PRESETS.find((x) => x.name === nm).p, OLD_DEF_P).p }));
function oldBuiltin(cur) {
  if (!cur || typeof cur !== "object") return null;
  const c = normParams(cur, OLD_DEF_P).p, o = OLD_BUILTINS.find((x) => sameP(c, x.old));
  return o ? BUILTINS.find((x) => x.name === o.name) : null;
}
function readRules() { try { return cleanRules(JSON.parse(lsGet(RULES_KEY) || "null")); } catch (e) { return cleanRules(null); } }

// 引擎回應＋參數 → 給圖與 ① 進出場用的 trade（記號、線、統計、橫幅、白話規則、圖例）
function withTrade(d, p0) {
  if (!d || !g(d, "history", "c")) return d;
  const nf = d.bars_completed;
  const p = effParams(p0, !noVolume(d));   // 沒有成交量：量的條件不套用（規則文字、浮動說明也用這份；面板上存的參數不改）
  const r = backtest(d.history, nf, p);
  const rt = ruleText(p);
  const exLab = p.exit_ma ? maName(p, p.exit_k) + "（出場線）" : null;
  const legend = [
    exLab ? { key: "exit_ma", label: exLab, desc: "收盤跌破（空單站上）就整筆出場" + (p.exit_delay ? "；進場後第 " + (p.exit_delay + 1) + " 根起才看" : "") } : null,
    { key: "entry", label: "多進／空進", desc: "紅色大三角多進、綠色大三角空進，旁邊標進場價：" + rt.entry },
    { key: "stop", label: "停損", desc: "紅虛線：" + rt.stop },
    { key: "exit", label: "✕ 出場", desc: "整筆出場，✕ 和旁邊的字跟它那筆進場同色（多單紅、空單綠），寫「多出／空出 出場價 這筆報酬%」，停損出場寫「多停損／空停損」；進出只隔一兩根（兩串字會黏在一起）時併成一串寫在 ✕ 旁：「多 進場價→出場價 報酬%」（停損「多停損 進場價→出場價 報酬%」），三角旁不再寫字；字被擠遠時有一條細線連回記號；原因（破N線／爆量反K／到期）滑過記號或字看；畫面超過 250 根時只留記號、不寫字" },
    { key: "link", label: "進→出", desc: "每筆一條實線從進場三角連到它的 ✕，顏色跟進場同色（多單紅、空單綠）；賺賠看 ✕ 旁的報酬%；還沒出場的持倉不畫" },
    { key: "keyk", label: "關鍵K", desc: "白框＝目前的關鍵K（最近 " + KEYK_N + " 根已定案 K 量最大 " + KEYK_TOP + " 根，＝③ 那 " + KEYK_TOP + " 列），框下是名次；收盤第一次站上它的最高標「破①↑」（紅）、第一次跌破最低標「破①↓」（綠），各只標一次；號碼＝那根現在的名次（同框下），已不在前五的寫「破↑／破↓」不帶號碼；滑過看日期、價位、量倍數" },
    { key: "island", label: "島狀反轉", desc: "金色虛線框＝懸空的那幾根 K，框上方標頂部島狀反轉、框下方標底部島狀反轉" },
    { key: "open", label: "持倉中", desc: "還沒出場的線延伸到右緣，右側標進場價與停損價" },
    { key: "tip", label: "滑過記號", desc: "滑鼠停在三角、✕ 或旁邊的字上（含右側持倉中的進場／停損標籤；手機點一下）會列出這筆進出場每個條件的實際數值；停損出場另列停損怎麼來的" },
  ].filter(Boolean);
  return {
    ...d,
    // 記號與出場線用 history 的絕對位置（k0=0），圖依時間區間自己切
    chart: { ...d.chart, exit_line: exitLine(d.history, p, 0) },
    trade: { ...r, ...chartMarks(r, 0), p, note: "樣本內統計，不代表未來；" + rt.cost },
    rules: rt, trade_legend: legend,
  };
}

// 訊號顯示篩選（Yoda 11-10）：只篩圖上記號／線／標籤／浮動說明和 ① 進出場的清單與統計，回測本身不變（方向設定在面板）
// 12-03：鈕字縮成「多／空」，全名留給 aria-label 與 ① 統計列（第 4 欄）
const SIDES = [["all", "全部", 0, "全部"], ["long", "多", 1, "只看多方"], ["short", "空", -1, "只看空方"]];
const SIDE_KEY = "yoda_ta_side";
// 開關式（11-24）：點亮著的那顆＝none（全關，三顆都不亮）；全關時點哪顆就切到那顆
function nextSide(cur, k) { return k === cur ? "none" : k; }
function readSide() { const v = lsGet(SIDE_KEY); return v === "none" || SIDES.some(([k]) => k === v) ? v : "all"; }
// 標記開關（12-02 Yoda「所有的標記做成一顆開關就好」）：一顆管缺口（含島字）、島狀反轉（12-04 撐壓線移到〔支撐壓力〕圖層；12-03 前五大量 K 拿掉）；
// 只有 "0" 算關。還沒存過 yoda_ta_marks 就沿用舊撐壓線鈕的 yoda_ta_sr（原本關掉撐壓線的人不會突然看到全部標記）
const MARKS_KEY = "yoda_ta_marks", SR_KEY = "yoda_ta_sr";
function readMarks() { const v = lsGet(MARKS_KEY); return (v === null ? lsGet(SR_KEY) : v) !== "0"; }
// 〔支撐壓力〕圖層（12-04）：整層開關只有 "0" 算關；類別存字串陣列（lib/ta-analyze CATS 的 key），讀不到／壞掉＝預設前四類（均線不勾，圖上已有均線）
const SR2_KEY = "yoda_ta_sr2", SRCAT_KEY = "yoda_ta_srcat";
// 12-04：yoda_ta_sr2 從沒存過 → 沿用舊開關（readMarks：yoda_ta_marks "0"，或連它都沒存過時舊撐壓線鈕 yoda_ta_sr "0" ＝關）；自己切過就只看新 key
function readSr2() { const v = lsGet(SR2_KEY); return v === null ? readMarks() : v !== "0"; }
// 圖上每邊最多 3 條：離現價最近的 3 列，受阻判讀那兩列、★（must＝lib mustRows）不在裡面就換掉最遠的非必帶列（D-30；rows＝pickLevels 挑好的，面板與表照用全部）
const CHART_SR_MAX = 3;
function chartLv(rows, must = rows.filter((l) => l.star)) {
  const out = [];
  for (const s of ["R", "S"]) out.push(...capRows(rows.filter((l) => l.side === s).sort((x, y) => x.dist - y.dist), must, CHART_SR_MAX));
  return out.sort((x, y) => y.hi - x.hi || y.lo - x.lo);
}
// 〔分析線圖〕註腳的資料來源（照引擎 ta-engine/ta_engine.py run()）：台指期／費半期走期交所日資料（symbol.source＝TAIFEX），
// 盤中最後一根接期交所 MIS 即時價時 session 會寫「最後一根含即時價」；其他商品全部走 Yahoo chart API（symbol.yahoo）。看不出來就不寫
function dataSrc(d) {
  const s = g(d, "symbol");
  if (!s || typeof s !== "object") return "";
  if (s.source === "TAIFEX" || s.exchange === "TAIFEX") return "期交所" + (/即時價/.test(s.session || "") ? "（圖上最後一根是即時價）" : "");   // D-35：有這句，註腳就不再寫「最後一根還沒收」
  return s.yahoo ? "Yahoo Finance" : "";
}
function readSrCat() { try { const a = JSON.parse(lsGet(SRCAT_KEY)); return Array.isArray(a) ? CAT_KEYS.filter((k) => a.includes(k)) : CAT_DEF.slice(); } catch (e) { return CAT_DEF.slice(); } }
// 〔SMC〕面板（12-04 Yoda「分析線圖跟 SMC 是分開的頁面」）：面板開著才算、才畫；子項存字串陣列，讀不到／壞掉＝前五個（缺口區不勾）
const SMCCAT_KEY = "yoda_ta_smccat";
const SMC_CATS = [["sw", "高低點"], ["brk", "結構線"], ["liq", "掃流動性"], ["ob", "訂單塊（OB）"], ["pd", "溢價／折價區"], ["fvg", "缺口區（FVG）"]];
const SMC_KEYS = SMC_CATS.map((c) => c[0]), SMC_DEF = SMC_KEYS.filter((k) => k !== "fvg");
function readSmcCat() { try { const a = JSON.parse(lsGet(SMCCAT_KEY)); return Array.isArray(a) ? SMC_KEYS.filter((k) => a.includes(k)) : SMC_DEF.slice(); } catch (e) { return SMC_DEF.slice(); } }
// 面板最上面固定的一段（回測：7 檔日K 加 NQ 4H，三條規則跟隨機進場比沒有比較好）
const SMC_NOTE = "回測跟隨機比沒有比較好，只當成該注意的價位，不是訊號。";
// SMC 偵測：只用已收完的 K、整段歷史；外部波段寬度照週期；內部結構不顯示就不算。一個外部高低點都沒有（K 線太少）＝ok false
function smcOf(d) {
  if (!d) return null;
  try {
    const full = fullSeries(d), nf = d.bars_completed != null ? Math.min(d.bars_completed, full.bars.length) : full.bars.length, ext = SMC_EXT[d.tf] || SMC_EXT.D;
    const bars = full.bars.slice(0, nf), det = smcDetect(bars, { ext, noInternal: true });
    return { ok: det.swings.ext.length > 0, det, ext, bars, tf: d.tf };
  } catch (e) { console.error("[ta] 市場結構計算失敗", e); return null; }
}
const smcT = (t, tf) => String(t || "").slice(tf === "D" || tf === "W" ? 0 : 5, tf === "D" || tf === "W" ? 10 : 16);
// 劇本庫（lib/ta-smc-scen，跟 Python 對帳過、本體不改）的字是給圖下點位表用的：面板改成中文、不出現英文縮寫與進出場字眼
const SMC_WORDS = [
  // 面板不畫示意 K：算不出的原因改成不提示意的白話；失效價離成立價的門檻是 5 倍（跟離現價 6 倍是兩把尺），成立價是模擬的、不列
  [/停損 ([\d,.]+) 離進場 [\d,.]+ 有 ([\d.]+) 倍的平均波動，太遠/g, "失效價 $1 離成立價有 $2 倍平均波動，超過 5 倍的上限"],
  [/畫不出合理的示意走勢：最常是等不到進場（(.+)）$/, "$1，這一步一直沒出現"],
  [/畫不出合理的示意走勢：最常是要走的步驟太多，示意段的根數放不下/, "條件要走的步驟太多，近期內排不出合理的走法"],
  [/畫不出合理的示意走勢：最常是要走到條件，示意 K 得出現比平常大很多的一根/, "要出現比平常大很多的一根 K 才走得到"],
  [/畫不出合理的示意走勢：最常是示意走勢在出場前先/, "照目前走勢推，碰到對面的流動性前會先"],
  [/畫不出合理的示意走勢/, "照目前走勢推不出這條劇本"], [/示意段內/g, "近期內"], [/示意段走到一半，前提就/g, "走到一半前提就"],
  [/\d{4}-(\d{2}-\d{2} \d{2}:\d{2})/g, "$1"],   // 日內時間跟面板其他地方一樣不寫年
  [/OTE 0\.62～0\.79/g, "0.62～0.79 回檔區"], [/OTE 0\.79/g, "0.79"], [/OTE/g, "0.62～0.79 回檔區"], [/（ATR(14)?）/g, ""], [/ATR/g, "平均波動"],
  [/ ?OB(?= \d)/g, "訂單塊"], [/ ?OB ?/g, "訂單塊"], [/ ?HL(?= \d)/g, "較高的低點"], [/ ?HL ?/g, "較高的低點"], [/ ?LH(?= \d)/g, "較低的高點"], [/ ?LH ?/g, "較低的高點"],
  [/（之後出現的等(高|低)）/g, "（之後出現、跟前一個$1點差不多高）"], [/（等低）/g, "（跟前一個低點差不多高）"], [/（等高）/g, "（跟前一個高點差不多高）"],   // 等高／等低是術語直譯，改白話
  [/可當出場/g, ""], [/出場前/g, "碰到對面的流動性前"], [/離進場/g, "離成立價"], [/進場價/g, "成立價"], [/出場價/g, "對面的流動性"], [/進場/g, "成立"], [/出場/g, "對面的流動性"], [/停損/g, "失效價"]];
const smcWord = (s) => SMC_WORDS.reduce((z, [re, to]) => z.replace(re, to), String(s == null ? "" : s));
// 劇本裡還沒發生的步驟只寫條件、不寫示意 K 自己的統計；只能靠示意段算出的價位寫「假設 …（示意）」（主對話 12-04 S2-1）
//   bars＝實際 K（劇本庫取最後 SMC_WIN 根，步驟的 k ≥ 根數＝示意段）；沒給 bars（測試假資料）＝只照 s.sim 換字，價位不判示意
const smcFp = (x) => Number(x).toLocaleString("en-US", { maximumFractionDigits: 4 });   // 跟劇本庫印價位同一個格式
// 劇本裡結構轉多（轉空）的門檻 p 跟面板最上面那句不同時補的一句（12-05 B2／B4；純函式，測試直接餵假的偵測結果）
//   dd＝劇本看的實際 K＋示意 K 走到這一步的偵測，NA＝實際 K 根數，sim＝這一步還沒發生，pw＝價位字（示意價位＝「這個價位」）
//   ① 示意段裡先往反方向結構延續一次＝這條劇本假設的走法（不是成立條件）；② 這一步還沒發生、受保護點跟偵測對不上＝照劇本假設的走法；③ 其他＝劇本只看近期走勢
function smcProtTxt(dd, NA, sim, p, dir, tick, pw) {
  const hiW = dir === 1 ? "高" : "低", pr = dd.state.prot, b0 = dd.breaks.ext[dd.breaks.ext.length - 1], same = !!pr && Math.abs(pr.p - p) <= tick / 2 + 1e-9;
  if (same && b0 && b0.i >= NA && b0.type === "BOS" && b0.dir === (dir === 1 ? "down" : "up"))
    return "（照這條劇本的走法，會先收盤" + (dir === 1 ? "跌破" : "站上") + (b0.swing_i < NA ? " " + fpx(b0.level) : "示意走法裡的一個" + (dir === 1 ? "低" : "高") + "點") + "、結構往" + (dir === 1 ? "下" : "上") + "延續一次，受保護的" + hiW + "點就換成" + pw + "）";
  if (!same && sim) return "（照這條劇本假設的走法，走到這一步受保護的" + hiW + "點會是" + pw + "）";
  return "（劇本只看近期走勢，近期的受保護" + hiW + "點是" + pw + "）";
}
// 劇本② lv「50% 平衡價」寫的推進起訖（取到跳動的實際價）seg 與一半 v（toFixed(6) 去浮點尾巴：(704.93＋704.98)/2 不能變 704.95499…）；沒有回 null
const smcEqSeg = (x) => { const l = (x.lv || []).find((v) => v.name === "50% 平衡價" && String(v.why).includes("進場那根")), m = l && String(l.why).match(/推進 ([\d,.]+)～([\d,.]+) 的一半/);
  const seg = m ? [+m[1].replace(/,/g, ""), +m[2].replace(/,/g, "")] : null;
  return seg && { seg, v: +((seg[0] + seg[1]) / 2).toFixed(6) }; };
function smcItem(x, r, tf, bars, det) {
  const st = x.steps || [], si = ["sweep_ob", "discount", "cont"].indexOf(x.id), dir = r && r.dir === -1 ? -1 : 1, tick = (r && r.tick) || 0;
  const src = bars ? bars.slice(-SMC_WIN) : null, NA = src ? src.length : Infinity, sims = x.sim || [];
  const pl = (k) => x.plan.find((p) => p.kind === k) || {};
  const near = (a, b) => Math.abs(+a - b) <= tick / 2 + 1e-9;
  // 價位只對得到示意 K 的高低點、對不到實際 K 的高低點＝示意段才長出來的
  const simPx = (p) => !!src && p != null && sims.some((b) => near(b.h, p) || near(b.l, p)) && !src.some((b) => near(b.h, p) || near(b.l, p));
  const asm = (c, re, tail) => { const m = String(c).match(re); return m ? String(c).replace(re, "") + "；" + tail(m) + "（示意）" : c; };
  const obW = "用結構" + (dir === 1 ? "轉多" : "轉空") + "那段推進最" + (dir === 1 ? "低" : "高") + "點那根的區間";
  // 12-05 B4／B5：面板最上面那句的門檻 A＝整段歷史的受保護點（det.state.prot）。劇本裡的門檻跟 A 差超過半個跳動時照實際原因補一句（實際 K＋示意 K 重跑偵測找是哪一次突破換掉的，不硬套）
  const hd = src && det && det.state && det.state.prot ? det.state : null, A0 = hd ? hd.prot.p : null, ext = SMC_EXT[tf] || SMC_EXT.D;
  const detTo = (k) => smcDetect(src.concat(sims).slice(0, k), { ext, lite: true });
  const pxW = (p) => (simPx(p) ? "這個價位" : " " + smcFp(p));
  const chNote = (s) => (hd && hd.dir === (dir === 1 ? "down" : "up") && /^結構轉(?:多|空)$/.test(s.name) && s.p != null && !near(s.p, A0) ? smcProtTxt(detTo(s.k), NA, !!s.sim, +s.p, dir, tick, pxW(+s.p)) : "");
  const step = (s) => {
    let c0 = String(s.cond).replace("用推進起點那根的區間", obW);
    if (!s.sim) {
      if (s.p != null && /^(推進起點|HL|LH)$/.test(s.name)) {
        if (st[0] && st[0].sim) c0 = c0.replace(/^結構轉(?:多|空)那段推進的最(低|高)點（受保護的(高|低)點之後到結構轉(?:多|空)那根之間）$/, "受保護的$2點之後到現在的最$1點");
        c0 = smcFp(s.p) + "，" + c0;
      }
      return smcWord(s.name) + "（已發生，" + smcT(s.t, tf) + "）：" + smcWord(c0) + chNote(s);
    }
    let c = c0.replace(/（刺破 [^，）]*倍平均波動(?:，(等低|等高))?）/, (m, q) => (q ? "（" + q + "）" : ""))
      .replace(/，有力的突破（[^）]*）/, "，有力的突破").replace(/（(?:有進到 OTE 0\.62～0\.79|回得比 OTE 0\.79 還深|沒進到 OTE)）/, "")
      .replace(/的區間 [\d,.]+～[\d,.]+$/, "的區間");
    if (simPx(s.p) && c.includes(" " + smcFp(s.p))) c = c.replace(" " + smcFp(s.p), "") + "；假設這個價位在 " + smcFp(s.p) + "（示意）";
    return smcWord(s.name) + "（還沒發生）：" + smcWord(c) + chNote(s);
  };
  let when = pl("entry").cond, fail = pl("stop").cond, tgt = pl("ex1").cond;
  if (si === 0 && st[2] && st[2].sim) when = asm(when, / ([\d,.]+～[\d,.]+)(?= 內)/, (m) => "假設訂單塊在 " + m[1]);
  if (si === 1 && src) {   // 50% 平衡價＝推進起點到「成立前推進的最高（低）點」的一半；最高點落在示意段＝示意
    const ex = (b) => (dir === 1 ? +b.h : -b.l), og = st[1], ek = pl("entry").k;
    let mA = -Infinity, mS = -Infinity;
    if (og && !og.sim) for (let j = og.k; j < NA; j++) mA = Math.max(mA, ex(src[j]));
    for (let j = NA; j <= ek && j - NA < sims.length; j++) mS = Math.max(mS, ex(sims[j - NA]));
    if (ek >= NA && mS > mA) when = asm(when, /(?<= 50% 平衡價) ([\d,.]+)(?= 以[上下]$)/, () => "假設推進到 " + smcFp(dir === 1 ? mS : -mS) + "，一半約 " + smcFp((+og.p + (dir === 1 ? mS : -mS)) / 2)).replace(/平衡價 以([上下])；/, "平衡價以$1；");
  }
  if (si === 1 && !/一半約/.test(when)) {   // 12-05：實際段的 50% 平衡價用起訖原始值的一半（劇本庫先取到跳動、面板再補零＝假精確：(1,160＋955)/2＝1,057.5 不是 1,058.00）；面板照位數印、除不盡加「約」
    const sg = smcEqSeg(x);
    if (sg) when = when.replace(/(?<= 50% 平衡價 )[\d,.]+(?= 以[上下]$)/, smcFp(sg.v));
  }
  if (si === 2 && st[2] && st[2].sim) when = asm(when, / ([\d,.]+)$/, (m) => "假設那根" + (dir === 1 ? "高點" : "低點") + "在 " + m[1]);
  if ((si === 0 && st[0] && simPx(st[0].p)) || ((si === 1 || si === 2) && st[1] && st[1].sim)) fail = asm(fail, / ([\d,.]+)$/, (m) => "假設這個價位在 " + m[1]);
  // 12-05 B5：回測較高的低點（較低的高點）的失效價 B 落在 A 外側：成立那根時受保護點還是 A＝收盤越過 A 一定先發生 → 改寫成先到的 A；
  //   受保護點已換成 B（結構延續還沒發生、示意段裡才發生）＝B 本身就是新的門檻，照實際原因補一句。只改字，劇本庫的失效價、5 倍上限判斷不動
  let hold = null;
  if (si === 2 && hd && hd.dir === (dir === 1 ? "up" : "down") && (dir === 1 ? +pl("stop").level < A0 - tick / 2 : +pl("stop").level > A0 + tick / 2)) {
    const B = +pl("stop").level, pe = detTo(pl("entry").k + 1).state.prot, cr = dir === 1 ? "跌破" : "站上", turn = dir === 1 ? "結構轉空" : "結構轉多";
    if (pe && near(pe.p, A0)) {
      const bw = (dir === 1 ? "較高的低點" : "較低的高點") + (st[1] && st[1].sim ? "" : " " + smcFp(B)) + " 在更" + (dir === 1 ? "下" : "上") + "面";
      fail = "成立後收盤" + cr + " " + fpx(A0) + " 就失效（" + cr + " " + fpx(A0) + " 已經是" + turn + "；" + bw + "）";
      hold = "收盤守住 " + fpx(A0) + "（" + bw + "）";   // 12-05 B3：回測那步要守的也是 A（收在 B～A 之間已經結構轉空），整條劇本只有一個要守的價位
    }
    else if (pe && near(pe.p, B) && st[0]) fail += "（收盤" + (dir === 1 ? "站上外部高點" : "跌破外部低點") + (simPx(st[0].p) ? "" : " " + smcFp(st[0].p)) + "、結構延續後，受保護的" + (dir === 1 ? "低" : "高") + "點換成" + (st[1] && st[1].sim ? "這個價位" : " " + smcFp(B)) + "；" + cr + "它就是" + turn + "）";
  }
  const tl = (x.lv || []).find((l) => l.name === "對面的流動性");
  // 12-05 C5：出場＝這段推進的最高（低）點時，看推進那段（起點～成立那根）的實際 K 有沒有碰到這個價：沒有＝極值在示意段（simPx 只比價位，實際 K 別處剛好同價會漏判）
  const s0 = st[si === 1 ? 1 : 0], legSim = !!src && !!s0 && /（這段推進的最[高低]點）$/.test(tgt) && !(!s0.sim && src.slice(s0.k, Math.min(NA, pl("entry").k + 1)).some((b) => near(dir === 1 ? b.h : b.l, pl("ex1").level)));
  if ((tl && String(tl.why).includes("示意")) || simPx(pl("ex1").level) || legSim) tgt = String(tgt).replace(/ ([\d,.]+)（([^）]+)）$/, (m, p, w) => (w.startsWith("這段推進") ? "（" + w + "）；假設推進到 " : "（之後出現的" + w + "）；假設在 ") + p + "（示意）");
  const steps = st.map(step).map((t, j) => (hold && st[j].name === "回測" ? t.replace(/收盤守住(?:較高的低點|較低的高點)$/, hold) : t));
  return { steps, when: smcWord(when), fail: smcWord(fail), tgt: smcWord(tgt) };
}
// 兩個方向的劇本結果 → 面板要列的字（純函式，tests/ta_client_regress.cjs〔SMC〕那段直接餵假的結果測）
function smcScFmt(tf, ups, bars, det) {
  if (tf === "W") return { msg: "週K 波段太少，不出劇本。", dirs: [] };
  const dirs = ups.map((r) => ({ nm: r.dir === -1 ? "多轉空" : "空轉多", items: r.names.map((nm, i) => {
    const x = r.list[i];
    if (!x) return { name: smcWord(nm), why: smcWord(r.nos[i] || "這檔目前算不出這個劇本") };
    return { name: smcWord(nm), ...smcItem(x, r, tf, bars, det) };
  }) }));
  const nos = ups.flatMap((r) => r.list.map((x, i) => (x ? null : String(r.nos[i] || ""))));
  if (nos.every((w) => w !== null)) return { msg: nos.every((w) => w.includes("離現價") && w.includes("太遠")) ? "現價離最近的結構價位都超過 6 倍平均波動，這檔目前不列劇本。" : "這檔目前算不出劇本，各條原因如下。", dirs };
  return { msg: "", dirs };
}
// 關鍵價位小表：還沒失效的訂單塊、最近三次掃流動性、溢價／折價分界（價位高 → 低）；只列離現價 6 倍平均波動以內（跟劇本同一把尺，主對話 12-04 S2-3），hid＝省略幾列
const smcAtr = (bars) => { const b = bars.slice(-SMC_WIN), a = atr14(b.map((x) => +x.h), b.map((x) => +x.l), b.map((x) => +x.c)); return a[a.length - 1]; };
//   eqs＝劇本成立條件裡印的 50% 平衡價 [{ v, tick, seg: [起, 訖] }]：推進起訖跟分界那段一樣（各差不到半個跳動）＝同一段推進，用劇本印的那個數
//   （劇本庫用取到跳動的起訖價算一半，跟分界的原始值最多差一個跳動，只比一半會配錯段或配不到；審查 12-05：TWII 42,705.66 vs 42,705.67）
function smcLvRows(det, tf, bars, eqs = [], F0 = null) {
  const rows = [];
  for (const o of det.obs) rows.push({ k: "ob", nm: o.side === "bull" ? "多方訂單塊" : "空方訂單塊", p: o.hi, lo: o.lo, vs: [o.lo, o.hi], px: (F) => F(o.lo) + "～" + F(o.hi),
    why: (F) => smcT(o.t, tf) + " 那根，" + o.status + "；收盤" + (o.side === "bull" ? "跌破 " + F(o.lo) : "站上 " + F(o.hi)) + "＝失效" });
  for (const q of det.liquidity.sweeps.slice(-3)) rows.push({ k: "liq", nm: q.side === "high" ? "掃高點" : "掃低點", p: q.level, vs: [q.level], px: (F) => F(q.level),
    why: () => smcT(q.t, tf) + (q.side === "high" ? " 最高價越過後收回" : " 最低價跌破後收回") });
  if (det.pd) { const pd = det.pd, [a, b] = pd.dir === "up" ? [pd.lo, pd.hi] : [pd.hi, pd.lo];   // 起訖（日期、價）照時間先後：寫明是哪一段推進，跟劇本裡的 50% 平衡價分得開
    const nr = (u, v) => Math.abs(u - v) <= (eqs[0] ? eqs[0].tick || 0 : 0) / 2 + 1e-9;
    const m = eqs.find((x) => x.seg && nr(Math.min(...x.seg), pd.lo.p) && nr(Math.max(...x.seg), pd.hi.p)), eq = m ? m.v : pd.eq;
    rows.push({ k: "pd", nm: "溢價／折價分界", p: eq, vs: [eq, a.p, b.p, pd.c], px: (F) => F(eq),
      why: (F) => smcT(a.t, tf) + "～" + smcT(b.t, tf) + " 那段推進（" + F(a.p) + "～" + F(b.p) + "）的一半；現價 " + F(pd.c) + (pd.zone === "premium" ? " 在溢價區" : pd.zone === "discount" ? " 在折價區" : " 剛好在一半") }); }
  const A = bars && bars.length ? smcAtr(bars) : NaN, c = bars && bars.length ? +bars[bars.length - 1].c : NaN;
  const dist = (x) => (x.lo != null && c >= x.lo && c <= x.p ? 0 : Math.min(Math.abs(c - x.p), x.lo != null ? Math.abs(c - x.lo) : Infinity));
  const keep = A > 0 && Number.isFinite(c) ? rows.filter((x) => dist(x) <= 6 * A) : rows;
  const F = F0 || pxBy(c);   // F0＝整個 SMC 面板的價位寫法（smcPanel 給，衍生值帶「約」）；沒給＝全頁價位寫法
  return { rows: keep.sort((u, v) => v.p - u.p).map((x) => ({ ...x, px: x.px(F), why: x.why(F) })), hid: rows.length - keep.length };
}
// 整個 SMC 面板的價位位數（12-05 B1）：跟同一檔的〔分析線圖〕同一套（lib fmtPx：現價 ≥1000 寫整數、其他 2 位）＝由現價決定，不被 50% 這類衍生值帶動、不因當天面板有哪些數字而變。
//   衍生值（50% 平衡價、溢價／折價分界、一半）在這個位數下不是剛好＝四捨五入、前面加「約」；同一個數整個面板只有一種寫法（照數值判，不照出現的位置）
//   字裡的價位＝千分位數字、後面不接 倍／%／根／小時／英文字、不在日期時間裡；0.62／0.79＝回檔區比例，不是價位
const SMC_PXRE = /(?<![\d.,:\-])(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?![\d.,:\-A-Za-z]| ?(?:倍|%|根|小時))/g;
const smcIsPx = (m) => m !== "0.62" && m !== "0.79";
function smcPanel(s, sc) {
  const eqs = (sc && sc.eqs) || [], head = smcStateTxt(s.det, s.tf, s.bars.length), c0 = +s.bars[s.bars.length - 1].c;
  const txt = (x) => (x.why != null ? [x.why] : [...x.steps, x.when, x.fail, x.tgt]);
  const all = [head, sc.msg || "", ...sc.dirs.flatMap((g2) => g2.items.flatMap(txt))], num = (m) => +m.replace(/,/g, "");
  const nd = (fmtPx(c0, c0).split(".")[1] || "").length, F0 = pxNd(nd);
  const der = new Set([...eqs.map((x) => +x.v), ...(s.det.pd ? [+s.det.pd.eq] : []), ...all.flatMap((t) => [...String(t).matchAll(/(?:平衡價|一半約) ([\d,.]+)/g)].map((m) => num(m[1])))]);
  const inex = new Set([...der].filter((v) => Math.abs(num(F0(v)) - v) > 1e-9).map(F0));   // 印出來同一個字的衍生值（劇本庫取到跳動的 652.13、分界原始值 652.125）一起帶「約」
  const yue = (v) => der.has(v) && inex.has(F0(v));
  const F = (v) => (yue(+v) ? "約 " : "") + F0(v);
  const P = (t) => String(t).replace(SMC_PXRE, (m, o, str) => (!smcIsPx(m) ? m : (yue(num(m)) && !str.slice(0, o).endsWith("約 ") ? "約 " : "") + F0(num(m)))).replace(/平衡價 約 /g, "平衡價約 ");
  const dirs = sc.dirs.map((g2) => ({ ...g2, items: g2.items.map((x) => (x.why != null ? { ...x, why: P(x.why) } : { ...x, steps: x.steps.map(P), when: P(x.when), fail: P(x.fail), tgt: P(x.tgt) })) }));
  return { nd, head: P(head), msg: sc.msg ? P(sc.msg) : "", dirs, ...smcLvRows(s.det, s.tf, s.bars, eqs, F) };
}
function smcStateTxt(det, tf, n) {
  const e = det.breaks.ext[det.breaks.ext.length - 1], z = TF_ZH[tf] || tf;
  if (!e) return z + " 結構：最近 " + n + " 根還沒有外部突破，方向未定。";
  const up = e.dir === "up", ch = e.type === "CHoCH", nm = ch ? (up ? "結構轉多" : "結構轉空") : "結構延續";
  const pr = det.state.prot ? "；目前" + (up ? "多方" : "空方") + "結構，要收盤" + (up ? "跌破受保護低點 " : "站上受保護高點 ") + fpx(det.state.prot.p) + " 才是結構" + (up ? "轉空" : "轉多") : "";
  return z + " 結構：最近一次是" + nm + "（" + smcT(e.t, tf) + " " + (up ? "站上" : "跌破") + (ch ? "受保護" : "外部") + (up ? "高點 " : "低點 ") + fpx(e.level) + "）" + pr + "。";
}
function SmcView({ d, s, cats, onCat }) {
  const sc = useMemo(() => {
    if (!s || !s.ok) return null;
    if (s.tf === "W") return smcScFmt("W", []);
    try {
      const o = { tf: s.tf, mkt: g(d, "symbol", "market"), tz: g(d, "symbol", "timezone"), ext: s.ext };
      const ups = [1, -1].map((dir) => smcScenarios(s.bars, { ...o, dir }));
      const eqs = ups.flatMap((r) => r.list.flatMap((x) => { const sg = x && smcEqSeg(x); return sg ? [{ v: sg.v, tick: r.tick, seg: sg.seg }] : []; }));   // v＝劇本成立條件印的那個數（起訖原始值的一半，12-05）
      return { ...smcScFmt(s.tf, ups, s.bars, s.det), eqs };
    } catch (e) { console.error("[ta] 市場結構劇本計算失敗", e); return { msg: "劇本這次算不出來。", dirs: [] }; }
  }, [s]);   // eslint-disable-line react-hooks/exhaustive-deps
  const top = (
    <div className="ta-smccats" role="group" aria-label="圖上要畫的項目">
      {SMC_CATS.map(([k, nm]) => <label key={k}><input type="checkbox" checked={cats.includes(k)} onChange={() => onCat(k)} data-smccat={k} />{nm}</label>)}
    </div>);
  if (!d) return <div className="ta-an ta-smc">{top}<div className="ta-ph">還沒有 K 線資料</div></div>;
  if (!s || !s.ok) return <div className="ta-an ta-smc">{top}<div className="ta-empty">K 線太少，算不出市場結構</div></div>;
  const pn = smcPanel(s, sc), { rows: lv, hid } = pn, last = s.bars[s.bars.length - 1];
  const sec = (k, h, body) => <div className="an-sec" data-smc-sec={k}><h3>{h}</h3>{body}</div>;
  return (
    <div className="ta-an ta-smc">
      {top}
      <p className="ta-smcnote" data-smc-sec="note">{SMC_NOTE}</p>
      <p className="an-concl" data-smc-sec="state">{pn.head}</p>
      {sec("sc", "劇本", (<>
        {pn.msg ? <p data-smc-sec="scmsg">{pn.msg}</p> : null}
        {pn.dirs.map((g2) => (
          <div key={g2.nm} className="smc-dir"><h4>{g2.nm}</h4>
            <ol>{g2.items.map((x, i) => (
              <li key={i}><b>{x.name}</b>{x.why ? <span className="mut">：{x.why}</span> : (
                <ul>{x.steps.map((t, j) => <li key={j}>{t}</li>)}<li>成立條件：{x.when}</li><li>失效條件：{x.fail}</li><li>對面的流動性：{x.tgt}</li></ul>)}</li>))}</ol>
          </div>))}</>))}
      {sec("lv", "關鍵價位", (<>{lv.length ? (
        <table className="an-lv"><tbody>{lv.map((x, i) => <tr key={i} data-smc-lv={x.k}><td>{x.nm}</td><td className="mono">{x.px}</td><td className="mut">{x.why}</td></tr>)}</tbody></table>
      ) : <p className="mut">{hid ? "離現價 6 倍平均波動以內沒有關鍵價位" : "目前沒有還沒失效的訂單塊、也沒有掃流動性與溢價／折價分界"}</p>}
        {hid && lv.length ? <p className="mut" data-smc-sec="lvhid">離現價超過 6 倍平均波動的不列</p> : null}</>))}
      <p className="an-foot mut" data-smc-sec="foot">週期：{TF_ZH[s.tf] || s.tf}；資料到 {smcT(last.t, s.tf)} 那根（只用已收完的 K）；這是依規則自動整理，不是投資建議。</p>
    </div>
  );
}
// 分析只用已收完的 K；畫面範圍＝引擎預設圖視窗起點 k0 再往前 120 根（拖曳區間不重算，圖層、面板、表才會一致）
function anOf(d, p) {
  if (!d) return null;
  try {
    const full = fullSeries(d), nf = d.bars_completed != null ? Math.min(d.bars_completed, full.bars.length) : full.bars.length;
    return analyze(full.bars.slice(0, nf), { tf: d.tf, k0: full.k0, ma: p.ma, ma_n: p.ma_n, noVol: noVolume(d), mkt: volMkt(d), partial: nf < full.bars.length });
  } catch (e) { console.error("[ta] 分析線圖計算失敗", e); return null; }
}
// 止漲止跌開關（12-02 Yoda「一類標記一顆開關」；12-03 止跌併進同一顆、key 不變）：預設關，只有 "1" 算開
const KS_KEY = "yoda_ta_kstop";
function readKs() { return lsGet(KS_KEY) === "1"; }
// 關鍵K 開關（11-23）：同標記，只有 "0" 算關
const KK_KEY = "yoda_ta_kk";
function readKk() { return lsGet(KK_KEY) !== "0"; }
// 四步（11-24）、五階段＋共振（12-03）已永久刪：舊訪客留下的開關 key 載入時刪掉
const OLD4_KEYS = ["yoda_ta_s4", "yoda_ta_l4", "yoda_ta_b5", "yoda_ta_c5", "yoda_ta_b5co_gone"];
function dropOld4() { for (const k of OLD4_KEYS) lsSet(k, null); }
// 抵扣價推演（12-02，原 12-01 均線臨界點）：開關記 localStorage，預設關（key 沿用、舊值照讀）
const CR_KEY = "yoda_ta_cr";
function readCr() { return lsGet(CR_KEY) === "1"; }
// 同一張 K 線第二期（12-03）：副圖開關＋哪一種（sw＝波段訊號分數｜tt＝趨勢樣板占比）、波段訊號梯子、選擇權價位（預設關）
const SUB_KEY = "yoda_ta_sub", SUBK_KEY = "yoda_ta_subk", LAD_KEY = "yoda_ta_lad", OL_KEY = "yoda_ta_ol";
function readSubK() { return lsGet(SUBK_KEY) === "tt" ? "tt" : "sw"; }
const SUB_TF_TXT = "副圖只在日K、週K（1H／4H 沒有對應的每日資料）", LAD_TF_TXT = "波段梯子只在日K（帳本是每日資料）";
const TRADE_LG = ["exit_ma", "entry", "stop", "exit", "link", "open", "tip"];   // 圖例裡屬於交易記號的項目（關鍵K、島狀反轉不算）
function sideTrade(d, side) {
  const S = SIDES.find(([k]) => k === side), trd = d && d.trade;
  // 全關：圖上不畫 ▲▼✕、停損線、出場線、圖上方規則表現橫幅，① 只寫一行，圖例也拿掉交易項目（11-24）；回測照算（dv 不動），點回來立刻有
  if (side === "none" && trd) return { ...d, trade_legend: (d.trade_legend || []).filter((x) => !TRADE_LG.includes(x.key)), chart: d.chart && { ...d.chart, exit_line: null }, trade: { ...trd, trades: [], open: null, markers: [], lines: [], banner: null, off: true } };
  if (!S || !S[2] || !trd) return d;
  const s = S[2], st = trd.stats || {};
  const trades = (trd.trades || []).map((t, k) => ({ ...t, no: k + 1 })).filter((t) => t.side === s);   // no＝全期第幾筆
  const open = trd.open && trd.open.side === s ? trd.open : null;
  const r = { trades, open };
  return { ...d, trade: { ...trd, ...r, ...chartMarks(r, 0), stats: statsOf(trades, st.start, st.end, st.bars), sideLabel: S[3], sideNone: S[1] + "方" } };
}

// 模組層元件：寫在 RulePanel 裡面的話每次重繪都是新元件，輸入框會掉焦點
function RuleOpt({ children, hint, k, errors, warn }) {
  const ks = k ? [].concat(k).filter((x) => errors[x]) : [];
  return (
    <div className="ta-opt">
      <div className="row">{children}</div>
      {warn ? <div className="hint warn" data-novol="">{warn}</div> : null}
      {hint ? <div className="hint">{hint}</div> : null}
      {ks.map((x) => <div key={x} className="ta-ferr" role="alert">{errors[x]}（這格沒套用）</div>)}
    </div>
  );
}

function RulePanel({ draft, set, errors, status, saved, active, nm, setNm, rn, setRn, msg, onSave, onApply, onDel, onRen, onReset, noVol }) {
  const v = (x) => (x === undefined || x === null ? "" : String(x));
  const put = (k, x) => set({ ...draft, [k]: x });
  const M = draft.ma === "sma" ? "SMA" : "EMA";
  const man = (j) => M + v(draft.ma_n[j]);
  const N = (k, label, w, dis) => (
    <input type="text" inputMode="decimal" className={"ta-n" + (errors[k] ? " bad" : "")} style={w ? { width: w } : undefined}
      value={v(draft[k])} onChange={(e) => put(k, e.target.value)} aria-label={label} aria-invalid={!!errors[k]} data-k={k} disabled={!!dis} />
  );
  const NV = noVol ? NOVOL_TXT + "：量的條件不套用" : "";   // 這檔不套用，但勾選照存（換回有量的標的就恢復）
  const Rad = (k, x, text, dis) => (
    <label key={String(x)} className={dis ? "off" : undefined}><input type="radio" name={"tr-" + k} checked={draft[k] === x} onChange={() => put(k, x)} disabled={!!dis} data-k={k + "-" + x} />{text}</label>
  );
  const KK = draft.entry === "keyk";   // 關鍵 K 進場：排列剛成立、進場量比、收在均線同側不看（均線照樣給出場用）
  const Chk = (k, text, dis) => <label className={dis ? "off" : undefined}><input type="checkbox" checked={!!draft[k]} onChange={(e) => put(k, e.target.checked)} data-k={k} disabled={!!dis} />{text}</label>;
  return (
    <section className="ta-rp" aria-label="交易規則">
      <h3>交易規則 <span className="ta-rpst" data-status>{status}</span></h3>
      <div className="ta-hint0">改任何一格，圖上的進出場、停損線、出場線和 ① 進出場的回測立刻重算；只在你的瀏覽器算，不扣額度。</div>

      <div className="ta-strats">
        <div className="row">
          <input type="text" className="ta-n ta-nm" placeholder="策略名稱" aria-label="策略名稱" maxLength={NAME_MAX} value={nm} onChange={(e) => setNm(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onSave(); } }} />
          <button type="button" className="ta-btn" onClick={onSave}>存成策略</button>
          <button type="button" className="ta-btn" onClick={onReset} title="回到站方現行規則">還原預設</button>
        </div>
        {msg ? <div className="ta-ferr ok">{msg}</div> : null}
        <ul className="ta-slist ta-blist" aria-label="內建策略">
          {BUILTINS.map((s) => (
            <li key={s.name} className={BI + s.name === active ? "on" : ""}>
              <span className="ta-bi">內建</span>
              <button type="button" className="ta-sname" onClick={() => onApply(s, true)} aria-label={"套用內建策略：" + s.name}>{s.name}</button>
            </li>
          ))}
        </ul>
        <div className="hint">內建策略唯讀；套用後改任何一格就是「未存的修改」，可以填名字另存成自己的。</div>
        {saved.length ? (
          <ul className="ta-slist">
            {saved.map((s) => (
              <li key={s.name} className={s.name === active ? "on" : ""}>
                {rn && rn.old === s.name ? (
                  <>
                    <input type="text" className="ta-n ta-nm" aria-label="新名稱" maxLength={NAME_MAX} value={rn.val} autoFocus
                      onChange={(e) => setRn({ old: s.name, val: e.target.value })}
                      onKeyDown={(e) => { if (e.key === "Enter") onRen(s.name, rn.val); if (e.key === "Escape") setRn(null); }} />
                    <button type="button" className="ta-link" onClick={() => onRen(s.name, rn.val)}>確定</button>
                    <button type="button" className="ta-link" onClick={() => setRn(null)}>取消</button>
                  </>
                ) : (
                  <>
                    <button type="button" className="ta-sname" onClick={() => onApply(s)} aria-label={"套用策略：" + s.name}>{s.name}</button>
                    <button type="button" className="ta-link" onClick={() => setRn({ old: s.name, val: s.name })}>改名</button>
                    <button type="button" className="ta-link" onClick={() => onDel(s.name)}>刪除</button>
                  </>
                )}
              </li>
            ))}
          </ul>
        ) : <div className="hint">還沒有存過策略；調好參數、取個名字按「存成策略」。</div>}
      </div>

      <fieldset>
        <legend>進場</legend>
        <RuleOpt errors={errors} warn={noVol ? NOVOL_TXT + "：突破／跌破關鍵 K 不可用" : ""}>{Rad("entry", "ma", "均線排列")}{Rad("entry", "keyk", "突破／跌破關鍵 K", noVol)}</RuleOpt>
        <RuleOpt errors={errors} hint="EMA 對最近的價格反應快；SMA 每一根一樣重">均線 {Rad("ma", "ema", "EMA")}{Rad("ma", "sma", "SMA")}</RuleOpt>
        <RuleOpt errors={errors} k="ma_n" hint="由短到長三條；排列＝三條照順序排好（多：短＞中＞長）">
          週期
          {[0, 1, 2].map((j) => (
            <input key={j} type="text" inputMode="numeric" className={"ta-n" + (errors.ma_n ? " bad" : "")} value={v(draft.ma_n[j])} aria-label={"第 " + (j + 1) + " 條均線週期"}
              aria-invalid={!!errors.ma_n} data-k={"ma_n" + j} onChange={(e) => { const a = draft.ma_n.slice(); a[j] = e.target.value; put("ma_n", a); }} />
          ))}
        </RuleOpt>
        <RuleOpt errors={errors} k="fresh_n" hint="本根排好、前 N 根還沒全排好，才算「剛成立」">排列剛成立：回看 {N("fresh_n", "排列剛成立回看根數", null, KK)} 根</RuleOpt>
        <RuleOpt errors={errors} k={["vol_in", "vol_n"]} hint="量比＝本根量 ÷ 前 N 根平均量；不勾＝不看量" warn={NV}>
          {Chk("vol_on", "量比 ≥", noVol || KK)}{N("vol_in", "進場量比門檻", null, noVol || KK)}，比前 {N("vol_n", "量比比較根數", null, noVol)} 根
        </RuleOpt>
        <RuleOpt errors={errors} hint={"多單收盤要在 " + man(0) + " 上方、空單在下方"}>{Chk("side_ma", "收在第一條均線同側（" + man(0) + "）", KK)}</RuleOpt>
      </fieldset>

      <fieldset>
        <legend>停損</legend>
        <RuleOpt errors={errors} k="stop_n" hint="進場那根往前數 N 根（含進場根）的最低點；空單用最高點">{Rad("stop", "low_n", "近")}{N("stop_n", "停損近幾根")} 根極值</RuleOpt>
        <RuleOpt errors={errors} k="stop_pct" hint="多單＝進場價 ×（1 − X%）；空單＝進場價 ×（1 + X%）">{Rad("stop", "pct", "固定")}{N("stop_pct", "固定停損百分比")} %</RuleOpt>
        <RuleOpt errors={errors} k={["atr_k", "atr_n"]} hint="ATR＝平均真實波幅（Wilder）；停損＝進場價往不利方向 K 倍 ATR">
          {Rad("stop", "atr", "ATR")}{N("atr_n", "ATR 根數")} 的 {N("atr_k", "ATR 倍數")} 倍
        </RuleOpt>
        <RuleOpt errors={errors} hint="盤中碰到＝最低（空單最高）碰到就出；收盤破＝收盤價破了才出、用收盤價">
          觸發 {Rad("stop_on", "touch", "盤中碰到")}{Rad("stop_on", "close", "收盤破")}
        </RuleOpt>
      </fieldset>

      <fieldset>
        <legend>出場</legend>
        <RuleOpt errors={errors} hint="收盤跌破這條（空單站上）就整筆出；圖上桃紅細線就是它">
          {Chk("exit_ma", "收破第")}
          <select className="ta-n ta-sel2" value={draft.exit_k} onChange={(e) => put("exit_k", Number(e.target.value))} aria-label="出場看第幾條均線" data-k="exit_k">
            {[1, 2, 3].map((k) => <option key={k} value={k}>{k}（{man(k - 1)}）</option>)}
          </select> 條線
        </RuleOpt>
        <RuleOpt errors={errors} k="exit_delay" hint="0＝進場後下一根就開始看；3＝先放 3 根不看，第 4 根起才看">進場後 {N("exit_delay", "出場線延遲根數")} 根才開始看這條</RuleOpt>
        <RuleOpt errors={errors} k="vol_out" hint={"量比達門檻＋收反向 K（多單收黑）＋收破 " + man(0) + " → 收盤整筆出"} warn={NV}>{Chk("vol_exit", "爆量反向 K，量比 ≥", noVol)}{N("vol_out", "爆量反向K量比門檻", null, noVol)}</RuleOpt>
        <RuleOpt errors={errors} k="max_hold" hint="抱滿 N 根還沒出，就在第 N 根收盤整筆出">{Chk("max_hold_on", "最多持有")}{N("max_hold", "最多持有根數")} 根</RuleOpt>
      </fieldset>

      <fieldset>
        <legend>方向＋成本</legend>
        <RuleOpt errors={errors} hint="雙向＝多頭排列做多、空頭排列做空">{Rad("dir", "both", "雙向")}{Rad("dir", "long", "只做多")}{Rad("dir", "short", "只做空")}</RuleOpt>
        <RuleOpt errors={errors} k={["fee", "slip"]} hint="每筆來回扣 2 ×（手續費＋滑價）個百分點；0＝不計（站方現行規則未計）">
          手續費 {N("fee", "手續費百分比（每邊）")} %　滑價 {N("slip", "滑價百分比（每邊）")} %（每邊）
        </RuleOpt>
      </fieldset>
    </section>
  );
}

// ───────── 指數位階分頁（2026-11-11）：最新美股報告「02 指數位階」整章原樣（/api/ta-idx）─────────
// 章內腳本靠 document.currentScript／inline onclick，只能跑在自己的文件裡 → iframe srcdoc（同源：父頁直接量高度、換深淺）
const VIEW_KEY = "yoda_ta_view";
function readView() { const v = lsGet(VIEW_KEY); return v === "idx" || v === "wave" || v === "rs" || v === "tt" || v === "opt" || v === "swing" || v === "an" || v === "smc" ? v : "chart"; }
// 強弱名單（12-03 Yoda：〔區間強弱〕〔趨勢樣板〕併成一顆面板）：子分頁＝view 值 rs／tt（refresh、15 分鐘重抓、yoda_ta_view 舊值都不用改）；最後看的子分頁另記，面板關掉再開回到它
const RSTT_KEY = "yoda_ta_rstt";
const RSTT_SUBS = [["rs", "區間強弱"], ["tt", "趨勢樣板"]];
function readRstt() { return lsGet(RSTT_KEY) === "tt" ? "tt" : "rs"; }
const isLight = () => document.documentElement.getAttribute("data-theme") === "light";
function IdxView({ x }) {
  const ifr = useRef(null);
  const doc = useMemo(() => x.html.replace("<body>", isLight() ? '<body class="light">' : "<body>"), [x]);
  useEffect(() => {   // 站內深淺切換：報告用 body.light，直接改 iframe 裡的 class，不重載（TAB 選到哪不跑掉）
    const mo = new MutationObserver(() => { const b = g(ifr.current, "contentDocument", "body"); if (b) b.classList.toggle("light", isLight()); });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, []);
  const onLoad = () => {   // 高度跟內容走（切 TAB 會變高變矮），iframe 自己不出捲軸
    const f = ifr.current, w = f && f.contentWindow;
    if (!w || !w.document.body) return;
    const b = w.document.body;
    b.classList.toggle("light", isLight());
    const fit = () => { f.style.height = Math.ceil(b.scrollHeight) + "px"; };
    new w.ResizeObserver(fit).observe(b);
    fit();
  };
  return (
    <div className="ta-idx">
      <div className="ta-notes">內容同美股報告 {x.date} 第 02 章（新一期美股報告發佈後才會更新）</div>
      <iframe ref={ifr} className="ta-idxf" title="指數位階" srcDoc={doc} onLoad={onLoad} />
    </div>
  );
}

// ───────── 區間強弱分頁（2026-11-13 本機 demo）：任選起迄日，台股／美股族群、個股相對大盤（/api/ta-rs，lib/ta-rs.js 現算）─────────
const pc1 = (x) => (x === null || x === undefined || !Number.isFinite(Number(x)) ? "—" : (x > 0 ? "+" : "") + Number(x).toFixed(1) + "%");
const yi = (m) => (Number.isFinite(Number(m)) ? (m / 100).toFixed(2) : "—");   // 百萬 → 億
const mdd = (s) => String(s || "").slice(5).replace("-", "/");
const RS_PRE = [["1w", "近 1 週"], ["1m", "近 1 月"], ["3m", "近 3 月"], ["ytd", "今年以來"]];
const RS_MKT_KEY = "yoda_ta_rs_mkt";
const RS_MKTS = [["tw", "台股"], ["us", "美股"]];
function readRsMkt() { return lsGet(RS_MKT_KEY) === "us" ? "us" : "tw"; }
// 每個市場的字：門檻單位（輸入值 × mul ＝ API 要的元／美元）、大盤、註腳
const RS_M = {
  tw: { wan: "5000", unit: "萬", mul: 1e4, bench: ["加權報酬指數", "加權指數（價格，參考）"], uni: "上市＋上櫃普通股", mktCol: "市場", amtCol: "日均成交值（億）", amt: (m) => yi(m),
    note: "相對大盤＝區間報酬 − 加權報酬指數同期報酬；股價已還原除權息與減資；族群＝台股報告現行 v6 分類回頭套用，生技、資訊服務這類近期才成群的族群，在過去區間的強弱帶有事後歸類的成分；成分股等權平均。" },
  us: { wan: "0", unit: "百萬美元", mul: 1e6, bench: ["SPY 含息", "SPY 不含息（參考）"], uni: "標普 500 成分股", mktCol: "交易所", amtCol: "日均成交值（百萬美元）", amt: (m) => (Number.isFinite(Number(m)) ? Math.round(m).toLocaleString("en-US") : "—"),
    note: "相對大盤＝區間報酬 − SPY 含息同期報酬；股價已還原拆股與股利；族群＝美股報告熱力圖 13 族群，成分股等權平均；成分只含現在的標普 500，期間內被剔除的公司不在其中。" },
};
function rsCols(onCode, rank, M = RS_M.tw) {
  const c = [
    { label: "代號", render: (x) => <button type="button" className="ta-link mono" title="看 K 線" onClick={(e) => { e.stopPropagation(); onCode(x.code); }}>{x.code}</button>, sort: (x) => x.code },
    { label: "名稱", render: (x) => x.name || "—", sort: (x) => x.name },
    { label: M.mktCol, render: (x) => x.mkt || "—", sort: (x) => x.mkt },
    { label: "區間報酬", num: 1, render: (x) => <span className={ud(x.ret)}>{pc1(x.ret)}</span>, sort: (x) => x.ret },
    { label: "相對大盤", num: 1, render: (x) => <span className={ud(x.rel)}>{pc1(x.rel)}</span>, sort: (x) => x.rel },
    { label: M.amtCol, num: 1, render: (x) => M.amt(x.avgAmt), sort: (x) => x.avgAmt },
  ];
  if (!rank) return c;
  return [{ label: "名次", num: 1, render: (x) => x.rk, sort: (x) => x.rk }, ...c.slice(0, 3),
    { label: "族群", cls: "wrap", render: (x) => (x.groups || []).join("、") || "—", sort: (x) => (x.groups || []).join("、") }, ...c.slice(3)];
}
function RsView({ rs, run, onCode, mk = "tw" }) {
  const M = RS_M[mk] || RS_M.tw;
  const d = rs.data, rg = (d && d.range) || rs.range || {};
  const [f, setF] = useState(() => ({ start: d ? d.start : "", end: d ? d.end : "", wan: M.wan, n: "20" }));
  const [open, setOpen] = useState(null);   // 展開成分股的族群
  const num = (v) => (v === "" ? undefined : Number(v));   // 打錯的數字送 NaN（JSON 變 null）→ 伺服器回錯誤訊息
  const go = (o) => { const g = { ...f, ...o }; setF(g); run({ start: g.start, end: g.end, minAmt: g.wan === "" ? undefined : num(g.wan) * M.mul, n: num(g.n) }); };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const gcols = useMemo(() => [
    { label: "族群", render: (x) => <>{open === x.name ? "▾ " : "▸ "}{x.name}</>, sort: (x) => x.name },
    { label: "相對大盤", num: 1, render: (x) => <span className={ud(x.rel)}>{pc1(x.rel)}</span>, sort: (x) => x.rel },
    { label: "區間報酬", num: 1, render: (x) => <span className={ud(x.ret)}>{pc1(x.ret)}</span>, sort: (x) => x.ret },
    { label: "檔數", num: 1, render: (x) => x.n + "／" + x.total, sort: (x) => x.n },
  ], [open]);
  const scols = useMemo(() => rsCols(onCode, true, M), [onCode, M]);
  const mcols = useMemo(() => rsCols(onCode, false, M), [onCode, M]);
  const og = d && d.groups.find((x) => x.name === open);
  const rk = (a) => a.map((x, i) => ({ ...x, rk: i + 1 }));
  return (
    <div className="ta-rs">
      <form className="ta-rs-form" onSubmit={(e) => { e.preventDefault(); go({}); }}>
        <label>起日 <input type="date" className="ta-q" min={rg.min} max={rg.max} value={f.start} onChange={set("start")} required /></label>
        <label>迄日 <input type="date" className="ta-q" min={rg.min} max={rg.max} value={f.end} onChange={set("end")} required /></label>
        <span className="ta-rs-pre">{RS_PRE.map(([k, nm]) => (
          <button key={k} type="button" className="ta-btn" disabled={!rg.max || rs.busy} onClick={() => go({ start: presetStart(rg.max, k), end: rg.max })}>{nm}</button>))}</span>
        <label>日均成交值 ≥ <input type="number" className="ta-q ta-rs-num" min="0" step="any" value={f.wan} onChange={set("wan")} /> {M.unit}</label>
        <label>前後各 <input type="number" className="ta-q ta-rs-num" min="5" max="100" step="1" value={f.n} onChange={set("n")} /> 名</label>
        <button type="submit" className="ta-btn ta-go" disabled={rs.busy}>{rs.busy ? "計算中…" : "計算"}</button>
      </form>
      {rs.error ? <div className="ta-err" role="alert"><span>{rs.error}</span>{!d ? <button type="button" className="ta-btn" onClick={() => run({})}>重試</button> : null}</div> : null}
      {d ? (
        <>
          <div className="ta-rs-sum">
            <b>{d.start}（基準 {mdd(d.base)} 收盤）→ {d.end}</b>，共 {d.days} 個交易日
            <span className="sep">｜</span>{M.bench[0]} <b className={ud(d.bench.tr)}>{pc1(d.bench.tr)}</b>
            <span className="sep">｜</span>{M.bench[1]} <span className={ud(d.bench.px)}>{pc1(d.bench.px)}</span>
            <span className="sep">｜</span>符合成交值門檻 {d.universe.eligible}／{d.universe.total} 檔
          </div>
          <div className="ta-cap">族群強弱 <span className="mut">{d.groups.length} 個族群，依相對大盤由強到弱；點一列看成分股</span></div>
          <div className="ta-hs"><SortTable className="ta-dt ta-rs-g" cols={gcols} rows={d.groups} rowKey={(x) => x.name}
            rowClass={(x) => (x.name === open ? "sel" : "")} onRow={(x) => setOpen(open === x.name ? null : x.name)} /></div>
          {og ? (
            <div className="ta-rs-mem">
              <div className="ta-cap">{og.name} 成分股 <span className="mut">{og.n}／{og.total} 檔有基準日與迄日價格；族群不套成交值門檻</span></div>
              <div className="ta-hs"><SortTable className="ta-dt" cols={mcols} rows={og.members} rowKey={(x) => x.code} /></div>
            </div>
          ) : null}
          <div className="ta-rs-two">
            {[["最強", d.strong], ["最弱", d.weak]].map(([t, a]) => (
              <div key={t}>
                <div className="ta-cap">相對大盤{t} {a.length} 檔 <span className="mut">{M.uni}，日均成交值 ≥ 門檻</span></div>
                <div className="ta-hs"><SortTable className="ta-dt" cols={scols} rows={rk(a)} rowKey={(x) => x.code} /></div>
              </div>
            ))}
          </div>
          <div className="ta-notes ta-rs-foot">{M.note}資料到 {d.through}（收盤後每日上傳一次）。</div>
        </>
      ) : !rs.error ? <div className="ta-ph">讀取中…</div> : null}
    </div>
  );
}

// ───────── 趨勢樣板分頁（2026-11-17）：面板 tt（Skill tw_minervini／us_tt）＝每日多空樣板檔數占比折線＋今天的多空名單（/api/ta-rs op:'tt'）─────────
const TT_M = {
  tw: { uni: "上市＋上櫃普通股，近 20 日日均成交值 ≥ 5,000 萬元、上市滿 120 個交易日", rs: "RS＝近四季加權報酬在全部上市櫃普通股（滿 253 個交易日、不設成交值門檻）裡的百分位（1–99）" },
  us: { uni: "標普 500 現任成分股，近 20 日日均成交值 ≥ 80 百萬美元、上市滿 120 個交易日", rs: "RS＝近四季加權報酬在標普 500 內的百分位（1–99，與美股報告的全市場 RS 不同）；52 週高低用收盤價；歷史檔數用現任成分往回算" },
};
const TT_DEF = "多方樣板＝收盤在 50／150／200 日均線之上、50＞150＞200、200 日線上升、高於 52 週低點三成以上、距 52 週高點兩成五以內、RS ≥ 70，八條全部符合；空方樣板＝收盤在 50／150／200 日均線之下、50＜150＜200、200 日線下彎、離 52 週高點三成以上、距 52 週低點兩成五以內、RS ≤ 30，八條全部符合";
const isoD = (d) => (/^\d{8}$/.test(String(d)) ? d.slice(0, 4) + "-" + d.slice(4, 6) + "-" + d.slice(6) : String(d || "—"));
// 進出訊號（11-17，Skill tw_minervini.signals）：名單每檔 since／days（今天新進＝1）／chg（／trunc＝往回算到資料頭，days 只是下限）；exits_*＝今天跳出＋why（今天沒過的條件代號，U＝掉出母體）
const TT_WHY = {
  // 條件不過的字面（tw_minervini.COND／SCOND 的否定；兩條的只要破一條就不過）
  C1: "沒站上 150 或 200 日線", C2: "150 日線沒在 200 日線之上", C3: "200 日線不再上升", C4: "50 日線沒在 150 或 200 日線之上",
  C5: "沒站上 50 日線", C6: "離 52 週低不到三成", C7: "距 52 週高超過兩成五", C8: "RS 不足 70",
  S1: "站上 150 或 200 日線", S2: "150 日線沒在 200 日線之下", S3: "200 日線不再下彎", S4: "50 日線沒在 150 或 200 日線之下",
  S5: "沒跌破 50 日線", S6: "離 52 週高不到三成", S7: "距 52 週低超過兩成五", S8: "RS 高於 30", U: "掉出母體", X: "今天沒有收盤",
};
const ttNew = (x) => x.days === 1 && !x.trunc;
const ttDays = (x) => (!has(x.days) ? "" : ttNew(x) ? <span className="ta-tt-new">新進</span> : (x.trunc ? "≥" : "") + x.days);
const ttChg = (x) => (has(x.days) ? <span className={ud(x.chg)}>{pc1(x.chg)}</span> : "");   // 舊面板沒訊號欄位＝留空
function ttCols(onCode, exit) {
  const base = [
    { label: "代號", render: (x) => <button type="button" className="ta-link mono" title="看 K 線" onClick={(e) => { e.stopPropagation(); onCode(x.code); }}>{x.code}</button>, sort: (x) => x.code },
    { label: "名稱", render: (x) => x.name || "—", sort: (x) => x.name },
    { label: "族群", render: (x) => x.group || "—", sort: (x) => x.group },
    { label: "收盤", num: 1, render: (x) => fnum(x.close), sort: (x) => x.close },
  ];
  if (exit) return base.concat([
    { label: "符合天數", num: 1, render: (x) => (has(x.days) ? (x.trunc ? "≥" : "") + x.days : "—"), sort: (x) => x.days },   // 跳出的 days 算到前一天：1＝只符合一天，不標新進
    { label: "符合期間 %", num: 1, render: ttChg, sort: (x) => x.chg },
    { label: "跳出原因", render: (x) => (Array.isArray(x.why) ? x.why.map((c) => TT_WHY[c] || c).join("、") : "—"), sort: (x) => (Array.isArray(x.why) ? x.why.join() : null) },
  ]);
  return base.concat([
    { label: "距 52 週高", num: 1, render: (x) => pc1(x.dhi), sort: (x) => x.dhi },
    { label: "離 52 週低", num: 1, render: (x) => pc1(x.dlo), sort: (x) => x.dlo },
    { label: "RS", num: 1, render: (x) => (has(x.rs) ? x.rs : "—"), sort: (x) => x.rs },
    { label: "天數", num: 1, render: ttDays, sort: (x) => x.days },
    { label: "符合以來 %", num: 1, render: ttChg, sort: (x) => x.chg },
  ]);
}
// 折線：x＝日期、y＝檔數 ÷ 母體 %；滑過（手機按住拖）看當天多方／空方／母體幾檔
// 指數線（11-27）：history 的 ix＝當天加權指數／標普 500 收盤，右軸自己的刻度；沒有 ix（舊面板、null）那段不畫，全沒有就沒有右軸
const ixStep = (r) => { const p = 10 ** Math.floor(Math.log10(r)); return [1, 2, 2.5, 5, 10].map((m) => m * p).find((v) => v >= r); };
function TtChart({ hist, ixName }) {
  const [hi, setHi] = useState(null);
  const pts = hist.filter((h) => h && h.n > 0).map((h) => ({ d: String(h.d), nl: h.nl, ns: h.ns, n: h.n, pl: (h.nl / h.n) * 100, ps: (h.ns / h.n) * 100, ix: typeof h.ix === "number" && Number.isFinite(h.ix) && h.ix > 0 ? h.ix : null }));
  const N = pts.length;
  if (N < 2) return <div className="ta-nochart">歷史天數不足</div>;
  const ixv = pts.map((p) => p.ix).filter((v) => v !== null), hasIx = ixv.length > 0;
  const W = 1000, H = 260, L = 44, R = hasIx ? 58 : 12, T = 22, B = 24, pw = W - L - R, ph = H - T - B;
  const top = Math.max(5, Math.ceil(Math.max(...pts.map((p) => Math.max(p.pl, p.ps))) / 5) * 5);
  const X = (i) => L + (pw * i) / (N - 1), Y = (v) => T + ph - (v / top) * ph;
  const line = (k) => pts.map((p, i) => X(i).toFixed(1) + "," + Y(p[k]).toFixed(1)).join(" ");
  const step = top <= 20 ? 5 : 10, grid = [];
  for (let v = 0; v <= top; v += step) grid.push(v);
  let ixLo = 0, ixHi = 1, ixPath = "";
  const ixT = [], YI = (v) => T + ph - ((v - ixLo) / (ixHi - ixLo)) * ph;
  if (hasIx) {
    const lo = Math.min(...ixv), hi2 = Math.max(...ixv), st = ixStep(Math.max((hi2 - lo) / 4, hi2 * 1e-4));
    ixLo = Math.floor(lo / st) * st; ixHi = Math.max(Math.ceil(hi2 / st) * st, ixLo + st);
    for (let v = ixLo; v <= ixHi + st / 2; v += st) ixT.push(v);
    let pen = "M";   // 缺 ix 的日子斷開、不連過去
    pts.forEach((p, i) => { if (p.ix === null) { pen = "M"; return; } ixPath += pen + X(i).toFixed(1) + "," + YI(p.ix).toFixed(1); pen = "L"; });
  }
  const ticks = [];
  let lastX = -1e9;
  pts.forEach((p, i) => { if ((i === 0 || p.d.slice(0, 6) !== pts[i - 1].d.slice(0, 6)) && X(i) - lastX >= 70 && X(i) < W - R - 30) { ticks.push(i); lastX = X(i); } });
  const move = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (!r.width) return;
    setHi(Math.max(0, Math.min(N - 1, Math.round((((e.clientX - r.left) / r.width) * W - L) / pw * (N - 1)))));
  };
  const p = hi === null ? null : pts[hi];
  return (
    <div className="ta-tt-ch">
      <svg viewBox={`0 0 ${W} ${H}`} className="ta-tt-svg" role="img" aria-label="多方與空方樣板檔數占比" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHi(null)}>
        {grid.map((v) => <g key={v}><line className="grid" x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} /><text className="ax" x={L - 6} y={Y(v) + 4} textAnchor="end">{v}%</text></g>)}
        {ticks.map((i) => <text key={i} className="ax" x={X(i)} y={H - 6} textAnchor="middle">{pts[i].d.slice(0, 4) + "/" + pts[i].d.slice(4, 6)}</text>)}
        <polyline className="tt-l" points={line("pl")} fill="none" />
        <polyline className="tt-s" points={line("ps")} fill="none" />
        {hasIx ? <g>
          {ixT.map((v) => <text key={v} className="ax" x={W - R + 6} y={YI(v) + 4} textAnchor="start">{Math.round(v).toLocaleString("en-US")}</text>)}
          <path className="tt-ix" d={ixPath} fill="none" />
        </g> : null}
        <text className="tt-k tt-kl" x={L + 6} y={13}>多方樣板檔數占比 %</text>
        <text className="tt-k tt-ks" x={L + 150} y={13}>空方樣板檔數占比 %</text>
        {hasIx ? <text className="tt-k tt-kx" x={W - R} y={13} textAnchor="end">{ixName}（右軸）</text> : null}
        {p ? <g>
          <line className="tt-hl" x1={X(hi)} x2={X(hi)} y1={T} y2={T + ph} />
          <circle className="tt-dl" cx={X(hi)} cy={Y(p.pl)} r="4" /><circle className="tt-ds" cx={X(hi)} cy={Y(p.ps)} r="4" />
          {hasIx && p.ix !== null ? <circle className="tt-dx" cx={X(hi)} cy={YI(p.ix)} r="4" /> : null}
        </g> : null}
      </svg>
      {p ? (
        <div className={"ta-tt-tip" + (hi > N / 2 ? " l" : "")} style={hi > N / 2 ? { right: (100 - (X(hi) / W) * 100) + "%" } : { left: (X(hi) / W) * 100 + "%" }}>
          <b>{isoD(p.d)}</b><br /><span className="up">多方 {p.nl} 檔（{p.pl.toFixed(1)}%）</span><br /><span className="dn">空方 {p.ns} 檔（{p.ps.toFixed(1)}%）</span><br />母體 {p.n} 檔
          {hasIx ? <><br /><span className="tt-tx">{ixName} {p.ix === null ? "—" : p.ix.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span></> : null}
        </div>
      ) : null}
    </div>
  );
}
function TtView({ x, mk = "tw", onCode }) {
  const M = TT_M[mk] || TT_M.tw;
  const hist = Array.isArray(x.history) ? x.history : [];
  const last = hist.filter((h) => h && h.n > 0).pop() || {};
  const arr = (k) => (Array.isArray(x[k]) ? x[k].filter((r) => r && typeof r === "object") : []);
  const nf = (a) => a.filter(ttNew).concat(a.filter((r) => !ttNew(r)));   // 預設：新進排最前，其餘照原排序（RS）
  const long = nf(arr("long")), short = nf(arr("short")), exL = arr("exits_long"), exS = arr("exits_short");
  const sig = Array.isArray(x.exits_long) || Array.isArray(x.exits_short);   // 舊面板沒訊號欄位：不顯示新進／跳出
  const cols = useMemo(() => ttCols(onCode), [onCode]);
  const xcols = useMemo(() => ttCols(onCode, 1), [onCode]);
  const pct = (k) => (last.n > 0 ? "（" + ((k / last.n) * 100).toFixed(1) + "%）" : "");
  return (
    <div className="ta-tt">
      <div className="ta-rs-sum">
        <b>資料日 {isoD(x.day)}</b>
        <span className="sep">｜</span>母體 {has(last.n) ? last.n : "—"} 檔
        <span className="sep">｜</span>多方 <b className="up">{long.length} 檔{pct(long.length)}</b>
        <span className="sep">｜</span>空方 <b className="dn">{short.length} 檔{pct(short.length)}</b>
        {sig ? <>
          <span className="sep">｜</span>多方新進 {long.filter(ttNew).length}／跳出 {exL.length}
          <span className="sep">｜</span>空方新進 {short.filter(ttNew).length}／跳出 {exS.length}
        </> : null}
      </div>
      <TtChart hist={hist} ixName={mk === "us" ? "標普 500" : "加權指數"} />
      <div className="ta-rs-two">
        {[["多方樣板", long], ["空方樣板", short]].map(([t, a]) => (
          <div key={t}>
            <div className="ta-cap">{t} {a.length} 檔</div>
            {a.length ? <div className="ta-win10"><SortTable className="ta-dt" cols={cols} rows={a} rowKey={(r) => r.code} /></div> : <div className="ta-empty">今天沒有符合的個股</div>}
          </div>
        ))}
        {sig ? [["多方", exL], ["空方", exS]].map(([t, a]) => (
          <div key={"x" + t}>
            <div className="ta-cap">今日跳出・{t} {a.length} 檔</div>
            {a.length ? <div className="ta-win10"><SortTable className="ta-dt" cols={xcols} rows={a} rowKey={(r) => r.code} /></div> : <div className="ta-empty">今天沒有</div>}
          </div>
        )) : null}
      </div>
      <div className="ta-notes ta-rs-foot">資料到 {isoD(x.day)}（收盤後每日上傳一次）；母體＝{M.uni}；{TT_DEF}；{M.rs}。{sig ? "新進＝今天八條全部符合、前一個交易日沒有；跳出＝前一個交易日符合、今天不符合（原因＝今天沒過的條件）；天數＝連續符合的交易日數（≥＝往回算到資料起點）；符合以來 %／符合期間 %＝連續符合第一天收盤到今天收盤的還原報酬。" : ""}</div>
    </div>
  );
}

// ───────── 選擇權分頁（2026-11-23 Yoda 定案）：只做看漲買 Call／看跌買 Put、一次算一個（/api/ta-opt；數字全在 lib/ta-opt.js）─────────
// ⛔ 不放：賣出、價差、Covered Call、Roll、隱含波動率／Delta 等欄位（機率欄除外）、說明段落
const OPT_KEY = "yoda_ta_opt_sym";
const OPT_SUB_KEY = "yoda_ta_opt_sub";   // 選擇權子分頁（11-26）：calc＝原試算｜short＝作空試算（ShortView.jsx，Yoda 11-26 只對它放寬規則）
const OPT_SUBS = [["calc", "原試算"], ["short", "作空試算"]];
function readOptSub() { return lsGet(OPT_SUB_KEY) === "short" ? "short" : "calc"; }
function readOptSym() { return optSym(lsGet(OPT_KEY)) || "QQQ"; }
const usd0 = (v, sign) => (typeof v === "number" && Number.isFinite(v) ? (v < 0 ? "−" : sign && v > 0 ? "+" : "") + "$" + Math.round(Math.abs(v)).toLocaleString("en-US") : "—");
const cpName = (cp) => (cp === "C" ? "Call" : "Put");
function optionCols(cp) {
  return [
    { label: "選擇", render: (r) => "買 " + fnum(r.k) + " " + cpName(cp), sort: (r) => r.k },
    { label: "成本", num: 1, render: (r) => usd0(r.cost), sort: (r) => r.cost },
    { label: "看對時賺賠", num: 1, render: (r) => <span className={ud(r.pnl)}>{usd0(r.pnl, 1)}</span>, sort: (r) => r.pnl },
    { label: "報酬 %", num: 1, render: (r) => <span className={ud(r.ret)}>{pc1(r.ret)}</span>, sort: (r) => r.ret },
    { label: "市場估的賺錢機率（用隱含波動率估）", num: 1, render: (r) => (r.prob === null ? "—" : (r.prob * 100).toFixed(0) + "%"), sort: (r) => r.prob },
    { label: "最多虧", num: 1, render: (r) => usd0(r.cost), sort: (r) => r.cost },
    { label: "損益兩平", num: 1, render: (r) => fnum(r.be), sort: (r) => r.be },
  ];
}
function niceStep(span, n) { const s = span / n, p = Math.pow(10, Math.floor(Math.log10(s))); return [1, 2, 5, 10].map((m) => m * p).find((v) => v >= s) || p * 10; }
// 到期損益圖：橫軸到期價格（現價 ±40%）、縱軸賺賠；賺的那段紅、賠的那段綠；按住拖（或拉下面的拖拉條）移動價格點
function PayChart({ r, n, price, tgt, S, onS }) {
  const lo = price * 0.6, hi = price * 1.4;
  const f = (s) => optPnl(r.cp, r.k, r.ask, s, n);
  const xs = [lo, r.k, hi].filter((s) => s >= lo && s <= hi).sort((a, b) => a - b);
  const W = 1000, H = 260, L = 78, R = 14, T = 40, B = 26, pw = W - L - R, ph = H - T - B;
  let y0 = Math.min(0, ...xs.map(f)), y1 = Math.max(0, ...xs.map(f));
  if (y1 === y0) y1 = y0 + 1;
  const pad = (y1 - y0) * 0.08; y0 -= pad; y1 += pad;
  const X = (s) => L + ((s - lo) / (hi - lo)) * pw, Y = (v) => T + ((y1 - v) / (y1 - y0)) * ph;
  const ys = niceStep(y1 - y0, 5), xt = niceStep(hi - lo, 8), gy = [], gx = [];
  for (let v = Math.ceil(y0 / ys) * ys; v <= y1; v += ys) gy.push(v);
  for (let v = Math.ceil(lo / xt) * xt; v <= hi; v += xt) gx.push(v);
  const pts = xs.map((s) => X(s).toFixed(1) + "," + Y(f(s)).toFixed(1)).join(" ");
  const vx = [[price, "現價 " + fnum(price), "now"], [r.be, "損益兩平 " + fnum(r.be), "be"], [tgt, "目標價 " + fnum(tgt), "tg"]].filter(([s]) => Number.isFinite(s) && s >= lo && s <= hi);
  const hasS = Number.isFinite(S) && S >= lo && S <= hi, vS = hasS ? f(S) : null;
  const move = (e) => {
    if (e.type === "pointermove" && !e.buttons) return;
    const b = e.currentTarget.getBoundingClientRect();
    if (!b.width) return;
    const s = lo + ((((e.clientX - b.left) / b.width) * W - L) / pw) * (hi - lo);
    onS(Math.max(lo, Math.min(hi, s)).toFixed(2));
  };
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="ta-tt-svg ta-pay" role="img" aria-label="到期損益圖" onPointerDown={move} onPointerMove={move}>
      <defs>
        <clipPath id="ta-pay-up"><rect x={L} y={T} width={pw} height={Math.max(0, Y(0) - T)} /></clipPath>
        <clipPath id="ta-pay-dn"><rect x={L} y={Y(0)} width={pw} height={Math.max(0, T + ph - Y(0))} /></clipPath>
      </defs>
      {gy.map((v) => <g key={"y" + v}><line className="grid" x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} /><text className="ax" x={L - 6} y={Y(v) + 4} textAnchor="end">{usd0(v)}</text></g>)}
      {gx.map((v) => <text key={"x" + v} className="ax" x={X(v)} y={H - 7} textAnchor="middle">{fnum(v)}</text>)}
      <line className="zero" x1={L} x2={W - R} y1={Y(0)} y2={Y(0)} />
      {vx.map(([s, t, c], i) => <g key={c} data-vx={c}><line className={"vx " + c} x1={X(s)} x2={X(s)} y1={T} y2={T + ph} /><text className={"vxt " + c} x={X(s)} y={12 + i * 13} textAnchor="middle">{t}</text></g>)}
      <polyline className="pay-up" fill="none" clipPath="url(#ta-pay-up)" points={pts} />
      <polyline className="pay-dn" fill="none" clipPath="url(#ta-pay-dn)" points={pts} />
      {hasS ? <g data-vx="s"><line className="vx s" x1={X(S)} x2={X(S)} y1={T} y2={T + ph} /><circle className={"pay-pt " + (ud(vS) || "flat")} cx={X(S)} cy={Y(vS)} r="6" />
        <text className={"pay-ptt " + ud(vS)} x={X(S) + (X(S) > W - 160 ? -10 : 10)} y={Math.max(T + 12, Y(vS) - 10)} textAnchor={X(S) > W - 160 ? "end" : "start"}>{fnum(S)}：{usd0(vS, 1)}</text></g> : null}
    </svg>
  );
}
// 試算：點表格一列帶入；口數、到期價格（輸入框＋拖拉條）即時算
function OptTry({ r, price, tgt, n, setN, S, setS }) {
  const N = lots(n), lo = price * 0.6, hi = price * 1.4;
  const Sv = S === "" ? NaN : Math.max(0, Number(S));   // 打負數當 0（min=0 擋不住打字）
  const c = optCost(r.ask, N), v = Number.isFinite(Sv) ? optPnl(r.cp, r.k, r.ask, Sv, N) : null, mg = maxGain(r.cp, r.k, r.ask, N);
  return (
    <div className="ta-opt-try">
      <div className="ta-cap">試算</div>
      <div className="ta-rs-form">
        <label>買 <input type="number" className="ta-q ta-opt-n" min="1" step="1" value={n} onChange={(e) => setN(e.target.value)} onBlur={() => setN(String(N))} aria-label="口數" /> 口 {fnum(r.k)} {cpName(r.cp)}</label>
        <label>到期價格 <input type="number" className="ta-q ta-rs-num" step="any" value={S} onChange={(e) => setS(e.target.value)} /></label>
        <input type="range" className="ta-opt-rg" min={lo} max={hi} step={(hi - lo) / 800} value={Number.isFinite(Sv) ? Math.max(lo, Math.min(hi, Sv)) : price}
          onChange={(e) => setS(Number(e.target.value).toFixed(2))} aria-label="拖拉到期價格" />
      </div>
      <dl className="ta-opt-dl">
        <dt>到期在 {Number.isFinite(Sv) ? fnum(Sv) : "—"} 的賺賠</dt><dd className={"big " + ud(v)}>{usd0(v, 1)}<span className="sep">｜</span>{pc1(v === null ? null : retPct(v, c))}</dd>
        <dt>損益兩平</dt><dd>{fnum(r.be)}</dd>
        <dt>最多虧</dt><dd>{usd0(c)}</dd>
        <dt>最多賺</dt><dd>{mg === Infinity ? "無上限" : usd0(mg)}</dd>
      </dl>
      <PayChart r={r} n={N} price={price} tgt={tgt} S={Sv} onS={setS} />
    </div>
  );
}
// 看法＋表格＋試算；換商品＝整份重來（key），換到期日保留方向、目標價
function OptCalc({ x, exp, busy, onExp, onLv = null }) {
  const defT = (cp) => (x.price * (cp === "C" ? 1.05 : 0.95)).toFixed(2);
  const [cp, setCp] = useState("C");
  const [tg, setTg] = useState(() => defT("C"));
  const [sel, setSel] = useState(null);   // {e, cp, k}
  const [n, setN] = useState("1");
  const [S, setS] = useState("");
  const tgt = tg === "" ? NaN : Math.max(0, Number(tg));
  const days = Math.max(1, dte(x.expiry));   // 今天到期也照 1 天估機率（盤中還有幾小時，不當 0 直接判 0／1）
  const rows = useMemo(() => candidates(x.rows, cp, x.price, tgt, days), [x, cp, tgt, days]);
  const cols = useMemo(() => optionCols(cp), [cp]);
  const r = sel && sel.e === x.expiry && sel.cp === cp ? rows.find((y) => y.k === sel.k) || null : null;
  const pickDir = (v) => { setCp(v); setTg(defT(v)); setSel(null); };
  const pick = (y) => { setSel({ e: x.expiry, cp, k: y.k }); setS(Number.isFinite(tgt) ? tg : x.price.toFixed(2)); };
  // 選擇權價位（12-03）：目前帶入試算的那一檔回報給主頁，標的＝主圖時畫在 K 線上；沒選＝空的
  const lvKey = JSON.stringify(r ? [x.symbol, cp, r.k, r.be, x.expiry] : [x.symbol]);
  useEffect(() => {
    if (onLv) onLv({ src: "原試算", sym: x.symbol, desc: r ? "買 " + fnum(r.k) + " " + cpName(cp) + "（" + x.expiry + " 到期）" : "", items: r ? [{ kind: "k", p: r.k, pre: "" }, { kind: "be", p: r.be, pre: "" }] : [] });
  }, [lvKey]);   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <div className="ta-rs-form ta-opt-view">
        <b>你的看法</b>
        <label>方向 <select className="ta-q" value={cp} onChange={(e) => pickDir(e.target.value)}><option value="C">看漲</option><option value="P">看跌</option></select></label>
        <label>目標價 <input type="number" className="ta-q ta-rs-num" min="0" step="any" value={tg} onChange={(e) => setTg(e.target.value)} /></label>
        <label>到期日 <select className="ta-q" value={exp} onChange={(e) => onExp(e.target.value)}>{x.expiries.map((e) => <option key={e} value={e}>{e}（{dte(e) ? "剩 " + dte(e) + " 天" : "今天到期"}）</option>)}</select></label>
      </div>
      <div className="ta-cap">符合的選擇 <span className="mut">{x.expiry} 到期的{cp === "C" ? "買權" : "賣權"}，履約價在現價 ±25% 內、有買賣報價的 {rows.length} 檔；點一列帶入試算</span></div>
      <div className={busy ? "ta-opt-busy" : ""}>
        {rows.length ? <div className="ta-win10"><SortTable className="ta-dt ta-opt-tbl" cols={cols} rows={rows} rowKey={(y) => cp + y.k} init={[3, -1]}
          rowClass={(y) => (r && y.k === r.k ? "sel" : "")} onRow={pick} /></div> : <div className="ta-empty">資料不足：這個到期日沒有符合的報價</div>}
      </div>
      {r ? <OptTry r={r} price={x.price} tgt={tgt} n={n} setN={setN} S={S} setS={setS} /> : null}
    </>
  );
}
function OptView({ opt, run, onLv = null }) {
  const d = opt.data;
  const err = opt.error ? (String(opt.error).startsWith("資料不足") ? opt.error : "資料不足：" + opt.error) : "";
  return (
    <div className="ta-optv">
      <div className="ta-rs-form">
        <label>商品 <select className="ta-q" value={opt.sym} onChange={(e) => run(e.target.value, "")}>
          {OPT_GROUPS.map(([gn, a]) => <optgroup key={gn} label={gn}>{a.map(([s, nm]) => <option key={s} value={s}>{s}{nm ? "（" + nm + "）" : ""}</option>)}</optgroup>)}
        </select></label>
        {d ? <span>現價 <b className="mono">{fnum(d.price)}</b>{d.off ? <span className="mut">（非正規盤時段，用上一個正規盤收盤價，跟選擇權報價同一時間）</span> : null}</span> : null}
        {d ? <span className="mut">CBOE 延遲報價（約 15 分鐘）<span className="sep">｜</span>資料時間 {fmtTs(d.ts, "Asia/Taipei") || "—"}（台灣）</span> : null}
      </div>
      {err ? <div className="ta-err" role="alert"><span>{err}</span><button type="button" className="ta-btn" onClick={() => run(opt.sym, opt.exp)}>重試</button></div>
        : !d ? <div className="ta-ph">讀取中…</div>
        : <OptCalc key={d.symbol} x={d} exp={opt.exp || d.expiry} busy={!!opt.busy} onExp={(e) => run(opt.sym, e)} onLv={onLv} />}
    </div>
  );
}

// ───────── 主頁 ─────────
// 〔立刻更新〕（12-01 Yoda「一打開就要全部自動更新 還要新增一個[立刻更新]按鈕」）：每個分頁記上次抓好的時間；
// 開頁＝每個分頁第一次打開都向伺服器重抓；分頁從背景切回來（或切回某分頁）距上次 ≥ 15 分鐘＝自動重抓那一頁
const VIEWS = ["chart", "idx", "wave", "rs", "tt", "opt", "swing"];
const STALE_MS = 15 * 60 * 1000;
// 〔立刻更新〕與 15 分鐘自動重抓要跑的分頁：K 線永遠在（12-03），面板開著再加面板
// 手機單欄（整頁捲）＝ta.css 那條 @media 同一個條件
const narrow = () => { try { return window.matchMedia("(max-width:760px),(max-device-width:760px)").matches; } catch (er) { return false; } };
const rfViews = (v) => (v === "chart" || v === "an" || v === "smc" ? ["chart"] : ["chart", v]);   // 〔分析線圖〕〔SMC〕只用 K 線資料，跟著 K 線重算
// 毫秒 → 台灣時間「HH:MM」（不是今天就加「MM-DD」）
function hm(ms) {
  if (!(ms > 0)) return "";
  const f = (x) => new Date(x + 8 * 3600e3).toISOString();
  const a = f(ms), now = f(Date.now());
  return (a.slice(0, 10) === now.slice(0, 10) ? "" : a.slice(5, 10) + " ") + a.slice(11, 16);
}
async function post(url, body, token) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  let res;
  try { res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), cache: "no-store" }); }
  catch (e) { return { ok: false, reason: "network", error: "連線失敗，請再試一次" }; }
  try { return await res.json(); } catch (e) { return { ok: false, reason: "error", error: "伺服器回應無法解析（HTTP " + res.status + "）" }; }
}

export default function TaPage() {
  const [phase, setPhase] = useState("init");   // init | login | denied | app | error
  const [msg, setMsg] = useState("");
  const [owner, setOwner] = useState(false);
  const [quota, setQuota] = useState(null);
  const [wm, setWm] = useState("");
  const [q, setQ] = useState("");
  const [sym, setSym] = useState("");
  const [tf, setTf] = useState("D");
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);         // {reason, error}
  const [recent, setRecent] = useState([]);
  const [dd, setDd] = useState(null);           // 最近查過下拉：null＝收起；-1＝打開沒反白；0…＝↑↓反白第幾筆
  const [zh, setZh] = useState(null);           // 台股代號 → 中文名（下拉用）；null＝還沒拿到
  const zhAsk = useRef(false);
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const tok = useRef("");
  const cache = useRef(new Map());              // sym|tf → data（頁面記憶體）
  const seq = useRef(0);
  // 交易規則：draft＝面板上看到的（可能有打錯的格子）；applied＝實際套用（打錯的格子沿用上一個好的值）
  const [draft, setDraft] = useState(() => copyP(DEF_P));
  const [saved, setSaved] = useState([]);
  const [active, setActive] = useState(null);
  const [rulesReady, setRulesReady] = useState(false);
  const [nm, setNm] = useState("");
  const [rn, setRn] = useState(null);           // 改名中 {old, val}
  const [pmsg, setPmsg] = useState("");
  const good = useRef(DEF_P);
  const norm = useMemo(() => normParams(draft, good.current), [draft]);
  const applied = norm.p;
  const hasErr = Object.keys(norm.errors).length > 0;
  const maSet = maSetOf(applied);   // 短／中／長哪顆亮：由交易規則推（不是另存一份狀態）
  useEffect(() => { good.current = applied; }, [applied]);
  useEffect(() => {
    const r = readRules();
    good.current = r.cur;
    setDraft(copyP(r.cur)); setSaved(r.saved); setActive(r.active); setRulesReady(true);
  }, []);
  useEffect(() => {
    if (rulesReady) lsSet(RULES_KEY, JSON.stringify({ cur: applied, saved, active }));
  }, [rulesReady, applied, saved, active]);
  const dv = useMemo(() => {
    const x = data && data.tf === tf ? data : null;
    try { return withTrade(x, applied); } catch (e) { console.error("[ta] 進出場計算失敗", e); return x; }   // 在 Boundary 外面，丟例外會整頁崩
  }, [data, tf, applied]);
  const [side, setSide] = useState(readSide);
  const [view, setView] = useState(readView);   // chart＝K 線｜idx＝指數位階
  const pickView = (v) => { if (view === "rs" || view === "tt") lsSet(RSTT_KEY, view);   // 離開時也記（12-03 前的舊訪客只有 yoda_ta_view，載入直接開在 tt 也要記得）
    setView(v); lsSet(VIEW_KEY, v); if (v === "rs" || v === "tt") lsSet(RSTT_KEY, v); };
  const rsttOn = view === "rs" || view === "tt";
  const paneRef = useRef(null), bpRef = useRef(null), kregRef = useRef(null);
  // 12-03 審查：桌機開面板＝右欄上下兩格（.ta-sp：K 線區約 60%、面板自己捲），K 線一直看得到、不用自動捲；
  // 手機單欄整頁捲：面板頂端在畫面下方看不到才把面板頂端捲到畫面頂（下面還有規則面板，捲得到位，不受面板內容載入快慢影響）
  useEffect(() => {
    const el = bpRef.current;
    if (view === "chart" || !el || !narrow() || el.getBoundingClientRect().top < window.innerHeight - 80) return;
    el.scrollIntoView({ block: "start" });
  }, [view]);
  const [idx, setIdx] = useState(null);         // {date, html}｜{error}；整個分頁期間只抓一次（失敗的下次打開再抓）
  const [rs, setRs] = useState({});             // 區間強弱：市場 → {data（最後一次成功的結果）, error, busy, range}
  const [rsMkt, setRsMkt] = useState(readRsMkt); // tw｜us，記在 localStorage
  const pickRsMkt = (k) => { setRsMkt(k); lsSet(RS_MKT_KEY, k); };
  const rsSeq = useRef({});
  const rsBody = useRef({});                    // 市場 → 最後一次計算送的條件
  const [rks, setRks] = useState({});           // 分頁 → 第幾次〔立刻更新〕（子元件換 key 重抓）
  const [pid] = useState(() => String(Date.now()));   // 這次開頁的代號：子元件的分頁記憶體只認同一次開頁
  const rkOf = (v) => pid + "." + (rks[v] || 0);
  const [rfNote, setRfNote] = useState("");
  const [tt, setTt] = useState({});             // 趨勢樣板：市場 → {busy}｜{data}｜{error}；市場切換跟區間強弱共用 rsMkt
  const [opt, setOpt] = useState({});           // 選擇權：{sym, exp, busy, data（同商品換到期日時留著上一份）}｜{sym, exp, error}
  const optSeq = useRef(0);
  const [optSub, setOptSub] = useState(readOptSub);
  const pickOptSub = (k) => { setOptSub(k); lsSet(OPT_SUB_KEY, k); };
  const pickSide = (k) => { const v = nextSide(side, k); setSide(v); lsSet(SIDE_KEY, v); };
  const [mkOn, setMkOn] = useState(readMarks);
  const [srOn, setSrOn] = useState(readSr2);
  const pickMk = () => { if (lsGet(SR2_KEY) === null) lsSet(SR2_KEY, srOn ? "1" : "0"); setMkOn(!mkOn); lsSet(MARKS_KEY, mkOn ? "0" : "1"); };   // 先把沿用的撐壓開關存下來，切標記才不會牽動撐壓
  const pickSr = () => { setSrOn(!srOn); lsSet(SR2_KEY, srOn ? "0" : "1"); };
  const [srCat, setSrCat] = useState(readSrCat);
  const pickSrCat = (k) => { const v = srCat.includes(k) ? srCat.filter((x) => x !== k) : CAT_KEYS.filter((x) => x === k || srCat.includes(x)); setSrCat(v); lsSet(SRCAT_KEY, JSON.stringify(v)); };
  const [smcCat, setSmcCat] = useState(readSmcCat);
  const pickSmcCat = (k) => { const v = smcCat.includes(k) ? smcCat.filter((x) => x !== k) : SMC_KEYS.filter((x) => x === k || smcCat.includes(x)); setSmcCat(v); lsSet(SMCCAT_KEY, JSON.stringify(v)); };
  const [ksOn, setKsOn] = useState(readKs);
  const pickKs = () => { setKsOn(!ksOn); lsSet(KS_KEY, ksOn ? "0" : "1"); };
  const [kkOn, setKkOn] = useState(readKk);
  const pickKk = () => { setKkOn(!kkOn); lsSet(KK_KEY, kkOn ? "0" : "1"); };
  useEffect(dropOld4, []);
  const [crOn, setCrOn] = useState(readCr);
  const pickCr = () => { setCrOn(!crOn); lsSet(CR_KEY, crOn ? "0" : "1"); };
  const [subOn, setSubOn] = useState(() => lsGet(SUB_KEY) === "1");
  const [subK, setSubK] = useState(readSubK);
  const pickSubK = (k) => {   // 〔副圖▾〕單選：不開＝關（種類記著）；選了種類就是要看
    if (k === "off") { setSubOn(false); lsSet(SUB_KEY, "0"); return; }
    setSubK(k); lsSet(SUBK_KEY, k); setSubOn(true); lsSet(SUB_KEY, "1");
  };
  const [mnOpen, setMnOpen] = useState("");   // 工具列哪個下拉開著（lay｜sub｜""）
  const [ladOn, setLadOn] = useState(() => lsGet(LAD_KEY) === "1");
  const pickLad = () => { setLadOn(!ladOn); lsSet(LAD_KEY, ladOn ? "0" : "1"); };
  const [olOn, setOlOn] = useState(() => lsGet(OL_KEY) === "1");
  const pickOl = () => { setOlOn(!olOn); lsSet(OL_KEY, olOn ? "0" : "1"); };
  const [optLv, setOptLv] = useState(null);   // 選擇權面板目前的試算 {src, sym, desc, items:[{kind:k|be, p, pre}]}；面板關了留最後一次
  const [sws, setSws] = useState(null);       // 波段訊號逐日資料（/api/ta-swing op:series）：{busy}｜{data}｜{error}；整頁一份
  const [scOn, setScOn] = useState(null);   // 劇本：null｜"up" 空轉多｜"dn" 多轉空（不記 localStorage）
  const pickSc = (k) => { setScOn((x) => nextSc(x, k)); };
  const fsRef = useRef(null);
  const [fs, setFs] = useState(0);   // 0 關｜1 Fullscreen API｜2 CSS 鋪滿
  useEffect(() => {
    const sync = () => setFs(fsEl(document) ? 1 : 0);
    document.addEventListener("fullscreenchange", sync); document.addEventListener("webkitfullscreenchange", sync);
    return () => { document.removeEventListener("fullscreenchange", sync); document.removeEventListener("webkitfullscreenchange", sync); };
  }, []);
  useEffect(() => {   // CSS 退路：body 不捲、Esc 離開；離開還原
    if (fs !== 2) return undefined;
    const ov = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const esc = (e) => { if (e.key === "Escape") setFs(0); };
    document.addEventListener("keydown", esc);
    return () => { document.body.style.overflow = ov; document.removeEventListener("keydown", esc); };
  }, [fs]);
  const dvs = useMemo(() => sideTrade(dv, side), [dv, side]);
  const bkey = useMemo(() => [dvs, maSet], [dvs, maSet]);
  const an = useMemo(() => anOf(dv, applied), [dv, applied]);   // 〔分析線圖〕＋〔支撐壓力〕（12-04）
  const srRows = useMemo(() => pickLevels(an, srCat), [an, srCat]);
  const srTbl = useMemo(() => tableLevels(an, srCat), [an, srCat]);   // 圖下表＝面板關鍵價位：面板文字講到的價位一定列（D-44）；圖上照舊用 srRows
  const anSrc = useMemo(() => dataSrc(dv), [dv]);
  const smcD = useMemo(() => (view === "smc" ? smcOf(dv) : null), [view, dv]);   // 〔SMC〕面板開著才算、圖上才畫
  const smcX = useMemo(() => (smcD && smcD.ok ? { det: smcD.det, cats: smcCat, ext: smcD.ext } : null), [smcD, smcCat]);
  const srX = useMemo(() => (srOn && an && an.ok ? { rows: chartLv(srRows, mustRows(an)), tf: an.tf, t: an.t, px: an.px, cats: srCat } : null), [srOn, an, srRows, srCat]);   // Boundary 重試鍵：資料、交易參數、均線組、訊號篩選任一換了就重試
  const actB = BUILTINS.find((x) => BI + x.name === active);
  const actS = actB || saved.find((x) => x.name === active);
  const rstatus = actS ? (actB ? "內建・" : "") + actS.name + (sameP(actS.p, applied) ? "" : "（未存的修改）") : sameP(applied, DEF_P) ? "預設（站方現行規則）" : "自訂（未存）";
  const badName = (n) => (n.startsWith(BI) ? "「" + BI + "」開頭的名稱保留給內建策略" : "");
  const saveS = () => {
    const n = nm.trim().slice(0, NAME_MAX);
    if (!n) { setPmsg("先填策略名稱"); return; }
    if (badName(n)) { setPmsg(badName(n)); return; }
    if (hasErr) { setPmsg("有格子不合法，先改好再存"); return; }
    if (!saved.some((x) => x.name === n) && saved.length >= SAVED_MAX) { setPmsg("最多存 " + SAVED_MAX + " 組，先刪掉幾組"); return; }
    setSaved((a) => [{ name: n, p: copyP(applied) }, ...a.filter((x) => x.name !== n)]);
    setActive(n); setNm(""); setPmsg("已存成「" + n + "」");
  };
  const applyS = (x, bi) => { setDraft(copyP(x.p)); setActive((bi ? BI : "") + x.name); setRn(null); setPmsg("已套用" + (bi ? "內建" : "") + "「" + x.name + "」"); };
  const delS = (n) => { setSaved((a) => a.filter((x) => x.name !== n)); if (active === n) setActive(null); setPmsg("已刪除「" + n + "」"); };
  const renS = (old, val) => {
    const n = String(val || "").trim().slice(0, NAME_MAX);
    if (!n) { setPmsg("名稱不能空白"); return; }
    if (badName(n)) { setPmsg(badName(n)); return; }
    if (n !== old && saved.some((x) => x.name === n)) { setPmsg("已經有叫「" + n + "」的策略"); return; }
    setSaved((a) => a.map((x) => (x.name === old ? { ...x, name: n } : x)));
    if (active === old) setActive(n);
    setRn(null); setPmsg("已改名為「" + n + "」");
  };
  const resetS = () => { setDraft(copyP(DEF_P)); setActive(null); setRn(null); setPmsg("已還原預設"); };

  // 共用的閘門處理：票失效 → 登入；沒開通 → 未開通畫面
  const gate = useCallback((j) => {
    if (j.reason === "need-login") { if (lsGet(TOK_KEY) === tok.current) lsSet(TOK_KEY, null); tok.current = ""; setMsg("登入已過期，請重新登入。"); setPhase("login"); return true; }
    if (j.reason === "not-enabled") { setPhase("denied"); return true; }
    return false;
  }, []);

  // 查代號／指數位階／區間強弱：回 need-login 先換票重試一次（票可能剛過期、還在 7 天寬限內，或別的分頁已換了新票），換不到才交給閘門
  const call = useCallback(async (url, body) => {
    const j = await post(url, body, tok.current);
    if (j.reason !== "need-login") return j;
    tok.current = lsGet(TOK_KEY) || tok.current;
    const s = await post("/api/ta-live", { action: "status" }, tok.current);
    if (!s.ok) return s;   // need-login／not-enabled 走閘門；連線或伺服器錯誤只顯示錯誤、不清票
    if (typeof s.token === "string" && s.token) { tok.current = s.token; lsSet(TOK_KEY, s.token); if (s.wm) setWm(s.wm); }
    return post(url, body, tok.current);
  }, []);
  // 每個分頁各一個 call：記「抓取中幾支、上次抓好時間、上次失敗原因」（工具列〔立刻更新〕旁顯示、15 分鐘自動重抓用）
  const [nt, setNt] = useState({});
  const calls = useMemo(() => Object.fromEntries(VIEWS.map((v) => [v, async (url, body) => {
    setNt((a) => ({ ...a, [v]: { ...a[v], n: ((a[v] && a[v].n) || 0) + 1 } }));
    const j = await call(url, body);
    setNt((a) => { const x = a[v] || {}; return { ...a, [v]: { n: Math.max(0, (x.n || 1) - 1), at: j.ok ? Date.now() : x.at, err: j.ok ? "" : j.error || "讀取失敗" } }; });
    return j;
  }])), [call]);

  // 查一個週期：快取有就用；同一個 sym|tf 正在抓就共用那一次（共振的背景 1H／4H 跟使用者點週期不重複打）
  const fly = useRef(new Map());
  // mode：省略＝頁面記憶體有就用；"net"＝不用頁面記憶體（伺服器 15 分鐘快取照吃）；"fresh"＝〔立刻更新〕連伺服器快取也跳過（伺服器限同一檔 60 秒一次）
  // bg：共振的背景 1H／4H，不記進〔立刻更新〕旁的狀態字（背景失敗不顯示「更新失敗」、成功也不延後 15 分鐘自動重抓）
  const fetchTf = useCallback((s, t, mode, bg) => {
    const ck = s + "|" + t;
    if (!mode && cache.current.has(ck)) return Promise.resolve({ ok: true, data: cache.current.get(ck) });
    if (!fly.current.has(ck)) {
      fly.current.set(ck, (bg ? call : calls.chart)("/api/ta-live", { symbol: s, tf: t, ...(mode === "fresh" ? { fresh: true } : {}) }).then((j) => {
        fly.current.delete(ck);
        if (j.ok) cache.current.set(ck, j.data);
        return j;
      }));
    }
    return fly.current.get(ck);
  }, [calls, call]);
  // 換代號／週期：〔立刻更新〕旁上一檔的失敗原因、節流提示清掉（查詢本身的錯誤由主畫面錯誤區顯示）
  const clrChartSt = useCallback(() => { setRfNote(""); setNt((a) => (a.chart && a.chart.err ? { ...a, chart: { ...a.chart, err: "" } } : a)); }, []);

  const load = useCallback(async (s, t) => {
    s = String(s || "").trim().toUpperCase();
    if (!s) return;
    setSym(s); setTf(t); setErr(null); clrChartSt();
    try { history.replaceState(null, "", location.pathname + location.search + "#s=" + encodeURIComponent(s) + "&tf=" + t); } catch (e) {}
    const ck = s + "|" + t;
    if (cache.current.has(ck)) { ++seq.current; setBusy(false); setData(cache.current.get(ck)); return; }   // 遞增 seq：還在路上的舊查詢／〔立刻更新〕回來不能蓋掉這次選的
    const my = ++seq.current;
    setBusy(true);
    const j = await fetchTf(s, t);
    if (my !== seq.current) return;
    setBusy(false);
    if (j.quota) setQuota(j.quota);
    if (!j.ok) {
      if (gate(j)) return;
      if (j.reason === "daily-only" && t !== "D") { load(s, "D"); return; }   // 台指期／費半期只有日K、週K：選著 1H／4H 查就自動改日K
      clrChartSt(); setErr({ reason: j.reason, error: j.error || "讀取失敗" }); setData(null); return;
    }
    setData(j.data);
    const code = g(j.data, "symbol", "code") || s;
    const nx = cleanRecent([{ s: String(code), n: g(j.data, "symbol", "name") }, ...readRecent().filter((x) => x.s !== code && x.s !== s)]).slice(0, RECENT_MAX);
    lsSet(RECENT_KEY, JSON.stringify(nx)); setRecent(nx);
  }, [gate, fetchTf, clrChartSt]);

  // 共振閃爍：主圖查好（不在讀、沒錯）才在背景抓同一檔的 1H、4H；期交所只有日資料的不抓
  const [mtf, setMtf] = useState(null);         // {s, h1, h4}
  const [now, setNow] = useState(() => Date.now());
  const [gone, setGone] = useState([]);         // 使用者點掉的那幾次共振（sym|方向|1H 時間|4H 時間）
  useEffect(() => setGone(readGone()), []);
  useEffect(() => {
    if (phase !== "app" || !sym || !data || busy || err) return;
    const tfs = g(data, "symbol", "tfs");
    if (Array.isArray(tfs) && tfs.length && !MTF_TFS.every((k) => tfs.includes(k))) { setMtf(null); return; }
    let live = true;
    Promise.all(MTF_TFS.map((k) => fetchTf(sym, k, undefined, true))).then(([a, b]) => {
      if (!live) return;
      setNow(Date.now());
      setMtf(a.ok && b.ok ? { s: sym, h1: a.data, h4: b.data } : null);   // 背景抓失敗就不閃，不打斷畫面
    });
    return () => { live = false; };
  }, [phase, sym, data, busy, err, fetchTf]);
  useEffect(() => {   // 每分鐘看一次現在時間：過 8 小時自己停
    if (!mtf) return;
    const id = setInterval(() => setNow(Date.now()), 60e3);
    return () => clearInterval(id);
  }, [mtf]);
  const mtfRes = useMemo(() => {   // 面板規則一改就重算；只用定案 K（backtest 只吃前 bars_completed 根）
    if (!mtf || mtf.s !== sym || !g(mtf.h1, "history", "c") || !g(mtf.h4, "history", "c")) return null;
    try {
      return { r1: backtest(mtf.h1.history, mtf.h1.bars_completed, applied), r4: backtest(mtf.h4.history, mtf.h4.bars_completed, applied), tz: g(mtf.h1, "symbol", "timezone") || "Asia/Taipei", mkt: g(mtf.h1, "symbol", "market") };
    } catch (e) { console.error("[ta] 共振計算失敗", e); return null; }
  }, [mtf, sym, applied]);
  const bl0 = mtfRes ? mtfBlink(mtfRes.r1, mtfRes.r4, mtfRes.tz, side, now, mtfRes.mkt) : null;
  const blink = bl0 && !gone.includes(sym + "|" + bl0.key) ? bl0 : null;
  const dropBlink = () => {   // 點過 1H 或 4H 就停這一次；新的一次訊號（時間不同）會再閃
    if (!blink) return;
    const nx = [sym + "|" + blink.key, ...gone].slice(0, 50);
    setGone(nx); lsSet(GONE_KEY, JSON.stringify(nx));
  };

  const start = useCallback(async () => {
    const j = await post("/api/ta-live", { action: "status" }, tok.current);
    if (!j.ok) {
      if (gate(j)) return;
      setMsg(j.error || "讀取失敗"); setPhase("error"); return;
    }
    if (typeof j.token === "string" && j.token) { tok.current = j.token; lsSet(TOK_KEY, j.token); }   // 伺服器換發的長效票（只能用在 /ta）；密碼從不存
    setOwner(!!j.owner); setQuota(j.quota || null); setWm(j.wm || ""); setPhase("app");
    const h = readHash();
    if (h.s) load(h.s, TFS.some(([k]) => k === h.tf) ? h.tf : "D");
  }, [gate, load]);

  useEffect(() => {
    setRecent(readRecent());
    tok.current = lsGet(TOK_KEY) || "";
    if (!tok.current) { setPhase("login"); return; }
    start();   // 票過期也先問伺服器（過期 7 天內 status 會現查付費＋開通、換新票），不在這裡自己判過期
  }, [start]);

  useEffect(() => {   // 分頁開很久：切回來時票過半壽命就問一次 status 續票（失敗不打斷畫面，只有 need-login／not-enabled 走閘門）
    if (phase !== "app") return;
    const f = () => {
      if (document.visibilityState !== "visible" || !tok.current || !pastHalf(tok.current)) return;
      post("/api/ta-live", { action: "status" }, tok.current).then((j) => {
        if (j.ok && typeof j.token === "string" && j.token) { tok.current = j.token; lsSet(TOK_KEY, j.token); if (j.wm) setWm(j.wm); }
        else if (!j.ok) gate(j);
      });
    };
    document.addEventListener("visibilitychange", f);
    return () => document.removeEventListener("visibilitychange", f);
  }, [phase, gate]);

  useEffect(() => {   // 下拉與標題列的台股中文名：清單裡有台股才抓一次（查到新台股會進清單＝也會觸發）；失敗（沒登入、網路、Blob 沒資料）就只顯示代號，下次清單變了再試；不走 gate，不影響查圖
    if (phase !== "app" || zh || zhAsk.current || !recent.some((r) => /^\d/.test(r.s))) return;
    zhAsk.current = true;
    call("/api/ta-rs", { op: "names" }).then((j) => {
      if (j.ok && j.names && typeof j.names === "object") setZh(j.names); else zhAsk.current = false;
    });
  }, [phase, recent, zh, call]);

  useEffect(() => {   // 指數位階：第一次打開才抓（idx 故意不放進相依：拿到了就不再抓）
    if (phase !== "app" || view !== "idx" || (idx && !idx.error)) return;
    let live = true;
    setIdx(null);
    calls.idx("/api/ta-idx", {}).then((j) => {
      if (!live || gate(j)) return;
      setIdx(j.ok ? { date: j.date, html: j.html } : { error: j.error || "讀取失敗" });
    });
    return () => { live = false; };
  }, [phase, view, gate, calls]);

  const runRs = useCallback(async (mk, body) => {   // 區間強弱：每按一次「計算」打一次；每個市場只收自己最後一次的回應
    const my = (rsSeq.current[mk] = (rsSeq.current[mk] || 0) + 1);
    const up = (fn) => setRs((a) => ({ ...a, [mk]: fn(a[mk]) }));
    rsBody.current[mk] = body;   // 〔立刻更新〕用同一組起迄日／門檻重算
    up((o) => ({ ...(o || {}), busy: true, error: "" }));
    const j = await calls.rs("/api/ta-rs", { ...body, market: mk });
    if (my !== rsSeq.current[mk]) return;
    if (gate(j)) { setRs({}); return; }   // 登入過期：清掉 busy，重新登入後 !rs[市場] 會自動重算
    up((o) => (j.ok ? { data: j, busy: false, error: "" } : { ...(o || {}), busy: false, error: j.error || "讀取失敗", range: j.range }));
  }, [gate, calls]);
  useEffect(() => { if (phase === "app" && view === "rs" && !rs[rsMkt]) runRs(rsMkt, {}); }, [phase, view, rs, rsMkt, runRs]);   // 每個市場第一次打開＝近 1 月
  const rsCode = useCallback((c) => {   // 下方面板點代號：面板留著，捲回 K 線頂端（桌機捲右欄與 K 線區、手機單欄捲整頁）
    load(c, "D");
    const pane = paneRef.current;
    if (!pane) return;
    if (narrow()) pane.scrollIntoView({ block: "start" });
    else for (const x of [pane, kregRef.current]) if (x) x.scrollTo({ top: 0 });
  }, [load]);
  const ttSeq = useRef({});
  const loadTt = useCallback((mk) => {   // 趨勢樣板：每個市場只收自己最後一次的回應；已有資料時重抓失敗留舊表（原因顯示在〔立刻更新〕旁）
    const my = (ttSeq.current[mk] = (ttSeq.current[mk] || 0) + 1);
    setTt((a) => (a[mk] && a[mk].data ? a : { ...a, [mk]: { busy: true } }));
    calls.tt("/api/ta-rs", { op: "tt", market: mk }).then((j) => {
      if (my !== ttSeq.current[mk]) return;
      if (gate(j)) { setTt({}); return; }
      setTt((a) => ({ ...a, [mk]: j.ok ? { data: j } : a[mk] && a[mk].data ? a[mk] : { error: j.error || "讀取失敗" } }));
    });
  }, [gate, calls]);
  useEffect(() => { if (phase === "app" && view === "tt" && !tt[rsMkt]) loadTt(rsMkt); }, [phase, view, tt, rsMkt, loadTt]);   // 每個市場第一次打開抓一次（失敗按重試＝清掉該市場再抓）
  const runOpt = useCallback(async (s, e) => {   // 選擇權：只收最後一次的回應；商品選擇記在 localStorage
    const my = ++optSeq.current;
    lsSet(OPT_KEY, s);   // 記「最後一次用的」（含帶入主圖那次；12-03 審查：主圖不在清單時沿用的就是它）
    setOpt((o) => ({ sym: s, exp: e, busy: true, data: o.sym === s ? o.data : null }));
    const j = await calls.opt("/api/ta-opt", e ? { symbol: s, expiry: e } : { symbol: s });
    if (my !== optSeq.current) return;
    if (gate(j)) { setOpt({}); return; }   // 重新登入後 !opt.sym 會自動再抓
    setOpt(j.ok ? { sym: s, exp: j.expiry, data: j } : { sym: s, exp: e, error: j.error || "讀取失敗" });
  }, [gate, calls]);
  useEffect(() => { if (phase === "app" && view === "opt" && optSub === "calc" && !opt.sym) runOpt(readOptSym(), ""); }, [phase, view, optSub, opt.sym, runOpt]);
  // 選擇權商品預設跟主圖（12-03）：打開面板或切子分頁那一刻，主圖代號在該子分頁清單內就帶入；面板開著時主圖換檔不跟（不清掉選好的列）；不在清單內＝沿用記住的
  const optFromChart = (sub) => {
    const yk0 = String(g(dvs, "symbol", "yahoo") || "");
    if (sub === "short") { shortFromChart(yk0); return; }   // 作空試算：寫進它記住的標的，ShortView 掛載時就讀到（NQ=F → NQ）
    const s = optSym(yk0);
    if (s && s !== opt.sym) runOpt(s, "");
  };
  // ───── 疊在 K 線上（12-03 第二期）：副圖、波段訊號梯子、選擇權價位 ─────
  const yk = String(g(dvs, "symbol", "yahoo") || ""), dtf = dvs ? dvs.tf : tf;
  const usMk = US_IDX[yk] || null, ttMk = ttMkOf(yk), subTf = dtf === "D" || dtf === "W";
  // 審查 12-03：這檔／這個週期用不了就灰鈕＋鈕旁小字，不寫圖下說明；選的種類這檔不適用、另一種可用 → 改畫可用的（不寫回 localStorage）
  const subAv = [usMk ? "sw" : null, ttMk ? "tt" : null].filter(Boolean);
  const subEff = subTf ? (subAv.includes(subK) ? subK : subAv[0] || null) : null, ladCan = dtf === "D" && !!usMk;
  const ovWhy = !dvs ? "" : !subTf ? "1H／4H 沒有副圖" : !subEff ? "這檔沒有副圖（只大盤指數類）" : "";   // 12-03 梯子的原因改寫在〔圖層▾〕那一列
  const subCur = subOn && subEff ? subEff : "off";
  // 〔圖層▾〕五層：[key, 名稱, 開著, 切換, 用不了的原因, title, 小字]
  const layers = [
    ["mk", "標記", mkOn, pickMk, "", "缺口、島狀反轉", "缺口・島"],
    ["sr2", "支撐壓力", srOn, pickSr, an && !an.ok ? "K 線太少" : "", "依規則整理的支撐壓力，分五類，下面勾要看哪幾類", "", srRows.length > 0],   // 第 8 欄＝畫得出來（沒勾類別或這檔挑不出價位就不算進數字）
    ["kk", "關鍵K", kkOn, pickKk, dv && noVolume(dv) ? "這檔沒有成交量" : ""],   // 沒量＝KChart 的 kkAll 是 null，畫不出來，不算進數字
    ["ks", "止漲止跌", ksOn, pickKs, tf === "D" ? "" : "只在日K", tf === "D" ? KS_BTN : KS_ONLY_D],
    ["lad", "波段梯子", ladOn, pickLad, ladCan ? "" : dtf !== "D" ? "只在日K" : "只標美股指數（QQQ／SPY／NQ1!／^SOX）",
      ladCan ? "波段梯子：波段訊號底部 反彈→止跌→回升→翻多、頂部 轉弱確認→翻空，每段亮起的第一天標在 K 線上（美股大盤指數類）" : dtf !== "D" ? LAD_TF_TXT : "波段梯子只標美股大盤指數類"],
    ["ol", "選擇權價位", olOn, pickOl, "", "選擇權面板目前的試算（標的＝主圖）：履約價、損益兩平畫成水平線"],
  ];
  const layN = layers.filter((x) => x[2] && !x[4] && x[7] !== false).length;
  const loadSw = useCallback(() => {
    setSws((o) => (o && o.data ? o : { busy: true }));
    calls.swing("/api/ta-swing", { op: "series" }).then((j) => {
      if (gate(j)) { setSws(null); return; }
      setSws((o) => (j.ok ? { data: j } : o && o.data ? o : { error: j.error || "讀取失敗" }));
    });
  }, [gate, calls]);
  const needSw = phase === "app" && ((subOn && subEff === "sw") || (ladOn && ladCan));
  useEffect(() => { if (needSw && !sws) loadSw(); }, [needSw, sws, loadSw]);
  useEffect(() => { if (phase === "app" && subOn && subEff === "tt" && !tt[ttMk]) loadTt(ttMk); }, [phase, subOn, subEff, ttMk, tt, loadTt]);
  const ov = useMemo(() => {
    const foot = [], lt = (x) => (x && x.error ? x.error : "讀取中…");
    let sub = null, lad = null, ol = null;
    if (subOn && dvs && subEff === "sw") {
      if (sws && sws.data) sub = { kind: "sw", mk: usMk, data: sws.data };
      else foot.push("副圖・波段訊號分數：" + lt(sws));
    } else if (subOn && dvs && subEff === "tt") {
      if (tt[ttMk] && tt[ttMk].data) sub = { kind: "tt", mk: ttMk, data: tt[ttMk].data };
      else foot.push("副圖・趨勢樣板占比：" + lt(tt[ttMk]));
    }
    if (ladOn && dvs && ladCan) {
      if (sws && sws.data) lad = sws.data;
      else foot.push("波段梯子：" + lt(sws));
    }
    if (olOn && dvs) {
      if (!optLv) foot.push("選擇權價位：選擇權面板還沒有試算（原試算點表格一列帶入，或作空試算算出結構）");
      else if (!optLv.sym) foot.push("選擇權價位：作空試算的標的是 " + (optLv.name || "—") + "，主圖不支援這個指數，看不到價位線");
      else if (optLv.sym !== yk) foot.push("選擇權價位：目前的試算標的是 " + (optLv.name || optLv.sym) + "（" + optLv.src + "），跟主圖不同，沒畫");
      else if (!optLv.items.length) foot.push("選擇權價位：" + (optLv.src === "作空試算" ? "作空試算的結構還算不出來（見面板上的錯誤）" : "原試算還沒選履約價（點表格一列帶入）"));
      else {
        const rows = optLv.items.map((it) => [it.pre + (it.kind === "k" ? "履約價" : "損益兩平"), fpx(it.p)]);
        const info = { title: "選擇權價位・" + optLv.src, sub: optLv.desc, cls: "ol", rows: [...rows, ["說明", "跟著選擇權面板的試算即時改；CBOE 延遲報價" + (optLv.note ? "；" + optLv.note : "")]] };
        ol = optLv.items.map((it) => ({ p: it.p, kind: it.kind, col: OL_COL[it.kind], dash: it.kind === "k" ? "6 4" : "2 3", t: it.pre + (it.kind === "k" ? "履約 " : "兩平 ") + fpx(it.p), info }));
      }
    }
    return { sub, lad, ol, foot: foot.length ? foot : null };
  }, [subOn, subEff, usMk, ttMk, sws, tt, ladOn, ladCan, olOn, optLv, yk, !!dvs]);   // eslint-disable-line react-hooks/exhaustive-deps
  // 重抓目前分頁：force＝〔立刻更新〕（K 線跳過伺服器 15 分鐘快取）；自動（15 分鐘）不帶 force
  const refresh = (v, force) => {
    const bump = () => setRks((a) => ({ ...a, [v]: (a[v] || 0) + 1 }));
    setRfNote("");
    if (v === "chart") {
      if (!sym) return;
      const s = sym, t = tf, my = ++seq.current;
      setBusy(true);
      fetchTf(s, t, force ? "fresh" : "net").then((j) => {
        if (my !== seq.current) return;
        setBusy(false);
        if (j.quota) setQuota(j.quota);
        if (!j.ok) { gate(j); return; }   // 失敗：舊圖留著，原因顯示在〔立刻更新〕旁
        for (const k of [...cache.current.keys()]) if (k !== s + "|" + t) cache.current.delete(k);   // 其他週期／代號下次點到再抓新的
        setErr(null); setData(j.data);
        if (force && sws && sws.data) loadSw();   // 疊在 K 線上的波段訊號資料一起更新（抓不到留舊的）
        if (force && j.cached) setRfNote(j.stale ? "行情來源沒回應，這次沿用上一次抓的" : "同一檔 60 秒內只重抓一次，這次沿用剛抓的");
      });
    } else if (v === "idx") calls.idx("/api/ta-idx", {}).then((j) => { if (!gate(j) && j.ok) setIdx({ date: j.date, html: j.html }); });   // 抓到才換：失敗留舊內容
    else if (v === "rs") { if (rs[rsMkt]) runRs(rsMkt, rsBody.current[rsMkt] || {}); }
    else if (v === "tt") loadTt(rsMkt);
    else if (v === "opt" && optSub !== "short") { if (opt.sym) runOpt(opt.sym, opt.exp || ""); }
    else bump();   // 波浪／波段訊號／作空試算：子元件換 key 重掛＝重抓
  };
  const rfRef = useRef(refresh); rfRef.current = refresh;
  const ntRef = useRef(nt); ntRef.current = nt;
  useEffect(() => {   // 切到這個分頁、或從背景切回來：上次抓好超過 15 分鐘就自動重抓（還沒抓過的由各分頁自己的「第一次打開」去抓）；12-03 起 K 線永遠在＝面板開著也檢查 K 線
    if (phase !== "app") return undefined;
    const f = () => {
      for (const v of rfViews(view)) {
        const x = ntRef.current[v];
        if (document.visibilityState === "visible" && x && x.at && !x.n && Date.now() - x.at >= STALE_MS) rfRef.current(v, false);
      }
    };
    f();
    document.addEventListener("visibilitychange", f);
    return () => document.removeEventListener("visibilitychange", f);
  }, [phase, view]);
  // 狀態字以 K 線（一直看得到）為主；面板開著（非全螢幕）時面板的更新中／失敗也寫，標明「面板」
  const nc = nt.chart || {}, nv = view === "chart" || fs ? {} : nt[view] || {};
  const ns = { n: (nc.n || 0) + (nv.n || 0), err: nc.err || "", at: nc.at };
  const pErr = !nc.err && nv.err ? nv.err : "";
  const rfSt = ns.n ? "更新中…" : ns.err ? "更新失敗：" + ns.err : pErr ? "面板更新失敗：" + pErr : ns.at ? "已更新 " + hm(ns.at) + (rfNote ? "（" + rfNote + "）" : "") : nv.at ? "面板已更新 " + hm(nv.at) : "";   // 單行截斷、完整字放 title（12-05）
  const rfBtn = (
    <div className="ta-rf">
      <button type="button" className="ta-tab ta-rfbtn" data-rf="" aria-label="立刻更新 K 線與目前面板的資料" title="重抓 K 線與目前面板的資料"
        disabled={!!ns.n || (view === "chart" && !sym)} onClick={() => { for (const v of rfViews(view)) refresh(v, true); }}>⟳ 立刻更新</button>
      <span className={"ta-rfst" + ((ns.err || pErr) && !ns.n ? " warn" : "")} role="status" aria-live="polite" title={rfSt || undefined}>{rfSt}</span>
    </div>
  );
  const mktSeg = (
    <div className="ta-seg ta-rs-mkt" role="group" aria-label="市場">
      {RS_MKTS.map(([k, nm]) => <button key={k} type="button" aria-pressed={rsMkt === k} className={"ta-tab" + (rsMkt === k ? " on" : "")} onClick={() => pickRsMkt(k)}>{nm}</button>)}
    </div>
  );

  const login = async (e) => {
    e.preventDefault();
    if (loginBusy) return;
    setLoginBusy(true); setMsg("");
    const j = await post("/api/member-login", { email: email.trim(), password: pw });
    setLoginBusy(false);
    if (j && j.allow && j.token) {
      tok.current = j.token; lsSet(TOK_KEY, j.token); setPw("");
      start();
    } else setMsg((j && j.error) || "登入失敗，請確認 email 與密碼");
  };
  const logout = () => { lsSet(TOK_KEY, null); tok.current = ""; cache.current.clear(); fly.current.clear(); setMtf(null); setData(null); setSym(""); setMsg(""); setPhase("login"); };
  const submit = (e) => { e.preventDefault(); const s = q.trim(); if (s) { setDd(null); load(s, tf); setQ(""); } };
  const pickRecent = (s) => { setDd(null); load(s, tf); };
  const ddKey = (e) => {   // 只有輸入框空著（下拉打開）時 ↑↓Enter 才管清單；打了字 Enter 照舊查打的代號
    if (e.key === "Escape") { setDd(null); return; }
    if (q || !recent.length || !["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) return;
    const n = recent.length, x = dd === null ? -1 : dd;
    if (e.key === "Enter") { if (x >= 0) { e.preventDefault(); pickRecent(recent[x].s); } return; }
    e.preventDefault(); setDd(e.key === "ArrowDown" ? (x + 1) % n : x <= 0 ? n - 1 : x - 1);
  };

  // ───── 閘門畫面 ─────
  if (phase === "init") return <main className="ta-root"><div className="ta-gate"><p>讀取中…</p></div></main>;
  if (phase === "login") {
    return (
      <main className="ta-root">
        <form className="ta-gate ta-login" onSubmit={login}>
          <h1>會員技術分析</h1>
          <p>請用會員帳號登入。此功能需另外開通。</p>
          <input type="email" className="ta-q" placeholder="會員 email" aria-label="會員 email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <input type="password" className="ta-q" placeholder="密碼" aria-label="密碼" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required />
          <button type="submit" className="ta-btn ta-go" disabled={loginBusy}>{loginBusy ? "登入中…" : "登入"}</button>
          {msg ? <p className="ta-msg">{msg}</p> : null}
        </form>
      </main>
    );
  }
  if (phase === "denied" || phase === "error") {
    return (
      <main className="ta-root">
        <div className="ta-gate">
          <h1>{phase === "denied" ? "技術分析未開通" : "暫時讀不到資料"}</h1>
          <p>{phase === "denied" ? "這個會員帳號還沒有開通技術分析。需要使用請洽站方。" : msg}</p>
          {phase === "error" ? <button type="button" className="ta-btn ta-go" onClick={() => { setPhase("init"); start(); }}>重試</button> : null}
          <button type="button" className="ta-btn" onClick={logout}>換一個帳號登入</button>
        </div>
      </main>
    );
  }

  const d = dvs;
  const { lastB, chg, unfB, symInfo } = headInfo(d);
  const fsBtn = (
    <button type="button" aria-pressed={!!fs} className={"ta-tab ta-fsbtn" + (fs ? " on" : "")} aria-label="全螢幕" title={fs ? "離開全螢幕（Esc）" : "全螢幕"}
      onClick={() => toggleFs(fsRef.current, fs, setFs)} data-fs="">{fs ? "⛶ 離開" : "⛶ 全螢幕"}</button>
  );

  return (
    <main className="ta-root ta-app">
      <div className="ta-wm" aria-hidden="true">{Array.from({ length: 36 }, (_, i) => <span key={i}>{wm || "會員專屬"}</span>)}</div>
      <header className="ta-head">
        <div className="ta-hrow">
          <span className="ta-badge">會員專屬</span>
          <h1 className="ta-h1">技術分析<span className="sep">｜</span><span className="ta-sub2">台股上市櫃・美股・ETF・美國期貨・台指期・加權指數・費半，1H／4H／日K／週K</span></h1>
        </div>
      </header>

      <div className="ta-split">
        {/* ── 左 1/4：輸入（點一下下拉最近查過）＋額度 ── */}
        <aside className="ta-left" aria-label="查詢">
          <form className="ta-ltools" onSubmit={submit}>
            <label className="ta-lab" htmlFor="ta-in">輸入代號</label>
            <div className="ta-inrow">
              <input id="ta-in" type="search" className="ta-q" placeholder="2330、台灣加權指數、NVDA、NQ1!、台指期" value={q}
                onChange={(e) => setQ(e.target.value)} autoComplete="off" spellCheck={false} enterKeyHint="search"
                role="combobox" aria-expanded={dd !== null && !q && recent.length > 0} aria-controls="ta-dd"
                aria-activedescendant={dd !== null && dd >= 0 && !q && dd < recent.length ? "ta-dd-" + dd : undefined}
                onFocus={() => setDd(-1)} onClick={() => setDd((x) => (x === null ? -1 : x))} onBlur={() => setDd(null)} onKeyDown={ddKey} />
              <button type="submit" className="ta-btn ta-go" disabled={busy || !q.trim()}>查</button>
              {dd !== null && !q && recent.length ? <RecentDrop items={recent} hi={dd} cur={symInfo.code || sym} onPick={pickRecent} zh={zh}
                onClear={() => { lsSet(RECENT_KEY, null); setRecent([]); setDd(null); }} /> : null}
            </div>
          </form>
          <div className="ta-quota" data-left={quota && !quota.unlimited ? quota.left : ""}>
            <button type="button" className="ta-link ta-out" onClick={logout}>登出</button>
            {owner || (quota && quota.unlimited) ? <>站長：不限檔數</> : quota ? (
              <>今日已查 <b>{quota.used}</b>／{quota.max} 檔，剩 <b className={quota.left ? "" : "warn"}>{quota.left}</b> 檔
                <div className="mut">同一檔換週期、均線組不另計；台灣時間 0 點重算</div></>
            ) : "—"}
          </div>
        </aside>

        <RulePanel draft={draft} set={setDraft} errors={norm.errors} status={rstatus} saved={saved} active={active}
          nm={nm} setNm={setNm} rn={rn} setRn={setRn} msg={pmsg} onSave={saveS} onApply={applyS} onDel={delS} onRen={renS} onReset={resetS}
          noVol={noVolume(dv)} />

        {/* ── 右 3/4：週期＋均線組＋圖＋表 ── */}
        <div ref={fsRef} className={"ta-right" + (fs ? " ta-fs" : "") + (fs === 2 ? " ta-fsfb" : "")}>
          {fs ? <div className="ta-wm" aria-hidden="true">{Array.from({ length: 36 }, (_, i) => <span key={i}>{wm || "會員專屬"}</span>)}</div> : null}
          <div className="ta-tabs" data-view={view}>
            <TfTabs tf={tf} tfs={symInfo.tfs} blink={blink} onPick={(k) => { if (MTF_TFS.includes(k)) dropBlink(); if (sym) load(sym, k); else setTf(k); }} />
            <div className="ta-seg" role="group" aria-label="均線組">
              <span className="ta-seglab">均線</span>
              {MA_SETS.map(([k, nm]) => (
                <button key={k} type="button" aria-pressed={maSet === k} className={"ta-tab" + (maSet === k ? " on" : "")}
                  onClick={() => setDraft((x) => pickMaSet(x, k))} title={MA_NM[k]}>{nm}</button>
              ))}
            </div>
            <div className="ta-seg" role="group" aria-label="顯示">
              <span className="ta-seglab">顯示</span>
              {SIDES.map(([k, nm, , full]) => (
                <button key={k} type="button" aria-pressed={side === k} className={"ta-tab" + (side === k ? " on" : "")} onClick={() => pickSide(k)} data-side={k} aria-label={full}>{nm}</button>
              ))}
            </div>
            <span className="ta-vsep" aria-hidden="true" />
            {/* 12-03 demo ta_圖層選單_demo.html：五顆圖上開關收進〔圖層▾〕（各自的 localStorage key、行為不變），數字＝目前真的畫得出來又開著的層數 */}
            <TbMenu k="lay" open={mnOpen} setOpen={setMnOpen} label="圖層" n={layN} has={layN > 0} aria="圖層">
              {layers.map(([k, nm, on, pick, why, title, sub]) => [<MnRow key={k} on={on} why={why} onPick={pick} nm={nm} sub={sub} title={title} data={{ "data-lay": k }} />,
                // 五類：支撐壓力關著（或這檔用不了）就跟其他層一樣灰掉、寫原因
                ...(k === "sr2" ? CATS.map(([ck, cn]) => <MnRow key={ck} cls="ta-mnsub" on={srCat.includes(ck)} why={why || (!on ? "支撐壓力關著" : "")} onPick={() => pickSrCat(ck)} nm={cn} data={{ "data-srcat": ck, "aria-label": "支撐壓力：" + cn }} />) : [])])}
            </TbMenu>
            <div className="ta-seg" role="group" aria-label="劇本與推演">
              <ScBtns sc={scOn} tf={tf} onPick={pickSc} />
              <span className="ta-vsep" aria-hidden="true" />
              <button type="button" aria-pressed={crOn} className={"ta-tab" + (crOn ? " on" : "")} onClick={pickCr} data-cr>抵扣價推演</button>
            </div>
            <span className="ta-br" aria-hidden="true" />
            {/* 第 2 行：副圖（一次一種，單選）｜面板｜立刻更新；副圖整顆用不了的原因寫鈕旁 */}
            <TbMenu k="sub" open={mnOpen} setOpen={setMnOpen} label={"副圖" + (subCur === "sw" ? "：波段分數" : subCur === "tt" ? "：樣板占比" : "")} aria="副圖"
              role="radiogroup" dis={!subEff} has={subCur !== "off"} title={subEff ? "副圖：成交量下方加一塊，跟 K 線同一條時間軸" : !subTf ? SUB_TF_TXT : "副圖只適用加權指數、台指期與美股大盤指數類"}>
              {[["off", "不開", ""], ["sw", "波段分數", usMk ? "" : "只美股指數"], ["tt", "樣板占比", ttMk ? "" : "這檔沒有"]].map(([k, nm, why]) => (
                <MnRow key={k} type="radio" name="ta-subk" on={subCur === k} why={why} onPick={() => pickSubK(k)} nm={nm} data={{ "data-subk": k }} />))}
            </TbMenu>
            {ovWhy ? <span className="ta-ovwhy" data-ovwhy="">{ovWhy}</span> : null}
            <span className="ta-vsep" aria-hidden="true" />
            <div className="ta-seg ta-vseg">
              <span className="ta-seglab" aria-hidden="true">面板</span>
              <button type="button" aria-pressed={view === "an"} className={"ta-tab" + (view === "an" ? " on" : "")}
                onClick={() => pickView(view === "an" ? "chart" : "an")} data-an="">分析線圖</button>
              <button type="button" aria-pressed={view === "smc"} className={"ta-tab" + (view === "smc" ? " on" : "")}
                onClick={() => pickView(view === "smc" ? "chart" : "smc")} data-smcbtn="">SMC</button>
              <button type="button" aria-pressed={view === "idx"} className={"ta-tab" + (view === "idx" ? " on" : "")}
                onClick={() => pickView(view === "idx" ? "chart" : "idx")}>指數位階</button>
              <button type="button" aria-pressed={view === "wave"} className={"ta-tab" + (view === "wave" ? " on" : "")}
                onClick={() => pickView(view === "wave" ? "chart" : "wave")}>波浪</button>
              <button type="button" aria-pressed={rsttOn} className={"ta-tab" + (rsttOn ? " on" : "")}
                onClick={() => pickView(rsttOn ? "chart" : readRstt())} data-rstt="">強弱名單</button>
              <button type="button" aria-pressed={view === "opt"} className={"ta-tab" + (view === "opt" ? " on" : "")}
                onClick={() => { if (view !== "opt") optFromChart(optSub); pickView(view === "opt" ? "chart" : "opt"); }}>選擇權</button>
              <button type="button" aria-pressed={view === "swing"} className={"ta-tab" + (view === "swing" ? " on" : "")}
                onClick={() => pickView(view === "swing" ? "chart" : "swing")}>波段訊號</button>
            </div>
            {rfBtn}
            {busy ? <span className="ta-kbd">計算中…</span> : null}
          </div>
          {/* 全螢幕中圖沒畫出來：離開鈕照樣看得到（CSS 退路沒有 Esc 的手機才不會卡住） */}
          {fs && !d ? <div className="ta-sctabs">{fsBtn}</div> : null}
          <div className={"ta-pane" + (view !== "chart" && !fs ? " ta-sp" : "")} ref={paneRef}>
            <div className="ta-kreg" ref={kregRef}>
            {err ? (
              <div className={"ta-err r-" + err.reason}>
                <span>{err.reason === "quota-exceeded" ? "額度用完：" : err.reason === "symbol-not-found" ? "查無資料：" : err.reason === "upstream" ? "行情暫時抓不到：" : ""}{err.error}</span>
                {err.reason === "upstream" || err.reason === "network" || err.reason === "error" ? <button type="button" className="ta-btn" onClick={() => load(sym, tf)}>重試</button> : null}
              </div>
            ) : null}
            {!d && !err ? <div className="ta-ph">{busy ? "計算中…（第一次查一檔約需幾秒）" : "從左邊輸入代號開始。"}</div> : null}
            {d ? (
              <Boundary reset={bkey}>
              <div className="ta-one" data-sym={symInfo.yahoo}>
                <div className="ta-ch">
                  <h2><span className="mono">{symInfo.code || sym}</span>{titleName(symInfo, symInfo.code || sym, zh)}</h2>
                  <span className="ta-px mono">{fnum(lastB && lastB.c)} <span className={ud(chg)}>{fpct(chg)}</span></span>
                  <span className="ta-chip asof">{TF_ZH[d.tf]}・最後定案 {d.asof || "—"}</span>
                  {d.fetched_at > 0 ? <span className="ta-chip" data-k="fetched" title="計算引擎向行情來源抓資料的時間（台灣時間）；盤中最多每 15 分鐘抓一次">{hm(d.fetched_at * 1000)} 抓取</span> : null}
                  {unfB ? <span className="ta-chip warn" data-unf="">{String(d.unfinished_label || "盤中未定").split("（")[0]} {fnum(unfB.c)}{String(d.unfinished_label || "").includes("（") ? "（" + d.unfinished_label.split("（").slice(1).join("（") : ""}</span> : null}
                  <span className="ta-chip" data-mkt={symInfo.market || ""}>{mktBadge(symInfo)}</span>
                  {symInfo.market === "fut" && typeof symInfo.contract === "string" && symInfo.contract ? <span className="ta-chip" title="連續月目前接的合約">連續月・{symInfo.contract}</span> : null}
                  {typeof symInfo.session === "string" && symInfo.session ? <span className="ta-chip" data-k="session">{symInfo.session}</span> : null}
                </div>
                <FutInfo s={symInfo} onPick={(c) => load(c, "D")} />
                {g(d, "signals", "badges") ? (
                  <div className="ta-bds full">
                    <span className="ta-bd"><i>量</i>{d.signals.badges.vol || "—"}</span>
                    <span className="ta-bd"><i>缺</i>{d.signals.badges.gap || "—"}{d.signals.badges.gap_type === "島" ? "｜島" : ""}</span>
                    <span className="ta-bd"><i>排</i>{String(d.signals.badges.ma || "—").split("・").map((x, i) => (
                      <span key={i} className={/多/.test(x) ? "up" : /空/.test(x) ? "dn" : ""}>{i ? "・" : ""}{x}</span>))}</span>
                    <span className="ta-bd"><i>撐壓</i>{d.signals.badges.sr || "—"}</span>
                  </div>
                ) : null}
                <BadBanner d={d} />
                <Boundary reset={bkey}><ChartArea key={(symInfo.yahoo || sym) + "|" + d.tf} d={d} p={applied} mkOn={mkOn} sr={srX} kkOn={kkOn} ksOn={ksOn} blk={view === "chart"} sc={SC_TFS.includes(d.tf) ? scOn : null} crOn={crOn}
                  smc={smcX} sub={ov.sub} lad={ov.lad} ol={ov.ol} ovFoot={ov.foot} fsBtn={fsBtn} fs={!!fs} /></Boundary>
                <Boundary reset={bkey}><Legend d={d} p={applied} /></Boundary>
                {(d.notes || []).length ? <div className="ta-notes">資料註記：{d.notes.join("；")}</div> : null}
                <Boundary reset={bkey}><SrLevels an={an} rows={srTbl} cats={srCat} /></Boundary>
              </div>
              </Boundary>
            ) : null}
            </div>
            <div className="ta-bw">
            {/* 12-03：六顆分頁鈕＝圖下面板（K 線不卸載、不重抓）；位置在 K 線區塊外面，換商品／週期面板不重載 */}
            {view === "an" ? (
              <div className="ta-bpane" ref={bpRef} data-view={view}>
                <Boundary reset={an}><AnView an={an} cats={srCat} src={anSrc} /></Boundary>
              </div>
            ) : null}
            {view === "smc" ? (
              <div className="ta-bpane" ref={bpRef} data-view={view}>
                <Boundary reset={smcD}><SmcView d={dv} s={smcD} cats={smcCat} onCat={pickSmcCat} /></Boundary>
              </div>
            ) : null}
            {view === "idx" ? (
              <div className="ta-bpane" ref={bpRef} data-view={view}>
                <Boundary reset={idx}>
                  {!idx ? <div className="ta-ph">讀取中…</div> : idx.error ? <div className="ta-err"><span>{idx.error}</span></div> : <IdxView x={idx} />}
                </Boundary>
              </div>
            ) : null}
            {view === "wave" ? (
              <div className="ta-bpane" ref={bpRef} data-view={view}>
                <Boundary reset={view}><WaveView key={rkOf("wave")} rk={rkOf("wave")} call={calls.wave} gate={gate} /></Boundary>
              </div>
            ) : null}
            {rsttOn ? (
              <div className="ta-bpane" ref={bpRef} data-view={view}>
                <div className="ta-rstt-bar">
                  <div className="ta-seg" role="group" aria-label="強弱名單子分頁">
                    {RSTT_SUBS.map(([k, nm]) => <button key={k} type="button" aria-pressed={view === k} className={"ta-tab" + (view === k ? " on" : "")} onClick={() => pickView(k)} data-rstt={k}>{nm}</button>)}
                  </div>
                  {mktSeg}
                </div>
                {/* 兩個子分頁都留著（只藏起來）＝區間強弱填好的起訖日與結果切回來還在 */}
                <div hidden={view !== "rs"} data-rstt-pane="rs">
                  {RS_MKTS.map(([k]) => (   // 兩個市場都留著（只藏起來）＝各自的輸入與結果切回來還在
                    <div key={k} hidden={rsMkt !== k}>
                      <Boundary reset={rs[k]}>{rs[k] ? <RsView key={rs[k].data ? "ok" : "init"} mk={k} rs={rs[k]} run={(b) => runRs(k, b)} onCode={rsCode} /> : <div className="ta-ph">讀取中…</div>}</Boundary>
                    </div>
                  ))}
                </div>
                <div hidden={view !== "tt"} data-rstt-pane="tt">
                  <Boundary reset={tt[rsMkt]}>
                    {!tt[rsMkt] || tt[rsMkt].busy ? <div className="ta-ph">讀取中…</div>
                      : tt[rsMkt].error ? <div className="ta-err" role="alert"><span>{tt[rsMkt].error}</span><button type="button" className="ta-btn" onClick={() => setTt((a) => ({ ...a, [rsMkt]: undefined }))}>重試</button></div>
                      : <TtView x={tt[rsMkt].data} mk={rsMkt} onCode={rsCode} />}
                  </Boundary>
                </div>
              </div>
            ) : null}
            {view === "opt" ? (
              <div className="ta-bpane" ref={bpRef} data-view={view}>
                <div className="ta-seg ta-opt-sub" role="group" aria-label="選擇權子分頁">
                  {OPT_SUBS.map(([k, nm]) => <button key={k} type="button" aria-pressed={optSub === k} className={"ta-tab" + (optSub === k ? " on" : "")} onClick={() => { if (k !== optSub) optFromChart(k); pickOptSub(k); }} data-sub={k}>{nm}</button>)}
                </div>
                {optSub === "short" ? <Boundary reset={optSub}><ShortView key={rkOf("opt")} rk={rkOf("opt")} call={calls.opt} ckCall={call} gate={gate} SortTable={SortTable} onLv={setOptLv} /></Boundary>
                  : <Boundary reset={opt}>{opt.sym ? <OptView opt={opt} run={runOpt} onLv={setOptLv} /> : <div className="ta-ph">讀取中…</div>}</Boundary>}
              </div>
            ) : null}
            {view === "swing" ? (
              <div className="ta-bpane" ref={bpRef} data-view={view}>
                <Boundary reset={view}><SwingView key={rkOf("swing")} call={calls.swing} gate={gate} /></Boundary>
              </div>
            ) : null}
            <div className="ta-foot">
              資料來源 {g(d, "symbol", "exchange") === "TAIFEX" ? "臺灣期貨交易所（近月連續，價格不還原）" : "Yahoo Finance（開高低收依除息事件還原）"}；以上數字全由寫死的規則計算，只描述過去的價量位置與這套規則的歷史表現，不是買賣建議。
              本頁為會員專屬，請勿轉傳。
            </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
