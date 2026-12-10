// 多空力道（12-10，Yoda 要求從 A4 量價分析報告搬回 /ta）：每根 K 七條件 多(+1) − 空(−1)。
//   forceScore／FORCE_CFG＝reports/量價分析.html 原文（規則一字不動）；bar i 只用 ≤ i 的資料（測試：tests/ta_force.cjs）。
//   網站的撐壓只有引擎 signals.sr_levels（每側最多 1 條，依所選週期算）→ forceLevels 轉成參考版的 {side, price}。
//   圖上字（標題、圖說、浮框）也放這裡：page.jsx 有「〔分析線圖〕永久刪」的守門字詞，條件名不寫進 page.jsx。

export const FORCE_CFG = {
  VOL_LOOKBACK: 20,   // 1 價量：前 20 根均量
  VOL_MULT: 1.2,      //          量 ≥ 1.2 倍
  VOL_MIN_VALID: 10,  //          前 20 根至少 10 根有量才算均量（D 線常缺量）
  MA_LEN: 20,         // 2 站上/跌破 SMA20（含本根）
  BODY_LOOKBACK: 20,  // 3 長紅/長黑：前 20 根平均實體
  BODY_MULT: 1.5,     //          實體 ≥ 1.5 倍
  BOX_LOOKBACK: 10,   // 4 型態：前 10 根最高/最低
  TOUCH_TOL: 0.003,   // 5 多次測試：碰區 容差 0.3%
  ZONE_PAD: 0.0005,   // 單一價位 → ±0.05% 小區
  PIVOT_SIDE: 3       // 7 波段：左右各 3 根，右邊 3 根出齊才確認
};

export function forceScore(bars, levels) {
  var C = FORCE_CFG, n = bars ? bars.length : 0, out = [], i, j;

  function fmt(x) { return String(Math.round(x)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function num(s) { return parseFloat(String(s).replace(/,/g, '')); }

  // 解析撐壓區：'27,012～27,058' → [27012, 27058]；單一價 → ±0.05%
  var sup = [], res = [];
  for (i = 0; levels && i < levels.length; i++) {
    var L = levels[i];
    if (!L || (L.side !== '撐' && L.side !== '壓')) continue;
    var parts = String(L.price).split(/[～~]/), lo = Infinity, hi = -Infinity;
    for (j = 0; j < parts.length; j++) {
      var p = num(parts[j]);
      if (!isNaN(p)) { if (p < lo) lo = p; if (p > hi) hi = p; }
    }
    if (lo === Infinity) continue;
    if (lo === hi) { var m = lo; lo = m * (1 - C.ZONE_PAD); hi = m * (1 + C.ZONE_PAD); }
    (L.side === '撐' ? sup : res).push({ lo: lo, hi: hi, label: String(L.price) });
  }
  function dist(c, z) { return c < z.lo ? z.lo - c : (c > z.hi ? c - z.hi : 0); }
  // 從候選中挑離收盤最近的一個
  function nearest(c, cands) {
    var best = null;
    for (var k = 0; k < cands.length; k++) if (!best || dist(c, cands[k].z) < dist(c, best.z)) best = cands[k];
    return best;
  }

  var lastSH = null, lastSL = null; // {price, used}
  var S = C.PIVOT_SIDE;

  for (i = 0; i < n; i++) {
    var b = bars[i], pv = i > 0 ? bars[i - 1] : null, hits = [], k, z, cands;

    // 1 價量
    if (pv && b.v > 0 && i >= C.VOL_LOOKBACK) {
      var vs = 0, vc = 0;
      for (k = i - C.VOL_LOOKBACK; k < i; k++) if (bars[k].v > 0) { vs += bars[k].v; vc++; }
      if (vc >= C.VOL_MIN_VALID) {
        var vr = b.v / (vs / vc);
        if (vr >= C.VOL_MULT && b.c !== pv.c)
          hits.push({ k: '價量', dir: b.c > pv.c ? 1 : -1, t: '量 ' + vr.toFixed(1) + ' 倍' + (b.c > pv.c ? '上漲' : '下跌') });
      }
    }

    // 2 站上/跌破均線
    if (i >= C.MA_LEN - 1) {
      var ms = 0;
      for (k = i - C.MA_LEN + 1; k <= i; k++) ms += bars[k].c;
      var ma = ms / C.MA_LEN;
      if (b.c !== ma) hits.push({ k: '站上/跌破均線', dir: b.c > ma ? 1 : -1, t: (b.c > ma ? '站上' : '跌破') + ' 20 均 ' + fmt(ma) });
    }

    // 3 長紅/長黑
    if (i >= C.BODY_LOOKBACK) {
      var bs = 0;
      for (k = i - C.BODY_LOOKBACK; k < i; k++) bs += Math.abs(bars[k].c - bars[k].o);
      var ba = bs / C.BODY_LOOKBACK, body = Math.abs(b.c - b.o);
      if (ba > 0 && body >= C.BODY_MULT * ba && b.c !== b.o)
        hits.push({ k: '長紅/長黑', dir: b.c > b.o ? 1 : -1, t: (b.c > b.o ? '長紅' : '長黑') + ' 實體 ' + (body / ba).toFixed(1) + ' 倍' });
    }

    // 4 型態（箱型突破/跌破）
    if (i >= C.BOX_LOOKBACK) {
      var bh = -Infinity, bl = Infinity;
      for (k = i - C.BOX_LOOKBACK; k < i; k++) { if (bars[k].h > bh) bh = bars[k].h; if (bars[k].l < bl) bl = bars[k].l; }
      if (b.c > bh) hits.push({ k: '型態', dir: 1, t: '突破 10 根高 ' + fmt(bh) });
      else if (b.c < bl) hits.push({ k: '型態', dir: -1, t: '跌破 10 根低 ' + fmt(bl) });
    }

    // 5 多次測試：碰撐收上（撐住）／碰壓收下（壓回）
    cands = [];
    for (k = 0; k < sup.length; k++) { z = sup[k]; if (b.l <= z.hi * (1 + C.TOUCH_TOL) && b.c > z.hi) cands.push({ z: z, dir: 1 }); }
    for (k = 0; k < res.length; k++) { z = res[k]; if (b.h >= z.lo * (1 - C.TOUCH_TOL) && b.c < z.lo) cands.push({ z: z, dir: -1 }); }
    var best = nearest(b.c, cands);
    if (best) hits.push({ k: '多次測試', dir: best.dir, t: (best.dir > 0 ? '撐住 ' : '壓回 ') + best.z.label });

    // 6 支撐壓力互換
    if (pv) {
      cands = [];
      for (k = 0; k < res.length; k++) { z = res[k]; if (pv.c <= z.hi && b.c > z.hi) cands.push({ z: z, dir: 1 }); }
      for (k = 0; k < sup.length; k++) { z = sup[k]; if (pv.c >= z.lo && b.c < z.lo) cands.push({ z: z, dir: -1 }); }
      best = nearest(b.c, cands);
      if (best) hits.push({ k: '支撐壓力互換', dir: best.dir, t: best.dir > 0 ? '突破壓力 ' + fmt(best.z.hi) + ' 轉撐' : '跌破支撐 ' + fmt(best.z.lo) + ' 轉壓' });
    }

    // 7 波段高低點：bar i 時，j = i−3 的右邊 3 根剛出齊 → 確認 j 是否為 pivot
    j = i - S;
    if (j >= S) {
      var isH = true, isL = true;
      for (k = j - S; k <= j + S; k++) {
        if (k === j) continue;
        if (bars[k].h > bars[j].h) isH = false;
        if (bars[k].l < bars[j].l) isL = false;
      }
      if (isH) lastSH = { price: bars[j].h, used: false };
      if (isL) lastSL = { price: bars[j].l, used: false };
    }
    if (lastSH && !lastSH.used && b.c > lastSH.price) {
      lastSH.used = true;
      hits.push({ k: '波段高低點', dir: 1, t: '突破波段高 ' + fmt(lastSH.price) });
    } else if (lastSL && !lastSL.used && b.c < lastSL.price) {
      lastSL.used = true;
      hits.push({ k: '波段高低點', dir: -1, t: '跌破波段低 ' + fmt(lastSL.price) });
    }

    var v = 0;
    for (k = 0; k < hits.length; k++) v += hits[k].dir;
    out.push({ v: v, hits: hits });
  }
  return out;
}

// 引擎 signals.sr_levels（{support:[{price}], resistance:[{price}]}）→ forceScore 的 levels；單一價由 forceScore 展成 ±0.05% 小區
//   fmt＝全頁價位寫法（page.jsx pxBy）：參考版的 levels 本來就是顯示用的價字（'27,012'），浮框裡「撐住 27,012」同一種寫法
export function forceLevels(lv, fmt = String) {
  const one = (arr, side) => (Array.isArray(arr) ? arr : []).filter((x) => x && x.price != null && Number.isFinite(Number(x.price))).map((x) => ({ side, price: fmt(Number(x.price)) }));
  return lv ? [...one(lv.support, "撐"), ...one(lv.resistance, "壓")] : [];
}

export const FORCE_TITLE = "多空力道（七條件：多方成立幾條 − 空方成立幾條）";
export const FORCE_NOTE = "多次測試、支撐壓力互換兩條用的是這個週期現在的撐壓（引擎每側最多一條），舊 K 線是拿現在的價位回頭對照";

// 浮框（同 ChartArea 其他 tip 的形狀 {title, sub, rows, cls}）；t＝那根的時間字串，part＝盤中還沒收
export function forceTip(q, t, part) {
  const v = q.v, vs = (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v);
  return {
    title: String(t || "").slice(0, 16) + (part ? "（還沒收）" : "") + "｜多空力道 " + vs, sub: "", cls: "fc",
    rows: q.hits.length ? q.hits.map((h) => ["✓" + (h.dir > 0 ? "多" : "空"), String(h.k).replace("/", "／") + "：" + h.t]) : [["—", "七個條件這根都沒成立"]],
  };
}
