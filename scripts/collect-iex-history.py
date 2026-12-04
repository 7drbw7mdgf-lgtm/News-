"""Build Pheme's own daily US stock history from IEX's free historical data (HIST).

IEX Exchange publishes every day's TOPS feed as a gzip-compressed pcap, free and
without registration, on a T+1 basis. Its terms allow redistribution provided IEX
is cited: "Data provided for free by IEX. By accessing or using IEX Historical
Data, you agree to the IEX Historical Data Terms of Use."
(https://www.iex.io/legal/hist-data-terms)

For each trading day this script streams the TOPS file (never storing it), pulls
out the Trade Report (0x54) and Trade Break (0x42) messages and writes one small
summary per symbol to data/iex/days/YYYY-MM-DD.csv.gz:

  symbol, open, high, low, close, volume, trades

Prices are trades executed on IEX only (about 2-3% of US volume), so they can
differ slightly from the official consolidated close. Rules:
  - regular session only: trades flagged Extended Hours (0x40) are ignored;
  - open/high/low/close use round-lot trades; odd lots (0x20) count towards volume,
    and set prices only for a symbol with no round-lot trades that day;
  - trades later broken by a Trade Break are removed.
Prices are as traded; they are not adjusted for splits or dividends.

Usage:
  python3 scripts/collect-iex-history.py                 newest missing days, within the time budget
  python3 scripts/collect-iex-history.py --max-days 3    at most three days this run
  python3 scripts/collect-iex-history.py --check         validate the stored files (offline)
"""
import argparse
import csv
import datetime as dt
import gzip
import io
import json
import re
import struct
import sys
import time
import zlib
from pathlib import Path
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
DAYS_DIR = ROOT / "data" / "iex" / "days"
LISTING_URL = "https://iextrading.com/api/1.0/hist"
TERMS_URL = "https://www.iex.io/legal/hist-data-terms"
ATTRIBUTION = "Data provided for free by IEX. By accessing or using IEX Historical Data, you agree to the IEX Historical Data Terms of Use."
NEW_YORK = ZoneInfo("America/New_York")
USER_AGENT = "PhemeMarkets/1.0 (+https://pheme24.online)"

EXTENDED_HOURS = 0x40
ODD_LOT = 0x20
TRADE, BREAK = 0x54, 0x42

# A message block is a 2-byte little-endian length then the message. Trade Report and
# Trade Break are 38 bytes (TOPS 1.6 / DEEP 1.0) or 42 bytes (TOPS 1.5, 4 reserved bytes).
MESSAGE = re.compile(rb"[\x26\x2a]\x00[\x54\x42]", re.S)
BODY = struct.Struct("<BBq8sIqq")  # type, flags, timestamp, symbol, size, price, trade id
SYMBOL = re.compile(rb"^[A-Z][A-Z0-9.\-+=^]{0,7} *$")
OVERLAP = 64
CHUNK = 8 * 1024 * 1024


def trading_window_ns(date):
    """UTC nanosecond bounds of `date` (a New York calendar day)."""
    start = dt.datetime.combine(date, dt.time(0), NEW_YORK)
    end = start + dt.timedelta(days=1)
    return int(start.timestamp()) * 1_000_000_000, int(end.timestamp()) * 1_000_000_000


def scan(chunks, date):
    """Return {symbol: summary} from an iterable of decompressed pcap byte chunks."""
    lo, hi = trading_window_ns(date)
    trades = {}            # trade id -> (symbol, ts, price, size, flags)
    broken = set()
    tail = b""
    for chunk in chunks:
        # Carry the last bytes forward so a message split across chunks is read whole next
        # time. Re-reading a message is harmless: trades are keyed by their unique trade id.
        data = tail + chunk
        end = len(data) - BODY.size
        for match in MESSAGE.finditer(data):
            start = match.start() + 2
            if start > end:
                break
            kind, flags, ts, raw_symbol, size, price, trade_id = BODY.unpack_from(data, start)
            if not (lo <= ts < hi) or not (0 < size < 1_000_000_000) or not (0 < price < 10_000_000_000) \
                    or not SYMBOL.match(raw_symbol):
                continue
            if kind == BREAK:
                broken.add(trade_id)
            else:
                trades[trade_id] = (raw_symbol.rstrip(b" ").decode("ascii"), ts, price, size, flags)
        tail = data[-OVERLAP:]
    for trade_id in broken:
        trades.pop(trade_id, None)
    return summarise(trades.values())


def summarise(trades):
    by_symbol = {}
    for symbol, ts, price, size, flags in trades:
        if flags & EXTENDED_HOURS:
            continue
        by_symbol.setdefault(symbol, []).append((ts, price, size, flags))
    out = {}
    for symbol, rows in by_symbol.items():
        rows.sort()
        priced = [r for r in rows if not r[3] & ODD_LOT] or rows
        prices = [r[1] for r in priced]
        out[symbol] = {
            "open": priced[0][1] / 10000, "high": max(prices) / 10000, "low": min(prices) / 10000,
            "close": priced[-1][1] / 10000, "volume": sum(r[2] for r in rows), "trades": len(rows),
        }
    return out


def write_day(date, summary, directory=DAYS_DIR):
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / f"{date.isoformat()}.csv.gz"
    text = io.StringIO()
    writer = csv.writer(text, lineterminator="\n")
    writer.writerow(["symbol", "open", "high", "low", "close", "volume", "trades"])
    for symbol in sorted(summary):
        s = summary[symbol]
        writer.writerow([symbol, f"{s['open']:.4f}", f"{s['high']:.4f}", f"{s['low']:.4f}", f"{s['close']:.4f}", s["volume"], s["trades"]])
    # mtime=0 keeps the gzip bytes identical when the content is identical.
    path.write_bytes(gzip.compress(text.getvalue().encode("ascii"), compresslevel=9, mtime=0))
    return path


def read_day(path):
    with gzip.open(path, "rt", encoding="ascii", newline="") as handle:
        return list(csv.DictReader(handle))


def fetch_listing(opener=urlopen):
    with opener(Request(LISTING_URL, headers={"User-Agent": USER_AGENT}), timeout=60) as response:
        return json.load(response)


def tops_entries(listing):
    """{date: entry} choosing the highest TOPS version available for each day."""
    chosen = {}
    for key, entries in (listing or {}).items():
        try:
            date = dt.datetime.strptime(key, "%Y%m%d").date()
        except (TypeError, ValueError):
            continue
        for entry in entries if isinstance(entries, list) else [entries]:
            if not isinstance(entry, dict) or entry.get("feed") != "TOPS" or not str(entry.get("link", "")).startswith("https://"):
                continue
            version = float(str(entry.get("version") or 0) or 0)
            if date not in chosen or version > chosen[date][0]:
                chosen[date] = (version, entry)
    return {date: entry for date, (version, entry) in chosen.items()}


def stream_gzip(url, opener=urlopen, stats=None):
    request = Request(url, headers={"User-Agent": USER_AGENT})
    inflater = zlib.decompressobj(zlib.MAX_WBITS | 32)  # gzip or zlib header
    with opener(request, timeout=120) as response:
        while True:
            block = response.read(CHUNK)
            if not block:
                break
            if stats is not None:
                stats["compressed"] = stats.get("compressed", 0) + len(block)
            out = inflater.decompress(block)
            while inflater.unconsumed_tail:
                out += inflater.decompress(inflater.unconsumed_tail)
            if stats is not None:
                stats["raw"] = stats.get("raw", 0) + len(out)
            if out:
                yield out
            if inflater.eof and inflater.unused_data:
                # Concatenated gzip members.
                rest = inflater.unused_data
                inflater = zlib.decompressobj(zlib.MAX_WBITS | 32)
                out = inflater.decompress(rest)
                if out:
                    yield out
        tail = inflater.flush()
        if tail:
            yield tail


def collect(max_days, budget_s, opener=urlopen):
    listing = tops_entries(fetch_listing(opener))
    have = {p.name[:10] for p in DAYS_DIR.glob("*.csv.gz")}
    today_ny = dt.datetime.now(NEW_YORK).date()
    missing = sorted((d for d in listing if d.isoformat() not in have and d < today_ny), reverse=True)
    print(f"IEX HIST lists {len(listing)} TOPS days ({min(listing) if listing else '-'} to {max(listing) if listing else '-'}); "
          f"{len(have)} stored; {len(missing)} missing.", flush=True)
    started, done = time.monotonic(), 0
    for date in missing[:max_days]:
        if done and time.monotonic() - started > budget_s:
            print("Time budget reached; remaining days continue on the next run.", flush=True)
            break
        entry = listing[date]
        stats, t0 = {}, time.monotonic()
        try:
            summary = scan(stream_gzip(entry["link"], opener, stats), date)
        except (OSError, zlib.error, ValueError) as error:
            print(f"::warning::IEX {date}: {type(error).__name__}: {str(error)[:160]}", flush=True)
            continue
        if len(summary) < 100:
            print(f"::warning::IEX {date}: only {len(summary)} symbols traded; not stored.", flush=True)
            continue
        path = write_day(date, summary)
        done += 1
        listed = int(entry.get("size") or 0)
        print(f"IEX {date}: TOPS v{entry.get('version')} {listed / 1e9:.2f} GB listed, {stats.get('compressed', 0) / 1e9:.2f} GB read, "
              f"{stats.get('raw', 0) / 1e9:.2f} GB raw, {len(summary)} symbols, {time.monotonic() - t0:.0f}s -> {path.name} "
              f"({path.stat().st_size / 1e3:.0f} KB)", flush=True)
    return done


def check(directory=DAYS_DIR):
    files = sorted(directory.glob("*.csv.gz"))
    for path in files:
        dt.date.fromisoformat(path.name[:10])
        rows = read_day(path)
        if len(rows) < 100:
            raise ValueError(f"{path.name}: too few symbols")
        for row in rows:
            o, h, l, c = (float(row[k]) for k in ("open", "high", "low", "close"))
            if not (0 < l <= min(o, c) and max(o, c) <= h) or int(row["volume"]) <= 0:
                raise ValueError(f"{path.name}: inconsistent bar for {row['symbol']}")
    print(f"IEX history valid: {len(files)} trading days.")
    return len(files)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--max-days", type=int, default=5)
    parser.add_argument("--budget-minutes", type=float, default=150)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    if args.check:
        check()
        return 0
    try:
        collect(args.max_days, args.budget_minutes * 60)
    except (OSError, ValueError) as error:
        print(f"::warning::IEX HIST listing unavailable: {type(error).__name__}: {str(error)[:160]}", flush=True)
        # Record who refused us (CDN/firewall vs IEX's own server) to diagnose access problems.
        response_headers = getattr(error, "headers", None)
        if response_headers is not None:
            wanted = ("server", "via", "cf-ray", "x-amz-cf-id", "x-cache", "x-iinfo", "akamai-grn", "content-type", "date")
            shown = {k: v for k, v in response_headers.items() if k.lower() in wanted}
            print(f"IEX response headers: {shown}", flush=True)
            try:
                body = error.read(300).decode("utf-8", "replace").replace("\n", " ")
                print(f"IEX response body starts: {body}", flush=True)
            except Exception:  # diagnostic only
                pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
