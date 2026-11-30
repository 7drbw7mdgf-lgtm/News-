"""Publish recent headlines for all configured Pheme outlets.

Keep the shared feed for mapped publishers and publish a compact directory
with separately loaded article bundles for the rest.
"""
import concurrent.futures
import datetime
import hashlib
import json
import re
from pathlib import Path
from runpy import run_path
from urllib.error import HTTPError, URLError

from publisher_catalog import load_catalog

ROOT = Path(__file__).resolve().parent.parent
_feed_module = run_path(str(ROOT / 'scripts' / 'collect-feeds.py'), run_name='pheme_feed_library')
FEEDS, collect = _feed_module['FEEDS'], _feed_module['collect']
OUTPUT = ROOT / "assets" / "publisher-feeds.json"
DIRECTORY = ROOT / "assets" / "publisher-directory"
LOCATIONS = json.loads((ROOT / "feeds" / "publisher-locations.json").read_text(encoding="utf-8"))
RSS_BACKUP = ROOT / "feeds" / "publisher-rss-backup.json"

MAX_ITEMS = 35
SHARD_COUNT = 32


def write_json(path, payload):
    path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def write_directory(publishers, catalog, generated_at):
    DIRECTORY.mkdir(parents=True, exist_ok=True)
    index = {}
    shards = {}
    for name, entry in sorted(publishers.items(), key=lambda item: item[0].casefold()):
        articles = entry["articles"]
        listing = {key: entry[key] for key in ("status", "updatedAt", "feedCount")}
        listing.update(catalog[name], articleCount=len(articles))
        if name not in LOCATIONS and articles:
            shard = hashlib.sha256(name.encode("utf-8")).digest()[0] % SHARD_COUNT
            shards.setdefault(shard, {})[name] = articles
            listing["shard"] = shard
        index[name] = listing
    for shard, data in shards.items():
        write_json(DIRECTORY / f"{shard}.json", data)
    write_json(DIRECTORY / "index.json", {"generatedAt": generated_at, "publishers": index})


def fetch_publisher_feed(feed, cutoff):
    try:
        return collect(feed, cutoff, include_undated=True)
    except HTTPError as error:
        if error.code not in {408, 502, 503, 504}:
            raise
    except (ConnectionError, TimeoutError, URLError):
        pass
    return collect(feed, cutoff, include_undated=True)


def main():
    now = datetime.datetime.now(datetime.timezone.utc)
    cutoff = now - datetime.timedelta(days=7)
    previous = json.loads(RSS_BACKUP.read_text(encoding="utf-8"))
    if OUTPUT.exists():
        try:
            cached = json.loads(OUTPUT.read_text(encoding="utf-8")).get("publishers", {})
            previous.update({name: feed for name, feed in cached.items() if feed.get("articles")})
        except (ValueError, OSError):
            pass
    catalog, feed_requests = load_catalog(ROOT / "feeds", FEEDS, LOCATIONS)
    entries = {name: [] for name in catalog}
    successes = dict.fromkeys(catalog, 0)

    with concurrent.futures.ThreadPoolExecutor(max_workers=48) as pool:
        futures = {pool.submit(fetch_publisher_feed, feed, cutoff): feed for feed in feed_requests}
        for future in concurrent.futures.as_completed(futures):
            name, _, _ = futures[future]
            try:
                records = future.result()
            except Exception:
                continue
            successes[name] += 1
            for record in records:
                title = re.sub(r"\s+", " ", record.get("title", "")).strip()
                link = record.get("url", "")
                if not title or not link.startswith("https://"):
                    continue
                summary = record.get("summary", "")
                if name in LOCATIONS:
                    summary = record.get("excerpt") or summary
                published = record.get("published", "")
                if not published and name == "Kathmandu Post":
                    date = re.match(r"https://(?:www\.)?kathmandupost\.com/[^/]+/(\d{4})/(\d{2})/(\d{2})/", link)
                    if date:
                        try:
                            published = datetime.date(*map(int, date.groups())).isoformat()
                        except ValueError:
                            pass
                if published and published[:10] < cutoff.date().isoformat():
                    continue
                article = {
                    "title": title[:320],
                    "summary": summary,
                    "url": link,
                    "published": published,
                    "topic": record.get("topic", ""),
                    "image": record.get("image", ""),
                }
                for field in ("readerPreview", "byline"):
                    value = record.get(field)
                    if value and value != summary:
                        article[field] = value
                entries[name].append(article)

    publishers = {}
    generated_at = now.isoformat()
    for name in catalog:
        seen = set()
        unique = []
        for item in sorted(entries[name], key=lambda x: x["published"], reverse=True):
            key = item["url"].split("#")[0].split("?")[0].rstrip("/")
            if key in seen:
                continue
            seen.add(key)
            unique.append(item)
            if len(unique) >= MAX_ITEMS:
                break
        old = previous.get(name, {})
        if successes[name] == 0 and old.get("articles"):
            publishers[name] = {
                "articles": old["articles"], "updatedAt": old.get("updatedAt"),
                "status": "stale", "feedCount": 0,
            }
        else:
            publishers[name] = {
                "articles": unique,
                "updatedAt": generated_at if successes[name] else None,
                "status": "ok" if successes[name] else "unavailable",
                "feedCount": successes[name],
            }
    shared = {name: dict(publishers[name], location=location) for name, location in LOCATIONS.items()}
    write_json(OUTPUT, {"generatedAt": generated_at, "cadenceMinutes": 60, "publishers": shared})
    write_directory(publishers, catalog, generated_at)
    print("Publisher feed: {} sources, {} configured RSS feeds, {} responding, {} articles".format(
        len(publishers), len(feed_requests), sum(successes.values()),
        sum(len(p["articles"]) for p in publishers.values()),
    ))


if __name__ == "__main__":
    main()
