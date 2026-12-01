"""Audit candidate homepages for the directory. Run separately from the hourly RSS collector."""
import argparse
import concurrent.futures
import datetime
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from runpy import run_path
import urllib.request
from urllib.error import HTTPError
from urllib.parse import urlsplit

from publisher_catalog import load_catalog, public_feed_url, read_json, site_host

ROOT = Path(__file__).resolve().parents[1]
FEEDS = ROOT / "feeds"
OUTPUT = FEEDS / "publisher-links.json"
OFFICIAL = {
    "BBC News": "https://www.bbc.co.uk/news",
    "ITV News": "https://www.itv.com/news",
    "Caixin Global": "https://www.caixinglobal.com/",
    "Kathmandu Post": "https://kathmandupost.com/",
    "Sixth Tone": "https://www.sixthtone.com/",
}
GENERIC = set("the news daily world media press latest times online breaking post english newspaper articles network home radio today sports live weekly reviews science national journal politics".split())


class PageIdentity(HTMLParser):
    def __init__(self):
        super().__init__()
        self.in_title = False
        self.labels = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "title":
            self.in_title = True
        if tag == "meta" and attrs.get("property", "").lower() in {"og:site_name", "og:title"}:
            self.labels.append(attrs.get("content") or "")

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False

    def handle_data(self, data):
        if self.in_title:
            self.labels.append(data)


def normalized(text):
    return re.findall(r"[^\W_]+", text.casefold(), re.UNICODE)


def website_check(name, url):
    if not url or not public_feed_url(url):
        return "unconfirmed", ""
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; PhemeDirectory/1.0)"})
        with urllib.request.urlopen(req, timeout=9) as response:
            final = response.geturl()
            if not public_feed_url(final) or not final.startswith("https://"):
                return "unconfirmed", ""
            if response.headers.get_content_type() not in {"text/html", "application/xhtml+xml"}:
                return "unconfirmed", ""
            page = PageIdentity()
            page.feed(response.read(180000).decode("utf-8", "replace"))
        title = " ".join(page.labels).casefold()
        if re.search(r"domain (?:is )?for sale|buy this domain|domain parking|parked domain|account suspended|page not found", title):
            return "unreachable", ""
        if re.search(r"access denied|checking your browser|just a moment|robot check", title):
            return "unconfirmed", ""
        brand = normalized(name.split("(")[0])
        fragment = set(brand) - GENERIC
        identity = " ".join(normalized(title))
        same_host = site_host(url) == site_host(final)
        if same_host and brand and (" ".join(brand) in identity or (fragment and fragment.issubset(identity.split()))):
            return "matched", final
        return "unconfirmed", ""
    except HTTPError as exc:
        return ("unreachable" if exc.code in {404, 410} else "unconfirmed"), ""
    except Exception:
        return "unconfirmed", ""


def apply_link_audit(name, entry, audit):
    if entry.get("closureSource"):
        return {"website": "", "websiteStatus": "closed", "websiteCheckedAt": None}
    if entry.get("community"):
        return {"website": entry["community"], "websiteStatus": "community", "websiteCheckedAt": None}
    candidate = OFFICIAL.get(name) or entry["website"]
    record = audit["publishers"].get(name, {})
    matches = candidate and record.get("candidate") == candidate
    status = record.get("status", "unconfirmed") if matches else "unconfirmed"
    url = record.get("url") if matches and status == "matched" else ""
    if not url and status != "unreachable":
        if name in OFFICIAL or (entry.get("listedDomain") and site_host(candidate) == entry["listedDomain"]):
            status, url = "listed", candidate
    return {"website": url or "", "websiteStatus": status, "websiteCheckedAt": audit["checkedAt"] if matches else None}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--if-due", action="store_true", help="Reuse the most recent website checks for up to 30 days.")
    args = parser.parse_args()
    today = datetime.datetime.now(datetime.timezone.utc).date()
    if args.if_due and OUTPUT.exists():
        age = today - datetime.date.fromisoformat(read_json(OUTPUT)["checkedAt"])
        if 0 <= age.days < 30:
            return
    active = run_path(str(ROOT / "scripts" / "collect-feeds.py"))["FEEDS"]
    catalog, _ = load_catalog(FEEDS, active, read_json(FEEDS / "publisher-locations.json"))
    checked_at = today.isoformat()
    records = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=32) as executor:
        requests = {}
        for name, entry in catalog.items():
            url = OFFICIAL.get(name) or entry["website"]
            requests[executor.submit(website_check, name, url)] = (name, url)
        for done in concurrent.futures.as_completed(requests):
            name, candidate = requests[done]
            status, url = done.result()
            records[name] = {"candidate": candidate, "status": status}
            if url:
                records[name]["url"] = url
    OUTPUT.write_text(json.dumps({"checkedAt": checked_at, "publishers": dict(sorted(records.items()))},
                                 ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
