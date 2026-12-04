import unittest
from datetime import date
from backend.fundamentals import normalize, context, SCHEMA

class FundamentalsTest(unittest.TestCase):
    def test_filing_dates_and_periods(self):
        def fact(value, start, end, filed, accn):
            return dict(val=value, start=start, end=end, filed=filed, accn=accn, form="10-K")
        rows = [fact(100, "2023-01-01", "2023-12-31", "2024-02-01", "1"),
                fact(120, "2024-01-01", "2024-12-31", "2025-02-01", "2"),
                fact(130, "2024-01-01", "2024-12-31", "2026-02-01", "3"),
                fact(999, "2024-10-01", "2024-12-31", "2025-02-01", "4")]
        payload = {"cik": 320193, "entityName": "Test", "facts": {"us-gaap": {
            "Revenues": {"units": {"USD": rows}},
            "NetIncomeLoss": {"units": {"USD": [fact(30, "2024-01-01", "2024-12-31", "2025-02-01", "2")]}}
        }}}
        symbol = "NASDAQ:AAPL"
        issuer = normalize(payload, symbol, 320193, date(2026, 12, 4))
        feed = {"schema": SCHEMA, "companies": {symbol: issuer}}
        early = context(feed, symbol, "2025-01-31")
        self.assertEqual(early["metrics"]["revenue"]["value"], 100)
        current = context(feed, symbol, "2025-02-01")
        self.assertEqual(current["metrics"]["revenue"]["value"], 120)
        self.assertEqual(current["derived"]["revenueGrowthPct"], 20)
        self.assertEqual(current["derived"]["netMarginPct"], 25)
        self.assertIsNone(current["derived"]["freeCashFlowUSD"])
        self.assertEqual(context(feed, symbol, "2026-03-01")["metrics"]["revenue"]["value"], 130)
        self.assertEqual(context(feed, "LSE:AAPL", "2026-03-01")["status"], "unavailable")
        self.assertEqual(current["execution"], "disabled")
        with self.assertRaises(ValueError):
            normalize(payload, "NASDAQ:MSFT", 789019, date(2026, 12, 4))

if __name__ == "__main__":
    unittest.main()
