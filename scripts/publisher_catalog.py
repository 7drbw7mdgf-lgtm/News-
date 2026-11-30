"""Combine the active feeds and both candidate lists for the public directory."""
from collections import defaultdict
import json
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


def load_catalog(feed_dir, active, locations):
    country_data = read_json(feed_dir / "publisher-countries.json")
    country_by_domain = country_data["domains"]
    estimates = country_data["estimatedDomains"]
    mapped_domains = {
        site_host(url): locations[name]["country"]
        for name, _, url in active if name in locations
        and not any(part in FEED_HOSTS for part in suffixes(site_host(url)))
    }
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
            rows_by_name[name].append(row)
            check = checks.get((name, row.get("mbfc_domain") or url))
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
        country = country_data["publishers"].get(name) or locations.get(name, {}).get("country")
        if not country and len(known) == 1:
            country = known.pop()
        estimated = False
        if not country and not known:
            inferred = {mapped_domains.get(host) or COUNTRY_DOMAINS.get(host.rsplit(".", 1)[-1]) for host in hosts} - {None}
            if len(inferred) == 1:
                country = inferred.pop()
        if not country and not known:
            origins = {COLLECTION_COUNTRIES.get(r.get("origin", "").removeprefix("plenary:")) for r in rows} - {None}
            if len(origins) == 1:
                country = origins.pop()
                estimated = True
        if not country and not known:
            inferred = {estimates[part] for part in domain_parts if part in estimates}
            if len(inferred) == 1:
                country = inferred.pop()
                estimated = True
        catalog[name] = {
            "topics": sorted({r["topic"] for r in rows}),
            "country": country or "",
            "countryEstimated": estimated,
            "website": publisher_homepage(rows),
            "feedUrls": urls,
        }
    return catalog, list(feed_requests)
