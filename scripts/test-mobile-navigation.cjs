const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function boot(width, search = '', files = {}, editEdition, browserApis = {}) {
  const events = {};
  const embeds = {};
  const updates = {};
  const requests = [];
  const classList = { add() {}, remove() {}, toggle() {} };
  const app = {
    innerHTML: '',
    addEventListener(name, listener) { (events[name] ||= []).push(listener); },
    querySelector(selector) {
      if (!/^#[a-z][a-z0-9-]+$/.test(selector) || !this.innerHTML.includes('id="' + selector.slice(1) + '"')) return null;
      return {
        style: {}, dataset: {},
        set innerHTML(html) { updates[selector] = html; },
        getAttribute() { return null; },
        setAttribute() {},
        focus() {},
        querySelectorAll() { return []; },
        replaceChildren(widget) {
          embeds[selector] = widget;
        }
      };
    },
    querySelectorAll() { return []; }
  };
  const window = {
    innerWidth: width, innerHeight: 800,
    matchMedia: () => ({matches: width < 681}),
    addEventListener(name, listener) { if (name === 'popstate') events.popstate = listener; },
    ...browserApis
  };
  const document = {
    title: '',
    documentElement: {scrollHeight: 2000, style: {setProperty() {}}},
    body: {classList},
    addEventListener() {},
    getElementById(id) { return id === 'app' ? app : null; },
    querySelector() { return null; },
    createElement(tag) {
      return {
        tag, style: {}, children: [],
        appendChild(child) { this.children.push(child); }
      };
    }
  };
  const location = {search, pathname: '/', hash: ''};
  const entries = [];
  const go = url => { location.search = new URL(url, 'https://pheme24.online').search; };
  const history = {
    replaceState(_state, _title, url) { go(url); },
    pushState(_state, _title, url) { go(url); entries.push(location.search); }
  };
  const context = vm.createContext({
    window, document, location, history, URL, URLSearchParams,
    setInterval() {}, setTimeout, fetch: url => {
      const path = String(url).split('?')[0];
      requests.push(path);
      if (!(path in files)) return new Promise(() => {});
      return Promise.resolve({ ok: true, json: () => Promise.resolve(files[path]) });
    }
  });
  vm.runInContext(fs.readFileSync('assets/data.js', 'utf8'), context, {filename: 'assets/data.js'});
  if (editEdition) editEdition(window.DAYBREAK);
  vm.runInContext(fs.readFileSync('assets/app.js', 'utf8'), context, {filename: 'assets/app.js'});
  return {
    location, entries, document, updates, requests,
    back(url) { go(url); events.popstate(); },
    html: () => app.innerHTML,
    click(attributes) {
      const target = {closest: () => ({getAttribute: key => attributes[key] || null})};
      for (const listener of events.click) listener({target});
    },
    select(value, id = 'ws-mobile-section') {
      const target = {id, value, getAttribute() { return null; }};
      for (const listener of events.change) listener({target});
    },
    input(id, value) {
      for (const listener of events.input) listener({target: {id, value}});
    },
    config(id) {
      const embed = embeds[id];
      return JSON.parse(embed.children.find(child => child.tag === 'script').textContent);
    }
  };
}

test('Digest, Coverage and followed Newspapers are inside the shared hamburger only', () => {
  for (const width of [360, 768, 1440]) {
    const ui = boot(width);
    const getMenu = () => ui.html().match(/<details id="mobile-menu"[^>]*>([\s\S]*?)<\/details>/)[1];
    assert.doesNotMatch(ui.html(), /class="topic-utility"/);
    for (const id of ['digest','coverage','newspapers']) {
      assert.match(getMenu(), new RegExp('id="menu-toggle-' + id + '"'));
      assert.equal((ui.html().match(new RegExp('id="menu-toggle-' + id + '"','g')) || []).length, 1);
    }
    ui.click({'data-act':'headermenu','data-id':'digest'});
    assert.match(ui.html(), /<details id="mobile-menu" class="mobile-menu" open>/);
    assert.match(getMenu(), /60-second digest/);
    assert.match(getMenu(), /data-act="readdigest"/);
    ui.click({'data-act':'headermenu','data-id':'coverage'});
    assert.match(getMenu(), /How coverage works/);
    assert.doesNotMatch(getMenu(), /id="menu-title-digest"/);
    ui.click({'data-act':'headermenu','data-id':'newspapers'});
    assert.match(getMenu(), /Newspapers you follow/);
    assert.match(getMenu(), /Browse newspapers/);
    assert.match(getMenu(), /Manage newspapers/);
    ui.click({'data-act':'headermenu','data-id':'newspapers'});
    assert.doesNotMatch(getMenu(), /id="menu-title-newspapers"/);
  }
});

test('the phone menu contains main navigation, topics and world clocks', () => {
  const ui = boot(360);
  const main = ui.html().match(/<nav class="sidebar-nav"[^>]*>(.*?)<\/nav>/s)[1];
  const menu = ui.html().match(/<details id="mobile-menu" class="mobile-menu">([\s\S]*?)<\/details>/)[1];
  const phone = menu.match(/<nav class="mobile-menu-nav"[^>]*>(.*?)<\/nav>/s)[1];
  assert.equal(phone, main);
  assert.match(phone, /Home.*Newspapers.*Saved stories.*Trading/s);
  const desktopTopics = ui.html().match(/<nav class="sidebar-topic-nav"[^>]*>(.*?)<\/nav>/s)[1];
  assert.equal(menu.match(/<nav class="mobile-menu-topics"[^>]*>(.*?)<\/nav>/s)[1], desktopTopics);
  assert.match(menu, /London.*New York.*Shanghai/s);
  assert.doesNotMatch(ui.html(), /class="phone-nav/);
  ui.click({'data-act': 'view', 'data-view': 'trading'});
  assert.match(ui.html(), /<h1>Markets<\/h1>/);
  const picker = ui.html().match(/<select id="ws-mobile-section"[^>]*>(.*?)<\/select>/s)[1];
  const options = [...picker.matchAll(/<option value="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(options, ['overview', 'tradingview', 'company', 'heatmap', 'movers', 'calendar', 'news', 'octal', 'map', 'discover']);
  for (const workspace of options) {
    ui.select(workspace);
    assert.ok(ui.html().includes('<option value="' + workspace + '" selected>'), workspace);
  }
  ui.select('octal');
  assert.match(ui.html(), /title="Private Trading 212 account"/);
});

const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const DATA = {
  'assets/markets.json': read('assets/markets.json'),
  'assets/economic-calendar.json': read('assets/economic-calendar.json'),
  'assets/company-market-data.json': read('assets/company-market-data.json')
};
const tick = () => new Promise(resolve => setImmediate(resolve));
async function settle() { for (let i = 0; i < 6; i++) await tick(); }

test('browser narration reads publisher previews, pauses and stops when another article starts', async () => {
  const spoken = [];
  const engineEvents = [];
  const browser = {
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    speechSynthesis: {
      speak(utterance) { spoken.push(utterance); },
      pause() { engineEvents.push('pause'); },
      resume() { engineEvents.push('resume'); },
      cancel() { engineEvents.push('cancel'); }
    }
  };
  const url = 'https://metro.co.uk/news/sample';
  const article = {title: 'Local test headline', url, summary: 'Short excerpt for the feed.', readerPreview: 'Longer excerpt supplied by the publisher.'};
  const files = {'assets/publisher-feeds.json': {publishers: {Metro: {articles: [article]}}}};
  const ui = boot(360, '?publisher=Metro&article=' + encodeURIComponent(url), files, null, browser);
  await settle();
  assert.match(ui.html(), /data-act="readpublisher"/);
  ui.click({'data-act': 'readpublisher', 'data-name': 'Metro', 'data-url': url, 'data-title': article.title});
  assert.equal(spoken[0].text, article.title);
  spoken[0].onend();
  assert.equal(spoken[1].text, article.readerPreview);
  ui.click({'data-act': 'browservoice-toggle'});
  assert.match(ui.updates['#site-narration-root'], /Browser voice · Paused/);
  ui.click({'data-act': 'browservoice-toggle'});
  assert.deepEqual(engineEvents, ['pause', 'resume']);
  ui.click({'data-act': 'readdigest'});
  assert.deepEqual(engineEvents, ['pause', 'resume', 'cancel']);
  assert.match(ui.updates['#site-narration-root'], /60-second digest/);
  spoken[1].onend();
  assert.equal(spoken.length, 3);
  ui.click({'data-act': 'closeaudio'});
  assert.doesNotMatch(ui.html(), /class="site-narration-dock/);
});

test('matched publisher articles get a source-linked PHEME briefing across mobile and desktop', () => {
  const url = 'https://metro.co.uk/news/sample';
  const secondUrl = 'https://example.com/article';
  const headline = 'An additional World briefing';
  const storyId = 'additional-world-briefing';
  const paragraph = 'The report included an outline of the proposals and a timetable for public consultation. The timetable gave local residents several weeks to submit their views. Officials said they would publish a response once the consultation period had ended. The council invited written comments.';
  const editEdition = edition => {
    edition.STORIES.push({
      id: storyId, topic: 'world', featured: false, headline, summary: 'A public consultation.',
      source: 'Metro', time: 'Today', url, points: [], articleStatus: 'ready',
      article: [paragraph, paragraph],
      articleSources: [{name: 'Metro', url}, {name: 'Example', url: secondUrl}]
    });
    edition.COVERAGE[storyId] = [['Metro', 'Today', url], ['Example', 'Today', secondUrl]];
  };
  for (const width of [360, 1440]) {
    const ui = boot(width, '', {}, editEdition);
    assert.doesNotMatch(ui.html(), /An additional World briefing/);
    ui.back('?topic=world');
    assert.match(ui.html(), /An additional World briefing/);
    ui.back('?publisher=Metro&article=' + encodeURIComponent(url + '?ref=feed'));
    assert.match(ui.html(), /PHEME briefing/);
    assert.match(ui.html(), /An additional World briefing/);
    assert.match(ui.html(), /timetable for public consultation/);
    assert.match(ui.html(), /href="https:\/\/example\.com\/article"/);
    assert.match(ui.html(), /href="\?story=additional-world-briefing"/);
    assert.match(ui.html(), /Read full article on Metro/);
    ui.back('?publisher=Example&article=' + encodeURIComponent(url));
    assert.doesNotMatch(ui.html(), /An additional World briefing/);
    ui.back('?story=' + storyId);
    assert.match(ui.html(), /timetable for public consultation/);
  }
});

test('the Newspapers directory finds an unmapped publisher and loads its RSS on selection', async () => {
  const article = {
    url: 'https://metro.co.uk/news/sample', title: 'Sample Metro headline',
    published: '2026-11-30T08:00:00Z', summary: 'Short list summary.',
    readerPreview: 'Publisher RSS excerpt from Metro.\n\nThe second paragraph is shown separately.',
    byline: 'Example writer', image: 'assets/images/pheme-logo.png'
  };
  const files = {
    'assets/publisher-feeds.json': {publishers: {}},
    'assets/publisher-directory/index.json': {
      generatedAt: '2026-11-30T09:00:00Z',
      publishers: {
        Metro: {shard: 5, status: 'ok', articleCount: 1, topics: ['uk']},
        'ITV News': {status: 'unavailable', articleCount: 0, topics: []}
      }
    },
    'assets/publisher-directory/5.json': {Metro: [article]}
  };
  for (const width of [360, 1440]) {
    const ui = boot(width, '?view=newspapers', files);
    await settle();
    assert.match(ui.updates['#paper-directory-results'], /Metro/);
    assert.match(ui.updates['#paper-directory-results'], /Feed unavailable/);
    assert.ok(!ui.requests.includes('assets/publisher-directory/5.json'));

    ui.input('paper-directory-q', 'metro');
    assert.match(ui.updates['#paper-directory-results'], /1–1 of 1 publisher/);
    assert.doesNotMatch(ui.updates['#paper-directory-results'], /ITV News/);
    ui.click({'data-act': 'paperdirectoryselect', 'data-name': 'Metro'});
    assert.equal(ui.location.search, '?publisher=Metro');
    await settle();
    assert.ok(ui.requests.includes('assets/publisher-directory/5.json'));
    ui.back('?publisher=Metro&article=' + encodeURIComponent(article.url) + '&excerpt=Not+publisher+text');
    assert.match(ui.html(), /<p>Publisher RSS excerpt from Metro\.<\/p><p>The second paragraph is shown separately\.<\/p>/);
    assert.match(ui.html(), /Example writer/);
    assert.match(ui.html(), /Publisher preview/);
    assert.match(ui.html(), /href="https:\/\/metro\.co\.uk\/news\/sample" rel="noreferrer">Read full article on Metro<\/a>.*Read preview aloud.*class="source-reader-photo"/s);
    assert.doesNotMatch(ui.html(), /Not publisher text/);
    ui.back('?publisher=Metro');
    assert.match(ui.html(), /Sample Metro headline/);
    assert.match(ui.html(), /href="https:\/\/metro\.co\.uk\/news\/sample" rel="noreferrer">Read on Metro<\/a>/);
    ui.back('?publisher=ITV+News');
    assert.match(ui.html(), /Read ITV News directly/);
  }
});

test('the publisher country directory filters, shares a country URL and keeps website links for unavailable feeds', async () => {
  const files = {
    'assets/publisher-feeds.json': {publishers: {}},
    'assets/publisher-directory/index.json': {
      generatedAt: '2026-11-30T09:00:00Z',
      publishers: {
        'Kathmandu Post': {country: 'Nepal', status: 'unavailable', website: 'https://kathmandupost.com/', articleCount: 0, topics: ['world']},
        'Sixth Tone': {country: 'China', status: 'unavailable', articleCount: 0, topics: ['world']},
        'Example outlet': {status: 'unavailable', articleCount: 0, topics: ['world']}
      }
    }
  };
  for (const width of [360, 1440]) {
    const ui = boot(width, '?view=newspapers&country=Nepal', files);
    await settle();
    assert.match(ui.updates['#paper-directory-country'], /<option value="Nepal" selected>Nepal \(1\)/);
    assert.match(ui.updates['#paper-directory-results'], /<h3>Nepal<\/h3>.*Kathmandu Post/s);
    assert.doesNotMatch(ui.updates['#paper-directory-results'], /Sixth Tone|Example outlet/);
    ui.select('China', 'paper-directory-country');
    assert.equal(ui.location.search, '?view=newspapers&country=China');
    assert.match(ui.updates['#paper-directory-results'], /<h3>China<\/h3>.*Sixth Tone/s);
    ui.select('', 'paper-directory-country');
    ui.input('paper-directory-q', 'Nepal');
    assert.match(ui.updates['#paper-directory-results'], /Kathmandu Post/);
    assert.doesNotMatch(ui.updates['#paper-directory-results'], /Sixth Tone|Example outlet/);
    ui.back('?publisher=Kathmandu+Post&country=Nepal');
    assert.match(ui.html(), /href="https:\/\/kathmandupost\.com\/" rel="noreferrer">Visit publisher website/);
  }
});

test('the map counts the entire directory and switches between country and city markers', async () => {
  for (const width of [360, 1440]) {
    let markers = [];
    const map = { fitBounds() {}, invalidateSize() {}, remove() {} };
    const layer = {addTo() { return this; }, clearLayers() { markers = []; }};
    const L = {
      map: () => map, layerGroup: () => layer, tileLayer: () => ({ addTo() {} }), latLngBounds: p => p,
      circleMarker(coords) {
        const marker = { coords, addTo() { return this; }, bindTooltip() { return this; },
          bindPopup(html) { this.html = html; return this; } };
        markers.push(marker);
        return marker;
      }
    };
    const files = {
      'assets/publisher-feeds.json': { publishers: {} },
      'assets/publisher-directory/index.json': { generatedAt: 'snapshot', countryPoints: {China: [35, 103], Nepal: [28, 84]}, publishers: {
        'Sixth Tone': { country: 'China', place: {city: 'Shanghai', lat: 31, lng: 121} },
        'Country-only outlet': { country: 'China', countryEstimated: true },
        'Kathmandu Post': { country: 'Nepal', place: {city: 'Kathmandu', lat: 27.7, lng: 85.3} },
        'Unplaced outlet': { country: '' }
      } }
    };
    const ui = boot(width, '?view=newspapers', files, undefined, {L});
    await settle();
    assert.equal(markers.length, 2);
    assert.match(ui.updates['#publisher-map-status'], /3 publishers across 2 countries and territories/);
    assert.match(ui.updates['#publisher-map-status'], /1 without a confirmed location/);
    ui.select('China', 'paper-directory-country');
    assert.equal(markers.length, 2);
    assert.ok(markers.some(m => m.coords.join() === '31,121' && /Shanghai/.test(m.html)));
    assert.ok(markers.some(m => m.coords.join() === '35,103' && /Country estimate/.test(m.html)));
    ui.click({'data-act': 'publishermapcountry', 'data-country': 'Country unverified'});
    assert.equal(markers.length, 0);
    assert.match(ui.updates['#paper-directory-results'], /Unplaced outlet/);
    ui.click({'data-act': 'publishermapreset'});
    assert.equal(markers.length, 2);
  }
});

test('existing Trading sections retain native charts', async () => {
  const ui = boot(1440, '?view=trading', DATA);
  await settle();
  for (const section of ['overview', 'company', 'heatmap', 'movers', 'calendar', 'news', 'octal', 'map', 'discover']) {
    ui.click({'data-act': 'wstab', 'data-id': section});
    const html = ui.html();
    assert.doesNotMatch(html, /tradingview-widget-container|embed-widget-/, section);
    assert.match(html, new RegExp('ws-panel-' + section), section);
  }
});

test('Octal modules share a single workspace and old addresses remain valid', () => {
  for (const width of [360,1440]) {
    const ui = boot(width, '?view=trading&workspace=evidence');
    assert.match(ui.html(), /<option value="octal" selected>Octal Engine/);
    assert.doesNotMatch(ui.html(), /<option value="(?:evidence|resources)">/);
    assert.match(ui.html(), /aria-label="Octal Engine sections"/);
    for (const section of ['signals','broker','evidence','resources','financials']) {
      assert.match(ui.html(), new RegExp('id="ws-octal-' + section + '"'));
    }
    assert.equal((ui.html().match(/title="Private Trading 212 account"/g) || []).length, 1);
    assert.equal(ui.location.search, '?view=trading&workspace=octal&company=AAPL');
    ui.select('NASDAQ:MSFT','ws-octal-company');
    assert.match(ui.html(), /<option value="NASDAQ:MSFT" selected>/);
    assert.equal(new URLSearchParams(ui.location.search).get('company'), 'NASDAQ:MSFT');
    ui.back('?view=trading&workspace=resources');
    assert.match(ui.html(), /ws-panel-octal/);
  }
});

test('Octal workspace renders server results rather than editable assumptions', async () => {
  const url = 'https://pheme-reader-api-production.up.railway.app/v1/octal-news';
  const source = {headline:'Gas drives electricity costs',url:'https://example.com/report',publisher:'Test paper',published:'2026-11-23T09:00:00+00:00'};
  const payload = {schema:'pheme.octal-news.v1',status:'available',generatedAt:'2026-11-23T10:00:00+00:00',articleCount:1,evaluatedArticleCount:1,
    inferences:[{...source,inference:{status:'filtered',octalResult:null,reason:'Input filtering blocked a compound inference'},propositions:[]}],
    resources:{gas:{node:'gas',status:'unverified',articles:[source],octalCorroboration:null}},
    links:[{source:'gas',target:'power',publisherCount:1,evidence:[source]}],scenario:{reason:'No independently calibrated pass-through coefficients.'}};
  const ui = boot(360, '?view=trading&workspace=octal', {...DATA,[url]:payload});
  await settle();
  assert.ok(ui.requests.includes(url));
  assert.match(ui.html(), /Automatic news inference/);
  assert.match(ui.html(), /Gas drives electricity costs/);
  assert.match(ui.html(), /gas → power/);
  assert.match(ui.html(), /magnitude unknown/);
  assert.doesNotMatch(ui.html(), /octal-scenario-form|rg-new-label|rg-coefficient/);
});

// IEX fixtures. Shard numbers come from scripts/build-iex-site.py (FNV-1a % 128): AAPL 11, MSFT 115, NVDA 86.
const IEX_DATES = Array.from({length: 260}, (_, i) => new Date(Date.UTC(2025, 11, 1) + i * 86400000).toISOString().slice(0, 10));
const iexBars = (start, step, split) => IEX_DATES.map((d, i) => { const c = +(start + i * step) / (split && i >= split ? 10 : 1); return [i, c, c + 1, c - 1, c, 50000 + i, 300]; });
const iexMeta = {schema:'pheme.iex-daily.v1', attribution:'Data provided for free by IEX.', asOf: IEX_DATES[259], firstDate: IEX_DATES[0], tradingDays: 260};
const IEX_MARKETS = {
  'api/markets/v1/iex/index.json': {...iexMeta, shards:128, symbols:{
    AAPL:{tv:'NASDAQ:AAPL',date:IEX_DATES[259],close:359,trades:900,returns:{'1D':0.28,'1W':1.4,'1M':6.2,'3M':20.1}},
    NVDA:{tv:'NASDAQ:NVDA',date:IEX_DATES[259],close:15.9,trades:900,returns:{'1D':-4.2,'1W':2}},
    MSFT:{tv:'NASDAQ:MSFT',date:IEX_DATES[259],close:400,trades:50,returns:{'1D':9.9}}}},
  'api/markets/v1/iex/shard-011.json': {...iexMeta, shard:11, dates:IEX_DATES, symbols:{AAPL:{tv:'NASDAQ:AAPL', bars:iexBars(100, 1), possibleSplits:[]}}},
  'api/markets/v1/iex/shard-086.json': {...iexMeta, shard:86, dates:IEX_DATES, symbols:{NVDA:{tv:'NASDAQ:NVDA', bars:iexBars(1000, 1, 200), possibleSplits:[IEX_DATES[200]]}}},
  'api/markets/v1/iex/shard-115.json': {...iexMeta, shard:115, dates:IEX_DATES, symbols:{}}
};

test('Charts workspace draws IEX daily closes with a company selector and preserves legacy routes', async () => {
  for (const width of [360,1440]) {
    const ui = boot(width, '?view=trading&workspace=tradingview&company=NVDA', {...DATA,...IEX_MARKETS});
    await settle();
    assert.match(ui.html(), /ws-panel-tradingview/);
    assert.match(ui.html(), /PHEME Charts/);
    assert.match(ui.html(), /aria-label="Nvidia daily closes on IEX"/);
    assert.match(ui.html(), /possible share split/);
    assert.match(ui.html(), /Data provided for free by IEX\. By accessing or using IEX Historical Data, you agree to the <a href="https:\/\/www\.iex\.io\/legal\/hist-data-terms"/);
    assert.doesNotMatch(ui.html(), /tradingview-widget-container|embed-widget-|<iframe|Market History/);
    ui.select('NASDAQ:AAPL','ws-native-chart-company');
    await settle();
    assert.match(ui.html(), /aria-label="Apple daily closes on IEX"/);
    ui.select('overview');
    assert.doesNotMatch(ui.html(), /ws-native-chart-company/);
    ui.back('?view=trading&workspace=tradingview&company=NVDA');
    assert.match(ui.html(), /aria-label="Nvidia daily closes on IEX"/);
  }
});

test('Overview draws the index monitor and upcoming official events', async () => {
  const ui = boot(1440, '?view=trading', DATA);
  await settle();
  const html = ui.html();
  assert.match(html, /Market monitor/);
  assert.match(html, /<svg class="ws-chart"[^>]*aria-label="Index performance over 3M/);
  assert.match(html, /FTSE 100/);
  assert.match(html, /Coming up/);
  ui.click({'data-act': 'wsmonitorrange', 'data-id': '1Y'});
  assert.match(ui.html(), /aria-label="Index performance over 1Y/);
});

test('Native financials follow the company and preserve unavailable values', async () => {
  const make = (symbol, revenue) => ({symbol,status:'available',periodEnd:'2025-12-31',metrics:{revenue:{value:revenue,filed:'2026-02-01'}},derived:{revenueGrowthPct:12},history:[]});
  const financials = {schema:'pheme.sec-fundamentals.v1',companies:{'NASDAQ:AAPL':{cik:320193},'NASDAQ:MSFT':{cik:789019}},latest:{'NASDAQ:AAPL':make('NASDAQ:AAPL',100000000000),'NASDAQ:MSFT':make('NASDAQ:MSFT',200000000000)}};
  for (const width of [360, 1440]) {
    const ui = boot(width, '?view=trading&workspace=company&company=AAPL', {...DATA,'api/fundamentals/v1/input.json':financials});
    await settle();
    ui.click({'data-act':'wscompanypanel','data-id':'financials'});
    assert.match(ui.updates['#ws-company-panel'], /PHEME financials/);
    assert.match(ui.updates['#ws-company-panel'], /2026-02-01/);
    ui.click({'data-act':'wscompany','data-id':'NASDAQ:MSFT'});
    assert.match(ui.html(), /PHEME financials/);
    assert.match(ui.html(), /CIK=789019/);
    assert.doesNotMatch(ui.html(), /ws-company-fundamentals/);
  }
});

test('Company price and technical panels use IEX history or explicit missing states', async () => {
  const rerender = view => view.click({'data-act':'wsmonitorrange','data-id':'3M'});
  const empty = boot(1440, '?view=trading&workspace=company&company=AAPL&panel=chart', DATA);
  await settle();
  assert.match(empty.html(), /Loading IEX price history|still collecting IEX price history/);
  for (const width of [360,1440]) {
    const nvda = boot(width,'?view=trading&workspace=company&company=NVDA&panel=technicals',{...DATA,...IEX_MARKETS});
    await settle();
    assert.match(nvda.html(), /Technical analysis · NASDAQ:NVDA/);
    assert.match(nvda.html(), /Last trade on IEX/);
    assert.match(nvda.html(), /Calculated by Pheme from 60 daily sessions/, 'indicators start after the possible split');
    assert.match(nvda.html(), /200-day average<\/dt><dd>Needs 200 sessions/);
    assert.doesNotMatch(nvda.html(), /Market History|embed-widget-/);
    nvda.click({'data-act':'wscompany','data-id':'NASDAQ:MSFT'});
    await settle();
    assert.match(nvda.html(), /No IEX trades recorded for MSFT in the 260 trading days/);
    nvda.back('?view=trading&workspace=company&company=NVDA&panel=chart');
    await settle();
    assert.match(nvda.html(), /aria-label="Nvidia daily closes on IEX"/);
  }
  const aapl = boot(1440, '?view=trading&workspace=company&company=AAPL&panel=technicals', {...DATA,...IEX_MARKETS});
  await settle();
  assert.match(aapl.html(), /200-day average<\/dt><dd>\d/);
  assert.match(aapl.html(), /RSI \(14 days\)<\/dt><dd>100\.0 · overbought zone/);
  const lse = boot(1440, '?view=trading&workspace=company&company=LSE:SHEL&panel=chart', {...DATA,...IEX_MARKETS});
  await settle();
  assert.match(lse.html(), /covers US-listed companies/);
  const licensed = boot(1440, '?view=trading&workspace=company&company=AAPL', Object.assign({}, DATA, {
    'assets/company-market-data.json': { status: 'available', quotes: { AAPL: { symbol: 'AAPL', name: 'Apple', price: 200, changePercent: 1.2, currency: 'USD', source: 'Twelve Data' } },
      history: { AAPL: Array.from({length: 60}, (_, i) => ({ date: new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10), close: 150 + i })) }, profiles: {} }
  }));
  await settle();
  licensed.click({'data-act': 'wscompanypanel', 'data-id': 'chart'});
  rerender(licensed);
  assert.match(licensed.html(), /<svg class="ws-chart"[^>]*aria-label="Apple daily closes"/);
});

test('Movers, heatmap and watchlist use the IEX index', async () => {
  const movers = boot(1440, '?view=trading&workspace=movers', {...DATA,...IEX_MARKETS});
  await settle();
  const html = movers.html();
  assert.match(html, /Biggest risers/);
  assert.match(html, /data-id="NASDAQ:AAPL">AAPL<\/button>/);
  assert.doesNotMatch(html, /data-id="NASDAQ:MSFT">MSFT</, 'fewer than 200 IEX trades: excluded');
  const heat = boot(1440, '?view=trading&workspace=heatmap', {...DATA,...IEX_MARKETS});
  await settle();
  heat.click({'data-act':'wsheatrange','data-id':'1M'});
  assert.match(heat.html(), /AAPL<\/span><strong>\+6\.20%/);
});

test('Calendar lists only official sources and filters by region and type', async () => {
  const ui = boot(1440, '?view=trading&workspace=calendar', DATA);
  await settle();
  const links = [...ui.html().matchAll(/<a href="(https:[^"]+)" target="_blank"/g)].map(m => new URL(m[1]).hostname);
  assert.ok(links.length > 5);
  for (const host of links) assert.match(host, /federalreserve\.gov|bankofengland\.co\.uk|ecb\.europa\.eu|boj\.or\.jp|rbi\.org\.in|bls\.gov|ons\.gov\.uk/);
  ui.click({'data-act': 'wscalregion', 'data-id': 'UK'});
  assert.doesNotMatch(ui.html(), /Federal Reserve rate decision/);
  assert.match(ui.html(), /Bank of England rate decision/);
  ui.click({'data-act': 'wscaltype', 'data-id': 'data'});
  assert.doesNotMatch(ui.html(), /Bank of England rate decision/);
});

test('each view has its own address', () => {
  const ui = boot(1440);
  assert.equal(ui.location.search, '');
  ui.click({'data-act': 'view', 'data-view': 'papers'});
  assert.equal(ui.location.search, '?view=newspapers');
  assert.equal(ui.document.title, 'Newspapers — Pheme');
  ui.click({'data-act': 'view', 'data-view': 'saved'});
  assert.equal(ui.location.search, '?view=saved');
  ui.click({'data-act': 'view', 'data-view': 'trading'});
  assert.equal(ui.location.search, '?view=trading');
  ui.click({'data-act': 'wstab', 'data-id': 'news'});
  assert.equal(ui.location.search, '?view=trading&workspace=news');
  assert.equal(ui.document.title, 'Trading: News — Pheme');
  ui.click({'data-act': 'topic', 'data-id': 'uk'});
  assert.equal(ui.location.search, '?topic=uk');
  ui.click({'data-act': 'home'});
  assert.equal(ui.location.search, '');
  assert.deepEqual(ui.entries, ['?view=newspapers', '?view=saved', '?view=trading', '?view=trading&workspace=news', '?topic=uk', '']);
});

test('addresses open the matching view and back/forward restores it', () => {
  assert.match(boot(1440, '?view=trading&workspace=calendar').html(), /<option value="calendar" selected>/);
  assert.match(boot(1440, '?workspace=octal').html(), /<option value="octal" selected>/);
  assert.match(boot(1440, '?view=saved').html(), /aria-current="page"><svg[^]*?<span>Saved stories<\/span>/);
  const ui = boot(1440, '?topic=uk');
  assert.match(ui.html(), /class="sidebar-topic active" href="\?topic=uk"/);
  ui.click({'data-act': 'view', 'data-view': 'trading'});
  ui.back('?topic=uk');
  assert.equal(ui.location.search, '?topic=uk');
  assert.match(ui.html(), /class="sidebar-topic active" href="\?topic=uk"/);
  assert.equal(ui.entries.length, 1, 'restoring an address must not add a history entry');
  assert.equal(boot(1440, '?topic=nonsense').location.search, '', 'unknown topics fall back to home');
});

test('navigation items are links to their views', () => {
  const html = boot(1440).html();
  const nav = html.match(/<nav class="sidebar-nav"[^>]*>(.*?)<\/nav>/s)[1];
  assert.match(nav, /href="\?view=newspapers"/);
  assert.match(nav, /href="\?view=saved"/);
  assert.match(nav, /href="\?view=trading"/);
  assert.match(html, /<a class="sidebar-topic[^"]*" href="\?topic=world"/);
});

test('publisher article return link restores the matching feed and browser history', () => {
  const name = 'The Guardian';
  const article = '?publisher=The+Guardian&article=https%3A%2F%2Fwww.theguardian.com%2Fworld%2Fexample';
  for (const width of [320, 1440]) {
    const ui = boot(width, article);
    assert.match(ui.html(), /<a class="source-reader-back" href="\?publisher=The\+Guardian"/);
    ui.click({'data-act': 'closesourcearticle', 'data-name': name});
    assert.equal(ui.location.search, '?publisher=The+Guardian');
    assert.match(ui.html(), /id="paper-name" tabindex="-1">The Guardian<\/h2>/);
    ui.back(article);
    assert.match(ui.html(), /<span>Back to The Guardian<\/span>/);
  }
});
