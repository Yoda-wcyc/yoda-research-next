// 〔分析線圖〕（lib/ta-analyze.js，Yoda 12-04）。跑法：node tests/ta_analyze.cjs（失敗 exit 1）
//  固定樣本 tests/fixtures/ta_analyze_bars.json＝12-04 本機 /api/ta-live 抓的 5 檔（NQ1! 4H、^TWII 1H 無量、^TWII 日K、QQQ 週K、2330 日K），各留已收完的最後 400 根。
//  D-36／D-37 另用 tests/fixtures/ta_analyze_bars_t5.json（NQ1! 日K、NVDA 日K，同格式、各 400 根）。
//  數值：量比（日K 前 20 根、1H／4H 同時段＋退回）、ATR、MACD、KD 用測試裡另寫的迴圈逐值對；波段、推進段、支撐壓力、★、分數檢查規則本身（不變量）。
//  文字：八段都在、無量模式那幾句、不出現操作字。跟 Python 參考實作的逐值比對在 scratchpad an/oracle（不進 repo；12-04 對帳 0 差異，規則見檔頭 [V1]～[K1]）。
const fs = require("fs"), path = require("path"), assert = require("assert");
const ROOT = path.join(__dirname, "..");
const { transformSync } = require(path.join(ROOT, "node_modules", "next", "dist", "build", "swc"));
const Mod = require("module");
const m = new Mod(path.join(ROOT, "lib", "ta-analyze.js")); m.filename = m.id;
m._compile(transformSync(fs.readFileSync(m.id, "utf8"), { jsc: { parser: { syntax: "ecmascript" }, target: "es2020" }, module: { type: "commonjs" } }).code, m.id);
const { analyze, renderAnalysis, pickLevels, CAT_DEF, CAT_KEYS, CATS, SHOW_MAX, fmtPx, fmtRange, vrText } = m.exports;
let fails = 0;
function t(name, fn) { try { fn(); console.log("ok  ", name); } catch (e) { fails++; console.log("FAIL", name, "→", e && e.message); } }
const FX = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "ta_analyze_bars.json"), "utf8")).cases;
const bars = (c) => FX[c].bars.map(([t, o, h, l, c2, v]) => ({ t, o, h, l, c: c2, v }));
const run = (c, o = {}) => analyze(bars(c), { tf: FX[c].tf, k0: FX[c].k0, ma: "sma", ma_n: [5, 10, 20], noVol: FX[c].noVol, mkt: FX[c].mkt, partial: FX[c].partial, ...o });
const AN = Object.fromEntries(Object.keys(FX).map((c) => [c, run(c)]));
const near = (a, b, tol = 1e-9) => (a == null || b == null ? a == null && b == null : Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b)));

t("每檔都算得出來；視窗＝k0 往前 120 根；容差＝0.35×ATR14；最後一根的波段門檻＝max(倍數×ATR, 週期下限%×收盤)，倍數 4H 1.5、其他 2（12-04）", () => {
  const PCT = { "1H": 0.6, "4H": 1, D: 2.5, W: 5 };
  for (const [c, an] of Object.entries(AN)) {
    assert.ok(an.ok, c);
    assert.strictEqual(an.w0, Math.max(0, FX[c].k0 - 120), c + " w0");
    assert.ok(near(an.tol, 0.35 * an.atr), c + " tol");
    assert.ok(near(an.thr, Math.max((FX[c].tf === "4H" ? 1.5 : 2) * an.atr, (PCT[FX[c].tf] / 100) * an.px)), c + " thr");
    assert.strictEqual(an.px, FX[c].bars[399][4], c + " 現價＝最後一根已收完的收盤");
  }
  assert.strictEqual(analyze(bars("QQQ_W").slice(0, 30), { tf: "W" }).ok, false, "K 線太少 → ok false、不丟例外");
});

t("ATR（Wilder）、MACD(12,26,9)、KD(9,3,3) 跟測試裡另寫的迴圈逐值一致", () => {
  for (const [c, an] of Object.entries(AN)) {
    const B = bars(c), H = B.map((x) => x.h), L = B.map((x) => x.l), C = B.map((x) => x.c), N = B.length;
    let atr = null; const tr = [];
    for (let i = 0; i < N; i++) {
      tr.push(i ? Math.max(H[i] - L[i], Math.abs(H[i] - C[i - 1]), Math.abs(L[i] - C[i - 1])) : H[0] - L[0]);
      if (i === 13) atr = tr.reduce((s, x) => s + x, 0) / 14; else if (i > 13) atr = (atr * 13 + tr[i]) / 14;
      if (i >= 13) assert.ok(near(an.ind.ATR[i], atr), c + " ATR " + i);
    }
    const em = (n) => { const a = 2 / (n + 1); let e = null; return (x) => (e = e == null ? x : a * x + (1 - a) * e); };
    const e12 = em(12), e26 = em(26), e9 = em(9);
    let k = 50, d = 50;
    for (let i = 0; i < N; i++) {
      const dif = e12(C[i]) - e26(C[i]), dea = e9(dif);
      assert.ok(near(an.ind.dif[i], dif) && near(an.ind.dea[i], dea) && near(an.ind.osc[i], 2 * (dif - dea)), c + " MACD " + i);
      if (i >= 8) {
        const hh = Math.max(...H.slice(i - 8, i + 1)), ll = Math.min(...L.slice(i - 8, i + 1)), rsv = hh === ll ? 50 : ((C[i] - ll) / (hh - ll)) * 100;
        k = (2 * k + rsv) / 3; d = (2 * d + k) / 3;
        assert.ok(near(an.ind.K[i], k) && near(an.ind.D[i], d), c + " KD " + i);
      }
    }
  }
});

t("量比：日K／週K＝前 20 根平均（跳過 null）；1H／4H＝前 10 個同時段；NQ 4H 12-03 10:00 那根同時段 0.85、前 20 根 2.99（README 對照）", () => {
  for (const c of ["IDX_TWII_D", "QQQ_W", "2330_D"]) {
    const B = bars(c), an = AN[c];
    for (let i = 20; i < B.length; i++) {
      const p = B.slice(i - 20, i).map((x) => x.v).filter((v) => v > 0), mu = p.reduce((s, x) => s + x, 0) / p.length;
      assert.ok(near(an.vol.vr[i], !(B[i].v > 0) || !mu ? null : B[i].v / mu), c + " vr " + i);
    }
    assert.strictEqual(an.vol.mode, "n20");
  }
  const an = AN.NQ11_4H, B = bars("NQ11_4H"), i = B.findIndex((x) => x.t === "2026-12-03 10:00");
  assert.ok(i > 0 && B[i].h === 27792.75, "找到 12-03 10:00 那根");
  assert.strictEqual(an.vol.mode, "slot");
  assert.ok(Math.abs(an.vol.vr[i] - 0.853) < 0.01, "同時段量比 " + an.vol.vr[i]);
  assert.ok(Math.abs(an.vol.vr20[i] - 2.99) < 0.01, "前 20 根量比 " + an.vol.vr20[i]);
  const same = B.slice(0, i).filter((x) => x.t.slice(11) === "10:00" && x.v > 0).slice(-10);
  assert.ok(near(an.vol.vr[i], B[i].v / (same.reduce((s, x) => s + x.v, 0) / 10)), "同時段＝前 10 根 10:00 的平均");
  const j18 = B.map((x, k) => k).filter((k) => B[k].t.endsWith("18:00") && B[k].v != null && an.vol.fb[k]);
  assert.ok(j18.every((k) => near(an.vol.vr[k], an.vol.vr20[k])), "同時段湊不到 10 根有量（18:00）→ 退回前 20 根");
});

t("波段：高低交替、每段 ≥ 週期下限%×起點、都在視窗內；推進段的點數／根數／每根點數算對；進行中只在最後（進行中那段＋尾段）", () => {
  for (const [c, an] of Object.entries(AN)) {
    const P = an.zz.piv;
    assert.ok(P.length >= 3, c + " 波段點太少");
    P.forEach((p, k) => { assert.ok(p.i >= an.w0, c + " 在視窗內"); if (k) assert.notStrictEqual(p.type, P[k - 1].type, c + " 交替"); });
    const pct = { "1H": 0.006, "4H": 0.01, D: 0.025, W: 0.05 }[an.tf];
    for (let k = 1; k < P.length; k++) assert.ok(Math.abs(P[k].p - P[k - 1].p) >= pct * P[k - 1].p - 1e-9, c + " 確認段 ≥ 下限");
    an.legs.forEach((g, k) => {
      assert.ok(near(g.pts, Math.abs(g.p1 - g.p0)) && g.bars === g.i1 - g.i0 && near(g.pb, g.pts / g.bars), c + " 段 " + k);
      const nTail = an.legs.filter((x) => x.tail).length;
      assert.ok(nTail <= 1 && (!g.tail || k === an.legs.length - 1), c + " 尾段只會是最後一段");
      assert.strictEqual(g.live, !!an.zz.tent && k >= an.legs.length - 1 - nTail, c + " 進行中只在最後");
    });
    for (const s of ["up", "dn"]) assert.ok(["inc", "dec", "up", "down", "flat", "few"].includes(an.force[s].sum) && an.force[s].legs.length <= 3, c + " 力道彙整");
  }
});

t("支撐壓力：撐在下壓在上（跨現價看最近收在區間外那根）、分數＝類別分＋量價確認 5＋測 ≥5 次加 1、每邊最多一顆★且優先離現價最近的 ≥5 分、正在測＝離現價 ≤ 容差", () => {
  const SC = { swing: 2, test: 4, pattern: 3, switch: 2, ma: 1 };
  for (const [c, an] of Object.entries(AN)) {
    assert.ok(an.levels.length > 0, c);
    for (const l of an.levels) {
      assert.ok(l.lo <= l.hi && l.cats.length && l.cats.every((k) => CAT_KEYS.includes(k)), c + " 列");
      if (l.hi < an.px) assert.strictEqual(l.side, "S"); else if (l.lo > an.px) assert.strictEqual(l.side, "R");
      assert.strictEqual(l.score, l.cats.reduce((s, k) => s + SC[k], 0) + (l.conf ? 5 : 0) + (l.N >= 5 ? 1 : 0), c + " 分數");
      assert.strictEqual(l.testing, l.dist <= an.tol, c + " 正在測");
      assert.ok(l.hi - l.lo <= 2 * an.tol + 1e-9 || l.cats.includes("ma"), c + " 合併後寬 ≤ 2×容差");
    }
    for (let k = 1; k < an.levels.length; k++) assert.ok(an.levels[k].hi <= an.levels[k - 1].hi, c + " 由上到下");
    for (const s of ["R", "S"]) {
      const a = an.levels.filter((l) => l.side === s), st = a.filter((l) => l.star);
      assert.ok(a.length ? st.length === 1 : !st.length, c + " " + s + " ★ 一顆");
      const strong = a.filter((l) => l.score >= 5);
      if (strong.length) assert.strictEqual(st[0].dist, Math.min(...strong.map((l) => l.dist)), c + " ★＝最近的 ≥5 分");
    }
    assert.strictEqual(an.R, an.levels.filter((l) => l.side === "R").sort((x, y) => x.dist - y.dist)[0] || null, c + " 最近壓力");
  }
});

t("◆ 量價確認那根真的符合：放量（判讀用的量比 vr ≥1.5：1H／4H 同時段、湊不到的那根 fb 前 20 根；日K／週K 前 20 根；D-34）、影線朝價位 ≥40%、收盤離開價位、在價位 ±容差內", () => {
  let n = 0;
  for (const [c, an] of Object.entries(AN)) {
    const B = bars(c);
    for (const l of an.levels) if (l.conf) {
      n++;
      const b = B[l.conf.i], rg = b.h - b.l, i = l.conf.i;
      assert.ok(near(l.conf.vr, an.vol.vr[i]) && l.conf.vr >= 1.5 && l.conf.fb === an.vol.fb[i], c + " ◆ 量比＝vr ≥1.5");
      assert.ok(!("hit" in l.conf) && !("vr20" in l.conf), c + " ◆ 不再記 hit／vr20（D-34）");
      if (l.conf.kind === "R") assert.ok(b.h >= l.lo - an.tol && b.h <= l.hi + an.tol && (b.h - Math.max(b.o, b.c)) / rg >= 0.4 && b.c < l.lo, c + " 壓");
      else assert.ok(b.l >= l.lo - an.tol && b.l <= l.hi + an.tol && (Math.min(b.o, b.c) - b.l) / rg >= 0.4 && b.c > l.hi, c + " 撐");
    }
  }
  assert.ok(n > 0, "樣本裡至少有一列量價確認");
  // 湊不到同時段、退回前 20 根的那根（fb）：量比就是前 20 根，文字寫明；NQ 4H 只留前 80 根，同時段歷史不夠
  const c4 = "NQ11_4H", b4 = analyze(bars(c4).slice(0, 80), { tf: "4H", k0: 0, ma: "sma", ma_n: [5, 10, 20], mkt: FX[c4].mkt });
  const fbc = b4.levels.filter((l) => l.conf && b4.vol.fb[l.conf.i]);
  assert.ok(fbc.length && fbc.every((l) => l.conf.fb && l.conf.vr === b4.vol.vr20[l.conf.i]), "fb 那根的 ◆ 用前 20 根量比");
  assert.ok(/^量跟前 20 根比 [\d.]+ 倍（這根湊不到同時段）$/.test(vrText(fbc[0].conf, "4H")), vrText(fbc[0].conf, "4H"));
  assert.ok(renderAnalysis(b4, { cats: CAT_DEF }).foot.includes("根湊不到，量比用前 20 根平均）"), "註腳標前 20 根");
});

t("1H／4H 放量只看同時段（D-34，收回 D-24 的「任一達標」）：同時段 <1.5、前 20 根 ≥1.5 的 K 不算放量（不當 ◆、不當被擋回／突破有效那根）；文字只寫一個量比", () => {
  let nAlt = 0;
  for (const [c, an] of Object.entries(AN)) {
    if (an.tf !== "1H" && an.tf !== "4H" || an.noVol) continue;
    const alt = new Set();
    for (let i = an.w0; i < an.n; i++) if (!an.vol.fb[i] && an.vol.vr[i] < 1.5 && an.vol.vr20[i] >= 1.5) alt.add(i);
    nAlt += alt.size;
    assert.ok(!an.levels.some((l) => l.conf && alt.has(l.conf.i)), c + " 前 20 根才達標的那根不當 ◆");
    for (const s of ["R", "S"]) { const b = an.block[s]; if (b && (b.cls === "reject" || b.cls === "break")) assert.ok(!alt.has(b.at.i) && b.at.vr >= 1.5, c + " 受阻放量只看同時段"); }
    const r = renderAnalysis(an, { cats: CAT_DEF }), all = JSON.stringify(r);
    assert.ok(!/都算爆量|前 20 根的 [\d.]+ 倍|算不算放量也看前 20 根/.test(all), c + " 不再寫兩種比法：" + (all.match(/.{0,20}(都算爆量|前 20 根的|算不算放量).{0,20}/) || [])[0]);
  }
  assert.ok(nAlt > 0, "樣本裡有同時段不到、前 20 根才到的 K");
  const an = AN.NQ11_4H, i = an.vol.vr.findIndex((_, k) => bars("NQ11_4H")[k].t === "2026-12-03 10:00");
  assert.ok(an.vol.vr[i] < 1 && an.vol.vr20[i] > 2.9, "12-03 10:00 同時段 0.85、前 20 根 2.99");
  assert.strictEqual(vrText({ vr: an.vol.vr[i], fb: false }, "4H"), "量是同時段的 0.85 倍");
  assert.strictEqual(vrText({ vr: 1.84, fb: false }, "D"), "量 1.84 倍");
});

t("類別勾選：只列至少有一個勾選類別的列、每邊最多 6 列；全不勾＝沒有；均線只在勾了才出現", () => {
  for (const an of Object.values(AN)) {
    const def = pickLevels(an, CAT_DEF), all = pickLevels(an, CAT_KEYS), none = pickLevels(an, []);
    assert.strictEqual(none.length, 0);
    assert.ok(def.every((l) => l.cats.some((k) => CAT_DEF.includes(k))) && !def.some((l) => l.cats.length === 1 && l.cats[0] === "ma"), "預設不含純均線列");
    for (const s of ["R", "S"]) assert.ok(all.filter((l) => l.side === s).length <= SHOW_MAX);
    const onlyMa = pickLevels(an, ["ma"]);
    assert.ok(onlyMa.length >= 1 && onlyMa.every((l) => l.cats.includes("ma")), "只勾均線");
  }
  assert.deepStrictEqual(CATS.map((x) => x[1]), ["波段高低點", "多次測試區", "型態", "支撐壓力互換", "均線"]);
  assert.deepStrictEqual(CAT_DEF, ["swing", "test", "pattern", "switch"]);
});

t("文字：八段都在、價位千分位、現價一列在壓／撐中間、註腳（週期、資料到哪根、最後一根還沒收、不是投資建議）；不出現操作字", () => {
  const BAN = /買進|賣出|加碼|減碼|停損|停利|建議|應該|進場|出場|放空|做多|做空|翻多|翻空|機率/;
  for (const [c, an] of Object.entries(AN)) {
    const r = renderAnalysis(an, { cats: CAT_DEF });
    assert.ok(r.ok && /^大方向(偏多|偏空|中性)，短線(偏多|偏空|中性)(、(多方|空方)力道\S+)?；但是/.test(r.concl), c + " 結論：" + r.concl);
    assert.ok(r.force.up.startsWith("多方：") && r.force.dn.startsWith("空方：") && /多方力道.+；空方力道/.test(r.force.sum), c + " 力道");
    assert.ok(r.block.up.length && r.block.dn.length && r.pos.dist && r.pos.macd.startsWith("MACD") && r.pos.kd.startsWith("KD") && r.pos.sum, c + " 受阻／位階");
    assert.ok(r.bear.length + r.bull.length >= 2 && [...r.bear, ...r.bull].every((x) => /→ (偏多|偏空)/.test(x) || /，(偏多|偏空)$/.test(x)), c + " 偏多／偏空都寫成 價＋量 → 偏X");
    assert.ok(r.next.length >= 1 && r.next.length <= 3, c + " 接下來看 1～3 列");
    const at = r.levels.findIndex((x) => x.side === "now");
    assert.ok(at >= 0 && r.levels.slice(0, at).every((x) => x.side === "R") && r.levels.slice(at + 1).every((x) => x.side === "S"), c + " 現價一列在中間");
    if (an.px >= 1000) assert.ok(r.levels.every((x) => /^[\d,～]+$/.test(x.px) && (!/\d{4}/.test(x.px.replace(/,/g, "")) || x.px.includes(","))), c + " 千分位：" + r.levels.map((x) => x.px));
    assert.ok(r.foot.includes("用到 " + an.t.slice(5, 10)) && r.foot.endsWith("這是依規則自動整理，不是投資建議") && r.foot.includes("最後一根還沒收") === !!FX[c].partial, c + " 註腳：" + r.foot);
    assert.ok(renderAnalysis(an, { cats: CAT_DEF, src: "Yahoo Finance" }).foot.endsWith("這是依規則自動整理，不是投資建議；資料：Yahoo Finance"), c + " 註腳最後寫資料來源（頁面傳進來才寫）");
    const all = JSON.stringify(r).replace("不是投資建議", "");
    assert.ok(!BAN.test(all), c + " 出現操作字：" + (all.match(BAN) || [])[0]);
  }
});

t("無量模式（^TWII 1H 全沒量）：量比全空、沒有 ◆、受阻寫不判讀、註腳寫明；不報錯", () => {
  const an = AN.IDX_TWII_1H;
  assert.ok(an.ok && an.noVol && an.vol.vr.every((x) => x == null) && !an.levels.some((l) => l.conf));
  const r = renderAnalysis(an, { cats: CAT_KEYS });
  assert.ok(r.foot.includes("這檔沒有成交量，量價部分不判讀") && !r.foot.includes("量比"), r.foot);
  assert.ok(!/倍/.test(r.force.up + r.force.dn) && !r.next.some((x) => x[0].includes("放量") || x[0].includes("量縮")), "無量不寫量比、接下來看不寫放量／量縮");
  for (const s of ["R", "S"]) assert.ok(!an.block[s] || (an.block[s].cls === "novol" && !an.block[s].bias), "無量受阻不判讀：" + (an.block[s] && an.block[s].cls));
  const d = AN.IDX_TWII_D;   // ^TWII 日K 實際有量（README）
  assert.ok(!d.noVol && d.vol.vr.some((x) => x != null));
});

t("NQ1! 4H 對照組（12-04 第四輪後）：★ 支撐測試區正在測、27,0xx 測試區也在測；27,793 那列 12-03 10:00 同時段 0.85 倍不算爆量（D-34）→ 受阻改判衰竭；4H 1.5×ATR 切出 12-01 27,613 → 頂背離抓到", () => {
  const an = AN.NQ11_4H, r = renderAnalysis(an, { cats: CAT_DEF });
  assert.ok(an.S.testing && an.S.star && an.S.cats.includes("test"), "支撐 " + fmtRange(an.S.lo, an.S.hi, an.px));
  assert.ok(an.levels.some((l) => l.side === "S" && l.testing && l.cats.includes("test") && l.lo < 27012 && l.hi > 27012), "27,012 一帶的測試區正在測");
  const top = an.levels.find((l) => l.side === "R" && l.lo <= 27792.75 && l.hi >= 27792.75);
  assert.ok(top && top.cats.includes("swing"), "前高 27,793 有波段高點列");
  assert.ok(!top.conf || top.conf.t !== "2026-12-03 10:00", "12-03 10:00 同時段 0.85 倍不當 ◆：" + JSON.stringify(top.conf));
  assert.ok(an.zz.piv.some((p) => p.type === "H" && p.p === 27613.25 && p.t === "2026-12-01 14:00"), "12-01 27,613 是波段高點");
  assert.ok(an.pos.div && an.pos.div.dir === -1 && an.pos.div.a.t === "2026-12-01 14:00" && an.pos.div.b.t === "2026-12-03 10:00", "4H 頂背離：" + r.pos.div);
  // D-28：進行中的低點就在最後一根、不算轉折 → 看最後一個已確認的波段點（27,793 高點）所在的壓力列；D-34 後 10:00 那根不算爆量 → 碰到後量縮又往下＝衰竭
  const b = an.block.R, m0 = b.met[b.met.length - 1];
  assert.ok(an.zz.tent && an.zz.tent.type === "L" && an.zz.tent.i === an.n - 1 && b.row === top && b.cls === "exhaust" && b.bias === -1, "多方受阻看 27,793 那列：" + b.cls);
  assert.ok(m0.t === "2026-12-03 10:00" && !("hit" in m0) && Math.abs(m0.up - 0.54) < 0.01 && Math.abs(m0.pos - 0.46) < 0.01 && b.avg < 1, JSON.stringify(m0));
  assert.strictEqual(r.block.up, "多方受阻在 27,680～27,869（最近一次上攻的高點）：12-03 10:00 那根量是同時段的 0.85 倍、上影 54%、收在中間；之後平均量 0.91 倍、攻不上去又慢慢往下 → 多方沒力氣（衰竭），偏空");
  // D-29：多方最近那段（12-03 06:00→10:00 一根 781 點）太短不比，彙整看前面三段
  const fu = an.force.up;
  assert.ok(fu.short && fu.short.t0 === "2026-12-03 06:00" && fu.short.bars === 1 && !fu.short.tail && fu.sum !== "up", "多方太短：" + fu.sum);
  assert.ok(r.force.up.endsWith("一根就漲 781 點（量 0.85 倍）（太短，不列入比較）"), r.force.up);
  assert.strictEqual(fmtPx(27792.75, an.px), "27,793");
  assert.strictEqual(fmtPx(612.345, 612), "612.35");
});

t("多次測試區要從進來那一邊離開（12-04）：在 80～120 來回的三角波，中間 100 每次都是穿過 → 沒有測試區；80、120 兩端是碰了又回 → 有", () => {
  const B = [];
  for (let i = 0; i < 260; i++) { const ph = i % 40, c = ph < 20 ? 120 - 2 * ph : 80 + 2 * (ph - 20); B.push({ t: "2026-01-01 " + String(i).padStart(3, "0"), o: c, h: c + 1, l: c - 1, c, v: 100 }); }
  const an = analyze(B, { tf: "D", k0: 200 }), tz = an.levels.filter((l) => l.cats.includes("test"));
  assert.ok(an.ok && !tz.some((l) => l.hi >= 95 && l.lo <= 105), "100 一帶不該有測試區：" + tz.map((l) => l.lo + "～" + l.hi));
  assert.ok(tz.some((l) => l.lo >= 118) && tz.some((l) => l.hi <= 82), "兩端有測試區：" + tz.map((l) => l.lo + "～" + l.hi + "×" + l.N));
});

t("太短的段（D-29／D-32）：2330 日K 尾段一根、NQ 4H 走到進行中極值那段、4H 一根 781 點仍太短；日K 少根大幅的段不算太短", () => {
  const d = AN["2330_D"];
  assert.ok(d.force.dn.short && d.force.dn.short.bars === 1, "樣本裡至少一個太短的尾段（2330 日K 12-02→12-03 一根就跌）");
  assert.ok(AN.NQ11_4H.force.dn.short && AN.NQ11_4H.force.dn.short.live && !AN.NQ11_4H.force.dn.short.tail, "走到進行中極值那段也套（NQ 4H 12-03 10:00→18:00 2 根）");
  // D-32：4H 一根 781 點（≥1 ATR）仍算太短；日K 少於 3 根但幅度 ≥1 ATR 的大段不算太短
  const u4 = AN.NQ11_4H.force.up.short;
  assert.ok(u4 && u4.bars === 1 && u4.pts >= AN.NQ11_4H.ind.ATR[u4.i1] && Math.round(u4.pts) === 781, "4H 一根 781 點仍太短");
  let nD = 0;
  for (const back of [5, 45, 60, 65, 90, 100]) {   // ^TWII 日K 往回切：每邊最近那段 1～2 根、幅度 ≥1 ATR
    const B = bars("IDX_TWII_D").slice(0, 400 - back), an = analyze(B, { tf: "D", k0: Math.min(FX.IDX_TWII_D.k0, B.length - 1), ma: "sma", ma_n: [5, 10, 20], mkt: FX.IDX_TWII_D.mkt });
    for (const d of [1, -1]) { const own = an.legs.filter((g) => g.dir === d); for (const lg of own.slice(-3)) if (lg.bars < 3 && lg.pts >= an.ind.ATR[lg.i1]) { nD++; assert.ok(!lg.short && an.force[d === 1 ? "up" : "dn"].legs.includes(lg), "日K " + lg.t0 + "→" + lg.t1 + " " + lg.bars + " 根不算太短、進彙整"); } }
  }
  assert.ok(nD >= 3, "日K 少根大幅的段至少 3 個：" + nD);
});

t("受阻（12-04 審查）：每次攻擊只取一根、兩次攻擊至少隔 3 根；假突破／突破有效那根前一根收在另一邊；被吃掉的回檔深度都 >0；文字沒有 −0、—、NaN", () => {
  let nB = 0;
  for (const c of Object.keys(FX)) {
    const all = bars(c);
    for (let back = 0; back <= 150; back += 5) {
      const B = all.slice(0, all.length - back), an = analyze(B, { tf: FX[c].tf, k0: Math.min(FX[c].k0, B.length - 1), ma: "sma", ma_n: [5, 10, 20], noVol: FX[c].noVol, mkt: FX[c].mkt });
      if (!an.ok) continue;
      for (const s of ["R", "S"]) {
        const b = an.block[s]; if (!b) continue;
        nB++;
        b.tch.forEach((i, j) => j && assert.ok(i - b.tch[j - 1] >= 3, c + " 攻擊間隔 " + b.tch));
        if (b.cls === "fake" || b.cls === "break") {
          const i = b.at.i, up = b.cls === "fake" ? s === "R" : s === "R";
          assert.ok(up ? B[i - 1].c <= b.hi && B[i].c > b.hi : B[i - 1].c >= b.lo && B[i].c < b.lo, c + " " + b.cls + " 要是穿過那根");
        }
        if (b.cls === "eaten") assert.ok(b.deps.every((x) => x > 0), c + " 回檔深度 " + b.deps);
      }
      const r = renderAnalysis(an, { cats: CAT_DEF }), txt = JSON.stringify({ ...r, levels: r.levels.map(({ l, ...x }) => x) });
      assert.ok(!/-0(?![.\d])|NaN|undefined|Infinity|量 — 倍/.test(txt), c + " 文字：" + (txt.match(/.{0,30}(-0(?![.\d])|NaN|undefined|Infinity|量 — 倍).{0,20}/) || [])[0]);
      const z = r.next[2] && r.next[2][0].match(/在 ([\d,.]+)～([\d,.]+) 之間/);
      if (z) assert.ok(Number(z[1].replace(/,/g, "")) < Number(z[2].replace(/,/g, "")), c + " 橫盤區間上下顛倒：" + r.next[2][0]);
    }
  }
  assert.ok(nB > 100);
});

t("輸入防呆：OHLC 是 null 的 K 會被拿掉（不會出現價格 0 的波段點）；價格完全不動 → ok false 不丟例外", () => {
  const B = bars("2330_D").map((x) => ({ ...x })), k = 300;
  B[k] = { t: B[k].t, o: null, h: null, l: null, c: null, v: null };
  const an = analyze(B, { tf: "D", k0: FX["2330_D"].k0, mkt: "tw" });
  assert.ok(an.ok && an.n === 399 && an.zz.piv.every((p) => p.p > 0) && an.levels.every((l) => l.lo > 0));
  const flat = Array.from({ length: 200 }, (_, i) => ({ t: "2026-01-01 " + i, o: 100, h: 100, l: 100, c: 100, v: 10 }));
  const f = analyze(flat, { tf: "D" });
  assert.strictEqual(f.ok, false);
  assert.strictEqual(renderAnalysis(f).ok, false);
});

t("類別勾選也管圖上短名與出處：只勾波段高低點時，標籤寫高低點、出處只寫高低點；沒勾的類別在 catOther", () => {
  const an = AN.NQ11_4H, on = ["swing"], m2 = m.exports;
  const rows = pickLevels(an, on);
  assert.ok(rows.length > 0);
  for (const l of rows) {
    assert.strictEqual(m2.catShort(l, on), "高低點");
    assert.ok(!/測試|雙底|雙頂|互換/.test(m2.catName(l, false, on)), m2.catName(l, false, on));
    assert.ok(!/測過/.test(m2.srcText(l, an.tf, an.t, on)), m2.srcText(l, an.tf, an.t, on));
    if (l.cats.includes("test")) assert.ok(m2.catOther(l, on).includes("測試×"));
  }
  const r = renderAnalysis(an, { cats: on });
  assert.ok(r.levels.filter((x) => x.side !== "now" && x.l.cats.includes("swing")).every((x) => !/測試/.test(x.cat)));   // D-44：沒勾到類別、因為文字講到才列的列，類別欄照實際寫
});

t("圖上短名不會太長（12-04 審查：雙底、雙頂都有寫「型態」，不寫「雙底・雙頂」，不然右緣會切掉 ◆★）：所有 fixture、各種勾法 ≤ 5 字", () => {
  const combos = [["pattern"], ["swing", "pattern", "switch"], ["pattern", "ma"], CAT_DEF, m.exports.CAT_KEYS];
  for (const [c, an] of Object.entries(AN)) for (const on of combos) for (const l of an.levels) {
    if (!l.cats.some((k) => on.includes(k))) continue;
    const s = m.exports.catShort(l, on);
    assert.ok(s.length <= 5 && !s.includes("・"), c + " " + on.join() + " → " + s);
  }
});

t("沒量（^TWII 1H）不寫「重新放量」；力道×位階有一句、合起來那句講出是哪幾項", () => {
  const r = renderAnalysis(AN.IDX_TWII_1H, { cats: CAT_DEF });
  assert.ok(!/放量/.test(JSON.stringify(r)), r.force.sum);
  for (const an of Object.values(AN)) {
    const x = renderAnalysis(an, { cats: CAT_DEF });
    assert.ok(x.pos.pf.startsWith("力道×位階：") && !/先看哪一項先改變/.test(x.pos.sum), x.pos.sum);
  }
});

const sweep = (fn) => { for (const c of Object.keys(FX)) { const all = bars(c); for (let back = 0; back <= 150; back += 5) {
  const B = all.slice(0, all.length - back), an = analyze(B, { tf: FX[c].tf, k0: Math.min(FX[c].k0, B.length - 1), ma: "sma", ma_n: [5, 10, 20], noVol: FX[c].noVol, mkt: FX[c].mkt, partial: FX[c].partial });
  if (an.ok) fn(an, c + "@" + back); } } };
const CMB = [CAT_DEF, CAT_KEYS, ["swing"], ["test"], ["pattern"], ["switch"], ["ma"], ["swing", "ma"], ["test", "switch"]];

t("受阻判讀那兩列、★ 一定看得到（D-30）：該列有勾到類別 → 一定在 pickLevels（每邊 ≤6）；超過上限換掉最遠、不是必帶的那列", () => {
  let nForced = 0;
  sweep((an, tag) => {
    const must = m.exports.mustRows(an);
    for (const on of CMB) {
      const rows = pickLevels(an, on);
      for (const s of ["R", "S"]) assert.ok(rows.filter((l) => l.side === s).length <= SHOW_MAX, tag);
      for (const l of must) if (l.cats.some((k) => on.includes(k))) {
        assert.ok(rows.includes(l), tag + " " + on.join() + " 必帶列不在表上：" + fmtRange(l.lo, l.hi, an.px));
        const a = an.levels.filter((x) => x.side === l.side && x.cats.some((k) => on.includes(k))).sort((x, y) => x.dist - y.dist);
        if (a.indexOf(l) >= SHOW_MAX) {
          nForced++;
          const side = rows.filter((x) => x.side === l.side), kept = side.filter((x) => !must.includes(x)), dropped = a.slice(0, SHOW_MAX).filter((x) => !side.includes(x));
          assert.ok(dropped.every((x) => !must.includes(x) && kept.every((k) => k.dist <= x.dist)), tag + " 換掉的是最遠的非必帶列");
        }
      }
    }
  });
  assert.ok(nForced >= 3, "樣本裡至少 3 次真的換列：" + nForced);
  const L = (d, star) => ({ side: "R", dist: d, star }), a = [1, 2, 3, 4, 5, 6, 7, 8].map((d) => L(d)), must = [a[7], a[1]];
  assert.deepStrictEqual(m.exports.capRows(a, must, 3).map((x) => x.dist), [1, 2, 8], "最遠的非必帶（3）被 8 換掉，必帶的 2 留著");
  assert.deepStrictEqual(m.exports.capRows(a, [a[6], a[7]], 3).map((x) => x.dist), [1, 7, 8], "兩列必帶都在範圍外：依序換掉 3、2");
  assert.deepStrictEqual(m.exports.capRows(a.slice(0, 2), [a[7]], 3).map((x) => x.dist), [1, 2], "必帶列不在這邊的清單裡就不管");
});

t("純均線列只顯示、不判讀（D-31）：不當最近壓力／支撐、受阻列、★、位階、力道×位階、接下來看；勾了均線照樣在表上", () => {
  let nNear = 0, nShown = 0;
  sweep((an, tag) => {
    const pm = m.exports.pureMA;
    for (const s of ["R", "S"]) {
      const a = an.levels.filter((l) => l.side === s), real = a.filter((l) => !pm(l)).sort((x, y) => x.dist - y.dist);
      if (a.slice().sort((x, y) => x.dist - y.dist)[0] && pm(a.slice().sort((x, y) => x.dist - y.dist)[0])) nNear++;
      assert.strictEqual(an[s], real[0] || null, tag + " 最近" + s + " 跳過純均線");
      assert.ok(!a.some((l) => l.star && pm(l)) && (!real.length || a.filter((l) => l.star).length === 1), tag + " ★ 不給純均線");
      const b = an.block[s];
      if (b) assert.ok(!pm(b.row), tag + " 受阻列不給純均線");
    }
    assert.ok(an.pos.R === null ? !an.R : an.pos.R.lo === an.R.lo, tag + " 位階＝最近壓力");
    assert.ok(!an.concl.pf.row || !pm(an.concl.pf.row), tag + " 力道×位階");
    const r = renderAnalysis(an, { cats: CAT_KEYS }), mas = r.levels.filter((x) => x.l && pm(x.l));
    nShown += mas.length;
    for (const x of mas) assert.ok(!r.next.some((n) => n.join().includes(x.px)) || an.levels.some((l) => !pm(l) && fmtRange(l.lo, l.hi, an.px) === x.px), tag + " 接下來看不寫純均線列 " + x.px);
  });
  assert.ok(nNear >= 10 && nShown >= 10, "樣本裡純均線列是最近一列 " + nNear + " 次、勾均線時表上有 " + nShown + " 列");
});

t("接下來看第三列（橫盤）只在兩顆 ★ 差 ≤3 ATR 時出（D-33）", () => {
  let big = 0, small = 0;
  sweep((an, tag) => {
    if (!an.starR || !an.starS) return;
    const r = renderAnalysis(an, { cats: CAT_KEYS }), mid = r.next.some((x) => /之間(橫盤|來回)/.test(x[0]));
    if (an.starR.lo - an.starS.hi > 3 * an.atr) { big++; assert.ok(!mid && r.next.length === 2, tag + " 差太遠不寫橫盤"); } else { small++; assert.ok(mid && r.next.length === 3, tag + " 差 ≤3 ATR 寫橫盤"); }
  });
  assert.ok(big >= 5 && small >= 5, "兩種都要有：" + big + "／" + small);
});

t("期交所即時價（D-35）：註腳只寫「資料：期交所（圖上最後一根是即時價）」，不再寫「最後一根還沒收」；沒有即時價照舊", () => {
  const an = AN.NQ11_4H;
  assert.ok(an.partial);
  const f1 = renderAnalysis(an, { cats: CAT_DEF, src: "期交所（圖上最後一根是即時價）" }).foot, f0 = renderAnalysis(an, { cats: CAT_DEF, src: "期交所" }).foot;
  assert.ok(!f1.includes("最後一根還沒收") && f1.endsWith("不是投資建議；資料：期交所（圖上最後一根是即時價）"), f1);
  assert.ok(f0.includes("最後一根還沒收，沒算進來") && f0.endsWith("資料：期交所"), f0);
});

// ── 12-04 Yoda 出門前「只改字、不動判定」D-36／D-37（fixture ta_analyze_bars_t5.json：NQ1! 日K、NVDA 日K）──
const FX5 = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "ta_analyze_bars_t5.json"), "utf8")).cases;
const AN5 = Object.fromEntries(Object.entries(FX5).map(([c, x]) => [c, analyze(x.bars.map(([t, o, h, l, c2, v]) => ({ t, o, h, l, c: c2, v })), { tf: x.tf, k0: x.k0, ma: "sma", ma_n: [5, 10, 20], noVol: x.noVol, mkt: x.mkt, partial: x.partial })]));
const FW = { 遞增: 1, 轉強: 1, 遞減: -1, 轉弱: -1 }, UNIT = { fut: "點", idx: "點", tw: "元", us: "美元" };
const isN = (x) => typeof x === "number" && x === x, numOf = (s) => Number(s.replace(/,/g, ""));
// D-41 力道證據句：「力道X：最近一段[太短不比，往前一段][，]項目 → 偏X」
const EV_RE = /^(多方|空方)力道(遞增|遞減|轉強|轉弱)：最近(?:([一兩三四五六七八九\d]+)段太短不比，往前一段|一段)(，)?(.*?) ?→ (偏多|偏空)$/;
const CN = { 一: 1, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
// D-42：kk＝最近那個不太短的段之後太短的段數、mm＝比較的兩段中間太短的段數（另寫，不叫 lib）
const skipOf = (f) => { const g = f.legs[f.legs.length - 1], g0 = f.legs[f.legs.length - 2], own = f.seq; return { kk: own.length - 1 - own.indexOf(g), mm: g0 ? own.indexOf(g) - own.indexOf(g0) - 1 : 0 }; };
const pwOf = (f) => { const { kk, mm } = skipOf(f); return mm ? "再往前一段" : kk ? "再前一段" : "前一段"; };
const noteOf = (f) => { const { kk, mm } = skipOf(f); return mm ? (kk ? "再前" : "前") + "零一兩三四五六七八九"[mm] + "段太短不比，" : ""; };
// 多根段的三項（獨立照 D-36／D-41 規則寫）：前一段 1 根時幅度寫「（前一段一根就漲／跌 Y 單位）」、每根不帶括號；最近段太短時括號寫「再前一段」
const evItems = (an, f, g, g0, u, up, vol) => { const P = (x) => fmtPx(x, an.px), pw = pwOf(f), nt = noteOf(f), one = g0 && g0.bars === 1;
  return "幅度 " + P(g.pts) + " " + u + (!g0 ? "" : one ? "（" + nt + pw + "一根就" + (up ? "漲 " : "跌 ") + P(g0.pts) + " " + u + "）" : "（" + nt + pw + " " + P(g0.pts) + "）")
    + "、每根 " + P(g.pb) + " " + u + (!g0 || one ? "" : "（" + pw + " " + P(g0.pb) + "）")
    + (vol ? "、量 " + g.vrAvg.toFixed(2) + " 倍" + (g0 && isN(g0.vrAvg) ? "（" + pw + " " + g0.vrAvg.toFixed(2) + "）" : "") : ""); };

t("偏多／偏空的力道證據句引三項（幅度、每根、量）各附前一段，而且至少一項的升降跟「遞增／遞減／轉強／轉弱」同向（D-36）", () => {
  let n = 0;
  for (const [c, an] of Object.entries({ ...AN, ...AN5 })) {
    const fx = FX[c] || FX5[c], r = renderAnalysis(an, { cats: CAT_DEF }), u = UNIT[fx.mkt];
    for (const s of r.bear.concat(r.bull)) {
      const mm = s.match(EV_RE);
      if (!mm) continue;
      n++;
      const f = an.force[mm[1] === "多方" ? "up" : "dn"], g = f.legs[f.legs.length - 1], g0 = f.legs[f.legs.length - 2];
      if (g.bars === 1) continue;   // 一根的段改寫法（D-39／D-41），另一支測
      assert.strictEqual(mm[3] ? CN[mm[3]] || +mm[3] : 0, skipOf(f).kk, c + " 最近幾段太短就寫幾段「太短不比，往前一段」（D-41／D-42）：" + s);
      assert.strictEqual(!!mm[3], !!f.short, c + " 最近那段太短才寫：" + s);
      assert.ok(!mm[4] && !/完整的/.test(s), c + " 多根段不加逗號、不寫「完整的」：" + s);
      assert.strictEqual(mm[5], evItems(an, f, g, g0, u, mm[1] === "多方", !(fx.noVol || !isN(g.vrAvg))), c + " 三項、各附前一段（前一段一根時幅度寫一根就漲／跌、每根不帶括號）：" + s);
      const w = FW[mm[2]] * (mm[1] === "多方" ? 1 : -1);
      assert.strictEqual(mm[6], w > 0 ? "偏多" : "偏空", c + " 方向：" + s);
      const pairs = [[g.pts, g0.pts], [g.pb, g0.pb]].concat(isN(g.vrAvg) && isN(g0.vrAvg) && !fx.noVol ? [[g.vrAvg, g0.vrAvg]] : []);
      assert.ok(pairs.some(([x, y]) => Math.sign(x - y) === FW[mm[2]]), c + " 至少一項跟力道字同向：" + s);
    }
  }
  assert.ok(n >= 4, "樣本裡力道證據句只有 " + n + " 句");
  const nq = renderAnalysis(AN5.NQ11_D, { cats: CAT_DEF });
  assert.ok(nq.bull.includes("空方力道遞減：最近一段幅度 2,110 點（前一段 3,721）、每根 1,055 點（前一段 532）、量 1.14 倍（前一段 1.20）→ 偏多"), nq.bull.join("\n"));
  const nq4 = renderAnalysis(AN.NQ11_4H, { cats: CAT_DEF });
  assert.ok(nq4.bear.includes("多方力道轉弱：最近一段太短不比，往前一段幅度 2,586 點（再前一段 2,161）、每根 144 點（再前一段 540）、量 0.81 倍（再前一段 1.39）→ 偏空"), "D-41 太短：" + nq4.bear.join("\n"));
  const nv = renderAnalysis(AN5.NVDA_D, { cats: CAT_DEF });
  assert.ok(nv.bear.some((s) => /^多方力道轉弱：最近一段幅度 [\d.]+ 美元（前一段一根就漲 [\d.]+ 美元）、每根 [\d.]+ 美元、量 [\d.]+ 倍（前一段 [\d.]+）→ 偏空$/.test(s)), nv.bear.join("\n"));
});

t("類別欄補沒勾的類別（D-37）：只勾均線時，合併列寫「（也是 X・Y）」、純均線列不寫；全勾時都不寫；圖上短名不變", () => {
  let merged = 0;
  for (const [c, an] of Object.entries({ ...AN, ...AN5 })) {
    for (const on of [["ma"], CAT_DEF, CAT_KEYS]) {
      const r = renderAnalysis(an, { cats: on });
      for (const x of r.levels) {
        if (x.side === "now") continue;
        const miss = x.l.cats.filter((k) => !on.includes(k) && k !== "ma");   // D-38：均線不列
        const shown = x.l.cats.some((k) => on.includes(k));
        if (!miss.length || !shown) { assert.strictEqual(x.also, "", c + " 沒有沒勾的類別就不補：" + x.px); continue; }
        assert.strictEqual(x.also, "（也是 " + m.exports.catOther(x.l, on) + "）", c + " " + x.px);
        if (on.length === 1) merged++;
      }
    }
  }
  assert.ok(merged >= 3, "只勾均線時的合併列只有 " + merged + " 列");
  const r = renderAnalysis(AN5.NVDA_D, { cats: ["ma"] }), s = r.levels.find((x) => x.l && x.l.star && x.side === "S");
  assert.ok(s && s.cat.startsWith("均線") && /^（也是 .*測試×\d/.test(s.also), "NVDA 日K 只勾均線：★ 支撐看得出還是測試區 " + JSON.stringify(s && [s.cat, s.also]));
  assert.ok(!/也是/.test(m.exports.catShort(s.l, ["ma"])), "圖上短名不補");
});

t("某一邊沒有推進段（一路單邊）時 renderAnalysis 不丟例外、那一邊不出力道證據句（12-04 第五輪驗證抓到）", () => {
  const up = Array.from({ length: 200 }, (_, i) => { const c = 100 + i; return { t: 1700000000 + i * 86400, o: c - 0.5, h: c + 0.6, l: c - 0.9, c, v: 1000 }; });
  const an = analyze(up, { tf: "D", k0: 199, ma: "sma", ma_n: [5, 10, 20] });
  assert.ok(an.ok);
  const empty = { ...an, force: { ...an.force, up: { ...an.force.up, legs: [] }, dn: { ...an.force.dn, legs: [] } } };
  for (const x of [an, empty]) { const r = renderAnalysis(x, { cats: CAT_DEF }); assert.ok(r.ok); assert.ok(![...r.bull, ...r.bear].some((s) => /力道.*最近/.test(s))); }
});

// ── 12-05 Yoda「全部做」只改字、不動判定 D-38～D-40 ──
const M = m.exports;
t("「也是」不列均線（D-38）：沒勾的只剩均線就不出括號；其他沒勾的照列；只勾均線時照樣補其他類別", () => {
  const sw = { cats: ["swing", "ma"], src: [{ k: "high", t: "2026-12-01" }, { k: "ma", ns: [20] }], N: 0 };
  const sw3 = { cats: ["swing", "test", "ma"], src: [{ k: "high", t: "2026-12-01" }, { k: "test", t: "2026-11-01", N: 4 }, { k: "ma", ns: [20] }], N: 4 };
  assert.strictEqual(M.alsoText(sw, ["swing"]), "", "反例：沒勾的只有均線 → 不出括號");
  assert.strictEqual(M.alsoText(sw3, ["swing"]), "（也是 測試×4）", "正例：其他沒勾的類別照列，均線拿掉");
  assert.strictEqual(M.alsoText(sw, ["ma"]), "（也是 高低點）", "正例：只勾均線時照樣補其他類別（D-37 原意）");
  assert.strictEqual(M.catOther(sw3, CAT_DEF), "", "勾了其他四類：只剩均線沒勾 → 空字串");
  let n = 0, maRows = 0;
  for (const [c, an] of Object.entries({ ...AN, ...AN5 })) for (const on of [["ma"], ["swing"], ["test"], ["pattern"], ["switch"], CAT_DEF]) for (const x of renderAnalysis(an, { cats: on }).levels) {
    if (x.side === "now") continue;
    assert.ok(!/均線/.test(x.also), c + " " + on + " " + x.px + " also 不該有均線：" + x.also);
    if (x.l.cats.includes("ma") && !on.includes("ma")) { maRows++; if (!x.also) n++; }
  }
  assert.ok(maRows >= 5 && n >= 1, "fixture 裡有均線沒勾的合併列 " + maRows + "、其中括號整個拿掉 " + n);
});

t("型態短名照實際（D-40）：雙底／雙頂／雙底頸線／雙頂頸線，不再寫「雙底・雙頂」；勾選框「型態」不變", () => {
  const row = (ks) => ({ cats: ["swing", "pattern"], src: [{ k: "low", t: "2026-12-01" }].concat(ks.map((k) => ({ k, t: "2026-11-01", t2: "2026-11-20" }))), N: 0 });
  assert.strictEqual(M.alsoText(row(["dbot"]), ["swing"]), "（也是 雙底）");
  assert.strictEqual(M.alsoText(row(["dtop_neck"]), ["swing"]), "（也是 雙頂頸線）");
  assert.strictEqual(M.alsoText(row(["dtop_neck", "dbot"]), ["swing"]), "（也是 雙底／雙頂頸線）", "同一列好幾種：固定順序用「／」接");
  assert.strictEqual(M.alsoText(row(["dbot"]), ["pattern"]), "（也是 高低點）", "反例：型態有勾就不在也是");
  assert.strictEqual(CATS.find((x) => x[0] === "pattern")[1], "型態", "勾選框標籤不變");
  assert.ok(!CATS.some((x) => x.includes("雙底・雙頂")));
  const PW = { dbot: "雙底", dtop: "雙頂", dbot_neck: "雙底頸線", dtop_neck: "雙頂頸線" };
  let n = 0;
  for (const [c, an] of Object.entries({ ...AN, ...AN5 })) for (const on of [["ma"], ["swing"], ["test"], ["switch"], CAT_KEYS]) {
    const r = renderAnalysis(an, { cats: on });
    assert.ok(!JSON.stringify(r).includes("雙底・雙頂"), c + " " + on);
    for (const x of r.levels) {
      if (x.side === "now" || !x.l.cats.includes("pattern") || on.includes("pattern") || !x.l.cats.some((k) => on.includes(k))) continue;   // D-44 強制列（沒勾到類別）類別欄照實際寫、沒有也是
      const NAT = { dbot: "S", dbot_neck: "R", dtop: "R", dtop_neck: "S" };   // D-43：反邊的補已站上的／已跌破的
      const want = Object.keys(PW).filter((k) => x.l.src.some((s) => s.k === k)).map((k) => (NAT[k] === x.l.side ? "" : x.l.side === "S" ? "已站上的" : "已跌破的") + PW[k]).join("／");
      assert.ok(x.also.includes(want) && !/型態/.test(x.also), c + " " + x.px + " 照實際型態 " + want + "：" + x.also);
      n++;
    }
  }
  assert.ok(n >= 5, "fixture 裡沒勾型態的型態列只有 " + n);
});

t("一根的段（D-39＋D-41）：「最近一段，一根就漲／跌 X（前一段 Y、每根 Z）」；前一段也一根／沒有前一段；量照舊；不再寫「一根走完」「完整的」", () => {
  const U = (an, c) => UNIT[(FX[c] || FX5[c]).mkt];
  let one = 0, multi = 0;
  for (const [c, an] of Object.entries({ ...AN, ...AN5 })) {
    const r = renderAnalysis(an, { cats: CAT_DEF }), u = U(an, c);
    assert.ok(!/一根走完|最近完整的/.test(JSON.stringify(r)), c + " 反例：舊說法不該再出現");
    for (const s of r.bear.concat(r.bull)) {
      const mm = s.match(EV_RE);
      if (!mm) continue;
      const up = mm[1] === "多方", f = an.force[up ? "up" : "dn"], g = f.legs[f.legs.length - 1], g0 = f.legs[f.legs.length - 2], P = (x) => fmtPx(x, an.px), pw = noteOf(f) + pwOf(f);
      if (g.bars === 1) {
        one++;
        const head = "一根就" + (up ? "漲 " : "跌 ") + P(g.pts) + " " + u + (!g0 ? "" : g0.bars === 1 ? "（" + pw + "也是一根 " + P(g0.pts) + " " + u + "）" : "（" + pw + " " + P(g0.pts) + " " + u + "、每根 " + P(g0.pb) + " " + u + "）");
        assert.ok(mm[4] === "，" && mm[5].startsWith(head) && !/幅度|、每根 [\d,.]+ (點|元|美元)（/.test(mm[5]), c + " 正例：" + s);
        assert.strictEqual(/、量 [\d.]+ 倍/.test(mm[5]), !(FX[c] || FX5[c]).noVol && isN(g.vrAvg), c + " 量那一項照舊：" + s);
      } else {
        multi++;
        assert.ok(!mm[4] && mm[5].startsWith("幅度 ") && mm[5].includes("、每根 "), c + " 反例（最近段 ≥2 根照 D-36）：" + s);
      }
    }
  }
  assert.ok(one >= 1 && multi >= 1, "fixture 裡一根段 " + one + "、多根段 " + multi);
  // 合成：fixture 碰不到的分支（前一段也一根、沒有前一段、最近段太短＋一根、最近段多根＋前一段一根）
  const an = AN5.NQ11_D, side = ["up", "dn"].find((k) => /^(inc|up|dec|down)$/.test(an.force[k].sum)), F = an.force[side], L = F.legs, wv = side === "up" ? "漲 " : "跌 ";
  const g = { ...L[L.length - 1], bars: 1, pb: L[L.length - 1].pts }, g0 = { ...L[L.length - 2], bars: 1, pb: L[L.length - 2].pts }, gm = L[L.length - 1], g0m = { ...L[L.length - 2], bars: 3, pb: L[L.length - 2].pts / 3 };
  const P = (x) => fmtPx(x, an.px), sent = (legs, short, seq) => { const x = { ...an, force: { ...an.force, [side]: { ...F, legs, short, seq: seq || (short ? legs.concat([short]) : legs) } } }; const r = renderAnalysis(x, { cats: CAT_DEF }); return r.bull.concat(r.bear).find((s) => /力道.*最近/.test(s) && s.startsWith(side === "up" ? "多方" : "空方")); };
  const s2 = sent([g0, g]), s1 = sent([g]);
  assert.ok(s2.includes("：最近一段，一根就" + wv + P(g.pts) + " 點（前一段也是一根 " + P(g0.pts) + " 點）"), s2);
  assert.ok(s1.includes("：最近一段，一根就" + wv + P(g.pts) + " 點") && !/一根就[漲跌] [\d,.]+ 點（/.test(s1), "沒有前一段不帶括號：" + s1);
  const sMulti1 = sent([g0, gm]);   // A3：最近段多根、前一段一根
  assert.ok(gm.bars > 1 && sMulti1.includes("：最近一段幅度 " + P(gm.pts) + " 點（前一段一根就" + wv + P(g0.pts) + " 點）、每根 " + P(gm.pb) + " 點、"), "前一段一根：幅度寫一根就漲／跌、每根不帶括號：" + sMulti1);
  assert.ok(!/每根 [\d,.]+ 點（/.test(sMulti1), "反例：每根不再帶前一段括號：" + sMulti1);
  assert.ok(sent([g0m, gm]).includes("、每根 " + P(gm.pb) + " 點（前一段 " + P(g0m.pb) + "）"), "反例：前一段多根照常帶每根括號");
  const sShort = sent([g0m, g], { ...g, bars: 1 });   // A2：最近段太短、往前一段是一根
  assert.ok(sShort.includes("：最近一段太短不比，往前一段，一根就" + wv + P(g.pts) + " 點（再前一段 " + P(g0m.pts) + " 點、每根 " + P(g0m.pb) + " 點）") && !/完整的/.test(sShort), sShort);
  const sShortM = sent([g0m, gm], { ...g, bars: 1 });
  assert.ok(sShortM.includes("：最近一段太短不比，往前一段幅度 " + P(gm.pts) + " 點（再前一段 " + P(g0m.pts) + "）"), sShortM);
});

t("圖上標籤只有頸線的型態列寫「雙底頸線／雙頂頸線」（D-41）；有雙底本體的照舊寫雙底；底頂都有寫型態；≤5 字", () => {
  const row = (ks) => ({ cats: ["pattern"], src: ks.map((k) => ({ k, t: "2026-11-01", t2: "2026-11-20" })), N: 0 });
  assert.strictEqual(M.catShort(row(["dbot_neck"]), ["pattern"]), "雙底頸線");
  assert.strictEqual(M.catShort(row(["dtop_neck"]), ["pattern"]), "雙頂頸線");
  assert.strictEqual(M.catShort(row(["dbot"]), ["pattern"]), "雙底", "反例：雙底本體不加頸線");
  assert.strictEqual(M.catShort(row(["dbot", "dbot_neck"]), ["pattern"]), "雙底", "反例：本體＋頸線照舊雙底");
  assert.strictEqual(M.catShort(row(["dbot_neck", "dtop_neck"]), ["pattern"]), "型態", "反例：底頂都有照舊型態");
  assert.strictEqual(M.catShort({ ...row(["dbot_neck"]), cats: ["test", "pattern"], N: 4 }, CAT_DEF), "測試×4", "反例：測試優先照舊");
  let n = 0;
  for (const [c, an] of Object.entries({ ...AN, ...AN5 })) for (const l of an.levels) {
    if (!l.cats.includes("pattern")) continue;
    const ps = l.src.filter((x) => /^dbot|^dtop/.test(x.k)), s = M.catShort(l, ["pattern"]);
    if (ps.length && ps.every((x) => x.k.endsWith("_neck")) && new Set(ps.map((x) => x.k)).size === 1) { n++; assert.strictEqual(s, ps[0].k === "dbot_neck" ? "雙底頸線" : "雙頂頸線", c); }
    assert.ok(s.length <= 5, c + " " + s);
  }
  assert.ok(n >= 1, "fixture 裡只有頸線的型態列只有 " + n);
});

// ── 12-05 Yoda「全部做」A6（D-42）──
t("每一段都用同一把尺判太短（D-42；1H／4H 根數 <3 或幅度 <1×那段最後一根 ATR、日K／週K 兩個都不到 D-32）：每個太短的段都在力道那行照時間列出、標「太短，不列入比較」；彙整只拿不太短的最近三段", () => {
  let nMid = 0, nLast = 0;
  for (const [c, an] of Object.entries({ ...AN, ...AN5 })) {
    const r = renderAnalysis(an, { cats: CAT_DEF });
    for (const g of an.legs) assert.strictEqual(!!g.short, an.tf === "1H" || an.tf === "4H" ? g.bars < 3 || g.pts < an.ind.ATR[g.i1] : g.bars < 3 && g.pts < an.ind.ATR[g.i1], c + " " + g.t0 + " short");
    for (const s of ["up", "dn"]) {
      const d = s === "up" ? 1 : -1, own = an.legs.filter((g) => g.dir === d), f = an.force[s], txt = s === "up" ? r.force.up : r.force.dn, lg = own[own.length - 1];
      assert.deepStrictEqual(f.legs, own.filter((g) => !g.short).slice(-3), c + " 彙整＝不太短的最近三段");
      assert.ok(f.short === (lg && lg.short ? lg : null), c + " short＝最近那段太短時是它");
      const st = f.legs.length ? own.indexOf(f.legs[0]) : Math.max(0, own.length - 3);
      assert.deepStrictEqual(f.seq, own.slice(st), c + " 力道那行：從比較用的第一段起照時間列");
      const parts = txt.replace(/^(多方|空方)：/, "").split(" → ");
      if (own.length) {
        assert.strictEqual(parts.length, f.seq.length, c + " 照列：" + txt);
        f.seq.forEach((g, j) => assert.strictEqual(parts[j].endsWith("（太短，不列入比較）"), !!g.short, c + " 每個太短的段都標：" + parts[j]));
      }
      if (f.legs.length >= 2 && f.seq.slice(f.seq.indexOf(f.legs[0])).some((g) => g.short && f.seq.indexOf(g) < f.seq.indexOf(f.legs[f.legs.length - 1]))) nMid++;
      if (lg && lg.short) nLast++;
    }
  }
  assert.ok(nLast >= 1, "fixture 裡最近那段太短 " + nLast);
  // 往回切（fixture 最後一根碰不到的分支）：比較的兩段中間夾太短的段（mm）、最近好幾段太短（kk）；證據句照實際段數寫
  const cut = (c, back) => { const B = bars(c).slice(0, 400 - back); return analyze(B, { tf: FX[c].tf, k0: Math.min(FX[c].k0, B.length - 1), ma: "sma", ma_n: [5, 10, 20], noVol: FX[c].noVol, mkt: FX[c].mkt }); };
  const want = [["NQ11_4H", 50, "up", 0, 3], ["NQ11_4H", 45, "up", 1, 3], ["NQ11_4H", 135, "dn", 0, 1], ["IDX_TWII_1H", 50, "up", 2, 1], ["IDX_TWII_1H", 70, "up", 1, 1]];
  for (const [c, back, s, kk, mm] of want) {
    const an = cut(c, back), f = an.force[s], g = f.legs[f.legs.length - 1], g0 = f.legs[f.legs.length - 2], up = s === "up";
    assert.deepStrictEqual(skipOf(f), { kk, mm }, c + "@-" + back + " " + s);
    assert.ok(f.seq.slice(f.seq.indexOf(g0) + 1, f.seq.indexOf(g)).every((x) => x.short) && f.seq.slice(f.seq.indexOf(g) + 1).every((x) => x.short), "中間、後面跳過的都是太短的段");
    const r = renderAnalysis(an, { cats: CAT_DEF }), ev = r.bull.concat(r.bear).find((x) => x.startsWith((up ? "多方" : "空方") + "力道") && /最近/.test(x)), mt = ev && ev.match(EV_RE);
    assert.ok(mt, c + "@-" + back + " 有證據句：" + ev);
    assert.strictEqual(mt[3] ? CN[mt[3]] : 0, kk, "句首照實際寫最近幾段太短：" + ev);
    assert.ok(g.bars > 1 && mt[5] === evItems(an, f, g, g0, UNIT[FX[c].mkt], up, !FX[c].noVol && isN(g.vrAvg)), "三項：" + ev);
    const n1 = "（" + (kk ? "再前" : "前") + "零一兩三四五六七八九"[mm] + "段太短不比，再往前一段 ";
    assert.ok(ev.split(n1).length === 2 && !ev.includes("（前一段 ") && !ev.includes("（再前一段 "), "中間跳過的段在第一個括號講一次、之後括號都寫再往前一段：" + ev);
    assert.strictEqual(r[ "force"][s].split("（太短，不列入比較）").length - 1, f.seq.filter((x) => x.short).length, "力道那行每個太短的段都標");
    nMid++;
  }
  // 反例：沒跳過任何段 → 照舊「（前一段 Y）」
  const plain = renderAnalysis(AN5.NQ11_D, { cats: CAT_DEF }).bull.find((x) => x.startsWith("空方力道"));
  assert.ok(/：最近一段幅度 .*（前一段 [\d,]+）/.test(plain) && !/太短|再往前/.test(plain), plain);
  // 反例：舊規則（只看最近那一段）會把中間太短的段拿去比；新規則不會
  const d42 = Object.values(AN).concat(Object.values(AN5)).flatMap((an) => ["up", "dn"].map((s) => an.force[s])).filter((f) => f.legs.length);
  assert.ok(d42.every((f) => !f.legs.some((g) => g.short)), "彙整裡不會有太短的段");
});

// ── 12-05 A3（D-43）型態角色互換註明 ──
t("型態出現在跟天然角色相反的一邊補「已站上的／已跌破的」（D-43）：也是、出處、結論／證據句；天然那一邊不補；圖上標籤不補；不疊括號", () => {
  const row = (k, side, cats = ["swing", "pattern"]) => ({ side, cats, src: [{ k: "low", t: "2026-12-01" }, { k, t: "2026-11-02", t2: "2026-11-20" }], N: 0, lo: 1, hi: 1 });
  const W = { dbot: ["雙底", "S"], dbot_neck: ["雙底頸線", "R"], dtop: ["雙頂", "R"], dtop_neck: ["雙頂頸線", "S"] };
  for (const [k, [nm, nat]] of Object.entries(W)) for (const side of ["R", "S"]) {
    const pre = side === nat ? "" : side === "S" ? "已站上的" : "已跌破的", l = row(k, side);
    assert.strictEqual(M.alsoText(l, ["swing"]), "（也是 " + pre + nm + "）", k + " 在" + side + (pre ? " 正例" : " 反例（天然那一邊不補）"));
    assert.ok(M.srcText(l, "D", "2026-12-04", ["pattern"]).includes(pre + nm) && (pre || !/已站上|已跌破/.test(M.srcText(l, "D", "2026-12-04", ["pattern"]))), k + side + " 出處：" + M.srcText(l, "D", "2026-12-04", ["pattern"]));
    assert.ok(!/已站上|已跌破/.test(M.catShort(l, ["pattern"])), "圖上標籤不補：" + M.catShort(l, ["pattern"]));
  }
  const two = { side: "S", cats: ["test", "pattern"], N: 4, lo: 1, hi: 1, src: [{ k: "test", t: "2026-11-01", N: 4 }, { k: "dbot", t: "2026-11-02", t2: "2026-11-20" }, { k: "dtop_neck", t: "2026-11-10" }, { k: "dtop", t: "2026-11-03", t2: "2026-11-21" }] };
  assert.strictEqual(M.alsoText(two, ["test"]), "（也是 雙底／已站上的雙頂／雙頂頸線）", "同一列好幾種：只有反邊的補");
  // 結論「但是」與證據句的價位短說法（lvDesc）：把 NQ 4H 正在測的那列換成撐那邊的雙頂
  const an = AN.NQ11_4H, B = an.concl.but;
  assert.ok(B && B.k === "level", "NQ 4H 但是＝正在測的強撐壓");
  const fake = { ...B.lv, side: "S", N: 0, cats: ["pattern"], src: [{ k: "dtop", t: "2026-11-02", t2: "2026-11-20" }] };
  const c1 = renderAnalysis({ ...an, concl: { ...an.concl, but: { ...B, side: "S", lv: fake } } }, { cats: CAT_DEF }).concl;
  assert.ok(c1.includes("這道已站上的雙頂支撐"), c1);
  const c2 = renderAnalysis({ ...an, concl: { ...an.concl, but: { ...B, side: "R", lv: { ...fake, side: "R" } } } }, { cats: CAT_DEF }).concl;
  assert.ok(c2.includes("這道雙頂壓力") && !/已站上|已跌破/.test(c2), "反例：雙頂在壓那邊不補：" + c2);
  // fixture：有反邊型態的列都補、天然邊都不補；整份字沒有「（已站上）」「（已跌破）」也沒有括號疊括號的「也是」
  let n = 0;
  for (const [c, a] of Object.entries({ ...AN, ...AN5 })) for (const on of [["ma"], ["swing"], ["test"], CAT_KEYS]) {
    const r = renderAnalysis(a, { cats: on }), js = JSON.stringify(r);
    assert.ok(!/（已站上）|（已跌破）/.test(js), c + " 不用括號版");
    for (const x of r.levels) {
      if (x.side === "now") continue;
      assert.ok(!/（也是 [^）]*（/.test(x.also), c + " 不疊括號：" + x.also);
      for (const s of x.l.src) if (W[s.k] && (x.also + x.src).includes(W[s.k][0])) {
        const sw = W[s.k][1] !== x.l.side;
        if (sw) { n++; assert.ok((x.also + x.src).includes((x.l.side === "S" ? "已站上的" : "已跌破的") + W[s.k][0]), c + " " + x.px + " 反邊要補：" + x.also + " | " + x.src); }
      }
    }
  }
  assert.ok(n >= 1, "fixture 裡反邊型態只有 " + n);
});

// ── 12-05 A4（D-44）文字講到的價位一定進表 ──
const KEYS5 = ["swing", "test", "pattern", "switch", "ma"], ALL32 = Array.from({ length: 32 }, (_, b) => KEYS5.filter((_, i) => b & (1 << i)));
// 文字裡出現的價位字（前後不接數字、逗點、小數點、～）對到哪幾列（另寫，不叫 textRows）
const citedRows = (an, r) => {
  const txt = [r.concl, r.block.up, r.block.dn, r.pos.dist, r.pos.pf, r.pos.sum, ...r.bear, ...r.bull, ...r.next.flat()].join("\n");
  return an.levels.filter((l) => { const p = fmtRange(l.lo, l.hi, an.px), k = txt.indexOf(p); if (k < 0) return false;
    for (let i = k; i >= 0; i = txt.indexOf(p, i + 1)) { const a = txt[i - 1] || " ", b = txt[i + p.length] || " "; if (!/[\d,.～]/.test(a) && !/[\d,.～]/.test(b)) return true; } return false; });
};
t("面板文字講到的支撐壓力一定在面板關鍵價位＝圖下表（D-44）：32 種勾法（含只勾均線、全不勾）都 0 漏；類別欄照實際寫；每邊 ≤6、強制列優先；圖上照舊只畫有勾的", () => {
  let forced = 0, evict = 0;
  for (const [c, an] of Object.entries({ ...AN, ...AN5 })) for (const on of ALL32) {
    const r = renderAnalysis(an, { cats: on }), rows = r.levels.filter((x) => x.side !== "now"), ls = rows.map((x) => x.l), tbl = m.exports.tableLevels(an, on), plain = pickLevels(an, on);
    assert.deepStrictEqual(ls, tbl, c + " 面板＝表");
    const need = [an.R, an.S, an.starR, an.starS, an.block.R && an.block.R.row, an.block.S && an.block.S.row].filter(Boolean).concat(citedRows(an, r));
    for (const l of need) assert.ok(ls.includes(l), c + " " + on.join("+") + " 文字講到 " + fmtRange(l.lo, l.hi, an.px) + " 卻不在表上");
    for (const s of ["R", "S"]) assert.ok(ls.filter((l) => l.side === s).length <= SHOW_MAX, c + " 每邊 ≤6");
    assert.ok(plain.every((l) => l.cats.some((k) => on.includes(k))), c + " 圖上用的那份只有勾到類別的列");
    for (const x of rows) if (!x.l.cats.some((k) => on.includes(k))) {
      forced++;
      assert.ok(need.includes(x.l), c + " 沒勾到類別的列只能是文字講到的：" + x.px);
      assert.strictEqual(x.cat, m.exports.catName(x.l, false, x.l.cats), c + " 類別欄照實際類別：" + x.cat);
      assert.strictEqual(x.also, "", "照實際寫了就沒有也是");
    }
    for (const s of ["R", "S"]) {   // 強制列優先：被擠掉的只會是比留下來的非強制列更遠的非強制列
      const cand = an.levels.filter((l) => l.side === s && l.cats.some((k) => on.includes(k))).sort((p, q) => p.dist - q.dist), kept = ls.filter((l) => l.side === s);
      const out = cand.filter((l) => !kept.includes(l)), keptFree = kept.filter((l) => !need.includes(l));
      if (out.length && kept.some((l) => need.includes(l) && !l.cats.some((k) => on.includes(k)))) evict++;
      assert.ok(out.every((l) => !need.includes(l) && keptFree.every((k) => k.dist <= l.dist)), c + " " + s + " 擠掉的是最遠的非強制列");
    }
  }
  assert.ok(forced >= 20, "沒勾到類別、因為文字講到才列的列 " + forced);
  const nv = renderAnalysis(AN5.NVDA_D, { cats: ["ma"] });   // 12-05 審查例：只勾均線時「放量跌破 X」的 X 在表裡找得到、現價下面有支撐
  const at = nv.levels.findIndex((x) => x.side === "now");
  assert.ok(nv.levels.slice(at + 1).some((x) => x.l === AN5.NVDA_D.starS && !/^均線$/.test(x.cat)), "NVDA 只勾均線：★ 支撐在表上、類別照實際寫");
  const none = renderAnalysis(AN.NQ11_4H, { cats: [] });
  assert.ok(none.levels.length > 1 && pickLevels(AN.NQ11_4H, []).length === 0, "反例：全不勾時圖上一條都不畫，面板／表只列文字講到的");
});

console.log(fails ? "FAILED " + fails : "all passed");
process.exit(fails ? 1 : 0);
