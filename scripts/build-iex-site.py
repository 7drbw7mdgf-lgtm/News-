"""Publish Pheme's IEX daily history as small JSON files for the Markets page.

Reads data/iex/days/*.csv.gz (written by collect-iex-history.py) and writes, for
the US-listed companies in Pheme's directory:

  <out>/index.json          latest close and returns per symbol (watchlist, heatmap, movers)
  <out>/shard-NNN.json      daily bars per symbol, grouped into 128 shards by FNV-1a hash

The shard for a symbol is fnv1a32(symbol) % 128; assets/app.js uses the same hash.
Prices are trades on IEX and are not adjusted for splits. A day-over-day move that
matches a common split ratio is listed under "possibleSplits" so the page can
calculate indicators only from prices after it, instead of guessing an adjustment.

Usage: python3 scripts/build-iex-site.py build/site/api/markets/v1/iex
"""
import csv
import datetime as dt
import gzip
import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DAYS_DIR = ROOT / "data" / "iex" / "days"
DIRECTORY = ROOT / "assets" / "companies.json"
SCHEMA = "pheme.iex-daily.v1"
SHARDS = 128
MAX_DAYS = 400
US_EXCHANGES = {"NASDAQ", "NYSE", "AMEX", "CBOE"}
ATTRIBUTION = "Data provided for free by IEX. By accessing or using IEX Historical Data, you agree to the IEX Historical Data Terms of Use."
TERMS_URL = "https://www.iex.io/legal/hist-data-terms"
SPLIT_RATIOS = (2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 1.5)
RETURN_SESSIONS = {"1D": 1, "1W": 5, "1M": 21, "3M": 63, "6M": 126, "1Y": 252}


def fnv1a32(text):
    value = 0x811C9DC5
    for byte in text.encode("utf-8"):
        value = ((value ^ byte) * 0x01000193) & 0xFFFFFFFF
    return value


def shard_of(symbol):
    return fnv1a32(symbol) % SHARDS


def universe():
    data = json.loads(DIRECTORY.read_text(encoding="utf-8"))
    rows = data.get("companies", []) if isinstance(data, dict) else data
    # Key by the exchange symbol in the TradingView-style id ("NYSE:BRK.B"): IEX uses the same
    # dot form for share classes, while the directory ticker may use a dash ("BRK-B").
    out = {}
    for row in rows:
        if isinstance(row, list) and len(row) >= 5 and row[2] in US_EXCHANGES and ":" in str(row[4]):
            out[str(row[4]).split(":", 1)[1]] = row[4]
    return out


def possible_split(previous, current):
    """A close-to-close ratio within 2% of a common split ratio and a move of at least 30%."""
    if previous <= 0 or current <= 0:
        return False
    ratio = current / previous
    if 0.7 < ratio < 1.3:
        return False
    for k in SPLIT_RATIOS:
        for target in (k, 1 / k):
            if abs(ratio / target - 1) <= 0.02:
                return True
    return False


def load_days(days_dir=DAYS_DIR, max_days=MAX_DAYS):
    files = sorted(days_dir.glob("*.csv.gz"))[-max_days:]
    days = []
    for path in files:
        with gzip.open(path, "rt", encoding="ascii", newline="") as handle:
            days.append((path.name[:10], {row["symbol"]: row for row in csv.DictReader(handle)}))
    return days


def number(value):
    value = float(value)
    return round(value, 4) if value < 1 else round(value, 2)


def build(out_dir, days_dir=DAYS_DIR, symbols=None):
    symbols = symbols if symbols is not None else universe()
    days = load_days(days_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    dates = [d for d, _ in days]
    shards = [dict() for _ in range(SHARDS)]
    index = {}
    for symbol, tv in symbols.items():
        bars = []
        for i, (date, rows) in enumerate(days):
            row = rows.get(symbol)
            if row:
                bars.append([i, number(row["open"]), number(row["high"]), number(row["low"]), number(row["close"]), int(row["volume"]), int(row["trades"])])
        if not bars:
            continue
        splits = [dates[b[0]] for a, b in zip(bars, bars[1:]) if possible_split(a[4], b[4])]
        shards[shard_of(symbol)][symbol] = {"tv": tv, "bars": bars, "possibleSplits": splits}
        # Returns use sessions after the most recent possible split only.
        usable = [b for b in bars if not splits or dates[b[0]] >= splits[-1]]
        last = usable[-1]
        returns = {}
        for label, n in RETURN_SESSIONS.items():
            if len(usable) > n:
                returns[label] = round((last[4] / usable[-1 - n][4] - 1) * 100, 2)
        index[symbol] = {"tv": tv, "date": dates[last[0]], "close": last[4], "trades": last[6], "returns": returns}
    meta = {"schema": SCHEMA, "source": "IEX Exchange historical data (HIST, TOPS)", "attribution": ATTRIBUTION,
            "termsUrl": TERMS_URL, "note": "Trades on IEX only (about 2-3% of US volume), regular session. Not adjusted for splits or dividends. Not live.",
            "asOf": dates[-1] if dates else None, "firstDate": dates[0] if dates else None, "tradingDays": len(dates)}
    for n, shard in enumerate(shards):
        payload = dict(meta, shard=n, dates=dates, symbols=shard)
        (out_dir / f"shard-{n:03d}.json").write_text(json.dumps(payload, separators=(",", ":"), allow_nan=False), encoding="utf-8")
    (out_dir / "index.json").write_text(json.dumps(dict(meta, shards=SHARDS, symbols=index), separators=(",", ":"), allow_nan=False), encoding="utf-8")
    return meta, len(index)


def main():
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    meta, count = build(Path(sys.argv[1]))
    print(f"IEX site data: {count} symbols across {meta['tradingDays']} trading days ({meta['firstDate']} to {meta['asOf']}).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
