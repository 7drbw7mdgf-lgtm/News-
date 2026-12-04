import datetime as dt
import gzip
import importlib.util
import io
import json
import struct
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("iex", Path(__file__).with_name("collect-iex-history.py"))
iex = importlib.util.module_from_spec(spec)
spec.loader.exec_module(iex)

DAY = dt.date(2026, 12, 3)
NY = iex.NEW_YORK


def ns(hour, minute, second=0, day=DAY):
    return int(dt.datetime.combine(day, dt.time(hour, minute, second), NY).timestamp()) * 1_000_000_000


def sym(s):
    return s.encode().ljust(8, b" ")


def trade(symbol, ts, price, size, trade_id, flags=0, kind=0x54, legacy=False):
    body = struct.pack("<BBq8sIqq", kind, flags, ts, sym(symbol), size, round(price * 10000), trade_id)
    if legacy:
        body += b"\0\0\0\0"  # TOPS 1.5 reserved bytes
    return struct.pack("<H", len(body)) + body


def quote(symbol, ts, bid, ask):
    body = struct.pack("<BBq8sIqqI", 0x51, 0, ts, sym(symbol), 100, round(bid * 10000), round(ask * 10000), 200)
    return struct.pack("<H", len(body)) + body


def pcap(messages, per_packet=3):
    out = io.BytesIO()
    out.write(struct.pack("<IHHiIII", 0xa1b2c3d4, 2, 4, 0, 0, 65535, 1))
    for i in range(0, len(messages), per_packet):
        payload = b"".join(messages[i:i + per_packet])
        tp = struct.pack("<BxHIIHHqqq", 1, 0x8003, 1, 1, len(payload), len(messages[i:i + per_packet]), 0, i, ns(9, 30))
        frame = b"\x00" * 14 + b"\x45" + b"\x00" * 19 + b"\x00" * 8 + tp + payload
        out.write(struct.pack("<IIII", 1, 0, len(frame), len(frame)) + frame)
    return out.getvalue()


def chunked(data, size):
    return [data[i:i + size] for i in range(0, len(data), size)]


MESSAGES = [
    quote("AAPL", ns(9, 29), 229.0, 229.1),
    trade("AAPL", ns(8, 0), 228.0, 100, 1, flags=iex.EXTENDED_HOURS),     # pre-market: ignored
    trade("AAPL", ns(9, 30, 1), 229.05, 200, 2),                          # open
    quote("MSFT", ns(9, 30, 2), 410.0, 410.2),
    trade("AAPL", ns(10, 0), 231.50, 10, 3, flags=iex.ODD_LOT),           # odd lot: volume only
    trade("AAPL", ns(11, 0), 230.75, 300, 4),
    trade("AAPL", ns(12, 0), 226.00, 100, 5),
    trade("AAPL", ns(12, 0, 1), 900.00, 100, 99),                          # broken below
    trade("MSFT", ns(10, 0), 411.00, 50, 6, flags=iex.ODD_LOT),           # MSFT: odd lots only
    trade("MSFT", ns(15, 0), 412.50, 20, 7, flags=iex.ODD_LOT),
    trade("AAPL", ns(15, 59, 59), 228.40, 500, 8, flags=0x80),            # ISO, still regular
    trade("AAPL", ns(16, 30), 240.00, 100, 9, flags=iex.EXTENDED_HOURS),  # after hours: ignored
    trade("AAPL", ns(12, 0, 1), 900.00, 100, 99, kind=0x42),               # trade break
    trade("TSLA", ns(10, 0), 350.0, 100, 10, legacy=True),                # TOPS 1.5 length
    trade("NVDA", ns(10, 0, day=DAY + dt.timedelta(days=1)), 1.0, 1, 11), # another day: ignored
]


class ScanTest(unittest.TestCase):
    def expect(self, result):
        aapl = result["AAPL"]
        self.assertEqual((aapl["open"], aapl["high"], aapl["low"], aapl["close"]), (229.05, 230.75, 226.0, 228.4))
        self.assertEqual(aapl["volume"], 200 + 10 + 300 + 100 + 500)
        self.assertEqual(aapl["trades"], 5)
        msft = result["MSFT"]
        self.assertEqual((msft["open"], msft["close"], msft["volume"]), (411.0, 412.5, 70))
        self.assertEqual(result["TSLA"]["close"], 350.0)
        self.assertNotIn("NVDA", result)

    def test_daily_summary_rules(self):
        self.expect(iex.scan([pcap(MESSAGES)], DAY))

    def test_messages_split_across_every_chunk_boundary(self):
        data = pcap(MESSAGES)
        for size in (1, 7, 41, 64, 333, 4096):
            with self.subTest(size=size):
                self.expect(iex.scan(chunked(data, size), DAY))

    def test_stream_gzip_and_write_read_roundtrip(self):
        data = gzip.compress(pcap(MESSAGES))

        class Response(io.BytesIO):
            def __enter__(self):
                return self
            def __exit__(self, *a):
                return False

        stats = {}
        result = iex.scan(iex.stream_gzip("https://x/y.pcap.gz", opener=lambda req, timeout: Response(data), stats=stats), DAY)
        self.expect(result)
        self.assertEqual(stats["compressed"], len(data))
        with tempfile.TemporaryDirectory() as folder:
            path = iex.write_day(DAY, result, Path(folder))
            again = iex.write_day(DAY, result, Path(folder)).read_bytes()
            self.assertEqual(path.read_bytes(), again, "identical content must give identical bytes")
            rows = iex.read_day(path)
            self.assertEqual([r["symbol"] for r in rows], ["AAPL", "MSFT", "TSLA"])
            self.assertEqual(rows[0]["close"], "228.4000")

    def test_listing_picks_newest_tops_version(self):
        listing = {
            "20261203": [
                {"link": "https://example/a_TOPS1.5.pcap.gz", "feed": "TOPS", "version": "1.5", "size": "10"},
                {"link": "https://example/a_TOPS1.6.pcap.gz", "feed": "TOPS", "version": "1.6", "size": "12"},
                {"link": "https://example/a_DEEP1.0.pcap.gz", "feed": "DEEP", "version": "1.0", "size": "99"},
            ],
            "bad": [{}],
        }
        chosen = iex.tops_entries(listing)
        self.assertEqual(list(chosen), [DAY])
        self.assertTrue(chosen[DAY]["link"].endswith("TOPS1.6.pcap.gz"))

    def test_trading_window_follows_new_york_daylight_saving(self):
        lo, hi = iex.trading_window_ns(dt.date(2026, 7, 1))
        self.assertEqual((hi - lo) // 3_600_000_000_000, 24)
        self.assertEqual(dt.datetime.fromtimestamp(lo / 1e9, dt.timezone.utc).hour, 4)  # EDT midnight = 04:00 UTC


if __name__ == "__main__":
    unittest.main()


spec2 = importlib.util.spec_from_file_location("iexsite", Path(__file__).with_name("build-iex-site.py"))
site = importlib.util.module_from_spec(spec2)
spec2.loader.exec_module(site)


class BuildSiteTest(unittest.TestCase):
    def make_days(self, folder, closes):
        start = dt.date(2026, 1, 5)
        for i, close in enumerate(closes):
            summary = {"AAPL": {"open": close, "high": close + 1, "low": close - 1, "close": close, "volume": 1000, "trades": 50}}
            for j in range(100):
                summary[f"Z{j:03d}"] = {"open": 10, "high": 11, "low": 9, "close": 10, "volume": 5, "trades": 1}
            iex.write_day(start + dt.timedelta(days=i), summary, folder)

    def test_shards_index_and_hash_match(self):
        with tempfile.TemporaryDirectory() as a, tempfile.TemporaryDirectory() as b:
            self.make_days(Path(a), [100 + i for i in range(30)])
            meta, count = site.build(Path(b), Path(a), {"AAPL": "NASDAQ:AAPL", "MISSING": "NYSE:MISSING"})
            self.assertEqual(count, 1)
            index = json.loads((Path(b) / "index.json").read_text())
            self.assertEqual(index["symbols"]["AAPL"]["close"], 129)
            self.assertAlmostEqual(index["symbols"]["AAPL"]["returns"]["1D"], round((129 / 128 - 1) * 100, 2))
            self.assertIn("Data provided for free by IEX", index["attribution"])
            shard = json.loads((Path(b) / f"shard-{site.shard_of('AAPL'):03d}.json").read_text())
            self.assertEqual(len(shard["symbols"]["AAPL"]["bars"]), 30)
            self.assertEqual(len(list(Path(b).glob("shard-*.json"))), site.SHARDS)
        # Published FNV-1a 32-bit test vectors; the browser uses the same function.
        self.assertEqual(site.fnv1a32(""), 0x811C9DC5)
        self.assertEqual(site.fnv1a32("a"), 0xE40C292C)
        self.assertEqual(site.fnv1a32("foobar"), 0xBF9CF968)

    def test_possible_split_limits_returns(self):
        with tempfile.TemporaryDirectory() as a, tempfile.TemporaryDirectory() as b:
            self.make_days(Path(a), [1000] * 10 + [100] * 10)  # 10-for-1
            site.build(Path(b), Path(a), {"AAPL": "NASDAQ:AAPL"})
            shard = json.loads((Path(b) / f"shard-{site.shard_of('AAPL'):03d}.json").read_text())
            self.assertEqual(shard["symbols"]["AAPL"]["possibleSplits"], ["2026-01-15"])
            index = json.loads((Path(b) / "index.json").read_text())
            self.assertEqual(index["symbols"]["AAPL"]["returns"]["1W"], 0.0, "returns must not span the split")

    def test_universe_reads_the_real_directory(self):
        symbols = site.universe()
        self.assertGreater(len(symbols), 5000)
        self.assertEqual(symbols.get("AAPL"), "NASDAQ:AAPL")
        self.assertEqual(symbols.get("BRK.B"), "NYSE:BRK.B", "share classes use IEX's dot form")
        self.assertTrue(all(tv.split(":")[0] in site.US_EXCHANGES for tv in symbols.values()))

    def test_ordinary_big_moves_are_not_splits(self):
        self.assertFalse(site.possible_split(100, 62))   # -38%: not a split ratio
        self.assertTrue(site.possible_split(100, 50.5))   # ~2-for-1
        self.assertFalse(site.possible_split(100, 120))

