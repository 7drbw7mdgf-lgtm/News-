import datetime as dt
import unittest
from backend import corroboration, octal_engine, resource_evidence, octal_news

NOW = dt.datetime(2026, 11, 23, 10, tzinfo=dt.timezone.utc)
def article(publisher, title, published="2026-11-23T09:00:00+00:00", status="rss"):
    return {"publisher": publisher, "title": title, "published": published, "status": status, "summary": ""}

class OctalNewsTests(unittest.TestCase):
    def test_automatic_claims_and_source_dedup(self):
        items = {"https://a.example/1": article("A", "Bank of England cuts interest rates"),
                 "https://b.example/2": article("B", "BoE reduces interest rates today"),
                 "https://c.example/3": article("C", "Bank of England lowers interest rates"),
                 "https://d.example/4": article("D", "Bank of England cuts interest rates", "2026-11-01T09:00:00+00:00"),
                 "https://e.example/5": article("E", "Bank of England raises interest rates", status="edition-reference")}
        data = octal_news.build(items, corroboration, octal_engine, resource_evidence, NOW)
        self.assertEqual(data["articleCount"], 3)
        self.assertEqual(data["evaluatedArticleCount"], 1)
        self.assertEqual(data["inferences"][0]["inference"]["octalResult"], 5)
        self.assertEqual(data["inferences"][0]["inference"]["execution"], "disabled")
        self.assertEqual(data["execution"], "disabled")

    def test_explicit_links_only_no_demo_or_coefficients(self):
        items = {"https://a.example/1": article("A", "Natural gas drives electricity prices higher"),
                 "https://b.example/2": article("B", "Natural gas drives electricity prices higher"),
                 "https://c.example/3": article("C", "Natural gas could drive electricity prices higher"),
                 "https://d.example/4": article("D", "Copper and electricity prices rise")}
        data = octal_news.build(items, corroboration, octal_engine, resource_evidence, NOW)
        self.assertEqual(len(data["links"]), 1)
        link = data["links"][0]
        self.assertEqual((link["source"], link["target"]), ("gas", "power"))
        self.assertEqual(link["publisherCount"], 1)
        self.assertIsNone(link["passThrough"])
        self.assertEqual(data["scenario"]["status"], "unavailable")
        self.assertEqual(data["resources"]["gas"]["status"], "unverified")
        self.assertEqual(octal_news.build({}, corroboration, octal_engine, resource_evidence, NOW)["links"], [])

if __name__ == "__main__":
    unittest.main()
