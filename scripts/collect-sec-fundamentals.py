"""Collect public SEC filings server-side; no data-vendor API key."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import sys
import time
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.fundamentals import COMPANIES, SCHEMA, normalize, context

AGENT = os.getenv("PHEME_SEC_USER_AGENT") or "Pheme financial research/1.0 (https://github.com/7drbw7mdgf-lgtm/News-)"

def get_json(url):
    request = Request(url, headers={"User-Agent": AGENT, "Accept": "application/json"})
    with urlopen(request, timeout=20) as response:
        return json.load(response)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    now = datetime.now(timezone.utc)
    feed = {"schema": SCHEMA, "generatedAt": now.isoformat(), "companies": {}, "errors": {}}
    # Retain previous valid issuer snapshots if a refresh fails.
    try:
        previous = get_json("https://pheme24.online/api/fundamentals/v1/input.json")
        if previous.get("schema") == SCHEMA:
            feed["companies"] = {s: row for s, row in previous.get("companies", {}).items()
                                 if s in COMPANIES and row.get("cik") == COMPANIES[s]}
    except (OSError, ValueError, TypeError, AttributeError):
        pass
    for symbol, cik in COMPANIES.items():
        try:
            url = f"https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json"
            row = normalize(get_json(url), symbol, cik, now.date())
            row["collectedAt"] = now.isoformat()
            if not row["facts"]["revenue"]:
                raise ValueError("No usable annual revenue")
            feed["companies"][symbol] = row
        except (OSError, ValueError, TypeError, AttributeError, KeyError) as error:
            feed["errors"][symbol] = type(error).__name__
            print(f"::warning::SEC fundamentals refresh unavailable for {symbol}: {type(error).__name__}")
        time.sleep(0.25)
    feed["latest"] = {s: context(feed, s, now.date().isoformat()) for s in COMPANIES}
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(feed, allow_nan=False, separators=(",", ":")), encoding="utf-8")
    print(f"SEC fundamentals: {len(feed['companies'])}/{len(COMPANIES)} issuers; {len(feed['errors'])} refresh errors")

if __name__ == "__main__":
    main()
