# -*- coding: utf-8 -*-
r"""ta_engine.py — 會員技術分析「網站版」計算引擎（Yoda 2026-11-08）

正本在 Skill\；Next repo 的 ta-engine\ 是 `--sync` 出去的副本（連 analyze_symbol.py 一起；11-09 起引擎不用 ta_trade.py），
vendor.json 記 sha256，兩邊各有檢查，副本不能偷偷漂移：
    python "G:\Yoda x Claude\Skill\ta_engine.py" --sync "G:\Yoda x Claude\_deploy\yoda-research-next\ta-engine"
    python "G:\Yoda x Claude\Skill\ta_engine.py" --check-vendor "G:\Yoda x Claude\_deploy\yoda-research-next\ta-engine"
    python ta_engine.py --selftest          # 合成資料＋mock HTTP；在副本資料夾跑還會驗 vendor.json

資料  Yahoo chart API v8（純 urllib，不用 yfinance、不讀本機 pkl）。1H＝interval=1h range=730d；日K＝interval=1d 10 年。
      4H＝1H 依「每天開盤起每 4 根」切（台股 09:00–13:00｜13:00–13:30；美股 09:30–13:30｜13:30–16:00）。
      週K＝日K 依週一～週五合併，標在該週最後一個交易日。開高低收依除息事件往前還原（同 Yahoo adjclose 口徑），量不動。
      Yahoo 1H 的「收盤那一刻」假 K（台股 13:30、美股 16:00、量 0）丟掉；美股提早收盤日 13:00 那根有價動，併進前一個整點 1H；有價動卻量 0 的 K＝缺量，當 NaN（量比／前五大量跳過）。
未定  K 棒結束時間還沒到＝盤中未定；收盤那根（日K、週K、盤中最後一段）要收盤＋15 分鐘（週K：該週五收盤＋15 分鐘）。未定那根只上圖，訊號與回測一律只用定案 K。
訊號  analyze_symbol.compute_signals（前五大量／缺口分類／撐壓）原封不動套在所選週期的 K；均線排列算三組：
      短 SMA5/10/20、中 SMA8/13/34、長 SMA20/60/120（規則同 analyze_symbol._ma_group）。「近 120 天」＝近 120 根。
進出場 11-09 起不在引擎算：回應帶 history（全部 K 的開高低收量，價格取 6 位小數；前 bars_completed 根＝定案），
      瀏覽器用 yoda-research-next/lib/ta-trade.js 依「交易規則控制面板」的參數即時回測（與 ta_trade.py 逐筆一致，
      tests/ta_trade_parity.py 驗）。引擎不再回 trade，免得兩份打架。
授權  handle() 第一步就驗 X-TA-Engine-Key＝HMAC-SHA256(TA_ENGINE_KEY, "ta-engine") 小寫 hex（引擎專用密鑰，跟會員登入用的密鑰分開）；
      不對或引擎沒設 TA_ENGINE_KEY 就 401，不碰 Yahoo。原始密鑰不上線路，只傳衍生值。
期貨  11-10：美國期貨連續月 ES／NQ／YM／RTY／GC／CL（ES1!、ES=F、/ES、小那…，special()）＋ 指數只收 ^SOX、^TWII（11-19，加權／大盤／TAIEX）。期貨盤別＝CME 交易日
      （前一天 18:00～當天 17:00 美東；1H 23 根、4H 從 18:00 起切、日K 用 Yahoo 交易日＋結算價）。換月：用「期貨 ÷ 參考標的」價差跳動找
      （find_rolls），價格不還原，換月那根不算缺口、回應 chart.overlays.rolls 標「換月」。整段沒有量（^SOX）→ has_volume=false。
      只加欄位，舊頁面拿到新回應不會壞（docs/ta-engine-contract.md §2.1／§2.2）。
台指期 11-10：台指期 TXF1!（TX、台指期、台指）、費半期 SXF1!（SXF、費半期）走期交所官方日資料（不走 Yahoo：Yahoo 的 TX＝Ternium、TXF＝ETF），
      只有日K／週K（1H／4H → 422 daily_only）。近月連續、夜盤併進隔天那根、換月＝月份變的那根；資料＝副本 data/fut_*.json（Skill 的 taifex_backfill.py
      產生）＋查詢時補抓，期交所連不上照回回補檔＋註記（見下面 TAIFEX 那段、契約 §2.3）。^SOX 照收（費半期旁註明 ^SOX 是指數版）。
"""
import os, re, io, csv, sys, json, time, hmac, hashlib, shutil, urllib.request, urllib.parse, urllib.error
from concurrent.futures import ThreadPoolExecutor, wait

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import numpy as np
import pandas as pd
import analyze_symbol as A

SCHEMA = 'ta-engine-3'          # 11-09：拿掉 trade／chart.ema10，加 history；11-09 晚：缺口／島狀反轉改整段、前五大量改瀏覽器依區間算
CHART_N = 120
MIN_BARS = 30
TFS = {'1H': '1h', '4H': '1h', 'D': '1d', 'W': '1d'}
MA_SETS = (('short', (5, 10, 20)), ('mid', (8, 13, 34)), ('long', (20, 60, 120)))
MA_ZH = {'short': '短', 'mid': '中', 'long': '長'}
SMA_NS = (5, 8, 10, 13, 20, 34, 60, 120)
GRACE = 15 * 60                          # 收盤後再等 15 分鐘才算定案（Yahoo 收盤價晚一點進來）
GRACE_TW = 60 * 60                       # 台股（^TWII、.TW／.TWO）收盤那根要到台北 14:30：12-02 13:46 Yahoo ^TWII 還是盤中值 41,061.57（證交所收 41,252.01）卻被標定案
TTL_INTRA = 15 * 60
TTL_MISS = 3600
CACHE_MAX = 64
SESS = {'tw': (9 * 60, 13 * 60 + 30), 'us': (9 * 60 + 30, 16 * 60),
        'fut': (18 * 60, 17 * 60),   # 開盤／收盤（交易所當地分鐘）；期貨＝前一天 18:00 開、當天 17:00 收（美東，CME 交易日）
        'twf': (8 * 60 + 45, 13 * 60 + 45)}   # 台指期／費半期（期交所）日盤 08:45–13:45；夜盤算到隔天那根，日K 收在日盤收盤
FUT_SHIFT = pd.Timedelta(hours=6)        # 期貨交易日＝(時間＋6 小時) 的日期：18:00 開盤那根算隔天
HOSTS = ('query1.finance.yahoo.com', 'query2.finance.yahoo.com')
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
OK_TYPES = ('EQUITY', 'ETF')             # 一般代號只收個股／ETF；期貨、費半走下面的白名單
# 期貨（Yahoo 連續月 =F）：根 → (Yahoo, 換月偵測的參考標的, 換月規則, 中文名, 交易所)
FUT = {'ES': ('ES=F', '^GSPC', 'eq', 'E-mini 標普 500 期貨', 'CME'),
       'NQ': ('NQ=F', '^NDX', 'eq', 'E-mini 那斯達克 100 期貨', 'CME'),
       'YM': ('YM=F', '^DJI', 'eq', 'E-mini 道瓊期貨', 'CBOT'),
       'RTY': ('RTY=F', '^RUT', 'eq', 'E-mini 羅素 2000 期貨', 'CME'),
       'GC': ('GC=F', 'GLD', 'gc', '黃金期貨', 'COMEX'),
       'CL': ('CL=F', 'USO', 'cl', '輕原油期貨', 'NYMEX')}
FUT_BARE = ('NQ', 'YM', 'RTY', 'GC')     # 不帶 =F／1!／斜線也當期貨（Yahoo 沒有同名股票）；純 ES＝Eversource、純 CL＝Colgate，照查股票
# 台指期／費半期（11-10 接期交所官方日資料，見下面 TAIFEX 那段）：輸入的根 → 期交所商品代號；只有日K／週K
TWF_ROOT = {'TX': 'TX', 'TXF': 'TX', 'SXF': 'SXF'}
TWF = {'TX': ('TXF1!', '台指期近月連續'), 'SXF': ('SXF1!', '費城半導體期貨近月連續')}
SOX = {'yahoo': '^SOX', 'code': '^SOX', 'market': 'us', 'type': 'INDEX', 'name': '費城半導體指數', 'exchange': 'Nasdaq'}
# 加權指數（11-19）：Yahoo ^TWII，走台股盤別／定案規則；日K 有量（Yahoo 自己的指數量，跟證交所成交股數／金額相關 0.83／0.87、
# 不是股、張、筆，單位未公開 → 前端標「量（Yahoo 指數量）」只看相對大小）；1H 的量全 0 → has_volume=false、量的條件自動停用
TWII = {'yahoo': '^TWII', 'code': '^TWII', 'market': 'tw', 'type': 'INDEX', 'name': '加權指數', 'exchange': 'TWSE'}
IDX = {'^SOX': SOX, '^TWII': TWII}
ALIAS = {'TWII': '^TWII', 'TAIEX': '^TWII', '加權': '^TWII', '加權指數': '^TWII', '大盤': '^TWII',
         '台灣加權指數': '^TWII', '台股加權指數': '^TWII', '台灣加權': '^TWII', '台股加權': '^TWII', '台股大盤': '^TWII',
         '小那': 'NQ1!', '小那斯達克': 'NQ1!', '那指期': 'NQ1!', '那斯達克期': 'NQ1!', '小道': 'YM1!', '小道瓊': 'YM1!', '道瓊期': 'YM1!',
         '小標普': 'ES1!', '標普期': 'ES1!', '小羅素': 'RTY1!', '羅素期': 'RTY1!', '黃金期': 'GC1!', '原油期': 'CL1!', '輕原油': 'CL1!',
         'SOX': '^SOX', '費半': '^SOX', '費半指數': '^SOX', '費城半導體': '^SOX', '費城半導體指數': '^SOX', '台指期': 'TXF1!', '台指': 'TXF1!', '費半期': 'SXF1!'}
FUT_IN = re.compile(r'^(/)?([A-Z]{2,3})(=F|1!)?$')
ROLL_LABEL = '換月'
TW_IN = re.compile(r'^(\d{4,6}[A-Z]?)(\.TWO?)?$')
US_IN = re.compile(r'^[A-Z][A-Z0-9]{0,5}([.\-][A-Z]{1,2})?$')
REN = {'o': 'Open', 'h': 'High', 'l': 'Low', 'c': 'Close', 'v': 'Volume'}
UNFINISHED = '盤中未定'
UNFINISHED_TW = 'Yahoo 盤中值，尚未定案（以證交所收盤為準）'   # 台股未定那根（含 13:30～14:30 Yahoo 還沒更新收盤的那段）；Vercel 抓不到證交所（擋雲端 IP），只能標示
KEY_ENV = 'TA_ENGINE_KEY'
VENDOR = ('analyze_symbol.py', 'ta_engine.py')
GAP_COLS = ('i', 'dir', 'bottom', 'top', 'fill', 'fill_i', 'open_bottom', 'open_top', 'type', 'type_short', 'island',
            'trend', 'position_zh', 'seq', 'vol_ratio', 'size_pct', 'dist_pct', 'notes')   # overlays.gaps 精簡格式的欄位
GAP_ENUMS = ('dir', 'fill', 'type', 'type_short', 'trend', 'position_zh')
HIST_ND = 6                              # history 價格小數位（瀏覽器回測用；tests/ta_engine_check.py --regress 驗跟原始精度交易一致）
LEGEND = [
    {'key': 'support', 'label': '支撐', 'desc': '白色實線：今收下方最強的一條（±10% 內優先）'},
    {'key': 'resistance', 'label': '壓力', 'desc': '白色虛線：今收上方最強的一條（±10% 內優先）'},
    {'key': 'top_volume', 'label': '前五大量', 'desc': '目前可見區間（只算定案 K）量最大的 5 根，金框＋①～⑤；高低點是撐壓候選'},
    {'key': 'gap', 'label': '缺口', 'desc': '方框＝還沒補的缺口區間（部分回補只畫剩下那段）；補滿的畫到回補那根'},
    {'key': 'unfinished', 'label': UNFINISHED, 'desc': '最後一根還在交易中，只上圖，不進訊號與回測'},
]
LEGEND_ROLL = {'key': 'roll', 'label': ROLL_LABEL,
               'desc': '灰色細虛線：期貨連續月換到下一個合約的那根（價格沒有還原）；那根的跳空不算缺口、不進撐壓、不算島狀反轉'}


class EngineError(Exception):
    def __init__(self, status, code, msg):
        Exception.__init__(self, msg)
        self.status, self.code, self.msg = status, code, msg


# ═════════════════════════ 授權 ═════════════════════════

def engine_key(secret):
    return hmac.new(secret.encode('utf-8'), b'ta-engine', hashlib.sha256).hexdigest()


def check_key(key, secret):
    return bool(secret) and bool(key) and hmac.compare_digest(str(key), engine_key(secret))


# ═════════════════════════ Yahoo ═════════════════════════

def _http_get(url, timeout=12):
    """回 (status, dict|None)；連不上回 (None, None)。"""
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read().decode('utf-8'))
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode('utf-8'))
        except Exception:
            return e.code, None
    except Exception:
        return None, None


def yahoo_chart(ysym, interval, now, http=_http_get):
    """回 chart.result[0]；代號不存在回 None；Yahoo 掛了 raise 502。"""
    q = {'interval': interval, 'includePrePost': 'false', 'events': 'div|split'}
    q['range'] = '730d' if interval == '1h' else '10y'   # 1h：Yahoo 上限 730d（用 range 拿到的比 period1/period2 多）
    qs = urllib.parse.urlencode(q)
    last = None
    for h in HOSTS:
        st, body = http('https://%s/v8/finance/chart/%s?%s' % (h, urllib.parse.quote(ysym), qs))
        ch = (body or {}).get('chart') or {}
        if st == 200 and ch.get('result'):
            return ch['result'][0]
        if st == 404 or (st == 200 and (ch.get('error') or {}).get('code') == 'Not Found'):
            return None
        last = st
    raise EngineError(502, 'upstream', 'Yahoo 暫時沒有回應（%s），請稍後再試' % last)


_CACHE = {}


def _fresh(entry, interval, now):
    t, res = entry
    if res is None:
        return now - t < TTL_MISS
    if now - t < TTL_INTRA:
        return True
    if interval == '1d':
        m = res.get('meta') or {}
        end = ((m.get('currentTradingPeriod') or {}).get('regular') or {}).get('end')
        # shortcut: 收盤後抓的日K沿用到收盤後 17 小時（台股、美股隔天開盤前；期貨 17:00 收、18:00 就開，只沿用到收盤後 1 小時），
        # 之後退回 15 分鐘；週末會多抓幾次，要省再接交易日曆
        hold = 3600 if m.get('instrumentType') == 'FUTURE' else 17 * 3600
        return bool(end) and t >= end + GRACE and now < end + hold
    return False


def cached_chart(ysym, interval, now, http=_http_get):
    """同代號＋週期：1H 15 分鐘內、日K 到下個交易時段前不重抓。只在本行程記憶體（不對外）。回 (res, cached, fetched_at)。"""
    k = (ysym, interval)
    e = _CACHE.get(k)
    if e and _fresh(e, interval, now):
        return e[1], True, e[0]
    res = yahoo_chart(ysym, interval, now, http)
    _CACHE[k] = (now, res)
    while len(_CACHE) > CACHE_MAX:
        _CACHE.pop(min(_CACHE, key=lambda x: _CACHE[x][0]))
    return res, False, now


def candidates(raw):
    """回 (Yahoo 代號候選, market, 顯示代號)。台股數字代號先 .TW 再 .TWO；字母＝美股；指數（^）與怪格式擋掉。"""
    s = (raw or '').strip().upper()
    m = TW_IN.match(s)
    if m:
        code, suf = m.group(1), m.group(2)
        return ([code + suf] if suf else [code + '.TW', code + '.TWO']), 'tw', code
    if s.startswith('^') or not US_IN.match(s):
        raise EngineError(400, 'bad_symbol', '代號格式不對：台股填數字代號（如 2330、00878），美股填英文代號（如 NVDA），'
                                             '期貨填 ES1!、NQ1!、YM1!、RTY1!、GC1!、CL1!、台指期 TXF1!、費半期 SXF1!；指數只收 ^TWII（加權）、^SOX（費半）')
    return [s.replace('.', '-')], 'us', s


def special(raw):
    """期貨與費半（白名單）→ dict(yahoo, code, market, type, name, exchange[, root, ref, kind])；一般代號回 None（走 candidates）。
    收 ES=F／ES1!／/ES、純 NQ／YM／RTY／GC、中文別名（ALIAS）；台指期 TX／TXF／TXF1!、費半期 SXF／SXF1! → 期交所（src='taifex'）。"""
    s = re.sub(r'\s+', '', raw or '').upper()   # 全半形空白（含中間的）都吃
    s = ALIAS.get(s, s)
    if s in IDX:
        return dict(IDX[s])
    m = FUT_IN.match(s)
    if not m:
        return None
    root, marked = m.group(2), bool(m.group(1) or m.group(3))
    if root in TWF_ROOT:
        r = TWF_ROOT[root]
        code, name = TWF[r]
        return {'yahoo': code, 'code': code, 'market': 'fut', 'type': 'FUTURE', 'name': name, 'exchange': 'TAIFEX',
                'root': r, 'src': 'taifex'}
    if root not in FUT or not (marked or root in FUT_BARE):
        return None
    y, ref, kind, name, ex = FUT[root]
    return {'yahoo': y, 'code': root + '1!', 'market': 'fut', 'type': 'FUTURE', 'name': name, 'exchange': ex,
            'root': root, 'ref': ref, 'kind': kind}


def _local(epoch, tz):
    return pd.Timestamp(epoch, unit='s', tz='UTC').tz_convert(tz).tz_localize(None)


def frame(res, interval):
    """chart.result → DataFrame o/h/l/c/v（index＝交易所當地時間、tz-naive；日K 正規化到日期），已除息還原。"""
    m = res.get('meta') or {}
    tz = m.get('exchangeTimezoneName') or 'UTC'
    ts = res.get('timestamp') or []
    cols = ['o', 'h', 'l', 'c', 'v']
    if not ts:
        return pd.DataFrame(columns=cols, dtype='float64')
    q = ((res.get('indicators') or {}).get('quote') or [{}])[0]
    idx = pd.to_datetime(np.asarray(ts, dtype='int64'), unit='s', utc=True).tz_convert(tz).tz_localize(None)
    df = pd.DataFrame({k: np.array(q.get(src) or [None] * len(ts), dtype='float64')
                       for k, src in zip(cols, ('open', 'high', 'low', 'close', 'volume'))}, index=idx)
    df = df.dropna(subset=['o', 'h', 'l', 'c'])
    if interval == '1d':
        df.index = df.index.normalize()
    df = df[~df.index.duplicated(keep='last')].sort_index()
    return div_adjust(df, (res.get('events') or {}).get('dividends'), tz)


def div_adjust(df, divs, tz):
    """除息往前還原：除息日之前的開高低收 ×(1 − 息 ÷ 除息前一根收盤)，多次相乘；量不動（＝Yahoo adjclose 口徑）。"""
    if not divs or df.empty:
        return df
    days = df.index.normalize().values
    f = np.ones(len(df))
    for ev in divs.values():
        amt, t = ev.get('amount'), ev.get('date')
        if not amt or not t:
            continue
        k = int(np.searchsorted(days, _local(t, tz).normalize().to_datetime64(), 'left'))   # 第一根 ≥ 除息日
        if 0 < k < len(df):
            pc = float(df['c'].iat[k - 1])
            if pc > amt:
                f[:k] *= 1 - amt / pc
    df = df.copy()
    for k in ('o', 'h', 'l', 'c'):
        df[k] = df[k].to_numpy() * f
    return df


# ═════════════════════════ 1H／4H／日／週 ═════════════════════════

def _tod(idx):
    return idx.hour * 60 + idx.minute


def _tday(idx):
    """期貨交易日（00:00）：前一天 18:00 起到當天 17:00。"""
    return (idx + FUT_SHIFT).normalize()


def _merge(df, key):
    g = df.groupby(key)
    return pd.DataFrame({'o': g['o'].first(), 'h': g['h'].max(), 'l': g['l'].min(), 'c': g['c'].last(), 'v': g['v'].sum(min_count=1)})


def _fut_1h(df):
    """期貨 1H（18:00～隔天 16:00 共 23 根整點 K）：丟 17:00 那根雜訊 K（休市時段）、丟沒對齊整點又沒價動的即時跳動點；
    提早收盤日對齊 :30 的 K 併進所在的整點；有價動卻量 0（18:00 開盤那根常見）＝缺量 → NaN。結束＝下一個整點，最晚交易日 17:00。"""
    t = _tod(df.index)
    moved = (df['h'] > df['l']) | (df['o'] != df['c'])
    on_hour = (df.index.minute == 0) & (df.index.second == 0)
    df = df[((t < 17 * 60) | (t >= 18 * 60)) & (on_hour | moved)].copy()
    df.loc[(df['v'] == 0) & ((df['h'] > df['l']) | (df['o'] != df['c'])), 'v'] = np.nan
    if not ((df.index.minute == 0) & (df.index.second == 0)).all():
        df = _merge(df, df.index.floor('h'))
    end = np.minimum(df.index + pd.Timedelta(hours=1), _tday(df.index) + pd.Timedelta(hours=17))
    return df, pd.DatetimeIndex(end)


def _fut_4h_key(idx):
    """期貨 4H 從 18:00 起切：18、22、02、06、10、14（14:00～17:00 那段只有 3 小時，同 TradingView）。"""
    return (idx + FUT_SHIFT).floor('4h') - FUT_SHIFT


def _fut_dvol(d1):
    """期貨日K 的量：0＝沒給、跟前一根一模一樣＝Yahoo 抄前一天（最近一個收完的交易日常見，事後才補正）→ 都當缺量 NaN。"""
    v = d1['v']
    bad = (v == 0) | (v == v.shift())
    if not bad.any():
        return d1
    d1 = d1.copy()
    d1.loc[bad, 'v'] = np.nan
    return d1


def bars_1h(df, market):
    """只留開盤起整點對齊的 1H（丟掉收盤那刻的假 K）；有價動卻量 0＝缺量 → NaN。回 (df, end)。
    盤中沒對齊整點、但有價動的 K（美股提早收盤日 13:00 那根）不丟，併進它所在那根 1H。期貨見 _fut_1h。"""
    if market == 'fut':
        return _fut_1h(df)
    o_m, c_m = SESS[market]
    t = _tod(df.index)
    moved = (df['h'] > df['l']) | (df['o'] != df['c'])
    df = df[(t >= o_m) & (t < c_m) & (((t - o_m) % 60 == 0) | moved)].copy()
    miss = (df['v'] == 0) & ((df['h'] > df['l']) | (df['o'] != df['c']))
    df.loc[miss, 'v'] = np.nan
    t = _tod(df.index)
    if ((t - o_m) % 60 != 0).any():
        key = df.index.normalize() + pd.to_timedelta(o_m + (t - o_m) // 60 * 60, unit='m')
        g = df.groupby(key)
        df = pd.DataFrame({'o': g['o'].first(), 'h': g['h'].max(), 'l': g['l'].min(), 'c': g['c'].last(),
                           'v': g['v'].sum(min_count=1)})
    day = df.index.normalize()
    end = np.minimum(df.index + pd.Timedelta(hours=1), day + pd.Timedelta(minutes=c_m))
    return df, pd.DatetimeIndex(end)


def bars_4h(h1, market):
    """1H → 4H：每個交易日從開盤起每 4 根 1H 一根（依時間切，缺根不會錯位）；標在該段開始時間。期貨見 _fut_4h_key。"""
    if market == 'fut':
        out = _merge(h1, _fut_4h_key(h1.index))
        end = np.minimum(out.index + pd.Timedelta(hours=4), _tday(out.index) + pd.Timedelta(hours=17))
        return out, pd.DatetimeIndex(end)
    o_m, c_m = SESS[market]
    day = h1.index.normalize()
    k = (_tod(h1.index) - o_m) // 240
    key = day + pd.to_timedelta(o_m + k * 240, unit='m')
    g = h1.groupby(key)
    out = pd.DataFrame({'o': g['o'].first(), 'h': g['h'].max(), 'l': g['l'].min(), 'c': g['c'].last(),
                        'v': g['v'].sum(min_count=1)})
    end = np.minimum(out.index + pd.Timedelta(minutes=240), out.index.normalize() + pd.Timedelta(minutes=c_m))
    return out, pd.DatetimeIndex(end)


def bars_d(d1, market):
    """日K：結束＝當天收盤。期貨用 Yahoo 的交易日（K 標在交易日 00:00＝前一天 18:00～當天 17:00，收盤＝結算價），結束＝當天 17:00。"""
    if market == 'fut':
        d1 = _fut_dvol(d1)
    return d1, d1.index + pd.Timedelta(minutes=SESS[market][1])


def bars_w(d1, market):
    """日K → 週K（週一～週五）；標在該週最後一個交易日；結束＝該週五收盤（週五休市也一樣，晚半天定案而已）。"""
    if market == 'fut':
        d1 = _fut_dvol(d1)
    mon = d1.index - pd.to_timedelta(d1.index.weekday, unit='D')
    g = d1.groupby(mon)
    out = pd.DataFrame({'o': g['o'].first(), 'h': g['h'].max(), 'l': g['l'].min(), 'c': g['c'].last(),
                        'v': g['v'].sum(min_count=1)})
    last = pd.Series(d1.index, index=d1.index).groupby(mon).last()
    end = out.index + pd.Timedelta(days=4, minutes=SESS[market][1])
    out.index = pd.DatetimeIndex(last.values)
    return out, pd.DatetimeIndex(end)


BUILD = {'1H': bars_1h, 'D': bars_d, 'W': bars_w}


def build(df, tf, market, now_local, data_t=None):
    """回 (bars, final)；final[i]＝該根已收完：結束時間 ≤ 現在；結束在收盤的那根（含日K、週K）要再等 GRACE。
    now_local 要傳「資料抓下來的時間」（快取的資料不會有抓之後的成交）。
    期貨盤中的 K（不是收在 17:00 那根）：Yahoo 期貨資料晚約 10 分鐘 → 要資料時間 data_t（meta.regularMarketTime）已過結束時間才定案；
    沒給 data_t 就等 GRACE；data_t 一直沒過（提早收盤日停在休市前最後一筆）就等滿 1 小時。"""
    if tf == '4H':
        h1, _ = bars_1h(df, market)
        b, end = bars_4h(h1, market)
    else:
        b, end = BUILD[tf](df, market)
    at_close = _tod(end) == SESS[market][1]
    fin = end + pd.to_timedelta(np.where(at_close, GRACE_TW if market == 'tw' else GRACE, 0), unit='s') <= now_local
    if market == 'fut':
        if data_t is None:
            mid = end + pd.Timedelta(seconds=GRACE) <= now_local
        else:
            mid = (end <= data_t) | (end + pd.Timedelta(hours=1) <= now_local)
        fin = np.where(at_close, fin, mid)
    return b, np.asarray(fin, dtype=bool)


# ═════════════════════════ 期貨換月（價格不還原，只標出換月那根） ═════════════════════════
# Yahoo 連續月（=F）到期前直接接下一個合約、沒有還原，也拿不到過期合約。
#   日K／週K：日曆＋量（2026-11-10 用 ESZ26、CLZ26、GCZ26 逐根比對確認，歷史各季／各月用「量的跳升固定比價格換月早一天」佐證）：
#     股指＝季月第三個週五 E（遇假日往前）後的第一個交易日；CL＝LTD＋1（LTD＝25 日，不是營業日就用它前面最後一個營業日，再往前 3 個營業日）；
#     GC＝FND（交割月 G/J/M/Q/Z 前一個月最後營業日）或 FND＋1：{FND−1, FND} 裡量跳升最大那天的隔天；量看不出來（跳升 < 1.3 倍）才改挑開盤跳空大的那天。
#     （舊做法在窗口裡挑價差／跳空最大那天，波動大的時期會被雜訊騙走：CL 三成標在 LTD、股指 2016／2018／2020 差好幾天。）
#   1H／4H：Yahoo 比日K 早幾天、在 K 中間換 → 從「期貨 ÷ 參考標的」價差（basis）的跳動找那一天：
#     股指窗口 [E−8 天, E+3 天]；GC 窗口 FND−5～+2 營業日；CL 窗口 LTD−5～+2 營業日；窗口內 |Δln(F/R)| 最大那天、要大於 max(15bp, 3×近一年 MAD)
#     （窗口裡一定有一次換月，門檻只是擋純雜訊；CL 2025-11、2026-02 價差只有 −0.21%／−0.25%）。
#     價差跳動 < 25bp（弱）時只在「不是缺口」的 K 裡挑：價差這麼小，換月本身不會做出缺口，挑錯也不能把真的缺口藏掉。
#     F 用 15:00 那根 1H 的收盤（收在 16:00＝參考標的收盤）。換月那根＝當天「|報酬| × √(量跳升倍數÷同時段平常倍數)」最大、方向和 Δbasis 一樣的那根：
#     舊合約快到期時量很小、新合約一接上量就暴增，所以拼接那根的量跳升特別大（GC 2026-07-29 03:00 是平常的 4.8 倍；同一天 14:00 的 FOMC 行情 K 只有 3.2 倍）。
#   拼接有固定形狀時先認形狀、不看價差（2026-11-10 對 Yahoo 1H 逐根核對）：
#     ①平盤爆量那根：整根 h＝l、量 ≥ 近 200 根中位數 20 倍＝新合約接上時塞進來的一根（股指 2024-06-21／09-20／12-20、2025-06-20 16:00，
#       CL 2024-09-20、2025-06-20 16:00）→ 窗口內有這根就是它。
#     ②資料斷層後第一根：LTD＋1（股指 E＋1、GC FND）那天的第一根，前面跟上一個交易日之間斷了 8～24 小時
#       （CL 2024-08～2025-07：Yahoo 一路跟舊合約到 LTD 14:30 結算，之後沒資料，隔天 03:00 才接新合約）；
#       斷層前一根早於 16:00（舊合約最後交易日當天就停了，不是正常收盤）時，連著週末／假日最長 4 天也算
#       （NQ 2025-06：06-20 09:30 到期結算後沒資料，Juneteenth＋週末斷 57 小時，06-22 18:00 才接新合約）。
#       正常週末斷層前一根是 16:00 → 不算，不會把一般的週日開盤當成換月。
#     CL 的①（平盤爆量）就是 CL1! 換到新合約那根（微型合約對照組同一根換）→ 只標這一根；下一個時段第一根兩邊都已是新合約，
#       它的跳空是真行情、照算缺口（2025-06-22 18:00 週日開盤伊朗空襲 +5%、2024-09-22 18:00 都不標換月；2026-11-10 主對話更正：「換月要標、換月跳空不算」只管真正換的那根）。
#   參考標的抓不到：1H／4H 只認上面兩種形狀（日K／週K 本來就只用日曆）。
ROLL_MIN = 0.0015
ROLL_MAD_K = 3
ROLL_STRONG = 0.0025
ROLL_FLAT_X = 20
ROLL_HOLE_H = (8, 24)
ROLL_HOLE_LONG = 96                       # 斷層前一根早於 16:00 時，最長 4 天（連週末／假日）


def roll_windows(kind, days):
    """回 [(窗口內交易日, 兩天候選(GC／CL 日K 用), 只用日曆時的換月日, 股指到期日 E)]；days＝交易日（已排序）。
    資料最後一天之後用平日補（還沒到的到期日也算得出窗口；窗口裡沒資料的日子偵測時自然跳過）。"""
    out = []
    if not len(days):
        return out
    # 前後用平日補：還沒到的到期日也算得出窗口；資料第一天之前的窗口（CL 第一個 LTD 在資料開頭）也要算，窗口裡沒資料的日子偵測時自然跳過
    days = pd.bdate_range(end=days[0] - pd.Timedelta(days=1), periods=10).append(days).append(
        pd.bdate_range(days[-1] + pd.Timedelta(days=1), periods=45))
    D = lambda k: days[k] if 0 <= k < len(days) else None
    last_le = lambda x: int(days.searchsorted(x, 'right')) - 1
    for y in range(days[0].year, days[-1].year + 1):
        for mth in range(1, 13):
            if kind == 'eq':
                if mth % 3:
                    continue
                d1 = pd.Timestamp(y, mth, 1)
                f3 = d1 + pd.Timedelta(days=(4 - d1.weekday()) % 7 + 14)        # 第三個週五
                k = last_le(f3)
                E = D(k)
                if E is None or E.month != mth:
                    continue
                hi = max(E + pd.Timedelta(days=3), D(k + 1))                  # 週四到期（週五休市）也要含下週一
                out.append((days[(days >= E - pd.Timedelta(days=8)) & (days <= hi)], None, D(k + 1), E))
            else:
                if kind == 'gc':
                    if mth not in (1, 3, 5, 7, 11):                             # 交割月 G J M Q Z 的前一個月（跳過 V）
                        continue
                    k = last_le(pd.Timestamp(y, mth, 1) + pd.offsets.MonthEnd(0))
                    if D(k) is None or D(k).month != mth:
                        continue
                    fb = D(k)
                else:
                    k0 = last_le(pd.Timestamp(y, mth, 25))
                    if D(k0) is None or D(k0).month != mth:
                        continue
                    k = k0 - 3
                    fb = D(k + 1)
                if k - 5 < 0 or k + 2 >= len(days):
                    continue
                out.append((days[k - 5:k + 3], days[k:k + 2], fb, None))
    return out


def roll_days(kind, F, R, gap_o=None, fill=False, days=None, v=None):
    """F：期貨每個交易日的比較價（index＝日期）；R：參考標的日K 收盤（None＝抓不到）；gap_o：ln(開/前收)（GC／CL 日K 給）；
    fill：True＝日K／週K，用日曆＋量（見上面）；False＝1H／4H，在窗口裡找價差跳動那天。
    days：交易日（不給＝F 的日期；1H 要給全部交易日，到期日那天常沒有 15:00 那根）。v：日K 的量（GC 用）。
    回 [(換月日＝第一根新合約那天, 前一個比對日或 None, Δbasis／跳空 或 None, 股指到期日 E 或 None)]。"""
    out = []
    days = F.index if days is None else days
    wins = roll_windows(kind, days)
    seen = lambda d: d is not None and days[0] <= d <= days[-1]   # 還沒到（或資料開始前）的日子不標
    db = None
    if R is not None:
        j = pd.concat([F.rename('f'), R.rename('r')], axis=1, join='inner').dropna()
        # 股指日K：到期日那天 Yahoo 的收盤是到期合約的最後結算價（早盤特別開盤價），不是收盤 → 那天不比，Δbasis 直接跨過去
        j = j[(j['f'] > 0) & (j['r'] > 0) & ~(fill and j.index.isin([w[3] for w in wins if w[3] is not None]))]
        if len(j) > 30:
            db = np.log(j['f'] / j['r']).diff().dropna()
    if fill:
        lv = None if v is None else np.log(v.where(v > 0)).diff()
        for win, cand, fb, E in wins:
            d = fb
            if kind == 'gc':
                k = int(days.searchsorted(cand[0]))
                jv = lv.reindex(days[max(k - 1, 0):k + 1]).dropna() if lv is not None else pd.Series(dtype=float)
                g = gap_o.reindex(cand).abs() if gap_o is not None else None
                if len(jv) and jv.max() >= np.log(1.3):
                    d = days[days.get_loc(jv.idxmax()) + 1]
                elif g is not None and g.notna().all():
                    d = g.idxmax()
            if not seen(d):
                continue
            # 標籤上的跳動：GC／CL 用開盤跳空（日K 結算時間跟 ETF 收盤不同，價差雜訊大）；股指用價差
            step = gap_o.get(d) if gap_o is not None else db.get(d) if db is not None else None
            out.append((d, None, None if step is None or not np.isfinite(step) else float(step), E))
        return out
    if db is None:
        return out
    tail = db.iloc[-260:]
    thr = max(ROLL_MIN, ROLL_MAD_K * float((tail - tail.median()).abs().median()))
    for win, cand, fb, E in wins:
        x = db.reindex(win).dropna()
        d = x.abs().idxmax() if len(x) else None
        if d is not None and abs(x[d]) > thr:
            k = db.index.get_loc(d)
            out.append((d, db.index[k - 1] if k else None, float(x[d]), E))
    return out


def _splices(kind, src, days, R):
    """1H 換月拼接那根：回 [(T＝那根 1H 的時間, 跳動 log 或 None)]。先認形狀（平盤爆量、資料斷層，見上面），再看價差跳動。"""
    s15 = src['c'][(src.index.hour == 15) & (src.index.minute == 0)]
    F = pd.Series(s15.to_numpy(), index=s15.index.normalize())
    F = F[~F.index.duplicated(keep='last')]
    tdi = _tday(src.index)
    ret = np.log(src['c'] / src['c'].shift())
    lr = np.log(src['v'].where(src['v'] > 0)).ffill().diff()       # 量跳升倍數（log），扣掉同時段近 20 天的中位數
    base = lr.groupby(src.index.hour).transform(lambda x: x.rolling(20, min_periods=5).median().shift())
    vz = np.exp(lr - base).fillna(1.0).clip(lower=1.0)
    med = src['v'].rolling(200, min_periods=20).median().shift()
    flat = ((src['h'] == src['l']) & (src['v'] >= ROLL_FLAT_X * med)).to_numpy()
    kd = days.searchsorted(tdi)
    dh = np.r_[0.0, np.diff(src.index.asi8) / 3.6e12]
    pt = np.r_[24 * 60, np.asarray(_tod(src.index))[:-1]]          # 斷層前一根的時刻（分）
    hole = (dh >= ROLL_HOLE_H[0]) & ((dh < ROLL_HOLE_H[1]) | ((dh <= ROLL_HOLE_LONG) & (pt < 16 * 60))) & (np.r_[0, np.diff(kd)] == 1)
    isgap = (src['l'] > src['h'].shift()) | (src['h'] < src['l'].shift())
    byday = {d: (prev, step) for d, prev, step, _ in roll_days(kind, F, R, days=days)}
    out = []
    for win, cand, fb, E in roll_windows(kind, days):
        T = src.index[tdi.isin(win) & flat][:1]
        if not len(T):
            T = src.index[(tdi == fb) & hole][:1]
        if len(T):
            out += [(x, float(ret[x]) if np.isfinite(ret[x]) else None) for x in T]
            continue
        d = next((x for x in win if x in byday), None)
        if d is None:
            continue
        prev, step = byday[d]
        if prev is None:                                          # 價差第一個比對日（1H 歷史開頭）：往前一個交易日起算，不能只看當天
            k = int(days.searchsorted(d))
            prev = days[k - 1] if k else None
        lo = prev + pd.Timedelta(hours=15) if prev is not None else src.index[0] - pd.Timedelta(hours=1)
        seg = ret[(ret.index > lo) & (ret.index <= d + pd.Timedelta(hours=15))].dropna()
        if abs(step) < ROLL_STRONG:
            seg = seg[~isgap.reindex(seg.index).to_numpy()]
        same = seg[np.sign(seg) == np.sign(step)]
        seg = same if len(same) else seg
        if seg.empty:
            continue
        T = (seg.abs() * np.sqrt(vz.reindex(seg.index))).idxmax()
        e16 = E + pd.Timedelta(hours=16) if E is not None else None   # 2025-06 以前股指 1H 在到期日 16:00 那根換（那天 15:00 常沒有 K）
        if e16 is not None and e16 in seg.index:
            T = e16
        out.append((T, step))
    return out


def find_rolls(kind, tf, src, bars, R):
    """src：1H（tf＝1H／4H，已過 bars_1h）或日K（D／W，已修量）；bars：要輸出的 K；R：參考標的日K 收盤。
    回 [{i, t, dir, step_pct, label}]（i＝bars 的位置；dir／step_pct＝換月那根的跳動，只靠日曆時是 None）。"""
    out = []
    if tf in ('1H', '4H'):
        days = pd.DatetimeIndex(_tday(src.index).unique()).sort_values()
        hits = []
        for T, step in _splices(kind, src, days, R):
            key = T if tf == '1H' else _fut_4h_key(pd.DatetimeIndex([T]))[0]
            hits.append((np.flatnonzero(bars.index == key), step))
    else:
        F = src['c']
        F = F[~F.index.duplicated(keep='last')]
        gap_o = None if kind == 'eq' else np.log(src['o'] / src['c'].shift())
        mon = bars.index - pd.to_timedelta(bars.index.weekday, unit='D')
        hits = [(np.flatnonzero(bars.index == d) if tf == 'D' else np.flatnonzero(mon == d - pd.Timedelta(days=d.weekday())), step)
                for d, _, step, _ in roll_days(kind, F, R, gap_o, fill=True, v=src['v'])]
    for hit, step in hits:
        if not len(hit):
            continue
        i = int(hit[0])
        if out and out[-1]['i'] == i:
            continue
        with A.full_times(tf in ('1H', '4H')):
            t = A._d(bars.index[i])
        out.append({'i': i, 't': t, 'dir': None if step is None else 'up' if step >= 0 else 'down',
                    'step_pct': None if step is None else round(float(np.exp(step) - 1) * 100, 2), 'label': ROLL_LABEL})
    return out


# ═════════════════════════ 台指期／費半期（期交所 TAIFEX 官方日資料，11-10） ═════════════════════════
# 來源：POST futDataDown（down_type=1、commodity_id=TX／SXF、起迄 yyyy/mm/dd，一次最多一個月；免金鑰、cp950 CSV；
#       出錯一律 HTTP 200＋HTML → 內容以 < 開頭＝失敗）。欄位：日期、契約、月份、開高低收、漲跌、漲跌%、量、結算、未平倉…、第 18 欄交易時段（一般／盤後）。
# 盤別：期交所把盤後（夜盤，D−1 15:00～D 05:00）的交易日期標在 D（＝隔天；週五夜盤標下週一）→ 直接併進 D 那根：
#       開＝夜盤開、高低＝兩段極值、收＝日盤收、量＝兩段相加；某段沒成交就只用另一段，兩段都沒成交那天沒有 K。
#       （2026-10 實測：夜盤開 vs 前一天日盤收 中位差 44 點、vs 同一天日盤收 703 點；到期合約 202610 在到期日 10/21 還有盤後列 → 盤後列是當天日盤之前那段。）
# 近月連續：每天取當天掛牌的最小 6 位數月份（週契約 202611W2、價差 202611/202612 剔除）；到期合約隔天就不在清單 → 台指期換月＝最後交易日隔天；
#       費半期最後結算日（最後交易日的次一營業日）那天舊合約只剩結算前夜盤、日盤不交易 → 那天就換（taifex_daily 的例外），
#       價格不還原；換月那根＝月份跟前一根不同的那根（只靠合約月份，不用猜），跟 Yahoo 期貨同一條路（analyze_bars 的 rolls）。
# 資料：Next repo ta-engine/data/fut_TX.json、fut_SXF.json（Skill\taifex_backfill.py 產生、commit 進 repo），查詢時再抓「回補檔最後一天～今天」
#       （一次 28 天、最多 3 段同時抓、總共最多等 3 秒）；抓不到（或期交所慢、3 秒內沒全回）照回回補檔＋註記「期交所最新資料暫時讀不到，資料到 YYYY-MM-DD」，
#       沒有回補檔才 502。
TWF_URL = 'https://www.taifex.com.tw/cht/3/futDataDown'
TWF_SCHEMA = 'taifex-cont-1'
TWF_DIR = os.path.join(HERE, 'data')
TWF_DAY, TWF_NIGHT = '一般', '盤後'
TWF_WIN = 28                             # 期交所一次最多查一個月
TWF_MAX_REQ = 3
TWF_BUDGET = 3.0                         # 補抓總時限（秒）：幾段同時抓，時間到還沒全回就用回補檔＋註記（台指期日K 查詢要 5 秒內回）
TWF_TIMEOUT = TWF_BUDGET
TWF_RETRY = 300                          # 期交所連不上時，5 分鐘後再試（不用等 15 分鐘快取）
TWF_TFS = ['D', 'W']
TWF_DAILY_ONLY = '期交所只有日資料：台指期、費半期只提供日K、週K'
TWF_DOWN = '期交所暫時連不上，請稍後再試'
TWF_STALE = '期交所最新資料暫時讀不到，資料到 %s'
TWF_OLD = '回補檔太舊，期交所資料只補到 %s'
TWF_NOTE = ('期交所官方日資料：近月連續（台指期最後交易日隔天、費半期最後結算日當天換下一個月）、價格沒有還原；換月那根（圖上標「%s」）的跳空不算缺口、不進撐壓、不算島狀反轉；'
            '日K＝夜盤＋日盤（夜盤算到隔天），量＝兩段相加' % ROLL_LABEL)
TWF_SESSION = '含夜盤（夜盤算到隔天）'
# 即時未定案那根（12-02）：日資料只有收完的盤 → 盤中再問期交所即時行情 MIS getQuoteList（POST JSON、免金鑰）：
#   夜盤 15:00～隔天 05:00 取 MarketType 1（算到下一個交易日；週五夜盤＝下週一、跳過休市日），
#   日盤 08:45～15:00 取 MarketType 0（13:45 收盤後 MIS 還留著日盤報價；日資料一般列出來了就不加），跟當天已收的前一晚夜盤
#   （日資料裡只有夜盤那根）併一根：開＝夜盤開、高低取極值、收＝即時價；量直接用 MIS（CTotalVolume 已是前一晚夜盤＋日盤累計，12-02 實測）。
#   前一晚夜盤日資料還沒出 → 只有日盤開高低，註記。其他時段不加。
#   近月＝MIS 列出的月份裡（有沒有價都算）目標交易日還沒過最後交易日（台指期第三個週三遇休市往後延、費半期第三個週五遇休市往前提）
#   的最小月份＝taifex_daily 的換月口徑；近月沒價就當讀不到，不退到遠月。
#   跟日資料補抓同時發、最多等 1.5 秒；讀不到（含格式不對）就不加，註記最後一根是哪天哪一盤。這根 final=false（只上圖、不進訊號）。
#   日資料讀不到（stale）或沒接到前一個交易日 → 不接（免得中間缺一段卻像最新）。日盤還沒收的那天接了即時那根後照樣不定案。
TWF_MIS_URL = 'https://mis.taifex.com.tw/futures/api/getQuoteList'
TWF_MIS_CID = {'TX': 'TXF', 'SXF': 'SXF'}
TWF_MIS_BUDGET = 1.5
TWF_LTD_WD = {'TX': 2, 'SXF': 4}         # 最後交易日＝第三個週三／週五
TWF_LIVE = '；最後一根含即時價 %s'
TWF_LIVE_FAIL = '即時價暫時讀不到，最後一根是 %s'
TWF_LIVE_NO_NIGHT = '前一晚夜盤期交所還沒公布，最後一根的開高低先只算今天日盤'
# shortcut: 只寫 2026–2027 休市日（抄 tw_holidays._FALLBACK），每年 12 月補下一年（引擎副本在 Vercel 上讀不到 tw_holidays 快取）
TWF_CLOSED = frozenset(
    '2026-01-01 2026-02-12 2026-02-13 2026-02-16 2026-02-17 2026-02-18 2026-02-19 2026-02-20 2026-02-27 2026-04-03 2026-04-06 '
    '2026-05-01 2026-06-19 2026-09-25 2026-09-28 2026-10-09 2026-10-26 2026-12-25 '
    '2027-01-01 2027-02-02 2027-02-03 2027-02-04 2027-02-05 2027-02-08 2027-02-09 2027-02-10 2027-03-01 2027-04-05 2027-04-06 '
    '2027-04-30 2027-06-09 2027-09-15 2027-09-28 2027-10-11 2027-10-25 2027-12-24 2027-12-31'.split())
# 2028 官方表要等人事總處 2027 年中公告（12-02 查：TWSE queryYear=117 仍回 116 年表）→ 不推算；查詢年份不在表裡就註記
TWF_YEARS = frozenset(int(d[:4]) for d in TWF_CLOSED)
TWF_NO_CAL = '%d 年休市日表尚未建立，國定假日前的夜盤歸屬可能錯一天'
TWF_SEE = {'SXF': {'code': '^SOX', 'text': '^SOX 是指數版（費城半導體指數，Yahoo 資料）'}}
TWF_EXTRA = {'SXF': '費半期成交量小（日盤常只有幾十口），日盤收在台北 13:45（美股休市時）'}


def taifex_post(cid, s, e, timeout=TWF_TIMEOUT):
    """期交所下載 cid 在 [s, e]（Timestamp，最多一個月）的 CSV 文字；連不上／回 HTML → EngineError 502。"""
    data = urllib.parse.urlencode({'down_type': '1', 'commodity_id': cid, 'commodity_id2': '',
                                   'queryStartDate': s.strftime('%Y/%m/%d'), 'queryEndDate': e.strftime('%Y/%m/%d')}).encode()
    try:
        with urllib.request.urlopen(urllib.request.Request(TWF_URL, data=data, headers={'User-Agent': UA}), timeout=timeout) as r:
            txt = r.read().decode('cp950', 'replace')
    except Exception:
        raise EngineError(502, 'upstream', TWF_DOWN)
    if txt.lstrip().startswith('<'):
        raise EngineError(502, 'upstream', TWF_DOWN)
    return txt


def taifex_rows(txt, cid):
    """CSV → [(日期 yyyy/mm/dd, 月份 int, 時段, o, h, l, c, v, 最後交易日)]；只留 cid 的 6 位數月份（週契約、價差列剔除）；
    價格 '-'＝那段沒成交 → None；最後交易日欄＝日盤列的結算價是 0（期交所到期的寫法，每次到期一次：TX 十年 130 次、標在最後交易日；
    SXF 11 次、標在最後結算日＝最後交易日（第三個週五）的次一營業日）。"""
    num = lambda x: None if x.strip() in ('', '-', 'NULL') else float(x)
    out = []
    for r in csv.reader(io.StringIO(txt)):
        if len(r) < 18 or r[1].strip() != cid:
            continue
        m = r[2].strip()
        if not (len(m) == 6 and m.isdigit()):
            continue
        try:
            out.append((r[0].strip(), int(m), r[17].strip(), num(r[3]), num(r[4]), num(r[5]), num(r[6]), num(r[9]) or 0.0,
                        r[17].strip() == TWF_DAY and r[10].strip() == '0'))
        except ValueError:
            continue
    return out


def _twf_seg(x):
    """一段（日盤或夜盤）可不可用：沒有收盤＝那段沒成交 → None；期交所只成交一筆時常只給開、收（高低 '-'）→ 用開收補高低。"""
    o, h, l, c = x[3:7]
    if c is None:
        return None
    o = c if o is None else o
    return x[:3] + (o, max(o, c) if h is None else h, min(o, c) if l is None else l, c) + tuple(x[7:])


def taifex_daily(rows):
    """taifex_rows → 近月連續日K DataFrame（index＝交易日；o h l c v、m＝合約月份、day＝有日盤成交）。
    近月＝當天掛牌的最小月份；只有一個例外：它那天日盤結算價 0 卻沒有日盤成交＝到期合約只剩結算前的夜盤
    （費半期：最後交易日＝第三個週五，最後結算日＝次一營業日，期交所把結算 0 標在結算日那列，那天日盤不交易，
    只剩週五晚上結算前那段夜盤記在週一）→ 那天直接用下一個月份（不然那根只剩舊合約幾小時的夜盤、新合約整個日盤被丟掉、換月晚一天）。
    台指期最後交易日＝結算日、當天日盤有成交，不受影響。平常近月整天沒成交（不是到期日）→ 那天沒有 K，不跳月份。"""
    by = {}
    for x in rows:
        by.setdefault(x[0], []).append(x)
    rec = []
    for d in sorted(by):
        near = min(x[1] for x in by[d])
        seg = {y[2]: y for y in map(_twf_seg, by[d]) if y and y[1] == near}
        if TWF_DAY not in seg and any(x[1] == near and x[8] for x in by[d]):
            nxt = [y for y in map(_twf_seg, by[d]) if y and y[1] > near]
            if nxt:
                near = min(y[1] for y in nxt)
                seg = {y[2]: y for y in nxt if y[1] == near}
        D, N = seg.get(TWF_DAY), seg.get(TWF_NIGHT)
        ps = [x for x in (N, D) if x]
        if not ps:
            continue
        rec.append((pd.Timestamp(d.replace('/', '-')), ps[0][3], max(x[4] for x in ps), min(x[5] for x in ps), (D or N)[6],
                    float(sum(x[7] for x in ps)), near, D is not None))
    df = pd.DataFrame(rec, columns=['t', 'o', 'h', 'l', 'c', 'v', 'm', 'day'])
    return df.set_index('t').sort_index()


def twf_problems(j):
    """回補檔格式檢查（引擎載入與 --check-vendor 共用）；回問題清單，空＝可用。"""
    if not isinstance(j, dict) or j.get('schema') != TWF_SCHEMA:
        return ['schema 不是 %s' % TWF_SCHEMA]
    ks = ('t', 'o', 'h', 'l', 'c', 'v', 'm')
    if not all(isinstance(j.get(k), list) for k in ks):
        return ['缺欄位（要有 %s）' % '／'.join(ks)]
    n = len(j['t'])
    bad = ['%s 長度 %d ≠ t 的 %d' % (k, len(j[k]), n) for k in ks if len(j[k]) != n]
    if n < MIN_BARS:
        bad.append('只有 %d 根' % n)
    if any(a >= b for a, b in zip(j['t'], j['t'][1:])):
        bad.append('日期沒有由舊到新、或重複')
    if n and j.get('through') != j['t'][-1]:
        bad.append('through ≠ 最後一天')
    return bad


def taifex_load(root, d=None):
    """讀回補檔 fut_<root>.json → DataFrame（同 taifex_daily；day 一律 True：回補檔不收結尾只有夜盤的那幾根）；沒有／壞掉回 None。"""
    try:
        with open(os.path.join(d or TWF_DIR, 'fut_%s.json' % root), encoding='utf-8') as f:
            j = json.load(f)
    except Exception:
        return None
    if twf_problems(j):
        return None
    df = pd.DataFrame({k: np.asarray(j[k], 'float64') for k in ('o', 'h', 'l', 'c', 'v')}, index=pd.to_datetime(j['t']))
    df['m'] = np.asarray(j['m'], 'int64')
    df['day'] = True
    return df


def taifex_series(root, now, post=taifex_post):
    """回補檔＋即時補抓（從回補檔最後一天起抓；那天重抓，蓋掉回補）。回 (df, 註記或 None, cached, fetched_at)。
    快取同 Yahoo（行程記憶體，15 分鐘；期交所連不上時 5 分鐘後再試）。"""
    k = ('taifex', root)
    e = _CACHE.get(k)
    if e and now - e[0] < (TTL_INTRA if e[1][1] is None else TWF_RETRY):
        return e[1][0], e[1][1], True, e[0]
    base = taifex_load(root)
    today = _local(now, 'Asia/Taipei').normalize()
    s0 = base.index[-1] if base is not None else today - pd.Timedelta(days=TWF_WIN * TWF_MAX_REQ - 1)
    wins, s = [], s0
    while len(wins) < TWF_MAX_REQ and s <= today:
        e_ = min(today, s + pd.Timedelta(days=TWF_WIN - 1))
        wins.append((s, e_))
        s = e_ + pd.Timedelta(days=1)
    rows, why = [], (TWF_OLD if s <= today else None)
    if wins:                                  # 幾段同時抓、總共最多等 TWF_BUDGET 秒（期交所慢的時候不拖垮查詢）
        ex = ThreadPoolExecutor(len(wins))
        futs = [ex.submit(post, root, a, b) for a, b in wins]
        done = wait(futs, timeout=TWF_BUDGET)[0]
        ex.shutdown(wait=False, cancel_futures=True)
        for f in futs:                        # 只接從頭連續抓到的那幾段（中間缺一段就不能往後接）
            if f not in done or f.exception() is not None:
                why = TWF_STALE
                break
            rows += taifex_rows(f.result(), root)
    if why == TWF_STALE and base is None and not rows:
        raise EngineError(502, 'upstream', TWF_DOWN)
    live = taifex_daily(rows)
    if base is None:
        df = live
    else:
        df = pd.concat([base[base.index < live.index[0]], live]) if len(live) else base
    if df.empty:
        raise EngineError(502, 'upstream', TWF_DOWN)
    note = why % A._d(df.index[-1]) if why else None
    _CACHE[k] = (now, (df, note))
    while len(_CACHE) > CACHE_MAX:
        _CACHE.pop(min(_CACHE, key=lambda x: _CACHE[x][0]))
    return df, note, False, now


def twf_rolls(df, tf, bars):
    """換月那根：合約月份跟前一根不同的那天（W＝含那天的那一週）；格式同 find_rolls（只靠合約月份 → dir／step_pct＝None）。"""
    m = df['m'].to_numpy()
    days = df.index[np.flatnonzero(m[1:] != m[:-1]) + 1]
    mon = bars.index - pd.to_timedelta(bars.index.weekday, unit='D')
    out = []
    for d in days:
        hit = np.flatnonzero(bars.index == d) if tf == 'D' else np.flatnonzero(mon == d - pd.Timedelta(days=d.weekday()))
        if len(hit) and not (out and out[-1]['i'] == int(hit[0])):
            out.append({'i': int(hit[0]), 't': A._d(bars.index[int(hit[0])]), 'dir': None, 'step_pct': None, 'label': ROLL_LABEL})
    return out


def taifex_mis(cid, mtype, timeout=TWF_MIS_BUDGET):
    """期交所即時行情：cid（TXF／SXF）所有月份的報價列；mtype '0'＝一般、'1'＝盤後。出錯照拋（呼叫端當讀不到）。"""
    body = json.dumps({'MarketType': mtype, 'SymbolType': 'F', 'KindID': '', 'CID': cid, 'ExpireMonth': '', 'RowSize': '全部',
                       'PageNo': '', 'SortColumn': '', 'AscDesc': 'A'}).encode('utf-8')
    req = urllib.request.Request(TWF_MIS_URL, data=body, headers={'Content-Type': 'application/json', 'User-Agent': UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode('utf-8', 'replace'))['RtData']['QuoteList']


def _twf_open(d):
    return d.weekday() < 5 and A._d(d) not in TWF_CLOSED


def _twf_next(d):
    d += pd.Timedelta(days=1)
    while not _twf_open(d):
        d += pd.Timedelta(days=1)
    return d


def twf_live_slot(nl):
    """台北時間 nl → (這根的交易日, MIS MarketType, 這段開盤時間)；不在盤中回 None。夜盤（15:00～隔天 05:00）算到開盤那天的下一個交易日。"""
    today, tod = nl.normalize(), nl.hour * 60 + nl.minute
    if 8 * 60 + 45 <= tod < 15 * 60:
        return (today, '0', today + pd.Timedelta(minutes=8 * 60 + 45)) if _twf_open(today) else None
    if 5 * 60 <= tod < 15 * 60:
        return None
    s = today if tod >= 15 * 60 else today - pd.Timedelta(days=1)
    return (_twf_next(s), '1', s + pd.Timedelta(hours=15)) if _twf_open(s) else None


def _twf_ltd(root, ym):
    """最後交易日：第三個週三（TX）／週五（SXF）；遇休市 TX 往後延、SXF 往前提（fut_SXF 2026-06：6/19 端午 → 6/18 最後交易、6/22 結算換月）。"""
    d = pd.Timestamp(ym // 100, ym % 100, 1)
    d += pd.Timedelta(days=(TWF_LTD_WD[root] - d.weekday()) % 7 + 14)
    step = pd.Timedelta(days=-1 if root == 'SXF' else 1)
    while not _twf_open(d):
        d += step
    return d


def twf_live_bar(root, quotes, target, t0, nl):
    """MIS 報價列 → 近月那筆 (月份, o, h, l, c, v, 報價時間)；近月沒有可用報價回 None（不退到遠月）。
    近月＝列出的月份裡（有沒有價都算）還沒過最後交易日的最小那個。報價時間要落在這段開盤～現在，擋掉上一段的舊報價；
    夜盤過午夜的 CDate 可能是開盤那天 → 只有夜盤准往後挪一天。"""
    num = lambda x: float(x) if x not in (None, '', '-') and float(x) > 0 else None
    shifts = (pd.Timedelta(0), pd.Timedelta(days=1)) if t0.hour >= 15 else (pd.Timedelta(0),)
    qs = []
    for q in quotes if isinstance(quotes, list) else ():
        mt = re.match(r'^[A-Z]{3}([A-L])(\d)-[FM]$', str(q.get('SymbolID', ''))) if isinstance(q, dict) else None
        if not mt:
            continue
        y = nl.year - nl.year % 10 + int(mt.group(2))
        ym = (y + 10 if y < nl.year - 1 else y) * 100 + ord(mt.group(1)) - 64
        if target <= _twf_ltd(root, ym):         # 已過最後交易日（到期那晚還掛著的舊合約）不算
            qs.append((ym, q))
    near = min((ym for ym, _ in qs), default=None)
    for ym, q in qs:
        if ym != near:
            continue
        try:
            c, o, h, l = (num(q.get(k)) for k in ('CLastPrice', 'COpenPrice', 'CHighPrice', 'CLowPrice'))
            qt = pd.to_datetime(str(q.get('CDate', '')) + str(q.get('CTime', '')), format='%Y%m%d%H%M%S')
            v = float(q.get('CTotalVolume') or 0)
        except (ValueError, TypeError):
            continue
        if c is None or not any(t0 <= qt + s <= nl + pd.Timedelta(minutes=10) for s in shifts):
            continue
        o = c if o is None else o
        return (ym, o, max(o, c) if h is None else h, min(o, c) if l is None else l, c, v, qt)
    return None


def twf_add_live(df, root, quotes, slot, nl):
    """把即時那根接到日資料尾巴（日盤：併進當天只有夜盤的那根）。回 (df, 'HH:MM'／''＝那天已有定案資料不用加／None＝讀不到)。"""
    target, mtype, t0 = slot
    if target in df.index and df.at[target, 'day']:
        return df, ''
    b = twf_live_bar(root, quotes, target, t0, nl)
    if b is None:
        return df, None
    ym, o, h, l, c, v, qt = b
    if mtype == '0' and target in df.index and df.at[target, 'm'] == ym:   # 已收的前一晚夜盤
        n = df.loc[target]
        o, h, l, v = n['o'], max(h, n['h']), min(l, n['l']), max(v, n['v'])   # MIS 量已是夜盤＋日盤累計，不再相加
    row = pd.DataFrame({'o': [o], 'h': [h], 'l': [l], 'c': [c], 'v': [float(v)], 'm': [ym], 'day': [False]}, index=[target])
    return pd.concat([df[df.index < target], row]), qt.strftime('%H:%M')


# ═════════════════════════ 純函式：K → 訊號＋進出場＋圖 ═════════════════════════

def _clean(o):
    """JSON 安全：numpy → python、NaN/inf → None、Timestamp → 字串。"""
    if isinstance(o, dict):
        return {str(k): _clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_clean(v) for v in o]
    if isinstance(o, (bool, np.bool_)):
        return bool(o)
    if isinstance(o, (int, np.integer)):
        return int(o)
    if isinstance(o, (float, np.floating)):
        return None if not np.isfinite(o) else float(o)
    if isinstance(o, pd.Timestamp):
        return A._d(o)
    return o


def ma_sets(c, idx):
    out = {k: A._ma_group(c, ns, idx) for k, ns in MA_SETS}
    b = {k: MA_ZH[k] + A.MA_BADGE[out[k]['state']] for k, _ in MA_SETS}
    b['text'] = '・'.join(b[k] for k, _ in MA_SETS)
    out['badge'] = b
    return out


def gaps_full(dc, skip=()):
    """整段定案 K 的缺口（含分類、回補到最後一根）與島狀反轉；口徑＝analyze_symbol.compute_signals 把視窗放到整段（k0=0、tx=0）。
    分類只看缺口那根以前的 K（趨勢／位置／第幾個／當時壓力），回補與距現價看到最後一根，所以最近 120 根那段＝signals.gaps
    （tests/ta_engine_check.py --regress 驗）。唯一可能的差：島的 A 缺口在 120 根視窗左邊、B 在視窗內 → 整段版會標成島、視窗版不會。
    skip＝期貨換月那幾根（不算缺口，所以也不分類、不配成島；signals 同一份 skip）。"""
    idx = dc.index
    o_raw, h_raw, l_raw, c_raw, v = (dc[k].to_numpy('float64') for k in ('o', 'h', 'l', 'c', 'v'))
    rnd = lambda a: np.array([np.nan if A._p(x) is None else A._p(x) for x in a], 'float64')
    O, H, L, Cc = rnd(o_raw), rnd(h_raw), rnd(l_raw), rnd(c_raw)
    gp = A._sig_gaps(idx, H, L, Cc, v, 0, skip)
    A._classify(gp, {'items': []}, A._gap_ctx(H, L, Cc, c_raw, h_raw, l_raw, 0), idx, O, H, L, Cc, v, 0)
    return gp


def analyze_bars(df, market, final=None, rolls=None, fut_note=None, vol_why=None):
    """盤中週期（index 有不是 00:00 的 K）整段時間都帶時分：期貨 1H 每天 00:00 那根不會只剩日期（股票盤中沒有 00:00 的 K，輸出不變）。"""
    with A.full_times(bool((df.index != df.index.normalize()).any())):
        return _analyze_bars(df, market, final, rolls, fut_note, vol_why)


def _analyze_bars(df, market, final=None, rolls=None, fut_note=None, vol_why=None):
    """vol_why：缺量註記的原因（None＝依 market 給預設；指數由 run() 帶，最後一根缺量時非空 → 沒有其他缺量也照樣註記）。"""
    """純函式。df：o/h/l/c/v（index＝K 棒時間，舊到新）；final：每根是否定案（None＝全部定案；未定只能在尾巴）；
    rolls：期貨換月那幾根（find_rolls 的輸出，i＝df 位置）→ 那根不算缺口，上圖標「換月」。
    訊號、均線排列只用定案 K；圖＝最後 120 根定案 K ＋ 尾巴的盤中未定 K；history＝全部 K（瀏覽器回測只用前 bars_completed 根）。
    整段定案 K 的量全是 0／缺＝沒有成交量（指數）：量全部當缺（history.v 全 null）、has_volume=false。"""
    df = df[['o', 'h', 'l', 'c', 'v']].astype('float64')
    fin = np.ones(len(df), bool) if final is None else np.asarray(final, bool)
    nf = int(fin.sum())
    if not fin[:nf].all():
        raise ValueError('未定的 K 只能在尾巴')
    if nf < MIN_BARS:
        raise EngineError(422, 'too_few_bars', '只有 %d 根定案 K，至少要 %d 根' % (nf, MIN_BARS))
    has_vol = bool((df['v'].to_numpy()[:nf] > 0).any())
    if not has_vol:
        df = df.assign(v=np.nan)
    rolls = list(rolls or [])
    skip = {r['i'] for r in rolls}
    dc = df.iloc[:nf]
    sig, _chart = A.compute_signals(dc, market, skip)
    sig['ma_align'] = ma_sets(dc['c'].to_numpy('float64'), dc.index)
    sig['badges']['ma'] = sig['ma_align']['badge']['text']
    k0 = max(0, nf - CHART_N)
    w = df.iloc[k0:]
    wf = fin[k0:]
    c_all = df['c'].to_numpy('float64')
    sma = {str(n): [A._p(x) for x in A.sma(c_all, n)[k0:]] for n in SMA_NS}
    bars = [{'t': A._d(t), 'o': A._p(r.o), 'h': A._p(r.h), 'l': A._p(r.l), 'c': A._p(r.c), 'v': A._f(r.v, 0),
             'final': bool(f)} for t, r, f in zip(w.index, w.itertuples(), wf)]
    # 缺口／島狀反轉：整段歷史（i、fill_i、i0、i1＝history 的絕對位置）；1H 缺口幾百個，用欄位表（cols＋rows）省 payload
    hi = {A._d(t): i for i, t in enumerate(df.index)}
    gf = gaps_full(dc, skip)
    # 文字欄（方向、回補、類型、趨勢、位置）存成 enums[欄] 的序號：日K 十年五百多個缺口，省三成 payload
    en = {c: sorted({g.get(c) for g in gf['items']} - {None}) for c in GAP_ENUMS}
    code = {c: {x: k for k, x in enumerate(v)} for c, v in en.items()}

    def col(g, c):
        if c == 'i':
            return hi[g['date']]
        if c == 'fill_i':
            return hi.get(g['fill_date'])
        x = g.get(c)
        return code[c][x] if c in code and x is not None else x
    gaps = {'cols': list(GAP_COLS), 'enums': en, 'rows': [[col(g, c) for c in GAP_COLS] for g in gf['items']]}
    isl = [{'kind': x['kind'], 'name': x['name'], 'i0': hi[x['start']], 'i1': hi[x['end']], 'start': x['start'], 'end': x['end'],
            'bars': x['bars'], 'high': x['high'], 'low': x['low']} for x in gf['islands']]
    sr = sig['sr_levels']
    srl = [{'kind': k, 'price': x['price'], 'style': 'solid' if k == 'support' else 'dashed', 'color': '#ffffff',
            'pick_scope': x['pick_scope'], 'dist_pct': x['dist_pct']}
           for k in ('support', 'resistance') for x in sr[k]]
    rd = lambda col: [round(float(x), HIST_ND) for x in df[col].to_numpy()]
    hist = {'n': int(len(df)), 't': [A._d(t) for t in df.index], 'o': rd('o'), 'h': rd('h'), 'l': rd('l'), 'c': rd('c'),
            'v': [int(x) if x == x else None for x in df['v'].to_numpy()]}
    notes = []
    nv = int(np.isnan(dc['v'].to_numpy()[k0:]).sum())
    if not has_vol:
        notes.append('這檔 Yahoo 不給成交量（指數沒有量）：量比、前五大量、量的進出場條件都停用')
    elif nv or vol_why:
        why = vol_why if vol_why is not None else {'tw': '（台股盤中第一根常見）', 'fut': '（期貨每天 18:00 開盤那根、日K 最近一天常見）'}.get(market, '')
        # nv＝0 但 vol_why 非空：週K 最後一週少了當天的量（加總照算、不是 NaN）、或當天那根還沒定案
        notes.append('近 %d 根裡有 %d 根 Yahoo 沒給量%s，量比與前五大量會跳過這些 K' % (nf - k0, nv, why) if nv else '最後一根少了當天的量%s' % why)
    if market == 'fut':
        notes.append(fut_note or '期貨連續月是 Yahoo 直接接下一個合約、價格沒有還原：換月那根（圖上標「%s」）的跳空不算缺口、不進撐壓、不算島狀反轉'
                     % ROLL_LABEL)
    legend = [x for x in LEGEND if has_vol or x['key'] != 'top_volume'] + ([LEGEND_ROLL] if rolls else [])
    out = {'asof': A._d(dc.index[-1]), 'bars_total': int(len(df)), 'bars_completed': nf,
           'unfinished': bool(not wf[-1]), 'unfinished_label': (UNFINISHED_TW if market == 'tw' else UNFINISHED) if not wf[-1] else None, 'has_volume': has_vol,
           'chart': {'n': len(bars), 'bars': bars, 'sma': sma, 'ma_sets': {k: list(ns) for k, ns in MA_SETS},
                     'overlays': {'sr': srl, 'gaps': gaps, 'islands': isl, 'rolls': rolls}, 'legend': legend},
           'signals': sig, 'history': hist, 'notes': notes}
    return _clean(out)


# ═════════════════════════ 對外：run／handle ═════════════════════════

def run(raw, tf, now=None, http=None, post=None, mis=None):
    """http＝Yahoo GET（測試換 mock）；post＝期交所下載 (商品, 起, 迄) → CSV 文字（測試換 mock）；
    mis＝期交所即時行情 (cid, MarketType) → 報價列（測試換 mock；只換 post 沒給 mis＝不問即時價，舊測試不連網）。"""
    now = time.time() if now is None else float(now)
    tf = (tf or 'D').upper()
    if tf not in TFS:
        raise EngineError(400, 'bad_tf', '週期只能是 1H、4H、D、W')
    http = http or _http_get
    sp = special(raw)
    if sp and sp.get('src') == 'taifex':
        return run_twf(raw, sp, tf, now, post or taifex_post, mis or (None if post else taifex_mis))
    cands, market, code = ([sp['yahoo']], sp['market'], sp['code']) if sp else candidates(raw)
    res = None
    for ysym in cands:
        res, cached, fetched = cached_chart(ysym, TFS[tf], now, http)
        if res is not None:
            break
    if res is None:
        raise EngineError(404, 'not_found', '查不到這個代號：%s' % code)
    m = res.get('meta') or {}
    if m.get('instrumentType') not in ((sp['type'],) if sp else OK_TYPES):
        raise EngineError(422, 'not_supported', '只支援個股與 ETF（%s 是 %s）' % (code, m.get('instrumentType')))
    tz = m.get('exchangeTimezoneName') or ('Asia/Taipei' if market == 'tw' else 'America/New_York')
    src = frame(res, TFS[tf])
    vol_why = None
    if sp and sp['type'] == 'INDEX':
        # 指數量 0＝Yahoo 沒給，當缺量：^TWII 日K 十年 9 天；當天那根盤中、收盤後都是 0，隔天才補
        src.loc[src['v'] == 0, 'v'] = np.nan
        vol_why = '（加權指數當天的量 Yahoo 隔天才補，這根的量比要明天才算得出來）' \
            if market == 'tw' and len(src) and np.isnan(src['v'].iloc[-1]) else ''
    rmt =m.get('regularMarketTime') if market == 'fut' else None
    bars, final = build(src, tf, market, _local(min(now, fetched), tz), _local(rmt, tz) if rmt else None)
    rolls = None
    if market == 'fut':
        R = None
        try:
            rr = cached_chart(sp['ref'], '1d', now, http)[0]
            R = frame(rr, '1d')['c'] if rr else None
        except EngineError:
            pass                                   # 參考標的抓不到 → 只用日曆
        rolls = find_rolls(sp['kind'], tf, bars if tf == '1H' else bars_1h(src, 'fut')[0] if tf == '4H' else src, bars, R)
    out = analyze_bars(bars, market, final, rolls, vol_why=vol_why)
    if sp and sp['type'] == 'INDEX' and market == 'tw':
        out['signals']['top_volume']['unit'] = '指數量'   # analyze_symbol 只看 market（tw＝股）；跟前端 idx 標籤一致
    sym ={'input': raw, 'code': code, 'yahoo': ysym, 'market': market, 'type': m.get('instrumentType'),
           'name': m.get('longName') or m.get('shortName'), 'exchange': m.get('fullExchangeName'),
           'currency': m.get('currency'), 'timezone': tz, 'has_volume': out['has_volume']}
    if sp:                                         # 期貨／費半：中文名＋交易所；期貨另給目前合約（Yahoo shortName，例 E-Mini S&P 500 Dec 26）
        sym.update(name=sp['name'], exchange=sp['exchange'])
        if market == 'fut':
            sym.update(contract=m.get('shortName'), continuous=True)
    out = dict({'ok': True, 'schema': SCHEMA, 'tf': tf, 'symbol': sym,
                'generated_at': int(now), 'fetched_at': int(fetched), 'cached': bool(cached)}, **out)
    return out


def run_twf(raw, sp, tf, now, post=taifex_post, mis=None):
    """台指期／費半期：期交所日資料（回補檔＋即時補抓）→ 日K／週K。1H／4H 回 422 daily_only。
    定案：日K 要日盤收盤 13:45＋15 分鐘、而且那天已有日盤（只有夜盤的那根＝盤中未定）；週K 到週五 13:45＋15 分鐘、而且最後一天有日盤。
    mis：盤中再接一根即時未定 K（twf_add_live）；None＝不問。"""
    if tf not in TWF_TFS:
        raise EngineError(422, 'daily_only', TWF_DAILY_ONLY)
    root = sp['root']
    nl = _local(now, 'Asia/Taipei')
    slot = twf_live_slot(nl) if mis else None
    if slot:                                       # 跟日資料補抓同時發
        t_mis, ex = time.monotonic(), ThreadPoolExecutor(1)
        f_mis = ex.submit(mis, TWF_MIS_CID[root], slot[1])
    df, stale, cached, fetched = taifex_series(root, now, post)
    through, session, live_note = A._d(df.index[-1]), TWF_SESSION, None
    pend = None if df['day'].iat[-1] else df.index[-1]   # 日盤還沒收的那天：接了即時那根後不再是最後一根，照樣不定案
    if slot:
        try:
            quotes = f_mis.result(timeout=max(0.0, TWF_MIS_BUDGET - (time.monotonic() - t_mis)))
        except Exception:
            quotes = None
        ex.shutdown(wait=False, cancel_futures=True)
        if not stale and _twf_next(df.index[-1]) >= slot[0]:   # 日資料沒接到前一個交易日就不接（中間缺一段卻像最新）
            last = '%s %s' % (df.index[-1].strftime('%m/%d'), '日盤收盤' if df['day'].iat[-1] else '夜盤')
            try:
                df2, hm = twf_add_live(df, root, quotes, slot, nl)
            except Exception:                      # MIS 回的格式不對：當讀不到
                df2, hm = df, None
            if hm and slot[1] == '0' and slot[0] not in df.index:
                live_note = TWF_LIVE_NO_NIGHT
            df = df2
            if hm:
                session += TWF_LIVE % hm
            elif hm is None:
                live_note = TWF_LIVE_FAIL % last
    bars, final = build(df[['o', 'h', 'l', 'c', 'v']], tf, 'twf', _local(min(now, fetched), 'Asia/Taipei'))
    final = np.asarray(final, bool)
    final[-1] = final[-1] and bool(df['day'].iat[-1])
    if pend is not None:
        wk = lambda t: t - pd.to_timedelta(t.weekday, unit='D')
        final &= ~((bars.index == pend) if tf == 'D' else (wk(bars.index) == pend - pd.Timedelta(days=pend.weekday())))
    rolls = twf_rolls(df, tf, bars)
    out = analyze_bars(bars, 'fut', final, rolls, fut_note=TWF_NOTE)
    no_cal = TWF_NO_CAL % nl.year if nl.year not in TWF_YEARS else None
    out['notes'] += [x for x in (TWF_EXTRA.get(root), stale, live_note, no_cal) if x]
    sym = {'input': raw, 'code': sp['code'], 'yahoo': sp['code'], 'market': 'fut', 'type': 'FUTURE', 'name': sp['name'],
           'exchange': 'TAIFEX', 'currency': 'TWD', 'timezone': 'Asia/Taipei', 'has_volume': out['has_volume'],
           'contract': str(int(df['m'].iat[-1])), 'continuous': True,
           # 11-10 台指期／費半期才有（舊頁面不看）：可用週期、資料到哪天、盤別說明、期交所抓不到時的註記、同標的的指數版
           'source': 'TAIFEX', 'tfs': list(TWF_TFS), 'data_through': through, 'session': session}
    if stale:
        sym['stale'] = stale
    if root in TWF_SEE:
        sym['see_also'] = dict(TWF_SEE[root])
    return dict({'ok': True, 'schema': SCHEMA, 'tf': tf, 'symbol': sym,
                 'generated_at': int(now), 'fetched_at': int(fetched), 'cached': bool(cached)}, **out)


def handle(path, key, secret, now=None, http=None):
    """HTTP 入口（api/engine.py 與本機 dev_server 共用）。回 (status, dict)。先驗金鑰，沒過不碰 Yahoo。
    secret＝環境變數 TA_ENGINE_KEY 的值（api/engine.py 讀環境變數後傳進來）。"""
    if not secret:
        print('ta-engine: %s 沒設，全部請求回 401' % KEY_ENV, file=sys.stderr, flush=True)
    if not check_key(key, secret):
        return 401, {'ok': False, 'error': {'code': 'unauthorized', 'message': 'unauthorized'}}
    q = urllib.parse.parse_qs(urllib.parse.urlsplit(path).query)
    try:
        return 200, run((q.get('symbol') or [''])[0], (q.get('tf') or ['D'])[0], now, http)
    except EngineError as e:
        return e.status, {'ok': False, 'error': {'code': e.code, 'message': e.msg}}
    except Exception as e:
        return 500, {'ok': False, 'error': {'code': 'internal', 'message': type(e).__name__}}


# ═════════════════════════ 副本同步（Skill → Next repo ta-engine\） ═════════════════════════

def _sha(p):
    with open(p, 'rb') as f:
        return hashlib.sha256(f.read().replace(b'\r\n', b'\n')).hexdigest()   # 換行正規化（git autocrlf 不算漂移）


def sync(dst):
    for n in VENDOR:
        shutil.copyfile(os.path.join(HERE, n), os.path.join(dst, n))
    man = {'note': '這些檔是 Skill\\ 的副本，不要在這裡改；改 Skill\\ 再 python ta_engine.py --sync',
           'files': {n: _sha(os.path.join(dst, n)) for n in VENDOR}}
    with open(os.path.join(dst, 'vendor.json'), 'w', encoding='utf-8', newline='\n') as f:
        json.dump(man, f, ensure_ascii=False, indent=2)
        f.write('\n')
    return man


def vendor_drift(dst, src=HERE):
    """回漂移清單 [(檔名, 原因)]：src 與 dst 不同、或 dst 與 vendor.json 不同。"""
    bad = []
    mp = os.path.join(dst, 'vendor.json')
    man = json.load(open(mp, encoding='utf-8')).get('files', {}) if os.path.exists(mp) else {}
    for n in VENDOR:
        d = os.path.join(dst, n)
        if not os.path.exists(d):
            bad.append((n, '副本不存在'))
            continue
        if man.get(n) != _sha(d):
            bad.append((n, '副本與 vendor.json 不符（有人直接改了副本）'))
        if src != dst and os.path.exists(os.path.join(src, n)) and _sha(os.path.join(src, n)) != _sha(d):
            bad.append((n, 'Skill 正本已改、副本沒同步'))
    # 期交所回補檔 data/fut_*.json 刻意不進 sha256：它是 taifex_backfill.py 直接寫進副本的資料（每次重跑都會變、Skill 沒有正本），
    # 改驗「存在、格式對」（同引擎載入用的 twf_problems）；舊了不算漂移（查詢時會補抓，太舊會在回應註記）。
    if os.path.exists(os.path.join(dst, 'vendor.json')):
        for r in TWF:
            n = 'data/fut_%s.json' % r
            try:
                with open(os.path.join(dst, n), encoding='utf-8') as f:
                    j = json.load(f)
            except Exception:
                bad.append((n, '回補檔不存在或不是 JSON（跑 Skill 的 taifex_backfill.py）'))
                continue
            bad += [(n, '回補檔格式：' + x) for x in twf_problems(j)]
    return bad


# ═════════════════════════ 自檢 ═════════════════════════

def _mkts(rows, start, step):
    return pd.DataFrame(rows, columns=['o', 'h', 'l', 'c', 'v'], index=pd.date_range(start, periods=len(rows), freq=step))


def _trend_df(n=260, up=True, start='2024-01-01'):
    rows, c = [], 100.0
    for i in range(n):
        d = (1 if up else -1) * (0.4 + 0.05 * (i % 3))
        rows.append([c, max(c, c + d) + .3, min(c, c + d) - .3, c + d, 1000 + 400 * (i % 7 == 0)])
        c += d
    return pd.DataFrame(rows, columns=['o', 'h', 'l', 'c', 'v'], index=pd.bdate_range(start, periods=n))


def _fake_chart(sym, typ='EQUITY', tz='Asia/Taipei', n=300):
    t0 = int(pd.Timestamp('2025-06-02 09:00', tz=tz).timestamp())
    ts = [t0 + 86400 * i for i in range(n)]
    c = [100 + i * .5 for i in range(n)]
    return {'meta': {'instrumentType': typ, 'exchangeTimezoneName': tz, 'longName': sym + ' Inc', 'currency': 'TWD',
                     'fullExchangeName': 'X'},
            'timestamp': ts, 'indicators': {'quote': [{'open': c, 'high': [x + 1 for x in c], 'low': [x - 1 for x in c],
                                                      'close': c, 'volume': [1000] * n}]}}


def selftest():
    bad = []

    def ok(cond, msg):
        print(('  ok  ' if cond else '  FAIL') + ' ' + msg)
        if not cond:
            bad.append(msg)

    # 1H：台股 09–13 五根＋13:30 假 K；第一根量 0 但有價動 → NaN
    rows = []
    for d in ('2026-11-05', '2026-11-06'):
        for hh in ('09:00', '10:00', '11:00', '12:00', '13:00', '13:30'):
            v = 0 if hh in ('09:00', '13:30') else 100
            rows.append((pd.Timestamp(d + ' ' + hh), [10, 12, 9, 11, v] if hh != '13:30' else [11, 11, 11, 11, 0]))
    tw = pd.DataFrame([r for _, r in rows], index=[t for t, _ in rows], columns=['o', 'h', 'l', 'c', 'v'], dtype='float64')
    h1, e1 = bars_1h(tw, 'tw')
    ok(len(h1) == 10 and '13:30' not in set(h1.index.strftime('%H:%M')) and np.isnan(h1['v'].iloc[0]) and h1['v'].iloc[1] == 100
       and e1[4] == pd.Timestamp('2026-11-05 13:30'), '1H 台股：丟 13:30 假 K、第一根量 0 有價動 → 缺量 NaN、13:00 那根結束在 13:30')
    h4, e4 = bars_4h(h1, 'tw')
    ok(list(h4.index.strftime('%m-%d %H:%M')) == ['11-05 09:00', '11-05 13:00', '11-06 09:00', '11-06 13:00']
       and h4['v'].iloc[0] == 300 and h4['h'].iloc[0] == 12 and h4['l'].iloc[0] == 9 and h4['c'].iloc[1] == 11
       and list(e4.strftime('%H:%M')[:2]) == ['13:00', '13:30'], '4H 台股：09:00–13:00 四根一根、13:00–13:30 一根；量加總（缺量不算）')
    us = []
    for i, hh in enumerate(('09:30', '10:30', '11:30', '12:30', '13:30', '14:30', '15:30', '16:00')):
        us.append((pd.Timestamp('2026-11-06 ' + hh), [i + 1, i + 3, i, i + 2, 0 if hh == '16:00' else 10 * (i + 1)]))
    usd = pd.DataFrame([r for _, r in us], index=[t for t, _ in us], columns=['o', 'h', 'l', 'c', 'v'], dtype='float64')
    u1, _ = bars_1h(usd, 'us')
    u4, ue4 = bars_4h(u1, 'us')
    ok(len(u1) == 7 and list(u4.index.strftime('%H:%M')) == ['09:30', '13:30'] and u4['o'].iloc[0] == 1 and u4['c'].iloc[0] == 5
       and u4['v'].iloc[0] == 100 and u4['v'].iloc[1] == 50 + 60 + 70 and u4['h'].iloc[1] == 9
       and list(ue4.strftime('%H:%M')) == ['13:30', '16:00'], '4H 美股：09:30–13:30 四根、13:30–16:00 三根；16:00 假 K 丟掉')
    # 美股提早收盤日：13:00 那根有價動、量 0 → 併進 12:30 那根（高低收跟著更新、量不變），不丟
    hd = usd.iloc[:4].copy()
    hd.loc[pd.Timestamp('2026-11-06 13:00')] = [5, 20, 1, 7, 0]
    h1d, _ = bars_1h(hd.sort_index(), 'us')
    h4d, _ = bars_4h(h1d, 'us')
    ok(len(h1d) == 4 and h1d['c'].iloc[-1] == 7 and h1d['h'].iloc[-1] == 20 and h1d['l'].iloc[-1] == 1
       and h1d['v'].iloc[-1] == 40 and h1d['o'].iloc[-1] == 4 and h4d['c'].iloc[0] == 7 and h4d['h'].iloc[0] == 20,
       '1H 美股提早收盤：13:00 有價動的 K 併進 12:30 那根，4H 收盤／高低含它')
    # 缺一根（盤中停牌）不錯位
    u4b, _ = bars_4h(u1.drop(u1.index[1]), 'us')
    ok(list(u4b.index.strftime('%H:%M')) == ['09:30', '13:30'] and u4b['v'].iloc[1] == 180, '4H 依時間切：中間缺一根 1H 也不錯位')
    t6 = tw.iloc[6:11]                                     # 11-06 09:00–13:00
    fa = build(t6, '1H', 'tw', pd.Timestamp('2026-11-06 11:00'))[1]
    fb = build(t6, '1H', 'tw', pd.Timestamp('2026-11-06 13:40'))[1]
    fc = build(t6, '1H', 'tw', pd.Timestamp('2026-11-06 14:30'))[1]
    fb2 = build(t6, '1H', 'tw', pd.Timestamp('2026-11-06 14:29'))[1]
    f4 = build(t6, '4H', 'tw', pd.Timestamp('2026-11-06 13:05'))[1]
    ok(list(fa) == [True, True, False, False, False] and not fb[-1] and fb[:-1].all() and not fb2[-1] and fc.all() and list(f4) == [True, False],
       '盤中 K 收完就定案（10:00 那根 11:00 定案）；台股收盤那根要到 14:30（13:00 那根 14:29 還未定、14:30 才定案）')

    # 週K：第一週一～五、第二週一～四（週五休市）
    days = list(pd.bdate_range('2026-11-02', '2026-11-12'))
    dd = pd.DataFrame([[10 + i, 12 + i, 9 + i, 11 + i, 100 * (i + 1)] for i in range(len(days))], index=days,
                      columns=['o', 'h', 'l', 'c', 'v'], dtype='float64')
    wk, we = bars_w(dd, 'tw')
    ok(list(wk.index.strftime('%Y-%m-%d')) == ['2026-11-06', '2026-11-12'] and wk['o'].iloc[0] == 10 and wk['c'].iloc[0] == 15
       and wk['h'].iloc[0] == 16 and wk['l'].iloc[0] == 9 and wk['v'].iloc[0] == 1500 and wk['v'].iloc[1] == 600 + 700 + 800 + 900,
       '週K：週一～五合併、標在該週最後交易日（週五休市標週四）')
    _, f1 = build(dd, 'W', 'tw', pd.Timestamp('2026-11-12 15:00'))
    _, f2 = build(dd, 'W', 'tw', pd.Timestamp('2026-11-13 14:30'))
    _, f2b = build(dd, 'W', 'tw', pd.Timestamp('2026-11-13 13:50'))
    _, fd = build(dd, 'D', 'tw', pd.Timestamp('2026-11-12 13:46'))
    _, fd2 = build(dd, 'D', 'tw', pd.Timestamp('2026-11-12 14:30'))
    _, fu = build(dd, 'D', 'us', pd.Timestamp('2026-11-12 16:15'))
    _, fu0 = build(dd, 'D', 'us', pd.Timestamp('2026-11-12 16:14'))
    ok(list(f1) == [True, False] and list(f2) == [True, True] and not f2b[-1] and not fd[-1] and fd[:-1].all() and fd2[-1]
       and fu[-1] and not fu0[-1],
       '未定：台股週K／日K 收盤那根要到台北 14:30（12-02 13:46 Yahoo ^TWII 還是盤中值）；美股照舊收盤＋15 分鐘')

    # 未定那根不進訊號與回測
    base = _trend_df(260)
    fin = np.ones(len(base), bool)
    fin[-1] = False
    a1, a2 = analyze_bars(base, 'tw', fin), analyze_bars(base.iloc[:-1], 'tw')
    h1, h2 = a1['history'], a2['history']
    ok(a1['signals'] == a2['signals'] and a1['unfinished'] and not a2['unfinished']
       and a1['chart']['bars'][-1]['final'] is False and a1['chart']['n'] == 121 and a2['chart']['n'] == 120
       and a1['asof'] == a2['asof'] and a1['bars_completed'] == 259 and h1['n'] == 260 and h2['n'] == 259
       and a1['unfinished_label'] == UNFINISHED_TW and analyze_bars(base, 'us', fin)['unfinished_label'] == UNFINISHED
       and all(h1[k][:259] == h2[k] for k in 'tohlcv') and 'trade' not in a1,
       '最後一根盤中未定：只上圖（多一根、final=False），訊號跟拿掉它完全一樣；history 帶全部 260 根（瀏覽器回測只用前 259 根）')
    try:
        analyze_bars(base, 'tw', np.r_[fin[:-2], False, True])
        ok(False, '未定在中間要報錯')
    except ValueError:
        ok(True, '未定 K 不在尾巴 → 報錯')

    # 三組均線排列
    up, dn = analyze_bars(_trend_df(260, True), 'us'), analyze_bars(_trend_df(260, False), 'us')
    ma = up['signals']['ma_align']
    ok([ma[k]['lines_n'] for k in ('short', 'mid', 'long')] == [[5, 10, 20], [8, 13, 34], [20, 60, 120]]
       and all(ma[k]['state'] == A.MA_BULL for k in ('short', 'mid', 'long'))
       and all(dn['signals']['ma_align'][k]['state'] == A.MA_BEAR for k in ('short', 'mid', 'long'))
       and ma['badge']['text'] == '短多・中多・長多', '均線三組：短 5/10/20、中 8/13/34、長 20/60/120；一路漲全多頭、一路跌全空頭')
    sh = _trend_df(60, True)
    ok(analyze_bars(sh, 'us')['signals']['ma_align']['long']['state'] == A.MA_NA
       and analyze_bars(sh, 'us')['signals']['ma_align']['mid']['state'] == A.MA_BULL, 'K 不夠 121 根 → 長組資料不足、中組照算')
    js = json.dumps(up, allow_nan=False, ensure_ascii=False)
    hc = _trend_df(260, True)
    ok(set(up['chart']['sma']) == {str(n) for n in SMA_NS} and len(js) > 1000 and 'ema10' not in up['chart']
       and up['history']['t'][0] == '2024-01-01' and len(up['history']['c']) == 260
       and max(abs(a - b) for a, b in zip(up['history']['c'], hc['c'])) < 1e-6 and up['history']['v'][0] == 1400,
       '輸出是合法 JSON（無 NaN），8 條 SMA 跟 120 根對齊；history＝全部 K（價格 6 位小數、量整數）')

    # 缺口／島狀反轉整段：第 20 根往上跳 50、第 23 根跳回來（20～22 懸空＝頂部島）；第 200 根往上跳 50 → 視窗內也有
    gd = _trend_df(260, True)
    gd.iloc[20:23, :4] += 50
    gd.iloc[200:, :4] += 50
    og = analyze_bars(gd, 'us')
    G = og['chart']['overlays']['gaps']
    rows = [dict(zip(G['cols'], r)) for r in G['rows']]
    ts = og['history']['t']
    ok(sorted(ts[r['i']] for r in rows) == ['2024-01-29', '2024-02-01', '2024-10-07']
       and [ts[r['i']] for r in rows if r['i'] >= 259 - CHART_N] == [x['date'] for x in og['signals']['gaps']['items']]
       and og['chart']['overlays']['islands'][0]['i0'] == 20 and og['chart']['overlays']['islands'][0]['i1'] == 22
       and 'top_volume' not in og['chart']['overlays'],
       '缺口／島狀反轉算整段（i＝history 絕對位置、欄位表格式）；視窗內那段＝signals.gaps；前五大量不在 overlays（瀏覽器依區間算）')

    # 除息還原
    dv =pd.DataFrame([[100, 101, 99, 100, 1], [95, 96, 94, 95, 1]], index=pd.to_datetime(['2026-07-01', '2026-07-02']),
                      columns=['o', 'h', 'l', 'c', 'v'], dtype='float64')
    t_ex = int(pd.Timestamp('2026-07-02 09:00', tz='Asia/Taipei').timestamp())
    ad = div_adjust(dv, {str(t_ex): {'amount': 5.0, 'date': t_ex}}, 'Asia/Taipei')
    ok(abs(ad['c'].iloc[0] - 95) < 1e-9 and ad['c'].iloc[1] == 95 and ad['v'].iloc[0] == 1, '除息往前還原：前一根 ×(1−5/100)，當根不動、量不動')

    # 代號解析（mock HTTP）
    calls = []

    def mock(url):
        sym = urllib.parse.unquote(url.split('/chart/')[1].split('?')[0])
        calls.append(sym)
        if sym in ('6488.TW', 'ZZZZ'):
            return 404, {'chart': {'result': None, 'error': {'code': 'Not Found'}}}
        if sym == 'IDXX':
            return 200, {'chart': {'result': [_fake_chart(sym, 'INDEX')]}}
        return 200, {'chart': {'result': [_fake_chart(sym, 'ETF' if sym.startswith('00') else 'EQUITY')]}}
    _CACHE.clear()
    now = pd.Timestamp('2026-11-08 12:00', tz='UTC').timestamp()
    r = run('6488', 'D', now, mock)
    ok(r['symbol']['yahoo'] == '6488.TWO' and calls[:2] == ['6488.TW', '6488.TWO'] and r['symbol']['market'] == 'tw'
       and r['symbol']['name'] == '6488.TWO Inc', '6488：先試 .TW（404）再 .TWO；帶出名稱')
    calls.clear()
    ok(run('2330', 'D', now, mock)['symbol']['yahoo'] == '2330.TW' and calls == ['2330.TW'], '2330：.TW 有就不試 .TWO')
    ok(run('00878', 'W', now, mock)['symbol']['type'] == 'ETF' and run(' nvda ', 'D', now, mock)['symbol']['yahoo'] == 'NVDA'
       and run('BRK.B', 'D', now, mock)['symbol']['yahoo'] == 'BRK-B', '00878 ETF、小寫加空白、BRK.B → BRK-B')
    calls.clear()
    run('6488', 'D', now + 60, mock)
    ok(calls == [], '同代號＋週期 15 分鐘內走快取（含 .TW 查無的負快取），不重打 Yahoo')
    for sym, code in (('^N225', 'bad_symbol'), ('2330.HK', 'bad_symbol'), ('BTC-USD', 'bad_symbol'), ('IDXX', 'not_supported'),
                      ('ZZZZ', 'not_found')):
        try:
            run(sym, 'D', now, mock)
            ok(False, sym)
        except EngineError as e:
            ok(e.code == code, '%s → %s' % (sym, code))
    try:
        run('2330', '15m', now, mock)
        ok(False, 'bad tf')
    except EngineError as e:
        ok(e.code == 'bad_tf', '週期只收 1H／4H／D／W')

    # ── 期貨／費半（11-10）──
    sp = lambda x: (special(x) or {}).get('yahoo')
    ok([sp(x) for x in ('ES1!', 'es=f', '/ES', 'NQ', 'nq1!', '小那', '小道瓊', 'RTY', 'GC', '黃金期', 'CL1!', '輕原油', '^SOX', 'sox', '費半')]
       == ['ES=F', 'ES=F', 'ES=F', 'NQ=F', 'NQ=F', 'NQ=F', 'YM=F', 'RTY=F', 'GC=F', 'GC=F', 'CL=F', 'CL=F', '^SOX', '^SOX', '^SOX']
       and special('ES') is None and special('CL') is None and special('MES=F') is None and special('2330') is None
       and special('NVDA') is None and special('NQ1!')['code'] == 'NQ1!' and special('NQ1!')['market'] == 'fut',
       '期貨代號：X=F／X1!／/X、純 NQ YM RTY GC、中文別名；純 ES／CL 照查股票（Eversource／Colgate）；^SOX／費半')
    # 期貨 1H：17:00 雜訊 K 丟、18:00 量 0 有價動＝缺量、提早收盤 :30 併進整點、即時跳動點丟；16:00 那根結束在 17:00
    fr = [('2026-11-05 15:00', [10, 11, 9, 10.5, 50]), ('2026-11-05 16:00', [10.5, 11, 10, 10.8, 40]),
          ('2026-11-05 17:00', [10.8, 10.8, 10.8, 10.8, 1]), ('2026-11-05 18:00', [11, 12, 10.9, 11.5, 0]),
          ('2026-11-05 19:00', [11.5, 12, 11, 11.8, 30]), ('2026-11-05 19:30', [11.8, 12.5, 11.7, 12.2, 5]),
          ('2026-11-05 20:36:03', [12.2, 12.2, 12.2, 12.2, 0])]
    fdf = pd.DataFrame([r for _, r in fr], index=pd.DatetimeIndex([pd.Timestamp(t) for t, _ in fr]), columns=['o', 'h', 'l', 'c', 'v'], dtype='float64')
    f1, fe = bars_1h(fdf, 'fut')
    ok(list(f1.index.strftime('%H:%M')) == ['15:00', '16:00', '18:00', '19:00'] and np.isnan(f1['v'].iloc[2])
       and f1['c'].iloc[3] == 12.2 and f1['h'].iloc[3] == 12.5 and f1['v'].iloc[3] == 35
       and fe[1] == pd.Timestamp('2026-11-05 17:00') and fe[2] == pd.Timestamp('2026-11-05 19:00'),
       '期貨 1H：丟 17:00 雜訊 K 與即時跳動點、18:00 量 0 有價動 → NaN、19:30 併進 19:00；16:00 那根結束在 17:00')
    hrs = pd.date_range('2026-11-08 18:00', '2026-11-09 16:00', freq='h')
    hh = pd.DataFrame({'o': 1.0, 'h': 2.0, 'l': .5, 'c': 1.5, 'v': 10.0}, index=hrs)
    g4, e4f = bars_4h(hh, 'fut')
    ok(list(g4.index.strftime('%m-%d %H:%M')) == ['11-08 18:00', '11-08 22:00', '11-09 02:00', '11-09 06:00', '11-09 10:00', '11-09 14:00']
       and list(g4['v']) == [40, 40, 40, 40, 40, 30] and e4f[-1] == pd.Timestamp('2026-11-09 17:00') and e4f[0] == pd.Timestamp('2026-11-08 22:00'),
       '期貨 4H：從 18:00 起 18／22／02／06／10／14，14:00 那段到 17:00（3 根）')
    # 定案：週日 18:00 開盤；週五 16:00 那根 17:15 才定案；週末全部定案
    wk1 = pd.DataFrame({'o': 1.0, 'h': 2.0, 'l': .5, 'c': 1.5, 'v': 10.0},
                       index=pd.to_datetime(['2026-11-06 15:00', '2026-11-06 16:00', '2026-11-08 18:00']))
    fa = build(wk1, '1H', 'fut', pd.Timestamp('2026-11-06 17:10'))[1]
    fb = build(wk1, '1H', 'fut', pd.Timestamp('2026-11-07 12:00'))[1]
    fc = build(wk1, '1H', 'fut', pd.Timestamp('2026-11-08 18:30'))[1]
    dd2 = pd.DataFrame({'o': 1.0, 'h': 2.0, 'l': .5, 'c': 1.5, 'v': [10.0, 20.0, 20.0, 0.0]},
                       index=pd.to_datetime(['2026-11-04', '2026-11-05', '2026-11-06', '2026-11-09']))
    fd1 = build(dd2, 'D', 'fut', pd.Timestamp('2026-11-06 17:20'))
    fd2 = build(dd2, 'D', 'fut', pd.Timestamp('2026-11-08 19:00'))[1]
    fw = build(dd2, 'W', 'fut', pd.Timestamp('2026-11-06 17:20'))[1]
    ok(list(fa) == [True, False, False] and list(fb) == [True, True, False] and list(fc) == [True, True, False]
       and list(fd1[1]) == [True, True, True, False] and list(fd2) == [True, True, True, False] and list(fw) == [True, False]
       and np.isnan(fd1[0]['v'].iloc[2]) and np.isnan(fd1[0]['v'].iloc[3]) and fd1[0]['v'].iloc[1] == 20,
       '期貨定案：週五 16:00 那根 17:15 才定案、週末全定案、週日 18:00 起週一那根盤中；日K 17:15 定案；量抄前一天／量 0 → NaN')
    # 換月：股指每季第三個週五後的週一價差跳 +80bp（其他天 ±2bp 雜訊）→ 偵測到週一；沒有參考標的 → 退回日曆
    rng = np.random.RandomState(7)
    dts = pd.bdate_range('2025-01-02', '2026-11-06')
    Rr = pd.Series(5000 * np.exp(np.cumsum(rng.normal(0, .01, len(dts)))), index=dts)
    E3 = [d for d in dts if d.month % 3 == 0 and d.weekday() == 4 and 15 <= d.day <= 21]
    bas = np.cumsum([.008 if (d - pd.Timedelta(days=3)) in E3 else 0 for d in dts]) + rng.normal(0, .0002, len(dts))
    Ff = Rr * np.exp(bas)
    got = [str(d.date()) for d, *_ in roll_days('eq', Ff, Rr, fill=True)]
    want = [str((d + pd.Timedelta(days=3)).date()) for d in E3]
    ok(got == want and [str(d.date()) for d, *_ in roll_days('eq', Ff, None, fill=True)] == want,
       '換月偵測（股指日K）：每季第三個週五後的週一；參考標的抓不到 → 日曆（同一天）：%s' % got[-2:])
    gdf = pd.DataFrame({'o': Ff.to_numpy(), 'h': Ff.to_numpy() * 1.01, 'l': Ff.to_numpy() * .99, 'c': Ff.to_numpy(), 'v': 1000.0}, index=dts)
    jump = [d + pd.Timedelta(days=3) for d in E3]
    for k, d in enumerate(dts):                            # 換月那根做成往上跳空
        if d in jump:
            gdf.iloc[k:, :4] *= 1.05
    rl = find_rolls('eq', 'D', gdf, gdf, Rr)
    ag = analyze_bars(gdf, 'fut', rolls=rl)
    G = ag['chart']['overlays']['gaps']
    gi = {r_[G['cols'].index('i')] for r_ in G['rows']}
    ok(len(rl) >= 6 and not (gi & {x['i'] for x in rl}) and all(x['label'] == ROLL_LABEL for x in ag['chart']['overlays']['rolls'])
       and all(x['date'] not in {y['t'] for y in rl} for x in ag['signals']['gaps']['items'])
       and any(x['key'] == 'roll' for x in ag['chart']['legend']) and any('換月' in n for n in ag['notes']),
       '換月那根的跳空不算缺口（整段、近 120 根都沒有）、上圖標「換月」、圖例與註記有說明')
    # GC 日K：FND／FND+1 兩天挑開盤跳空大的那根；CL：LTD／LTD+1
    gd2 = pd.DataFrame({'o': 100.0, 'h': 101.0, 'l': 99.0, 'c': 100.0, 'v': 1.0}, index=dts)
    for dstr in ('2025-07-31', '2025-12-01', '2026-02-02'):  # FND 7/31（Q）、11/28 → 隔一天 12/01（Z）、1/30 → 2/02（G）
        k = dts.get_loc(pd.Timestamp(dstr))
        gd2.iloc[k:, :4] *= 1.02
    gr = [x['t'] for x in find_rolls('gc', 'D', gd2, gd2, None)]
    ok({'2025-07-31', '2025-12-01', '2026-02-02'} <= set(gr), 'GC 日K：量看不出來時，FND 當天或隔一天挑開盤跳空大的：%s' % gr[-5:])
    # 量看得出來：FND 11/28 那天量跳 5 倍 → 換月是隔天 12/01，就算 11/28 有更大的真跳空（2025-11-28 CME 當機那天）
    gd3 = pd.DataFrame({'o': 100.0, 'h': 101.0, 'l': 99.0, 'c': 100.0, 'v': 1000.0}, index=dts)
    gd3.loc[pd.Timestamp('2025-11-28'):, 'v'] = 5000.0
    gd3.iloc[dts.get_loc(pd.Timestamp('2025-11-28')):, :4] *= 1.03
    gd3.iloc[dts.get_loc(pd.Timestamp('2025-12-01')):, :4] *= 1.005
    gr3 = [x['t'] for x in find_rolls('gc', 'D', gd3, gd3, None)]
    # CL：LTD 那天有更大的跳空也不管，換月一律 LTD+1（2026-06：LTD＝06-22 → 06-23）
    cl3 = pd.DataFrame({'o': 70.0, 'h': 71.0, 'l': 69.0, 'c': 70.0, 'v': 1000.0}, index=dts)
    cl3.iloc[dts.get_loc(pd.Timestamp('2026-06-22')):, :4] *= 0.96
    cr3 = [x['t'] for x in find_rolls('cl', 'D', cl3, cl3, None)]
    ok('2025-12-01' in gr3 and '2025-11-28' not in gr3 and '2026-06-23' in cr3 and '2026-06-22' not in cr3,
       'GC 日K：{FND−1, FND} 量跳升那天的隔天；CL 日K：一律 LTD+1（不被跳空騙）')
    # 1H 換月那根：拼接 K（03:00，舊合約量只剩一成、接上新合約量暴增）報酬 +1.5%；同一天 14:00 的消息 K +1.6% 但量只多一點 → 標 03:00
    hrs = [h_ for h_ in range(24) if h_ != 17]
    tds = pd.bdate_range('2026-05-01', '2026-08-07')
    hi = pd.DatetimeIndex([td + pd.Timedelta(hours=h_ - (24 if h_ >= 18 else 0)) for td in tds for h_ in hrs])
    px = pd.Series(100.0, index=hi)
    vv = pd.Series(np.where(hi.hour == 3, 3000.0, 1000.0), index=hi)
    sp_t, nw_t = pd.Timestamp('2026-07-29 03:00'), pd.Timestamp('2026-07-29 14:00')
    px[hi >= sp_t] *= 1.015
    px[hi == nw_t] *= 1.016
    vv[(hi >= pd.Timestamp('2026-07-28 18:00')) & (hi < sp_t)] = 100.0
    vv[hi == nw_t] = 1500.0
    h1 = pd.DataFrame({'o': px.shift().fillna(100.0), 'h': px * 1.001, 'l': px * .999, 'c': px, 'v': vv})
    h1['o'] = h1['o'].where(h1.index != sp_t, 100.0)
    ri = [x['t'] for x in find_rolls('gc', '1H', h1, h1, pd.Series(100.0, index=tds))]
    ok(ri == ['2026-07-29 03:00'], 'GC 1H 換月那根＝報酬×量跳升最大的拼接 K，不是同一天報酬稍大的消息 K：%s' % ri)

    def h1_of(start, end):
        tds_ = pd.bdate_range(start, end)
        ix = pd.DatetimeIndex([td + pd.Timedelta(hours=h_ - (24 if h_ >= 18 else 0)) for td in tds_ for h_ in hrs])
        return tds_, pd.DataFrame({'o': 100.0, 'h': 100.1, 'l': 99.9, 'c': 100.0, 'v': 1000.0}, index=ix.sort_values())
    # 股指：資料第一天就是到期日，拼接是到期日 16:00 那根平盤爆量 K（ES 2024-06-21）→ 標那根，不被「第一個比對日」縮掉
    tq, eq1 = h1_of('2026-03-19', '2026-05-29')
    sp_e = pd.Timestamp('2026-03-20 16:00')
    eq1.loc[eq1.index >= sp_e, ['o', 'h', 'l', 'c']] *= 1.013
    eq1.loc[sp_e, ['h', 'l', 'v']] = [eq1.at[sp_e, 'o'], eq1.at[sp_e, 'o'], 200000.0]
    eq1.loc[sp_e, 'c'] = eq1.at[sp_e, 'o']
    re1 = [x['t'] for x in find_rolls('eq', '1H', eq1, eq1, pd.Series(100.0, index=tq))]
    re4 = [x['t'] for x in find_rolls('eq', '4H', eq1, bars_4h(eq1, 'fut')[0], pd.Series(100.0, index=tq))]
    # CL：LTD（2026-06-22）14:00 以後沒資料、隔天 03:00 才接新合約（−1.5%）；LTD 當天 03:00 有一根量暴增的假動作 → 標 06-23 03:00
    tc, cl1 = h1_of('2026-06-01', '2026-07-10')
    sp_c, fake = pd.Timestamp('2026-06-23 03:00'), pd.Timestamp('2026-06-22 03:00')
    cl1 = cl1[(cl1.index <= pd.Timestamp('2026-06-22 14:00')) | (cl1.index >= sp_c)].copy()
    cl1.loc[cl1.index >= sp_c, ['o', 'h', 'l', 'c']] *= 0.985
    cl1.loc[fake, ['c', 'l', 'v']] = [99.0, 98.9, 30000.0]
    rc1 = [x['t'] for x in find_rolls('cl', '1H', cl1, cl1, pd.Series(100.0, index=tc))]
    rc0 = [x['t'] for x in find_rolls('cl', '1H', cl1, cl1, None)]
    ok(re1 == ['2026-03-20 16:00'] and re4 == ['2026-03-20 14:00'] and rc1 == ['2026-06-23 03:00'] and rc0 == rc1,
       '1H 換月認形狀：平盤爆量那根（資料開頭的第一次換月也抓得到）、LTD 後資料斷層的第一根（參考標的抓不到也一樣）：%s %s %s' % (re1, re4, rc1))
    # 股指 2025-06（NQ）：到期日 06-20 09:00 之後沒資料、Juneteenth＋週末斷 57 小時，06-22 18:00 才接新合約（+1%）；
    # 06-19 18:00 是 Juneteenth 提早休市後重新開盤的真行情（+0.9%、量暴增）→ 換月標 06-22 18:00。
    # 同一份資料 2025-09：週二 09-16 15:00 就換（+1%），週五 16:00→週日 18:00 是正常週末斷層 → 不能把 09-21 18:00 當換月。
    tj, nq = h1_of('2025-05-01', '2025-10-31')
    nq = nq[~((nq.index > pd.Timestamp('2025-06-19 12:00')) & (nq.index < pd.Timestamp('2025-06-19 18:00')))
            & ~((nq.index > pd.Timestamp('2025-06-20 09:00')) & (nq.index < pd.Timestamp('2025-06-22 18:00')))].copy()
    nq.loc[nq.index >= pd.Timestamp('2025-06-19 18:00'), ['o', 'h', 'l', 'c']] *= 1.009
    nq.loc[pd.Timestamp('2025-06-19 18:00'), 'v'] = 30000.0
    nq.loc[nq.index >= pd.Timestamp('2025-06-22 18:00'), ['o', 'h', 'l', 'c']] *= 1.01
    nq.loc[nq.index >= pd.Timestamp('2025-09-16 15:00'), ['o', 'h', 'l', 'c']] *= 1.01
    rj = pd.Series(100.0, index=tj)
    rn = [x['t'] for x in find_rolls('eq', '1H', nq, nq, rj)]
    # CL 2025-06：LTD（週五 06-20）16:00 平盤爆量＝真正換合約那根 → 只標它；週日 06-22 18:00 的 +5% 是真跳空（兩邊都是新合約）→ 不標換月、照算缺口（2026-11-10 主對話更正）
    tl, cl6 = h1_of('2025-06-01', '2025-07-15')
    sp6 = pd.Timestamp('2025-06-20 16:00')
    cl6 = cl6[~((cl6.index > pd.Timestamp('2025-06-20 14:00')) & (cl6.index < sp6))].copy()
    cl6.loc[cl6.index >= sp6, ['o', 'h', 'l', 'c']] *= 0.985
    cl6.loc[sp6, ['o', 'h', 'l', 'c', 'v']] = [98.5, 98.5, 98.5, 98.5, 600000.0]
    cl6.loc[cl6.index >= pd.Timestamp('2025-06-22 18:00'), ['o', 'h', 'l', 'c']] *= 1.05
    rl6 = [x['t'] for x in find_rolls('cl', '1H', cl6, cl6, pd.Series(100.0, index=tl))]
    a6 = analyze_bars(cl6, 'fut', rolls=find_rolls('cl', '1H', cl6, cl6, None))
    g6 = {a6['history']['t'][x[0]] for x in a6['chart']['overlays']['gaps']['rows']}
    ok(rn == ['2025-06-22 18:00', '2025-09-16 15:00'] and rl6 == ['2025-06-20 16:00']
       and '2025-06-20 16:00' not in g6 and '2025-06-22 18:00' in g6,
       '1H 換月：到期後資料斷層連週末／假日（≤4 天）也算、正常週末開盤不算；CL 只標結算紀錄那根（不算缺口），下一個時段的真跳空照算缺口：%s %s' % (rn, rl6))
    t00 = a6['history']['t']
    ok(all(len(x) == 16 for x in t00) and '2025-06-24 00:00' in t00 and analyze_bars(_trend_df(), 'tw')['history']['t'][0] == '2024-01-01',
       '期貨 1H 每天 00:00 那根也帶時分（日K 照舊只有日期）：%s' % [x for x in t00 if x.endswith('00:00')][:2])
    # 期貨盤中定案看資料時間：Yahoo 期貨晚約 10 分鐘，03:04 抓到的資料只到 02:54 → 02:00 那根還沒定案
    wk2 = pd.DataFrame({'o': 1.0, 'h': 2.0, 'l': .5, 'c': 1.5, 'v': 10.0},
                       index=pd.to_datetime(['2026-11-10 01:00', '2026-11-10 02:00', '2026-11-10 11:00', '2026-11-10 12:00']))
    T_ = pd.Timestamp
    g1 = build(wk2.iloc[:2], '1H', 'fut', T_('2026-11-10 03:04:43'), T_('2026-11-10 02:54:36'))[1]
    g2 = build(wk2.iloc[:2], '1H', 'fut', T_('2026-11-10 03:13'), T_('2026-11-10 03:03'))[1]
    g3 = build(wk2.iloc[:2], '1H', 'fut', T_('2026-11-10 03:10'))[1]
    g4_ = build(wk2.iloc[:2], '4H', 'fut', T_('2026-11-10 06:20'), T_('2026-11-10 05:59:59'))[1]
    g5 = build(wk2, '1H', 'fut', T_('2026-11-10 14:05'), T_('2026-11-10 12:59:58'))[1]   # 提早收盤 13:00：資料停在休市前
    ok(list(g1) == [True, False] and list(g2) == [True, True] and list(g3) == [True, False] and list(g4_) == [True, False]
       and list(g5) == [True, True, True, True],
       '期貨盤中定案：資料時間過了結束才算（沒給資料時間就等 15 分鐘；資料一直沒過就等滿 1 小時）')

    def mock_f(url):
        sym = urllib.parse.unquote(url.split('/chart/')[1].split('?')[0])
        if sym == '^SOX':
            c = _fake_chart(sym, 'INDEX', 'America/New_York')
            c['indicators']['quote'][0]['volume'] = [0] * len(c['timestamp'])
            return 200, {'chart': {'result': [c]}}
        if sym.endswith('=F'):
            c = _fake_chart(sym, 'FUTURE', 'America/New_York')
            c['meta']['shortName'] = 'Nasdaq 100 Dec 26'
            return 200, {'chart': {'result': [c]}}
        if sym == '^NDX':
            return 502, None
        if sym == '^TWII':
            c = _fake_chart(sym, 'INDEX')
            c['indicators']['quote'][0]['volume'][5] = 0
            return 200, {'chart': {'result': [c]}}
        return mock(url)
    _CACHE.clear()
    rs = run('費半', 'D', now, mock_f)
    rq = run('NQ1!', 'D', now, mock_f)
    ok(rs['symbol']['yahoo'] == '^SOX' and rs['symbol']['type'] == 'INDEX' and rs['has_volume'] is False
       and rs['symbol']['has_volume'] is False and set(rs['history']['v']) == {None} and '指數沒有量' in rs['notes'][0]
       and not any(x['key'] == 'top_volume' for x in rs['chart']['legend']) and rs['chart']['overlays']['rolls'] == [],
       '^SOX：指數白名單放行、量全 0 → has_volume=false、history.v 全 null、圖例沒有前五大量')
    ok(rq['symbol']['market'] == 'fut' and rq['symbol']['yahoo'] == 'NQ=F' and rq['symbol']['name'] == 'E-mini 那斯達克 100 期貨'
       and rq['symbol']['exchange'] == 'CME' and rq['symbol']['contract'] == 'Nasdaq 100 Dec 26' and rq['has_volume'] is True
       and isinstance(rq['chart']['overlays']['rolls'], list),
       'NQ1!：期貨白名單、中文名＋CME＋目前合約；參考標的 ^NDX 抓不到也照算（只用日曆）')
    tw_al = ('加權', '加權指數', '大盤', 'TAIEX', 'twii', '^TWII', ' ^twii ', '台灣加權指數', '台股加權指數', '台股加權',
             '台股大盤', 'taiex', '　台灣　加權指數 ', '台股 加權')
    ok([sp(x) for x in tw_al] == ['^TWII'] * len(tw_al)
       and [sp(x) for x in ('費半指數', '費城半導體指數', '費城 半導體')] == ['^SOX'] * 3
       and special('^TWII')['market'] == 'tw' and special('^TWII')['type'] == 'INDEX', '^TWII：別名 加權／加權指數／大盤／TAIEX／TWII')
    rt = run('加權', 'D', now, mock_f)
    ok(rt['symbol']['code'] == '^TWII' and rt['symbol']['market'] == 'tw' and rt['symbol']['name'] == '加權指數'
       and rt['symbol']['exchange'] == 'TWSE' and rt['has_volume'] is True and rt['history']['v'][5] is None
       and rt['history']['v'][6] == 1000, '^TWII：台股盤別、中文名；日K 有量照用、量 0 那根當缺量（history.v＝null）')
    ok(rt['signals']['top_volume']['unit'] == '指數量' and rt['notes'] == [], '^TWII：前五大量單位＝指數量；舊的缺量不在近 120 根 → 沒有註記')

    def mock_l(url):                               # 收盤後當天那根量 0（Yahoo 隔天才補）
        st, j = mock_f(url)
        if '%5ETWII' in url or '^TWII' in url:
            j['chart']['result'][0]['indicators']['quote'][0]['volume'][-1] = 0
        return st, j
    _CACHE.clear()
    why = '加權指數當天的量 Yahoo 隔天才補，這根的量比要明天才算得出來'
    ld, lw = run('加權', 'D', now, mock_l), run('加權', 'W', now, mock_l)
    ok(ld['history']['v'][-1] is None and len(ld['notes']) == 1 and why in ld['notes'][0] and '盤中第一根' not in ld['notes'][0]
       and len(lw['notes']) == 1 and why in lw['notes'][0],
       '^TWII 最後一根缺量：日K／週K 註記寫「%s」（不是台股盤中第一根）' % why)
    _CACHE.clear()
    for sym, code in (('ES', 'not_found'), ('IDXX', 'not_supported')):
        try:
            run(sym, 'D', now, lambda u: (404, None) if '/ES?' in u else mock_f(u))
            ok(False, sym)
        except EngineError as e:
            ok(e.code == code, '%s → %s（純 ES 走股票查法；其他指數照擋）' % (sym, code))

    # ── 台指期／費半期（期交所，11-10）：合成 CSV（同期交所欄位）＋ mock 下載 ──
    import tempfile
    T_ = pd.Timestamp
    TWH = ('交易日期,契約,到期月份(週別),開盤價,最高價,最低價,收盤價,漲跌價,漲跌%,成交量,結算價,未沖銷契約數,最後最佳買價,最後最佳賣價,'
           '歷史最高價,歷史最低價,是否因訊息面暫停交易,交易時段,價差對單式委託成交量')
    wed3 = lambda y, m_: T_(y, m_, 1) + pd.Timedelta(days=(2 - T_(y, m_, 1).weekday()) % 7 + 14)   # 第三個週三＝到期日

    def twf_csv(days, cid='TX', no_day=(), dead=(), night_only=(), jump=None):
        """每天列出還沒到期的前兩個月份；合約價＝基準＋400×月份序（遠月貴 400 → 換月那根跳空）；夜盤 開 p−5 高 p+20 低 p−30 收 p+3，
        日盤 開 p+3 高 p+40 低 p−10 收 p+10；量 日 1000／夜 300。另塞週契約、價差列、別的商品（要被濾掉）。"""
        out = [TWH]
        for d in days:
            ms = []
            y, mm = d.year, d.month
            while len(ms) < 2:
                if wed3(y, mm) >= d:
                    ms.append((y, mm))
                y, mm = (y + 1, 1) if mm == 12 else (y, mm + 1)
            base = 20000 + (d - T_('2026-01-01')).days + (300 if jump is not None and d >= jump else 0)   # 跟傳進來第幾天無關（分段下載價格要一樣）
            for y, mm in ms:
                p = base + 400 * ((y - 2026) * 12 + mm)
                M = '%d%02d' % (y, mm)
                for ses, (o, h, l, c, v) in (('一般', (p + 3, p + 40, p - 10, p + 10, 1000)), ('盤後', (p - 5, p + 20, p - 30, p + 3, 300))):
                    if ses == '一般' and d in night_only:                 # 日盤還沒公布：整列都沒有
                        continue
                    if (y, mm) == ms[0] and ((ses == '一般' and d in no_day) or d in dead):   # 近月那段沒成交：價格 '-'
                        out.append('%s,%s,%s  ,-,-,-,-,-,-,0,-,-,-,-,0,0,,%s,,' % (d.strftime('%Y/%m/%d'), cid, M, ses))
                        continue
                    out.append('%s,%s,%s  ,%s,%s,%s,%s,1,0.01%%,%d,%s,100,%s,%s,0,0,,%s,,' % (d.strftime('%Y/%m/%d'), cid, M, o, h, l, c, v, c, c, c, ses))
            out.append('%s,%s,%s%02dW2  ,1,2,0.5,1,0,0%%,5,1,1,1,1,1,1,,一般,,' % (d.strftime('%Y/%m/%d'), cid, ms[0][0], ms[0][1]))
            out.append('%s,%s,%d%02d/%d%02d    ,9,9,9,9,-,-,3,-,-,9,9,9,9,,一般,1,' % ((d.strftime('%Y/%m/%d'), cid) + ms[0] + ms[1]))
            out.append('%s,MTX,%d%02d  ,1,1,1,1,0,0%%,7,1,1,1,1,1,1,,一般,,' % ((d.strftime('%Y/%m/%d'),) + ms[0]))
        return '\r\n'.join(out) + '\r\n'
    tdays = pd.bdate_range('2026-01-02', '2026-11-10')
    nd, dead = T_('2026-08-05'), T_('2026-08-06')
    txt = twf_csv(tdays, no_day=(nd,), dead=(dead,), jump=T_('2026-09-01'))
    tr = taifex_rows(txt, 'TX')
    tdf = taifex_daily(tr)
    ok(all(r_[1] >= 202601 and r_[2] in ('一般', '盤後') for r_ in tr) and len(tr) == 4 * len(tdays)
       and dead not in tdf.index and len(tdf) == len(tdays) - 1,
       '期交所 CSV：只留 TX 的 6 位數月份（週契約、價差、別的商品濾掉）；兩段都沒成交那天沒有 K')
    p0 = 20000 + (T_('2026-10-20') - T_('2026-01-01')).days + 300 + 400 * 10
    r20 = tdf.loc[T_('2026-10-20')]
    rnd = tdf.loc[nd]
    ok(r20['o'] == p0 - 5 and r20['h'] == p0 + 40 and r20['l'] == p0 - 30 and r20['c'] == p0 + 10 and r20['v'] == 1300 and r20['m'] == 202610
       and bool(r20['day']) and rnd['c'] == rnd['o'] + 8 and rnd['v'] == 300 and not rnd['day'],
       '夜盤＋日盤併一根：開＝夜盤開、高低＝兩段極值、收＝日盤收、量＝兩段相加；日盤沒成交 → 只用夜盤')
    px = taifex_daily([('2026/03/20', 202603, '一般', 7800.0, None, None, 7800.0, 36.0, False),
                       ('2026/03/20', 202603, '盤後', 7678.0, 7909.5, 7678.0, 7850.0, 6.0, False),
                       ('2026/03/23', 202603, '一般', None, None, None, None, 0.0, True), ('2026/03/23', 202603, '盤後', None, None, None, None, 0.0, False),
                       ('2026/03/23', 202606, '一般', 7722.0, 7877.0, 7720.0, 7732.0, 11.0, False),
                       ('2026/03/23', 202606, '盤後', 7937.0, 7937.0, 7700.0, 7700.0, 20.0, False)])
    ok(list(px['m']) == [202603, 202606] and list(px.iloc[0][['o', 'h', 'l', 'c', 'v']]) == [7678, 7909.5, 7678, 7800, 42] and bool(px['day'].iat[0])
       and px['c'].iat[1] == 7732 and px['o'].iat[1] == 7937,
       '費半期實例：只給開收（高低 "-"）的日盤照用；到期合約最後結算日整天沒成交（2026-03-23）→ 那天直接用下一個月')
    px = taifex_daily([('2026/06/18', 202606, '一般', 13701.0, 13997.5, 13701.0, 13795.5, 77.0, False),
                       ('2026/06/18', 202609, '一般', 14160.0, 14160.0, 13983.0, 14032.5, 86.0, False),
                       ('2026/06/22', 202606, '一般', None, None, None, None, 0.0, True),
                       ('2026/06/22', 202606, '盤後', 13833.0, 14000.0, 13833.0, 14000.0, 118.0, False),
                       ('2026/06/22', 202609, '一般', 14760.0, 14800.0, 14520.0, 14590.0, 36.0, False),
                       ('2026/06/22', 202609, '盤後', 14067.5, 14600.0, 14063.5, 14600.0, 147.0, False),
                       ('2026/06/22', 202612, '一般', None, None, None, None, 0.0, False)])
    ok(list(px['m']) == [202606, 202609] and list(px.iloc[1][['o', 'h', 'l', 'c', 'v']]) == [14067.5, 14800, 14063.5, 14590, 183]
       and bool(px['day'].iat[1]),
       '費半期實例：最後結算日（2026-06-22 週一）到期合約只剩結算前夜盤、日盤沒成交 → 那天用下一個月（新合約夜盤＋日盤）')
    mchg = [A._d(d) for d, a, b in zip(tdf.index[1:], tdf['m'].iloc[:-1], tdf['m'].iloc[1:]) if a != b]
    want_r = [A._d(tdays[tdays.searchsorted(wed3(2026, m_)) + 1]) for m_ in range(1, 11)]
    ok(mchg == want_r and mchg[-1] == '2026-10-22' and tdf.loc[T_('2026-10-21'), 'm'] == 202610
       and tdf.loc[T_('2026-10-22'), 'm'] == 202611,
       '近月連續：到期日（第三個週三）當天還用舊合約，隔天換新合約：%s' % mchg)
    for x, want in (('TXF1!', 'TX'), ('TX', 'TX'), ('台指期', 'TX'), ('台指', 'TX'), ('/TXF', 'TX'), ('txf', 'TX'), ('SXF1!', 'SXF'),
                    ('SXF', 'SXF'), ('費半期', 'SXF')):
        sp_ = special(x) or {}
        ok(sp_.get('root') == want and sp_.get('src') == 'taifex' and sp_.get('code') == want.replace('TX', 'TXF') + '1!'
           and sp_.get('exchange') == 'TAIFEX', '%s → 期交所 %s' % (x, want))
    ok(special('費半')['yahoo'] == '^SOX' and special('^SOX')['yahoo'] == '^SOX', '費半期接期交所後 ^SOX（指數版）照收')

    calls_t = []

    def post_ok(cid, s, e):
        calls_t.append((cid, s, e))
        return twf_csv([d for d in tdays if s <= d <= e], cid, no_day=(nd,), dead=(dead,), jump=T_('2026-09-01'))

    def post_down(cid, s, e):
        raise EngineError(502, 'upstream', TWF_DOWN)

    def put_backfill(dirn, df):
        j = {'schema': TWF_SCHEMA, 'sym': 'TX', 'through': A._d(df.index[-1]), 't': [A._d(t) for t in df.index]}
        j.update({k: [float(x) for x in df[k]] for k in ('o', 'h', 'l', 'c', 'v')}, m=[int(x) for x in df['m']])
        with open(os.path.join(dirn, 'fut_TX.json'), 'w', encoding='utf-8') as f:
            json.dump(j, f)
    old_dir = globals()['TWF_DIR']
    try:
        with tempfile.TemporaryDirectory() as td_:
            globals()['TWF_DIR'] = td_
            put_backfill(td_, tdf[tdf.index <= T_('2026-10-16')])
            n1430 = T_('2026-11-10 14:30', tz='Asia/Taipei').timestamp()
            _CACHE.clear()
            rd = run('台指期', 'D', n1430, post=post_ok)
            G = rd['chart']['overlays']['gaps']
            gi = {x[G['cols'].index('i')] for x in G['rows']}
            ht = rd['history']['t']
            rl = rd['chart']['overlays']['rolls']
            sy = rd['symbol']
            ok(len(calls_t) == 1 and calls_t[0][1] == T_('2026-10-16') and (calls_t[0][2] - calls_t[0][1]).days <= TWF_WIN - 1
               and ht[-1] == '2026-11-10' and rd['bars_total'] == len(tdf) and not rd['unfinished']
               and [x['t'] for x in rl] == mchg and all(x['label'] == ROLL_LABEL and x['dir'] is None for x in rl)
               and not (gi & {x['i'] for x in rl}) and '2026-09-01' in {ht[i] for i in gi}
               and all(x['date'] not in mchg for x in rd['signals']['gaps']['items'])
               and sy['market'] == 'fut' and sy['exchange'] == 'TAIFEX' and sy['tfs'] == ['D', 'W'] and sy['contract'] == '202611'
               and sy['code'] == 'TXF1!' and sy['yahoo'] == 'TXF1!' and sy['data_through'] == '2026-11-10' and 'stale' not in sy
               and sy['session'] == TWF_SESSION and rd['signals']['top_volume']['unit'] == '口' and rd['has_volume'] is True
               and any('期交所官方日資料' in n for n in rd['notes']) and not any('Yahoo' in n for n in rd['notes']),
               '台指期日K：回補檔＋從回補最後一天補抓（1 次）；換月那根標「換月」、不算缺口（真的跳空 09-01 照算）；symbol 帶期交所欄位')
            rw = run('TXF1!', 'W', n1430 + 60, post=post_ok)
            wt = rw['history']['t']
            wk = tdf[(tdf.index >= T_('2026-10-19')) & (tdf.index <= T_('2026-10-23'))]
            iw = wt.index('2026-10-23')
            ok(len(calls_t) == 1 and rw['cached'] and [x['t'] for x in rw['chart']['overlays']['rolls']][-1] == '2026-10-23'
               and rw['history']['o'][iw] == wk['o'].iloc[0] and rw['history']['c'][iw] == wk['c'].iloc[-1]
               and rw['history']['h'][iw] == wk['h'].max() and rw['history']['v'][iw] == wk['v'].sum() and rw['unfinished'],
               '週K：週一～五合併（開＝週一那根的夜盤開）、換月標在含換月那天的那一週；本週（週二）未定；同一份資料走快取不重抓')
            for tf_ in ('1H', '4H'):
                try:
                    run('TXF1!', tf_, n1430, post=post_ok)
                    ok(False, tf_)
                except EngineError as e:
                    ok(e.status == 422 and e.code == 'daily_only' and e.msg == TWF_DAILY_ONLY, '台指期 %s → 422 期交所只有日資料' % tf_)
            # 只有夜盤的最後一根＝盤中未定；日盤收盤 13:45＋15 分鐘前也是未定
            _CACHE.clear()
            calls_t.clear()
            ru = run('TXF1!', 'D', T_('2026-11-10 07:00', tz='Asia/Taipei').timestamp(),
                     post=lambda c_, s, e: twf_csv([d for d in tdays if s <= d <= e], c_, night_only=(T_('2026-11-10'),), jump=T_('2026-09-01')))
            _CACHE.clear()
            r1350 = run('TXF1!', 'D', T_('2026-11-10 13:50', tz='Asia/Taipei').timestamp(), post=post_ok)
            _CACHE.clear()
            rwu = run('TXF1!', 'W', T_('2026-11-10 07:00', tz='Asia/Taipei').timestamp(),
                      post=lambda c_, s, e: twf_csv([d for d in tdays if s <= d <= e], c_, night_only=(T_('2026-11-10'),), jump=T_('2026-09-01')))
            ok(ru['unfinished'] and ru['unfinished_label'] == UNFINISHED and ru['bars_completed'] == ru['bars_total'] - 1
               and ru['asof'] == '2026-11-09' and r1350['unfinished'] and rwu['unfinished'],
               '只有夜盤的最後一根＝盤中未定（不進訊號）；日盤 13:45＋15 分鐘前也是未定；週K 同')
            # 期交所連不上：照回回補檔＋註記；沒有回補檔才 502
            _CACHE.clear()
            rs_ = run('TXF1!', 'D', n1430, post=post_down)
            msg = TWF_STALE % '2026-10-16'
            ok(rs_['ok'] and rs_['history']['t'][-1] == '2026-10-16' and rs_['symbol']['stale'] == msg and msg in rs_['notes']
               and rs_['symbol']['data_through'] == '2026-10-16' and [x['t'] for x in rs_['chart']['overlays']['rolls']] == mchg[:-1],
               '期交所連不上：照回回補檔，註記「%s」' % msg)
            _CACHE.clear()

            def post_slow(cid, s, e):
                time.sleep(TWF_BUDGET + 2)                 # 不記 calls_t：背景執行緒晚到，不能干擾後面幾項的次數
                return twf_csv([d for d in tdays if s <= d <= e], cid)
            t0_ = time.time()
            rsl = run('TXF1!', 'D', n1430, post=post_slow)
            dt_ = time.time() - t0_
            ok(dt_ < TWF_BUDGET + 1 and rsl['symbol']['stale'] == msg and rsl['history']['t'][-1] == '2026-10-16',
               '期交所慢（%.0f 秒才回）：%.1f 秒就用回補檔＋註記，不等它' % (TWF_BUDGET + 2, dt_))
            _CACHE.clear()
            run('TXF1!', 'D', n1430, post=post_down)
            ok(_CACHE[('taifex', 'TX')][0] == n1430 and run('TXF1!', 'D', n1430 + TWF_RETRY - 1, post=post_ok)['cached']
               and not run('TXF1!', 'D', n1430 + TWF_RETRY + 1, post=post_ok)['cached'], '連不上的結果只快取 5 分鐘，之後重抓')
            put_backfill(td_, tdf[tdf.index <= T_('2026-07-31')])
            _CACHE.clear()
            calls_t.clear()
            ro = run('TXF1!', 'D', n1430, post=post_ok)
            ok(len(calls_t) == TWF_MAX_REQ and ro['symbol']['stale'].startswith('回補檔太舊') and ro['history']['t'][-1] < '2026-11-10',
               '回補檔太舊（超過 %d 次補抓）：補到哪算到哪，註記回補檔太舊' % TWF_MAX_REQ)
            os.remove(os.path.join(td_, 'fut_TX.json'))
            _CACHE.clear()
            try:
                run('TXF1!', 'D', n1430, post=post_down)
                ok(False, '沒有回補檔又連不上')
            except EngineError as e:
                ok(e.status == 502 and e.code == 'upstream' and e.msg == TWF_DOWN, '沒有回補檔又連不上 → 502「%s」' % TWF_DOWN)
            _CACHE.clear()
            calls_t.clear()
            rn = run('TXF1!', 'D', n1430, post=post_ok)
            ok(rn['ok'] and len(calls_t) == TWF_MAX_REQ and rn['history']['t'][-1] == '2026-11-10',
               '沒有回補檔、期交所連得上：抓最近 %d 天照樣出圖' % (TWF_WIN * TWF_MAX_REQ))
            put_backfill(td_, tdf)
            _CACHE.clear()
            r28 = run('TXF1!', 'D', T_('2028-01-05 10:00', tz='Asia/Taipei').timestamp(), post=post_ok)
            ok(TWF_NO_CAL % 2028 in r28['notes'] and not any('休市日表尚未建立' in n for n in rd['notes'] + rn['notes']),
               '查詢日期在 2028（休市日表還沒有）→ 註記「2028 年休市日表尚未建立…」；2026 查詢不註記')
            put_backfill(td_, tdf)
            j_ = {'schema': TWF_SCHEMA, 'through': '2026-01-02', 't': ['2026-01-02', '2026-01-02'], 'o': [1], 'h': [1, 1], 'l': [1, 1],
                  'c': [1, 1], 'v': [1, 1], 'm': [1, 1]}
            ok(len(twf_problems(j_)) == 3 and twf_problems({'schema': 'x'}) and taifex_load('TX') is not None and taifex_load('NOPE') is None,
               '回補檔格式檢查：長度不齊、日期重複、根數太少都抓得到；檔案不存在回 None')

            # ── 即時未定案那根（12-02）：假時間＋假 MIS ──
            tdays2 = pd.bdate_range('2026-01-02', '2026-12-31')
            tp = lambda s: T_(s, tz='Asia/Taipei').timestamp()
            calls_m = []

            def post_to(end, night_only=()):
                return lambda c_, s, e: twf_csv([d for d in tdays2 if s <= d <= min(e, T_(end))], c_, night_only=night_only, jump=T_('2026-09-01'))

            def mq(sym, c, o, h, l, v, cd, ct):
                return {'SymbolID': sym, 'CLastPrice': str(c), 'COpenPrice': str(o), 'CHighPrice': str(h), 'CLowPrice': str(l),
                        'CTotalVolume': str(v), 'CDate': cd, 'CTime': ct}

            def mis_of(qs):
                def f(cid, mt):
                    calls_m.append((cid, mt))
                    if isinstance(qs, Exception):
                        raise qs
                    return qs
                return f

            def live(sym, tf_, when, post, qs):
                _CACHE.clear()
                calls_m.clear()
                return run(sym, tf_, tp(when), post=post, mis=mis_of(qs))
            # (a) 週二 19:17 夜盤 → 新增週三那根（未定），週K 併進當週
            qa = [mq('TXF-P', '', '', '', '', '', '20261110', ''), mq('TXFK6-M', 30000, 29950, 30100, 29900, 8999, '20261110', '191700'),
                  mq('TXFL6-M', 30400, 30350, 30500, 30300, 70, '20261110', '191500')]
            ra = live('台指期', 'D', '2026-11-10 19:17', post_to('2026-11-10'), qa)
            ba, sa = ra['chart']['bars'][-1], ra['symbol']
            rwa = live('TXF1!', 'W', '2026-11-10 19:17', post_to('2026-11-10'), qa)
            ok(calls_m == [('TXF', '1')] and ra['history']['t'][-2:] == ['2026-11-10', '2026-11-11'] and ba['final'] is False
               and [ba[k] for k in 'ohlcv'] == [29950, 30100, 29900, 30000, 8999] and ra['bars_completed'] == ra['bars_total'] - 1
               and ra['chart']['bars'][-2]['final'] and sa['contract'] == '202611' and sa['data_through'] == '2026-11-10'
               and sa['session'] == TWF_SESSION + TWF_LIVE % '19:17' and not any('即時價' in n for n in ra['notes'])
               and rwa['history']['t'][-1] == '2026-11-11' and rwa['history']['c'][-1] == 30000 and rwa['unfinished'],
               '(a) 週二 19:17 夜盤：MIS 盤後近月 → 新增週三那根 final=false；chip「%s」；週K 併進當週' % sa['session'])
            # (b) 週三 10:00 日盤：跟前一晚夜盤（日資料裡只有夜盤那根）併一根
            p11 = 20000 + (T_('2026-11-11') - T_('2026-01-01')).days + 300 + 400 * 11
            qb = [mq('TXFK6-F', p11 + 50, p11 + 1, p11 + 60, p11 - 40, 5000, '20261111', '095959'),
                  mq('TXFL6-F', p11 + 450, p11 + 401, p11 + 460, p11 + 360, 30, '20261111', '095900')]
            rb = live('TXF1!', 'D', '2026-11-11 10:00', post_to('2026-11-11', (T_('2026-11-11'),)), qb)
            bb = rb['chart']['bars'][-1]
            rb2 = live('TXF1!', 'D', '2026-11-11 10:00', post_to('2026-11-10'), qb)   # 前一晚夜盤日資料還沒出
            bb2 = rb2['chart']['bars'][-1]
            ok(calls_m == [('TXF', '0')] and rb['history']['t'][-2:] == ['2026-11-10', '2026-11-11'] and bb['final'] is False
               and [bb[k] for k in 'ohlcv'] == [p11 - 5, p11 + 60, p11 - 40, p11 + 50, 5000] and rb['bars_total'] == len(tdf) + 1
               and rb['symbol']['session'] == TWF_SESSION + TWF_LIVE % '09:59' and TWF_LIVE_NO_NIGHT not in rb['notes']
               and [bb2[k] for k in 'ohlcv'] == [p11 + 1, p11 + 60, p11 - 40, p11 + 50, 5000] and TWF_LIVE_NO_NIGHT in rb2['notes'],
               '(b) 週三 10:00 日盤：開＝前一晚夜盤開、高低取極值、收＝即時價、量＝MIS 累計（已含夜盤，不再相加）；夜盤日資料還沒出 → 只算日盤＋註記')
            # (c) 週五 20:00 夜盤 → 下週一；過午夜、休市日
            qc = [mq('TXFK6-M', 30000, 29950, 30100, 29900, 500, '20261113', '195900')]
            rc = live('TXF1!', 'D', '2026-11-13 20:00', post_to('2026-11-13'), qc)
            rwc = live('TXF1!', 'W', '2026-11-13 20:00', post_to('2026-11-13'), qc)
            nl_s = T_('2026-11-14 02:00')
            ok(rc['history']['t'][-2:] == ['2026-11-13', '2026-11-16'] and not rc['chart']['bars'][-1]['final']
               and rwc['history']['t'][-2:] == ['2026-11-13', '2026-11-16'] and rwc['chart']['bars'][-2]['final'] and rwc['unfinished']
               and twf_live_slot(nl_s)[0] == T_('2026-11-16') and twf_live_slot(T_('2026-12-24 20:00'))[0] == T_('2026-12-28')
               and twf_live_slot(T_('2026-11-14 10:00')) is None and twf_live_slot(T_('2026-12-25 10:00')) is None
               and twf_live_slot(T_('2026-12-25 20:00')) is None
               and all(twf_live_bar('TX', [mq('TXFK6-M', 1, 1, 1, 1, 1, cd, '015900')], T_('2026-11-16'), T_('2026-11-13 15:00'), nl_s)
                       for cd in ('20261113', '20261114'))
               and twf_live_bar('TX', [mq('TXFK6-M', 1, 1, 1, 1, 1, '20261113', '044900')], T_('2026-11-16'), T_('2026-11-13 15:00'),
                                T_('2026-11-13 15:30')) is None
               and twf_live_bar('SXF', [mq('SXFL6-F', 9645, 9809, 9843, 9560, 79, '20261202', '131328')], T_('2026-12-03'),
                                T_('2026-12-03 08:45'), T_('2026-12-03 13:40')) is None,
               '(c) 週五 20:00 夜盤 → 下週一那根（週K 開新的一週）；12/24 夜盤跳過 12/25 休市；過午夜報價日期兩種寫法都收、上一段的舊報價擋掉（日盤不准挪一天）')
            # (c2) 日盤一般列還沒出、晚上接了隔天那根：今天那根（只有夜盤）照樣不定案（D、W）
            rp = live('TXF1!', 'D', '2026-11-13 20:00', post_to('2026-11-13', (T_('2026-11-13'),)), qc)
            rpw = live('TXF1!', 'W', '2026-11-13 20:00', post_to('2026-11-13', (T_('2026-11-13'),)), qc)
            ok(rp['history']['t'][-2:] == ['2026-11-13', '2026-11-16'] and not rp['chart']['bars'][-2]['final']
               and rp['bars_completed'] == rp['bars_total'] - 2 and rp['chart']['bars'][-3]['final']
               and rpw['history']['t'][-2:] == ['2026-11-13', '2026-11-16'] and not rpw['chart']['bars'][-2]['final'],
               '(c2) 一般列還沒出＋接了隔天即時那根：今天只有夜盤那根（D）／那一週（W）不定案')
            # (d) MIS 失敗／逾時／沒價 → 不加 K，註記最後一根
            fail = TWF_LIVE_FAIL % '11/10 日盤收盤'
            rd1 = live('TXF1!', 'D', '2026-11-10 19:17', post_to('2026-11-10'), RuntimeError('boom'))
            rd3 = live('TXF1!', 'D', '2026-11-10 19:17', post_to('2026-11-10'), [mq('TXFK6-M', '', '', '', '', '', '20261110', ''), qa[2]])
            rdx = [live('TXF1!', 'D', '2026-11-10 19:17', post_to('2026-11-10'), q_) for q_ in ({'a': 1}, [None], ['TXFL6-M'], 5)]

            def mis_slow(cid, mt):
                time.sleep(TWF_MIS_BUDGET + 2)
                return qa
            _CACHE.clear()
            t0_ = time.time()
            rd2 = run('TXF1!', 'D', tp('2026-11-10 19:17'), post=post_to('2026-11-10'), mis=mis_slow)
            dt_ = time.time() - t0_
            ok(all(r_['history']['t'][-1] == '2026-11-10' and fail in r_['notes'] and r_['symbol']['session'] == TWF_SESSION
                   and not r_['unfinished'] for r_ in [rd1, rd2, rd3] + rdx) and dt_ < TWF_MIS_BUDGET + 1,
               '(d) MIS 失敗／逾時（%.1f 秒就放棄）／近月還沒成交（遠月有價也不用）／格式不對 → 不加 K，註記「%s」' % (dt_, fail))
            # (d2) 日資料讀不到（stale）或沒接到前一個交易日 → 不接即時那根
            rs1 = live('TXF1!', 'D', '2026-11-10 19:17', post_down, qa)
            qg = [dict(x, CDate='20261111') for x in qa]
            rs2 = live('TXF1!', 'D', '2026-11-11 19:17', post_to('2026-11-10'), qg)
            rs3 = live('TXF1!', 'D', '2026-11-11 19:17', post_to('2026-11-11'), qg)
            ok(rs1['history']['t'][-1] == '2026-11-10' and rs1['symbol']['stale'] and rs1['symbol']['session'] == TWF_SESSION
               and rs2['history']['t'][-1] == '2026-11-10' and rs2['symbol']['session'] == TWF_SESSION
               and rs3['history']['t'][-2:] == ['2026-11-11', '2026-11-12'] and rs3['symbol']['session'] == TWF_SESSION + TWF_LIVE % '19:17',
               '(d2) 日資料 stale／缺前一個交易日（11/11 沒資料、要接 11/12）→ 不接；接得上才接')
            # (e) 05:00～08:45 不問 MIS；13:45～15:00 照問（日資料一般列已出 → 不加）
            re_ = live('TXF1!', 'D', '2026-11-10 14:30', post_to('2026-11-10'), qa)
            qe = [dict(x, SymbolID=x['SymbolID'][:-1] + 'F', CTime='134459') for x in qa[1:]]
            re2 = live('TXF1!', 'D', '2026-11-10 14:30', post_to('2026-11-10', (T_('2026-11-10'),)), qe)
            ok(calls_m == [('TXF', '0')] and re_['symbol']['session'] == TWF_SESSION and not any('即時價' in n for n in re_['notes'])
               and re2['history']['c'][-1] == 30000 and re2['history']['t'][-1] == '2026-11-10' and re2['unfinished']
               and [twf_live_slot(T_('2026-11-10 ' + x)) is not None for x in ('08:44', '08:45', '13:44', '13:45', '14:59', '15:00', '04:59', '05:00')]
               == [False, True, True, True, True, True, True, False],
               '(e) 05:00～08:45 不加即時 K；13:45～15:00 一般列已出 → 不加、還沒出 → 用 MIS 日盤收盤價')
            # (f) 換月日：到期那晚舊合約還掛著也不用；到期日日盤照用舊合約；費半期週五夜盤（結算日週一）用下一個月
            qf = [mq('TXFK6-M', 29000, 29000, 29000, 29000, 3, '20261118', '185900'), mq('TXFL6-M', 31000, 30950, 31100, 30900, 800, '20261118', '190000')]
            rf = live('TXF1!', 'D', '2026-11-18 19:00', post_to('2026-11-18'), qf)
            qf0 = [dict(x, SymbolID=x['SymbolID'][:-1] + 'F', CTime='100000') for x in qf]
            rf0 = live('TXF1!', 'D', '2026-11-18 10:00', post_to('2026-11-18', (T_('2026-11-18'),)), qf0)
            qs_ = [mq('SXFL6-M', 9600, 9600, 9600, 9600, 5, '20261218', '200000'), mq('SXFC7-M', 9700, 9700, 9700, 9700, 2, '20261218', '200000')]
            ok(rf['symbol']['contract'] == '202612' and rf['history']['t'][-1] == '2026-11-19' and rf['history']['c'][-1] == 31000
               and rf['chart']['overlays']['rolls'][-1]['t'] == '2026-11-19'
               and rf0['symbol']['contract'] == '202611' and rf0['history']['t'][-1] == '2026-11-18' and rf0['history']['c'][-1] == 29000
               and twf_live_bar('SXF', qs_, T_('2026-12-21'), T_('2026-12-18 15:00'), T_('2026-12-18 20:00'))[0] == 202703
               and twf_live_bar('SXF', [dict(x, CTime='100000') for x in qs_], T_('2026-12-18'), T_('2026-12-18 08:45'),
                                T_('2026-12-18 10:00'))[0] == 202612
               and _twf_ltd('SXF', 202606) == T_('2026-06-18') and _twf_ltd('TX', 202602) == T_('2026-02-23'),
               '(f) 換月：台指期到期日（11/18）夜盤用 12 月、標換月；到期日日盤用 11 月；費半期第三個週五夜盤（屬結算日週一）用下一個月')
    finally:
        globals()['TWF_DIR'] = old_dir
        _CACHE.clear()

    try:                                           # Skill 端才有 tw_holidays（Vercel 副本沒有 → 跳過）
        import tw_holidays as TWHOL
    except ImportError:
        TWHOL = None
    if TWHOL:
        fb = {d for ds in TWHOL._FALLBACK.values() for d in ds if T_(d).weekday() < 5}
        ok(fb == set(TWF_CLOSED) and TWF_YEARS == set(TWHOL._FALLBACK),
           'TWF_CLOSED＝tw_holidays._FALLBACK 的平日、年份一致（%s；_FALLBACK 補新年度時這裡要一起補）' % sorted(TWF_YEARS))

    # 授權
    calls.clear()
    sec = 'test-secret'
    good = engine_key(sec)
    ok(good == hmac.new(b'test-secret', b'ta-engine', hashlib.sha256).hexdigest() and len(good) == 64, '金鑰＝HMAC-SHA256(TA_ENGINE_KEY, "ta-engine") hex')
    st = [handle('/api/engine?symbol=2330&tf=D', k, s, now, mock)[0] for k, s in
          ((None, sec), ('', sec), ('x' * 64, sec), (good.upper(), sec), (good, None), (good, ''))]
    ok(st == [401] * 6 and calls == [], '沒金鑰／錯金鑰／大寫／TA_ENGINE_KEY 沒設 → 401，而且完全沒打 Yahoo')
    src = open(os.path.abspath(__file__), encoding='utf-8').read()
    ok(src.count('JWT' + '_SECRET') == 0, '引擎原始碼完全不讀 JWT' + '_SECRET')
    s2, b2 = handle('/api/engine?symbol=2330&tf=D', good, sec, now, mock)
    s3, b3 = handle('/api/engine?symbol=%5EN225', good, sec, now, mock)
    ok(s2 == 200 and b2['ok'] and s3 == 400 and b3['error']['code'] == 'bad_symbol', '對的金鑰 → 200；壞代號 → 400 帶錯誤碼')

    # 副本：在 Next repo 的 ta-engine\ 跑時驗 vendor.json
    if os.path.exists(os.path.join(HERE, 'vendor.json')):
        d = vendor_drift(HERE)
        ok(not d, '副本與 vendor.json 一致 %s' % (d or ''))
    print('selftest %s（%d 項失敗）' % ('全過' if not bad else '有失敗', len(bad)))
    return not bad


def main(argv):
    if '--selftest' in argv:
        return 0 if selftest() else 1
    if '--sync' in argv:
        dst = argv[argv.index('--sync') + 1]
        print(json.dumps(sync(dst), ensure_ascii=False, indent=2))
        return 0
    if '--check-vendor' in argv:
        d = vendor_drift(argv[argv.index('--check-vendor') + 1])
        print('副本一致' if not d else '\n'.join('漂移：%s — %s' % x for x in d))
        return 0 if not d else 1
    if len(argv) >= 2 and not argv[0].startswith('-'):
        print(json.dumps(run(argv[0], argv[1]), ensure_ascii=False)[:3000])
        return 0
    print(__doc__)
    return 0


if __name__ == '__main__':
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass
    sys.exit(main(sys.argv[1:]))
