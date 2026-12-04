// 〔分析線圖〕（lib/ta-analyze.js，Yoda 12-04）。跑法：node tests/ta_analyze.cjs（失敗 exit 1）
//  固定樣本 tests/fixtures/ta_analyze_bars.json＝12-04 本機 /api/ta-live 抓的 5 檔（NQ1! 4H、^TWII 1H 無量、^TWII 日K、QQQ 週K、2330 日K），各留已收完的最後 400 根。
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

t("◆ 量價確認那根真的符合：放量（1H／4H 同時段或前 20 根任一 ≥1.5、記對是哪一個；日K／週K 前 20 根）、影線朝價位 ≥40%、收盤離開價位、在價位 ±容差內", () => {
  let n = 0;
  for (const [c, an] of Object.entries(AN)) {
    const B = bars(c);
    for (const l of an.levels) if (l.conf) {
      n++;
      const b = B[l.conf.i], rg = b.h - b.l, i = l.conf.i, a = !an.vol.fb[i] && an.vol.vr[i] >= 1.5, z = an.vol.vr20[i] >= 1.5;   // 退回前 20 根那根（fb）只算前 20 根
      assert.ok(near(l.conf.vr, an.vol.vr[i]) && near(l.conf.vr20, an.vol.vr20[i]), c + " ◆ 記下兩個量比");
      if (an.tf === "1H" || an.tf === "4H") assert.strictEqual(l.conf.hit, a && z ? "both" : a ? "slot" : z ? "bar20" : null, c + " hit");
      else assert.ok(a && l.conf.hit === "bar20", c + " 日K／週K 只看前 20 根");
      if (l.conf.kind === "R") assert.ok(b.h >= l.lo - an.tol && b.h <= l.hi + an.tol && (b.h - Math.max(b.o, b.c)) / rg >= 0.4 && b.c < l.lo, c + " 壓");
      else assert.ok(b.l >= l.lo - an.tol && b.l <= l.hi + an.tol && (Math.min(b.o, b.c) - b.l) / rg >= 0.4 && b.c > l.hi, c + " 撐");
    }
  }
  assert.ok(n > 0, "樣本裡至少有一列量價確認");
  // 12-04 對帳：◆ 落在湊不到同時段、退回前 20 根的那根（fb）→ 只算前 20 根（記 bar20，不是 both）；NQ 4H 只留前 80 根，同時段歷史不夠
  const c4 = "NQ11_4H", a4 = run(c4, {}), b4 = analyze(bars(c4).slice(0, 80), { tf: "4H", k0: 0, ma: "sma", ma_n: [5, 10, 20], mkt: FX[c4].mkt });
  const fbc = b4.levels.filter((l) => l.conf && b4.vol.fb[l.conf.i]);
  assert.ok(a4.ok && fbc.length && fbc.every((l) => l.conf.hit === "bar20" && l.conf.fb && l.conf.vr === l.conf.vr20), "fb 那根的 ◆ 記 bar20：" + fbc.map((l) => l.conf.hit).join(","));
  assert.ok(/量跟前 20 根比 [\d.]+ 倍（這根湊不到同時段），算爆量/.test(vrText(fbc[0].conf, "4H")), vrText(fbc[0].conf, "4H"));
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
  const BAN = /買進|賣出|加碼|減碼|停損|停利|建議|應該|進場|出場|放空|做多|做空/;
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

t("NQ1! 4H 對照組（12-04「全部做」後）：★ 支撐測試區正在測、27,0xx 測試區也在測；27,793 那列 ◆＝12-03 10:00 跟前 20 根比 2.99 倍算爆量；4H 1.5×ATR 切出 12-01 27,613 → 頂背離抓到", () => {
  const an = AN.NQ11_4H, r = renderAnalysis(an, { cats: CAT_DEF });
  assert.ok(an.S.testing && an.S.star && an.S.cats.includes("test"), "支撐 " + fmtRange(an.S.lo, an.S.hi, an.px));
  assert.ok(an.levels.some((l) => l.side === "S" && l.testing && l.cats.includes("test") && l.lo < 27012 && l.hi > 27012), "27,012 一帶的測試區正在測");
  const top = an.levels.find((l) => l.side === "R" && l.lo <= 27792.75 && l.hi >= 27792.75);
  assert.ok(top && top.cats.includes("swing"), "前高 27,793 有波段高點列");
  assert.ok(top.conf && top.conf.t === "2026-12-03 10:00" && top.conf.hit === "bar20", "◆＝12-03 10:00、跟前 20 根比達標：" + JSON.stringify(top.conf));
  assert.strictEqual(m.exports.vrText(top.conf, "4H"), "量是前 20 根的 2.99 倍、算爆量（同時段只有 0.85 倍）");
  assert.ok(an.zz.piv.some((p) => p.type === "H" && p.p === 27613.25 && p.t === "2026-12-01 14:00"), "12-01 27,613 是波段高點");
  assert.ok(an.pos.div && an.pos.div.dir === -1 && an.pos.div.a.t === "2026-12-01 14:00" && an.pos.div.b.t === "2026-12-03 10:00", "4H 頂背離：" + r.pos.div);
  // D-28：進行中的低點就在最後一根、不算轉折 → 看最後一個已確認的波段點（27,793 高點）所在的壓力列：被擋回（前 20 根 2.99 倍、上影 54%、收在 46%）
  const b = an.block.R;
  assert.ok(an.zz.tent && an.zz.tent.type === "L" && an.zz.tent.i === an.n - 1 && b.row === top && b.cls === "reject" && b.bias === -1, "多方受阻看 27,793 那列：" + b.cls);
  assert.ok(b.at.t === "2026-12-03 10:00" && b.at.hit === "bar20" && Math.abs(b.at.up - 0.54) < 0.01 && Math.abs(b.at.pos - 0.46) < 0.01, JSON.stringify(b.at));
  assert.ok(r.block.up.startsWith("多方受阻在 27,680～27,869") && r.block.up.includes("被擋回，偏空"), r.block.up);
  // D-29：多方最近那段（12-03 06:00→10:00 一根 781 點）太短不比，彙整看前面三段
  const fu = an.force.up;
  assert.ok(fu.short && fu.short.t0 === "2026-12-03 06:00" && fu.short.bars === 1 && !fu.short.tail && fu.sum !== "up", "多方太短：" + fu.sum);
  assert.ok(r.force.up.endsWith("一根就漲 781 點（量 0.85 倍）（太短，不列入比較）"), r.force.up);
  assert.strictEqual(fmtPx(27792.75, an.px), "27,793");
  assert.strictEqual(fmtPx(612.345, 612), "612.35");
});

t("放量口徑只改 A2 時（4H 倍數暫時改回 2）：27,793 那根從「衰竭」變「被擋回」（前 20 根 2.99 倍、上影 54%、收在 46%），受阻句兩個量比都寫、標出哪個算爆量", () => {
  const ZZ = m.exports.ZZ_ATR, keep = ZZ["4H"];
  ZZ["4H"] = 2;
  try {
    const an = run("NQ11_4H"), r = renderAnalysis(an, { cats: CAT_DEF }), b = an.block.R;
    assert.ok(b.row.lo <= 27792.75 && b.row.hi >= 27792.75 && b.cls === "reject" && b.at.hit === "bar20" && b.at.t === "2026-12-03 10:00", b.cls + " " + JSON.stringify(b.at));
    assert.ok(Math.abs(b.at.up - 0.54) < 0.01 && Math.abs(b.at.pos - 0.46) < 0.01, "上影 " + b.at.up + "、收在 " + b.at.pos);
    assert.ok(r.block.up.includes("量是前 20 根的 2.99 倍、算爆量（同時段只有 0.85 倍）") && r.block.up.includes("被擋回，偏空"), r.block.up);
  } finally { ZZ["4H"] = keep; }
});

t("多次測試區要從進來那一邊離開（12-04）：在 80～120 來回的三角波，中間 100 每次都是穿過 → 沒有測試區；80、120 兩端是碰了又回 → 有", () => {
  const B = [];
  for (let i = 0; i < 260; i++) { const ph = i % 40, c = ph < 20 ? 120 - 2 * ph : 80 + 2 * (ph - 20); B.push({ t: "2026-01-01 " + String(i).padStart(3, "0"), o: c, h: c + 1, l: c - 1, c, v: 100 }); }
  const an = analyze(B, { tf: "D", k0: 200 }), tz = an.levels.filter((l) => l.cats.includes("test"));
  assert.ok(an.ok && !tz.some((l) => l.hi >= 95 && l.lo <= 105), "100 一帶不該有測試區：" + tz.map((l) => l.lo + "～" + l.hi));
  assert.ok(tz.some((l) => l.lo >= 118) && tz.some((l) => l.hi <= 82), "兩端有測試區：" + tz.map((l) => l.lo + "～" + l.hi + "×" + l.N));
});

t("每邊最近那一段太短（根數 <3 或幅度 <1×那段最後一根 ATR，尾段、走到進行中極值那段、已確認段都算；D-29）：照列在力道那行最後、標「太短，不列入比較」，那一邊彙整用前面完整的三段；更早的段不套", () => {
  let n = 0;
  for (const [c, an] of Object.entries(AN)) {
    const r = renderAnalysis(an, { cats: CAT_DEF });
    for (const d of [1, -1]) {
      const own = an.legs.filter((g) => g.dir === d), lg = own[own.length - 1];
      if (lg) assert.strictEqual(!!lg.short, lg.bars < 3 || lg.pts < an.ind.ATR[lg.i1], c + " 最近那段 short");
      assert.ok(own.slice(0, -1).every((g) => !g.short), c + " 更早的段不套");
    }
    for (const s of ["up", "dn"]) {
      const f = an.force[s], sh = an.legs.find((g) => g.dir === (s === "up" ? 1 : -1) && g.short), txt = s === "up" ? r.force.up : r.force.dn;
      assert.ok(f.short === (sh || null) && !f.legs.some((g) => g.short), c + " 彙整不含太短的尾段");
      assert.deepStrictEqual(f.legs, an.legs.filter((g) => g.dir === (s === "up" ? 1 : -1) && !g.short).slice(-3), c + " 前面完整的最近三段");
      assert.strictEqual(txt.endsWith("（太短，不列入比較）"), !!sh, c + " " + txt);
      if (sh) { n++; assert.strictEqual(txt.split(" → ").length, f.legs.length + 1, c + " 照列"); }
    }
  }
  const d = AN["2330_D"];
  assert.ok(n >= 1 && d.force.dn.short && d.force.dn.short.bars === 1, "樣本裡至少一個太短的尾段（2330 日K 12-02→12-03 一根就跌）");
  assert.ok(AN.NQ11_4H.force.dn.short && AN.NQ11_4H.force.dn.short.live && !AN.NQ11_4H.force.dn.short.tail, "走到進行中極值那段也套（NQ 4H 12-03 10:00→18:00 2 根）");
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
  assert.ok(r.levels.filter((x) => x.side !== "now").every((x) => !/測試/.test(x.cat)));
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

console.log(fails ? "FAILED " + fails : "all passed");
process.exit(fails ? 1 : 0);
