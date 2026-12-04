import datetime as dt
import importlib.util
import pathlib
import unittest
spec=importlib.util.spec_from_file_location("derived",pathlib.Path(__file__).with_name("collect-derived-markets.py"))
mod=importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

class DerivedMarketsTest(unittest.TestCase):
    def test_rejects_wrong_symbol_and_incomplete_day(self):
        today=dt.date(2026,12,4)
        rows=[{"symbol":"NVDA","timestamp":"2026-12-03T14:30:00Z","close":180},
              {"symbol":"NVDA","timestamp":"2026-12-04T14:30:00Z","close":190},
              {"symbol":"MSFT","timestamp":"2026-12-03T14:30:00Z","close":999}]
        self.assertEqual(mod.clean(rows,"NVDA",today),[(dt.date(2026,12,3),180.0)])
    def test_derived_and_no_raw_bars(self):
        points=[(dt.date(2026,1,1)+dt.timedelta(days=i),100+i) for i in range(270)]
        row=mod.derive(points)
        self.assertEqual(row["rsi14"],100)
        self.assertIsNotNone(row["distanceFromSMA"]["200"])
        self.assertIsNotNone(row["returns"]["1Y"])
        self.assertNotIn("history",row)
        self.assertTrue(all(set(w)=={"date","meanUSD"} for w in row["weeklyAverage"]))
        self.assertLess(len(row["weeklyAverage"]),len(points)/3)
    def test_flat_and_short(self):
        points=[(dt.date(2026,1,1)+dt.timedelta(days=i),100) for i in range(21)]
        row=mod.derive(points)
        self.assertEqual(row["rsi14"],50)
        self.assertIsNone(row["distanceFromSMA"]["200"])
        self.assertIsNone(row["returns"]["1Y"])
        with self.assertRaises(ValueError):
            mod.derive(points[:10])
