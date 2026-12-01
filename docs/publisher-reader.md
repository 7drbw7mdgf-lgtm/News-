# Server-side publisher reader

The reader is generated during Fasthosts deployment by `scripts/build-publisher-reader.py`. It consumes the publisher's collected RSS feed, writes `build/site/assets/reader-cache/index.json`, and lets the Pheme reader display the latest available headline, attribution, publication time, image and RSS excerpt from a first-party cache. User browsers no longer need to fetch publisher HTML for this preview.

## Publishers by country

Newspapers lists every publisher in both candidate files and the active feed list. Feeds with usable RSS provide headlines and previews. The directory also retains publishers and links when RSS is unavailable. Undated RSS items can appear on publisher pages. PHEME's editorial collector requires publication dates.

Kathmandu Post's verified RSS snapshot supplies previews when a refresh fails, and retains the time the feed was collected. Its city marker uses [Kathmandu's coordinates from the UNGEGN dashboard](https://ungegn.un.org/dashboard/cities/details?crM49=524&id=101).

Country labels use verified publisher locations, country domains, and the [Available World Outlets dataset](https://huggingface.co/datasets/ahmdjlt/available_world_outlets) by ahmdjlt (CC BY 4.0, filtered by domain with standardised country names). Country collections and [GDELT source-country data](https://blog.gdeltproject.org/mapping-the-media-a-geographic-lookup-of-gdelts-sources-2015-2021/) supply estimates. The directory marks those estimates and lists unresolved publishers under Country unverified.

## Recovering inaccessible articles

The build now combines the current publisher RSS feed with source links retained in the current **and archived** Pheme editorial editions. An article that has disappeared from RSS still gets a source-reference card, showing the publisher-specific title when known and preserving its original URL.

For older links without sufficient RSS metadata, the build makes a small number of server-side requests to retrieve **public Open Graph/title/description metadata only**. It first checks publisher robots.txt, does not follow redirects, limits response size and skips inaccessible sources. It never copies the publisher's full article as part of this recovery path. Pheme's own summary is displayed only as clearly labelled editorial context, never attributed to the original publisher.

A recovered item is identified as one of `rss`, `edition-reference`, `publisher-metadata`, or `licensed-full-text` in the reader cache. Metadata recovery is best-effort; publishers can block automated access and unavailable articles remain linked to their original location.

## Full article extraction (authorised publishers only)

Full text is **disabled by default**. To enable it for a specific publisher, first verify that automated collection **and public republication** are permitted under a licence or the publisher's explicit terms, then add an entry to `feeds/reader-permissions.json`:

```json
{
  "version": 1,
  "authorisedPublishers": [
    {
      "publisher": "Publisher Name",
      "host": "news.example.org",
      "permissionConfirmed": true
    }
  ]
}
```

The publisher name must match an existing feed. The host must match exactly. Do **not** add any publisher without rights to republish the entire article. The extractor refuses unknown robots.txt policies, private destinations, non-HTTPS URLs, redirects and large responses, and skips inaccessible pages. No paywall bypass or anti-bot evasion is implemented. The built-in simple article parser may need publisher-specific improvements after an authorised test.

**BBC News:** The BBC is not in the full-text permission list. BBC pages are displayed as RSS previews with a prominent BBC link. This is intentional; public accessibility does not confer publication permission.

## Verification

Run `python3 -m unittest discover -s scripts -p 'test_publisher_reader.py'` and `python3 scripts/build-publisher-reader.py --out build/site/assets/reader-cache` after generating `assets/publisher-feeds.json`. The deployment workflow runs these checks and produces the cache automatically. No persistent application server or external API key is required.

## Operational notes

This is a deployment-time snapshot, not a real-time scraper; the site regenerates it when the deployment workflow runs. Deep-linked stories not in the current feed use the URL-supplied title as a labelled preview and retain their original publisher link. Data from a publisher's RSS feed may omit the complete story, and direct publisher links remain the definitive source.

## Publisher map and record checks

The Newspapers map uses the full directory. The world view groups records by country or territory using Natural Earth map label points. Choosing a country shows known cities and groups records with country-only evidence at the country point. The directory keeps records with unresolved locations, including international online communities. Each publisher page links to its catalog record or closure evidence.

Location evidence includes publisher contacts, publisher-specific profiles, public corporate records, and exact domain matches to the country data in the Idiap media research dataset. These records supplement the existing outlet directory. Country-domain, feed collection, GDELT and podcast-directory estimates are labelled. A country marker represents a group. City markers are approximate and can represent an editorial office or the publishing organisation.

The website audit reads a limited HTML response and compares the publication name with page or Open Graph titles on the same domain. It records the date and distinguishes a name match, a sourced address whose availability is unconfirmed, and an unavailable or unidentified website. The feed refresh reruns this audit when the snapshot reaches 30 days. Each RSS refresh publishes links that returned RSS or Atom at that refresh. Confirmed closures retain their directory records and do not supply live links.
