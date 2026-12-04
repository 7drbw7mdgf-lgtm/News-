"""Annual SEC facts and point-in-time context for the Octal Engine."""
from datetime import date
import math

SCHEMA = "pheme.sec-fundamentals.v1"
COMPANIES = {"NASDAQ:AAPL": 320193, "NASDAQ:MSFT": 789019, "NASDAQ:NVDA": 1045810,
             "NASDAQ:TSLA": 1318605, "NASDAQ:GOOGL": 1652044, "NASDAQ:AMZN": 1018724}
METRICS = {
    "revenue": ("USD", True, ("RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet")),
    "netIncome": ("USD", True, ("NetIncomeLoss",)),
    "operatingIncome": ("USD", True, ("OperatingIncomeLoss",)),
    "operatingCashFlow": ("USD", True, ("NetCashProvidedByUsedInOperatingActivities",)),
    "capitalExpenditure": ("USD", True, ("PaymentsToAcquirePropertyPlantAndEquipment",)),
    "assets": ("USD", False, ("Assets",)),
    "liabilities": ("USD", False, ("Liabilities",)),
    "equity": ("USD", False, ("StockholdersEquity",)),
    "cash": ("USD", False, ("CashAndCashEquivalentsAtCarryingValue",)),
    "dilutedEPS": ("USD/shares", True, ("EarningsPerShareDiluted",)),
}

def day(value):
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError):
        return None

def number(value):
    return type(value) in (int, float) and math.isfinite(value)

def normalize(payload, symbol, cik, cutoff):
    if int(payload.get("cik", -1)) != cik or COMPANIES.get(symbol) != cik:
        raise ValueError("Issuer mismatch")
    gaap = payload.get("facts", {}).get("us-gaap", {})
    facts = {}
    for metric, (unit, duration, tags) in METRICS.items():
        rows = []
        for rank, tag in enumerate(tags):
            for item in gaap.get(tag, {}).get("units", {}).get(unit, []):
                end, filed, start = (day(item.get(k)) for k in ("end", "filed", "start"))
                accession = item.get("accn")
                if not end or not filed or filed > cutoff or end > filed or end.year < cutoff.year - 7:
                    continue
                if item.get("form") not in ("10-K", "10-K/A") or not accession or not number(item.get("val")):
                    continue
                if duration and (not start or not 350 <= (end - start).days <= 380):
                    continue
                if not duration and start is not None:
                    continue
                rows.append({"value": item["val"], "unit": unit, "start": item.get("start"),
                             "end": item["end"], "filed": item["filed"], "form": item["form"],
                             "accession": accession, "tag": tag, "priority": rank})
        facts[metric] = sorted(rows, key=lambda r: (r["end"], r["filed"], r["accession"], -r["priority"]))
    return {"symbol": symbol, "cik": cik, "name": payload.get("entityName"), "facts": facts,
            "sourceUrl": f"https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json"}

def context(feed, symbol, as_of):
    """Annual facts available by the filing-date cutoff (end-of-day resolution)."""
    if feed.get("schema") != SCHEMA or not day(as_of):
        raise ValueError("Invalid fundamentals schema or as-of date")
    base = {"symbol": symbol, "asOf": as_of, "status": "unavailable", "execution": "disabled"}
    issuer = feed.get("companies", {}).get(symbol)
    if not issuer or issuer.get("cik") != COMPANIES.get(symbol):
        return base
    facts = issuer.get("facts", {})
    def eligible(metric):
        return [r for r in facts.get(metric, []) if day(r.get("filed")) and r["filed"] <= as_of
                and day(r.get("end")) and r["end"] <= as_of and number(r.get("value"))]
    revenue = eligible("revenue")
    if not revenue:
        return base
    def pick(metric, end):
        rows = [r for r in eligible(metric) if r["end"] == end]
        return max(rows, key=lambda r: (r["filed"], -r["priority"], r["accession"]), default=None)
    periods = sorted({r["end"] for r in revenue}, reverse=True)
    end = periods[0]
    values = {metric: pick(metric, end) for metric in METRICS}
    def value(key):
        return values[key]["value"] if values[key] is not None else None
    def ratio(n, d):
        return round(100 * n / d, 4) if number(n) and number(d) and d > 0 else None
    previous = next((p for p in periods[1:] if 350 <= (day(end) - day(p)).days <= 380), None)
    prior = pick("revenue", previous) if previous else None
    current = value("revenue")
    growth = ratio(current - prior["value"], prior["value"]) if prior and number(current) else None
    cash, capex = value("operatingCashFlow"), value("capitalExpenditure")
    return {**base, "status": "available", "periodEnd": end, "sourceUrl": issuer["sourceUrl"],
            "name": issuer.get("name"), "metrics": values, "previousRevenue": prior,
            "derived": {"revenueGrowthPct": growth, "netMarginPct": ratio(value("netIncome"), current),
                        "operatingMarginPct": ratio(value("operatingIncome"), current),
                        "freeCashFlowUSD": cash - capex if number(cash) and number(capex) and capex >= 0 else None},
            "history": [{"end": p, "revenue": pick("revenue", p), "netIncome": pick("netIncome", p)} for p in periods[:5]],
            "interpretation": "Reported annual accounting context; not a corroboration score, price forecast or order signal."}
