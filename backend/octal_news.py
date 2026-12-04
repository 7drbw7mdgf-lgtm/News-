"""Scheduled, read-only Octal news intelligence. No browser modelling or invented cost coefficients."""
import datetime as dt
import re
from collections import defaultdict

SCHEMA = "pheme.octal-news.v1"
CAUSAL = re.compile(r"\b(?:drives?|driving|driven|raises?|raising|raised|push(?:es|ed|ing)? up|boosts?|increases?|increasing|cuts?|reduces?|reducing|lowers?|lifting)\b", re.I)
REVERSE = re.compile(r"\b(?:due to|because of|driven by|caused by)\b", re.I)

def extract_links(items, resource, now):
    groups = defaultdict(list)
    for url, item in items.items():
        if not isinstance(item, dict) or not resource.extract(item, url, now):
            continue
        title = str(item.get("title") or "")[:320]
        if resource.QUALIFIED.search(title) or resource.NEGATED.search(title):
            continue
        # Only accept two distinct resource mentions joined by an explicit causal verb.
        matches = sorted((m.start(), m.end(), key) for key, pattern in resource.LEXICON.items()
                         for m in re.finditer(pattern, title, re.I))
        for (a0, a1, a), (b0, b1, b) in zip(matches, matches[1:]):
            if a == b or a1 > b0 or b0-a1 > 75:
                continue
            between = title[a1:b0]
            if REVERSE.search(between):
                source, target = b, a
            elif CAUSAL.search(between):
                source, target = a, b
            else:
                continue
            groups[(source, target)].append({"headline": title, "publisher": str(item["publisher"])[:120],
                 "url": url, "published": item.get("published"), "phrase": between.strip()})
    out = []
    for (source, target), records in sorted(groups.items()):
        seen, fingerprints, unique = set(), set(), []
        for row in sorted(records, key=lambda r: r["published"] or "", reverse=True):
            publisher = row["publisher"].strip().casefold()
            fp = re.sub(r"\W+", "", row["headline"].casefold())
            if publisher in seen or fp in fingerprints:
                continue
            seen.add(publisher); fingerprints.add(fp); unique.append(row)
        out.append({"source": source, "target": target, "status": "reported-link-candidate",
                    "publisherCount": len(unique), "evidence": unique[:8], "passThrough": None})
    return out

def build(items, corroboration, octal, resource, now=None):
    now = now or dt.datetime.now(dt.timezone.utc)
    # Index fresh claims once; bounded shortlist for automatic corroboration.
    recent = {url: item for url, item in items.items() if isinstance(item, dict)
              and item.get("publisher") and item.get("status") != "edition-reference"
              and (stamp := resource.published_date(item.get("published"))) is not None
              and now-dt.timedelta(hours=96) <= stamp <= now}
    bykey = defaultdict(dict)
    anchors = {}
    for url, item in sorted(recent.items(), key=lambda pair: pair[1].get("published") or "", reverse=True):
        for premise in corroboration.propositions_for_article(url, item, now):
            bykey[premise["key"]][url] = item
            anchors.setdefault((premise["key"], premise["stance"]), url)
    results = []
    evaluated = set()
    for _, url in list(anchors.items())[:80]:
        if url in evaluated:
            continue
        evaluated.add(url)
        subset = {url: recent[url]}
        for premise in corroboration.propositions_for_article(url, recent[url], now):
            subset.update(bykey[premise["key"]])
        assessment = corroboration.corroborate(url, subset, now)
        inference = octal.infer_from_corroboration(assessment)
        results.append({"url": url, "headline": recent[url].get("title"),
                        "publisher": recent[url].get("publisher"), "published": recent[url].get("published"),
                        "propositions": assessment["propositions"], "inference": inference})
    indexed = resource.resource_evidence(recent, now=now)
    links = extract_links(recent, resource, now)
    return {"schema": SCHEMA, "generatedAt": now.isoformat(), "windowHours": 96,
            "articleCount": len(recent), "claimCount": len(anchors), "evaluatedArticleCount": len(results),
            "claimsTruncated": len(anchors)>80, "inferences": results, "resources": indexed["resources"],
            "links": links, "scenario": {"status": "unavailable", "reason": "No independently calibrated pass-through coefficients. Reported links do not establish magnitude."},
            "execution": "disabled", "limitations": ["RSS headlines and publisher summaries only; rule-based extraction, not verified facts.",
            "Publisher counts are not independent probabilities. Links are reported candidates, not validated causal edges.",
            "No price forecast, cost elasticity or trade recommendation is inferred."]}
