"""Pheme standalone reader API and scheduled publisher-feed collector.

Runs on Railway without Pheme's website hosting, serves only previously
collected data, and pushes metadata to Supabase through a secured Edge Function.
Publisher full text is never collected unless permissions explicitly allow it.
"""
import concurrent.futures
from datetime import date
import datetime
import importlib.util
import json
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from runpy import run_path

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = Path(os.environ.get("PHEME_CACHE_DIR", "/tmp/pheme-reader"))
CACHE_FILE = CACHE_DIR / "index.json"
FEED_FILE = CACHE_DIR / "publisher-feeds.json"
REFRESH_SECONDS = max(900, int(os.environ.get("PHEME_REFRESH_SECONDS", "1800")))
MAX_FEEDS = max(5, min(80, int(os.environ.get("PHEME_MAX_FEEDS", "48"))))
ALLOWED_ORIGIN = "https://pheme24.online"

STATE = {"status": "starting", "lastSuccess": None, "lastAttempt": None, "articleCount": 0, "error": None}
LOCK = threading.RLock()
ITEMS = {}

spec = importlib.util.spec_from_file_location("pheme_reader", ROOT / "scripts" / "build-publisher-reader.py")
READER = importlib.util.module_from_spec(spec)
spec.loader.exec_module(READER)

corroboration_spec = importlib.util.spec_from_file_location("pheme_corroboration", ROOT / "backend" / "corroboration.py")
CORROBORATION = importlib.util.module_from_spec(corroboration_spec)
corroboration_spec.loader.exec_module(CORROBORATION)

octal_spec = importlib.util.spec_from_file_location("pheme_octal", ROOT / "backend" / "octal_engine.py")
OCTAL = importlib.util.module_from_spec(octal_spec)
octal_spec.loader.exec_module(OCTAL)
fundamental_spec = importlib.util.spec_from_file_location('pheme_fundamentals', ROOT / 'backend' / 'fundamentals.py')
FUNDAMENTALS = importlib.util.module_from_spec(fundamental_spec)
fundamental_spec.loader.exec_module(FUNDAMENTALS)

primary_cost_spec = importlib.util.spec_from_file_location("pheme_primary_costs", ROOT / "backend" / "primary_costs.py")
PRIMARY_COSTS = importlib.util.module_from_spec(primary_cost_spec)
primary_cost_spec.loader.exec_module(PRIMARY_COSTS)

resource_graph_spec = importlib.util.spec_from_file_location("pheme_resource_graph", ROOT / "backend" / "resource_graph.py")
RESOURCE_GRAPH = importlib.util.module_from_spec(resource_graph_spec)
resource_graph_spec.loader.exec_module(RESOURCE_GRAPH)

resource_evidence_spec = importlib.util.spec_from_file_location("pheme_resource_evidence", ROOT / "backend" / "resource_evidence.py")
RESOURCE_EVIDENCE = importlib.util.module_from_spec(resource_evidence_spec)
resource_evidence_spec.loader.exec_module(RESOURCE_EVIDENCE)
news_spec = importlib.util.spec_from_file_location('pheme_octal_news', ROOT / 'backend' / 'octal_news.py')
OCTAL_NEWS = importlib.util.module_from_spec(news_spec)
news_spec.loader.exec_module(OCTAL_NEWS)
OCTAL_NEWS_SNAPSHOT = None
OCTAL_NEWS_ERROR = None

scenario_spec = importlib.util.spec_from_file_location("pheme_scenario", ROOT / "backend" / "resource_scenario.py")
SCENARIO = importlib.util.module_from_spec(scenario_spec)
scenario_spec.loader.exec_module(SCENARIO)

broker_spec = importlib.util.spec_from_file_location("pheme_trading212", ROOT / "backend" / "trading212.py")
BROKER = importlib.util.module_from_spec(broker_spec)
broker_spec.loader.exec_module(BROKER)

WIDGET_FILES = {
    "/trading212/widget": ("trading212-widget.html", "text/html; charset=utf-8"),
    "/trading212/widget.js": ("trading212-widget.js", "text/javascript; charset=utf-8"),
}
WIDGET_CSP = (
    "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; "
    "connect-src 'self'; form-action 'none'; base-uri 'none'; "
    "frame-ancestors 'self' https://pheme24.online"
)


def read_cached():
    global ITEMS
    try:
        data = json.loads(CACHE_FILE.read_text(encoding="utf-8"))
        if not isinstance(data.get("items"), dict):
            return
        with LOCK:
            ITEMS = data["items"]
            STATE["articleCount"] = len(ITEMS)
    except (OSError, ValueError):
        pass


def pick_feeds():
    """Cap collection cost and spread it across verified publisher outlets."""
    locations = json.loads((ROOT / "feeds" / "publisher-locations.json").read_text(encoding="utf-8"))
    configured = json.loads((ROOT / "feeds" / "feeds.json").read_text(encoding="utf-8"))
    selected, seen, per_publisher = [], set(), {}
    for feed in configured:
        name, url = feed.get("outlet", ""), feed.get("url", "")
        if name not in locations or not isinstance(url, str) or not url.startswith("https://"):
            continue
        if url in seen or per_publisher.get(name, 0) >= 2:
            continue
        selected.append((name, feed.get("topic", ""), url))
        seen.add(url)
        per_publisher[name] = per_publisher.get(name, 0) + 1
        if len(selected) >= MAX_FEEDS:
            break
    return selected


def collect_rss():
    collectors = run_path(str(ROOT / "scripts" / "collect-feeds.py"), run_name="pheme_reader_collect")
    collect = collectors["collect"]
    cutoff = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=7)
    grouped = {}
    succeeded = 0
    feeds = pick_feeds()
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        futures = {pool.submit(collect, feed, cutoff): feed[0] for feed in feeds}
        for future in concurrent.futures.as_completed(futures):
            name = futures[future]
            try:
                found = future.result()
                succeeded += 1
            except Exception as exc:
                print("Feed skipped:", name, type(exc).__name__, flush=True)
                continue
            items = grouped.setdefault(name, [])
            for a in found:
                if READER.canonical(a.get("url")):
                    items.append({
                        "url": a["url"],
                        "title": str(a.get("title", ""))[:320],
                        "summary": str(a.get("excerpt") or a.get("summary") or "")[:1200],
                        "published": a.get("published", ""),
                        "image": a.get("image", ""),
                    })
    if not succeeded:
        raise RuntimeError("No publisher feeds responded; retaining the last good cache")
    result = {"generatedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(), "publishers": {}}
    for name, rows in grouped.items():
        unique, dedup = [], set()
        for row in sorted(rows, key=lambda x: x["published"], reverse=True):
            key = READER.canonical(row["url"])
            if key and key not in dedup:
                dedup.add(key)
                unique.append(row)
            if len(unique) == 35:
                break
        result["publishers"][name] = {"articles": unique, "status": "ok"}
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    FEED_FILE.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    return succeeded


def publish_to_supabase(items):
    endpoint = os.environ.get("PHEME_SUPABASE_INGEST_URL", "")
    token = os.environ.get("PHEME_SUPABASE_INGEST_TOKEN", "")
    if not endpoint or not token:
        print("Supabase push not configured; serving local cache", flush=True)
        return
    rows = []
    for url, item in items.items():
        rows.append({
            "canonical_url": url, "publisher": str(item.get("publisher", ""))[:120],
            "title": str(item.get("title", ""))[:320],
            "summary": str(item.get("summary", ""))[:1200],
            "published_at": item.get("published") or None,
            "image_url": str(item.get("image", ""))[:1500],
            "status": item.get("status", "rss"),
            "editorial_context": str(item.get("context", ""))[:500],
        })
    total = 0
    for start in range(0, len(rows), 75):
        payload = json.dumps({"articles": rows[start:start + 75]}).encode("utf-8")
        req = urllib.request.Request(endpoint, data=payload, method="POST", headers={
            "Content-Type": "application/json",
            "x-pheme-ingest-token": token,
            "User-Agent": "PhemeReader/1.0",
        })
        try:
            with urllib.request.urlopen(req, timeout=20) as response:
                if response.status not in (200, 201):
                    raise RuntimeError("Supabase refused batch")
                response.read(1024)
                total += len(rows[start:start + 75])
        except (urllib.error.URLError, RuntimeError, TimeoutError) as exc:
            print("Supabase sync failed:", type(exc).__name__, str(exc)[:140], flush=True)
            break
    print("Supabase synced", total, "records", flush=True)


def refresh_octal(items):
    global OCTAL_NEWS_SNAPSHOT, OCTAL_NEWS_ERROR
    try:
        snapshot = OCTAL_NEWS.build(items, CORROBORATION, OCTAL, RESOURCE_EVIDENCE)
        with LOCK:
            OCTAL_NEWS_SNAPSHOT = snapshot
            OCTAL_NEWS_ERROR = None
    except Exception as exc:
        with LOCK:
            OCTAL_NEWS_ERROR = type(exc).__name__
        print("Octal news refresh failed:", type(exc).__name__, flush=True)


def refresh():
    global ITEMS
    with LOCK:
        STATE["status"] = "refreshing"
        STATE["lastAttempt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
        STATE["error"] = None
    try:
        sources = collect_rss()
        data = READER.build(FEED_FILE, CACHE_DIR)
        if not data["items"]:
            raise RuntimeError("Reader cache is empty")
        # Preserve older results across refreshes and upstream transient outages.
        with LOCK:
            updated = dict(ITEMS)
            updated.update(data["items"])
            ITEMS = updated
            STATE["articleCount"] = len(ITEMS)
            STATE["lastSuccess"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
            STATE["status"] = "ready"
        tmp = CACHE_DIR / "index.tmp"
        tmp.write_text(json.dumps({"items": updated}, ensure_ascii=False), encoding="utf-8")
        tmp.replace(CACHE_FILE)
        refresh_octal(updated)
        publish_to_supabase(updated)
        print("Reader refreshed:", sources, "feeds;", len(updated), "articles", flush=True)
    except Exception as exc:
        with LOCK:
            STATE["status"] = "degraded"
            STATE["error"] = type(exc).__name__ + ": " + str(exc)[:180]
        print("Reader refresh failure:", STATE["error"], flush=True)


def scheduler():
    while True:
        refresh()
        time.sleep(REFRESH_SECONDS)


class Handler(BaseHTTPRequestHandler):
    def respond(self, body, code=200, *, private=False):
        payload = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "public, max-age=60" if code == 200 and not private else "no-store")
        if not private:
            self.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
            self.send_header("Vary", "Origin")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_POST(self):
        path = urllib.parse.urlsplit(self.path).path
        handlers = {
            "/v1/trading212/orders/preview": BROKER.WIDGET.preview,
            "/v1/trading212/orders/confirm": BROKER.WIDGET.confirm,
        }
        if path not in handlers:
            return self.respond({"error": "not_found"}, 404, private=True)
        length = self.headers.get("Content-Length", "")
        if (not length.isascii() or not length.isdecimal() or len(length) > 4
                or not 0 < int(length) <= 2048
                or self.headers.get_content_type() != "application/json"
                or self.headers.get("Transfer-Encoding")):
            return self.respond({"error": "invalid_order"}, 400, private=True)
        self.connection.settimeout(5)
        try:
            data = json.loads(self.rfile.read(int(length)))
            if not isinstance(data, dict):
                raise ValueError("Expected JSON object")
        except (ValueError, RecursionError, TimeoutError):
            return self.respond({"error": "invalid_order"}, 400, private=True)
        status, payload = handlers[path](self.headers.get("Authorization"), data)
        return self.respond(payload, status, private=True)

    def do_GET(self):
        path = urllib.parse.urlsplit(self.path)
        query = urllib.parse.parse_qs(path.query)
        if path.path in WIDGET_FILES:
            filename, content_type = WIDGET_FILES[path.path]
            content = (ROOT / "backend" / filename).read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(content)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Security-Policy", WIDGET_CSP)
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(content)
            return
        if path.path == "/v1/trading212/orders":
            status, payload = BROKER.WIDGET.pending(self.headers.get("Authorization"))
            return self.respond(payload, status, private=True)
        if path.path == "/v1/trading212/account":
            status, payload = BROKER.WIDGET.account(self.headers.get("Authorization"))
            self.respond(payload, status, private=True)
            return
        if path.path == "/health":
            with LOCK:
                snapshot = dict(STATE)
            self.respond({"service": "pheme-reader", **snapshot})
            return
        if path.path == "/v1/article":
            url = (query.get("url") or [""])[0]
            key = READER.canonical(url)
            with LOCK:
                item = ITEMS.get(key)
            if not key or not item:
                self.respond({"error": "Article not in verified cache"}, 404)
            else:
                self.respond({"url": key, **item})
            return
        if path.path == "/v1/corroborate":
            url = (query.get("url") or [""])[0]
            key = READER.canonical(url)
            if not key:
                self.respond({"error": "Invalid article URL"}, 400)
                return
            with LOCK:
                snapshot = dict(ITEMS)
            if key not in snapshot:
                self.respond({"error": "Article not in verified cache"}, 404)
                return
            # Only use publisher-authored article previews, not Pheme's
            # contextual editorial summaries, as evidence.
            self.respond(CORROBORATION.corroborate(key, snapshot))
            return
        if path.path == "/v1/infer":
            url = (query.get("url") or [""])[0]
            key = READER.canonical(url)
            if not key:
                self.respond({"error": "Invalid article URL"}, 400)
                return
            with LOCK:
                snapshot = dict(ITEMS)
            if key not in snapshot:
                self.respond({"error": "Article not in verified cache"}, 404)
                return
            assessed = CORROBORATION.corroborate(key, snapshot)
            inference = OCTAL.infer_from_corroboration(assessed)
            symbol = (query.get("symbol") or [""])[0]
            if symbol:
                financials = {"symbol": symbol, "status": "unavailable", "execution": "disabled"}
                if symbol in FUNDAMENTALS.COMPANIES:
                    try:
                        request = urllib.request.Request("https://pheme24.online/api/fundamentals/v1/input.json",
                                                         headers={"User-Agent": "Pheme Octal Engine/1.0"})
                        with urllib.request.urlopen(request, timeout=5) as response:
                            feed = json.load(response)
                        financials = FUNDAMENTALS.context(feed, symbol, date.today().isoformat())
                    except (OSError, ValueError, TypeError, KeyError, AttributeError):
                        pass
                inference["financialContext"] = financials
            self.respond({
                "article": key, "engine": "PHEME-8",
                "model": "octal-normalized-multiplication-and-filtering-v2",
                "inference": inference,
            })
            return
        if path.path == "/v1/resource-scenario":
            source = (query.get("shock") or ["gas"])[0]
            try:
                delta = float((query.get("percent") or ["20"])[0])
                graph = SCENARIO.demo_graph(RESOURCE_GRAPH.EXAMPLE)
                self.respond(SCENARIO.simulate(graph, source, delta, RESOURCE_GRAPH.validate))
            except (ValueError, TypeError):
                self.respond({"error": "Invalid resource shock or percentage (-100 to 100)"}, 400)
            return
        if path.path == "/v1/octal-news":
            with LOCK:
                snapshot = OCTAL_NEWS_SNAPSHOT
                error = OCTAL_NEWS_ERROR
                last_success = STATE["lastSuccess"]
                reader_status = STATE["status"]
            if snapshot is None:
                return self.respond({"schema": OCTAL_NEWS.SCHEMA, "status": "unavailable",
                                     "execution": "disabled", "reason": "News analysis has not completed"}, 503)
            return self.respond({**snapshot, "readerLastSuccess": last_success, "readerStatus": reader_status,
                                 "analysisError": error, "status": "degraded" if error or reader_status == "degraded" else "available"})
        if path.path == "/v1/resource-evidence":
            node = (query.get("node") or [None])[0]
            if node is not None and (len(node) > 40 or node not in RESOURCE_EVIDENCE.LEXICON):
                self.respond({"error": "Unsupported resource node"}, 400)
                return
            with LOCK:
                snapshot = dict(ITEMS)
            result = RESOURCE_EVIDENCE.resource_evidence(snapshot, node=node)
            self.respond(result)
            return
        if path.path == "/v1/resource-graph":
            self.respond({
                "graph": RESOURCE_GRAPH.EXAMPLE,
                "schema": {"nodeTypes": list(RESOURCE_GRAPH.NODE_TYPES),
                           "relations": {name: [list(pair) for pair in pairs]
                                         for name, pairs in RESOURCE_GRAPH.RELATIONS.items()},
                           "units": list(RESOURCE_GRAPH.UNITS)},
                "validation": RESOURCE_GRAPH.validate(RESOURCE_GRAPH.EXAMPLE),
                "status": "illustrative-structure-only",
            })
            return
        if path.path == "/v1/primary-costs":
            industry = (query.get("industry") or [None])[0]
            try:
                self.respond(PRIMARY_COSTS.taxonomy(industry))
            except ValueError:
                self.respond({"error": "Unknown industry profile"}, 400)
            return
        if path.path == "/v1/articles":
            try:
                limit = max(1, min(100, int((query.get("limit") or ["30"])[0])))
            except (TypeError, ValueError):
                limit = 30
            with LOCK:
                articles = [{"url": key, **value} for key, value in list(ITEMS.items())[-limit:]]
            self.respond({"articles": articles, "count": len(articles)})
            return
        self.respond({"error": "Not found"}, 404)

    def log_message(self, format, *args):
        if not self.path.startswith("/health"):
            print("HTTP:", format % args, flush=True)


def main():
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    read_cached()
    if ITEMS:
        refresh_octal(dict(ITEMS))
    port = int(os.environ.get("PORT", "8080"))
    threading.Thread(target=scheduler, name="feed-collector", daemon=True).start()
    server = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    print("Pheme reader API listening on", port, flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
