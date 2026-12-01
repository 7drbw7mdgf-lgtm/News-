"""Combine the active feeds and both candidate lists for the public directory."""
from collections import defaultdict
import json
import math
import re
from urllib.parse import urlsplit, urlunsplit


COUNTRY_DOMAINS = {
    "ar": "Argentina", "at": "Austria", "au": "Australia", "bd": "Bangladesh",
    "be": "Belgium", "br": "Brazil", "ca": "Canada", "ch": "Switzerland",
    "cl": "Chile", "cn": "China", "cz": "Czechia", "de": "Germany",
    "dk": "Denmark", "eg": "Egypt", "es": "Spain", "fi": "Finland",
    "fr": "France", "gr": "Greece", "hk": "Hong Kong", "id": "Indonesia",
    "ie": "Ireland", "il": "Israel", "in": "India", "ir": "Iran", "it": "Italy",
    "jp": "Japan", "ke": "Kenya", "kr": "South Korea", "lk": "Sri Lanka",
    "ma": "Morocco", "mm": "Myanmar", "mx": "Mexico", "my": "Malaysia",
    "ng": "Nigeria", "nl": "Netherlands", "no": "Norway", "np": "Nepal",
    "nz": "New Zealand", "ph": "Philippines", "pk": "Pakistan", "pl": "Poland",
    "pt": "Portugal", "qa": "Qatar", "ro": "Romania", "ru": "Russia",
    "sa": "Saudi Arabia", "se": "Sweden", "sg": "Singapore",
    "th": "Thailand", "tr": "Türkiye", "tw": "Taiwan", "ua": "Ukraine",
    "uk": "United Kingdom", "us": "United States", "gov": "United States",
    "uy": "Uruguay", "vn": "Vietnam", "za": "South Africa",
}
COLLECTION_COUNTRIES = {country: country for country in COUNTRY_DOMAINS.values()}
COLLECTION_COUNTRIES.update({"Hong Kong SAR China": "Hong Kong", "Myanmar (Burma)": "Myanmar"})
FEED_HOSTS = {
    "feedburner.com", "feedblitz.com", "feedpress.me", "feedsportal.com", "youtube.com", "reddit.com",
    "acast.com", "anchor.fm", "art19.com", "buzzsprout.com", "cloudfront.net", "libsyn.com", "medium.com",
    "megaphone.fm", "omny.fm", "podbean.com", "simplecast.com", "soundcloud.com", "spotify.com", "substack.com",
}
CLOSED_PUBLICATIONS = {
    "AltFi": "https://www.altfi.com/",
    "Apple Daily": "https://www.info.gov.hk/gia/general/202603/24/P2026032400668.htm",
}
FEED_WEBSITES = {"feeds.bbci.co.uk": "https://www.bbc.co.uk/news"}


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def site_host(url):
    return (urlsplit(url).hostname or "").lower().removeprefix("www.").rstrip(".")


def suffixes(host):
    labels = host.split(".")
    return (".".join(labels[i:]) for i in range(len(labels) - 1))


def public_feed_url(url):
    try:
        parts = urlsplit(url)
        return (
            parts.scheme in {"http", "https"} and not parts.username and not parts.password
            and parts.port in (None, 80, 443)
            and bool(re.fullmatch(r"[a-z0-9.-]+\.[a-z][a-z0-9-]+", parts.hostname or "", re.I))
        )
    except (TypeError, ValueError):
        return False


def publisher_homepage(rows):
    # Prefer the listed publication domain to a shared feed delivery service.
    hosts = [r.get("mbfc_domain") for r in rows if r.get("mbfc_domain")]
    hosts.extend(urlsplit(r["url"]).netloc for r in rows if public_feed_url(r["url"]))
    for host in hosts:
        if host in FEED_WEBSITES:
            return FEED_WEBSITES[host]
        if host.partition(".")[0] in {"api", "feed", "feeds", "moxie", "rss", "search"}:
            host = host.partition(".")[2]
        website = urlunsplit(("https", host, "/", "", ""))
        if public_feed_url(website) and not any(part in FEED_HOSTS for part in suffixes(site_host(website))):
            return website
    return ""


def validate_place(name, place, points):
    if place["country"] not in points or not place.get("city", "").strip():
        raise ValueError(f"Invalid city or country for {name}")
    validate_point(name, [place["lat"], place["lng"]])


def validate_point(name, coordinates):
    if len(coordinates) != 2 or not all(type(n) in (int, float) and math.isfinite(n) for n in coordinates):
        raise ValueError(f"Invalid coordinates for {name}")
    lat, lng = coordinates
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        raise ValueError(f"Coordinates out of range for {name}")


def load_catalog(feed_dir, active, locations):
    country_data = read_json(feed_dir / "publisher-countries.json")
    points = read_json(feed_dir / "publisher-country-points.json")["points"]
    for country_name, coords in points.items():
        validate_point(country_name, coords)
    places = dict(locations)
    country_evidence = {}
    for filename in ("publisher-country-evidence", "publisher-additional-evidence"):
        country_evidence.update(read_json(feed_dir / (filename + ".json")))
    places.update(read_json(feed_dir / "publisher-city-evidence.json"))
    for name, place in places.items():
        validate_place(name, place, points)
        if place.get("source") and not public_feed_url(place["source"]):
            raise ValueError(f"Invalid city evidence for {name}")
    for name, evidence in country_evidence.items():
        if evidence["country"] not in points or not public_feed_url(evidence["source"]):
            raise ValueError(f"Invalid country evidence for {name}")
    country_by_domain = country_data["domains"]
    estimates = country_data["estimatedDomains"]
    mapped_domains = {
        site_host(url): locations[name]["country"]
        for name, _, url in active if name in locations
        and not any(part in FEED_HOSTS for part in suffixes(site_host(url)))
    }
    repo = "https://github.com/7drbw7mdgf-lgtm/News-/blob/main/feeds/"
    source_records = {name: repo + "publisher-locations.json" for name in locations}
    for filename in ("feeds.json", "candidates.json", "candidates-mbfc.json"):
        for line_no, line in enumerate((feed_dir / filename).read_text(encoding="utf-8").splitlines(), 1):
            match = re.fullmatch(r'\s*"(?:name|outlet)"\s*:\s*("(?:[^"\\]|\\.)*"),?\s*', line)
            if match:
                source_records.setdefault(json.loads(match[1]), repo + filename + "#L" + str(line_no))
    rows_by_name = defaultdict(list, {name: [] for name in locations})
    feed_requests = dict.fromkeys(active)
    for name, topic, url in active:
        rows_by_name[name].append({"topic": topic, "url": url})

    for key in ("candidates", "candidates-mbfc"):
        report = "check-results" + key.removeprefix("candidates")
        checks = {
            (row["name"], row.get("mbfc_domain") or row["url"]): row
            for row in read_json(feed_dir / (report + ".json"))["results"]
        }
        for row in read_json(feed_dir / (key + ".json")):
            name, topic, url = row["name"], row["topic"], row["url"]
            check = checks.get((name, row.get("mbfc_domain") or url))
            if name in {"Android", "Nature"} and site_host(url) == "reddit.com":
                name = "r/" + urlsplit(url).path.split("/")[2]
                source_records[name] = repo + key + ".json"
            rows_by_name[name].append(row)
            selected = check["url"] if check else url
            if (check is None or check["ok"]) and public_feed_url(selected) and urlsplit(selected).scheme == "https":
                feed_requests.setdefault((name, topic, selected))
                if selected != url:
                    rows_by_name[name].append(dict(row, url=selected))

    catalog = {}
    for name, rows in rows_by_name.items():
        urls = list(dict.fromkeys(r["url"] for r in rows if public_feed_url(r["url"])))
        hosts = [site_host(url) for url in urls]
        hosts = {host for host in hosts if not any(part in FEED_HOSTS for part in suffixes(host))}
        domain_parts = {part for host in hosts for part in suffixes(host)}
        known = {country_by_domain[part] for part in domain_parts if part in country_by_domain}
        place = places.get(name, {})
        evidence = country_evidence.get(name, {})
        country = place.get("country") or evidence.get("country") or country_data["publishers"].get(name)
        basis = "City record" if place else "Publisher country record"
        source = place.get("source") if place else evidence.get("source", "")
        if not country and len(known) == 1:
            country = known.pop()
            basis = "Outlet directory"
            source = "https://huggingface.co/datasets/ahmdjlt/available_world_outlets"
        estimated = bool(not place and evidence.get("basis", "").endswith("estimate"))
        if not place and evidence.get("basis"):
            basis = evidence["basis"]
        if not country and not known:
            matched = {mapped_domains[host] for host in hosts if host in mapped_domains}
            if len(matched) == 1:
                country = matched.pop()
                basis = "Related publisher domain"
                estimated = True
        if not country and not known:
            inferred = {COUNTRY_DOMAINS.get(host.rsplit(".", 1)[-1]) for host in hosts} - {None}
            if len(inferred) == 1:
                country = inferred.pop()
                basis = "Country domain"
                estimated = True
        if not country and not known:
            origins = {COLLECTION_COUNTRIES.get(r.get("origin", "").removeprefix("plenary:")) for r in rows} - {None}
            if len(origins) == 1:
                country = origins.pop()
                basis = "Feed collection"
                estimated = True
        if not country and not known:
            inferred = {estimates[part] for part in domain_parts if part in estimates}
            if len(inferred) == 1:
                country = inferred.pop()
                basis = "GDELT domain estimate"
                source = "https://blog.gdeltproject.org/mapping-the-media-a-geographic-lookup-of-gdelts-sources-2015-2021/"
                estimated = True
        if country and country not in points:
            raise ValueError(f"Missing country map point for {name}: {country}")
        community = next((urlsplit(url) for url in urls if site_host(url) == "reddit.com"
                          and re.fullmatch(r"/r/[A-Za-z0-9_]+/\.rss/?", urlsplit(url).path)), None)
        catalog[name] = {
            "catalogSource": source_records.get(name, repo + "feeds.json"),
            "topics": sorted({r["topic"] for r in rows}),
            "country": country or "",
            "countryEstimated": estimated,
            "locationBasis": basis if country else "Country unverified",
            "locationSource": source or "",
            "place": {k: place[k] for k in ("city", "lat", "lng", "kind") if k in place} if place else None,
            "community": "https://www.reddit.com" + community.path.split("/.rss")[0] + "/" if community else "",
            "closureSource": CLOSED_PUBLICATIONS.get(name, ""),
            "listedDomain": next((row["mbfc_domain"] for row in rows if row.get("mbfc_domain")), ""),
            "website": publisher_homepage(rows),
            "feedUrls": urls,
        }
    unknown_names = (places.keys() | country_evidence.keys()) - catalog.keys()
    if unknown_names:
        raise ValueError(f"Evidence has no matching listing: {sorted(unknown_names)}")
    return catalog, [feed for feed in feed_requests if feed[0] not in CLOSED_PUBLICATIONS]
