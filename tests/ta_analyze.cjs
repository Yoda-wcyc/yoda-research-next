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
const { analyze, renderAnalysis, keyLevels, KEY_MAX, CAT_DEF, CAT_KEYS, CATS, fmtPx, fmtRange, vrText } = m.exports, M = m.exports;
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
  assert.ok(renderAnalysis(b4, { cats: CAT_DEF }).foot.includes("根湊不到，改用前 20 根）"), "註腳標前 20 根");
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

t("類別勾選（D-45 三撐三壓）：只挑有勾類別的列、每邊 ≤3、由上到下照價位；全不勾＝沒有；純均線列只在只勾均線時進", () => {
  for (const an of Object.values(AN)) {
    const def = keyLevels(an, CAT_DEF), all = keyLevels(an, CAT_KEYS), none = keyLevels(an, []);
    assert.strictEqual(none.length, 0);
    assert.ok(def.every((l) => l.cats.some((k) => CAT_DEF.includes(k))) && !def.some(M.pureMA), "預設不含純均線列");
    assert.ok(!all.some(M.pureMA), "勾了其他類別時純均線列不進");
    for (const a of [def, all]) for (const s of ["R", "S"]) assert.ok(a.filter((l) => l.side === s).length <= KEY_MAX);
    assert.ok(def.every((l, i) => !i || def[i - 1].hi >= l.hi), "由上到下照價位");
    const onlyMa = keyLevels(an, ["ma"]);
    assert.ok(onlyMa.length >= 1 && onlyMa.every((l) => l.cats.includes("ma")), "只勾均線");
  }
  assert.strictEqual(KEY_MAX, 3);
  assert.deepStrictEqual(CATS.map((x) => x[1]), ["波段高低點", "多次測試區", "型態", "支撐壓力互換", "均線"]);
  assert.deepStrictEqual(CAT_DEF, ["swing", "test", "pattern", "switch"]);
});

t("文字（D-45 精簡版）：結論一句＋但是、力道兩行、受阻 1～2 行、位階 3 行、偏多／偏空各 ≤3、價位千分位、現價一列在中間、註腳；不出現操作字、前一段、也是", () => {
  const BAN = /買進|賣出|加碼|減碼|停損|停利|建議|應該|進場|出場|放空|做多|做空|翻多|翻空|機率|前一段|也是|undefined|NaN/;
  for (const [c, an] of Object.entries(AN)) {
    const r = renderAnalysis(an, { cats: CAT_DEF });
    assert.ok(r.ok && /^大方向(偏多|偏空|中性)，短線(偏多|偏空|中性)(、(多方|空方)力道\S+)?。$/.test(r.concl) && /^但是.+。$/.test(r.but), c + " 結論：" + r.concl + r.but);
    assert.ok(r.force.length === 2 && r.force[0].startsWith("多方：") && r.force[1].startsWith("空方："), c + " 力道");
    assert.ok(r.block.length >= 1 && r.block.length <= 2 && r.pos.length === 3 && r.pos[1].startsWith("MACD") && r.pos[1].includes("；KD") && r.pos[2].startsWith("合起來"), c + " 受阻／位階");
    assert.ok(r.bear.length + r.bull.length >= 2 && r.bear.length <= 3 && r.bull.length <= 3 && [...r.bear, ...r.bull].every((x) => /(→ |，)(偏多|偏空)$/.test(x)), c + " 偏多／偏空都寫成 價＋量 → 偏X");
    assert.ok(r.next.length >= 1 && r.next.length <= 3, c + " 接下來看 1～3 列");
    const at = r.levels.findIndex((x) => x.side === "now");
    assert.ok(at >= 0 && r.levels.slice(0, at).every((x) => x.side === "R") && r.levels.slice(at + 1).every((x) => x.side === "S"), c + " 現價一列在中間");
    if (an.px >= 1000) assert.ok(r.levels.every((x) => /^[\d,～]+$/.test(x.px) && (!/\d{4}/.test(x.px.replace(/,/g, "")) || x.px.includes(","))), c + " 千分位：" + r.levels.map((x) => x.px));
    assert.ok(r.foot.includes("算到 " + an.t.slice(5, 10)) && r.foot.endsWith("規則自動整理，不是投資建議") && r.foot.includes("最後一根沒收不算") === !!FX[c].partial, c + " 註腳：" + r.foot);
    assert.ok(renderAnalysis(an, { cats: CAT_DEF, src: "Yahoo Finance" }).foot.endsWith("不是投資建議；資料：Yahoo Finance"), c + " 註腳最後寫資料來源（頁面傳進來才寫）");
    const all = JSON.stringify({ ...r, levels: r.levels.map(({ l, ...x }) => x) }).replace("不是投資建議", "");
    assert.ok(!BAN.test(all), c + " 出現：" + (all.match(BAN) || [])[0]);
  }
});

t("無量模式（^TWII 1H 全沒量）：量比全空、沒有 ◆、受阻寫不判讀、註腳寫明；不報錯", () => {
  const an = AN.IDX_TWII_1H;
  assert.ok(an.ok && an.noVol && an.vol.vr.every((x) => x == null) && !an.levels.some((l) => l.conf));
  const r = renderAnalysis(an, { cats: CAT_KEYS });
  assert.ok(r.foot.includes("沒有成交量，量價不判讀") && !r.foot.includes("量比"), r.foot);
  assert.ok(!/倍/.test(r.force.join("")) && !r.next.some((x) => x[0].includes("放量") || x[0].includes("量縮")), "無量不寫量比、接下來看不寫放量／量縮");
  assert.deepStrictEqual(r.block, ["這檔沒有成交量，受阻的量價不判讀"], "受阻一行寫不判讀");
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
  assert.ok(an.pos.div && an.pos.div.dir === -1 && an.pos.div.a.t === "2026-12-01 14:00" && an.pos.div.b.t === "2026-12-03 10:00", "4H 頂背離：" + r.pos[2]);
  // D-28：進行中的低點就在最後一根、不算轉折 → 看最後一個已確認的波段點（27,793 高點）所在的壓力列；D-34 後 10:00 那根不算爆量 → 碰到後量縮又往下＝衰竭
  const b = an.block.R, m0 = b.met[b.met.length - 1];
  assert.ok(an.zz.tent && an.zz.tent.type === "L" && an.zz.tent.i === an.n - 1 && b.row === top && b.cls === "exhaust" && b.bias === -1, "多方受阻看 27,793 那列：" + b.cls);
  assert.ok(m0.t === "2026-12-03 10:00" && !("hit" in m0) && Math.abs(m0.up - 0.54) < 0.01 && Math.abs(m0.pos - 0.46) < 0.01 && b.avg < 1, JSON.stringify(m0));
  assert.deepStrictEqual(r.block, ["多方在 27,680～27,869 攻不上去、量縮往下 → 衰竭，偏空"], "D-45：只寫有訊號的那一邊");
  // D-29：多方最近那段（12-03 06:00→10:00 一根 781 點）太短不比，彙整看前面三段
  const fu = an.force.up;
  assert.ok(fu.short && fu.short.t0 === "2026-12-03 06:00" && fu.short.bars === 1 && !fu.short.tail && fu.sum !== "up", "多方太短：" + fu.sum);
  assert.strictEqual(r.force[0], "多方：每根平均漲 540 → 144 點，量也縮（1.4 → 0.8 倍）→ 力道轉弱（最近 1 小段太短，還不算）", "D-46：只列最近兩段、寫明每根平均、量附倍數；太短的段不列、句尾註明");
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

t("類別勾選也管圖上短名、面板類別與出處：只勾波段高低點時，圖上標籤寫高低點、面板類別照實際寫前高／前低（D-46），出處不寫測過", () => {
  const an = AN.NQ11_4H, on = ["swing"];
  const rows = keyLevels(an, on);
  assert.ok(rows.length > 0);
  for (const l of rows) {
    assert.strictEqual(M.catShort(l, on), "高低點");
    const hi = l.src.some((x) => x.k === "high"), lw = l.src.some((x) => x.k === "low");
    assert.strictEqual(M.catKey(l, on), hi && !lw ? "前高" : lw && !hi ? "前低" : "高低點", "D-46 面板類別照實際的高點／低點");
    assert.ok(!/測試|雙底|雙頂|互換/.test(M.catName(l, false, on)), M.catName(l, false, on));
    assert.ok(!/測過/.test(M.srcText(l, an.tf, an.t, on) + M.srcKey(l, an.tf, an.t, on)), M.srcKey(l, an.tf, an.t, on));
  }
  const r = renderAnalysis(an, { cats: on });
  assert.ok(r.levels.filter((x) => x.side !== "now").every((x) => /^(前高|前低|高低點)$/.test(x.cat)));
});

t("圖上短名不會太長（12-04 審查：雙底、雙頂都有寫「型態」，不寫「雙底・雙頂」，不然右緣會切掉 ◆★）：所有 fixture、各種勾法 ≤ 5 字", () => {
  const combos = [["pattern"], ["swing", "pattern", "switch"], ["pattern", "ma"], CAT_DEF, m.exports.CAT_KEYS];
  for (const [c, an] of Object.entries(AN)) for (const on of combos) for (const l of an.levels) {
    if (!l.cats.some((k) => on.includes(k))) continue;
    const s = m.exports.catShort(l, on);
    assert.ok(s.length <= 5 && !s.includes("・"), c + " " + on.join() + " → " + s);
  }
});

t("沒量（^TWII 1H）不寫放量／量縮；位階第三行講出合起來是疊加、矛盾還是只有一項", () => {
  const r = renderAnalysis(AN.IDX_TWII_1H, { cats: CAT_DEF });
  assert.ok(!/放量|量縮|量也|量卻|量反而|量持平/.test(JSON.stringify({ ...r, levels: [] })), r.force.join("\n"));
  for (const an of Object.values(AN)) {
    const x = renderAnalysis(an, { cats: CAT_DEF });
    assert.ok(/^合起來(偏多：|偏空：|兩邊拉扯：|只有|沒有明顯的方向)/.test(x.pos[2]) && !/力道×位階|疊加|矛盾|時的力道/.test(x.pos.join("")), x.pos[2]);   // D-46：疊加／矛盾改白話，「接近壓力時的力道」寫完整
  }
});

const sweep = (fn) => { for (const c of Object.keys(FX)) { const all = bars(c); for (let back = 0; back <= 150; back += 5) {
  const B = all.slice(0, all.length - back), an = analyze(B, { tf: FX[c].tf, k0: Math.min(FX[c].k0, B.length - 1), ma: "sma", ma_n: [5, 10, 20], noVol: FX[c].noVol, mkt: FX[c].mkt, partial: FX[c].partial });
  if (an.ok) fn(an, c + "@" + back); } } };
const CMB = [CAT_DEF, CAT_KEYS, ["swing"], ["test"], ["pattern"], ["switch"], ["ma"], ["swing", "ma"], ["test", "switch"]];

t("三撐三壓（D-45）：每邊 ≤3；★、受阻那兩列有勾到類別就一定在；挑法照重要度（★ → 受阻 → 最近 → ◆ → 類別數 → 測過次數 → 離現價近）", () => {
  let nCut = 0, nOv = 0;
  sweep((an, tag) => {
    for (const on of CMB) {
      const rows = keyLevels(an, on), onlyMa = on.length === 1 && on[0] === "ma", blk = [an.block.R && an.block.R.row, an.block.S && an.block.S.row];
      const elig = (l) => l.cats.some((k) => on.includes(k)) && (onlyMa || !M.pureMA(l));
      for (const l of [an.starR, an.starS, ...blk]) if (l && elig(l)) assert.ok(rows.includes(l), tag + " " + on.join() + " ★／受阻列不在：" + fmtRange(l.lo, l.hi, an.px));
      // 另寫的排序（不叫 lib）
      const rk = (l) => [l.star ? 0 : 1, blk.includes(l) ? 0 : 1, l === an.R || l === an.S ? 0 : 1, l.conf ? 0 : 1, -l.cats.filter((k) => k !== "ma" && on.includes(k)).length, -(l.N || 0), l.dist];
      const cmp = (x, y) => { const a = rk(x), b = rk(y); for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; }, byPx = (x, y) => y.hi - x.hi || y.lo - x.lo;
      for (const s of ["R", "S"]) {
        const cand = an.levels.filter((l) => l.side === s && elig(l));
        const must = (l) => l.star || blk.includes(l) || l === an.R || l === an.S, k = [];   // D-46：同一邊重疊的只留排在前面的（必帶列不跳過）
        for (const l of cand.slice().sort(cmp)) if (k.length < 3 && (must(l) || !k.some((x) => l.lo <= x.hi && l.hi >= x.lo))) k.push(l);
        assert.deepStrictEqual(rows.filter((l) => l.side === s), k.sort(byPx), tag + " " + on.join() + " " + s + " 挑法");
        if (k.length < Math.min(3, cand.length)) nOv++;
        if (cand.length > 3) nCut++;
      }
    }
  });
  assert.ok(nCut >= 50 && nOv >= 5, "樣本裡真的要挑（候選 >3）的只有 " + nCut + "、因重疊少列 " + nOv);
  // 合成：★、受阻列、最近、◆、類別數、測過次數的取捨；純均線列
  const L = (o) => ({ side: "S", cats: ["swing"], N: 0, conf: null, star: false, src: [], lo: 100 - o.dist, hi: 100 - o.dist, ...o });
  const a = L({ dist: 1 }), b = L({ dist: 2, conf: { kind: "S" } }), c = L({ dist: 3, cats: ["swing", "test"], N: 4 }), d = L({ dist: 4, cats: ["test"], N: 9 }), e = L({ dist: 9, star: true }), ma = L({ dist: 0.5, cats: ["ma"] });
  const fake = (blkS, S) => ({ ok: true, levels: [ma, a, b, c, d, e], block: { R: null, S: blkS ? { row: blkS } : null }, R: null, S });
  assert.deepStrictEqual(keyLevels(fake(d, a), CAT_KEYS), [a, d, e], "★ → 受阻列 → 最近，◆ 被擠掉");
  assert.deepStrictEqual(keyLevels(fake(null, a), CAT_DEF), [a, b, e], "沒有受阻列：★ → 最近 → ◆");
  assert.deepStrictEqual(keyLevels(fake(null, null), CAT_DEF.slice(0, 2)), [b, c, e], "★ → ◆ → 類別數多");
  assert.deepStrictEqual(keyLevels({ ...fake(null, null), levels: [a, d] }, CAT_DEF), [a, d], "不到 3 列就全列");
  assert.deepStrictEqual(keyLevels(fake(null, null), ["ma"]), [ma], "只勾均線：純均線列才進");
  const ov = L({ dist: 2.5, lo: 96.5, hi: 98.5, conf: { kind: "S" } });   // 跟 b（98）、c（97）重疊，◆ 排在 c 前面
  assert.deepStrictEqual(keyLevels({ ...fake(null, a), levels: [a, b, ov, c, d, e] }, CAT_DEF), [a, b, e], "D-46：重疊的 ov 被跳過，換下一個（c 也跟 b 重疊，d 再被 3 列上限擋下）");
  const kv = keyLevels({ ...fake(null, ov), levels: [a, b, ov, c, d, e] }, CAT_DEF);
  assert.ok(kv.includes(ov) && kv.includes(e), "D-46：最近撐壓（ov）就算跟別列重疊也一定在");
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
    assert.ok(!keyLevels(an, CAT_KEYS).some(pm), tag + " 勾了其他類別時純均線列不進三撐三壓（D-45）");
    const r = renderAnalysis(an, { cats: ["ma"] }), mas = r.levels.filter((x) => x.l && pm(x.l));
    nShown += mas.length;
    for (const x of mas) assert.ok(!r.next.concat([r.pos[0]]).some((n) => [].concat(n).join().includes(x.px)) || an.levels.some((l) => !pm(l) && fmtRange(l.lo, l.hi, an.px) === x.px), tag + " 接下來看、位階不寫純均線列 " + x.px);
  });
  assert.ok(nNear >= 10 && nShown >= 10, "樣本裡純均線列是最近一列 " + nNear + " 次、只勾均線時表上有 " + nShown + " 列");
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
  assert.ok(!f1.includes("最後一根沒收") && f1.endsWith("不是投資建議；資料：期交所（圖上最後一根是即時價）"), f1);
  assert.ok(f0.includes("最後一根沒收不算") && f0.endsWith("資料：期交所"), f0);
});

// ── 12-04 Yoda 出門前「只改字、不動判定」D-36／D-37（fixture ta_analyze_bars_t5.json：NQ1! 日K、NVDA 日K）──
const FX5 = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "ta_analyze_bars_t5.json"), "utf8")).cases;
const AN5 = Object.fromEntries(Object.entries(FX5).map(([c, x]) => [c, analyze(x.bars.map(([t, o, h, l, c2, v]) => ({ t, o, h, l, c: c2, v })), { tf: x.tf, k0: x.k0, ma: "sma", ma_n: [5, 10, 20], noVol: x.noVol, mkt: x.mkt, partial: x.partial })]));
const FW = { 遞增: 1, 轉強: 1, 遞減: -1, 轉弱: -1 }, UNIT = { fut: "點", idx: "點", tw: "元", us: "美元" };
const isN = (x) => typeof x === "number" && x === x, numOf = (s) => Number(s.replace(/,/g, ""));
const skipOf = (f) => { const g = f.legs[f.legs.length - 1], g0 = f.legs[f.legs.length - 2], own = f.seq; return { kk: own.length - 1 - own.indexOf(g), mm: g0 ? own.indexOf(g) - own.indexOf(g0) - 1 : 0 }; };
const SUMZ = { inc: "遞增", dec: "遞減", up: "轉強", down: "轉弱", flat: "持平" };
t("力道兩行（D-45／D-46）：「多方：每根平均漲 A → B 點，量也縮（x → y 倍）→ 力道X」只列最近兩段；每根跟結論反方向、整段幅度同向時改寫整段幅度＋「只是每根更快／更慢」；量的也／卻照結論方向；太短的段不列、句尾註明幾段；≤50 字", () => {
  let n = 0, nPts = 0, nNote = 0, nFew = 0;
  const chk = (an, tag, u) => {
    const r = renderAnalysis(an, { cats: CAT_DEF });
    for (const s of ["up", "dn"]) {
      const f = an.force[s], line = r.force[s === "up" ? 0 : 1], a = f.legs, P = (x) => fmtPx(x, an.px), head = s === "up" ? "多方：" : "空方：";
      assert.ok(M.zhLen(line) <= 50 && !/太短，不列入比較|\d\d-\d\d/.test(line), tag + " ≤50 字、不列每段時間戳：" + line);
      if (!an.legs.some((g) => g.dir === (s === "up" ? 1 : -1))) { assert.ok(line.includes("沒有完整的"), line); continue; }
      if (a.length < 2) { nFew++; assert.ok(line.startsWith(head + "能比的段不到兩段，看不出變化"), line); continue; }
      n++;
      const g = a[a.length - 1], g0 = a[a.length - 2], dir = { inc: 1, up: 1, dec: -1, down: -1 }[f.sum] || 0;
      const showPts = dir && Math.sign(g.pb - g0.pb) !== dir && Math.sign(g.pts - g0.pts) === dir;
      const dv = an.noVol || !isN(g.vrAvg) || !isN(g0.vrAvg) ? null : Math.sign(g.vrAvg - g0.vrAvg);
      const vw = dv == null ? "" : dv === 0 ? "，量持平" : !dir ? (dv > 0 ? "，量放大" : "，量縮") : dv > 0 ? (dir > 0 ? "，量也放大" : "，量反而放大") : dir < 0 ? "，量也縮" : "，量卻縮";
      const sq = f.seq, kk = sq.length - 1 - sq.indexOf(g), mm = sq.slice(sq.indexOf(a[0]), sq.indexOf(g)).filter((x) => x.short).length;
      const vb = s === "up" ? "漲" : "跌", f1 = (x) => x.toFixed(1), f2 = (x) => x.toFixed(2);
      const vn = !vw ? "" : f1(g0.vrAvg) !== f1(g.vrAvg) ? "（" + f1(g0.vrAvg) + " → " + f1(g.vrAvg) + " 倍）" : f2(g0.vrAvg) !== f2(g.vrAvg) ? "（" + f2(g0.vrAvg) + " → " + f2(g.vrAvg) + " 倍）" : "";
      const main = showPts ? "整段" + vb + " " + P(g0.pts) + " → " + P(g.pts) + " " + u : "每根平均" + vb + " " + P(g0.pb) + " → " + P(g.pb) + " " + u;
      const body = (v) => main + vw + v + (showPts ? "，只是每根" + vb + "得更" + (g.pb > g0.pb ? "快" : "慢") : "") + " → 力道" + SUMZ[f.sum];
      const nt = kk && mm ? "（中間 " + mm + " 段、最近 " + kk + " 小段太短不算）" : kk ? "（最近 " + kk + " 小段太短，還不算）" : mm ? "（中間 " + mm + " 段太短不算）" : "";
      const ok = [head + body(vn) + nt, head + body("") + nt, head + body("") + (kk + mm ? "（" + (kk + mm) + " 段太短不算）" : ""), head + body("")].map((x) => x.replace(/） → /g, "）→ "));
      assert.ok(!/[\d,.]+ → [\d,.]+ → [\d,.]+/.test(line), tag + " D-46 不列三個數：" + line);
      assert.ok(ok.includes(line), tag + " " + s + "：" + line + "\n期 " + ok[0]);
      if (showPts) nPts++;
      if (kk + mm) nNote++;
    }
  };
  for (const [c, an] of Object.entries({ ...AN, ...AN5 })) chk(an, c, UNIT[(FX[c] || FX5[c]).mkt]);
  sweep((an, tag) => chk(an, tag, UNIT[FX[tag.split("@")[0]].mkt]));
  assert.ok(n >= 20 && nPts >= 1 && nNote >= 5, "樣本：比較 " + n + "、補幅度 " + nPts + "、註明太短 " + nNote + "、段數不足 " + nFew);
  assert.strictEqual(renderAnalysis(AN.NQ11_4H, { cats: CAT_DEF }).force[0], "多方：每根平均漲 540 → 144 點，量也縮（1.4 → 0.8 倍）→ 力道轉弱（最近 1 小段太短，還不算）");
});

t("某一邊沒有推進段（一路單邊）時 renderAnalysis 不丟例外、那一邊不出力道證據句（12-04 第五輪驗證抓到）", () => {
  const up = Array.from({ length: 200 }, (_, i) => { const c = 100 + i; return { t: 1700000000 + i * 86400, o: c - 0.5, h: c + 0.6, l: c - 0.9, c, v: 1000 }; });
  const an = analyze(up, { tf: "D", k0: 199, ma: "sma", ma_n: [5, 10, 20] });
  assert.ok(an.ok);
  const empty = { ...an, force: { ...an.force, up: { ...an.force.up, legs: [] }, dn: { ...an.force.dn, legs: [] } } };
  for (const x of [an, empty]) { const r = renderAnalysis(x, { cats: CAT_DEF }); assert.ok(r.ok); assert.ok(![...r.bull, ...r.bear].some((s) => /^(多方|空方)力道/.test(s))); }
});

// ── 12-05 Yoda「全部做」只改字、不動判定 D-38～D-40（D-45 起也是退場；型態短名改測 catKey）──
t("面板／圖下表的類別與出處（D-45）：類別只寫勾到的、短名、照硬度排，型態只寫一個名字（不寫「雙底・雙頂」）、反邊補已站上的／已跌破的；出處只留一件 ≤16 字；沒有也是", () => {
  const row = (ks, side = "S", cats = ["swing", "pattern"]) => ({ side, cats, src: [{ k: "low", t: "2026-12-01" }].concat(ks.map((k) => ({ k, t: "2026-11-01", t2: "2026-11-20" }))), N: 0 });
  assert.strictEqual(M.catKey(row(["dbot"]), CAT_DEF), "雙底・前低");
  assert.strictEqual(M.catKey(row(["dbot", "dbot_neck"]), CAT_DEF), "雙底・前低", "同一種底：本體＋頸線寫本體");
  assert.strictEqual(M.catKey(row(["dtop_neck"]), CAT_DEF), "雙頂頸線・前低");
  assert.strictEqual(M.catKey(row(["dtop"]), CAT_DEF), "已站上的雙頂・前低", "撐那邊的雙頂補已站上的");
  assert.strictEqual(M.catKey(row(["dbot", "dtop_neck"]), CAT_DEF), "型態・前低", "底頂都有寫型態");
  assert.strictEqual(M.catKey(row(["dbot"]), ["swing"]), "前低", "反例：沒勾型態就不寫");
  assert.strictEqual(M.catKey({ ...row(["dbot"]), cats: ["swing", "test", "pattern", "ma"], N: 5 }, CAT_KEYS), "測試×5・雙底・前低・均線", "照硬度排");
  // D-46：高低點照實際寫前高／前低（兩種都有才寫高低點）；互換寫原支撐（壓那邊）／原壓力（撐那邊）
  assert.strictEqual(M.catKey({ side: "R", cats: ["swing"], src: [{ k: "high", t: "2026-11-01" }] }, CAT_DEF), "前高");
  assert.strictEqual(M.catKey({ side: "R", cats: ["swing"], src: [{ k: "high", t: "2026-11-01" }, { k: "low", t: "2026-11-09" }] }, CAT_DEF), "高低點");
  assert.strictEqual(M.catKey({ side: "R", cats: ["switch"], src: [{ k: "low_broken", t: "2026-11-01", t2: "2026-11-09" }] }, CAT_DEF), "原支撐");
  assert.strictEqual(M.catKey({ side: "S", cats: ["switch"], src: [{ k: "high_broken", t: "2026-11-01", t2: "2026-11-09" }] }, CAT_DEF), "原壓力");
  const l = { side: "S", cats: ["swing", "test"], N: 8, conf: { t: "2026-12-03 22:00", vr: 1.6, kind: "S" }, src: [{ k: "low", t: "2026-11-18 10:00" }, { k: "test", t: "2026-11-05 22:00", N: 8 }] }, T4 = "2026-12-04 02:00";
  assert.strictEqual(M.srcKey(l, "4H", T4, CAT_DEF), "12-03 爆量 1.6 倍承接", "◆ 那根最有說服力");
  assert.strictEqual(M.srcKey({ ...l, side: "R" }, "4H", T4, CAT_DEF), "11-05 起測過 8 次", "D-46：那根的角色跟現在相反（當時承接、現在變壓力）不當出處，改寫下一件");
  assert.strictEqual(M.srcKey(l, "4H", T4, CAT_DEF, true), "11-05 起測過 8 次", "D-46：同一根 ◆ 已給別列當出處（noConf）就寫下一件");
  assert.strictEqual(M.srcKey({ ...l, conf: null }, "4H", T4, CAT_DEF), "11-05 起測過 8 次");
  assert.strictEqual(M.srcKey({ ...l, conf: null }, "4H", T4, ["swing"]), "11-18 低點", "只看勾到的類別");
  assert.strictEqual(M.srcKey({ side: "R", cats: ["switch"], N: 0, src: [{ k: "zone_broken", t: "2026-06-05", t2: "2026-06-08" }] }, "D", "2026-12-04", CAT_DEF), "06-08 跌破的支撐區", "超過 16 字換短說法");
  assert.strictEqual(CATS.find((x) => x[0] === "pattern")[1], "型態", "勾選框標籤不變");
  let n = 0;
  for (const [c, an] of Object.entries({ ...AN, ...AN5 })) for (const on of [["ma"], ["swing"], ["test"], ["pattern"], CAT_DEF, CAT_KEYS]) for (const x of renderAnalysis(an, { cats: on }).levels) {
    if (x.side === "now") continue;
    n++;
    assert.ok(!("also" in x) && !/也是|雙底・雙頂|雙頂・雙底/.test(x.cat + x.src) && M.zhLen(x.src) <= 16 && x.src, c + " " + on + " " + x.px + "：" + x.cat + "｜" + x.src);
    assert.strictEqual(x.cat, M.catKey(x.l, on));
  }
  assert.ok(n >= 100);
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
t("每一段都用同一把尺判太短（D-42 判定不變；1H／4H 根數 <3 或幅度 <1×那段最後一根 ATR、日K／週K 兩個都不到 D-32）：彙整只拿不太短的最近三段；D-45 起力道那行不列太短的段，句尾註明中間／最後幾段太短不算", () => {
  let nMid = 0, nLast = 0;
  const noteOf2 = (f) => { const a = f.legs, sq = f.seq; if (!a.length) return null;
    const kk = sq.length - 1 - sq.indexOf(a[a.length - 1]), mm = sq.slice(sq.indexOf(a[0]), sq.indexOf(a[a.length - 1])).filter((g) => g.short).length;
    return [kk && mm ? "（中間 " + mm + " 段、最近 " + kk + " 小段太短不算）" : kk ? "（最近 " + kk + " 小段太短，還不算）" : mm ? "（中間 " + mm + " 段太短不算）" : "", kk + mm ? "（" + (kk + mm) + " 段太短不算）" : ""]; };
  const chkLine = (txt, f, tag) => { const nt = noteOf2(f); if (!nt || f.legs.length < 2) return;
    assert.ok(nt.some((x) => (x ? txt.endsWith(x) : !/太短/.test(txt))), tag + " 句尾註明太短幾段：" + txt);
    assert.ok(!/太短，不列入比較/.test(txt), tag + " 不再逐段標太短"); };
  for (const [c, an] of Object.entries({ ...AN, ...AN5 })) {
    const r = renderAnalysis(an, { cats: CAT_DEF });
    for (const g of an.legs) assert.strictEqual(!!g.short, an.tf === "1H" || an.tf === "4H" ? g.bars < 3 || g.pts < an.ind.ATR[g.i1] : g.bars < 3 && g.pts < an.ind.ATR[g.i1], c + " " + g.t0 + " short");
    for (const s of ["up", "dn"]) {
      const d = s === "up" ? 1 : -1, own = an.legs.filter((g) => g.dir === d), f = an.force[s], lg = own[own.length - 1];
      assert.deepStrictEqual(f.legs, own.filter((g) => !g.short).slice(-3), c + " 彙整＝不太短的最近三段");
      assert.ok(f.short === (lg && lg.short ? lg : null), c + " short＝最近那段太短時是它");
      const st = f.legs.length ? own.indexOf(f.legs[0]) : Math.max(0, own.length - 3);
      assert.deepStrictEqual(f.seq, own.slice(st), c + " seq：從比較用的第一段起照時間");
      chkLine(r.force[s === "up" ? 0 : 1], f, c + " " + s);
      if (f.legs.length >= 2 && f.seq.slice(f.seq.indexOf(f.legs[0])).some((g) => g.short && f.seq.indexOf(g) < f.seq.indexOf(f.legs[f.legs.length - 1]))) nMid++;
      if (lg && lg.short) nLast++;
    }
  }
  assert.ok(nLast >= 1, "fixture 裡最近那段太短 " + nLast);
  // 往回切（fixture 最後一根碰不到的分支）：比較的兩段中間夾太短的段（mm）、最近好幾段太短（kk）
  const cut = (c, back) => { const B = bars(c).slice(0, 400 - back); return analyze(B, { tf: FX[c].tf, k0: Math.min(FX[c].k0, B.length - 1), ma: "sma", ma_n: [5, 10, 20], noVol: FX[c].noVol, mkt: FX[c].mkt }); };
  const want = [["NQ11_4H", 50, "up", 0, 3], ["NQ11_4H", 45, "up", 1, 3], ["NQ11_4H", 135, "dn", 0, 1], ["IDX_TWII_1H", 50, "up", 2, 1], ["IDX_TWII_1H", 70, "up", 1, 1]];
  for (const [c, back, s, kk, mm] of want) {
    const an = cut(c, back), f = an.force[s], g = f.legs[f.legs.length - 1], g0 = f.legs[f.legs.length - 2];
    assert.deepStrictEqual(skipOf(f), { kk, mm }, c + "@-" + back + " " + s);
    assert.ok(f.seq.slice(f.seq.indexOf(g0) + 1, f.seq.indexOf(g)).every((x) => x.short) && f.seq.slice(f.seq.indexOf(g) + 1).every((x) => x.short), "中間、後面跳過的都是太短的段");
    const txt = renderAnalysis(an, { cats: CAT_DEF }).force[s === "up" ? 0 : 1];
    chkLine(txt, f, c + "@-" + back);
    assert.ok(/太短(不算|，還不算)）$/.test(txt), c + "@-" + back + " 有跳過就要註明：" + txt);
    nMid++;
  }
  // 反例：沒跳過任何段 → 不寫太短
  const plain = renderAnalysis(AN5.NQ11_D, { cats: CAT_DEF }).force[1];
  assert.ok(skipOf(AN5.NQ11_D.force.dn).kk + skipOf(AN5.NQ11_D.force.dn).mm > 0 || !/太短/.test(plain), plain);
  const d42 = Object.values(AN).concat(Object.values(AN5)).flatMap((an) => ["up", "dn"].map((s) => an.force[s])).filter((f) => f.legs.length);
  assert.ok(d42.every((f) => !f.legs.some((g) => g.short)), "彙整裡不會有太短的段");
});

// ── 12-05 A3（D-43）型態角色互換註明 ──
t("型態出現在跟天然角色相反的一邊補「已站上的／已跌破的」（D-43 判定不變；D-45 起寫在類別欄、出處、但是句，不再有也是）：天然那一邊不補；圖上標籤不補；不疊括號", () => {
  const row = (k, side, cats = ["swing", "pattern"]) => ({ side, cats, src: [{ k: "low", t: "2026-12-01" }, { k, t: "2026-11-02", t2: "2026-11-20" }], N: 0, lo: 1, hi: 1 });
  const W = { dbot: ["雙底", "S"], dbot_neck: ["雙底頸線", "R"], dtop: ["雙頂", "R"], dtop_neck: ["雙頂頸線", "S"] };
  for (const [k, [nm, nat]] of Object.entries(W)) for (const side of ["R", "S"]) {
    const pre = side === nat ? "" : side === "S" ? "已站上的" : "已跌破的", l = row(k, side);
    assert.strictEqual(M.catKey(l, ["pattern"]), pre + nm, k + " 在" + side + (pre ? " 正例" : " 反例（天然那一邊不補）"));
    assert.ok(M.srcText(l, "D", "2026-12-04", ["pattern"]).includes(pre + nm) && (pre || !/已站上|已跌破/.test(M.srcText(l, "D", "2026-12-04", ["pattern"]))), k + side + " 出處：" + M.srcText(l, "D", "2026-12-04", ["pattern"]));
    assert.ok(!/已站上|已跌破/.test(M.catShort(l, ["pattern"])), "圖上標籤不補：" + M.catShort(l, ["pattern"]));
  }
  const two = { side: "S", cats: ["test", "pattern"], N: 4, lo: 1, hi: 1, src: [{ k: "test", t: "2026-11-01", N: 4 }, { k: "dbot", t: "2026-11-02", t2: "2026-11-20" }, { k: "dtop_neck", t: "2026-11-10" }, { k: "dtop", t: "2026-11-03", t2: "2026-11-21" }] };
  assert.strictEqual(M.catKey(two, ["test", "pattern"]), "測試×4・型態", "同一列好幾種型態：類別欄只寫「型態」，不列一串");
  // 但是句：把 NQ 4H 正在測的那列換成撐那邊的雙頂
  const an = AN.NQ11_4H, B = an.concl.but;
  assert.ok(B && B.k === "level", "NQ 4H 但是＝正在測的強撐壓");
  const fake = { ...B.lv, side: "S", N: 0, cats: ["pattern"], src: [{ k: "dtop", t: "2026-11-02", t2: "2026-11-20" }] };
  const c1 = renderAnalysis({ ...an, concl: { ...an.concl, but: { ...B, side: "S", lv: fake } } }, { cats: CAT_DEF }).but;
  assert.ok(c1.includes("已站上的雙頂支撐"), c1);
  const c2 = renderAnalysis({ ...an, concl: { ...an.concl, but: { ...B, side: "R", lv: { ...fake, side: "R" } } } }, { cats: CAT_DEF }).but;
  assert.ok(c2.includes("雙頂壓力") && !/已站上|已跌破/.test(c2), "反例：雙頂在壓那邊不補：" + c2);
  // fixture：類別欄＋出處提到反邊型態的都補、整份字沒有「（已站上）」「（已跌破）」也沒有「也是」
  let n = 0;
  for (const [c, a] of Object.entries({ ...AN, ...AN5 })) for (const on of [["ma"], ["swing"], ["test"], CAT_KEYS]) {
    const r = renderAnalysis(a, { cats: on }), js = JSON.stringify(r);
    assert.ok(!/（已站上）|（已跌破）|也是/.test(js), c + " 不用括號版、沒有也是");
    for (const x of r.levels) {
      if (x.side === "now") continue;
      const tx = x.cat + "|" + x.src;
      for (const s of x.l.src) if (W[s.k] && new RegExp(W[s.k][0] + "(?!頸線)").test(tx.replace(/(已站上的|已跌破的)(雙底頸線|雙頂頸線|雙底|雙頂)/g, ""))) {   // 拿掉有補的，剩下光名字的才檢查
        if (W[s.k][1] !== x.l.side) { n++; assert.fail(c + " " + x.px + " 反邊沒補：" + tx); }
      }
      if (/已站上的|已跌破的/.test(tx)) n++;
    }
  }
  assert.ok(n >= 1, "fixture 裡反邊型態只有 " + n);
});

// ── 12-06（D-45）三撐三壓：文字只引用那 6 列 ──
const KEYS5 = ["swing", "test", "pattern", "switch", "ma"], ALL32 = Array.from({ length: 32 }, (_, b) => KEYS5.filter((_, i) => b & (1 << i)));
// 文字裡出現的價位字（前後不接數字、逗點、小數點、～）對到哪幾列（另寫）
const citedRows = (an, r) => {
  const txt = [r.concl, r.but, ...r.block, ...r.pos, ...r.bear, ...r.bull, ...r.next.flat()].join("\n");
  return an.levels.filter((l) => { const p = fmtRange(l.lo, l.hi, an.px), k = txt.indexOf(p); if (k < 0) return false;
    for (let i = k; i >= 0; i = txt.indexOf(p, i + 1)) { const a = txt[i - 1] || " ", b = txt[i + p.length] || " "; if (!/[\d,.～]/.test(a) && !/[\d,.～]/.test(b)) return true; } return false; });
};
t("面板文字只引用三撐三壓（D-45；D-44 因此自動成立）：32 種勾法（含只勾均線、全不勾）文字裡的價位都是那 6 列的端點；面板關鍵價位＝keyLevels（圖、圖下表同一份）", () => {
  let nCite = 0;
  for (const [c, an] of Object.entries({ ...AN, ...AN5 })) for (const on of ALL32) {
    const r = renderAnalysis(an, { cats: on }), keys = keyLevels(an, on), tag = c + " " + on.join("+");
    assert.deepStrictEqual(r.levels.filter((x) => x.side !== "now").map((x) => x.l), keys, tag + " 面板＝keyLevels");
    const ok = new Set(keys.flatMap((l) => [fmtPx(l.lo, an.px), fmtPx(l.hi, an.px)]));
    for (const s of [r.concl, r.but, ...r.block, r.pos[0], r.pos[2], ...r.bear, ...r.bull, ...r.next.flat()]) for (const mt of s.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
      const pre = s.slice(0, mt.index), post = s.slice(mt.index + mt[0].length);
      if (/[-:]$/.test(pre) || /^[-:]/.test(post) || /^\s*(倍|點|元|美元|根|次|段|%|天)/.test(post) || /^\s*→\s*[\d,.]+\s*(倍|點|元|美元)/.test(post) || /(K |前 |近 )$/.test(pre)) continue;   // 日期、時間、帶單位的距離／量比／根數；D-46「每根平均漲 A → B 點」的 A
      nCite++;
      assert.ok(ok.has(mt[0]), tag + " 文字引用 " + mt[0] + " 不在三撐三壓：" + s);
    }
    for (const l of citedRows(an, r)) assert.ok(keys.includes(l), tag + " 文字講到 " + fmtRange(l.lo, l.hi, an.px) + " 卻不在表上");
  }
  assert.ok(nCite >= 200, "樣本裡文字引用價位只有 " + nCite);
  const none = renderAnalysis(AN.NQ11_4H, { cats: [] });
  assert.ok(none.levels.length === 1 && none.levels[0].side === "now" && none.pos[0] === "勾選的類別裡沒有能判讀的壓力、支撐" && !none.next.length, "全不勾：沒有價位列、位階與接下來看不寫價位");
});

// ── 12-06 驗證＋讀者試讀（D-46，判定不變、只改寫法）──
t("偏多／偏空不重講（D-46）：同一張清單裡同一句「X方力道Y」只出現一次；只是重講受阻／力道／MACD／KD／「但是」的點只在不到 2 點時補；MACD 不寫柱體紅綠、背離不寫 DIF；疊加／矛盾改白話", () => {
  let n = 0, nDupBefore = 0;
  const FW = /[多空]方力道(遞增|遞減|轉強|轉弱|持平)/g;
  const chk = (an, tag) => { for (const on of [CAT_DEF, CAT_KEYS, ["test"]]) {
    const r = renderAnalysis(an, { cats: on }); n++;
    for (const k of ["bear", "bull"]) {
      const fw = r[k].flatMap((x) => x.match(FW) || []);
      assert.strictEqual(new Set(fw).size, fw.length, tag + " " + k + " 同一句力道講兩次：" + r[k].join("｜"));
      assert.ok(r[k].length <= 3, tag);
      if (r[k].length === 3) assert.ok(!r[k].some((x) => /^[多空]方力道|^MACD 在零軸|^KD /.test(x)), tag + " 三點裡不該有只是重講的：" + r[k].join("｜"));
    }
    const body = [r.concl, r.but, ...r.force, ...r.block, ...r.pos, ...r.bear, ...r.bull].join("|");
    assert.ok(!/柱體|DIF|疊加|矛盾|時的力道|只是暫停|在消化|量價沒有明確訊號/.test(body), tag + " 舊說法：" + (body.match(/柱體|DIF|疊加|矛盾|時的力道|只是暫停|在消化|量價沒有明確訊號/) || [])[0]);
    assert.ok(/^MACD (貼著零軸|在零軸[上下])、(多方|空方)動能在(加強|減弱)/.test(r.pos[1]), tag + " MACD 那行：" + r.pos[1]);
    if (an.concl.but && an.concl.but.k === "div") assert.ok(![...r.bear, ...r.bull].slice(0, 1).some((x) => /背離/.test(x)) || [...r.bear, ...r.bull].length <= 4, tag);
  } };
  for (const [c, an] of Object.entries({ ...AN, ...AN5 })) chk(an, c);
  sweep((an, tag) => chk(an, tag));
  assert.ok(n > 100);
  // 2330 日K：空方消化照指令-分析 寫出意思（買盤不強、容易跌破）
  const all = Object.values({ ...AN, ...AN5 }).flatMap((an) => renderAnalysis(an, { cats: CAT_DEF }).block);
  assert.ok(all.every((x) => !/消化|暫停/.test(x) || /賣壓不大，容易突破|買盤不強，容易跌破/.test(x)), all.join("|"));
});

t("出處（D-46）：同一根 ◆ 只給一列當出處（★ 先、再來離現價近的）；角色相反的 ◆ 那根不當出處；面板＝圖下表（keySrc）", () => {
  let n = 0, nSkip = 0;
  sweep((an, tag) => { for (const on of [CAT_DEF, CAT_KEYS]) {
    const keys = keyLevels(an, on), sx = M.keySrc(an, keys, on), r = renderAnalysis(an, { cats: on });
    assert.deepStrictEqual(r.levels.filter((x) => x.side !== "now").map((x) => x.src), keys.map((l) => sx.get(l)), tag + " 面板出處＝keySrc");
    const used = {};
    for (const l of keys) { const t0 = l.conf && sx.get(l).match(/^(\d\d-\d\d|\d{4}-\d\d-\d\d) 爆量/); if (t0) { n++; used[l.conf.i] = (used[l.conf.i] || 0) + 1; assert.strictEqual(l.conf.kind, l.side, tag + " 角色相反的 ◆ 不當出處"); } }
    assert.ok(Object.values(used).every((v) => v === 1), tag + " 同一根 ◆ 只當一列的出處");
    for (const l of keys) if (l.conf && !/爆量/.test(sx.get(l))) nSkip++;
  } });
  assert.ok(n >= 20 && nSkip >= 5, "◆ 當出處 " + n + "、改寫下一件 " + nSkip);
});

t("字數上限（D-45）：結論 ≤60、力道每行 ≤50、受阻每行 ≤40、偏多／偏空每點 ≤35、接下來看每格 ≤30、出處 ≤16；面板（不含表）≤500", () => {
  let n = 0;
  const L = M.zhLen;
  sweep((an, tag) => { for (const on of [CAT_DEF, CAT_KEYS, ["ma"], ["test"]]) {
    const r = renderAnalysis(an, { cats: on }), body = [r.concl + r.but, ...r.force, ...r.block, ...r.pos, ...r.bear, ...r.bull, r.foot].join("");
    n++;
    assert.ok(L(r.concl) <= 60 && r.force.every((x) => L(x) <= 50) && r.block.every((x) => L(x) <= 40) && [...r.bear, ...r.bull].every((x) => L(x) <= 35) && r.next.flat().every((x) => L(x) <= 30) && r.levels.every((x) => !x.src || L(x.src) <= 16), tag + " " + on);
    assert.ok(L(body) <= 500, tag + " 面板 " + L(body) + " 字");
  } });
  assert.strictEqual(L("多方 在 27,792 → 被擋回"), 13, "字數不算空白");
  assert.ok(n > 100);
});

console.log(fails ? "FAILED " + fails : "all passed");
process.exit(fails ? 1 : 0);
