"""Build public derived market indicators, never publish upstream raw bars.

Market History terms section 5 permits derived indicators/charts that do not
allow bulk reconstruction of the raw series. Publish rounded weekly means
and summary indicators only; raw daily bars remain in memory.
"""
import argparse
import datetime as dt
import json
import math
import statistics
import time
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

SOURCE = "Market History"
TERMS = "https://getmarkethistory.com/docs/terms"
SCHEMA = "pheme.market-derived.v1"
SYMBOLS = {"AAPL":"Apple", "MSFT":"Microsoft", "NVDA":"Nvidia", "TSLA":"Tesla", "GOOGL":"Alphabet", "AMZN":"Amazon"}

def finite(value):
    return type(value) in (float, int) and math.isfinite(value)

def clean(rows, ticker, today):
    result = {}
    for row in rows:
        if not isinstance(row, dict) or row.get("symbol") != ticker:
            continue
        try:
            stamp = dt.datetime.fromisoformat(row["timestamp"].replace("Z", "+00:00"))
            if stamp.tzinfo is None:
                continue
            day = stamp.date()
            value = row["close"]
            if day >= today or not finite(value) or value <= 0 or row.get("is_gap"):
                continue
            result[day] = float(value)
        except (KeyError, ValueError, TypeError, AttributeError):
            continue
    return sorted(result.items())

def derive(points):
    if len(points) < 20:
        raise ValueError("Insufficient observations")
    last_day, last = points[-1]
    closes = [p[1] for p in points]
    def rounded(value):
        return round(value, 1)
    def distance(n):
        return rounded(100*(last/statistics.mean(closes[-n:])-1)) if len(closes)>=n else None
    def returns(n):
        return rounded(100*(last/closes[-n-1]-1)) if len(closes)>n else None
    changes = [b-a for a,b in zip(closes, closes[1:])]
    gain = sum(max(0,x) for x in changes[:14])/14
    loss = sum(max(0,-x) for x in changes[:14])/14
    for x in changes[14:]:
        gain = (13*gain+max(0,x))/14
        loss = (13*loss+max(0,-x))/14
    rsi = 50 if gain==loss==0 else 100 if loss==0 else 100-100/(1+gain/loss)
    weeks = {}
    for day, value in points:
        key = day-dt.timedelta(days=day.weekday())
        weeks.setdefault(key, []).append((day,value))
    # Only publish non-overlapping, multi-observation, rounded aggregates.
    # Exclude the newest (potentially incomplete) week.
    weekly = [{"date":week.isoformat(),"meanUSD":round(statistics.mean(v for _,v in rows))}
              for week,rows in sorted(weeks.items())[:-1] if len(rows)>=3]
    return {"asOf":last_day.isoformat(),"observations":len(points),
            "weeklyAverage":weekly[-53:], "distanceFromSMA":{"20":distance(20),"50":distance(50),"200":distance(200)},
            "rsi14":rounded(rsi), "returns":{"1D":returns(1),"1W":returns(5),"1M":returns(21),"3M":returns(63),"6M":returns(126),"1Y":returns(252)}}

def request_rows(ticker, today):
    params = urlencode({"start":(today-dt.timedelta(days=400)).isoformat(),
                        "end":(today-dt.timedelta(days=1)).isoformat(),"adjust":"splits"})
    url = f"https://getmarkethistory.com/api/v1/bars/stocks/us/{ticker}/1d?{params}"
    request = Request(url,headers={"User-Agent":"PHEME/1.0 (https://pheme24.online)","Accept":"application/x-ndjson"})
    with urlopen(request,timeout=25) as response:
        raw = response.read(4_000_001)
        if len(raw)>4_000_000 or response.headers.get("X-Next-Cursor"):
            raise ValueError("Unexpected or paginated response")
    return [json.loads(line) for line in raw.decode("utf-8").splitlines() if line.strip()]

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--out",type=Path,required=True)
    args=parser.parse_args()
    today=dt.datetime.now(dt.timezone.utc).date()
    result={"schema":SCHEMA,"generatedAt":dt.datetime.now(dt.timezone.utc).isoformat(),"source":SOURCE,
            "sourceUrl":"https://getmarkethistory.com/docs/guides/historical-stock-market-data",
            "termsUrl":TERMS,"companies":{},"errors":{}}
    try:
        with urlopen(Request("https://pheme24.online/api/markets/v1/derived.json",headers={"User-Agent":"PHEME/1.0"}),timeout=10) as response:
            old=json.load(response)
        if old.get("schema")==SCHEMA and old.get("source")==SOURCE:
            result["companies"]={key:value for key,value in old.get("companies",{}).items() if key in {"NASDAQ:"+t for t in SYMBOLS}}
    except (OSError,ValueError,TypeError,AttributeError):
        pass
    for i,(ticker,name) in enumerate(SYMBOLS.items()):
        if i:
            time.sleep(31)  # documented free date-range rate limit
        symbol="NASDAQ:"+ticker
        try:
            row=derive(clean(request_rows(ticker,today),ticker,today))
            result["companies"][symbol]={"symbol":symbol,"name":name,**row}
        except (OSError,ValueError,TypeError,KeyError,AttributeError) as error:
            result["errors"][symbol]=type(error).__name__
            print(f"::warning::Market analytics unavailable for {symbol}: {type(error).__name__}")
    args.out.parent.mkdir(parents=True,exist_ok=True)
    args.out.write_text(json.dumps(result,allow_nan=False,separators=(",",":")),encoding="utf-8")
    print(f"Derived market analytics: {len(result['companies'])}/{len(SYMBOLS)} issuers, {len(result['errors'])} refresh errors")

if __name__=="__main__":
    main()
