"""Regression checks for the server-side publisher reader policy and parsing."""
import datetime
import importlib.util
import io
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path
from runpy import run_path
from unittest.mock import patch

from publisher_catalog import load_catalog, public_feed_url, read_json, validate_point
from publisher_links import apply_link_audit

MODULE = Path(__file__).resolve().parent / "build-publisher-reader.py"
spec = importlib.util.spec_from_file_location("pheme_publisher_reader", MODULE)
reader = importlib.util.module_from_spec(spec)
spec.loader.exec_module(reader)
collector = run_path(str(MODULE.with_name("collect-feeds.py")))


class PublisherReaderTests(unittest.TestCase):
    def test_canonical_ignores_rss_tracking_parameters(self):
        expected = "https://www.bbc.co.uk/news/articles/cm4g10p2r0g9o"
        self.assertEqual(
            reader.canonical(expected + "?at_medium=RSS&at_campaign=rss"),
            expected,
        )

    def test_no_http_or_private_hosts_in_canonical_urls(self):
        self.assertEqual(reader.canonical("http://www.bbc.co.uk/news/a"), "")
        self.assertEqual(reader.canonical("https://name:pass@www.bbc.co.uk/news/a"), "")
        self.assertEqual(reader.canonical("https://www.bbc.co.uk:8443/news/a"), "")

    def test_unconfirmed_republication_has_no_extraction(self):
        # Permissions file ships empty: no source is assumed authorised.
        self.assertIsInstance(reader.authorised_rules(), dict)
        self.assertNotIn("BBC News", reader.authorised_rules())

    def test_reader_excludes_navigation_and_script(self):
        doc = ('<html><nav>Long navigation links that should never appear in content</nav>'
               '<article><h1>A news headline</h1>'
               '<p>This is a sufficiently long example paragraph of journalistic '
               'body content intended for the user to read in the native story view.</p>'
               '<script>secret embedded application logic should never be included</script>'
               '</article></html>')
        parser = reader.BasicArticleParser()
        parser.feed(doc)
        self.assertEqual(len(parser.paragraphs), 1)
        self.assertIn("sufficiently long", parser.paragraphs[0])
        self.assertNotIn("navigation", " ".join(parser.paragraphs))
        self.assertNotIn("script", " ".join(parser.paragraphs))


    def test_archive_links_are_recovered_without_relabeling_editorial_headlines(self):
        references = reader.edition_references()
        self.assertGreater(len(references), 0)
        self.assertTrue(any(item["status"] == "edition-reference" for item in references))
        self.assertTrue(all("publisher" in item and "context" in item for item in references))
        # A story-level headline is not necessarily the publisher's headline.
        self.assertTrue(all(
            item.get("title") != item.get("editorialHeadline")
            for item in references if not item.get("title")
        ))

    def test_public_metadata_parser_does_not_return_body_text(self):
        parser = reader.ArticleMetadataParser()
        parser.feed('<html><head><meta property="og:title" content="Publisher headline">'
                    '<meta name="description" content="Publisher description"></head>'
                    '<body><article>Do not republish full article body.</article></body></html>')
        self.assertEqual(parser.fields["og:title"], "Publisher headline")
        self.assertEqual(parser.fields["description"], "Publisher description")
        self.assertNotIn("full article", str(parser.fields))

    def test_feed_preview_keeps_description_paragraphs_and_author(self):
        rss = ET.fromstring(
            '<item xmlns:content="http://purl.org/rss/1.0/modules/content/">'
            '<author>editor@example.org (Example Writer)</author>'
            '<description><![CDATA[<p>First paragraph.</p><script>Ignored</script>'
            '<p>Second paragraph.</p>]]></description>'
            '<content:encoded>Article body outside the description.</content:encoded></item>'
        )
        self.assertEqual(collector["reader_preview"](rss), "First paragraph.\n\nSecond paragraph.")
        self.assertEqual(collector["article_byline"](rss), "Example Writer")


FEEDS = MODULE.parents[1] / "feeds"


class PublisherCatalogTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog, _ = load_catalog(
            FEEDS, collector["FEEDS"], read_json(FEEDS / "publisher-locations.json"),
        )

    def test_every_candidate_has_a_public_listing(self):
        for file in ("candidates.json", "candidates-mbfc.json"):
            for row in read_json(FEEDS / file):
                with self.subTest(feed=row["url"]):
                    name = row["name"]
                    if name in {"Android", "Nature"} and "reddit.com/r/" in row["url"]:
                        name = "r/" + row["url"].split("/r/")[1].split("/")[0]
                    listing = self.catalog[name]
                    self.assertIn(row["topic"], listing["topics"])
                    self.assertIn(row["url"], listing["feedUrls"])

    def test_nepal_and_china_publishers_are_listed_with_feed_links(self):
        self.assertEqual(self.catalog["Kathmandu Post"]["country"], "Nepal")
        self.assertIn("https://kathmandupost.com/rss", self.catalog["Kathmandu Post"]["feedUrls"])
        self.assertIn("https://www.scmp.com/rss/4/feed", self.catalog["South China Morning Post"]["feedUrls"])
        self.assertEqual(self.catalog["South China Morning Post"]["country"], "Hong Kong")
        self.assertEqual(self.catalog["Caixin Global"]["country"], "China")
        self.assertEqual(self.catalog["Caixin Global"]["website"], "https://www.caixinglobal.com/")

    def test_every_listing_has_a_source_and_an_explicit_map_status(self):
        points = read_json(FEEDS / "publisher-country-points.json")["points"]
        audit = read_json(FEEDS / "publisher-links.json")
        for name, listing in self.catalog.items():
            with self.subTest(publisher=name):
                self.assertTrue(public_feed_url(listing["catalogSource"]))
                if listing["country"]:
                    validate_point(name, points[listing["country"]])
                else:
                    self.assertIsNone(listing["place"])
                    self.assertEqual(listing["locationBasis"], "Country unverified")
                checked = apply_link_audit(name, listing, audit)
                if checked["website"]:
                    self.assertTrue(public_feed_url(checked["website"]))
        self.assertEqual(self.catalog["Sixth Tone"]["place"]["city"], "Shanghai")
        self.assertEqual(self.catalog["World News"]["community"], "https://www.reddit.com/r/worldnews/")
        self.assertEqual(apply_link_audit("Apple Daily", self.catalog["Apple Daily"], audit)["website"], "")
        self.assertEqual(apply_link_audit("Example", {"website": "https://example.com"}, audit)["website"], "")

    def test_non_feed_xml_cannot_confirm_a_publisher_feed(self):
        with patch("urllib.request.urlopen", return_value=io.BytesIO(b"<error>unknown feed</error>")):
            with self.assertRaises(ValueError):
                collector["collect"](("Example", "world", "https://example.com/rss"),
                                     datetime.datetime.now(datetime.timezone.utc), include_undated=True)

    def test_undated_items_are_for_the_publisher_directory(self):
        feed = ("Example", "world", "https://example.com/rss")
        cutoff = datetime.datetime(2026, 11, 30, tzinfo=datetime.timezone.utc)
        rss = b"""<rss><channel><item><title>No timestamp</title>
            <link>https://example.com/story</link></item></channel></rss>"""
        with patch("urllib.request.urlopen", side_effect=lambda *args, **kwargs: io.BytesIO(rss)):
            self.assertEqual(collector["collect"](feed, cutoff), [])
            articles = collector["collect"](feed, cutoff, include_undated=True)
        self.assertEqual(len(articles), 1)
        self.assertEqual(articles[0]["published"], "")



if __name__ == "__main__":
    unittest.main()
