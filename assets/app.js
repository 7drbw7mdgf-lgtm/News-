/* Pheme — standalone broadsheet news dashboard. No build step, no dependencies. */
(function () {
  'use strict';

  var D = window.DAYBREAK;
  var app = document.getElementById('app');
  if (!D || !app) return;

  var STORE_KEY = 'daybreak:v2';
  var worldMap;
  var publisherMap;
  var publisherMapLayer;
  var exchangeMap;
  var exchangeMapLayer;
  var worldMarkerLayer;
  var mapPinById = Object.create(null);
  var MARKETS = [
    { id: 'london', city: 'London', index: 'FTSE 100', zone: 'Europe/London', url: 'https://finance.yahoo.com/quote/%5EFTSE/history/' },
    { id: 'newyork', city: 'New York', index: 'S&P 500', zone: 'America/New_York', url: 'https://finance.yahoo.com/quote/%5EGSPC/history/' },
    { id: 'shanghai', city: 'Shanghai', index: 'Shanghai Composite', zone: 'Asia/Shanghai', url: 'https://finance.yahoo.com/quote/000001.SS/history/' },
    { id: 'india', city: 'Mumbai', index: 'NIFTY 50', zone: 'Asia/Kolkata', url: 'https://finance.yahoo.com/quote/%5ENSEI/history/' }
  ];
  var clockFormats = Object.create(null);
  var clockPartsFormats = Object.create(null);
  var marketData = null;
  var marketLoadFailed = false;
  var SEG_ORDER = ['L', 'LL', 'C', 'LR', 'R', 'S'];
  var labelOf = {};
  D.TOPICS.forEach(function (t) { labelOf[t.id] = t.label; });

  var MAP_REGIONS = {
    global: { label: 'Global', bounds: [[-28, -128], [62, 122]], maxZoom: 2 },
    uk: { label: 'UK & Ireland', bounds: [[49.8, -8.2], [56.5, 2.0]], maxZoom: 7 },
    europe: { label: 'Europe', bounds: [[44.8, -6.5], [61.2, 34.5]], maxZoom: 5 },
    mideast: { label: 'Middle East', bounds: [[22.0, 28.0], [39.5, 55.0]], maxZoom: 5 },
    asia: { label: 'Asia-Pacific', bounds: [[-10.0, 98.0], [42.0, 124.0]], maxZoom: 4 },
    americas: { label: 'North America', bounds: [[24.0, -125.5], [43.0, -72.0]], maxZoom: 4 },
    latam: { label: 'Latin America', bounds: [[-22.0, -112.0], [28.0, -42.0]], maxZoom: 4 },
    africa: { label: 'Africa', bounds: [[-31.0, 18.0], [-20.0, 36.0]], maxZoom: 6 }
  };

  /* ---------- state (saved choices persist in this browser) ---------- */
  var state = {
    view: 'briefing', topic: 'all', mapTopic: 'all', reading: null, readingSource: null, paper: null,
    publisherArticle: null,
    settingsOpen: false, searchOpen: false, utilityOpen: null, srcQuery: '', query: '',
    headerPrefs: { showClock: true, markets: ['london', 'newyork', 'shanghai'] },
    marketOpen: null, marketRange: '6M', marketHover: null, tradingMarket: 'london', marketNewsFocus: 'all', marketWatch: ['Apple', 'Microsoft', 'Nvidia'], marketWorkspaceTab: 'overview', marketSearch: '', marketSelectedCompany: 'AAPL', marketCompanyPanel: 'profile',
    monitorRange: '3M', heatRange: '1D', calRegion: 'all', calType: 'all', calPast: false,
    discover: { q: '', exchange: '', sector: '', sort: '', page: 0 },
    saved: {}, added: {}, highlights: {},
    readerPrefs: { theme: 'newsprint', size: 'md', font: 'serif', measure: 'focused', voice: 'ava', rate: 1 },
    readerFocus: false, aaOpen: false, covFilter: 'all', copiedId: null,
    audioOpen: false, audioStoryId: null, audioVoice: 'ava', audioLoading: false, audioError: null,
    audioTime: 0, audioDuration: 0,
    speaking: false, speechRate: 1, speakingIndex: -1
  };
  try {
    var stored = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (!stored) {
      var legacy = JSON.parse(localStorage.getItem('daybreak:v1') || 'null');
      if (legacy) {
        var migrated = {};
        Object.keys(D.LEGACY_IDS || {}).forEach(function (id) {
          if (legacy.saved && legacy.saved[id]) migrated[D.LEGACY_IDS[id]] = true;
        });
        stored = { saved: migrated, added: legacy.added };
      }
    }
    if (stored) {
      if (stored.saved) state.saved = stored.saved;
      if (stored.added) state.added = stored.added;
      if (stored.highlights) state.highlights = stored.highlights;
      if (Array.isArray(stored.marketWatch)) state.marketWatch = stored.marketWatch.filter(function (name) { return typeof name === 'string' && name.length < 55; }).slice(0, 32);
      if (stored.readerPrefs) state.readerPrefs = Object.assign({}, state.readerPrefs, stored.readerPrefs);
      if (state.readerPrefs.rate && [0.9, 1, 1.15, 1.25, 1.5].indexOf(state.readerPrefs.rate) !== -1) {
        state.speechRate = state.readerPrefs.rate;
      }
      if (stored.headerPrefs) {
        if (typeof stored.headerPrefs.showClock === 'boolean') state.headerPrefs.showClock = stored.headerPrefs.showClock;
        if (Array.isArray(stored.headerPrefs.markets)) {
          state.headerPrefs.markets = MARKETS.filter(function (m) { return stored.headerPrefs.markets.indexOf(m.id) !== -1; }).map(function (m) { return m.id; });
        }
      }
    }
  } catch (e) { /* storage unavailable: keep defaults */ }

  function persist() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        saved: state.saved,
        added: state.added,
        highlights: state.highlights,
        readerPrefs: state.readerPrefs,
        headerPrefs: state.headerPrefs,
        marketWatch: state.marketWatch
      }));
    } catch (e) { /* ignore */ }
  }

  /* ---------- helpers ---------- */
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function safeAsset(u) {
    if (!u || typeof u !== 'string') return '';
    if (/^assets\/images\/[a-z0-9._-]+$/i.test(u)) return u;
    if (/^https:\/\//i.test(u)) {
      try {
        var parsed = new URL(u);
        if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) return parsed.href;
      } catch (e) { /* invalid URL */ }
    }
    return '';
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  var ICON = {
    bookmark: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z"></path></svg>',
    bookmarkFilled: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z"></path></svg>',
    search: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path></svg>',
    compare: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="7" height="16" rx="1.5"></rect><rect x="14" y="4" width="7" height="16" rx="1.5"></rect><path d="M5.5 8h2M5.5 11h2M16.5 8h2M16.5 11h2"></path></svg>',
    bookmarkLg: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z"></path></svg>',
    bookmarkLgFilled: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z"></path></svg>',
    close: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"></path></svg>',
    listen: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>',
    play: '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5.2v13.6a1 1 0 0 0 1.52.85l11-6.8a1 1 0 0 0 0-1.7l-11-6.8A1 1 0 0 0 7 5.2z"></path></svg>',
    pause: '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4.5" height="14" rx="1.4"></rect><rect x="13.5" y="5" width="4.5" height="14" rx="1.4"></rect></svg>',
    stop: '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2"></rect></svg>',
    focus: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4"></path></svg>',
    link: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>'
  };

  /* ---------- coverage ---------- */
  var EXCLUDED_FROM_LEANING = ['End Time Headlines'];
  function buildCoverage(id, archived) {
    var flaggedNames = (D.QUESTIONABLE || []).concat(EXCLUDED_FROM_LEANING);
    var rows = (archived || D.COVERAGE[id] || []).map(function (r) {
      var code = D.OUTLETS[r[0]] || 'NC';
      return { name: r[0], date: r[1], url: r[2], title: r[3] || '', code: code,
        excludedFromLeaning: flaggedNames.indexOf(r[0]) !== -1 };
    });
    // Keep every publisher in the source list, but don't allow flagged/fringe
    // or unrated outlets to skew political leaning visualisations.
    var ratedRows = rows.filter(function (r) {
      return !r.excludedFromLeaning && SEG_ORDER.indexOf(r.code) !== -1;
    });
    var counts = {};
    ratedRows.forEach(function (r) { counts[r.code] = (counts[r.code] || 0) + 1; });
    var other = rows.length - ratedRows.length;
    var present = SEG_ORDER.filter(function (k) { return counts[k]; });
    var legend = present.map(function (k) { return { cls: 'c-' + k, label: D.LEAN[k][0], n: counts[k] }; });
    if (other) legend.push({ cls: 'c-O', label: 'Excluded / unrated', n: other });
    var left = (counts.L || 0) + (counts.LL || 0);
    var right = (counts.LR || 0) + (counts.R || 0);
    var centre = counts.C || 0;
    var rated = left + right + centre;
    var note;
    if (!ratedRows.length) note = 'No unflagged outlets with a usable left-right rating.';
    else if (rated < 2) note = 'Too few unflagged politically rated outlets to judge the spread.';
    else if (right === 0 && left > 0) note = 'No right-leaning outlets in the unflagged sample.';
    else if (left === 0 && right > 0) note = 'No left-leaning outlets in the unflagged sample.';
    else if (left === 0 && right === 0) note = 'Only centre-rated outlets in the unflagged sample.';
    else note = 'Leaning mix excludes flagged/fringe and unrated outlets. All original links remain listed.';
    return {
      rows: rows, legend: legend, note: note,
      count: ratedRows.length + ' assessed · ' + other + ' excluded/unrated',
      aria: 'Based on ' + ratedRows.length + ' assessed sources; ' + other + ' excluded or unrated. Coverage mix: ' +
        legend.map(function (l) { return l.n + ' ' + l.label.toLowerCase(); }).join(', ')
    };
  }

  var CURRENT = D.STORIES.map(function (s) {
    var o = Object.assign({}, s);
    o.cov = buildCoverage(s.id);
    return o;
  });
  var FEATURED_STORIES = CURRENT.filter(function (story) { return story.featured !== false; });
  var STORIES = CURRENT.concat((window.DAYBREAK_ARCHIVE || []).map(function (s) {
    return Object.assign({}, s, { cov: buildCoverage(s.id, s.coverage) });
  })).filter(function (s, i, all) {
    return all.findIndex(function (item) { return item.id === s.id; }) === i;
  });
  var byId = Object.create(null);
  STORIES.forEach(function (s) { byId[s.id] = s; });

  function storyHref(id) { return '?story=' + encodeURIComponent(id); }
  function sourceForStory(id, name) {
    var story = byId[id];
    return story && name && story.cov.rows.some(function (r) { return r.name === name; }) ? name : null;
  }
  function sourceHref(id, name) { return storyHref(id) + '&source=' + encodeURIComponent(name); }
  function leavePublisherArticle() {
    state.publisherArticle = null;
  }
  function safeExternalUrl(u) {
    if (!u || typeof u !== 'string' || !/^https:\/\//i.test(u)) return '';
    try {
      var parsed = new URL(u);
      if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) return parsed.href;
    } catch (e) { /* invalid URL */ }
    return '';
  }
  function publisherArticleHref(article, name) {
    var params = new URLSearchParams();
    params.set('publisher', name);
    params.set('article', safeExternalUrl(article.url));
    if (article.title) params.set('title', article.title);
    if (article.published) params.set('published', article.published);
    return '?' + params.toString();
  }
  function nativePublisherArticleLink(article, name, label, cls) {
    var safe = safeExternalUrl(article && article.url);
    if (!safe) return '';
    return '<a class="' + (cls || '') + '" href="' + esc(publisherArticleHref(article, name)) + '" data-act="publisherarticle" data-name="' + esc(name) + '" data-url="' + esc(safe) + '" data-title="' + esc(article.title || '') + '" data-published="' + esc(article.published || '') + '" aria-label="Read ' + esc(article.title || 'publisher article') + ' in Pheme">' + esc(label || 'Read in Pheme') + '</a>';
  }
  function nativePublisherImageLink(article, name, image) {
    var safe = safeExternalUrl(article && article.url);
    if (!safe) return '';
    return '<a class="paper-source-image" href="' + esc(publisherArticleHref(article, name)) + '" data-act="publisherarticle" data-name="' + esc(name) + '" data-url="' + esc(safe) + '" data-title="' + esc(article.title || '') + '" data-published="' + esc(article.published || '') + '" aria-label="Read ' + esc(article.title || 'publisher article') + ' in Pheme"><img src="' + esc(image) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"></a>';
  }
  function originalArticleLink(url, name, label, cls, sameTab) {
    var safe = safeExternalUrl(url);
    if (!safe) return '';
    var navigation = sameTab ? ' rel="noreferrer"' :
      ' target="_blank" rel="noopener noreferrer" aria-label="Read original article on ' + esc(name) + ' (opens in new tab)"';
    return '<a class="' + (cls || '') + '" href="' + esc(safe) + '"' + navigation + '>' + esc(label || 'Read original ↗') + '</a>';
  }
  function nativeSourceLink(s, name, label, cls) {
    return '<a class="' + (cls || '') + '" href="' + esc(sourceHref(s.id, name)) + '" data-act="opensource" data-id="' + esc(s.id) + '" data-source="' + esc(name) + '" aria-label="Read ' + esc(name) + ' coverage in Pheme">' + esc(label || name) + '</a>';
  }
  function compareLink(s, cls, label) {
    return '<a class="' + cls + '" href="' + storyHref(s.id) +
      '" data-act="open" data-id="' + esc(s.id) + '">' + esc(label) + '</a>';
  }
  var audioManifest = null;
  var voiceAudio = typeof Audio !== 'undefined' ? new Audio() : null;
  var pendingSeek = null;
  var deviceNarration = null;

  function buildCacheSuffix() {
    var buildMeta = document.querySelector('meta[name="daybreak-build"]');
    var buildId = buildMeta && buildMeta.getAttribute('content');
    return buildId && buildId !== 'dev' ? '?v=' + encodeURIComponent(buildId) : '';
  }

  function loadAudioManifest() {
    fetch('assets/audio/manifest.json' + buildCacheSuffix(), { cache: 'no-cache' }).then(function (resp) {
      if (!resp.ok) throw new Error('Audio manifest unavailable');
      return resp.json();
    }).then(function (data) {
      if (data && data.stories && Array.isArray(data.voices)) {
        audioManifest = data;
      }
      if (state.reading) render();
    }).catch(function () { /* Browser narration remains available. */ });
  }

  function audioVoices() {
    return (audioManifest && Array.isArray(audioManifest.voices) && audioManifest.voices.length)
      ? audioManifest.voices
      : [
          { id: 'ava', label: 'Ava', accent: 'US', tagline: 'Warm & expressive' },
          { id: 'andrew', label: 'Andrew', accent: 'US', tagline: 'Calm & conversational' },
          { id: 'sonia', label: 'Sonia', accent: 'UK', tagline: 'British Southern · Crisp & warm' },
          { id: 'libby', label: 'Libby', accent: 'UK', tagline: 'British London · Modern & friendly' },
          { id: 'amelia', label: 'Amelia', accent: 'UK', tagline: 'British · Young & expressive' },
          { id: 'allison', label: 'Allison', accent: 'UK', tagline: 'British · Smooth & velvety' },
          { id: 'bradford', label: 'Bradford', accent: 'UK', tagline: 'British · Expressive storyteller' },
          { id: 'sally', label: 'Sally Ford', accent: 'UK', tagline: 'British · Calm & well-spoken' },
          { id: 'emily', label: 'Emily', accent: 'IE', tagline: 'Irish · Warm & lyrical' },
          { id: 'ernesto', label: 'Ernesto', accent: 'MX', tagline: 'Mexican-American · Warm & conversational' },
          { id: 'ximena', label: 'Ximena', accent: 'ES', tagline: 'Spanish English · Warm & natural' },
          { id: 'alvaro', label: 'Alvaro', accent: 'ES', tagline: 'Spanish English · Castilian & clear' }
        ];
  }

  function audioTrackFor(storyId, voiceId) {
    if (!audioManifest || !audioManifest.stories || !audioManifest.stories[storyId]) return null;
    var voices = audioManifest.stories[storyId].voices || {};
    var chosen = voiceId && voices[voiceId] ? voiceId : Object.keys(voices)[0];
    return chosen ? Object.assign({ voiceId: chosen }, voices[chosen]) : null;
  }

  function formatAudioTime(sec) {
    var total = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
    var mins = Math.floor(total / 60);
    var rem = total % 60;
    return mins + ':' + (rem < 10 ? '0' : '') + rem;
  }

  function cueIndexForTime(cues, t) {
    if (!Array.isArray(cues) || !cues.length) return -1;
    var idx = -1;
    for (var i = 0; i < cues.length; i++) {
      if (t + 0.12 >= cues[i]) idx = i;
      else break;
    }
    return idx;
  }

  function applyPlaybackRate(rate) {
    if (!voiceAudio) return;
    voiceAudio.playbackRate = rate;
    if ('preservesPitch' in voiceAudio) voiceAudio.preservesPitch = true;
    if ('mozPreservesPitch' in voiceAudio) voiceAudio.mozPreservesPitch = true;
    if ('webkitPreservesPitch' in voiceAudio) voiceAudio.webkitPreservesPitch = true;
  }

  function stopSpeech() {
    var previousDevice = deviceNarration;
    deviceNarration = null;
    if (previousDevice && window.speechSynthesis) window.speechSynthesis.cancel();
    pendingSeek = null;
    if (voiceAudio) {
      try { voiceAudio.pause(); } catch (e) { /* ignore */ }
      if (state.audioStoryId) {
        try { voiceAudio.currentTime = 0; } catch (e) { /* ignore */ }
      }
    }
    state.speaking = false;
    state.audioLoading = false;
    state.audioOpen = false;
    state.audioStoryId = null;
    state.audioError = null;
    state.speakingIndex = -1;
    state.audioTime = 0;
  }

  function pauseStoryAudio() {
    if (voiceAudio) {
      try { voiceAudio.pause(); } catch (e) { /* ignore */ }
    }
    state.speaking = false;
    state.audioLoading = false;
    syncSpeakingDom();
  }

  function startSpeech(s, opts) {
    if (!s) return;
    opts = opts || {};
    var desiredVoice = opts.voice || state.readerPrefs.voice || 'ava';
    var track = audioTrackFor(s.id, desiredVoice);
    if (!voiceAudio || !track) {
      startBrowserNarration(storyNarration(s));
      return;
    }
    if (deviceNarration || (state.audioStoryId && state.audioStoryId !== s.id)) stopSpeech();
    state.audioOpen = true;
    state.audioError = null;
    var url = 'assets/audio/' + track.file + (track.hash ? '?v=' + encodeURIComponent(track.hash) : '');
    var sameTrack = state.audioStoryId === s.id && state.audioVoice === track.voiceId && voiceAudio.src && voiceAudio.src.indexOf(track.file) !== -1;
    state.audioStoryId = s.id;
    state.audioVoice = track.voiceId;
    state.audioDuration = track.duration || 0;
    if (!sameTrack) {
      state.audioLoading = true;
      state.audioTime = typeof opts.seekTo === 'number' ? opts.seekTo : 0;
      pendingSeek = typeof opts.seekTo === 'number' ? opts.seekTo : null;
      voiceAudio.src = url;
      voiceAudio.load();
    } else if (typeof opts.seekTo === 'number') {
      try { voiceAudio.currentTime = Math.max(0, Math.min(voiceAudio.duration || track.duration || 0, opts.seekTo)); } catch (e) { /* ignore */ }
      state.audioTime = voiceAudio.currentTime || 0;
    }
    applyPlaybackRate(state.speechRate);
    if (opts.autoplay !== false) {
      var p = voiceAudio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(function (error) {
          if (!state.audioOpen || state.audioStoryId !== s.id || state.audioVoice !== track.voiceId || error?.name === 'AbortError') return;
          showAudioError();
        });
      }
    }
    render();
    syncSpeakingDom();
  }

  function showAudioError() {
    if (!state.audioOpen || !state.audioStoryId) return;
    state.speaking = false;
    state.audioLoading = false;
    state.audioError = 'The recorded narration couldn’t play.';
    render();
  }

  if (voiceAudio) {
    voiceAudio.preload = 'metadata';
    voiceAudio.addEventListener('loadedmetadata', function () {
      if (Number.isFinite(voiceAudio.duration) && voiceAudio.duration > 0) {
        state.audioDuration = voiceAudio.duration;
      }
      if (pendingSeek !== null) {
        try {
          voiceAudio.currentTime = Math.max(0, Math.min(state.audioDuration || pendingSeek, pendingSeek));
        } catch (e) { /* ignore */ }
        pendingSeek = null;
      }
      applyPlaybackRate(state.speechRate);
      syncSpeakingDom();
    });
    voiceAudio.addEventListener('waiting', function () {
      state.audioLoading = true;
      syncSpeakingDom();
    });
    voiceAudio.addEventListener('canplay', function () {
      state.audioLoading = false;
      syncSpeakingDom();
    });
    voiceAudio.addEventListener('play', function () {
      if (!state.audioOpen) {
        voiceAudio.pause();
        return;
      }
      state.speaking = true;
      state.audioLoading = false;
      state.audioError = null;
      syncSpeakingDom();
    });
    voiceAudio.addEventListener('pause', function () {
      state.speaking = false;
      syncSpeakingDom();
    });
    voiceAudio.addEventListener('timeupdate', function () {
      state.audioTime = voiceAudio.currentTime || 0;
      if (Number.isFinite(voiceAudio.duration) && voiceAudio.duration > 0) {
        state.audioDuration = voiceAudio.duration;
      }
      var track = state.audioStoryId ? audioTrackFor(state.audioStoryId, state.audioVoice) : null;
      state.speakingIndex = track ? cueIndexForTime(track.cues, state.audioTime) : -1;
      syncSpeakingDom();
    });
    voiceAudio.addEventListener('ended', function () {
      state.speaking = false;
      state.speakingIndex = -1;
      state.audioTime = 0;
      try { voiceAudio.currentTime = 0; } catch (e) { /* ignore */ }
      syncSpeakingDom();
    });
    voiceAudio.addEventListener('error', showAudioError);
  }

  function storyNarration(story) {
    var paragraphs = getArticleParagraphs(story);
    return {
      key: 'story:' + story.id,
      title: story.headline,
      parts: [story.headline].concat(paragraphs.length ? paragraphs : [story.summary])
    };
  }

  function narrationChunks(parts) {
    var chunks = [];
    parts.filter(Boolean).forEach(function (part) {
      var chunk = '';
      part.trim().split(/\s+/).forEach(function (word) {
        var next = chunk ? chunk + ' ' + word : word;
        if (chunk && next.length > 220) {
          chunks.push(chunk);
          next = word;
        }
        chunk = next;
      });
      if (chunk) chunks.push(chunk);
    });
    return chunks;
  }

  function queueBrowserNarration(playback) {
    if (deviceNarration !== playback) return;
    if (playback.index === playback.chunks.length) {
      playback.status = 'finished';
      refreshNarrationDock();
      return;
    }
    try {
      var utterance = new window.SpeechSynthesisUtterance(playback.chunks[playback.index]);
      utterance.lang = 'en-GB';
      utterance.rate = state.speechRate;
      playback.utterance = utterance;
      utterance.onend = function () {
        if (deviceNarration !== playback || playback.utterance !== utterance) return;
        playback.index++;
        queueBrowserNarration(playback);
      };
      utterance.onerror = function () {
        if (deviceNarration !== playback || playback.utterance !== utterance) return;
        playback.status = 'error';
        refreshNarrationDock();
      };
      window.speechSynthesis.speak(utterance);
    } catch (error) {
      playback.status = 'error';
      refreshNarrationDock();
    }
  }

  function toggleBrowserNarration() {
    var playback = deviceNarration;
    if (!playback) return;
    var engine = window.speechSynthesis;
    if (playback.status === 'playing') {
      playback.status = 'paused';
      engine.pause();
    } else if (playback.status === 'paused') {
      playback.status = 'playing';
      engine.resume();
    } else if (playback.status === 'finished') {
      playback.status = 'playing';
      playback.index = 0;
      queueBrowserNarration(playback);
    }
    refreshNarrationDock();
  }

  function startBrowserNarration(target) {
    if (deviceNarration?.key === target.key && deviceNarration.status !== 'error') {
      toggleBrowserNarration();
      return;
    }
    var updateReader = state.audioOpen && state.audioStoryId === state.reading;
    stopSpeech();
    var chunks = narrationChunks(target.parts);
    var supported = window.speechSynthesis && window.SpeechSynthesisUtterance && chunks.length;
    deviceNarration = { key: target.key, title: target.title, chunks: chunks, index: 0, status: supported ? 'playing' : 'error' };
    if (supported) {
      if (window.speechSynthesis.paused) window.speechSynthesis.resume();
      queueBrowserNarration(deviceNarration);
    }
    if (updateReader) render();
    else refreshNarrationDock();
  }

  function playStoryNarration(story) {
    if (!story) return;
    if (deviceNarration?.key === 'story:' + story.id && deviceNarration.status !== 'error') toggleBrowserNarration();
    else if (state.speaking && state.audioStoryId === story.id) pauseStoryAudio();
    else startSpeech(story);
  }

  function readAloudButton(action, attrs, title, className, iconOnly, label) {
    label = label || 'Read aloud';
    return '<button type="button" class="narrate-action ' + className + '" data-act="' + action + '"' +
      attrs + ' aria-label="' + esc(label + ' — ' + title) + '" title="' + esc(label) + '">' +
      ICON.listen + (iconOnly ? '' : '<span>' + esc(label) + '</span>') + '</button>';
  }

  function storyListenButton(story, iconOnly) {
    return readAloudButton('readstory', ' data-id="' + esc(story.id) + '"', story.headline, iconOnly ? 'tool-btn' : 'outline-sm', iconOnly);
  }

  function publisherListenButton(article, publisher, className, iconOnly, label) {
    var url = safeExternalUrl(article?.url);
    if (!url) return '';
    var title = article.title || publisher;
    var attrs = ' data-name="' + esc(publisher) + '" data-url="' + esc(url) + '" data-title="' + esc(title) + '"';
    return readAloudButton('readpublisher', attrs, title, className || 'outline-sm', iconOnly, label);
  }

  function playPublisherNarration(button) {
    var name = button.getAttribute('data-name');
    var url = safeExternalUrl(button.getAttribute('data-url'));
    if (!url) return;
    var article = publisherArticleFor(name, url);
    var title = article?.title || button.getAttribute('data-title') || name;
    var text = article?.readerPreview || article?.summary || '';
    var entry = state.publisherArticle;
    var exactReader = entry?.name === name && normalizedPublisherArticleUrl(entry.url) === normalizedPublisherArticleUrl(url);
    if (exactReader) {
      var heading = app.querySelector('#source-reader-title');
      var content = app.querySelector('.source-reader-body > .source-reader-content');
      if (heading) title = heading.textContent || title;
      if (content && !content.querySelector('.notice')) text = content.innerText || content.textContent || '';
    }
    startBrowserNarration({
      key: JSON.stringify([name, normalizedPublisherArticleUrl(url), exactReader]),
      title: title,
      parts: [title].concat(text.split(/\n\s*\n/))
    });
  }

  function changeStory(id, source) {
    stopSpeech();
    state.publisherArticle = null;
    state.reading = id;
    state.readingSource = sourceForStory(id, source);
    state.covFilter = 'all';
    state.aaOpen = false;
    state.copiedId = null;
    if (!id) state.readerFocus = false;
  }
  /* ---------- addresses: every view has its own URL ----------
     /                         home (all topics)
     ?topic=uk                 a topic desk;  &q=…  a search
     ?view=newspapers          newspaper directory;  &country=NAME  a country or territory
     ?publisher=NAME           one newspaper
     ?view=saved               saved stories
     ?view=trading             Trading;  &workspace=TAB  a Trading tab;  &company=SYMBOL
     ?story=ID[&source=NAME]   a story (unchanged)
     ?publisher=NAME&article=… a publisher article (unchanged)
     render() keeps the address in step with what is on screen. */
  var urlMode = 'replace';
  function topicExists(id) { return D.TOPICS.some(function (t) { return t.id === id; }); }
  function cleanSymbol(v) {
    v = String(v || '').trim().toUpperCase();
    return v && v.length <= 24 && /^[A-Z0-9._:-]+$/.test(v) ? v : '';
  }
  function viewHref(view, opts) {
    opts = opts || {};
    var p = new URLSearchParams();
    if (view === 'papers') {
      if (opts.paper) p.set('publisher', opts.paper); else p.set('view', 'newspapers');
      if (opts.country) p.set('country', opts.country);
    } else if (view === 'saved') {
      p.set('view', 'saved');
    } else if (view === 'trading') {
      p.set('view', 'trading');
      if (opts.workspace && opts.workspace !== 'overview') p.set('workspace', opts.workspace);
      if ((opts.workspace === 'company' || opts.workspace === 'octal' || opts.workspace === 'tradingview') && opts.company) p.set('company', opts.company);
      if (opts.workspace === 'company' && opts.companyPanel && opts.companyPanel !== 'profile') p.set('panel', opts.companyPanel);
    } else {
      if (opts.topic && opts.topic !== 'all') p.set('topic', opts.topic);
      if (opts.query && opts.query.trim()) p.set('q', opts.query.trim());
    }
    var qs = p.toString();
    return qs ? '?' + qs : location.pathname;
  }
  function currentHref() {
    if (state.publisherArticle) return publisherArticleHref(state.publisherArticle, state.publisherArticle.name);
    if (state.reading) return state.readingSource ? sourceHref(state.reading, state.readingSource) : storyHref(state.reading);
    return viewHref(state.view, {
      paper: state.paper, workspace: state.marketWorkspaceTab, company: state.marketSelectedCompany, companyPanel: state.marketCompanyPanel,
      topic: state.topic, query: state.query, country: paperDirectoryCountry
    });
  }
  function syncUrl() {
    var target = currentHref();
    var search = target.charAt(0) === '?' ? target : '';
    var mode = urlMode;
    urlMode = 'push';
    if (new URLSearchParams(location.search).toString() === new URLSearchParams(search).toString()) return;
    if (mode === 'replace') history.replaceState(null, '', target + (location.hash || ''));
    else history.pushState(null, '', target);
  }
  function syncTitle() {
    var reading = state.reading && byId[state.reading];
    var title = 'Pheme — your news briefing';
    if (state.publisherArticle) title = (state.publisherArticle.title || state.publisherArticle.name) + ' — Pheme';
    else if (reading) title = reading.headline + ' — Pheme';
    else if (state.view === 'papers') title = (state.paper || 'Newspapers') + ' — Pheme';
    else if (state.view === 'saved') title = 'Saved stories — Pheme';
    else if (state.view === 'trading') {
      var ws = MARKET_WORKSPACES.find(function (w) { return w.id === state.marketWorkspaceTab; });
      title = 'Trading' + (ws && ws.id !== 'overview' ? ': ' + ws.label : '') + ' — Pheme';
    } else if (state.topic !== 'all' && labelOf[state.topic]) title = labelOf[state.topic] + ' — Pheme';
    if (document.title !== title) document.title = title;
  }
  function applyRoute(params) {
    var id = params.get('story');
    var publisher = params.get('publisher');
    var articleUrl = safeExternalUrl(params.get('article'));
    var view = params.get('view');
    var workspace = params.get('workspace');
    if (workspace === 'evidence' || workspace === 'resources') workspace = 'octal';
    var country = (params.get('country') || '').slice(0, 80);
    if (paperDirectoryCountry !== country) paperDirectoryPage = 0;
    paperDirectoryCountry = country;
    state.publisherArticle = publisher && articleUrl ? {
      name: publisher, url: articleUrl, title: params.get('title') || '',
      published: params.get('published') || ''
    } : null;
    state.reading = !state.publisherArticle && byId[id] ? id : null;
    state.readingSource = sourceForStory(state.reading, params.get('source'));
    if (publisher) {
      state.view = 'papers'; state.paper = publisher;
    } else if (state.reading) {
      state.view = 'briefing';
    } else if (view === 'newspapers') {
      state.view = 'papers'; state.paper = null;
    } else if (view === 'saved') {
      state.view = 'saved';
    } else if (view === 'trading' || isMarketWorkspace(workspace)) {
      state.view = 'trading';
      state.marketWorkspaceTab = isMarketWorkspace(workspace) ? workspace : 'overview';
      var company = cleanSymbol(params.get('company'));
      if (company && (state.marketWorkspaceTab === 'company' || state.marketWorkspaceTab === 'octal' || state.marketWorkspaceTab === 'tradingview')) state.marketSelectedCompany = company;
      if (state.marketWorkspaceTab === 'company') {
        var requestedPanel = params.get('panel');
        state.marketCompanyPanel = ['profile','chart','technicals','financials'].indexOf(requestedPanel) !== -1 ? requestedPanel : 'profile';
      }
    } else {
      state.view = 'briefing';
    }
    var topic = params.get('topic');
    state.topic = state.view === 'briefing' && topic && topicExists(topic) ? topic : 'all';
    state.query = state.view === 'briefing' ? (params.get('q') || '') : '';
    state.searchOpen = !!state.query.trim();
    if (!state.reading) state.readerFocus = false;
    state.aaOpen = false;
  }
  function followInApp(e) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button > 0) return false;
    if (e.preventDefault) e.preventDefault();
    return true;
  }
  window.addEventListener('popstate', function () {
    stopSpeech();
    applyRoute(new URLSearchParams(location.search));
    urlMode = 'replace';
    render({ closeMobileMenu: true });
  });

  function covBar(cov, full) {
    return '<div class="covbar' + (full ? ' full' : '') + '" role="img" aria-label="' + esc(cov.aria) + '">' +
      cov.legend.map(function (l) { return '<span class="seg ' + l.cls + '" style="flex-grow:' + l.n + '"></span>'; }).join('') +
      '</div>';
  }
  function leanBadge(name) {
    var code = D.OUTLETS[name] || 'NC';
    var lean = D.LEAN[code] || D.LEAN.NC;
    var flagged = (D.QUESTIONABLE || []).concat(EXCLUDED_FROM_LEANING).indexOf(name) !== -1;
    return '<span class="lean lb-' + (D.LEAN[code] ? code : 'NC') + '" title="Media Bias/Fact Check: ' + esc(lean[1]) + (flagged ? ' · rated a questionable source' : '') + '">' +
      esc(lean[0]) + (flagged ? ' <span aria-hidden="true">⚠</span><span class="sr-only">(questionable source)</span>' : '') + '</span>';
  }
  function saveBtn(s) {
    var on = !!state.saved[s.id];
    return '<button class="save-link' + (on ? ' on' : '') + '" data-act="save" data-id="' + esc(s.id) + '" aria-pressed="' + on + '">' +
      (on ? ICON.bookmarkFilled : ICON.bookmark) + (on ? 'Saved' : 'Save') + '</button>';
  }

  /* Icon toolbar for story cards: compare coverage + save */
  function storyTools(s, saveOnly) {
    var on = !!state.saved[s.id];
    var n = s.cov.rows.length;
    var compareLabel = 'Compare coverage (' + plural(n, 'source', 'sources') + ')';
    var saveLabel = on ? 'Remove from saved' : 'Save story';
    return '<div class="story-tools" role="toolbar" aria-label="Story actions">' +
      (saveOnly ? '' : '<a class="tool-btn" href="' + storyHref(s.id) + '" data-act="open" data-id="' + esc(s.id) + '" aria-label="' + esc(compareLabel) + '" title="' + esc(compareLabel) + '">' +
        ICON.compare + '<span class="tool-count" aria-hidden="true">' + n + '</span></a>') +
      storyListenButton(s, true) +
      '<button class="tool-btn' + (on ? ' on' : '') + '" data-act="save" data-id="' + esc(s.id) + '" aria-pressed="' + on + '" aria-label="' + saveLabel + '" title="' + saveLabel + '">' +
        (on ? ICON.bookmarkLgFilled : ICON.bookmarkLg) + '</button>' +
      '</div>';
  }

  /* ---------- followed papers & catalogue ---------- */
  function catalogue() {
    var base = {};
    D.FOLLOWED.forEach(function (f) { base[f.name] = true; });
    return D.CATALOG.filter(function (r) { return !base[r[1]]; }).map(function (r) {
      var cat = D.CATS[r[2]];
      return { id: r[0], name: r[1], topic: cat.topic, catLabel: cat.label, paywall: !!r[3] };
    });
  }
  var CATALOGUE = catalogue();
  function followed() {
    return D.FOLLOWED.concat(CATALOGUE.filter(function (c) { return state.added[c.id]; })
      .map(function (c) { return { name: c.name, topic: c.topic, paywall: c.paywall }; }));
  }

  function matchesQuery(s) {
    var q = state.query.trim().toLowerCase();
    if (!q) return true;
    return (s.headline + ' ' + s.summary + ' ' + s.source + ' ' + labelOf[s.topic]).toLowerCase().indexOf(q) !== -1;
  }

  function displayDate() {
    return (D.META.dateLabel || '').replace(/\s+\d{4}$/, '');
  }

  function clockText(zone) {
    if (!clockFormats[zone]) clockFormats[zone] = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    return clockFormats[zone].format(new Date());
  }

  function clockParts(zone, now) {
    if (!clockPartsFormats[zone]) clockPartsFormats[zone] = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    return clockPartsFormats[zone].formatToParts(now || new Date()).reduce(function (parts, item) {
      if (item.type === 'hour' || item.type === 'minute' || item.type === 'second') parts[item.type] = Number(item.value);
      return parts;
    }, {});
  }

  function clockAngle(parts, hand) {
    if (hand === 'hour') return ((parts.hour % 12) + parts.minute / 60) * 30;
    if (hand === 'minute') return (parts.minute + parts.second / 60) * 6;
    return parts.second * 6;
  }

  function renderAnalogClock(city, zone) {
    var parts = clockParts(zone);
    return '<div class="world-clock" data-analog-clock-zone="' + zone + '">' +
      '<span class="world-clock-face" role="img" aria-label="' + esc(city + ' local time, ' + clockText(zone)) + '">' +
      '<span class="world-clock-hand world-clock-hour" data-clock-hand="hour" style="--hand-angle:' + clockAngle(parts, 'hour') + 'deg"></span>' +
      '<span class="world-clock-hand world-clock-minute" data-clock-hand="minute" style="--hand-angle:' + clockAngle(parts, 'minute') + 'deg"></span>' +
      '<span class="world-clock-hand world-clock-second" data-clock-hand="second" style="--hand-angle:' + clockAngle(parts, 'second') + 'deg"></span>' +
      '<span class="world-clock-pin"></span></span>' +
      '<span class="world-clock-copy"><span class="world-clock-city">' + esc(city) + '</span>' +
      '<time class="world-clock-time" data-clock-zone="' + zone + '">' + clockText(zone) + '</time></span></div>';
  }

  function renderWorldClocks() {
    if (!state.headerPrefs.showClock) return '';
    return '<div class="world-clock-strip" aria-label="World clocks">' +
      renderAnalogClock('London', 'Europe/London') +
      renderAnalogClock('New York', 'America/New_York') +
      renderAnalogClock('Shanghai', 'Asia/Shanghai') + '</div>';
  }

  function renderClock(zone, label) {
    return '<time class="header-clock" data-clock-zone="' + zone + '" aria-label="' + esc(label) + '">' + clockText(zone) + '</time>';
  }

  function updateClocks() {
    var now = new Date();
    app.querySelectorAll('[data-clock-zone]').forEach(function (el) { el.textContent = clockFormats[el.getAttribute('data-clock-zone')] ? clockFormats[el.getAttribute('data-clock-zone')].format(now) : clockText(el.getAttribute('data-clock-zone')); });
    app.querySelectorAll('[data-analog-clock-zone]').forEach(function (clock) {
      var zone = clock.getAttribute('data-analog-clock-zone'), parts = clockParts(zone, now);
      clock.querySelectorAll('[data-clock-hand]').forEach(function (hand) {
        hand.style.setProperty('--hand-angle', clockAngle(parts, hand.getAttribute('data-clock-hand')) + 'deg');
      });
      var face = clock.querySelector('.world-clock-face');
      if (face) face.setAttribute('aria-label', clock.querySelector('.world-clock-city').textContent + ' local time, ' + clockText(zone));
    });
  }

  function marketNumber(value) { return value.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function marketDate(date, long) { return new Date(date + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: long ? 'numeric' : undefined, timeZone: 'UTC' }); }
  function marketPoints(id) { return marketData && marketData.markets[id] ? marketData.markets[id].points : []; }
  function marketChange(points) {
    var change = points.length > 1 ? (points[points.length - 1].close / points[points.length - 2].close - 1) * 100 : 0;
    return '<span class="market-change ' + (change >= 0 ? 'market-up' : 'market-down') + '">' + (change >= 0 ? '+' : '') + change.toFixed(2) + '%</span>';
  }
  function chartGeometry(points, width, height, inset) {
    var values = points.map(function (p) { return p.close; });
    var min = Math.min.apply(null, values), max = Math.max.apply(null, values);
    var padding = (max - min) * .1 || max * .01;
    min -= padding; max += padding;
    var coords = points.map(function (p, i) {
      return { x: inset.left + i / Math.max(1, points.length - 1) * (width - inset.left - inset.right), y: inset.top + (max - p.close) / (max - min) * (height - inset.top - inset.bottom) };
    });
    var line = coords.map(function (p, i) { return (i ? 'L' : 'M') + p.x.toFixed(2) + ',' + p.y.toFixed(2); }).join(' ');
    var baseline = height - inset.bottom;
    return { coords: coords, min: min, max: max, line: line, area: line + ' L' + coords[coords.length - 1].x.toFixed(2) + ',' + baseline + ' L' + coords[0].x.toFixed(2) + ',' + baseline + ' Z' };
  }

  function renderSparkline(points) {
    var sample = points.slice(-30);
    if (sample.length < 2) return '';
    var geometry = chartGeometry(sample, 240, 48, { left: 2, right: 2, top: 3, bottom: 3 });
    return '<svg class="market-sparkline" viewBox="0 0 240 48" preserveAspectRatio="none" aria-hidden="true"><path d="' + geometry.area + '" fill="currentColor" opacity=".06"></path><path d="' + geometry.line + '" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke"></path></svg>';
  }

  function displayedMarketPoints() {
    var points = marketPoints(state.marketOpen);
    if (!points.length) return points;
    var days = { '1M': 30, '3M': 90, '6M': 180, '1Y': 366 }[state.marketRange] || 180;
    var cutoff = new Date(points[points.length - 1].date + 'T00:00:00Z');
    cutoff.setUTCDate(cutoff.getUTCDate() - days);
    var date = cutoff.toISOString().slice(0, 10);
    return points.filter(function (p) { return p.date >= date; });
  }

  function renderMarketDialog() {
    if (!state.marketOpen) return '';
    var market = MARKETS.find(function (m) { return m.id === state.marketOpen; });
    var points = displayedMarketPoints();
    var allPoints = marketPoints(market.id);
    var chart = '';
    if (points.length > 1) {
      var geometry = chartGeometry(points, 1000, 380, { left: 110, right: 24, top: 20, bottom: 40 });
      var grid = [0, 1, 2, 3, 4].map(function (n) {
        var y = 20 + n * 80;
        var value = geometry.max - n / 4 * (geometry.max - geometry.min);
        return '<line x1="110" x2="976" y1="' + y + '" y2="' + y + '" class="market-gridline"></line><text x="98" y="' + (y + 5) + '" text-anchor="end" class="market-axis">' + marketNumber(value) + '</text>';
      }).join('');
      var axis = [0, Math.floor((points.length - 1) / 2), points.length - 1].map(function (i, n) {
        return '<text x="' + geometry.coords[i].x + '" y="372" text-anchor="' + (n === 0 ? 'start' : n === 2 ? 'end' : 'middle') + '" class="market-axis">' + marketDate(points[i].date) + '</text>';
      }).join('');
      var hovered = state.marketHover === null ? points.length - 1 : Math.max(0, Math.min(points.length - 1, state.marketHover));
      var selected = points[hovered], pos = geometry.coords[hovered];
      chart = '<div class="market-readout" id="market-readout" aria-live="polite">' + marketDate(selected.date, true) + ' · ' + marketNumber(selected.close) + ' points</div>' +
        '<div class="market-plot" tabindex="0" role="group" aria-label="Interactive ' + esc(market.index) + ' chart. Use left and right arrow keys to explore daily values."><svg viewBox="0 0 1000 380" preserveAspectRatio="none" role="img" aria-label="Daily ' + esc(market.index) + ' values from ' + marketDate(points[0].date, true) + ' to ' + marketDate(points[points.length - 1].date, true) + '">' +
        '<defs><linearGradient id="market-area" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#7961C8" stop-opacity=".22"></stop><stop offset="100%" stop-color="#7961C8" stop-opacity="0"></stop></linearGradient></defs>' + grid +
        '<path d="' + geometry.area + '" fill="url(#market-area)"></path><path d="' + geometry.line + '" fill="none" stroke="#7961C8" stroke-width="2.5" vector-effect="non-scaling-stroke"></path>' +
        '<line id="market-crosshair" x1="' + pos.x + '" x2="' + pos.x + '" y1="20" y2="340" class="market-crosshair"></line><circle id="market-point" cx="' + pos.x + '" cy="' + pos.y + '" r="5" fill="#7961C8" stroke="white" stroke-width="2"></circle>' + axis + '</svg></div><div class="market-mobile-dates"><span>' + marketDate(points[0].date) + '</span><span>' + marketDate(points[points.length - 1].date) + '</span></div>' +
        '<p class="market-chart-hint">Move across the chart, or focus it and use the arrow keys, to explore daily values.</p>';
    } else {
      chart = '<div class="market-chart-empty">' + (marketLoadFailed ? 'Market data is temporarily unavailable.' : 'Loading daily market data…') + '<button class="outline-sm" data-act="retrymarkets">Retry</button></div>';
    }
    return '<div class="market-backdrop" data-act="closemarket"></div><section class="market-dialog" role="dialog" aria-modal="true" aria-labelledby="market-dialog-title" id="market-dialog" tabindex="-1"><header class="market-dialog-head"><div><p>' + market.city + '</p><h2 id="market-dialog-title">' + esc(market.index) + '</h2></div><button class="search-toggle" data-act="closemarket" aria-label="Close market chart">' + ICON.close + '</button></header>' +
      '<div class="market-dialog-body"><div class="market-dialog-summary">' + (allPoints.length ? '<strong>' + marketNumber(allPoints[allPoints.length - 1].close) + '<small> points</small></strong>' + marketChange(allPoints) + '<span>Latest daily close · ' + marketDate(allPoints[allPoints.length - 1].date, true) + '</span>' : '') + '</div><div class="market-range" role="group" aria-label="Chart date range">' +
      ['1M', '3M', '6M', '1Y'].map(function (range) { return '<button id="market-range-' + range + '" data-act="marketrange" data-id="' + range + '" aria-pressed="' + (state.marketRange === range) + '">' + range + '</button>'; }).join('') + '</div>' + chart +
      '<p class="market-source">Completed daily sessions · Source: <a href="' + market.url + '" target="_blank" rel="noopener noreferrer">Yahoo Finance</a>. Daily change compares the latest two closes. Refreshed automatically; this is not a live feed.</p></div></section>';
  }

  function setMarketHover(index) {
    var points = displayedMarketPoints();
    if (points.length < 2) return;
    index = Math.max(0, Math.min(points.length - 1, index));
    if (state.marketHover === index) return;
    state.marketHover = index;
    var geometry = chartGeometry(points, 1000, 380, { left: 110, right: 24, top: 20, bottom: 40 });
    var pos = geometry.coords[index];
    var line = document.getElementById('market-crosshair'), dot = document.getElementById('market-point');
    if (line) { line.setAttribute('x1', pos.x); line.setAttribute('x2', pos.x); }
    if (dot) { dot.setAttribute('cx', pos.x); dot.setAttribute('cy', pos.y); }
    var readout = document.getElementById('market-readout');
    if (readout) readout.textContent = marketDate(points[index].date, true) + ' · ' + marketNumber(points[index].close) + ' points';
  }

  function loadMarketData() {
    marketLoadFailed = false;
    var buildMeta = document.querySelector('meta[name="daybreak-build"]');
    var buildId = buildMeta && buildMeta.getAttribute('content');
    var url = 'assets/markets.json' + (buildId && buildId !== 'dev' ? '?v=' + encodeURIComponent(buildId) : '');
    fetch(url, { cache: 'no-cache' }).then(function (response) {
      if (!response.ok) throw new Error('Market data request failed');
      return response.json();
    }).then(function (data) {
      if (!data || !data.markets) throw new Error('Invalid market data');
      ['london', 'newyork', 'shanghai'].forEach(function (id) {
        var series = data.markets[id] && data.markets[id].points;
        if (!Array.isArray(series) || series.length < 2 || !series.every(function (p, i) {
          return /^\d{4}-\d{2}-\d{2}$/.test(p.date) && Number.isFinite(p.close) && p.close > 0 && (!i || p.date > series[i - 1].date);
        })) throw new Error('Invalid market series');
      });
      if (data.markets.india && (!Array.isArray(data.markets.india.points) ||
          data.markets.india.points.length < 2 ||
          !data.markets.india.points.every(function (p, i, a) {
            return /^\d{4}-\d{2}-\d{2}$/.test(p.date) && Number.isFinite(p.close) && p.close > 0 &&
              (!i || p.date > a[i - 1].date);
          }))) throw new Error('Invalid NIFTY 50 series');
      marketData = data;
      render();
    }).catch(function () { marketLoadFailed = true; render(); });
  }

  function renderMarkets() {
    var selected = MARKETS.filter(function (m) { return state.headerPrefs.markets.indexOf(m.id) !== -1; });
    if (!selected.length) return '<section class="market-strip market-empty" aria-label="Stock market widgets"><p class="notice">No exchanges selected. <button data-act="settings">Choose exchanges in Settings</button></p></section>';
    var key = selected.map(function (m) { return m.id; }).join(',') + ':' + state.headerPrefs.showClock + ':' + (marketData ? marketData.updatedAt : marketLoadFailed ? 'unavailable' : 'loading');
    var existing = document.getElementById('market-widgets');
    if (existing && existing.getAttribute('data-markets') === key) return '<div id="market-widgets" data-markets="' + key + '"></div>';
    return '<section id="market-widgets" class="market-strip" aria-label="Stock market widgets" data-markets="' + key + '">' +
      '<div class="market-grid">' + selected.map(function (m) {
        var points = marketPoints(m.id);
        var last = points[points.length - 1];
        return '<button id="market-card-' + m.id + '" class="market-widget native-market" data-act="openmarket" data-id="' + m.id + '" aria-label="Open ' + esc(m.index) + ' interactive chart"><span class="market-heading"><span class="market-city">' + m.city + '<span>' + esc(m.index) + '</span></span>' +
          (state.headerPrefs.showClock ? renderClock(m.zone, m.city + ' time') : '') + '</span>' +
          (last ? '<span class="market-quote"><strong>' + marketNumber(last.close) + '</strong>' + marketChange(points) + '</span>' + renderSparkline(points) + '<span class="market-card-foot">' + marketDate(last.date) + ' · Daily close <span>Explore chart</span></span>' : '<span class="market-pending">' + (marketLoadFailed ? 'Data unavailable · Click to retry' : 'Loading market data…') + '</span>') + '</button>';
      }).join('') + '</div><p class="market-note">Daily index closes · Select a market to explore its chart. <button data-act="settings">Customise widgets</button></p></section>';
  }

  function renderHeaderMenu(id, label) {
    var open = state.utilityOpen === id;
    return '<div class="header-menu"><button id="menu-toggle-' + id + '" class="tab tab-subtle menu-toggle' + (open ? ' on' : '') + '" data-act="headermenu" data-id="' + id + '" aria-expanded="' + open + '" aria-controls="menu-' + id + '">' + label + '<span aria-hidden="true">⌄</span></button>' +
      (open ? '<section id="menu-' + id + '" class="header-dropdown" role="dialog" aria-labelledby="menu-title-' + id + '" tabindex="-1">' + renderHeaderMenuContent(id) + '</section>' : '') + '</div>';
  }

  function navIcon(path) {
    return '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + path + '"></path></svg>';
  }

  function renderMainNavigation(className) {
    var savedCount = STORIES.filter(function (s) { return state.saved[s.id]; }).length;
    var destinations = [
      { label: 'Home', action: 'home', href: location.pathname, active: state.view === 'briefing' && state.topic === 'all', icon: navIcon('M3 10 12 3l9 7v11h-6v-7H9v7H3z') },
      { label: 'Newspapers', view: 'papers', icon: navIcon('M4 3h16v18H4zM8 7h8M8 11h8M8 15h3m3 0h2') },
      { label: 'Saved stories', view: 'saved', icon: ICON.bookmarkLg },
      { label: 'Trading', view: 'trading', icon: navIcon('M3 18h3l4-7 4 4 6-10m-1 0h1v1') }
    ];
    return '<nav class="' + className + '" aria-label="Main">' + destinations.map(function (item) {
      var active = !state.reading && !state.publisherArticle && (item.active || item.view === state.view);
      var count = item.view === 'saved' && savedCount ? '<span class="sidebar-count">' + savedCount + '</span>' : '';
      var href = item.href || viewHref(item.view, item.view === 'trading' ? {} : { paper: null });
      return '<a class="sidebar-link' + (active ? ' active' : '') + '" href="' + esc(href) +
        '" data-act="' + (item.action || 'view') + '"' + (item.view ? ' data-view="' + item.view + '"' : '') +
        (active ? ' aria-current="page"' : '') + '>' + item.icon + '<span>' + item.label + '</span>' + count + '</a>';
    }).join('') + '</nav>';
  }

  function renderTopicNavigation(className) {
    var topicFilters = [{ id: 'all', label: 'All' }].concat(D.TOPICS).map(function (topic) {
      var count = topic.id === 'all' ? FEATURED_STORIES.length : CURRENT.filter(function (story) { return story.topic === topic.id; }).length;
      var on = state.view === 'briefing' && state.topic === topic.id;
      return '<a class="sidebar-topic' + (on ? ' active' : '') + '" href="' + esc(viewHref('briefing', { topic: topic.id })) + '" data-act="topic" data-id="' + esc(topic.id) + '"' + (on ? ' aria-current="page"' : '') + '><span>' + esc(topic.label) + '</span><span class="sidebar-topic-count">' + count + '</span></a>';
    }).join('');
    return '<nav class="' + className + '" aria-label="Filter stories by topic"><span class="sidebar-topic-heading">Topics</span>' + topicFilters + '</nav>';
  }

  function renderSidebar() {
    return '<aside class="dashboard-sidebar" aria-label="Main navigation"><a class="sidebar-brand" href="' + esc(location.pathname) + '" data-act="home" aria-label="Pheme home"><img src="assets/images/pheme-logo.png" width="56" height="56" alt=""></a>' +
      renderMainNavigation('sidebar-nav') + renderTopicNavigation('sidebar-topic-nav') + '</aside>';
  }

  function renderMobileNavigation(open) {
    return '<details id="mobile-menu" class="mobile-menu"' + (open ? ' open' : '') + '><summary id="mobile-menu-toggle" aria-label="Menu">' +
      navIcon('M4 6h16M4 12h16M4 18h16') + '</summary><div class="mobile-menu-panel">' +
      '<div class="hamburger-utilities" aria-label="Pheme tools">' + renderHeaderMenu('digest', 'Digest') + renderHeaderMenu('coverage', 'Coverage') + renderHeaderMenu('newspapers', 'Newspapers') + '</div>' +
      renderMainNavigation('mobile-menu-nav') + renderTopicNavigation('mobile-menu-topics') +
      renderWorldClocks() + '</div></details>';
  }

  function dashboardImage(s, cls) {
    var src = safeAsset(s.image);
    return src ? '<button class="dashboard-image ' + (cls || '') + '" data-act="open" data-id="' + esc(s.id) + '" aria-label="Open ' + esc(s.headline) + '"><img src="' + esc(src) + '" alt="' + esc(s.imageAlt || s.headline) + '" loading="lazy" decoding="async" referrerpolicy="no-referrer"></button>' : '';
  }

  function renderChannels() {
    var names = ['BBC News', 'The Guardian', 'Sky News', 'Al Jazeera English', 'Financial Times', 'The Economist'];
    var available = followed();
    return '<section class="channel-section" aria-labelledby="channels-title"><div class="dashboard-section-head"><h1 id="channels-title">Explore newspapers</h1><button class="section-action" data-act="view" data-view="papers">View all</button></div><div class="channel-grid">' +
      names.filter(function (name) { return available.some(function (p) { return p.name === name; }); }).map(function (name) {
        return '<button class="channel-tile" data-act="paper" data-name="' + esc(name) + '">' +
          '<span class="channel-logo">' + newspaperWordmark(name) + '</span><span>' + esc(name) + '</span></button>';
      }).join('') + '</div></section>';
  }

  function renderQuickStory(s) {
    return '<article class="quick-story">' + dashboardImage(s, 'quick-image') + '<div class="quick-story-copy"><h3><button class="storybtn" data-act="open" data-id="' + esc(s.id) + '">' + esc(s.headline) + '</button></h3><div class="quick-meta"><span class="publisher-tag">' + esc(s.source) + '</span><span>' + esc(s.time) + '</span></div><div class="quick-story-tools"><span>' + esc(s.cov.count) + '</span>' + storyTools(s, true) + '</div></div></article>';
  }

  function renderDashboardCard(s) {
    return '<article class="news-card">' + dashboardImage(s) + '<div class="news-card-copy"><div class="news-card-meta"><span class="publisher-tag">' + esc(s.source) + '</span><span>' + esc(s.time) + '</span></div><h3><button class="storybtn" data-act="open" data-id="' + esc(s.id) + '">' + esc(s.headline) + '</button></h3><p>' + esc(s.summary) + '</p><div class="card-coverage">' + covBar(s.cov) + '<span>' + esc(s.cov.count) + '</span></div><div class="card-actions">' + compareLink(s, 'textlink', 'Compare coverage') + storyTools(s, true) + '</div></div></article>';
  }

  /* ---------- Masthead & Topic Nav ---------- */
  function renderHeader(mobileMenuOpen) {
    var savedCount = STORIES.filter(function (s) { return state.saved[s.id]; }).length;
    var isBriefing = !state.reading && state.view === 'briefing';
    var isSaved = !state.reading && state.view === 'saved';

    var topicTabs = [{ id: 'all', label: 'All' }].concat(D.TOPICS).map(function (t) {
      var on = isBriefing && state.topic === t.id;
      return '<button class="tab' + (on ? ' on' : '') + '" data-act="topic" data-id="' + esc(t.id) + '" aria-pressed="' + on + '">' + esc(t.label) + '</button>';
    }).join('');

    var searchDrawer = state.searchOpen
      ? '<div class="search-drawer"><div class="wrap"><form class="search-form" role="search" data-form="search">' +
        ICON.search +
        '<label for="q" class="sr-only">Search stories, topics and sources</label>' +
        '<input id="q" type="search" placeholder="Search stories, topics and sources…" value="' + esc(state.query) + '" autocomplete="off">' +
        (state.query ? '<button type="button" class="search-clear" data-act="clearsearch">Clear</button>' : '') +
        '<button type="button" class="search-toggle" data-act="togglesearch" aria-label="Close search">' + ICON.close + '</button>' +
        '</form></div></div>'
      : '';

    return '<div class="masthead-wrap">' +
      '<div class="wrap"><header class="topbar">' +
      '<a class="brand" href="' + esc(location.pathname) + '" data-act="home" aria-label="Pheme home">' +
      '<img class="brand-logo" src="assets/images/pheme-logo.png" alt="" width="44" height="44" decoding="async">' +
      '</a>' +
      '<div class="masthead-status"><div class="topbar-date">' + esc(displayDate()) + '</div>' + renderWorldClocks() + '</div>' +
      '<div class="topbar-actions">' +
      '<button class="search-toggle search-launch' + (state.searchOpen ? ' on' : '') + '" data-act="togglesearch" aria-label="Search stories" aria-expanded="' + state.searchOpen + '">' + ICON.search + '<span>Search anything…</span></button>' +
      '<span class="vsep" aria-hidden="true"></span>' +
      '<button class="nav-link masthead-saved' + (isSaved ? ' on' : '') + '" data-act="view" data-view="saved" aria-pressed="' + isSaved + '">Saved' +
      (savedCount ? '<span class="badge-count">' + savedCount + '</span>' : '') + '</button>' +
      '<button id="settings-toggle" class="nav-link settings-toggle" data-act="settings" aria-expanded="' + state.settingsOpen + '">Settings</button>' +
      renderMobileNavigation(mobileMenuOpen) + '</div></header></div>' +
      '<nav class="topicbar" aria-label="Pheme navigation"><div class="wrap topicbar-inner">' +
      '<div class="topic-tabs">' + topicTabs + '</div>' +
      '</div></nav>' + searchDrawer + '</div>';
  }

  /* ---------- Broadsheet Front Page / Topic / Saved ---------- */
  function renderLead(s) {
    var src = safeAsset(s.image);
    var alt = s.imageAlt || s.headline;
    var figure = src
      ? '<figure class="hero-figure"><button class="hero-figure-btn" data-act="open" data-id="' + esc(s.id) + '" aria-label="Open ' + esc(s.headline) + '">' +
        '<img src="' + esc(src) + '" alt="' + esc(alt) + '" loading="eager" decoding="async" referrerpolicy="no-referrer"></button></figure>'
      : '';
    return '<article class="hero-lead">' + figure +
      '<p class="kicker">' + esc(labelOf[s.topic]) +
      '<span class="kicker-meta">' + esc(s.source) + ' · ' + esc(s.time) + '</span></p>' +
      '<h1 class="lead-hl"><button class="storybtn" data-act="open" data-id="' + esc(s.id) + '">' + esc(s.headline) + '</button></h1>' +
      '<p class="lead-summary">' + esc(s.summary) + '</p>' +
      '<div class="lead-cov">' + covBar(s.cov) + '<span class="covtext">' + esc(s.cov.count + ' · ' + s.cov.note) + '</span></div>' +
      '<div class="hero-actions">' + compareLink(s, 'compare-btn', 'Compare coverage') + storyTools(s, true) + '</div>' +
      '</article>';
  }

  function renderSideItem(s) {
    return '<article class="side-item">' +
      '<p class="kicker">' + esc(labelOf[s.topic]) + '</p>' +
      '<h2 class="side-hl"><button class="storybtn" data-act="open" data-id="' + esc(s.id) + '">' + esc(s.headline) + '</button></h2>' +
      '<p class="side-summary">' + esc(s.summary) + '</p>' +
      storyTools(s) +
      '</article>';
  }

  function renderGridItem(s) {
    return '<article class="grid-item">' +
      '<p class="kicker">' + esc(labelOf[s.topic]) + '<span class="kicker-meta">' + esc(s.source) + ' · ' + esc(s.time) + '</span></p>' +
      '<h3 class="grid-hl"><button class="storybtn" data-act="open" data-id="' + esc(s.id) + '">' + esc(s.headline) + '</button></h3>' +
      '<p class="grid-summary">' + esc(s.summary) + '</p>' +
      '<div class="grid-cov">' + covBar(s.cov) + '<span class="covtext">' + esc(s.cov.count + ' · ' + s.cov.note) + '</span></div>' +
      storyTools(s) +
      '</article>';
  }

  function getMapStories() {
    return CURRENT.filter(function (s) {
      if (!s.location) return false;
      if (state.mapTopic !== 'all' && s.topic !== state.mapTopic) return false;
      return matchesQuery(s);
    });
  }

  function renderWorldMapListHtml(stories) {
    if (!stories.length) {
      return '<li style="grid-column:1/-1"><span class="small">No geotagged stories in this map area. Zoom out or click Global to reset.</span></li>';
    }
    return stories.map(function (story) {
      return '<li>' +
        '<div class="world-loc-main">' +
        '<span class="world-loc-meta"><span class="tdot tdot-' + esc(story.topic) + '"></span>' +
        esc(labelOf[story.topic]) + ' · ' + esc(story.location.label) + '</span>' +
        compareLink(story, 'world-loc-link', story.headline) +
        '</div><div class="world-loc-actions">' + storyListenButton(story, true) +
        '<button type="button" class="world-loc-pinbtn" data-act="focuspin" data-id="' + esc(story.id) + '">Locate</button></div>' +
        '</li>';
    }).join('');
  }

  function renderWorldMap() {
    var allLocated = CURRENT.filter(function (s) { return s.location && matchesQuery(s); });
    if (!allLocated.length) return '';
    var activeStories = getMapStories();

    var topicPills = [{ id: 'all', label: 'All topics' }].concat(D.TOPICS).map(function (t) {
      var count = t.id === 'all'
        ? allLocated.length
        : allLocated.filter(function (s) { return s.topic === t.id; }).length;
      if (t.id !== 'all' && count === 0) return '';
      var on = state.mapTopic === t.id;
      return '<button type="button" class="map-pill' + (on ? ' on' : '') + '" data-act="maptopic" data-id="' + esc(t.id) + '" aria-pressed="' + on + '">' +
        (t.id !== 'all' ? '<span class="tdot tdot-' + esc(t.id) + '"></span>' : '') +
        esc(t.label) + ' (' + count + ')</button>';
    }).join('');

    var regionBtns = Object.keys(MAP_REGIONS).map(function (key) {
      return '<button type="button" class="map-region-btn" data-act="mapregion" data-id="' + esc(key) + '">' + esc(MAP_REGIONS[key].label) + '</button>';
    }).join('');

    return '<section class="world-panel" aria-labelledby="world-map-title">' +
      '<div class="world-panel-head"><div>' +
      '<h1 id="world-map-title">Global coverage map</h1>' +
      '<p class="world-sub">All topics geotagged across today’s edition. Zoom into any region or click a cluster to reveal individual tags.</p>' +
      '<button class="map-region-btn" type="button" data-act="publishermapview">Explore publisher map</button>' +
      '</div></div>' +
      '<div class="map-toolbar">' +
      '<div class="map-row">' +
      '<div class="map-pills" role="group" aria-label="Filter map by topic">' + topicPills + '</div>' +
      '<div class="map-pills" role="group" aria-label="Zoom to region">' + regionBtns + '</div>' +
      '</div></div>' +
      '<div id="world-map" class="world-map" role="region" aria-label="Interactive geotagged story map" hidden></div>' +
      '<div class="map-status-bar">' +
      '<span id="world-map-status">Showing ' + esc(plural(activeStories.length, 'geotagged story', 'geotagged stories')) + '</span>' +
      '<button type="button" class="map-region-btn" data-act="mapregion" data-id="global">Reset global view</button>' +
      '</div>' +
      '<ul id="world-map-list" class="world-locations">' + renderWorldMapListHtml(activeStories) + '</ul>' +
      '</section>';
  }

  function clusterRadiusForZoom(zoom) {
    if (zoom <= 2) return 76;
    if (zoom === 3) return 62;
    if (zoom <= 5) return 46;
    if (zoom <= 8) return 32;
    return 0;
  }

  function buildPopupNode(story) {
    var box = document.createElement('div');
    box.className = 'map-popup';
    box.innerHTML =
      '<div class="map-popup-kicker">' + esc(labelOf[story.topic]) + ' · ' + esc(story.location.label) + '</div>' +
      '<h3 class="map-popup-title">' + esc(story.headline) + '</h3>' +
      covBar(story.cov) +
      '<div class="map-popup-meta">' + esc(story.source + ' · ' + story.cov.count) + '</div>';
    var link = document.createElement('a');
    link.className = 'textlink';
    link.href = storyHref(story.id);
    link.textContent = 'Compare coverage →';
    link.addEventListener('click', function (ev) {
      if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
      ev.preventDefault();
      changeStory(story.id);
      state.settingsOpen = false;
      render({ scrollReader: true });
    });
    box.appendChild(link);
    return box;
  }

  function refreshWorldMapMarkers() {
    if (!worldMap || !worldMarkerLayer || !window.L) return;
    var L = window.L;
    worldMarkerLayer.clearLayers();
    mapPinById = Object.create(null);

    var stories = getMapStories();
    var zoom = worldMap.getZoom();
    var radius = clusterRadiusForZoom(zoom);

    var projected = stories.map(function (s) {
      var pt = worldMap.latLngToContainerPoint([s.location.lat, s.location.lng]);
      return { story: s, x: pt.x, y: pt.y };
    });

    var clusters = [];
    if (radius > 0) {
      var used = new Array(projected.length);
      for (var i = 0; i < projected.length; i++) {
        if (used[i]) continue;
        used[i] = true;
        var members = [projected[i]];
        var sumX = projected[i].x;
        var sumY = projected[i].y;
        for (var j = i + 1; j < projected.length; j++) {
          if (used[j]) continue;
          var cx = sumX / members.length;
          var cy = sumY / members.length;
          var dx = projected[j].x - cx;
          var dy = projected[j].y - cy;
          if (Math.hypot(dx, dy) <= radius) {
            used[j] = true;
            members.push(projected[j]);
            sumX += projected[j].x;
            sumY += projected[j].y;
          }
        }
        clusters.push(members.map(function (m) { return m.story; }));
      }
    } else {
      clusters = stories.map(function (s) { return [s]; });
    }

    var placedSinglePoints = [];
    clusters.forEach(function (group) {
      if (group.length > 1) {
        var avgLat = group.reduce(function (acc, s) { return acc + s.location.lat; }, 0) / group.length;
        var avgLng = group.reduce(function (acc, s) { return acc + s.location.lng; }, 0) / group.length;
        var uniqueTopics = [];
        group.forEach(function (s) {
          if (uniqueTopics.indexOf(s.topic) === -1) uniqueTopics.push(s.topic);
        });
        var dotsHtml = uniqueTopics.slice(0, 5).map(function (tid) {
          return '<span class="tdot tdot-' + esc(tid) + '"></span>';
        }).join('');
        var html = '<div class="geo-cluster" title="Click to zoom in and view all ' + group.length + ' tags">' +
          '<span class="geo-cluster-dots">' + dotsHtml + '</span>' +
          '<span>' + group.length + ' tags</span>' +
          '<span class="geo-cluster-hint">+</span></div>';
        var marker = L.marker([avgLat, avgLng], {
          icon: L.divIcon({ className: 'geo-marker-wrap', html: html, iconSize: [0, 0], iconAnchor: [0, 0] }),
          zIndexOffset: 200
        }).addTo(worldMarkerLayer);

        marker.on('click', function () {
          var bounds = L.latLngBounds(group.map(function (s) { return [s.location.lat, s.location.lng]; }));
          var span = Math.max(
            Math.abs(bounds.getNorth() - bounds.getSouth()),
            Math.abs(bounds.getEast() - bounds.getWest())
          );
          if (span < 0.08) {
            worldMap.setView([avgLat, avgLng], Math.min(13, Math.max(zoom + 3, 11)), { animate: true });
          } else {
            worldMap.fitBounds(bounds, { padding: [70, 70], maxZoom: Math.min(11, zoom + 4), animate: true });
          }
        });
      } else {
        var s = group[0];
        var place = s.location.shortLabel || s.location.label.split(',')[0];
        var pt = worldMap.latLngToContainerPoint([s.location.lat, s.location.lng]);
        var offsetY = 0;
        for (var k = 0; k < placedSinglePoints.length; k++) {
          if (Math.abs(placedSinglePoints[k].x - pt.x) < 110 && Math.abs(placedSinglePoints[k].y - (pt.y + offsetY)) < 26) {
            offsetY += 28;
          }
        }
        placedSinglePoints.push({ x: pt.x, y: pt.y + offsetY });
        var tagHtml = '<div class="geo-tag geo-tag-' + esc(s.topic) + '" style="margin-top:' + offsetY + 'px">' +
          '<span>' + esc(labelOf[s.topic]) + '</span>' +
          '<span class="geo-tag-city">· ' + esc(place) + '</span></div>';
        var single = L.marker([s.location.lat, s.location.lng], {
          title: labelOf[s.topic] + ' — ' + s.location.label + ': ' + s.headline,
          alt: s.headline,
          icon: L.divIcon({ className: 'geo-marker-wrap', html: tagHtml, iconSize: [0, 0], iconAnchor: [0, 0] })
        }).addTo(worldMarkerLayer).bindPopup(buildPopupNode(s), { maxWidth: 300 });
        mapPinById[s.id] = single;
      }
    });

    updateVisibleMapList(stories);
  }

  function updateVisibleMapList(allActiveStories) {
    if (!worldMap) return;
    var stories = allActiveStories || getMapStories();
    var bounds = worldMap.getBounds();
    var visible = stories.filter(function (s) {
      return bounds.contains([s.location.lat, s.location.lng]);
    });
    var statusEl = document.getElementById('world-map-status');
    var listEl = document.getElementById('world-map-list');
    var zoom = worldMap.getZoom();
    if (statusEl) {
      statusEl.textContent = 'Zoom ' + zoom + ' · ' + visible.length + ' of ' + stories.length +
        ' geotagged ' + (stories.length === 1 ? 'story' : 'stories') + ' in view · Zoom in or click a cluster to expand tags';
    }
    if (listEl) {
      listEl.innerHTML = renderWorldMapListHtml(visible);
    }
  }

  function mountWorldMap() {
    if (worldMap) return;
    var canvas = document.getElementById('world-map');
    if (!canvas || !window.L) return;
    var L = window.L;
    canvas.hidden = false;
    worldMap = L.map(canvas, { scrollWheelZoom: true, minZoom: 2, maxZoom: 15, worldCopyJump: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 17
    }).addTo(worldMap);
    worldMarkerLayer = L.layerGroup().addTo(worldMap);

    var stories = getMapStories();
    if (stories.length > 1) {
      var bounds = L.latLngBounds(stories.map(function (s) { return [s.location.lat, s.location.lng]; }));
      worldMap.fitBounds(bounds, { padding: [44, 44], maxZoom: 3 });
    } else if (stories.length === 1) {
      worldMap.setView([stories[0].location.lat, stories[0].location.lng], 5);
    } else {
      worldMap.fitBounds(MAP_REGIONS.global.bounds, { maxZoom: 3 });
    }

    refreshWorldMapMarkers();
    worldMap.on('zoomend', refreshWorldMapMarkers);
    worldMap.on('moveend', function () { updateVisibleMapList(); });
  }

  function renderHeaderMenuContent(id) {
    if (id === 'digest') return '<h2 id="menu-title-digest">60-second digest</h2><ul class="digest-list">' +
      D.META.digest.map(function (d) { return '<li>' + esc(d) + '</li>'; }).join('') + '</ul>' +
      readAloudButton('readdigest', '', 'the digest', 'outline-sm', false);
    var papers = followed().map(function (p) {
      return '<button class="paper-row" data-act="paper" data-name="' + esc(p.name) + '"><span>' + esc(p.name) + '</span>' + leanBadge(p.name) + '</button>';
    }).join('');
    var swatches = [['c-L', 'Left'], ['c-LL', 'Lean left'], ['c-C', 'Centre'], ['c-LR', 'Lean right'], ['c-R', 'Right'], ['c-S', 'Science'], ['c-O', 'Other / unrated']]
      .map(function (x) { return '<span><span class="dotlg ' + x[0] + '"></span>' + x[1] + '</span>'; }).join('');
    if (id === 'newspapers') return '<h2 id="menu-title-newspapers">Newspapers you follow</h2><div class="dropdown-paper-actions"><button class="outline-sm" data-act="view" data-view="papers">Browse newspapers</button>' +
      '<button class="outline-sm" data-act="settings">Manage newspapers</button></div><div class="papers-list">' + papers + '</div>';
    return '<h2 id="menu-title-coverage">How coverage works</h2><ol class="algo">' +
      '<li>Pheme groups reporting about the same event across outlets.</li>' +
      '<li>Links include original reporting, follow-up coverage and primary sources.</li>' +
      '<li>Media Bias/Fact Check ratings describe each publisher’s leaning.</li>' +
      '<li>The coverage bar shows the spread in each sample.</li></ol>' +
      '<div class="legend">' + swatches + '</div>' +
      '<p class="small">Edition: ' + esc(D.META.rangeLong) + ' · Updated ' + esc(D.META.lastRun) + '.</p>';
  }

  function newerPublisherHeadlines() {
    if (!publisherFeed || !publisherFeed.publishers) return '';
    var today = new Date();
    var londonDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/London' });
    if (londonDate.format(today) <= D.META.editionId) return '';
    var rows = [];
    Object.keys(publisherFeed.publishers).forEach(function (name) {
      var newest = null;
      storiesForPaper(name).forEach(function (article) {
        var timestamp = Date.parse(article.published);
        if (Number.isFinite(timestamp) && timestamp <= today.getTime() && (!newest || timestamp > newest.time)) {
          newest = { article: article, name: name, time: timestamp };
        }
      });
      if (newest && londonDate.format(newest.time) > D.META.editionId) rows.push(newest);
    });
    var titles = new Set();
    var cards = rows.sort(function (a, b) { return b.time - a.time; }).filter(function (row) {
      var title = row.article.title.trim().toLowerCase();
      if (!title || titles.has(title)) return false;
      titles.add(title);
      return true;
    }).slice(0, 6).map(function (row) {
      var published = new Date(row.time).toLocaleString('en-GB', {
        day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London'
      });
      return '<article class="quick-story"><div class="quick-story-copy"><h3>' +
        nativePublisherArticleLink(row.article, row.name, row.article.title, 'storybtn') +
        '</h3><div class="quick-meta"><span class="publisher-tag">' + esc(row.name) +
        '</span><time datetime="' + esc(row.article.published) + '">' + esc(published) + '</time></div>' +
        publisherListenButton(row.article, row.name, 'tool-btn', true) + '</div></article>';
    });
    return cards.length ? '<section class="headline-section" aria-labelledby="publisher-latest-title">' +
      '<div class="dashboard-section-head"><h2 id="publisher-latest-title">Latest from publishers</h2></div>' +
      '<div class="quick-grid">' + cards.join('') + '</div></section>' : '';
  }

  function renderBriefing() {
    var isSaved = state.view === 'saved';
    var overview = !isSaved && state.topic === 'all' && !state.query.trim();
    var source = isSaved ? STORIES : overview ? FEATURED_STORIES : CURRENT;
    var list = source.filter(function (s) {
      if (isSaved) return state.saved[s.id];
      return state.topic === 'all' || s.topic === state.topic;
    }).filter(matchesQuery);

    var headerHtml = '';
    if (isSaved) {
      headerHtml = '<div class="page-head"><h1>Saved stories</h1><p>' + esc(plural(list.length, 'saved story', 'saved stories')) + '</p></div>';
    } else if (state.query.trim()) {
      headerHtml = '<div class="page-head"><h1>Search results</h1><p>' + esc(plural(list.length, 'story', 'stories')) + ' matching “' + esc(state.query.trim()) + '”</p></div>';
    }

    if (!list.length) {
      return headerHtml + '<p class="notice">' +
        (isSaved ? 'Nothing saved yet. Click Save on any story to keep it in your reading list.' : 'No stories match that search.') +
        '</p>';
    }

    var mapHtml = !isSaved && state.topic === 'world' ? renderWorldMap() : '';
    if (!overview) {
      if (!headerHtml) headerHtml = '<div class="page-head"><h1>' + esc(labelOf[state.topic] || 'Your briefing') + '</h1><p>' + esc(plural(list.length, 'story', 'stories')) + ' in this edition</p></div>';
      return headerHtml + mapHtml + '<section class="news-card-grid" aria-label="Stories">' + list.map(renderDashboardCard).join('') + '</section>';
    }
    var quick = list.slice(0, 6);
    var featured = [];
    list.slice(6).forEach(function (s) {
      if (featured.length < 3 && !featured.some(function (f) { return f.topic === s.topic; })) featured.push(s);
    });
    var displayed = quick.concat(featured).map(function (s) { return s.id; });
    var remaining = list.filter(function (s) { return displayed.indexOf(s.id) === -1; });
    return renderChannels() + '<div id="publisher-headline-updates">' + newerPublisherHeadlines() + '</div>' +
      '<section class="headline-section" aria-labelledby="headlines-title"><div class="dashboard-section-head"><h2 id="headlines-title">Latest edition headlines</h2><span>' + list.length + ' stories · ' + esc(D.META.range) + '</span></div><div class="quick-grid">' + quick.map(renderQuickStory).join('') + '</div></section>' +
      '<section class="featured-section" aria-labelledby="featured-title"><div class="dashboard-section-head"><h2 id="featured-title">Featured stories</h2><span>A view across the topics</span></div><div class="news-card-grid">' + featured.map(renderDashboardCard).join('') + '</div></section>' +
      (remaining.length ? '<section class="more-section" aria-labelledby="more-title"><div class="dashboard-section-head"><h2 id="more-title">More in your briefing</h2><span>' + remaining.length + ' more stories</span></div><div class="news-card-grid">' + remaining.map(renderDashboardCard).join('') + '</div></section>' : '');
  }

  var EXCHANGE_PLACES = [
    { name: 'London Stock Exchange', city: 'London', region: 'Europe', lat: 51.515, lng: -0.099, id: 'london' },
    { name: 'New York Stock Exchange', city: 'New York', region: 'North America', lat: 40.7069, lng: -74.0113, id: 'newyork' },
    { name: 'Nasdaq', city: 'New York', region: 'North America', lat: 40.756, lng: -73.986, id: 'newyork' },
    { name: 'Shanghai Stock Exchange', city: 'Shanghai', region: 'Asia', lat: 31.23, lng: 121.474, id: 'shanghai' },
    { name: 'Tokyo Stock Exchange', city: 'Tokyo', region: 'Asia', lat: 35.681, lng: 139.774 },
    { name: 'Hong Kong Exchanges', city: 'Hong Kong', region: 'Asia', lat: 22.285, lng: 114.158 },
    { name: 'Deutsche Börse', city: 'Frankfurt', region: 'Europe', lat: 50.1155, lng: 8.677 },
    { name: 'Euronext Paris', city: 'Paris', region: 'Europe', lat: 48.872, lng: 2.341 },
    { name: 'National Stock Exchange of India', city: 'Mumbai', region: 'Asia', lat: 19.06, lng: 72.859, id: 'india' },
    { name: 'Australian Securities Exchange', city: 'Sydney', region: 'Oceania', lat: -33.868, lng: 151.209 },
    { name: 'B3', city: 'São Paulo', region: 'South America', lat: -23.546, lng: -46.634 },
    { name: 'Johannesburg Stock Exchange', city: 'Johannesburg', region: 'Africa', lat: -26.107, lng: 28.055 }
  ];
  var MARKET_COMPANIES = [
    { name: 'Apple', keys: ['apple','aapl','iphone','ipad'] },
    { name: 'Microsoft', keys: ['microsoft','msft','azure'] },
    { name: 'Nvidia', keys: ['nvidia','nvda'] },
    { name: 'Tesla', keys: ['tesla','tsla'] },
    { name: 'Alphabet', keys: ['alphabet','google','googl'] },
    { name: 'Amazon', keys: ['amazon','amzn','aws'] }
  ];

  function terminalPoints(marketId) {
    var points = marketPoints(marketId);
    if (!points.length) return points;
    var days = { '1M': 30, '3M': 90, '6M': 180, '1Y': 366 }[state.marketRange] || 180;
    var cutoff = new Date(points[points.length - 1].date + 'T00:00:00Z');
    cutoff.setUTCDate(cutoff.getUTCDate() - days);
    return points.filter(function (p) { return p.date >= cutoff.toISOString().slice(0, 10); });
  }

  function terminalChart() {
    var market = MARKETS.find(function (m) { return m.id === state.tradingMarket; }) || MARKETS[0];
    var series = terminalPoints(market.id);
    if (series.length < 2) return '<div class="terminal-chart-empty">Daily prices unavailable. No live quote is being displayed.</div>';
    var g = chartGeometry(series, 960, 360, { left: 82, right: 22, top: 20, bottom: 40 });
    var lines = [0,1,2,3,4].map(function (i) {
      var y = 20 + i * 75;
      return '<line x1="82" x2="938" y1="' + y + '" y2="' + y + '" class="terminal-gridline"></line>' +
        '<text x="72" y="' + (y + 4) + '" text-anchor="end" class="terminal-chart-label">' +
        marketNumber(g.max - i / 4 * (g.max - g.min)) + '</text>';
    }).join('');
    var last = series[series.length - 1];
    return '<div class="terminal-chart-head"><div><span class="terminal-eyebrow">' + esc(market.city) + ' · Latest completed close</span>' +
      '<strong>' + marketNumber(last.close) + '</strong>' + marketChange(marketPoints(market.id)) + '</div>' +
      '<span>As of ' + marketDate(last.date, true) + '</span></div>' +
      '<div class="terminal-chart-scroll"><svg viewBox="0 0 960 360" role="img" aria-label="' + esc(market.index) +
      ' daily closing prices between ' + esc(marketDate(series[0].date)) + ' and ' + esc(marketDate(last.date)) + '">' +
      lines + '<path d="' + g.area + '" class="terminal-chart-fill"></path>' +
      '<path d="' + g.line + '" class="terminal-chart-stroke"></path>' +
      '<text class="terminal-chart-label" x="82" y="348" text-anchor="start">' + esc(marketDate(series[0].date)) + '</text>' +
      '<text class="terminal-chart-label" x="938" y="348" text-anchor="end">' + esc(marketDate(last.date)) + '</text></svg></div>' +
      '<div class="terminal-chart-summary">Range high <strong>' + marketNumber(Math.max.apply(null, series.map(function (p) { return p.close; }))) +
      '</strong> · Range low <strong>' + marketNumber(Math.min.apply(null, series.map(function (p) { return p.close; }))) + '</strong></div>';
  }

  function marketNewsItems() {
    var result = [], seen = Object.create(null);
    var chosen = MARKET_COMPANIES.find(function (c) { return c.name === state.marketNewsFocus; });
    var watchKeys = state.marketNewsFocus === 'watchlist'
      ? MARKET_COMPANIES.filter(function (c) { return state.marketWatch.indexOf(c.name) !== -1; })
        .reduce(function (acc, c) { return acc.concat(c.keys); }, [])
      : null;
    if (publisherFeed && publisherFeed.publishers) {
      Object.keys(publisherFeed.publishers).forEach(function (publisher) {
        var data = publisherFeed.publishers[publisher];
        (data && data.articles || []).forEach(function (article) {
          if (!article || !safeExternalUrl(article.url)) return;
          var text = (article.title || '') + ' ' + (article.summary || '');
          if (chosen ? !chosen.keys.some(function (k) { return new RegExp('\\b' + k + '\\b','i').test(text); }) :
            watchKeys ? !watchKeys.some(function (k) { return new RegExp('\\b' + k + '\\b','i').test(text); }) :
            article.topic !== 'finance' && article.topic !== 'business' && !/stock|equities|earnings|inflation|central bank|interest rate|shares|economy|markets/i.test(article.title || '')) return;
          var key = article.url.split('?')[0];
          if (seen[key]) return;
          seen[key] = true;
          result.push({ publisher: publisher, article: article });
        });
      });
    }
    return result.sort(function (a, b) { return String(b.article.published || '').localeCompare(String(a.article.published || '')); }).slice(0, 24);
  }

  function marketNewsHtml() {
    var news = marketNewsItems();
    if (!publisherFeed) return '<p class="notice">' + (publisherFeedError ? 'Publisher news temporarily unavailable.' : 'Loading publisher market headlines…') + '</p>';
    if (!news.length) return '<p class="notice">No recent matching original headlines in the available publisher feeds.</p>';
    return '<div class="market-news-list">' + news.map(function (item) {
      var a = item.article, url = safeExternalUrl(a.url), img = safeAsset(a.image);
      return '<article class="market-news-item">' +
        (img ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer" class="market-news-image"><img src="' + esc(img) + '" loading="lazy" decoding="async" alt=""></a>' : '') +
        '<div class="market-news-copy"><span>' + esc(item.publisher) + ' · ' + esc(articlePublishedLabel(a.published)) + '</span>' +
        '<h3><a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(a.title) + '</a></h3>' +
        (a.summary ? '<p>' + esc(a.summary) + '</p>' : '') +
        publisherListenButton(a, item.publisher) + '</div></article>';
    }).join('') + '</div>';
  }


  var companyMarketData = null;
  var companyMarketLoadError = false;

  function renderCompanyQuotes() {
    if (!companyMarketData) return '<p class="terminal-provider-notice">' +
      (companyMarketLoadError ? 'Company data unavailable.' : 'Checking company data connection…') + '</p>';
    var data = companyMarketData;
    var licensed = data.status === 'available';
    var tickerMap = { Apple: 'AAPL', Microsoft: 'MSFT', Nvidia: 'NVDA', Tesla: 'TSLA', Alphabet: 'GOOGL', Amazon: 'AMZN' };
    var cards = MARKET_COMPANIES.map(function (company) {
      var ticker = tickerMap[company.name], quote = licensed && data.quotes[ticker];
      var profile = licensed && data.profiles && data.profiles[ticker];
      var valid = quote && Number.isFinite(quote.price) && quote.price > 0;
      var age = valid && quote.collectedAt ? Date.now() - Date.parse(quote.collectedAt) : NaN;
      var freshness = !Number.isFinite(age) || age < 0 ? 'Time unknown' :
        age > 30 * 60 * 1000 ? 'Stale snapshot' : 'Recent snapshot';
      return '<article class="company-quote-card"><div class="company-quote-heading"><strong>' +
        esc(ticker) + '</strong><span>' + esc(company.name) + '</span></div>' +
        (valid ? '<div class="company-quote-price">' + (quote.currency === 'USD' ? 'USD ' : '') +
          marketNumber(quote.price) + (quote.currency !== 'USD' ? ' ' + esc(quote.currency || '') : '') +
          '</div><div class="company-quote-meta">' + esc(freshness) + ' · ' +
          esc(quote.quoteTime || 'Quote time unknown') + '</div>' +
          (Number.isFinite(quote.changePercent) ? '<div class="company-quote-change">' +
            (quote.changePercent >= 0 ? '+' : '') + quote.changePercent.toFixed(2) + '% reported change</div>' : '') :
          '<div class="company-quote-empty">No public quote</div>') +
        (profile && profile.sector ? '<span class="company-quote-sector">' + esc(profile.sector) + '</span>' : '') +
        '</article>';
    }).join('');
    return '<p class="terminal-provider-notice">' +
      (licensed ? 'Licensed vendor snapshots. These are not streaming live prices.' :
        'Company quotes not enabled. Credentials and public-display rights must be configured.') +
      '</p><div class="company-quote-grid">' + cards + '</div>' +
      '<p class="terminal-disclaimer">Quotes: Twelve Data; optional profiles: Financial Modeling Prep. Snapshots may be delayed.</p>';
  }

  function loadCompanyMarketData() {
    fetch('assets/company-market-data.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) throw new Error('Company market data request failed');
        return response.json();
      })
      .then(function (data) {
        if (!data || !data.status || !data.quotes) throw new Error('Invalid company market data');
        companyMarketData = data;
        companyMarketLoadError = false;
      })
      .catch(function () { companyMarketLoadError = true; })
      .finally(function () {
        var el = app.querySelector('#company-market-panel-content');
        if (el) el.innerHTML = renderCompanyQuotes();
      });
  }

  /* Market workspace: self-contained panels, no endless vertical document. */
  var MARKET_DIRECTORY = [
    ['AAPL','Apple','NASDAQ','Technology','apple iphone ipad'],
    ['MSFT','Microsoft','NASDAQ','Technology','microsoft azure windows'],
    ['NVDA','Nvidia','NASDAQ','Semiconductors','nvidia ai chips'],
    ['TSLA','Tesla','NASDAQ','Automotive','tesla electric vehicles'],
    ['GOOGL','Alphabet','NASDAQ','Communication services','google alphabet youtube'],
    ['AMZN','Amazon','NASDAQ','Consumer & cloud','amazon aws'],
    ['META','Meta Platforms','NASDAQ','Communication services','meta facebook instagram'],
    ['AMD','Advanced Micro Devices','NASDAQ','Semiconductors','amd'],
    ['INTC','Intel','NASDAQ','Semiconductors','intel'],
    ['AVGO','Broadcom','NASDAQ','Semiconductors','broadcom'],
    ['NFLX','Netflix','NASDAQ','Entertainment','netflix'],
    ['ORCL','Oracle','NYSE','Enterprise software','oracle'],
    ['IBM','IBM','NYSE','Technology','ibm'],
    ['CRM','Salesforce','NYSE','Enterprise software','salesforce'],
    ['PLTR','Palantir','NASDAQ','Software','palantir'],
    ['JPM','JPMorgan Chase','NYSE','Banking','jpmorgan chase'],
    ['BAC','Bank of America','NYSE','Banking','bank of america'],
    ['GS','Goldman Sachs','NYSE','Banking','goldman sachs'],
    ['V','Visa','NYSE','Payments','visa'],
    ['MA','Mastercard','NYSE','Payments','mastercard'],
    ['BRK.B','Berkshire Hathaway','NYSE','Conglomerate','berkshire buffett'],
    ['WMT','Walmart','NYSE','Retail','walmart'],
    ['COST','Costco','NASDAQ','Retail','costco'],
    ['DIS','Walt Disney','NYSE','Entertainment','disney'],
    ['KO','Coca-Cola','NYSE','Consumer goods','coca cola'],
    ['PEP','PepsiCo','NASDAQ','Consumer goods','pepsico pepsi'],
    ['XOM','Exxon Mobil','NYSE','Energy','exxon'],
    ['CVX','Chevron','NYSE','Energy','chevron'],
    ['BA','Boeing','NYSE','Aerospace','boeing'],
    ['GE','GE Aerospace','NYSE','Aerospace','ge aerospace'],
    ['NKE','Nike','NYSE','Consumer goods','nike'],
    ['UBER','Uber','NYSE','Transport','uber'],
    ['SHOP','Shopify','NASDAQ','E-commerce','shopify'],
    ['PFE','Pfizer','NYSE','Pharmaceuticals','pfizer'],
    ['LLY','Eli Lilly','NYSE','Pharmaceuticals','eli lilly'],
    ['JNJ','Johnson & Johnson','NYSE','Healthcare','johnson johnson'],
    ['NVO','Novo Nordisk','NYSE','Pharmaceuticals','novo nordisk'],
    ['TSM','Taiwan Semiconductor','NYSE','Semiconductors','tsmc taiwan semiconductor'],
    ['BABA','Alibaba','NYSE','E-commerce','alibaba'],
    ['PDD','PDD Holdings','NASDAQ','E-commerce','pinduoduo temu'],
    ['BIDU','Baidu','NASDAQ','Technology','baidu'],
    ['ASML','ASML Holding','NASDAQ','Semiconductor equipment','asml'],
    ['SAP','SAP','NYSE','Enterprise software','sap'],
    ['ARM','Arm Holdings','NASDAQ','Semiconductors','arm holdings'],
    ['COIN','Coinbase','NASDAQ','Financial technology','coinbase'],
    ['HOOD','Robinhood','NASDAQ','Financial technology','robinhood'],
    ['PYPL','PayPal','NASDAQ','Payments','paypal']
  ].map(function (v) {
    return { ticker:v[0], name:v[1], exchange:v[2], sector:v[3],
      search:(v[0] + ' ' + v[1] + ' ' + v[4]).toLowerCase(), tv:v[2] + ':' + v[0] };
  });

  var companyDirectoryState = 'idle';

  function loadCompanyDirectory() {
    if (companyDirectoryState !== 'idle') return;
    companyDirectoryState = 'loading';
    fetch('assets/companies.json' + buildCacheSuffix(), { cache: 'default' })
      .then(function (resp) {
        if (!resp.ok) throw new Error('Company directory unavailable');
        return resp.json();
      })
      .then(function (data) {
        if (!data || !Array.isArray(data.companies)) throw new Error('Invalid company directory');
        var seen = Object.create(null);
        MARKET_DIRECTORY.forEach(function (c) { seen[c.tv] = true; });
        data.companies.forEach(function (v) {
          if (!Array.isArray(v) || v.length < 5) return;
          var tv = String(v[4]);
          if (seen[tv]) return;
          seen[tv] = true;
          MARKET_DIRECTORY.push({
            ticker: String(v[0]),
            name: String(v[1]),
            exchange: String(v[2]),
            sector: String(v[3]),
            search: (v[0] + ' ' + v[1] + ' ' + v[2] + ' ' + v[3]).toLowerCase(),
            tv: tv
          });
        });
        companyDirectoryState = 'ready';
        if (state.view === 'trading') {
          var drop = app.querySelector('#ws-search-results');
          if (drop && !drop.hidden) drop.innerHTML = marketSearchResultsHtml();
          var wl = app.querySelector('#ws-watchlist-content');
          if (wl) wl.innerHTML = marketWorkspaceWatchlist();
          if (state.marketWorkspaceTab === 'discover' && !state.reading && !state.publisherArticle) render();
        }
      })
      .catch(function () { companyDirectoryState = 'error'; });
  }

  function findMarketCompany(id) {
    if (!id) return null;
    return MARKET_DIRECTORY.find(function (c) { return c.tv === id || c.ticker === id; }) || null;
  }

  function ensureCustomCompany(rawQuery) {
    var clean = String(rawQuery || '').trim().toUpperCase();
    if (!clean || clean.length > 24 || !/^[A-Z0-9._:-]+$/.test(clean)) return null;
    var existing = findMarketCompany(clean);
    if (existing) return existing;
    var parts = clean.indexOf(':') !== -1 ? clean.split(':') : ['', clean];
    var exchange = parts[0] || 'NASDAQ';
    var ticker = parts[1] || clean;
    if (!ticker || !/^[A-Z0-9.-]+$/.test(ticker)) return null;
    var tv = parts[0] ? (exchange + ':' + ticker) : ticker;
    var entry = {
      ticker: ticker,
      name: ticker,
      exchange: parts[0] || 'Global',
      sector: 'Custom symbol',
      search: (ticker + ' ' + exchange + ' ' + tv).toLowerCase(),
      tv: tv
    };
    MARKET_DIRECTORY.push(entry);
    return entry;
  }

  window.PhemeFinancialSymbol = function () { return selectedMarketCompany().tv; };

  function selectedMarketCompany() {
    return findMarketCompany(state.marketSelectedCompany) || ensureCustomCompany(state.marketSelectedCompany) || MARKET_DIRECTORY[0];
  }

  function searchMarketCompanies(query, limit) {
    var raw = (query || '').trim().toLowerCase();
    if (!raw) return MARKET_DIRECTORY.slice(0, limit || 10);
    var tokens = raw.split(/\s+/).filter(Boolean);
    var rawSym = raw.replace(/\s+/g, '');
    var scored = [];
    for (var i = 0; i < MARKET_DIRECTORY.length; i++) {
      var c = MARKET_DIRECTORY[i];
      var ok = true;
      for (var t = 0; t < tokens.length; t++) {
        if (c.search.indexOf(tokens[t]) === -1) { ok = false; break; }
      }
      if (!ok) continue;
      var tl = c.ticker.toLowerCase();
      var nl = c.name.toLowerCase();
      var tvl = c.tv.toLowerCase();
      var score = 10;
      if (tl === rawSym || tvl === rawSym) score = 100;
      else if (nl === raw) score = 95;
      else if (tl.indexOf(rawSym) === 0) score = 80;
      else if (nl.indexOf(raw) === 0) score = 70;
      else if (nl.indexOf(' ' + raw) !== -1) score = 50;
      // Slightly boost curated global companies (first 200 entries) on ties
      if (i < 200) score += 5;
      scored.push({ c: c, score: score, idx: i });
    }
    scored.sort(function (a, b) { return b.score - a.score || a.idx - b.idx; });
    return scored.slice(0, limit || 12).map(function (item) { return item.c; });
  }

  function marketSearchResultsHtml() {
    var q = state.marketSearch.trim();
    if (!q) return '<div class="ws-suggestions-title">Popular companies · ' + MARKET_DIRECTORY.length.toLocaleString('en-GB') + ' global stocks searchable</div>' +
      MARKET_DIRECTORY.slice(0,8).map(marketSearchResult).join('');
    var found = searchMarketCompanies(q, 12);
    var rawUpper = q.toUpperCase();
    var looksLikeSymbol = /^[A-Z0-9._:-]{1,18}$/.test(rawUpper);
    var hasExact = found.some(function (c) { return c.ticker.toUpperCase() === rawUpper || c.tv.toUpperCase() === rawUpper; });
    var customRow = looksLikeSymbol && !hasExact
      ? '<button type="button" class="ws-search-hit ws-discover-link" data-act="wscompanycustom" data-id="' + esc(rawUpper) + '">' +
        '<span class="ws-ticker">' + esc(rawUpper) + '</span><span>Open ' + esc(rawUpper) + ' in Pheme<small>Profile and related news</small></span></button>'
      : '';
    var loadingNote = companyDirectoryState === 'loading'
      ? '<div class="ws-search-empty">Loading full global directory (7,800+ companies)…</div>'
      : '';
    return loadingNote +
      (found.length ? found.map(marketSearchResult).join('') :
        (customRow ? '' : '<div class="ws-search-empty">No matching company. Try a ticker such as SHEL, RR. or NVDA, or browse the company directory.</div>')) +
      customRow +
      '<button class="ws-search-hit ws-discover-link" type="button" data-act="wstab" data-id="discover">' +
      'Browse the company directory →</button>';
  }

  function marketSearchResult(company) {
    return '<button type="button" class="ws-search-hit" data-act="wscompany" data-id="' + esc(company.tv) + '">' +
      '<span class="ws-ticker">' + esc(company.ticker) + '</span><span>' + esc(company.name) +
      '<small>' + esc(company.exchange) + ' · ' + esc(company.sector) + '</small></span></button>';
  }

  function marketRelatedNews(company, generalSearch) {
    var matches = [], seen = Object.create(null);
    if (!publisherFeed || !publisherFeed.publishers) return matches;
    var keys = company ? [company.name.toLowerCase(), company.ticker.toLowerCase()].concat(
      company.search.split(' ').filter(function (k) { return k.length > 3; }).slice(0,3)
    ) : [];
    var q = (generalSearch || '').trim().toLowerCase();
    Object.keys(publisherFeed.publishers).forEach(function (publisher) {
      var feed = publisherFeed.publishers[publisher];
      (feed && feed.articles || []).forEach(function (a) {
        if (!a || !safeExternalUrl(a.url) || !a.title) return;
        var text = ((a.title || '') + ' ' + (a.summary || '')).toLowerCase();
        var hit = company ? keys.some(function (key) {
          return key.length > 2 && (text.indexOf(key) !== -1);
        }) : q ? text.indexOf(q) !== -1 :
          a.topic === 'finance' || a.topic === 'business' ||
          /stocks|earnings|shares|markets|inflation|economy|central bank|interest rate/i.test(a.title);
        if (!hit) return;
        var k = a.url.split('?')[0];
        if (seen[k]) return;
        seen[k] = true;
        matches.push({ publisher:publisher, article:a });
      });
    });
    return matches.sort(function (a,b) {
      return String(b.article.published||'').localeCompare(String(a.article.published||''));
    }).slice(0,50);
  }

  function marketWorkspaceNewsHtml(items, limit) {
    if (!publisherFeed) return '<p class="ws-empty">Loading original publisher feeds…</p>';
    if (!items.length) return '<p class="ws-empty">No matching recent articles in the collected publisher feeds. Try another company or keyword.</p>';
    return items.slice(0,limit||20).map(function (item) {
      var a = item.article;
      return '<article class="ws-news-row">' +
        '<div class="ws-news-byline">' + esc(item.publisher) + ' · ' + esc(articlePublishedLabel(a.published)) + '</div>' +
        nativePublisherArticleLink(a, item.publisher, a.title, 'ws-news-link') +
        publisherListenButton(a, item.publisher, 'tool-btn', true) +
        '</article>';
    }).join('');
  }

  function marketWorkspaceWatchlist() {
    var saved = state.marketWatch.map(function (name) {
      return MARKET_DIRECTORY.find(function (company) { return company.tv === name || company.name === name || company.ticker === name; });
    }).filter(Boolean);
    return saved.length ? saved.map(function (company) {
      var quote = company.tv === 'NASDAQ:'+company.ticker ? companyQuote(company.ticker) : null;
      var iex = iexRow(company), iexDay = iex && iex.returns && iex.returns['1D'];
      return '<div class="ws-watch-entry"><button type="button" class="ws-watch-row" data-act="wscompany" data-id="' + esc(company.tv) +
        '" aria-label="Open ' + esc(company.name) + ' company details"><strong>' + esc(company.ticker) + '</strong><span>' + esc(company.name) +
        '<small>' + esc(company.exchange) + ' · ' + esc(company.sector) + '</small></span>' +
        (quote ? '<span class="ws-watch-price">' + marketNumber(quote.price) + '<em class="' + moveClass(quote.changePercent) + '">' + signedPct(quote.changePercent) + '</em></span>' : iex ? '<span class="ws-watch-price">' + marketNumber(iex.close) + (Number.isFinite(iexDay) ? '<em class="' + moveClass(iexDay) + '">' + signedPct(iexDay) + '</em>' : '') + '<small>IEX · ' + esc(marketDate(iex.date)) + '</small></span>' : '') + '</button>' +
        '<button type="button" class="ws-watch-remove" data-act="wsremove" data-id="' + esc(company.tv) +
        '" aria-label="Remove ' + esc(company.name) + ' from watchlist" title="Remove from watchlist">×</button></div>';
    }).join('') : '<p class="ws-empty">Your watchlist is empty. Search for a company to add it.</p>';
  }

  function updateMarketWatchlistInPlace() {
    var list = app.querySelector('#ws-watchlist-content');
    if (list) list.innerHTML = marketWorkspaceWatchlist();
    var count = app.querySelector('#ws-watch-count');
    if (count) count.textContent = state.marketWatch.length + ' saved';
    var chosen = selectedMarketCompany();
    var star = app.querySelector('.ws-star-button[data-act="wswatch"]');
    if (star && chosen) {
      var active = state.marketWatch.some(function (name) { return name === chosen.tv || name === chosen.name; });
      star.setAttribute('aria-pressed', String(active));
      star.textContent = active ? '★ In watchlist' : '☆ Add to watchlist';
    }
    refreshWorkspaceNews();
  }

  var EXCHANGE_SESSIONS = [
    { id: 'london', name: 'London', code: 'LSE', zone: 'Europe/London', open: 480, close: 990, hours: '08:00–16:30' },
    { id: 'newyork', name: 'New York', code: 'NYSE', zone: 'America/New_York', open: 570, close: 960, hours: '09:30–16:00' },
    { id: 'mumbai', name: 'Mumbai', code: 'NSE', zone: 'Asia/Kolkata', open: 555, close: 930, hours: '09:15–15:30' },
    { id: 'tokyo', name: 'Tokyo', code: 'TSE', zone: 'Asia/Tokyo', open: 540, close: 930, hours: '09:00–15:30' },
    { id: 'shanghai', name: 'Shanghai', code: 'SSE', zone: 'Asia/Shanghai', open: 570, close: 900, hours: '09:30–15:00' }
  ];

  function exchangeSessionState(ex) {
    try {
      var parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: ex.zone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      }).formatToParts(new Date());
      var map = {};
      parts.forEach(function (p) { map[p.type] = p.value; });
      var day = map.weekday || '';
      var mins = Number(map.hour || 0) * 60 + Number(map.minute || 0);
      var weekday = day !== 'Sat' && day !== 'Sun';
      var open = weekday && mins >= ex.open && mins < ex.close;
      return { open: open, time: (map.hour || '00') + ':' + (map.minute || '00'), label: open ? 'Open' : 'Closed' };
    } catch (e) {
      return { open: false, time: '--:--', label: 'Closed' };
    }
  }

  function renderExchangeSessions() {
    return '<section class="ws-session-strip" aria-label="Global exchange session status">' + EXCHANGE_SESSIONS.map(function (ex) {
      var st = exchangeSessionState(ex);
      return '<div class="ws-session-card' + (st.open ? ' is-open' : '') + '" data-session-id="' + esc(ex.id) + '">' +
        '<div class="ws-session-top"><strong>' + esc(ex.name) + ' <span>' + esc(ex.code) + '</span></strong>' +
        '<span class="ws-session-badge">' + esc(st.label) + '</span></div>' +
        '<div class="ws-session-foot"><time>' + esc(st.time) + '</time><small>' + esc(ex.hours) + '</small></div></div>';
    }).join('') + '</section>';
  }

  function updateSessionCards() {
    app.querySelectorAll('[data-session-id]').forEach(function (card) {
      var id = card.getAttribute('data-session-id');
      var ex = EXCHANGE_SESSIONS.find(function (x) { return x.id === id; });
      if (!ex) return;
      var st = exchangeSessionState(ex);
      card.classList.toggle('is-open', st.open);
      var badge = card.querySelector('.ws-session-badge');
      if (badge) badge.textContent = st.label;
      var timeEl = card.querySelector('time');
      if (timeEl) timeEl.textContent = st.time;
    });
  }

  /* ---------- Trading: native Pheme widgets and a separate TradingView chart ----------
     Licence-safe sources only: daily index closes (markets.json), ECB euro
     reference rates (forex.json), an official-source economic calendar
     (economic-calendar.json) and Pheme's publisher feeds. Company prices come
     only from company-market-data.json, which is empty until a feed licensed for
     public display is switched on. */
  var forexData = null, forexState = 'idle';
  var calendarData = null, calendarState = 'idle';
  var companyMarketState = 'idle';
  var fundamentalsFeed = null, fundamentalsState = 'idle';
  /* IEX daily history: Pheme's own US stock bars, built from IEX's free historical data
     (scripts/collect-iex-history.py -> scripts/build-iex-site.py). Trades on IEX only. */
  var IEX_SHARDS = 128, IEX_TERMS = 'https://www.iex.io/legal/hist-data-terms';
  var iexIndex = null, iexIndexState = 'idle', iexShards = Object.create(null), iexShardState = Object.create(null);
  var US_EXCHANGE = /^(NASDAQ|NYSE|AMEX|CBOE):/;
  function fnv1a32(text) {
    var hash = 0x811c9dc5, bytes = unescape(encodeURIComponent(text));
    for (var i = 0; i < bytes.length; i++) hash = Math.imul(hash ^ bytes.charCodeAt(i), 0x01000193) >>> 0;
    return hash >>> 0;
  }
  function iexSymbolFor(company) { return company && US_EXCHANGE.test(company.tv || '') ? company.tv.split(':')[1] : null; }
  function iexRow(company) {
    var symbol = iexSymbolFor(company);
    return symbol && iexIndex && Object.hasOwn(iexIndex.symbols, symbol) ? iexIndex.symbols[symbol] : null;
  }
  function loadIexShard(n) {
    if (iexShardState[n]) return;
    iexShardState[n] = 'loading';
    fetch('api/markets/v1/iex/shard-' + String(n).padStart(3, '0') + '.json' + buildCacheSuffix(), { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('iex shard'); return r.json(); })
      .then(function (d) {
        if (!d || d.schema !== 'pheme.iex-daily.v1' || !Array.isArray(d.dates) || !d.symbols) throw new Error('iex shard');
        iexShards[n] = d; iexShardState[n] = 'ready';
      })
      .catch(function () { iexShardState[n] = 'error'; })
      .finally(function () { if (state.view === 'trading' && !state.reading && !state.publisherArticle) render(); });
  }
  /* {points, sinceSplit, split} for a company; 'loading' while its shard downloads; null when absent. */
  function iexHistory(company) {
    var symbol = iexSymbolFor(company);
    if (!symbol) return null;
    var n = fnv1a32(symbol) % IEX_SHARDS;
    if (iexShardState[n] !== 'ready') { loadIexShard(n); return iexShardState[n] === 'error' ? null : 'loading'; }
    var shard = iexShards[n], entry = Object.hasOwn(shard.symbols, symbol) ? shard.symbols[symbol] : null;
    if (!entry || !Array.isArray(entry.bars) || !entry.bars.length) return null;
    var points = entry.bars.map(function (b) { return { date: shard.dates[b[0]], open: b[1], high: b[2], low: b[3], close: b[4], volume: b[5], trades: b[6] }; })
      .filter(function (p) { return typeof p.date === 'string' && Number.isFinite(p.close) && p.close > 0; });
    var split = (entry.possibleSplits || []).filter(function (d) { return typeof d === 'string'; }).pop() || null;
    return { points: points, sinceSplit: split ? points.filter(function (p) { return p.date >= split; }) : points, split: split };
  }
  function iexAttribution() {
    return '<p class="ws-note ws-iex-credit">Data provided for free by IEX. By accessing or using IEX Historical Data, you agree to the <a href="' + IEX_TERMS + '" target="_blank" rel="noopener noreferrer">IEX Historical Data Terms of Use</a>.</p>';
  }
  function iexCaveat(history) {
    return '<p class="ws-note">Last trade on IEX in the regular session (IEX handles about 2–3% of US trading), so it can differ slightly from the official close. ' +
      'Next-day data, not live. Not adjusted for dividends.' + (history && history.split ? ' A possible share split on ' + esc(marketDate(history.split, true)) + ' means earlier prices aren’t comparable, so charts and indicators start from that date.' : '') + '</p>';
  }
  var octalNews = null, octalNewsState = 'idle', octalNewsRequest = 0;
  var FX_CODES = ['GBP', 'USD', 'EUR', 'JPY', 'CHF', 'CAD', 'AUD', 'INR'];
  var FX_PAIRS = [['GBP','USD'], ['EUR','GBP'], ['EUR','USD'], ['USD','JPY'], ['GBP','EUR'], ['USD','CHF'], ['AUD','USD'], ['USD','CAD'], ['USD','INR'], ['USD','CNY']];
  var SERIES_COLOURS = ['#2F5D50', '#B5651D', '#5B6FA8', '#9C4F7D'];
  var LICENSED_SYMBOLS = ['AAPL', 'MSFT', 'NVDA', 'TSLA', 'GOOGL', 'AMZN'];

  function loadTradingData() {
    function load(path, done, fail) {
      fetch(path + buildCacheSuffix(), { cache: 'no-cache' })
        .then(function (r) { if (!r.ok) throw new Error(path); return r.json(); })
        .then(done).catch(fail).finally(function () { if (state.view === 'trading' && !state.reading && !state.publisherArticle) render(); });
    }
    if (forexState === 'idle') {
      forexState = 'loading';
      load('assets/forex.json', function (d) {
        if (!d || !Array.isArray(d.days) || d.days.length < 2) throw new Error('forex');
        forexData = d; forexState = 'ready';
      }, function () { forexState = 'error'; });
    }
    if (calendarState === 'idle') {
      calendarState = 'loading';
      load('assets/economic-calendar.json', function (d) {
        if (!d || !Array.isArray(d.events)) throw new Error('calendar');
        calendarData = d; calendarState = 'ready';
      }, function () { calendarState = 'error'; });
    }
    if (fundamentalsState === 'idle') {
      fundamentalsState = 'loading';
      load('api/fundamentals/v1/input.json', function (d) {
        if (!d || d.schema !== 'pheme.sec-fundamentals.v1' || !d.latest) throw new Error('fundamentals');
        fundamentalsFeed = d; fundamentalsState = 'ready';
      }, function () { fundamentalsState = 'error'; });
    }
    if (iexIndexState === 'idle') {
      iexIndexState = 'loading';
      load('api/markets/v1/iex/index.json', function (d) {
        if (!d || d.schema !== 'pheme.iex-daily.v1' || !d.symbols) throw new Error('iex index');
        iexIndex = d; iexIndexState = 'ready';
      }, function () { iexIndexState = 'error'; });
    }
    if (companyMarketState === 'idle') {
      companyMarketState = 'loading';
      load('assets/company-market-data.json', function (d) {
        if (!d || !d.status) throw new Error('company');
        companyMarketData = d; companyMarketState = 'ready';
      }, function () { companyMarketState = 'error'; });
    }
  }

  function companyDataLicensed() { return !!(companyMarketData && companyMarketData.status === 'available'); }
  function companyQuote(ticker) { return companyDataLicensed() && companyMarketData.quotes && companyMarketData.quotes[ticker] || null; }
  function companyHistory(ticker) {
    var h = companyDataLicensed() && companyMarketData.history && companyMarketData.history[ticker];
    return Array.isArray(h) && h.length > 1 ? h : null;
  }
  function companyProfile(ticker) { return companyDataLicensed() && companyMarketData.profiles && companyMarketData.profiles[ticker] || null; }

  function licenceNotice(what) {
    return '<div class="ws-licence"><strong>' + esc(what) + ' aren’t shown yet</strong>' +
      '<p>Pheme only publishes company prices from a data feed licensed for public display. This fills in automatically once that feed is switched on' +
      (companyDataLicensed() ? '; it currently covers ' + LICENSED_SYMBOLS.join(', ') + '.' : '.') + '</p></div>';
  }

  /* --- numbers and series --- */
  function pctChange(from, to) { return from ? (to / from - 1) * 100 : 0; }
  function signedPct(v, digits) {
    if (!Number.isFinite(v)) return '—';
    var d = digits === undefined ? 2 : digits, shown = Math.abs(v).toFixed(d);
    if (Number(shown) === 0) return (0).toFixed(d) + '%';
    return (v > 0 ? '+' : '−') + shown + '%';
  }
  function moveClass(v) { return v >= 0.005 ? 'is-up' : v <= -0.005 ? 'is-down' : 'is-flat'; }
  function fxNumber(v) {
    var digits = v >= 100 ? 2 : v >= 10 ? 3 : 4;
    return v.toLocaleString('en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }
  function fxRate(day, base, quote) {
    var b = base === 'EUR' ? 1 : day.rates[base], q = quote === 'EUR' ? 1 : day.rates[quote];
    return b && q ? q / b : NaN;
  }
  function fxSeries(base, quote) {
    if (!forexData) return [];
    return forexData.days.map(function (d) { return { date: d.date, close: fxRate(d, base, quote) }; })
      .filter(function (p) { return Number.isFinite(p.close) && p.close > 0; });
  }
  function pointsSince(points, days) {
    if (!points.length) return points;
    var cutoff = new Date(points[points.length - 1].date + 'T00:00:00Z');
    cutoff.setUTCDate(cutoff.getUTCDate() - days);
    var iso = cutoff.toISOString().slice(0, 10);
    return points.filter(function (p) { return p.date >= iso; });
  }
  var PERIOD_DAYS = { '1D': 1, '1W': 7, '1M': 30, '3M': 91, '6M': 182, '1Y': 366 };
  function periodChange(points, period) {
    if (points.length < 2) return NaN;
    var last = points[points.length - 1];
    if (period === '1D') return pctChange(points[points.length - 2].close, last.close);
    var span = pointsSince(points, PERIOD_DAYS[period] || 30);
    return span.length > 1 ? pctChange(span[0].close, last.close) : NaN;
  }

  /* An instrument is anything with a daily series: indices and currency pairs. */
  function tradingInstruments() {
    var list = MARKETS.map(function (m) {
      return { id: 'idx-' + m.id, kind: 'Index', name: m.index, short: m.index, place: m.city, points: marketPoints(m.id), market: m.id, digits: 2 };
    });
    if (forexData) FX_PAIRS.forEach(function (pair) {
      list.push({ id: 'fx-' + pair.join(''), kind: 'Currency', name: pair[0] + '/' + pair[1], short: pair[0] + '/' + pair[1], place: 'ECB reference', points: fxSeries(pair[0], pair[1]), fx: true });
    });
    return list.filter(function (i) { return i.points.length > 1; });
  }
  function instrumentValue(inst) {
    var last = inst.points[inst.points.length - 1];
    return last ? (inst.fx ? fxNumber(last.close) : marketNumber(last.close)) : '—';
  }

  /* --- charts (SVG, no libraries) --- */
  function spark(points) {
    var sample = points.slice(-30);
    if (sample.length < 2) return '';
    var cls = moveClass(pctChange(sample[0].close, sample[sample.length - 1].close));
    var g = chartGeometry(sample, 120, 32, { left: 1, right: 1, top: 3, bottom: 3 });
    return '<svg class="ws-spark ' + (cls || '') + '" viewBox="0 0 120 32" preserveAspectRatio="none" aria-hidden="true"><path d="' + g.line + '" fill="none" stroke="currentColor" stroke-width="1.6" vector-effect="non-scaling-stroke"></path></svg>';
  }

  function narrowChart() {
    try { return window.matchMedia('(max-width: 680px)').matches; } catch (e) { return false; }
  }

  function comparisonChart(seriesList, rangeKey, label) {
    var days = PERIOD_DAYS[rangeKey] || 91;
    var sets = seriesList.map(function (s) {
      var pts = pointsSince(s.points, days);
      if (pts.length < 2) return null;
      var base = pts[0].close;
      return { name: s.name, colour: s.colour, pts: pts.map(function (p) { return { date: p.date, v: (p.close / base - 1) * 100 }; }) };
    }).filter(Boolean);
    if (!sets.length) return '<p class="ws-empty">' + (marketLoadFailed ? 'Index data is temporarily unavailable.' : 'Loading daily closes…') + '</p>';
    var all = sets.reduce(function (a, s) { return a.concat(s.pts.map(function (p) { return p.v; })); }, [0]);
    var min = Math.min.apply(null, all), max = Math.max.apply(null, all);
    var pad = (max - min) * 0.12 || 1; min -= pad; max += pad;
    var dates = sets.reduce(function (a, s) { return a.concat(s.pts.map(function (p) { return p.date; })); }, []).sort();
    var d0 = Date.parse(dates[0]), d1 = Date.parse(dates[dates.length - 1]) || d0 + 1;
    var W = narrowChart() ? 380 : 760, H = narrowChart() ? 260 : 300, L = 46, R = 14, T = 14, B = 30;
    function x(date) { return L + (Date.parse(date) - d0) / Math.max(1, d1 - d0) * (W - L - R); }
    function y(v) { return T + (max - v) / (max - min) * (H - T - B); }
    var ticks = [];
    var step = (max - min) / 4;
    for (var i = 0; i <= 4; i++) ticks.push(max - step * i);
    var grid = ticks.map(function (v) {
      return '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '" class="ws-grid-line"></line>' +
        '<text x="' + (L - 8) + '" y="' + (y(v) + 4).toFixed(1) + '" text-anchor="end" class="ws-axis">' + signedPct(v, 1) + '</text>';
    }).join('') + '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(0).toFixed(1) + '" y2="' + y(0).toFixed(1) + '" class="ws-zero-line"></line>';
    var lines = sets.map(function (s) {
      var d = s.pts.map(function (p, n) { return (n ? 'L' : 'M') + x(p.date).toFixed(1) + ',' + y(p.v).toFixed(1); }).join(' ');
      return '<path d="' + d + '" fill="none" stroke="' + s.colour + '" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"></path>';
    }).join('');
    var axis = '<text x="' + L + '" y="' + (H - 8) + '" class="ws-axis">' + esc(marketDate(dates[0], true)) + '</text>' +
      '<text x="' + (W - R) + '" y="' + (H - 8) + '" text-anchor="end" class="ws-axis">' + esc(marketDate(dates[dates.length - 1], true)) + '</text>';
    var legend = '<ul class="ws-legend">' + sets.map(function (s) {
      var end = s.pts[s.pts.length - 1].v;
      return '<li><span class="ws-swatch" style="background:' + s.colour + '"></span>' + esc(s.name) + ' <strong class="' + moveClass(end) + '">' + signedPct(end) + '</strong></li>';
    }).join('') + '</ul>';
    return legend + '<svg class="ws-chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(label) + '">' + grid + lines + axis + '</svg>';
  }

  function priceChart(points, label, digits) {
    if (points.length < 2) return '<p class="ws-empty">Not enough data for a chart.</p>';
    var W = narrowChart() ? 380 : 760, H = narrowChart() ? 240 : 280;
    var g = chartGeometry(points, W, H, { left: 64, right: 14, top: 14, bottom: 30 });
    var fmt = digits === 'fx' ? fxNumber : marketNumber;
    var grid = [0, 1, 2, 3].map(function (n) {
      var yy = 14 + n * (H - 44) / 3, v = g.max - n / 3 * (g.max - g.min);
      return '<line x1="64" x2="' + (W - 14) + '" y1="' + yy.toFixed(1) + '" y2="' + yy.toFixed(1) + '" class="ws-grid-line"></line><text x="56" y="' + (yy + 4).toFixed(1) + '" text-anchor="end" class="ws-axis">' + fmt(v) + '</text>';
    }).join('');
    return '<svg class="ws-chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(label) + '">' + grid +
      '<path d="' + g.area + '" class="ws-area"></path><path d="' + g.line + '" fill="none" class="ws-line" vector-effect="non-scaling-stroke"></path>' +
      '<text x="64" y="' + (H - 8) + '" class="ws-axis">' + esc(marketDate(points[0].date, true)) + '</text>' +
      '<text x="' + (W - 14) + '" y="' + (H - 8) + '" text-anchor="end" class="ws-axis">' + esc(marketDate(points[points.length - 1].date, true)) + '</text></svg>';
  }

  function rangeButtons(act, current, options) {
    return '<div class="ws-segmented" role="group" aria-label="Time range">' + options.map(function (r) {
      return '<button type="button" data-act="' + act + '" data-id="' + r + '" aria-pressed="' + (current === r) + '">' + r + '</button>';
    }).join('') + '</div>';
  }

  function widget(title, sub, body, cls, extraHead) {
    return '<section class="ws-widget ' + (cls || '') + '"><div class="ws-widget-head"><div><h2>' + esc(title) + '</h2>' +
      (sub ? '<p>' + sub + '</p>' : '') + '</div>' + (extraHead || '') + '</div><div class="ws-widget-body">' + body + '</div></section>';
  }

  function sourceLine() {
    var bits = [];
    if (marketData) bits.push('Index closes: <a href="https://finance.yahoo.com/" target="_blank" rel="noopener noreferrer">Yahoo Finance</a>');
    if (forexData) bits.push('Currencies: <a href="' + esc(forexData.sourceUrl) + '" target="_blank" rel="noopener noreferrer">ECB reference rates</a>, ' + esc(marketDate(forexData.asOf)));
    return bits.length ? '<p class="ws-sources">' + bits.join(' · ') + ' · Daily data, not a live feed.</p>' : '';
  }

  /* --- header ticker (static strip, scrolls sideways on small screens) --- */
  function tradingTicker() {
    var items = tradingInstruments().slice(0, 10);
    if (!items.length) return '<div class="ws-ticker-strip"><span class="ws-ticker-loading">' + (marketLoadFailed ? 'Market data unavailable' : 'Loading market data…') + '</span></div>';
    return '<div class="ws-ticker-strip" role="list" aria-label="Latest daily closes">' + items.map(function (inst) {
      var ch = periodChange(inst.points, '1D');
      return '<span class="ws-ticker-item" role="listitem"><span>' + esc(inst.short) + '</span><strong>' + instrumentValue(inst) + '</strong><em class="' + moveClass(ch) + '">' + signedPct(ch) + '</em></span>';
    }).join('') + '</div>';
  }

  /* --- Overview --- */
  function indexCards() {
    return '<div class="ws-index-row">' + MARKETS.map(function (m) {
      var pts = marketPoints(m.id), last = pts[pts.length - 1], ch = periodChange(pts, '1D');
      return '<button type="button" class="ws-index-card" data-act="wsmarket" data-id="' + esc(m.id) + '" aria-label="Open ' + esc(m.index) + ' chart">' +
        '<span class="ws-index-name">' + esc(m.index) + '<small>' + esc(m.city) + '</small></span>' +
        (last ? '<strong>' + marketNumber(last.close) + '</strong><span class="ws-index-meta"><em class="' + moveClass(ch) + '">' + signedPct(ch) + '</em> ' + esc(marketDate(last.date)) + ' close</span>' + spark(pts) :
          '<strong>—</strong><span class="ws-index-meta">' + (marketLoadFailed ? 'Unavailable' : 'Loading…') + '</span>') + '</button>';
    }).join('') + '</div>';
  }

  function currencyTable(limit) {
    if (!forexData) return '<p class="ws-empty">' + (forexState === 'error' ? 'Currency reference rates are being collected for the first time and will appear after the next update.' : 'Loading currency rates…') + '</p>';
    return '<table class="ws-table ws-fx-table"><thead><tr><th scope="col">Pair</th><th scope="col" class="num">Rate</th><th scope="col" class="num">Day</th><th scope="col" class="num">Month</th></tr></thead><tbody>' +
      FX_PAIRS.slice(0, limit || FX_PAIRS.length).map(function (pair) {
        var pts = fxSeries(pair[0], pair[1]), last = pts[pts.length - 1];
        var d = periodChange(pts, '1D'), m = periodChange(pts, '1M');
        return '<tr><th scope="row">' + esc(pair[0] + '/' + pair[1]) + '</th><td class="num">' + (last ? fxNumber(last.close) : '—') +
          '</td><td class="num ' + moveClass(d) + '">' + signedPct(d) + '</td><td class="num ' + moveClass(m) + '">' + signedPct(m) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  function upcomingEvents(limit) {
    if (!calendarData) return '<p class="ws-empty">' + (calendarState === 'error' ? 'Calendar unavailable.' : 'Loading calendar…') + '</p>';
    var today = new Date().toISOString().slice(0, 10);
    var next = calendarData.events.filter(function (e) { return e.date >= today; }).slice(0, limit);
    if (!next.length) return '<p class="ws-empty">No scheduled events listed yet.</p>';
    return '<ol class="ws-agenda">' + next.map(calendarRow).join('') + '</ol>';
  }

  function marketWorkspaceOverview() {
    var monitor = comparisonChart(MARKETS.map(function (m, i) { return { name: m.index, colour: SERIES_COLOURS[i], points: marketPoints(m.id) }; }),
      state.monitorRange, 'Index performance over ' + state.monitorRange + ', rebased to zero at the start of the period');
    return indexCards() + renderExchangeSessions() +
      '<div class="ws-grid">' +
      widget('Market monitor', 'Index performance since the start of the period', monitor, 'ws-span-8', rangeButtons('wsmonitorrange', state.monitorRange, ['1M', '3M', '6M', '1Y'])) +
      widget('Currencies', 'ECB euro reference rates, converted', currencyTable(7) + '<button type="button" class="ws-text-button" data-act="wstab" data-id="movers">All cross rates →</button>', 'ws-span-4') +
      widget('Market headlines', 'Latest business and finance reporting from Pheme’s publishers', '<div id="ws-market-headlines">' + marketWorkspaceNewsHtml(marketRelatedNews(null, ''), 9) + '</div>', 'ws-span-8',
        '<button type="button" class="ws-text-button" data-act="wstab" data-id="news">All news →</button>') +
      '<div class="ws-span-4 ws-stack">' +
      widget('Watchlist', '<span id="ws-watch-count">' + state.marketWatch.length + ' saved</span>', '<div id="ws-watchlist-content">' + marketWorkspaceWatchlist() + '</div>', '') +
      widget('Coming up', 'Scheduled central bank and data releases', upcomingEvents(3) + '<button type="button" class="ws-text-button" data-act="wstab" data-id="calendar">Full calendar →</button>', '') +
      '</div></div>' + sourceLine();
  }

  /* --- Company --- */
  var COMPANY_PANELS = [{ id: 'profile', name: 'Profile' }, { id: 'chart', name: 'Price' }, { id: 'technicals', name: 'Technicals' }, { id: 'financials', name: 'Financials' }];

  function sma(points, n) {
    if (points.length < n) return NaN;
    return points.slice(-n).reduce(function (a, p) { return a + p.close; }, 0) / n;
  }
  function rsi(points, n) {
    if (points.length <= n) return NaN;
    var gain = 0, loss = 0, recent = points.slice(-(n + 1));
    for (var i = 1; i < recent.length; i++) {
      var d = recent[i].close - recent[i - 1].close;
      if (d > 0) gain += d; else loss -= d;
    }
    if (!loss) return gain ? 100 : 50;
    return 100 - 100 / (1 + gain / loss);
  }
  function factList(rows) {
    rows = rows.filter(function (r) { return r[1] !== '' && r[1] !== null && r[1] !== undefined && r[1] !== '—'; });
    return '<dl class="ws-facts">' + rows.map(function (r) { return '<div><dt>' + esc(r[0]) + '</dt><dd>' + r[1] + '</dd></div>'; }).join('') + '</dl>';
  }
  function bigNumber(v) {
    if (!Number.isFinite(v)) return '—';
    var units = [[1e12, ' tn'], [1e9, ' bn'], [1e6, ' m']];
    for (var i = 0; i < units.length; i++) if (Math.abs(v) >= units[i][0]) return (v / units[i][0]).toFixed(1) + units[i][1];
    return v.toLocaleString('en-GB');
  }

  function companyFundamentalsHtml(company) {
    var data = fundamentalsFeed && fundamentalsFeed.latest[company.tv];
    var link = 'https://www.sec.gov/edgar/search/';
    if (!data || data.status !== 'available') return '<p class="ws-note">' +
      (fundamentalsState === 'loading' ? 'Loading annual SEC filings…' : 'Native annual financial data unavailable for this listing.') +
      ' <a href="' + esc(link) + '" target="_blank" rel="noopener noreferrer">Search official SEC filings</a>.</p>';
    var labels = {revenue:'Revenue',netIncome:'Net income',operatingIncome:'Operating income',operatingCashFlow:'Operating cash flow',capitalExpenditure:'Capital expenditure',assets:'Total assets',liabilities:'Total liabilities',equity:'Shareholders’ equity',cash:'Cash and equivalents',dilutedEPS:'Diluted EPS'};
    var money = function(v) { return Number.isFinite(v) ? 'USD ' + bigNumber(v) : '—'; };
    var percent = function(v) { return Number.isFinite(v) ? v.toFixed(1) + '%' : '—'; };
    var rows = Object.keys(labels).map(function(k) {
      var f = data.metrics[k];
      return '<tr><th scope="row">' + labels[k] + '</th><td class="num">' + (f ? (k === 'dilutedEPS' ? 'USD ' + f.value.toFixed(2) + ' / share' : money(f.value)) : '—') +
        '</td><td>' + (f ? esc(f.filed) : '—') + '</td></tr>';
    }).join('');
    var history = (data.history || []).slice().reverse().filter(function(h){return h.revenue && Number.isFinite(h.revenue.value);});
    var max = Math.max(1, ...history.map(function(h){return Math.abs(h.revenue.value);}));
    return '<div class="ws-kicker">PHEME financials · ' + esc(company.tv) + ' · Annual SEC filings · USD</div><h3>Fiscal year ended ' + esc(data.periodEnd) + '</h3>' +
      factList([['Revenue growth',percent(data.derived.revenueGrowthPct)],['Net margin',percent(data.derived.netMarginPct)],['Operating margin',percent(data.derived.operatingMarginPct)],['Free cash flow',money(data.derived.freeCashFlowUSD)]]) +
      '<h3>Annual revenue</h3>' + history.map(function(h){return '<div style="display:grid;grid-template-columns: minmax(75px,1fr) 2fr minmax(65px,1fr);gap:8px;align-items:center;margin:8px 0"><span>' + esc(h.end) + '</span><div style="height:12px;background:var(--paper-alt)"><div style="height:100%;background:var(--blue);width:' + Math.min(100,Math.abs(h.revenue.value)/max*100).toFixed(2) + '%"></div></div><span>' + esc(bigNumber(h.revenue.value)) + '</span></div>';}).join('') +
      '<h3>Reported financial statements</h3><div style="overflow-x:auto"><table class="ws-table"><thead><tr><th>Metric</th><th>USD / USD per share</th><th>Filed</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<p class="ws-note">Source: <a href="https://www.sec.gov/edgar/browse/?CIK=' + encodeURIComponent(fundamentalsFeed.companies[company.tv].cik) + '" target="_blank" rel="noopener noreferrer">SEC EDGAR filings</a>. Missing values are not estimated. Annual data, not current share prices. <a href="api/fundamentals/v1/input.json">Machine-readable JSON</a>.</p>';
  }

  function companyMarketWidgetHtml(company, technical) {
    if (!iexSymbolFor(company)) return '<p class="ws-empty">Pheme’s price history covers US-listed companies (from IEX). ' + esc(company.name) + ' is listed on ' + esc(company.exchange) + '.</p>';
    var history = iexHistory(company);
    if (history === 'loading') return '<p class="ws-empty">Loading IEX price history…</p>';
    if (!history || history.sinceSplit.length < 2) {
      var days = iexIndex && iexIndex.tradingDays;
      return '<p class="ws-empty">' + (days ? 'No IEX trades recorded for ' + esc(company.ticker) + ' in the ' + days + ' trading days Pheme has collected.' : 'Pheme is still collecting IEX price history. It fills in a little more after each trading day.') + '</p>' + iexAttribution();
    }
    var pts = history.sinceSplit, last = pts[pts.length - 1], dayMove = periodChange(pts, '1D');
    if (technical) {
      var year = pointsSince(pts, 366);
      var hi = Math.max.apply(null, year.map(function (p) { return p.high || p.close; })), lo = Math.min.apply(null, year.map(function (p) { return p.low || p.close; }));
      var vs = function (n) { var m = sma(pts, n); return Number.isFinite(m) ? marketNumber(m) + ' <span class="' + moveClass(last.close - m) + '">' + (last.close >= m ? 'above' : 'below') + '</span>' : 'Needs ' + n + ' sessions'; };
      var r = rsi(pts, 14);
      var ret = function (label) { var v = periodChange(pts, label); return Number.isFinite(v) ? '<span class="' + moveClass(v) + '">' + signedPct(v) + '</span>' : 'Not enough history yet'; };
      return '<div class="ws-kicker">Technical analysis · ' + esc(company.tv) + '</div><h3>Trend and momentum</h3>' +
        factList([
          ['Last trade on IEX', marketNumber(last.close) + ' <small>' + esc(marketDate(last.date, true)) + '</small>'], ['20-day average', vs(20)], ['50-day average', vs(50)], ['200-day average', vs(200)],
          ['RSI (14 days)', Number.isFinite(r) ? r.toFixed(1) + (r >= 70 ? ' · overbought zone' : r <= 30 ? ' · oversold zone' : '') : 'Needs 15 sessions'],
          ['High in period shown', marketNumber(hi)], ['Low in period shown', marketNumber(lo)],
          ['1 week', ret('1W')], ['1 month', ret('1M')], ['1 year', ret('1Y')],
          ['IEX volume (latest)', Number(last.volume || 0).toLocaleString('en-GB') + ' shares']
        ]) + '<p class="ws-note">Calculated by Pheme from ' + pts.length + ' daily sessions. Indicators describe past prices; they are not advice.</p>' + iexCaveat(history) + iexAttribution();
    }
    var shown = pointsSince(pts, PERIOD_DAYS[state.monitorRange] || 91);
    return '<div class="ws-price-head"><strong>' + marketNumber(last.close) + ' <small>USD</small></strong>' +
      '<span class="' + moveClass(dayMove) + '">' + signedPct(dayMove) + ' on the day</span><span>Last trade on IEX · ' + esc(marketDate(last.date, true)) + '</span></div>' +
      rangeButtons('wsmonitorrange', state.monitorRange, ['1M', '3M', '6M', '1Y']) + priceChart(shown, company.name + ' daily closes on IEX') +
      iexCaveat(history) + iexAttribution();
  }

  function companyPanel(company) {
    var eligible = LICENSED_SYMBOLS.indexOf(company.ticker) !== -1 && company.tv === 'NASDAQ:' + company.ticker;
    var history = eligible ? companyHistory(company.ticker) : null, profile = eligible ? companyProfile(company.ticker) : null, quote = eligible ? companyQuote(company.ticker) : null;
    switch (state.marketCompanyPanel) {
      case 'technicals':
        if (!history) return companyMarketWidgetHtml(company, true);
        var last = history[history.length - 1].close, year = pointsSince(history, 366);
        var hi = Math.max.apply(null, year.map(function (p) { return p.close; })), lo = Math.min.apply(null, year.map(function (p) { return p.close; }));
        var vs = function (n) { var m = sma(history, n); return Number.isFinite(m) ? marketNumber(m) + ' <span class="' + moveClass(last - m) + '">' + (last >= m ? 'above' : 'below') + '</span>' : '—'; };
        var r = rsi(history, 14);
        return factList([
          ['Last close', marketNumber(last)], ['20-day average', vs(20)], ['50-day average', vs(50)], ['200-day average', vs(200)],
          ['RSI (14 days)', Number.isFinite(r) ? r.toFixed(0) + (r >= 70 ? ' · overbought zone' : r <= 30 ? ' · oversold zone' : '') : '—'],
          ['52-week high', marketNumber(hi)], ['52-week low', marketNumber(lo)],
          ['1 month', '<span class="' + moveClass(periodChange(history, '1M')) + '">' + signedPct(periodChange(history, '1M')) + '</span>'],
          ['1 year', '<span class="' + moveClass(periodChange(history, '1Y')) + '">' + signedPct(periodChange(history, '1Y')) + '</span>']
        ]) + '<p class="ws-note">Calculated by Pheme from daily closes. Indicators describe past prices; they are not advice.</p>';
      case 'financials':
        return companyFundamentalsHtml(company) + (profile ? factList([
          ['Market value', profile.marketCap ? bigNumber(profile.marketCap) + (quote && quote.currency ? ' ' + esc(quote.currency) : '') : '—'],
          ['Beta', Number.isFinite(profile.beta) ? profile.beta.toFixed(2) : '—'], ['Last dividend', Number.isFinite(profile.lastDividend) ? marketNumber(profile.lastDividend) : '—'],
          ['52-week range', esc(profile.range52w || '')], ['Employees', Number.isFinite(profile.employees) ? profile.employees.toLocaleString('en-GB') : '—']
        ]) + '<p class="ws-note">Additional metrics: ' + esc(profile.source || 'licensed provider') + '.</p>' : '');
      case 'profile':
        return factList([
          ['Ticker', esc(company.ticker)], ['Exchange', esc(company.exchange)], ['Sector', esc(profile && profile.sector || company.sector)],
          ['Industry', esc(profile && profile.industry || '')], ['Country', esc(profile && profile.country || '')], ['Chief executive', esc(profile && profile.ceo || '')],
          ['Website', profile && profile.website ? '<a href="' + esc(profile.website) + '" target="_blank" rel="noopener noreferrer">' + esc(profile.website.replace(/^https:\/\//, '')) + '</a>' : '']
        ]) + (profile && profile.description ? '<p class="ws-company-about">' + esc(profile.description) + '</p>' : '<p class="ws-note">From Pheme’s company directory. A fuller profile appears once licensed company data is switched on.</p>');
      default:
        if (!history) return companyMarketWidgetHtml(company, false);
        var pts = pointsSince(history, PERIOD_DAYS[state.monitorRange] || 91);
        var lastPt = history[history.length - 1], day = periodChange(history, '1D');
        return '<div class="ws-price-head"><strong>' + marketNumber(lastPt.close) + (quote && quote.currency ? ' <small>' + esc(quote.currency) + '</small>' : '') + '</strong>' +
          '<span class="' + moveClass(day) + '">' + signedPct(day) + ' on the day</span><span>Close ' + esc(marketDate(lastPt.date, true)) + '</span></div>' +
          rangeButtons('wsmonitorrange', state.monitorRange, ['1M', '3M', '6M', '1Y']) + priceChart(pts, company.name + ' daily closes') +
          '<p class="ws-note">Daily closes from ' + esc(quote && quote.source || 'a licensed provider') + '. Not a live price.</p>';
    }
  }

  function marketWorkspaceCompany() {
    var company = selectedMarketCompany();
    var watched = state.marketWatch.indexOf(company.tv) !== -1 || state.marketWatch.indexOf(company.name) !== -1;
    var panel = COMPANY_PANELS.some(function (p) { return p.id === state.marketCompanyPanel; }) ? state.marketCompanyPanel : 'profile';
    state.marketCompanyPanel = panel;
    var mentions = marketRelatedNews(company, '');
    return '<div class="ws-company-header"><div><span class="ws-kicker">' + esc(company.ticker) + ' · ' + esc(company.exchange) + '</span><h2>' + esc(company.name) + '</h2>' +
      '<p>' + esc(company.sector) + ' · ' + mentions.length + ' recent ' + (mentions.length === 1 ? 'article mentions' : 'articles mention') + ' this company</p></div>' +
      '<button type="button" class="ws-star-button" data-act="wswatch" data-id="' + esc(company.tv) + '" aria-pressed="' + watched + '">' + (watched ? '★ In watchlist' : '☆ Add to watchlist') + '</button></div>' +
      '<div class="ws-grid">' +
      '<section class="ws-widget ws-span-8"><div class="ws-widget-head"><div class="ws-company-switch" role="group" aria-label="Company views">' +
      COMPANY_PANELS.map(function (o) { return '<button type="button" data-act="wscompanypanel" data-id="' + o.id + '" aria-pressed="' + (panel === o.id) + '">' + o.name + '</button>'; }).join('') +
      '</div></div><div class="ws-widget-body" id="ws-company-panel">' + companyPanel(company) + '</div></section>' +
      widget('In the news', 'Reporting that mentions ' + esc(company.name), '<div class="ws-scroll" id="ws-company-news">' + marketWorkspaceNewsHtml(mentions, 24) + '</div>', 'ws-span-4') +
      '</div>';
  }

  /* --- Heatmap --- */
  function heatColour(v) {
    if (!Number.isFinite(v)) return 'var(--paper-alt)';
    var t = Math.min(1, Math.abs(v) / 3);
    return v >= 0 ? 'hsl(162 ' + Math.round(25 + 45 * t) + '% ' + Math.round(88 - 50 * t) + '%)' : 'hsl(348 ' + Math.round(25 + 45 * t) + '% ' + Math.round(90 - 48 * t) + '%)';
  }
  function heatTiles(items) {
    return '<div class="ws-heat">' + items.map(function (it) {
      var v = it.change, dark = Number.isFinite(v) && Math.abs(v) >= 2.6;
      return '<' + (it.act ? 'button type="button" data-act="' + it.act + '" data-id="' + esc(it.id) + '"' : 'div') + ' class="ws-heat-tile' + (dark ? ' is-strong' : '') + '" style="background:' + heatColour(v) + '">' +
        '<span>' + esc(it.label) + '</span><strong>' + signedPct(v) + '</strong><small>' + esc(it.sub || '') + '</small></' + (it.act ? 'button' : 'div') + '>';
    }).join('') + '</div>';
  }
  function marketWorkspaceHeatmap() {
    var period = state.heatRange;
    var indices = MARKETS.map(function (m) { return { id: m.id, act: 'wsmarket', label: m.index, sub: m.city, change: periodChange(marketPoints(m.id), period) }; });
    var fx = forexData ? FX_CODES.filter(function (c) { return c !== 'GBP'; }).concat(['CNY']).map(function (c) {
      // Positive means the pound bought more of that currency over the period.
      return { label: 'GBP/' + c, sub: 'Pound vs ' + c, change: periodChange(fxSeries('GBP', c), period) };
    }) : [];
    var quotes = heatmapCompanies().map(function (c) {
      var h = c.tv === 'NASDAQ:' + c.ticker ? companyHistory(c.ticker) : null, row = iexRow(c);
      var change = h ? periodChange(h, period) : row && row.returns ? row.returns[period] : NaN;
      return { id: c.tv, act: 'wscompany', label: c.ticker, sub: c.name, change: change };
    }).filter(function (q) { return Number.isFinite(q.change); });
    return '<div class="ws-toolbar"><p>Colour shows the change over the period: <span class="is-up">green rose</span>, <span class="is-down">red fell</span>. Stronger colour means a bigger move (±3% or more is darkest).</p>' +
      rangeButtons('wsheatrange', period, ['1D', '1W', '1M', '3M']) + '</div>' +
      '<div class="ws-grid">' +
      widget('Stock indices', 'Completed daily closes', heatTiles(indices), 'ws-span-12') +
      widget('The pound against other currencies', 'ECB reference rates', fx.length ? heatTiles(fx) : currencyTable(), 'ws-span-12') +
      widget('Companies', 'Your watchlist and large US companies · change over the selected period, from IEX trades', quotes.length ? heatTiles(quotes) + iexAttribution() :
        '<p class="ws-empty">' + (iexIndexState === 'loading' ? 'Loading IEX price history…' : 'Company moves appear once Pheme has collected enough IEX trading days.') + '</p>', 'ws-span-12') +
      '</div>' + sourceLine();
  }

  /* --- Movers & FX --- */
  function crossRateMatrix() {
    if (!forexData) return currencyTable();
    var day = forexData.days[forexData.days.length - 1];
    return '<div class="ws-table-scroll" role="region" aria-label="Cross rates table" tabindex="0"><table class="ws-table ws-matrix"><caption>One unit of the row currency in the column currency · ' + esc(marketDate(day.date, true)) + '</caption><thead><tr><th scope="col"></th>' +
      FX_CODES.map(function (c) { return '<th scope="col" class="num">' + c + '</th>'; }).join('') + '</tr></thead><tbody>' +
      FX_CODES.map(function (row) {
        return '<tr><th scope="row">' + row + '</th>' + FX_CODES.map(function (col) {
          return row === col ? '<td class="num is-self">—</td>' : '<td class="num">' + fxNumber(fxRate(day, row, col)) + '</td>';
        }).join('') + '</tr>';
      }).join('') + '</tbody></table></div>';
  }
  function moversList() {
    var list = tradingInstruments().map(function (i) { return { inst: i, change: periodChange(i.points, '1D') }; })
      .filter(function (m) { return Number.isFinite(m.change); })
      .sort(function (a, b) { return Math.abs(b.change) - Math.abs(a.change); });
    if (!list.length) return '<p class="ws-empty">Loading…</p>';
    var maxAbs = Math.max.apply(null, list.map(function (m) { return Math.abs(m.change); })) || 1;
    return '<ol class="ws-movers">' + list.map(function (m) {
      var w = Math.max(2, Math.abs(m.change) / maxAbs * 100);
      return '<li><span class="ws-mover-name">' + esc(m.inst.short) + '<small>' + esc(m.inst.kind) + ' · ' + instrumentValue(m.inst) + '</small></span>' +
        '<span class="ws-mover-bar"><i class="' + moveClass(m.change) + '" style="width:' + w.toFixed(1) + '%"></i></span><strong class="' + moveClass(m.change) + '">' + signedPct(m.change) + '</strong></li>';
    }).join('') + '</ol>';
  }
  function heatmapCompanies() {
    var seen = Object.create(null), list = [];
    state.marketWatch.concat(LICENSED_SYMBOLS.map(function (t) { return 'NASDAQ:' + t; })).forEach(function (id) {
      var c = findMarketCompany(id) || MARKET_DIRECTORY.find(function (x) { return x.name === id || x.ticker === id; });
      if (c && !seen[c.tv]) { seen[c.tv] = true; list.push(c); }
    });
    return list.slice(0, 18);
  }
  /* Biggest risers and fallers on IEX's latest session, among companies with enough IEX trades to be meaningful. */
  function iexMovers(limit) {
    if (!iexIndex || !iexIndex.asOf) return [];
    var rows = Object.keys(iexIndex.symbols).map(function (symbol) {
      var row = iexIndex.symbols[symbol];
      return { symbol: symbol, tv: row.tv, close: row.close, change: row.returns && row.returns['1D'], ok: row.date === iexIndex.asOf && row.trades >= 200 };
    }).filter(function (r) { return r.ok && Number.isFinite(r.change); });
    rows.sort(function (a, b) { return b.change - a.change; });
    return { up: rows.slice(0, limit), down: rows.slice(-limit).reverse() };
  }
  function moverRows(rows) {
    return '<ol class="ws-movers">' + rows.map(function (q) {
      var c = findMarketCompany(q.tv);
      return '<li><span class="ws-mover-name"><button type="button" class="ws-link-button" data-act="wscompany" data-id="' + esc(q.tv) + '">' + esc(q.symbol) + '</button><small>' + esc(c ? c.name : q.tv) + ' · ' + marketNumber(q.close) + '</small></span><span></span><strong class="' + moveClass(q.change) + '">' + signedPct(q.change) + '</strong></li>';
    }).join('') + '</ol>';
  }
  function marketWorkspaceMovers() {
    var movers = iexMovers(8);
    return '<div class="ws-grid">' +
      widget('Biggest moves', 'Latest daily change, indices and currencies', moversList(), 'ws-span-5') +
      widget('Cross rates', 'Derived from ECB euro reference rates', crossRateMatrix(), 'ws-span-7') +
      (movers.up && movers.up.length ?
        widget('Biggest risers', 'US companies · IEX session of ' + esc(marketDate(iexIndex.asOf, true)) + ' · at least 200 IEX trades', moverRows(movers.up), 'ws-span-6') +
        widget('Biggest fallers', 'Same session and threshold', moverRows(movers.down) + iexAttribution(), 'ws-span-6') :
        widget('Company movers', 'US companies, from IEX trades', '<p class="ws-empty">' + (iexIndexState === 'loading' ? 'Loading IEX price history…' : 'Company movers appear once Pheme has collected IEX trading days.') + '</p>', 'ws-span-12')) +
      '</div>' + sourceLine();
  }

  /* --- Calendar --- */
  function zonedTime(date, time, zone) {
    // Find the instant whose wall-clock time in `zone` is date+time.
    var guess = Date.parse(date + 'T' + time + ':00Z');
    for (var i = 0; i < 2; i++) {
      var parts = {};
      new Intl.DateTimeFormat('en-GB', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        .formatToParts(new Date(guess)).forEach(function (p) { parts[p.type] = p.value; });
      var shown = Date.parse(parts.year + '-' + parts.month + '-' + parts.day + 'T' + parts.hour + ':' + parts.minute + ':00Z');
      guess += Date.parse(date + 'T' + time + ':00Z') - shown;
    }
    return new Date(guess);
  }
  function ukTime(d) {
    try { return d.toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; }
  }
  var REGION_FLAGS = { UK: 'UK', US: 'US', EU: 'EA', JP: 'JP', IN: 'IN', CN: 'CN' };
  function daysUntil(date) {
    var today = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
    return Math.round((Date.parse(date + 'T00:00:00Z') - today) / 86400000);
  }
  function calendarRow(e) {
    var when = '';
    if (e.time && e.timezone) {
      var instant = zonedTime(e.date, e.time, e.timezone);
      var uk = ukTime(instant);
      when = e.timezone === 'Europe/London' ? e.time + ' UK' : e.time + ' local · ' + uk + ' UK';
    }
    var n = daysUntil(e.date);
    var due = n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n > 1 ? 'In ' + n + ' days' : '';
    var day = new Date(e.date + 'T12:00:00Z');
    return '<li class="ws-event' + (n < 0 ? ' is-past' : '') + '"><time datetime="' + esc(e.date) + '"><span>' + day.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' }) + '</span><strong>' + day.getUTCDate() + '</strong><span>' + day.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }) + '</span></time>' +
      '<div><span class="ws-event-tags"><b class="ws-region">' + esc(REGION_FLAGS[e.region] || e.region) + '</b>' + (e.type === 'central-bank' ? 'Rate decision' : 'Data release') + (due ? ' · ' + due : '') + '</span>' +
      '<strong>' + esc(e.title) + '</strong>' +
      '<small>' + (when ? esc(when) + ' · ' : '') + (e.note ? esc(e.note) + ' · ' : '') + '<a href="' + esc(e.sourceUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(e.source) + ' ↗</a></small></div></li>';
  }
  function marketWorkspaceCalendar() {
    if (!calendarData) return '<p class="ws-empty">' + (calendarState === 'error' ? 'The calendar could not be loaded.' : 'Loading calendar…') + '</p>';
    var today = new Date().toISOString().slice(0, 10);
    var regions = calendarData.regions || {};
    var events = calendarData.events.filter(function (e) {
      return (state.calRegion === 'all' || e.region === state.calRegion) &&
        (state.calType === 'all' || e.type === state.calType) && (state.calPast || e.date >= today);
    });
    var months = [], byMonth = {};
    events.forEach(function (e) {
      var key = e.date.slice(0, 7);
      if (!byMonth[key]) { byMonth[key] = []; months.push(key); }
      byMonth[key].push(e);
    });
    var chip = function (act, id, label, current) { return '<button type="button" data-act="' + act + '" data-id="' + esc(id) + '" aria-pressed="' + (current === id) + '">' + esc(label) + '</button>'; };
    return '<div class="ws-toolbar ws-cal-filters"><div class="ws-segmented" role="group" aria-label="Region">' + chip('wscalregion', 'all', 'All regions', state.calRegion) +
      Object.keys(regions).map(function (r) { return chip('wscalregion', r, regions[r], state.calRegion); }).join('') + '</div>' +
      '<div class="ws-segmented" role="group" aria-label="Event type">' + chip('wscaltype', 'all', 'Everything', state.calType) + chip('wscaltype', 'central-bank', 'Rate decisions', state.calType) + chip('wscaltype', 'data', 'Data releases', state.calType) + '</div>' +
      '<label class="ws-check"><input type="checkbox" data-act="wscalpast"' + (state.calPast ? ' checked' : '') + '> Show past events</label></div>' +
      '<div class="ws-calendar">' + (months.length ? months.map(function (key) {
        return '<section class="ws-month"><h3>' + new Date(key + '-15T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) + '</h3><ol class="ws-agenda">' + byMonth[key].map(calendarRow).join('') + '</ol></section>';
      }).join('') : '<p class="ws-empty">No events match these filters.</p>') + '</div>' +
      '<p class="ws-sources">' + esc(calendarData.note || '') + ' Last checked ' + esc(marketDate(calendarData.checkedAt, true)) + '.</p>';
  }

  /* --- News --- */
  function marketWorkspaceNews() {
    return widget('Business & markets news', 'Latest articles from Pheme’s publishers. Search above to filter by company or keyword.',
      '<div class="ws-segmented ws-news-filter" role="group" aria-label="News filter">' +
      '<button type="button" data-act="wsnewsfilter" data-id="all" aria-pressed="' + (state.marketNewsFocus === 'all') + '">All business news</button>' +
      '<button type="button" data-act="wsnewsfilter" data-id="watchlist" aria-pressed="' + (state.marketNewsFocus === 'watchlist') + '">My watchlist</button></div>' +
      '<div id="ws-news-results" class="ws-news-columns">' + marketWorkspaceNewsHtml(state.marketNewsFocus === 'watchlist' ? marketRelatedNewsForWatchlist() : marketRelatedNews(null, state.marketSearch), 45) + '</div>', 'ws-news-workspace');
  }

  function marketRelatedNewsForWatchlist() {
    var results = [], seen = Object.create(null);
    state.marketWatch.forEach(function (name) {
      var company = MARKET_DIRECTORY.find(function (c) { return c.tv === name || c.name === name || c.ticker === name; });
      if (!company) return;
      marketRelatedNews(company, '').forEach(function (item) {
        if (!seen[item.article.url]) { seen[item.article.url] = true; results.push(item); }
      });
    });
    return results.sort(function (a, b) { return String(b.article.published || '').localeCompare(String(a.article.published || '')); });
  }

  /* --- World map --- */
  function marketWorkspaceMap() {
    var list = EXCHANGE_SESSIONS.map(function (ex) {
      var st = exchangeSessionState(ex), m = MARKETS.find(function (x) { return x.id === ex.id || (ex.id === 'mumbai' && x.id === 'india'); });
      var pts = m ? marketPoints(m.id) : [], last = pts[pts.length - 1], ch = periodChange(pts, '1D');
      return '<li><span class="ws-dot' + (st.open ? ' is-open' : '') + '" aria-hidden="true"></span><div><strong>' + esc(ex.name) + ' <small>' + esc(ex.code) + '</small></strong>' +
        '<span>' + esc(st.label) + ' · ' + esc(st.time) + ' local · ' + esc(ex.hours) + '</span></div>' +
        (last ? '<button type="button" data-act="wsmarket" data-id="' + esc(m.id) + '"><span>' + esc(m.index) + '</span><strong>' + marketNumber(last.close) + '</strong><em class="' + moveClass(ch) + '">' + signedPct(ch) + '</em></button>' : '') + '</li>';
    }).join('');
    return '<div class="ws-grid">' +
      '<section class="ws-widget ws-span-8 ws-map-panel"><div class="ws-widget-head"><div><h2>World exchanges</h2><p>Select a pin for the exchange and its index</p></div></div>' +
      '<div id="exchange-world-map" class="exchange-world-map ws-exchange-map" role="region" aria-label="Map of stock exchanges"></div></section>' +
      widget('Trading sessions', 'Usual weekday hours, excluding holidays', '<ul class="ws-exchange-list">' + list + '</ul>', 'ws-span-4') +
      '</div>';
  }

  /* --- Discover (native company directory screener) --- */
  var DISCOVER_PAGE = 40;
  function discoverMatches() {
    var q = state.discover.q.trim().toLowerCase();
    var list = MARKET_DIRECTORY.filter(function (c) {
      return (!state.discover.exchange || c.exchange === state.discover.exchange) &&
        (!state.discover.sector || c.sector === state.discover.sector) &&
        (!q || c.search.indexOf(q) !== -1);
    });
    var key = state.discover.sort;
    if (key === 'name' || key === 'ticker' || key === 'exchange' || key === 'sector') {
      list = list.slice().sort(function (a, b) { return String(a[key]).localeCompare(String(b[key])); });
    }
    return list;
  }
  function optionsFor(field, current, label) {
    var counts = Object.create(null);
    MARKET_DIRECTORY.forEach(function (c) { counts[c[field]] = (counts[c[field]] || 0) + 1; });
    return '<option value="">' + esc(label) + '</option>' + Object.keys(counts).sort().map(function (v) {
      return '<option value="' + esc(v) + '"' + (v === current ? ' selected' : '') + '>' + esc(v) + ' (' + counts[v] + ')</option>';
    }).join('');
  }
  function discoverRows() {
    var all = discoverMatches();
    var pages = Math.max(1, Math.ceil(all.length / DISCOVER_PAGE));
    var page = Math.min(state.discover.page, pages - 1);
    var rows = all.slice(page * DISCOVER_PAGE, (page + 1) * DISCOVER_PAGE);
    var licensed = companyDataLicensed();
    return '<p class="ws-result-count" aria-live="polite">' + all.length.toLocaleString('en-GB') + ' compan' + (all.length === 1 ? 'y' : 'ies') +
      (companyDirectoryState === 'loading' ? ' · loading the full directory…' : '') + '</p>' +
      '<div class="ws-table-scroll"><table class="ws-table ws-discover-table"><thead><tr>' +
      [['ticker', 'Ticker'], ['name', 'Company'], ['exchange', 'Exchange'], ['sector', 'Sector']].map(function (c) {
        return '<th scope="col"><button type="button" data-act="wsdiscoversort" data-id="' + c[0] + '" aria-pressed="' + (state.discover.sort === c[0]) + '">' + c[1] + '</button></th>';
      }).join('') + (licensed ? '<th scope="col" class="num">Price</th>' : '') + '<th scope="col"><span class="sr-only">Watchlist</span></th></tr></thead><tbody>' +
      rows.map(function (c) {
        var watched = state.marketWatch.indexOf(c.tv) !== -1 || state.marketWatch.indexOf(c.name) !== -1;
        var q = licensed && c.tv === 'NASDAQ:'+c.ticker && companyQuote(c.ticker);
        return '<tr><td><button type="button" class="ws-link-button ws-ticker" data-act="wscompany" data-id="' + esc(c.tv) + '">' + esc(c.ticker) + '</button></td>' +
          '<td><button type="button" class="ws-link-button" data-act="wscompany" data-id="' + esc(c.tv) + '">' + esc(c.name) + '</button></td><td>' + esc(c.exchange) + '</td><td>' + esc(c.sector) + '</td>' +
          (licensed ? '<td class="num">' + (q ? marketNumber(q.price) : '—') + '</td>' : '') +
          '<td class="num"><button type="button" class="ws-star" data-act="wswatch" data-id="' + esc(c.tv) + '" aria-pressed="' + watched + '" aria-label="' + (watched ? 'Remove ' : 'Add ') + esc(c.name) + (watched ? ' from' : ' to') + ' watchlist">' + (watched ? '★' : '☆') + '</button></td></tr>';
      }).join('') + '</tbody></table></div>' +
      (pages > 1 ? '<div class="ws-pager"><button type="button" data-act="wsdiscoverpage" data-id="' + (page - 1) + '"' + (page ? '' : ' disabled') + '>← Previous</button><span>Page ' + (page + 1) + ' of ' + pages + '</span>' +
        '<button type="button" data-act="wsdiscoverpage" data-id="' + (page + 1) + '"' + (page < pages - 1 ? '' : ' disabled') + '>Next →</button></div>' : '');
  }
  function marketWorkspaceDiscover() {
    return widget('Company directory', 'Browse ' + MARKET_DIRECTORY.length.toLocaleString('en-GB') + ' listed companies by exchange and sector' + (companyDataLicensed() ? '' : '. Prices appear here once licensed company data is switched on.'),
      '<div class="ws-toolbar ws-discover-filters"><label><span>Search</span><input id="ws-discover-q" type="search" autocomplete="off" placeholder="Name, ticker or keyword" value="' + esc(state.discover.q) + '"></label>' +
      '<label><span>Exchange</span><select id="ws-discover-exchange">' + optionsFor('exchange', state.discover.exchange, 'All exchanges') + '</select></label>' +
      '<label><span>Sector</span><select id="ws-discover-sector">' + optionsFor('sector', state.discover.sector, 'All sectors') + '</select></label></div>' +
      '<div id="ws-discover-results">' + discoverRows() + '</div>', 'ws-discover-panel');
  }

  function marketWorkspaceTradingView() {
    var company = selectedMarketCompany();
    var choices = heatmapCompanies().filter(function (c) { return iexSymbolFor(c); });
    if (!choices.some(function(c){return c.tv===company.tv;})) choices.unshift(company);
    var select = '<label for="ws-native-chart-company">Company</label> <select id="ws-native-chart-company" aria-label="Chart company">' +
      choices.map(function(c){return '<option value="' + esc(c.tv) + '"' + (c.tv===company.tv ? ' selected' : '') + '>' + esc(c.name+' · '+c.ticker) + '</option>';}).join('') + '</select>';
    var history = company.tv === 'NASDAQ:'+company.ticker ? companyHistory(company.ticker) : null;
    var price = history ? rangeButtons('wsmonitorrange', state.monitorRange, ['1M','3M','6M','1Y']) + priceChart(pointsSince(history, PERIOD_DAYS[state.monitorRange] || 91),company.name+' daily closes') + '<p class="ws-note">Licensed historical daily closes · not live.</p>' : companyMarketWidgetHtml(company,false);
    return widget('PHEME Charts', 'Native stock charts and technical analysis', '<div class="ws-toolbar">' + select + '</div>' + price + (history ? '' : companyMarketWidgetHtml(company,true)), 'ws-native-charts');
  }

  var MARKET_WORKSPACES = [
    {id:'overview',label:'Overview'}, {id:'tradingview',label:'Charts'}, {id:'company',label:'Company'},
    {id:'heatmap',label:'Heatmap'}, {id:'movers',label:'Movers & FX'}, {id:'calendar',label:'Calendar'},
    {id:'news',label:'News'}, {id:'octal',label:'Octal Engine'}, {id:'map',label:'World map'}, {id:'discover',label:'Discover'}
  ];

  function isMarketWorkspace(id) {
    return MARKET_WORKSPACES.some(function (workspace) { return workspace.id === id; });
  }

  function trading212Widget(note) {
    return '<section id="ws-octal-broker" class="ws-widget ws-trading212" tabindex="-1"><div class="ws-widget-head"><div><h2>Trading 212</h2>' +
      (note ? '<p>Unlock the private widget to preview and confirm a manual demo order.</p>' : '') + '</div></div>' +
      '<iframe title="Private Trading 212 account" loading="lazy" referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-forms" ' +
      'src="https://pheme-reader-api-production.up.railway.app/trading212/widget"></iframe></section>';
  }

  function loadOctalNews(force) {
    if (octalNewsState === 'loading' || (!force && octalNewsState !== 'idle')) return;
    octalNewsState = 'loading';
    var request = ++octalNewsRequest;
    fetch('https://pheme-reader-api-production.up.railway.app/v1/octal-news', {credentials:'omit',cache:'no-store'})
      .then(function(r) { if (!r.ok) throw new Error('Octal feed unavailable'); return r.json(); })
      .then(function(data) {
        if (data.schema !== 'pheme.octal-news.v1' || !Array.isArray(data.inferences) || !Array.isArray(data.links)) throw new Error('Invalid Octal feed');
        if (request === octalNewsRequest) { octalNews = data; octalNewsState = 'ready'; }
      }).catch(function() { if (request === octalNewsRequest) octalNewsState = 'error'; })
      .finally(function() { if (state.view === 'trading' && state.marketWorkspaceTab === 'octal' && !state.reading && !state.publisherArticle) render(); });
  }

  function octalSource(row) {
    var url = safeExternalUrl(row.url);
    return (url ? '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(row.headline || 'Source article') + '</a>' : esc(row.headline || 'Source article')) +
      '<small class="ws-note"> · ' + esc(row.publisher || '') + ' · ' + esc(row.published || '') + '</small>';
  }

  function octalNewsPanels() {
    if (!octalNews) {
      var unavailable = '<p class="ws-empty" role="status">' + (octalNewsState === 'error' ? 'Backend news intelligence unavailable. No example data substituted.' : 'Loading the backend news analysis…') + '</p>';
      return {signals:unavailable,evidence:unavailable,resources:unavailable};
    }
    var d = octalNews;
    var labels = {supported:'Supported',filtered:'Filtered',contested:'Contested',unknown:'Unknown',blocked:'Blocked'};
    var score = function(n){return Number.isInteger(n) && n >= 0 && n <= 7 ? esc(n) + '/7' : 'Unknown';};
    var signals = '<p class="ws-note" role="status">Backend snapshot: ' + esc(d.generatedAt) + ' · ' + esc(d.articleCount) + ' recent articles · ' + esc(d.evaluatedArticleCount) + ' automatic inferences' +
      (d.claimsTruncated ? ' · bounded shortlist' : '') + (octalNewsState === 'error' || d.status === 'degraded' ? ' · refresh degraded; showing last available analysis' : '') + '</p>';
    signals += d.inferences.length ? d.inferences.map(function(row){
      var inf = row.inference || {};
      return '<article class="ws-octal-record"><h3>' + octalSource(row) + '</h3><p><strong>' + esc(labels[inf.status] || inf.status || 'Unknown') +
        '</strong> · Octal evidence: ' + score(inf.octalResult) + '</p><p class="ws-note">' + esc(inf.reason || '') + '</p></article>';
    }).join('') : '<p class="ws-empty">No qualifying economic propositions in the current news window.</p>';
    var evidence = d.inferences.flatMap(function(row){return row.propositions || [];}).map(function(p){
      return '<article class="ws-octal-record"><h3>' + esc(p.key) + '</h3><p>' + esc(p.status) + ' · ' + score(p.octalCorroboration) + ' · ' + esc(p.supportingPublishers) + ' supporting / ' + esc(p.contradictingPublishers) + ' contradicting publishers</p>' +
      '<details><summary>Source evidence</summary>' + [p.anchor].concat(p.supporting || [],p.contradicting || [],p.qualified || []).filter(Boolean).map(function(row){return '<p>' + octalSource(row) + '</p>';}).join('') + '</details></article>';
    }).join('') || '<p class="ws-empty">No eligible claims extracted.</p>';
    var resources = Object.values(d.resources || {}).filter(function(r){return r.articles && r.articles.length;}).map(function(r){
      return '<article class="ws-octal-record"><h3>' + esc(r.node) + '</h3><p>' + esc(r.status) + ' · ' + esc(r.direction || 'Direction unknown') + ' · ' + score(r.octalCorroboration) + '</p><details><summary>Publisher reports</summary>' +
        r.articles.map(function(row){return '<p>' + octalSource(row) + '</p>';}).join('') + '</details></article>';
    }).join('') || '<p class="ws-empty">No resource signals extracted.</p>';
    resources += '<h3>Reported dependencies</h3>' + (d.links.length ? d.links.map(function(link){return '<article class="ws-octal-record"><strong>' + esc(link.source) + ' → ' + esc(link.target) + '</strong><p class="ws-note">Reported candidate · ' + esc(link.publisherCount) + ' publisher(s) · magnitude unknown</p>' + (link.evidence || []).map(function(row){return '<p>' + octalSource(row) + '</p>';}).join('') + '</article>';}).join('') : '<p class="ws-empty">No explicit resource dependency candidates extracted.</p>');
    resources += '<p class="ws-note">' + esc(d.scenario && d.scenario.reason || 'No calibrated cost scenario available.') + '</p>';
    return {signals:signals,evidence:evidence,resources:resources};
  }

  function marketWorkspaceOctal() {
    loadOctalNews(false);
    var news = octalNewsPanels();
    var company = selectedMarketCompany();
    var choices = LICENSED_SYMBOLS.map(function(ticker) { return findMarketCompany('NASDAQ:' + ticker); }).filter(Boolean);
    if (!choices.some(function(c) { return c.tv === company.tv; })) choices.unshift(company);
    var sections = [
      ['ws-octal-signals','Automatic inference'], ['ws-octal-broker','Trading 212'],
      ['ws-octal-evidence','Source evidence'], ['ws-octal-resources','Resource network'],
      ['ws-octal-financials','Company financials']
    ];
    return '<div class="ws-octal-hub"><header class="ws-widget ws-octal-intro"><div class="ws-kicker">PHEME-8 · Research workspace</div>' +
      '<h2>Octal Engine</h2><p>All news extraction and inference run on the backend automatically. Reported dependencies are not calibrated cost forecasts. Broker orders remain manually confirmed.</p>' +
      '<div class="ws-octal-company"><label for="ws-octal-company">Company financial context</label><select id="ws-octal-company">' +
      choices.map(function(c) { return '<option value="' + esc(c.tv) + '"' + (c.tv === company.tv ? ' selected' : '') + '>' + esc(c.name + ' · ' + c.ticker) + '</option>'; }).join('') +
      '</select></div><nav class="ws-octal-jumps" aria-label="Octal Engine sections">' +
      sections.map(function(item) { return '<button type="button" data-act="wsoctaljump" data-id="' + item[0] + '">' + item[1] + '</button>'; }).join('') + '</nav></header>' +
      '<section id="ws-octal-signals" tabindex="-1" aria-label="Signals and scenarios">' +
      widget('Automatic news inference', 'Read-only backend analysis · recent publisher reports', news.signals, 'ws-octal-news', '<button type="button" class="ws-text-button" data-act="wsoctalrefresh">Refresh results</button>') + '</section>' + trading212Widget(true) +
      '<section id="ws-octal-evidence" tabindex="-1" aria-label="Evidence and historical replay">' +
      widget('Source evidence', 'Supporting, contradictory and qualified claims', news.evidence, 'ws-octal-news') + '</section>' +
      '<section id="ws-octal-resources" tabindex="-1" aria-label="Resource network">' +
      widget('News-derived resource network', 'Reported relationships only · no example graph or assumed coefficients', news.resources, 'ws-octal-news') + '</section>' +
      '<section id="ws-octal-financials" tabindex="-1" aria-label="Company financials">' +
      widget('Company financial context', 'Reported accounting data, separate from evidence scores', companyFundamentalsHtml(company), 'ws-financial-context') + '</section></div>';
  }

  function renderTrading() {
    loadTradingData();
    var tab = isMarketWorkspace(state.marketWorkspaceTab) ? state.marketWorkspaceTab : 'overview';
    var results = marketSearchResultsHtml();
    var panel =
      tab === 'overview' ? marketWorkspaceOverview() :
      tab === 'tradingview' ? marketWorkspaceTradingView() :
      tab === 'company' ? marketWorkspaceCompany() :
      tab === 'heatmap' ? marketWorkspaceHeatmap() :
      tab === 'movers' ? marketWorkspaceMovers() :
      tab === 'calendar' ? marketWorkspaceCalendar() :
      tab === 'news' ? marketWorkspaceNews() :
      tab === 'octal' ? marketWorkspaceOctal() :
      tab === 'map' ? marketWorkspaceMap() : marketWorkspaceDiscover();
    return '<div class="ws-shell"><header class="ws-header">' +
      '<div class="ws-heading"><div><h1>Markets</h1><p>Stock indices, currencies and the economic calendar, with business news from Pheme’s publishers.</p></div>' +
      '<div class="ws-search-area"><label class="sr-only" for="ws-company-search">Search companies</label>' +
      '<span aria-hidden="true" class="ws-search-icon">' + ICON.search + '</span>' +
      '<input id="ws-company-search" type="search" autocomplete="off" spellcheck="false" placeholder="Search a company or ticker" value="' +
      esc(state.marketSearch) + '" aria-controls="ws-search-results" aria-expanded="false">' +
      '<button type="button" data-act="wssearchnews">News</button>' +
      '<div id="ws-search-results" class="ws-search-dropdown" hidden>' + results + '</div></div></div>' +
      tradingTicker() +
      '<div class="ws-mobile-toolbar"><label for="ws-mobile-section">Section</label><select id="ws-mobile-section" aria-label="Choose market section">' +
      MARKET_WORKSPACES.map(function (t) { return '<option value="' + t.id + '"' + (t.id === tab ? ' selected' : '') + '>' + t.label + '</option>'; }).join('') +
      '</select></div>' +
      '<nav class="ws-tabs" aria-label="Market sections">' +
      MARKET_WORKSPACES.map(function (t) {
        return '<button type="button" data-act="wstab" data-id="' + t.id + '"' + (t.id === tab ? ' aria-current="page" class="active"' : '') + '>' + t.label + '</button>';
      }).join('') + '</nav></header>' +
      '<div class="ws-panel ws-panel-' + tab + '" id="ws-active-panel">' + panel + '</div></div>';
  }

  function refreshDiscoverResults() {
    var box = app.querySelector('#ws-discover-results');
    if (box) box.innerHTML = discoverRows();
  }

  function refreshWorkspaceNews() {
    if (state.view !== 'trading') return;
    var overview = app.querySelector('#ws-market-headlines');
    if (overview) overview.innerHTML = marketWorkspaceNewsHtml(marketRelatedNews(null,''),9);
    var company = app.querySelector('#ws-company-news');
    if (company) company.innerHTML = marketWorkspaceNewsHtml(marketRelatedNews(selectedMarketCompany(),''),24);
    var full = app.querySelector('#ws-news-results');
    if (full) full.innerHTML = marketWorkspaceNewsHtml(
      state.marketNewsFocus === 'watchlist' ? marketRelatedNewsForWatchlist() :
        marketRelatedNews(null,state.marketSearch),45);
  }

  function showWorkspaceSearchResults() {
    var dropdown = app.querySelector('#ws-search-results');
    var input = app.querySelector('#ws-company-search');
    if (!dropdown || !input) return;
    dropdown.innerHTML = marketSearchResultsHtml();
    dropdown.hidden = false;
    input.setAttribute('aria-expanded','true');
  }

  function hideWorkspaceSearchResults() {
    var dropdown = app.querySelector('#ws-search-results');
    var input = app.querySelector('#ws-company-search');
    if (dropdown) dropdown.hidden = true;
    if (input) input.setAttribute('aria-expanded','false');
  }

  function mountExchangeMap() {
    var canvas = app.querySelector('#exchange-world-map');
    if (!canvas || !window.L || exchangeMap) return;
    var L = window.L;
    exchangeMap = L.map(canvas, { scrollWheelZoom: false, minZoom: 2, maxZoom: 12, worldCopyJump: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>', maxZoom: 17
    }).addTo(exchangeMap);
    exchangeMapLayer = L.layerGroup().addTo(exchangeMap);
    EXCHANGE_PLACES.forEach(function (place) {
      var market = MARKETS.find(function (m) { return m.id === place.id; });
      var points = market ? marketPoints(market.id) : [];
      var last = points[points.length - 1];
      var content = '<div class="exchange-popup"><strong>' + esc(place.name) + '</strong><span>' +
        esc(place.city) + ' · ' + esc(place.region) + '</span>' +
        (market ? '<p>' + esc(market.index) + (last ? ' · ' + marketNumber(last.close) + ' (' + marketDate(last.date) + ')' : ' · data unavailable') + '</p>' +
          '<button type="button" data-act="exchangefocus" data-id="' + market.id + '">' +
          (last ? 'View daily chart' : 'View index · data pending') + '</button>' :
          '<p>Location marker · no index series connected</p>') + '</div>';
      L.circleMarker([place.lat, place.lng], {
        radius: market ? 9 : 6, weight: 2, color: '#204D3D', fillColor: market ? '#2F5D50' : '#C2A77A', fillOpacity: .9
      }).addTo(exchangeMapLayer).bindPopup(content, { maxWidth: 290 });
    });
    exchangeMap.fitBounds(L.latLngBounds(EXCHANGE_PLACES.map(function (p) { return [p.lat,p.lng]; })), { padding: [20,20], maxZoom: 2 });
  }

  /* ---------- Newspapers View ---------- */
  var publisherFeed = null;
  var publisherFeedLoading = false;
  var publisherFeedError = false;
  var publisherDirectory = null;
  var publisherDirectoryLoading = false;
  var publisherDirectoryError = false;
  var publisherShards = Object.create(null);
  var paperDirectoryQuery = '';
  var paperDirectoryCountry = '';
  var paperDirectoryPage = 0;
  var paperDirectoryOpen = true;
  var PAPER_DIRECTORY_PAGE_SIZE = 12;
  var COUNTRY_UNVERIFIED = 'Country unverified';
  var publisherReaderCache = Object.create(null);

  function allPublisherChoices() {
    var choices = followed().slice();
    if (publisherFeed && publisherFeed.publishers) {
      Object.keys(publisherFeed.publishers).forEach(function (name) {
        if (!choices.some(function (p) { return p.name === name; })) choices.push({ name: name, topic: 'world' });
      });
    }
    return choices;
  }

  function mapFilterLink(country, label, city) {
    return '<a data-act="publishermapcountry" data-country="' + esc(country) +
      '" data-city="' + esc(city || '') + '" href="' + esc(viewHref('papers', { country: country })) + '">' + esc(label) + '</a>';
  }

  function publisherMapGroups() {
    var groups = new Map();
    var entries = publisherDirectory?.publishers || {};
    var points = publisherDirectory?.countryPoints || {};
    Object.entries(entries).forEach(function (pair) {
      var name = pair[0], entry = pair[1], country = entry.country;
      if (!country || !points[country] || (paperDirectoryCountry && country !== paperDirectoryCountry)) return;
      var city = paperDirectoryCountry && entry.place ? entry.place.city : '';
      var key = country + '|' + city;
      if (!groups.has(key)) groups.set(key, {
        city: city, country: country, names: [], estimates: 0,
        coords: city ? [entry.place.lat, entry.place.lng] : points[country]
      });
      var group = groups.get(key);
      group.names.push(name);
      if (entry.countryEstimated) group.estimates++;
    });
    return Array.from(groups.values());
  }

  function updatePublisherMapStatus(groups) {
    var label = app.querySelector('#publisher-map-status');
    if (!label) return;
    if (!publisherDirectory) {
      label.textContent = publisherDirectoryError ? 'Publisher map data is temporarily unavailable.' : 'Loading publisher locations…';
      return;
    }
    var entries = Object.values(publisherDirectory.publishers);
    var missing = entries.filter(function (entry) { return !entry.country; }).length;
    var mapped = groups.reduce(function (sum, group) { return sum + group.names.length; }, 0);
    var estimates = groups.reduce(function (sum, group) { return sum + group.estimates; }, 0);
    var status = paperDirectoryCountry === COUNTRY_UNVERIFIED ? 'These listings are awaiting a country record.' :
      plural(mapped, 'publisher', 'publishers') + (paperDirectoryCountry ? ' in ' + esc(paperDirectoryCountry) :
      ' across ' + plural(groups.length, 'country or territory', 'countries and territories')) +
      (estimates ? ' · ' + plural(estimates, 'country estimate', 'country estimates') : '');
    label.innerHTML = status + (missing ? ' · ' + mapFilterLink(COUNTRY_UNVERIFIED, missing + ' without a confirmed location') : '');
  }

  function mountPublisherMap() {
    var canvas = app.querySelector('#publisher-world-map');
    if (!canvas) return;
    updatePublisherMapStatus(publisherMapGroups());
    if (!window.L || publisherMap) return;
    var L = window.L;
    publisherMap = L.map(canvas, { scrollWheelZoom: false, minZoom: 2, maxZoom: 12, worldCopyJump: true });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · Country points: Natural Earth',
      maxZoom: 17
    }).addTo(publisherMap);
    publisherMapLayer = L.layerGroup().addTo(publisherMap);
    refreshPublisherMap();
  }

  function refreshPublisherMap() {
    var groups = publisherMapGroups();
    updatePublisherMapStatus(groups);
    if (!publisherMap || !publisherMapLayer) return;
    var L = window.L;
    publisherMapLayer.clearLayers();
    groups.forEach(function (group) {
      var title = group.city ? group.city + ', ' + group.country : group.country;
      var count = plural(group.names.length, 'publisher', 'publishers');
      var links = group.names.slice(0, 10).map(function (name) {
        var entry = directoryEntry(name);
        var detail = entry.countryEstimated ? 'Country estimate' : (entry.place?.city || 'Country record');
        return '<a href="' + esc(viewHref('papers', { paper: name, country: paperDirectoryCountry })) +
          '" data-act="paperdirectoryselect" data-name="' + esc(name) + '">' + esc(name) + ' <span>' + esc(detail) + '</span></a>';
      }).join('');
      var html = '<div class="publisher-map-popup"><strong>' + esc(title) + '</strong><p>' + count +
        (group.city ? ' · City location' : ' · Country marker') + '</p><div class="publisher-map-links">' + links +
        '</div>' + mapFilterLink(group.country, 'Browse ' + (group.city || group.country), group.city) + '</div>';
      L.circleMarker(group.coords, {
        radius: Math.min(20, 6 + Math.log2(group.names.length + 1) * 2),
        color: group.city ? '#234c40' : '#775426', weight: 2, fillColor: group.city ? '#417b69' : '#ad8146', fillOpacity: 0.85
      }).addTo(publisherMapLayer).bindTooltip(esc(title) + ' · ' + count).bindPopup(html, { maxWidth: 310 });
    });
    if (paperDirectoryCountry && groups.length) {
      publisherMap.fitBounds(L.latLngBounds(groups.map(function (group) { return group.coords; })), {
        padding: [28, 28], maxZoom: groups.some(function (group) { return group.city; }) ? 7 : 4
      });
    } else publisherMap.fitBounds(MAP_REGIONS.global.bounds, { maxZoom: 2 });
    setTimeout(function () { if (publisherMap) publisherMap.invalidateSize(); }, 0);
  }

  function loadPublisherFeeds() {
    if (publisherFeedLoading) return;
    publisherFeedLoading = true;
    fetch('assets/publisher-feeds.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) throw new Error('Publisher feed unavailable');
        return response.json();
      })
      .then(function (data) {
        if (!data || !data.publishers || typeof data.publishers !== 'object') throw new Error('Invalid publisher feed');
        publisherFeed = data;
        publisherFeedError = false;
      })
      .catch(function () { publisherFeedError = true; })
      .finally(function () {
        publisherFeedLoading = false;
        if (state.view === 'papers') loadPublisherDirectory();
        var updates = app.querySelector('#publisher-headline-updates');
        if (updates) updates.innerHTML = newerPublisherHeadlines();
        if (state.view === 'papers' && !state.reading) {
          var track = app.querySelector('#paper-provider-track');
          if (track && app.querySelector('#paper-article-content')) {
            // Rebuild the provider rail once when newly available world outlets appear.
            // Subsequent publisher selections only replace the article feed in place.
            var visible = Array.from(track.querySelectorAll('[data-act="paper"]')).map(function (tab) {
              return tab.getAttribute('data-name');
            });
            var added = allPublisherChoices().some(function (p) { return visible.indexOf(p.name) === -1; });
            if (added) {
              var railOffset = track.scrollLeft;
              render();
              var newTrack = app.querySelector('#paper-provider-track');
              if (newTrack) newTrack.scrollLeft = railOffset;
              return;
            }
            track.querySelectorAll('[data-act="paper"]').forEach(function (tab) {
              var p = tab.getAttribute('data-name');
              var count = storiesForPaper(p).length;
              var indicator = tab.querySelector('.paper-provider-count');
              if (indicator) indicator.textContent = count + ' ' + (count === 1 ? 'article' : 'articles');
            });
            refreshSelectedPaper();
          } else render();
        }
        if (state.publisherArticle && !state.reading) {
          // Deep-linked publisher articles initially have only query-string metadata.
          // Redraw once RSS arrives so the headline, summary and image become available.
          render();
        }
        if (state.view === 'trading' && !state.reading) {
          refreshWorkspaceNews();
        }
        refreshPublisherMap();
      });
  }

  function directoryEntry(name) {
    var entries = publisherDirectory && publisherDirectory.publishers;
    return entries && Object.hasOwn(entries, name) ? entries[name] : null;
  }

  function loadPublisherDirectory() {
    if (publisherDirectoryLoading) return;
    publisherDirectoryLoading = true;
    var changed = false;
    fetch('assets/publisher-directory/index.json', { cache: 'no-cache' })
      .then(function (response) {
        if (!response.ok) throw new Error('Publisher directory unavailable');
        return response.json();
      })
      .then(function (data) {
        if (typeof data?.generatedAt !== 'string' || !data.publishers || typeof data.publishers !== 'object') {
          throw new Error('Invalid publisher directory');
        }
        var newSnapshot = data.generatedAt !== publisherDirectory?.generatedAt;
        if (newSnapshot) publisherShards = Object.create(null);
        changed = newSnapshot || publisherDirectoryError;
        publisherDirectory = data;
        publisherDirectoryError = false;
      })
      .catch(function () {
        changed = !publisherDirectoryError;
        publisherDirectoryError = true;
      })
      .finally(function () {
        publisherDirectoryLoading = false;
        if (state.view !== 'papers') return;
        if (changed) {
          if (state.publisherArticle) render();
          else {
            refreshPaperDirectory(true);
            refreshPublisherMap();
            refreshSelectedPaper();
          }
        }
        loadPublisherShard(state.paper);
      });
  }

  function loadPublisherShard(name) {
    var shard = directoryEntry(name)?.shard;
    if (!Number.isInteger(shard) || shard < 0 || publisherShards[shard]) return;
    var cache = publisherShards;
    cache[shard] = { status: 'loading' };
    fetch('assets/publisher-directory/' + shard + '.json?v=' + encodeURIComponent(publisherDirectory.generatedAt),
      { cache: 'no-cache' })
      .then(function (response) {
        if (!response.ok) throw new Error('Publisher articles unavailable');
        return response.json();
      })
      .then(function (data) { cache[shard] = { status: 'ready', publishers: data }; })
      .catch(function () { cache[shard] = { status: 'unavailable' }; })
      .finally(function () {
        if (cache !== publisherShards || state.view !== 'papers' || directoryEntry(state.paper)?.shard !== shard) return;
        if (state.publisherArticle) render();
        else refreshSelectedPaper();
      });
  }

  function publisherDetails(name) {
    var shared = publisherFeed?.publishers;
    if (shared && Object.hasOwn(shared, name)) return shared[name];
    var entry = directoryEntry(name);
    if (!entry) return null;
    var articles = publisherShards[entry.shard]?.publishers;
    return Object.assign({}, entry, { articles: articles && Object.hasOwn(articles, name) ? articles[name] : [] });
  }

  function storiesForPaper(name) {
    var details = publisherDetails(name);
    if (!details || !Array.isArray(details.articles)) return [];
    return details.articles.filter(function (a) {
      return a && typeof a.title === 'string' && safeExternalUrl(a.url);
    });
  }

  function normalizedPublisherArticleUrl(raw) {
    var safe = safeExternalUrl(raw);
    if (!safe) return '';
    try {
      var parsed = new URL(safe);
      parsed.search = '';
      parsed.hash = '';
      return parsed.href.replace(/\/+$/, '').toLowerCase();
    } catch (e) { return ''; }
  }

  var serverReaderCache = null;
  var serverReaderLoading = false;
  var serverReaderLoaded = false;
  function loadServerReaderCache() {
    if (serverReaderLoaded || serverReaderLoading) return;
    serverReaderLoading = true;
    fetch('assets/reader-cache/index.json' + buildCacheSuffix(), { cache: 'no-cache' })
      .then(function (response) {
        if (!response.ok) throw new Error('Server reader index unavailable');
        return response.json();
      })
      .then(function (data) {
        if (!data || !data.items || typeof data.items !== 'object') throw new Error('Invalid reader cache');
        // A Railway result may already have arrived for this article.
        serverReaderCache = Object.assign(Object.create(null), data.items, serverReaderCache || {});
      })
      .catch(function () { /* Keep any articles already loaded from Railway. */ })
      .finally(function () {
        serverReaderLoading = false;
        serverReaderLoaded = true;
        if (state.publisherArticle && !state.reading) render();
      });
  }
  // Prefer the independent Railway API for deep links and articles that
  // have rolled out of the static deployment snapshot. A failed request
  // leaves the existing first-party RSS cache as the fallback.
  var remoteReaderAttempts = Object.create(null);
  function loadRemoteReaderArticle(entry) {
    var url = safeExternalUrl(entry && entry.url);
    var canonical = normalizedPublisherArticleUrl(url);
    if (!url || !canonical || remoteReaderAttempts[canonical]) return;
    remoteReaderAttempts[canonical] = true;
    var endpoint = 'https://pheme-reader-api-production.up.railway.app/v1/article?url=' + encodeURIComponent(url);
    fetch(endpoint, { mode: 'cors', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' })
      .then(function (response) {
        if (!response.ok) throw new Error('Independent reader unavailable');
        return response.json();
      })
      .then(function (data) {
        if (!data || data.publisher !== entry.name || normalizedPublisherArticleUrl(data.url) !== canonical ||
            typeof data.title !== 'string' || typeof data.status !== 'string') return;
        if (!serverReaderCache) serverReaderCache = Object.create(null);
        // Do not overwrite a fully licensed extraction with a metadata-only record.
        var existing = serverReaderCache[canonical];
        if (!existing || existing.status !== 'licensed-full-text' || data.status === 'licensed-full-text') {
          serverReaderCache[canonical] = data;
        }
        if (state.publisherArticle && normalizedPublisherArticleUrl(state.publisherArticle.url) === canonical && !state.reading) render();
      })
      .catch(function () { /* The static cache remains the fallback. */ });
  }
  function serverArticleFor(url) {
    return serverReaderCache && serverReaderCache[normalizedPublisherArticleUrl(url)] || null;
  }

  function publisherArticleFor(name, url) {
    var articles = storiesForPaper(name);
    var exact = articles.find(function (article) { return safeExternalUrl(article.url) === safeExternalUrl(url); });
    if (exact) return exact;
    var normalized = normalizedPublisherArticleUrl(url);
    return normalized ? articles.find(function (article) { return normalizedPublisherArticleUrl(article.url) === normalized; }) || null : null;
  }

  function publisherPreview(name, url, title, published) {
    return publisherArticleFor(name, url) || { url: url, title: title || '', published: published || '' };
  }

  function isKnownPublisherArticle(name, url) {
    var normalized = normalizedPublisherArticleUrl(url);
    if (!normalized) return false;
    if (publisherArticleFor(name, url)) return true;
    return STORIES.some(function (story) {
      return story.cov.rows.some(function (row) {
        return row.name === name && normalizedPublisherArticleUrl(row.url) === normalized;
      });
    });
  }

  function publisherRequiresSubscription(name) {
    var choice = CATALOGUE.find(function (item) { return item.name === name; }) || followed().find(function (item) { return item.name === name; });
    return !!(choice && choice.paywall);
  }

  function fetchPublisherPage(entry, url) {
    if (entry.name === 'Indian Express') {
      var parsedUrl;
      try { parsedUrl = new URL(url); } catch (e) { return Promise.reject(new Error('Publisher page unavailable')); }
      var articleId = /([0-9]+)\/?$/.exec(parsedUrl.pathname);
      if (parsedUrl.hostname !== 'indianexpress.com' || !articleId) return Promise.reject(new Error('Publisher page unavailable'));
      var api = '/assets/indian-express/' + articleId[1] + '.json';
      return fetch(api, { credentials: 'same-origin', cache: 'no-store', referrerPolicy: 'no-referrer', headers: { Accept: 'application/json' } })
        .then(function (response) {
          if (!response.ok) throw new Error('Publisher reader backend unavailable');
          return response.json();
        })
        .then(function (data) {
          var finalUrl = safeExternalUrl(data && data.url);
          if (!finalUrl || normalizedPublisherArticleUrl(finalUrl) !== normalizedPublisherArticleUrl(url) || typeof data.html !== 'string') throw new Error('Publisher page unavailable');
          return { markup: data.html, url: finalUrl };
        });
    }
    return fetch(url, { mode: 'cors', credentials: 'omit', redirect: 'follow', referrerPolicy: 'no-referrer' })
      .then(function (response) {
        if (!response.ok || !/text\/html/i.test(response.headers.get('content-type') || '')) throw new Error('Publisher page unavailable');
        var finalUrl = safeExternalUrl(response.url);
        if (!finalUrl) throw new Error('Publisher page unavailable');
        return response.text().then(function (markup) { return { markup: markup, url: finalUrl }; });
      });
  }

  function sanitizedReaderContent(html, sourceUrl) {
    var parsed = new DOMParser().parseFromString(String(html || ''), 'text/html');
    var allowed = { p: 1, h2: 1, h3: 1, h4: 1, blockquote: 1, ul: 1, ol: 1, li: 1, pre: 1, figure: 1, figcaption: 1, br: 1, strong: 1, em: 1, b: 1, i: 1, code: 1, hr: 1 };
    var blocked = { script: 1, style: 1, noscript: 1, iframe: 1, object: 1, embed: 1, form: 1, button: 1, svg: 1, math: 1 };
    function resolved(raw) {
      try { return safeExternalUrl(new URL(raw, sourceUrl).href); } catch (e) { return ''; }
    }
    function serialize(node) {
      if (node.nodeType === 3) return esc(node.nodeValue);
      if (node.nodeType !== 1) return '';
      var tag = node.tagName.toLowerCase();
      if (blocked[tag]) return '';
      if (tag === 'img') {
        var image = resolved(node.getAttribute('src') || node.getAttribute('data-src') || '');
        return image ? '<img src="' + esc(image) + '" alt="' + esc(node.getAttribute('alt') || '') + '" loading="lazy" decoding="async" referrerpolicy="no-referrer">' : '';
      }
      var children = Array.prototype.map.call(node.childNodes, serialize).join('');
      if (tag === 'a') {
        var href = resolved(node.getAttribute('href') || '');
        return href ? '<a href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + children + '</a>' : children;
      }
      if (!allowed[tag]) return children;
      if (tag === 'br' || tag === 'hr') return '<' + tag + '>';
      return '<' + tag + '>' + children + '</' + tag + '>';
    }
    return Array.prototype.map.call(parsed.body.childNodes, serialize).join('');
  }

  function loadPublisherArticleContent(entry) {
    var url = safeExternalUrl(entry && entry.url);
    if (!url) return;
    loadRemoteReaderArticle(entry);
    if (publisherReaderCache[url]) return;
    loadServerReaderCache();
    // The server-generated licensed cache is preferred to direct client HTML.
    if (serverArticleFor(url) && serverArticleFor(url).status === 'licensed-full-text') {
      publisherReaderCache[url] = { status: 'server' };
      return;
    }
    // A BBC deep link can arrive before the RSS feed or after it has rolled off.
    // Render a clearly labelled external preview either way.
    if (entry.name === 'BBC News' && /^https:\/\/(?:www\.)?bbc\.(?:co\.uk|com)\/news\//i.test(url)) {
      publisherReaderCache[url] = { status: 'external' };
      return;
    }
    // The server cache supplies a stable source reference even when publisher
    // HTML is blocked by CORS or the item has vanished from the rolling RSS.
    // Do not retry arbitrary external HTML in the user's browser.
    if (entry.name !== 'Indian Express') {
      publisherReaderCache[url] = { status: 'external' };
      return;
    }
    if (!publisherFeed && !isKnownPublisherArticle(entry.name, url)) return;
    if (!isKnownPublisherArticle(entry.name, url)) {
      publisherReaderCache[url] = { status: 'unavailable' };
      return;
    }
    var result = publisherReaderCache[url] = { status: 'loading' };
    fetchPublisherPage(entry, url)
      .then(function (page) {
        if (page.markup.length > 8000000 || !window.Readability || !window.isProbablyReaderable) throw new Error('Reader extraction unavailable');
        var sourceDocument = new DOMParser().parseFromString(page.markup, 'text/html');
        var base = sourceDocument.createElement('base');
        base.href = page.url;
        sourceDocument.head.insertBefore(base, sourceDocument.head.firstChild);
        if (!window.isProbablyReaderable(sourceDocument)) throw new Error('No readable article content');
        var article = new window.Readability(sourceDocument.cloneNode(true), { charThreshold: 400 }).parse();
        if (!article || !article.content || (article.length || 0) < 400) throw new Error('No readable article content');
        result.status = 'ready';
        result.title = article.title || '';
        result.byline = article.byline || '';
        result.published = article.publishedTime || '';
        result.content = sanitizedReaderContent(article.content, page.url);
      })
      .catch(function () { result.status = 'unavailable'; })
      .finally(function () {
        if (state.publisherArticle && safeExternalUrl(state.publisherArticle.url) === url) render();
      });
  }

  function articlePublishedLabel(raw) {
    var date = new Date(raw);
    if (!raw || !Number.isFinite(date.getTime())) return 'Date unavailable';
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      return date.toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'});
    }
    return date.toLocaleString('en-GB', {
      day: 'numeric', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London'
    });
  }

  function renderPaperArticle(a, publisher) {
    var image = safeAsset(a.image);
    var briefing = briefingForPublisherArticle(publisher, a.url);
    return '<article class="paper-source-article' + (image ? ' has-image' : '') + '">' +
      (image ? nativePublisherImageLink(a, publisher, image) : '') +
      '<div class="paper-source-copy">' +
      '<div class="news-card-meta"><span class="publisher-tag">' + esc(publisher) + '</span><time>' + esc(articlePublishedLabel(a.published)) + '</time></div>' +
      '<h3>' + nativePublisherArticleLink(a, publisher, a.title) + '</h3>' +
      (a.summary ? '<p class="paper-source-summary">' + esc(a.summary) + '</p>' : '') +
      '<div class="paper-source-actions">' +
      nativePublisherArticleLink(a, publisher, 'Open in PHEME', 'paper-source-primary') +
      publisherListenButton(a, publisher) +
      originalArticleLink(a.url, publisher, 'Read on ' + publisher, 'paper-source-secondary paper-source-original', true) +
      (briefing ? compareLink(briefing, 'paper-source-secondary', 'PHEME briefing') : '') +
      (a.topic ? '<span class="paper-source-topic">' + esc(labelOf[a.topic] || a.topic) + '</span>' : '') +
      '</div></div></article>';
  }

  function renderPublisherArticle(entry) {
    var candidate = serverArticleFor(entry.url);
    var serverItem = candidate && candidate.publisher === entry.name ? candidate : null;
    var local = publisherArticleFor(entry.name, entry.url);
    var briefing = briefingForPublisherArticle(entry.name, entry.url);
    var extraction = publisherReaderCache[safeExternalUrl(entry.url)];
    var serverFullText = serverItem && serverItem.status === 'licensed-full-text' &&
      Array.isArray(serverItem.paragraphs) && serverItem.paragraphs.length > 0;
    var extracted = extraction?.status === 'ready';
    var fullText = serverFullText || extracted;
    var title = (extracted && extraction.title) || local?.title || serverItem?.title || entry.title || ('Article from ' + entry.name);
    var preview = local?.readerPreview || serverItem?.readerPreview || local?.summary || serverItem?.summary || '';
    var published = (extracted && extraction.published) || local?.published || serverItem?.published || entry.published;
    var byline = (extracted && extraction.byline) || local?.byline || serverItem?.byline;
    var image = safeAsset(local?.image || serverItem?.image);
    var safe = safeExternalUrl(entry.url);
    var context = !local && serverItem?.status === 'edition-reference' && serverItem.context;
    var label = serverFullText ? 'Full article' : extracted ? 'Publisher article' : preview ? 'Publisher preview' : 'Publisher link';
    var shard = directoryEntry(entry.name)?.shard;
    var waiting = !serverReaderLoaded ||
      (!publisherFeed && !publisherFeedError) || (!publisherDirectory && !publisherDirectoryError) ||
      (Number.isInteger(shard) && (!publisherShards[shard] || publisherShards[shard].status === 'loading')) ||
      extraction?.status === 'loading';
    var paragraphs = [];
    if (serverFullText) paragraphs = serverItem.paragraphs;
    else if (preview) paragraphs = preview.trim().split(/\n\s*\n/);
    var body = paragraphs.map(function (paragraph) { return '<p>' + esc(paragraph) + '</p>'; }).join('');
    if (extracted && !serverFullText) body = extraction.content;
    if (!body && context && !briefing) body = '<div class="source-reader-context"><strong>Pheme editorial context</strong><p>' + esc(context) + '</p></div>';
    if (!body) body = '<p class="notice" role="status">' + (waiting
      ? 'Loading publisher preview…' : 'A publisher preview is unavailable for this article.') + '</p>';
    var photo = image ? '<figure class="source-reader-photo"><img src="' + esc(image) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"></figure>' : '';
    var content = '<div class="source-reader-body"><div class="source-reader-content' + (fullText ? '' : ' source-reader-summary') + '">' + body + '</div></div>';
    var listen = publisherListenButton({url: safe, title: title}, entry.name,
      'outline-sm source-reader-listen', false, !fullText && preview ? 'Read preview aloud' : '');
    var original = originalArticleLink(safe, entry.name,
      (fullText ? 'View original on ' : 'Read full article on ') + entry.name, 'darkbtn', !fullText);
    var previewActions = '<div class="source-reader-preview-actions">' + original + listen + '</div>' +
      (publisherRequiresSubscription(entry.name) ? '<p class="source-reader-access">The publisher may require a subscription for the full article.</p>' : '');
    return '<article class="source-reader" style="' + publisherAccentStyle(entry.name) + '" aria-labelledby="source-reader-title">' +
      '<div class="source-reader-top"><a class="source-reader-back" href="' + esc(viewHref('papers', { paper: entry.name })) + '" data-act="closesourcearticle" data-name="' + esc(entry.name) + '"><span aria-hidden="true">←</span><span>Back to ' + esc(entry.name) + '</span></a><span class="source-reader-label">' + label + '</span></div>' +
      '<header class="source-reader-head"><div class="source-reader-publisher">' + newspaperWordmark(entry.name) +
      '<p class="kicker">' + esc(entry.name) + '</p></div>' +
      '<h1 id="source-reader-title" tabindex="-1">' + esc(title) + '</h1>' +
      (byline || published ? '<div class="source-reader-meta">' +
        (byline ? '<span class="source-reader-byline">' + esc(byline) + '</span>' : '') +
        (published ? '<time>' + esc(articlePublishedLabel(published)) + '</time>' : '') + '</div>' : '') +
      (fullText ? listen : '') + '</header>' +
      (fullText ? photo + content + '<div class="source-reader-actions">' + original + '</div>' :
        content + previewActions + photo) + renderLinkedBriefing(briefing) + '</article>';
  }

  function paperArticleBody(name, stories) {
    var details = publisherDetails(name);
    var entry = directoryEntry(name);
    var website = safeExternalUrl(entry?.website || (!entry?.websiteStatus && name === 'ITV News' ? 'https://www.itv.com/news' : ''));
    var publisherLink = website ? '<a class="paper-source-secondary paper-source-original" href="' + esc(website) +
      '" rel="noreferrer">' + (name === 'ITV News' ? 'Read ITV News directly' : entry?.community ? 'Visit community' : 'Visit publisher website') + '</a>' : '';
    var feedLinks = (entry?.verifiedFeedUrls || []).map(safeExternalUrl).filter(Boolean);
    if (entry?.closureSource) {
      return '<p class="notice">This publication has closed.</p><p>' +
        esc(entry.country || COUNTRY_UNVERIFIED) + ' · <a href="' + esc(safeExternalUrl(entry.closureSource)) +
        '" rel="noreferrer">Closure record</a></p>';
    }
    var where = entry?.country ? [entry.place?.city, entry.country].filter(Boolean).join(', ') : entry?.community ? 'Online community · Country unverified' : COUNTRY_UNVERIFIED;
    var source = safeExternalUrl(entry?.locationSource);
    var locationNote = entry ? '<p class="paper-location">' + esc(where) +
      (entry.country ? ' · ' + (entry.countryEstimated ? 'Country estimate · ' + esc(entry.locationBasis || 'Source domain') : esc(entry.locationBasis || 'Country record')) : '') +
      (source ? ' · <a href="' + esc(source) + '" rel="noreferrer">Location source</a>' : '') + '</p>' : '';
    if (entry?.websiteStatus === 'unconfirmed' || entry?.websiteStatus === 'unreachable') {
      publisherLink += '<p class="small">Publisher website ' + (entry.websiteStatus === 'unreachable' ? 'unavailable at last check' : 'unconfirmed') + '.</p>';
    }
    if (website && entry?.websiteStatus === 'listed') publisherLink += '<p class="small">Listed publisher address · website reachability unconfirmed.</p>';
    if (website && entry?.websiteStatus === 'matched' && entry.websiteCheckedAt) publisherLink += '<p class="small">Website checked ' + esc(entry.websiteCheckedAt) + '.</p>';
    var record = safeExternalUrl(entry?.catalogSource);
    var recordLink = record ? '<p class="small"><a href="' + esc(record) + '" rel="noreferrer">Directory source record</a></p>' : '';
    var links = locationNote + publisherLink + recordLink + (feedLinks.length ? '<details class="paper-feed-links"><summary>RSS feeds</summary><ul>' +
      feedLinks.map(function (url) { return '<li><a href="' + esc(url) + '" rel="noreferrer">' + esc(url) + '</a></li>'; }).join('') +
      '</ul></details>' : '');
    var hasBundle = Number.isInteger(entry?.shard);
    var bundle = hasBundle ? publisherShards[entry.shard] : null;
    var waitingForCatalog = !details && ((!publisherFeed && !publisherFeedError) || (!publisherDirectory && !publisherDirectoryError));
    var waitingForArticles = entry?.articleCount > 0 && (hasBundle
      ? !bundle || bundle.status === 'loading'
      : !publisherFeed && !publisherFeedError);
    if (waitingForCatalog || waitingForArticles) {
      return '<div class="notice" role="status">Loading recent articles from publisher feeds…</div>' + links;
    }
    if ((hasBundle && !stories.length) || (!publisherFeed && publisherFeedError && entry?.articleCount > 0) ||
        (!details && (publisherFeedError || publisherDirectoryError))) {
      return '<div class="notice" role="status">Publisher articles are temporarily unavailable. Try again later.</div>' + links;
    }
    if (!details || details.status === 'unavailable') return '<div class="notice">No working RSS feed is currently available for ' + esc(name) + '.</div>' + links;
    var stamp = details.updatedAt ? articlePublishedLabel(details.updatedAt) : 'Unavailable';
    var status = '<p class="paper-feed-updated">' +
      (details.status === 'stale' ? 'Cached articles · live refresh unavailable' : 'Publisher RSS · last collected ' + esc(stamp)) + '</p>';
    return status + (stories.length
      ? '<div class="paper-story-feed" aria-label="Latest publisher articles from ' + esc(name) + '">' +
        stories.map(function (a) { return renderPaperArticle(a, name); }).join('') + '</div>'
      : '<div class="notice">No recent published articles were returned by the available feeds for ' + esc(name) + '.</div>') + links;
  }

  function refreshSelectedPaper() {
    var name = app.querySelector('#paper-name')?.textContent;
    var feed = app.querySelector('#paper-article-content');
    var total = app.querySelector('#paper-article-total');
    if (!name || !feed || !total) return;
    var stories = storiesForPaper(name);
    total.textContent = plural(stories.length, 'article', 'articles');
    feed.innerHTML = paperArticleBody(name, stories);
  }

  function selectPaperInPlace(name) {
    if (!MAGAZINES.includes(name) && !directoryEntry(name) && !allPublisherChoices().some(function (p) { return p.name === name; })) return;
    var section = app.querySelector('.paper-sheet');
    var feed = app.querySelector('#paper-article-content');
    var title = app.querySelector('#paper-name');
    var dateline = app.querySelector('#paper-article-total');
    var rail = app.querySelector('#paper-provider-track');
    if (!section || !feed || !title || !dateline || !rail) {
      state.paper = name;
      render();
      return;
    }
    state.paper = name;
    syncUrl();
    syncTitle();
    title.textContent = name;
    refreshSelectedPaper();
    loadPublisherShard(name);
    rail.querySelectorAll('[data-act="paper"]').forEach(function (tab) {
      var selected = tab.getAttribute('data-name') === name;
      tab.classList.toggle('on', selected);
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
    });
    section.setAttribute('style', publisherAccentStyle(name));
  }

  var MAGAZINES = [
    'New Scientist', 'Wired', 'The Economist', 'MIT Technology Review',
    'Scientific American', 'Quanta Magazine', 'Smithsonian Magazine', 'Science News',
    'The Atlantic', 'The New Yorker', 'New Statesman', 'Foreign Affairs',
    'Aeon', 'Undark', 'Reason', 'The Baffler', 'Dazed'
  ];

  var PUBLISHER_LOGOS = {
    'ABC News Australia': 'abc-news-australia.png',
    'Aeon': 'aeon.png',
    'Al Jazeera English': 'al-jazeera-english.png',
    'Ars Technica': 'ars-technica.png',
    'Bangkok Post': 'bangkok-post.png',
    'Bloomberg': 'bloomberg.png',
    'City AM': 'city-am.png',
    'CNA': 'cna.png',
    'Daily Maverick': 'daily-maverick.png',
    'Dawn': 'dawn.png',
    'Dazed': 'dazed.png',
    'DW News': 'dw-news.png',
    'Euronews': 'euronews.png',
    'Foreign Affairs': 'foreign-affairs.png',
    'Fox News': 'fox-news.png',
    'Global News': 'global-news.png',
    'Haaretz': 'haaretz.png',
    'Independent Online': 'independent-online.png',
    'Indian Express': 'indian-express.png',
    'ITV News': 'itv-news.png',
    'Mexico News Daily': 'mexico-news-daily.png',
    'Middle East Eye': 'middle-east-eye.png',
    'MIT Technology Review': 'mit-technology-review.png',
    'Nautilus': 'nautilus.png',
    'NDTV': 'ndtv.png',
    'New Scientist': 'new-scientist.png',
    'New Statesman': 'new-statesman.png',
    'NPR': 'npr.png',
    'NZ Herald': 'nz-herald.png',
    'Philippine Daily Inquirer': 'philippine-daily-inquirer.png',
    'Premium Times': 'premium-times.png',
    'Quanta Magazine': 'quanta-magazine.png',
    'Rappler': 'rappler.png',
    'Reason': 'reason.png',
    'RNZ': 'rnz.png',
    'Science News': 'science-news.png',
    'ScienceDaily': 'sciencedaily.png',
    'Scientific American': 'scientific-american.png',
    'Sky News': 'sky-news.png',
    'Smithsonian Magazine': 'smithsonian-magazine.png',
    'STAT': 'stat.png',
    'Taipei Times': 'taipei-times.png',
    'TechCrunch': 'techcrunch.png',
    'The Atlantic': 'the-atlantic.png',
    'The Baffler': 'the-baffler.png',
    'The Conversation': 'the-conversation.png',
    'The Conversation UK': 'the-conversation-uk.png',
    'The Economist': 'the-economist.png',
    'The Guardian': 'the-guardian.png',
    'The Hindu': 'the-hindu.png',
    'The Jerusalem Post': 'the-jerusalem-post.png',
    'The Korea Times': 'the-korea-times.png',
    'The New Yorker': 'the-new-yorker.png',
    'The Rio Times': 'the-rio-times.png',
    'The Straits Times': 'the-straits-times.png',
    'The Sun - Nigeria': 'the-sun-nigeria.png',
    'The Verge': 'the-verge.png',
    'The Wall Street Journal': 'the-wall-street-journal.png',
    'Ukrainska Pravda': 'ukrainska-pravda.png',
    'Undark': 'undark.png',
    'VnExpress International': 'vnexpress-international.png',
    'Wired': 'wired.png',
    'Yonhap': 'yonhap.png'
  };

  // Retain a readable typographic fallback if a publisher image is unavailable.
  var PUBLISHER_WORDMARKS = {
    'BBC News': { type: 'bbc', html: '<span>B</span><span>B</span><span>C</span>' },
    'The Guardian': { type: 'guardian', html: '<span>The</span><span>Guardian</span>' },
    'Sky News': { type: 'sky', html: '<span>sky</span><span>news</span>' },
    'Al Jazeera English': { type: 'aj', html: 'AJ' },
    'Financial Times': { type: 'ft', html: 'FT' },
    'The Economist': { type: 'economist', html: '<span>The</span><span>Economist</span>' }
  };
  // Accent colours follow the displayed publisher marks. Lighter marks use a darker ink on white.
  var PUBLISHER_BRANDS = {
    'ABC News Australia': { accent: '#000000' },
    'Al Jazeera English': { accent: '#a77b18', ink: '#8f6915' },
    'Al-Monitor': { accent: '#00299d' },
    'Ars Technica': { accent: '#f05123', ink: '#ce451d' },
    'Associated Press': { accent: '#030303' },
    'BBC News': { accent: '#b80000' },
    'Bangkok Post': { accent: '#060d81' },
    'Bloomberg': { accent: '#000000' },
    'CNA': { accent: '#de191f' },
    'CNBC': { accent: '#001e5a' },
    'City AM': { accent: '#00529d' },
    'DW News': { accent: '#05b2fc', ink: '#057cb0' },
    'Daily Mail': { accent: '#004db3' },
    'Daily Maverick': { accent: '#000000' },
    'Dawn': { accent: '#231f20' },
    'Euronews': { accent: '#0172f0', ink: '#016ce4' },
    'Financial Times': { accent: '#f0d8cb', ink: '#7c6f68' },
    'Fox News': { accent: '#003366' },
    'France 24': { accent: '#00a8e4', ink: '#007ca8' },
    'Global News': { accent: '#231f20' },
    'Haaretz': { accent: '#4b4ef1' },
    'ITV News': { accent: '#102c3d' },
    'Independent Online': { accent: '#000000' },
    'Indian Express': { accent: '#ff0000', ink: '#e60000' },
    'Japan Times': { accent: '#211614' },
    'MercoPress': { accent: '#3a567b' },
    'Mexico News Daily': { accent: '#000000' },
    'Middle East Eye': { accent: '#512f70' },
    'NDTV': { accent: '#cd0101' },
    'NPR': { accent: '#237bbd', ink: '#2175b4' },
    'NZ Herald': { accent: '#1a1a1a' },
    'Nation (Kenya)': { accent: '#0482ca', ink: '#0476b6' },
    'Nature News': { accent: '#000000' },
    'New Scientist': { accent: '#842af2' },
    'Philippine Daily Inquirer': { accent: '#0f75bc' },
    'Politico Europe': { accent: '#d71920' },
    'Premium Times': { accent: '#000000' },
    'RNZ': { accent: '#da2128' },
    'RTÉ News': { accent: '#00a7b3', ink: '#00818b' },
    'Rappler': { accent: '#ff6f31', ink: '#bb5225' },
    'Reuters': { accent: '#d64000', ink: '#cb3d00' },
    'ScienceDaily': { accent: '#612513' },
    'Sky News': { accent: '#ad283d' },
    'South China Morning Post': { accent: '#ffca04', ink: '#8a6d04' },
    'Sydney Morning Herald': { accent: '#0a1633' },
    'Taipei Times': { accent: '#b5b3b4', ink: '#727171' },
    'TechCrunch': { accent: '#1ab071', ink: '#148153' },
    'The Age': { accent: '#0a1633' },
    'The Conversation': { accent: '#d8342b' },
    'The Conversation UK': { accent: '#d8342b' },
    'The Economist': { accent: '#d9252e' },
    'The Globe and Mail': { accent: '#db161f' },
    'The Guardian': { accent: '#052962' },
    'The Hindu': { accent: '#231f20' },
    'The Independent': { accent: '#ec1f31', ink: '#e01d2f' },
    'The Jerusalem Post': { accent: '#e0102d' },
    'The Korea Times': { accent: '#00943a', ink: '#008634' },
    'The New York Times': { accent: '#111111' },
    'The Rio Times': { accent: '#7c2d3e' },
    'The Straits Times': { accent: '#0b2a57' },
    'The Sun - Nigeria': { accent: '#ea1e20', ink: '#de1c1e' },
    'The Telegraph': { accent: '#222222' },
    'The Times': { accent: '#1d1d1b' },
    'The Verge': { accent: '#5200ff' },
    'The Wall Street Journal': { accent: '#000000' },
    'VnExpress International': { accent: '#9f234f' },
    'Wired': { accent: '#000000' },
    'Ukrainska Pravda': { accent: '#8e0021' },
    'Yonhap': { accent: '#0068d1' },
    'STAT': { accent: '#008299', ink: '#007c91' }
  };
  var PUBLISHER_MARK_PALETTE = [
    ['#17395F', '#E8EFF7'], ['#8E2A34', '#F8E8E2'], ['#24584B', '#E5EEE7'],
    ['#5A3C7D', '#EEE8F5'], ['#7A4A18', '#F5EBDD'], ['#263746', '#E7EDF0'],
    ['#A33A23', '#FAE9E3'], ['#3F536F', '#E8EDF4']
  ];

  function publisherMarkColors(name) {
    var hash = name.split('').reduce(function (value, character) { return (value * 31 + character.charCodeAt(0)) >>> 0; }, 7);
    return PUBLISHER_MARK_PALETTE[hash % PUBLISHER_MARK_PALETTE.length];
  }

  function publisherAccentStyle(name) {
    var brand = Object.hasOwn(PUBLISHER_BRANDS, name) ? PUBLISHER_BRANDS[name] : null;
    var accent = brand ? brand.accent : publisherMarkColors(name)[0];
    return '--publisher-accent:' + accent + ';--publisher-ink:' + (brand?.ink || accent);
  }

  function newspaperWordmark(name) {
    var wordmark = Object.hasOwn(PUBLISHER_WORDMARKS, name) && PUBLISHER_WORDMARKS[name];
    var words = name.replace(/^The\s+/i, '').split(/\s+/).filter(function (part) { return !/^(of|and|news|english)$/i.test(part); });
    var initials = words.slice(0, 3).map(function (part) { return part.charAt(0).toUpperCase(); }).join('') || name.slice(0, 2).toUpperCase();
    var colors = publisherMarkColors(name);
    var fallback = wordmark
      ? '<span class="paper-logo paper-logo-' + wordmark.type + '">' + wordmark.html + '</span>'
      : '<span class="paper-logo paper-logo-generic" style="--publisher-mark-ink:' + colors[0] +
        ';--publisher-mark-bg:' + colors[1] + '">' + esc(initials) + '</span>';
    var image = Object.hasOwn(PUBLISHER_LOGOS, name) ? PUBLISHER_LOGOS[name] : '';
    return '<span class="paper-logo-asset" aria-hidden="true">' + (image
      ? '<img class="paper-logo-image" src="assets/images/publishers/' + image + '" alt="" loading="lazy" decoding="async">'
      : '') + fallback + '</span>';
  }

  function renderMagazines() {
    return '<section class="magazines" aria-labelledby="magazines"><h2 id="magazines">Magazines</h2><ul>' +
      MAGAZINES.map(function (name) {
        return '<li><a class="magazine-link" href="' + esc(viewHref('papers', { paper: name })) +
          '" data-act="paperdirectoryselect" data-name="' + esc(name) + '">' + newspaperWordmark(name) +
          '<span>' + esc(name) + '</span></a></li>';
      }).join('') + '</ul></section>';
  }

  function paperDirectoryResults() {
    if (!publisherDirectory) return '<p class="notice" role="status">' +
      (publisherDirectoryError ? 'The full publisher directory is temporarily unavailable.' : 'Loading publisher directory…') + '</p>';
    var publishers = publisherDirectory.publishers;
    var query = paperDirectoryQuery.trim().toLowerCase();
    var names = Object.keys(publishers).filter(function (name) {
      var entry = publishers[name];
      var country = entry.country || COUNTRY_UNVERIFIED;
      if (paperDirectoryCountry && country !== paperDirectoryCountry) return false;
      var topics = (entry.topics || []).map(function (topic) { return labelOf[topic] || topic; });
      if (MAGAZINES.includes(name)) topics.push('Magazines');
      return [name, country, entry.place?.city || '', entry.website || ''].concat(topics).some(function (value) { return value.toLowerCase().includes(query); });
    }).sort(function (a, b) {
      var ac = publishers[a].country, bc = publishers[b].country;
      return Number(!ac) - Number(!bc) || (ac || '').localeCompare(bc || '') || a.localeCompare(b);
    });
    var count = names.length;
    paperDirectoryPage = Math.max(0, Math.min(paperDirectoryPage, Math.ceil(count / PAPER_DIRECTORY_PAGE_SIZE) - 1));
    var start = paperDirectoryPage * PAPER_DIRECTORY_PAGE_SIZE;
    var groups = new Map();
    names.slice(start, start + PAPER_DIRECTORY_PAGE_SIZE).forEach(function (name) {
      var item = publishers[name];
      var country = item.country || COUNTRY_UNVERIFIED;
      var status = item.closureSource ? 'Publication closed' : item.status === 'unavailable' ? 'Feed unavailable' : item.status === 'stale' ? 'Cached' :
        item.articleCount ? plural(item.articleCount, 'article', 'articles') : 'No recent articles';
      var card = '<li><a class="paper-directory-link" href="' + esc(viewHref('papers', { paper: name, country: paperDirectoryCountry })) +
        '" data-act="paperdirectoryselect" data-name="' + esc(name) + '"><span class="paper-directory-name">' +
        newspaperWordmark(name) + '<span>' + esc(name) + '</span></span>' +
        '<span class="paper-directory-link-meta"><small>' + esc(status) + '</small>' +
        (item.countryEstimated ? '<small>Country estimate</small>' : '') + '</span></a></li>';
      if (!groups.has(country)) groups.set(country, []);
      groups.get(country).push(card);
    });
    var results = Array.from(groups).map(function (group) {
      return '<div class="paper-directory-group"><h3>' + esc(group[0]) + '</h3><ul class="paper-directory-list">' +
        group[1].join('') + '</ul></div>';
    }).join('');
    return '<p class="paper-directory-meta small" role="status" tabindex="-1">' + (count
      ? (start + 1) + '–' + Math.min(start + PAPER_DIRECTORY_PAGE_SIZE, count) + ' of ' + plural(count, 'publisher', 'publishers')
      : 'No publishers match that search.') + '</p>' +
      results +
      (count > PAPER_DIRECTORY_PAGE_SIZE ? '<div class="paper-directory-pages">' +
        '<button type="button" class="outline-sm" data-act="paperdirectorypage" data-dir="-1"' + (start ? '' : ' disabled') + '>Previous</button>' +
        '<button type="button" class="outline-sm" data-act="paperdirectorypage" data-dir="1"' +
        (start + PAPER_DIRECTORY_PAGE_SIZE < count ? '' : ' disabled') + '>Next</button></div>' : '');
  }

  function paperDirectoryCount() {
    return publisherDirectory ? String(Object.keys(publisherDirectory.publishers).length) : '';
  }

  function paperCountryOptions() {
    var counts = new Map();
    Object.values(publisherDirectory?.publishers || {}).forEach(function (entry) {
      var country = entry.country || COUNTRY_UNVERIFIED;
      counts.set(country, (counts.get(country) || 0) + 1);
    });
    var countries = Array.from(counts.keys()).sort(function (a, b) {
      return Number(a === COUNTRY_UNVERIFIED) - Number(b === COUNTRY_UNVERIFIED) || a.localeCompare(b);
    });
    if (paperDirectoryCountry && !counts.has(paperDirectoryCountry)) countries.push(paperDirectoryCountry);
    return '<option value="">All countries and territories</option>' + countries.map(function (country) {
      return '<option value="' + esc(country) + '"' + (paperDirectoryCountry === country ? ' selected' : '') + '>' +
        esc(country) + (counts.has(country) ? ' (' + counts.get(country) + ')' : '') + '</option>';
    }).join('');
  }

  function refreshPaperDirectory(updateCountries) {
    var count = app.querySelector('#paper-directory-count');
    var results = app.querySelector('#paper-directory-results');
    var country = app.querySelector('#paper-directory-country');
    if (count) count.textContent = paperDirectoryCount();
    if (country && updateCountries) country.innerHTML = paperCountryOptions();
    if (results) results.innerHTML = paperDirectoryResults();
  }

  function renderPapers() {
    var featuredOrder = ['BBC News', 'The Guardian', 'Sky News', 'Al Jazeera English', 'Financial Times', 'The Economist'];
    var papers = allPublisherChoices().sort(function (a, b) {
      var ai = featuredOrder.indexOf(a.name), bi = featuredOrder.indexOf(b.name);
      return (ai === -1 ? featuredOrder.length : ai) - (bi === -1 ? featuredOrder.length : bi);
    });
    if (!papers.length) {
      return '<div class="page-head"><h1>Newspapers</h1><p>Follow publishers to build your newspaper feed.</p></div>' +
        '<button class="chip" data-act="settings">+ Add newspaper</button>';
    }
    var name = state.paper || papers[0].name;
    var stories = storiesForPaper(name);
    var tabs = papers.map(function (p) {
      var on = p.name === name;
      var count = storiesForPaper(p.name).length;
      return '<button class="paper-provider' + (on ? ' on' : '') + '" data-act="paper" data-name="' + esc(p.name) +
        '" role="tab" aria-selected="' + on + '" tabindex="' + (on ? '0' : '-1') + '">' +
        '<span class="paper-provider-logo-wrap">' + newspaperWordmark(p.name) + '</span>' +
        '<span class="paper-provider-name">' + esc(p.name) + '</span>' +
        '<span class="paper-provider-count">' + count + ' ' + (count === 1 ? 'article' : 'articles') + '</span></button>';
    }).join('') + '<button class="paper-provider paper-provider-add" data-act="settings">+ Add newspaper</button>';

    var body = paperArticleBody(name, stories);

    return '<div class="page-head"><h1>Newspapers</h1><p>Browse publishers sideways. Scroll down for their latest coverage.</p></div>' +
      '<section class="paper-providers" aria-label="Newspaper providers">' +
      '<div class="paper-providers-head"><h2>Publisher shortcuts</h2>' +
      '<div class="paper-carousel-controls">' +
      '<button type="button" class="paper-carousel-arrow" data-act="paperscroll" data-dir="-1" aria-label="Scroll publishers left">‹</button>' +
      '<button type="button" class="paper-carousel-arrow" data-act="paperscroll" data-dir="1" aria-label="Scroll publishers right">›</button>' +
      '</div></div>' +
      '<div class="paper-provider-track" id="paper-provider-track" role="tablist" aria-label="Choose newspaper">' + tabs + '</div></section>' + renderMagazines() +
      '<details class="paper-directory" id="paper-directory"' + (paperDirectoryOpen ? ' open' : '') + '>' +
      '<summary>Publishers by country <span id="paper-directory-count">' + paperDirectoryCount() + '</span></summary>' +
      '<div class="paper-directory-filters"><div class="settings-search">' + ICON.search + '<label class="sr-only" for="paper-directory-q">Search publishers</label>' +
      '<input type="search" id="paper-directory-q" placeholder="Publisher, country or topic" value="' + esc(paperDirectoryQuery) + '" autocomplete="off"></div>' +
      '<label class="sr-only" for="paper-directory-country">Country or territory</label>' +
      '<select id="paper-directory-country">' + paperCountryOptions() + '</select></div>' +
      '<div id="paper-directory-results">' + paperDirectoryResults() + '</div></details>' +
      '<section class="publisher-map-section" aria-labelledby="publisher-map-heading">' +
      '<div class="publisher-map-heading"><div><h2 id="publisher-map-heading">Publishers around the world</h2>' +
      '<p>Choose a country to see publishers and available city locations. Gold markers group publishers by country. Green markers show cities.</p></div>' +
      '<button class="map-region-btn" type="button" data-act="publishermapreset">Global view</button></div>' +
      '<div id="publisher-world-map" class="publisher-world-map" role="region" aria-label="Interactive map of publisher countries and cities"></div>' +
      '<p id="publisher-map-status" class="publisher-map-status" role="status">Loading publisher locations…</p></section>' +
      '<section class="paper-sheet" style="' + publisherAccentStyle(name) + '" aria-labelledby="paper-name">' +
      '<header class="paper-masthead"><div class="paper-masthead-text"><h2 id="paper-name" tabindex="-1">' + esc(name) + '</h2>' +
      '<span class="paper-dateline">Edition coverage · ' + esc(D.META.rangeLong) + '</span></div>' +
      '<span class="paper-article-total" id="paper-article-total">' + esc(plural(stories.length, 'article', 'articles')) + '</span></header>' +
      '<div id="paper-article-content" role="tabpanel" aria-labelledby="paper-name" aria-live="polite" aria-atomic="false">' + body + '</div></section>';
  }

  /* ---------- Native Story Reader & Coverage Comparison ---------- */
  var ARTICLE_BOILERPLATE = /Across Pheme[’']s|Use the leaning filter|Pheme is tracking|Reported by \d+ outlets|First reported by|Coverage: \d|select an outlet to read|open any original article/i;
  function getArticleParagraphs(s) {
    var paragraphs = Array.isArray(s.article) ? s.article : [];
    if (paragraphs.length < 2 || !paragraphs.every(function (p) { return typeof p === 'string' && p.trim() && !ARTICLE_BOILERPLATE.test(p); })) return [];
    if (paragraphs.join(' ').trim().split(/\s+/).length < 80) return [];
    return paragraphs;
  }

  var publisherBriefings;
  function briefingForPublisherArticle(name, url) {
    var canonical = normalizedPublisherArticleUrl(url);
    if (!canonical) return null;
    if (!publisherBriefings) {
      publisherBriefings = new Map();
      // Prefer the current edition and then the most recent archived matches.
      var newestFirst = CURRENT.concat(STORIES.slice(CURRENT.length).reverse());
      newestFirst.forEach(function (story) {
        if (story.articleStatus !== 'ready' || !getArticleParagraphs(story).length) return;
        var authors = new Set((story.articleSources || []).filter(function (source) {
          return source.name && safeExternalUrl(source.url);
        }).map(function (source) { return source.name; }));
        if (authors.size < 2) return;
        story.cov.rows.forEach(function (row) {
          var link = normalizedPublisherArticleUrl(row.url);
          if (!link) return;
          var key = JSON.stringify([row.name, link]);
          if (!publisherBriefings.has(key)) publisherBriefings.set(key, story);
        });
      });
    }
    return publisherBriefings.get(JSON.stringify([name, canonical])) || null;
  }

  function renderLinkedBriefing(story) {
    if (!story) return '';
    var paragraphs = getArticleParagraphs(story);
    var sources = story.articleSources.map(function (source) {
      return originalArticleLink(source.url, source.name, source.name);
    }).filter(Boolean).join(' · ');
    return '<section class="source-reader-briefing" aria-labelledby="linked-briefing-title">' +
      '<p class="kicker">PHEME briefing</p><h2 id="linked-briefing-title">' + esc(story.headline) + '</h2>' +
      '<div class="source-reader-content">' + paragraphs.map(function (paragraph) { return '<p>' + esc(paragraph) + '</p>'; }).join('') + '</div>' +
      '<p class="source-reader-briefing-sources">Sources ' + sources + '</p>' +
      '<div class="source-reader-briefing-actions">' + storyListenButton(story) +
      compareLink(story, 'outline-sm', 'Compare coverage') + '</div></section>';
  }

  function estimateReadTime(s) {
    var parts = [s.headline, s.summary].concat(getArticleParagraphs(s));
    var words = parts.join(' ').trim().split(/\s+/).filter(Boolean).length;
    return Math.max(1, Math.round(words / 210)) + ' min read';
  }

  function syncSpeakingDom() {
    var btn = app.querySelector('[data-act="togglelisten"]');
    var readingPlaying = (state.speaking && state.audioStoryId === state.reading) ||
      (deviceNarration?.key === 'story:' + state.reading && deviceNarration.status === 'playing');
    if (btn) {
      btn.classList.toggle('on', readingPlaying);
      btn.innerHTML = readingPlaying ? ICON.pause + 'Pause' : ICON.listen + 'Read aloud';
    }
    var player = app.querySelector('.voice-player');
    if (player) {
      player.classList.toggle('is-playing', state.speaking);
      player.classList.toggle('is-loading', state.audioLoading);
      var playBtn = player.querySelector('[data-act="voiceplay"]');
      if (playBtn) {
        playBtn.innerHTML = state.speaking ? ICON.pause : ICON.play;
        playBtn.setAttribute('aria-label', state.speaking ? 'Pause narration' : 'Play narration');
      }
      var scrub = document.getElementById('voice-scrub');
      var dur = state.audioDuration || 0;
      if (scrub && dur > 0) {
        scrub.max = String(dur.toFixed(2));
        if (document.activeElement !== scrub) scrub.value = String(Math.min(dur, state.audioTime).toFixed(2));
        scrub.style.setProperty('--progress', (Math.min(100, (state.audioTime / dur) * 100)).toFixed(2) + '%');
      }
      var curEl = document.getElementById('voice-cur');
      if (curEl) curEl.textContent = formatAudioTime(state.audioTime);
      var durEl = document.getElementById('voice-dur');
      if (durEl && dur > 0) durEl.textContent = formatAudioTime(dur);
      var rateBtn = player.querySelector('[data-act="speechrate"]');
      if (rateBtn) rateBtn.textContent = state.speechRate + '×';
    }
    app.querySelectorAll('.reader-para').forEach(function (el) {
      var idx = Number(el.getAttribute('data-pidx'));
      el.classList.toggle('speaking', state.audioOpen && state.audioStoryId === state.reading && idx === state.speakingIndex && state.speakingIndex >= 0);
    });
  }

  function renderNarrationDock() {
    if (deviceNarration) {
      var status = deviceNarration.status;
      var label = {playing: 'Browser voice · Playing', paused: 'Browser voice · Paused', finished: 'Browser voice · Finished',
        error: 'This browser couldn’t start read-aloud.'}[status];
      var action = status === 'playing' ? 'Pause' : status === 'paused' ? 'Resume' : 'Replay';
      return '<aside class="site-narration-dock" aria-label="Read aloud"><div class="site-narration-heading">' +
        '<strong>' + esc(deviceNarration.title) + '</strong><span role="status">' + label + '</span></div>' +
        '<div class="site-narration-controls">' +
        (status === 'error' ? '' : '<button type="button" class="outline-sm" data-act="browservoice-toggle">' + action + '</button>') +
        '<button type="button" class="outline-sm" data-act="closeaudio">' + (status === 'error' || status === 'finished' ? 'Close' : 'Stop') + '</button></div></aside>';
    }
    var playingStory = state.audioOpen && byId[state.audioStoryId];
    if (!playingStory || playingStory.id === state.reading) return '';
    return '<aside class="site-narration-dock site-narration-recorded" aria-label="Read aloud">' +
      '<div class="site-narration-heading"><strong>' + esc(playingStory.headline) + '</strong></div>' +
      renderVoicePlayer(playingStory, true) + '</aside>';
  }

  function refreshNarrationDock() {
    var root = app.querySelector('#site-narration-root');
    if (!root) return;
    var keepFocus = document.activeElement?.getAttribute('data-act') === 'browservoice-toggle';
    root.innerHTML = renderNarrationDock();
    if (keepFocus) root.querySelector('[data-act="browservoice-toggle"]')?.focus();
    syncSpeakingDom();
  }

  function renderVoicePlayer(s, compact) {
    if (!state.audioOpen || state.audioStoryId !== s.id) return '';
    var track = audioTrackFor(s.id, state.readerPrefs.voice || 'ava');
    if (!track || state.audioError) {
      return '<section class="voice-player voice-player-note" aria-label="Article narration">' +
        '<span class="voice-orb" aria-hidden="true"></span>' +
        '<p class="voice-status">' + esc(state.audioError || 'Recorded narration is unavailable.') + '</p>' +
        '<button type="button" class="outline-sm" data-act="readbrowserstory" data-id="' + esc(s.id) + '">Use browser voice</button>' +
        '<button type="button" class="voice-close" data-act="closeaudio" aria-label="Close audio player">' + ICON.close + '</button>' +
        '</section>';
    }
    var allVoices = audioVoices();
    var storyVoicesMap = (audioManifest && audioManifest.stories && audioManifest.stories[s.id] && audioManifest.stories[s.id].voices) || {};
    var voices = allVoices.filter(function (v) { return !!storyVoicesMap[v.id]; });
    if (!voices.length) voices = allVoices;
    var activeVoiceId = track.voiceId;
    var activeMeta = voices.find(function (v) { return v.id === activeVoiceId; }) || voices[0];
    var dur = state.audioStoryId === s.id && state.audioDuration ? state.audioDuration : (track.duration || 0);
    var cur = state.audioStoryId === s.id ? state.audioTime : 0;
    var pct = dur > 0 ? Math.min(100, (cur / dur) * 100).toFixed(2) : '0';
    var voicePills = !compact && voices.length > 1
      ? '<div class="voice-row" role="group" aria-label="Choose narrator"><span class="voice-row-label">Voice</span><div class="voice-switcher">' + voices.map(function (v) {
          var on = v.id === activeVoiceId;
          return '<button type="button" class="voice-pill' + (on ? ' on' : '') + '" data-act="voicepick" data-id="' + esc(v.id) + '" aria-pressed="' + on + '" title="' + esc(v.label + ' — ' + (v.tagline || 'Natural voice')) + '">' +
            esc(v.label) + (v.accent ? '<span class="voice-accent">' + esc(v.accent) + '</span>' : '') + '</button>';
        }).join('') + '</div></div>'
      : '';
    return '<section class="voice-player' + (state.speaking ? ' is-playing' : '') + (state.audioLoading ? ' is-loading' : '') + '" aria-label="Natural voice narration">' +
      '<div class="voice-main">' +
      '<button type="button" class="voice-play-btn" data-act="voiceplay" aria-label="' + (state.speaking ? 'Pause narration' : 'Play narration') + '">' +
      (state.speaking ? ICON.pause : ICON.play) + '</button>' +
      '<div class="voice-wave" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span></div>' +
      '<div class="voice-track">' +
      '<div class="voice-head">' +
      '<span class="voice-name">' + esc(activeMeta.label) + '<small>' + esc(activeMeta.tagline || 'Natural voice') + '</small></span>' +
      '<span class="voice-time"><span id="voice-cur">' + formatAudioTime(cur) + '</span> / <span id="voice-dur">' + formatAudioTime(dur) + '</span></span>' +
      '</div>' +
      '<input id="voice-scrub" class="voice-scrub" type="range" min="0" max="' + esc(String((dur || 1).toFixed(2))) + '" step="0.1" value="' + esc(String(cur.toFixed(2))) + '" style="--progress:' + pct + '%" aria-label="Seek narration position">' +
      '</div></div>' +
      '<div class="voice-controls">' +
      '<div class="voice-skip-group">' +
      '<button type="button" class="voice-chip" data-act="voiceseek" data-id="-15" aria-label="Rewind 15 seconds">−15s</button>' +
      '<button type="button" class="voice-chip" data-act="voiceseek" data-id="15" aria-label="Skip forward 15 seconds">+15s</button>' +
      '<button type="button" class="voice-chip" data-act="speechrate" aria-label="Playback speed">' + state.speechRate + '×</button>' +
      '</div>' +
      '<button type="button" class="voice-close" data-act="closeaudio" aria-label="Close audio player">' + ICON.close + '</button>' +
      '</div>' + voicePills + '</section>';
  }

  function updateReadProgress() {
    var fill = document.getElementById('read-progress-fill');
    if (!fill) return;
    if (!state.reading) { fill.style.width = '0%'; return; }
    var doc = document.documentElement;
    var scrollable = doc.scrollHeight - window.innerHeight;
    var pct = scrollable > 0 ? Math.min(100, Math.max(0, (window.scrollY / scrollable) * 100)) : 100;
    fill.style.width = pct.toFixed(1) + '%';
  }
  window.addEventListener('scroll', updateReadProgress, { passive: true });

  function syncBodyReaderClasses() {
    var b = document.body;
    b.classList.remove('reader-theme-white', 'reader-theme-sepia', 'reader-theme-night', 'reader-focus');
    if (state.reading) {
      if (state.readerPrefs.theme && state.readerPrefs.theme !== 'newsprint') {
        b.classList.add('reader-theme-' + state.readerPrefs.theme);
      }
      if (state.readerFocus) b.classList.add('reader-focus');
    }
  }

  function renderComparison(s) {
    return (s.comparison || []).map(function (group) {
      return '<section class="rsection"><h2>' + esc(group.label) + '</h2><ul class="points">' +
        group.points.map(function (point) {
          return '<li>' + esc(point.text) + ' ' + point.sources.map(function (name) {
            var row = s.cov.rows.find(function (item) { return item.name === name; });
            return row ? nativePublisherArticleLink(publisherPreview(name, row.url, row.title || s.headline, row.date), name, name + ' ↗', 'source-inline-link') : '';
          }).join(' · ') + '</li>';
        }).join('') + '</ul></section>';
    }).join('');
  }

  function covGroupMatches(code, filter) {
    if (filter === 'all') return true;
    if (filter === 'left') return code === 'L' || code === 'LL';
    if (filter === 'centre') return code === 'C';
    if (filter === 'right') return code === 'LR' || code === 'R';
    if (filter === 'other') return code === 'S' || code === 'P' || code === 'NR' || code === 'NC';
    return true;
  }

  function renderAaPopover() {
    if (!state.aaOpen) return '';
    var p = state.readerPrefs;
    var themes = [
      ['newsprint', 'Paper'],
      ['white', 'White'],
      ['sepia', 'Sepia'],
      ['night', 'Night']
    ];
    var sizes = [['sm', 'S'], ['md', 'M'], ['lg', 'L'], ['xl', 'XL']];
    return '<div class="aa-popover" role="dialog" aria-label="Reader appearance">' +
      '<div class="aa-group"><span class="aa-label">Paper theme</span><div class="aa-row">' +
      themes.map(function (t) {
        return '<button type="button" class="aa-opt swatch-' + t[0] + (p.theme === t[0] ? ' on' : '') + '" data-act="rpref" data-key="theme" data-val="' + t[0] + '">' + t[1] + '</button>';
      }).join('') + '</div></div>' +
      '<div class="aa-group"><span class="aa-label">Text size</span><div class="aa-row">' +
      sizes.map(function (sz) {
        return '<button type="button" class="aa-opt' + (p.size === sz[0] ? ' on' : '') + '" data-act="rpref" data-key="size" data-val="' + sz[0] + '">' + sz[1] + '</button>';
      }).join('') + '</div></div>' +
      '<div class="aa-group"><span class="aa-label">Typeface</span><div class="aa-row two">' +
      '<button type="button" class="aa-opt' + (p.font === 'serif' ? ' on' : '') + '" data-act="rpref" data-key="font" data-val="serif" style="font-family:var(--serif)">Editorial Serif</button>' +
      '<button type="button" class="aa-opt' + (p.font === 'sans' ? ' on' : '') + '" data-act="rpref" data-key="font" data-val="sans" style="font-family:var(--sans)">Clean Sans</button>' +
      '</div></div>' +
      '<div class="aa-group"><span class="aa-label">Column width</span><div class="aa-row two">' +
      '<button type="button" class="aa-opt' + (p.measure === 'focused' ? ' on' : '') + '" data-act="rpref" data-key="measure" data-val="focused">Focused</button>' +
      '<button type="button" class="aa-opt' + (p.measure === 'wide' ? ' on' : '') + '" data-act="rpref" data-key="measure" data-val="wide">Wide</button>' +
      '</div></div></div>';
  }

  function renderReader(s) {
    var back = state.readingSource ? 'Back to story' : (state.view === 'papers' ? 'Back to ' + (state.paper || followed()[0].name) : (state.view === 'saved' ? 'Back to saved' : (state.view === 'trading' ? 'Back to Trading' : 'Back to Pheme')));
    var more = STORIES.filter(function (o) { return o.source === s.source && o.id !== s.id; }).slice(0, 3);
    var cov = s.cov;
    var selectedSource = cov.rows.find(function (r) { return r.name === state.readingSource; });
    var primarySource = selectedSource || cov.rows.find(function (r) { return r.url === s.url; }) || { name: s.source, url: s.url };
    var selectedSourceArticle = selectedSource && publisherArticleFor(selectedSource.name, selectedSource.url);
    var selectedSourcePreview = selectedSource && publisherPreview(selectedSource.name, selectedSource.url, selectedSource.title, selectedSource.date);
    var primarySourcePreview = publisherPreview(primarySource.name, primarySource.url, primarySource.title || s.headline, s.publishedLabel || s.time);
    var sourceContext = selectedSource ? '<aside class="source-context" aria-label="Selected publisher coverage"><p class="kicker">' + esc(selectedSource.name) + ' · ' + esc(selectedSource.date) + '</p>' +
      (selectedSource.title ? '<h2>' + esc(selectedSource.title) + '</h2>' : '') +
      (selectedSourceArticle && selectedSourceArticle.summary ? '<p class="source-context-summary">' + esc(selectedSourceArticle.summary) + '</p><p class="source-context-note">Publisher-provided RSS excerpt</p>' : '<p class="source-context-note">' + (publisherFeed ? 'The available publisher feed has no excerpt for this article.' : (publisherFeedError ? 'Publisher excerpts are temporarily unavailable.' : 'Checking the publisher feed for an excerpt.')) + '</p>') +
      '<div class="source-context-foot"><p class="small">Pheme’s multi-source briefing continues below.</p>' +
      nativePublisherArticleLink(selectedSourcePreview, selectedSource.name, 'Read source in Pheme →', 'outline-sm') +
      publisherListenButton(selectedSourcePreview, selectedSource.name) +
      '</div></aside>' : '';
    var img = safeAsset(s.image);
    var paras = getArticleParagraphs(s);
    var takeaways = (s.points || []).filter(function (point) { return typeof point === 'string' && !ARTICLE_BOILERPLATE.test(point); });
    var articleDate = s.articleUpdatedAt ? new Date(s.articleUpdatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : (s.publishedLabel || s.time);
    var storyHighlights = state.highlights[s.id] || {};
    var hlCount = Object.keys(storyHighlights).filter(function (k) { return storyHighlights[k]; }).length;
    var p = state.readerPrefs;
    var narrating = (state.speaking && state.audioStoryId === s.id) ||
      (deviceNarration?.key === 'story:' + s.id && deviceNarration.status === 'playing');

    var curIdx = CURRENT.findIndex(function (item) { return item.id === s.id; });
    var prevStory = curIdx > 0 ? CURRENT[curIdx - 1] : null;
    var nextStory = curIdx !== -1 && curIdx < CURRENT.length - 1 ? CURRENT[curIdx + 1] : null;

    var covFilterDefs = [
      ['all', 'All (' + cov.rows.length + ')'],
      ['left', 'Left / Lean left'],
      ['centre', 'Centre'],
      ['right', 'Lean right / Right'],
      ['other', 'Science / Other']
    ];
    var visibleCovRows = cov.rows.filter(function (r) { return covGroupMatches(r.code, state.covFilter); });
    var covTabsHtml = covFilterDefs.map(function (def) {
      var n = cov.rows.filter(function (r) { return covGroupMatches(r.code, def[0]); }).length;
      if (def[0] !== 'all' && n === 0) return '';
      var label = def[0] === 'all' ? def[1] : def[1] + ' (' + n + ')';
      return '<button type="button" class="cov-tab' + (state.covFilter === def[0] ? ' on' : '') + '" data-act="covfilter" data-id="' + def[0] + '">' + esc(label) + '</button>';
    }).join('');

    var readerClasses = 'reader font-' + p.font + ' size-' + p.size + (p.measure === 'wide' ? ' measure-wide' : '');

    return '<div class="read-progress" aria-hidden="true"><div class="read-progress-fill" id="read-progress-fill"></div></div>' +
      '<article class="' + readerClasses + '" id="reader" aria-labelledby="reader-title">' +
      '<div class="reader-bar">' +
      '<button class="backbtn" data-act="back">← ' + esc(back) + '</button>' +
      '<div class="reader-tools">' +
      '<span class="read-time">' + esc(estimateReadTime(s)) + '</span>' +
      '<button type="button" class="rtool' + (narrating ? ' on' : '') + '" data-act="togglelisten">' +
      (narrating ? ICON.pause + 'Pause' : ICON.listen + 'Read aloud') + '</button>' +
      '<button type="button" class="rtool' + (state.aaOpen ? ' on' : '') + '" data-act="toggleaa" aria-expanded="' + state.aaOpen + '">Aa</button>' +
      '<button type="button" class="rtool' + (state.readerFocus ? ' on' : '') + '" data-act="togglefocus" title="Distraction-free Focus mode (F)">' + ICON.focus + (state.readerFocus ? 'Exit focus' : 'Focus') + '</button>' +
      '<button type="button" class="rtool" data-act="copylink" data-id="' + esc(s.id) + '">' + ICON.link + (state.copiedId === s.id ? 'Copied' : 'Share') + '</button>' +
      saveBtn(s) +
      renderAaPopover() +
      '</div></div>' +
      '<p class="kicker">' + esc(labelOf[s.topic]) +
      '<span class="kicker-meta">Pheme · ' + esc(articleDate) +
      (s.location ? ' · <button type="button" class="loc-chip" data-act="openonmap" data-id="' + esc(s.id) + '">' + esc(s.location.label) + '</button>' : '') +
      (safeExternalUrl(primarySource.url) ? ' · ' + nativePublisherArticleLink(primarySourcePreview, primarySource.name, 'Lead article: ' + primarySource.name + ' →', 'loc-chip') : '') +
      '</span></p>' +
      '<h1 id="reader-title">' + esc(s.headline) + '</h1>' +
      '<p class="standfirst">' + esc(s.summary) + '</p>' +
      renderVoicePlayer(s) +
      sourceContext +
      (img ? (function () {
        var capParts = [];
        if (s.imageAlt && s.imageAlt !== s.headline) capParts.push(esc(s.imageAlt));
        if (s.imageCredit) capParts.push('Photo: ' + esc(s.imageCredit));
        return '<figure class="reader-photo"><img src="' + esc(img) + '" alt="' + esc(s.imageAlt || s.headline) + '" referrerpolicy="no-referrer">' +
          (capParts.length ? '<figcaption class="reader-caption">' + capParts.join(' · ') + '</figcaption>' : '') + '</figure>';
      })() : '') +
      '<div class="reader-body">' +
      (paras.length ? paras.map(function (para, idx) {
        var hl = !!storyHighlights[idx];
        var sp = state.speaking && state.speakingIndex === idx;
        return '<p class="reader-para' + (hl ? ' hl-on' : '') + (sp ? ' speaking' : '') + '" data-act="highlight" data-id="' + esc(s.id) + '" data-pidx="' + idx + '" title="Click to highlight passage">' + esc(para) + '</p>';
      }).join('') : '<section class="article-unavailable"><h2>Article not available</h2><p>A full Pheme article has not been written for this story. Its original summary and source list are available here.</p></section>') +
      '</div>' +
      (paras.length ? '<p class="reader-hint">Tip: click any paragraph to highlight' + (hlCount ? ' · ' + plural(hlCount, 'highlight', 'highlights') + ' saved' : '') + ' · press F for Focus mode · ← / → for previous &amp; next story.</p>' : '') +
      (takeaways.length
        ? '<section class="takeaways-box"><h2>Key takeaways</h2><ul class="points">' +
          takeaways.map(function (pt) { return '<li>' + esc(pt) + '</li>'; }).join('') +
          '</ul></section>'
        : '') +
      renderComparison(s) +
      '<section class="rsection" aria-labelledby="cov-title">' +
      '<div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap">' +
      '<h2 id="cov-title">Full coverage · ' + esc(cov.count) + '</h2>' +
      '<span class="small">Leaning ratings: Media Bias/Fact Check</span></div>' +
      covBar(cov, true) +
      '<div class="legend">' + cov.legend.map(function (l) { return '<span><span class="dotlg ' + l.cls + '"></span>' + esc(l.label) + ' · ' + l.n + '</span>'; }).join('') + '</div>' +
      '<p style="margin:0;font-family:var(--sans);font-size:13.5px;font-weight:600;color:var(--ink)">' + esc(cov.note) + '</p>' +
      '<div class="cov-tabs" role="group" aria-label="Filter outlets by leaning">' + covTabsHtml + '</div>' +
      '<ul class="covlist">' + visibleCovRows.map(function (r) {
        var safeUrl = safeExternalUrl(r.url);
        var preview = publisherPreview(r.name, r.url, r.title || r.name, r.date);
        return '<li>' + leanBadge(r.name) +
          '<div class="cov-outlet-col"><span class="name">' + esc(r.name) + '</span>' +
          (r.title ? (safeUrl ? nativePublisherArticleLink(publisherPreview(r.name, r.url, r.title, r.date), r.name, r.title, 'cov-outlet-hl cov-outlet-hl-link') : '<span class="cov-outlet-hl">' + esc(r.title) + '</span>') : '') +
          '</div>' +
          '<span class="small">' + esc(r.date) + '</span>' +
          '<div class="coverage-source-actions">' + nativePublisherArticleLink(preview, r.name, 'Read in Pheme →') +
          publisherListenButton(preview, r.name, 'tool-btn', true) + '</div></li>';
      }).join('') + '</ul></section>' +
      '<div class="rfoot"><p class="small" style="max-width:60ch">' + (paras.length ? 'Written for Pheme from published reporting' + (s.articleSources && s.articleSources.length ? ' by ' + s.articleSources.map(function (source) { return nativePublisherArticleLink(publisherPreview(source.name, source.url, s.headline, s.publishedLabel || s.time), source.name, source.name, 'source-inline-link') || esc(source.name); }).join(', ') : '') + '.' : 'Source coverage for this archived story.') + '</p>' +
      '<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">' + saveBtn(s) +
      nativePublisherArticleLink(primarySourcePreview, primarySource.name, 'Open source in Pheme →', 'darkbtn') + '</div></div>' +
      ((prevStory || nextStory)
        ? '<nav class="story-pager" aria-label="Adjacent stories">' +
          (prevStory
            ? '<button type="button" class="pager-btn" data-act="open" data-id="' + esc(prevStory.id) + '"><span class="pager-dir">← Previous story</span><span class="pager-title">' + esc(prevStory.headline) + '</span></button>'
            : '<div></div>') +
          (nextStory
            ? '<button type="button" class="pager-btn next" data-act="open" data-id="' + esc(nextStory.id) + '"><span class="pager-dir">Next story →</span><span class="pager-title">' + esc(nextStory.headline) + '</span></button>'
            : '<div></div>') +
          '</nav>'
        : '') +
      (more.length ? '<section class="rsection"><h2>More from ' + esc(s.source) + '</h2><div class="papers-list">' +
        more.map(function (m) { return '<button class="more-link" data-act="open" data-id="' + esc(m.id) + '">' + esc(m.headline) + '</button>'; }).join('') +
        '</div></section>' : '') +
      '</article>';
  }

  /* ---------- Sources / Settings Drawer ---------- */
  function sourceListHtml() {
    var q = state.srcQuery.trim().toLowerCase();
    var list = CATALOGUE.filter(function (c) { return !q || c.name.toLowerCase().indexOf(q) !== -1 || c.catLabel.toLowerCase().indexOf(q) !== -1; });
    var addedN = CATALOGUE.filter(function (c) { return state.added[c.id]; }).length;
    var text = (q ? list.length + ' of ' + CATALOGUE.length + ' newspapers match' : CATALOGUE.length + ' newspapers available') + (addedN ? ' · ' + addedN + ' added' : '');
    var items = list.map(function (c) {
      var on = !!state.added[c.id];
      var words = c.name.replace(/^The /, '').split(' ');
      var initials = (words[0].charAt(0) + (words[1] ? words[1].charAt(0) : '')).toUpperCase();
      return '<li><span class="mono" aria-hidden="true">' + esc(initials) + '</span>' +
        '<div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:2px"><span style="font-family:var(--serif);font-size:15px;font-weight:600">' + esc(c.name) + '</span>' +
        '<span class="small">' + esc(c.catLabel + (c.paywall ? ' · Subscription' : '')) + '</span></div>' +
        '<button class="addbtn' + (on ? ' on' : '') + '" data-act="addsrc" data-id="' + esc(c.id) + '" aria-pressed="' + on + '">' + (on ? 'Added' : 'Add') + '</button></li>';
    }).join('');
    return '<p aria-live="polite" class="small">' + esc(text) + '</p><ul class="srclist">' + items + '</ul>' +
      (list.length ? '' : '<p class="notice">No newspapers match that search.</p>');
  }

  function renderSettings() {
    if (!state.settingsOpen) return '';
    var marketChoices = MARKETS.map(function (m) {
      return '<label class="widget-choice"><input id="market-' + m.id + '" type="checkbox" data-market="' + m.id + '"' + (state.headerPrefs.markets.indexOf(m.id) !== -1 ? ' checked' : '') + '><span>' + m.city + '<small>' + esc(m.index) + '</small></span></label>';
    }).join('');
    return '<div class="settings-backdrop" data-act="close"></div>' +
      '<div class="settings" role="dialog" aria-modal="true" aria-labelledby="settings-title">' +
      '<div class="settings-head"><h2 id="settings-title">Settings</h2>' +
      '<button class="search-toggle" data-act="close" aria-label="Close">' + ICON.close + '</button></div>' +
      '<div class="settings-body">' +
      '<fieldset class="widget-settings"><legend>Trading and clocks</legend><label class="widget-choice"><input id="show-clock" type="checkbox"' + (state.headerPrefs.showClock ? ' checked' : '') + '><span>Show clocks<small>Analog clocks for London, New York and Shanghai</small></span></label></fieldset>' +
      '<fieldset class="widget-settings"><legend>Stock exchanges</legend><p class="small">Choose the markets shown in your toolbar. Your choices are saved in this browser.</p>' + marketChoices + '</fieldset>' +
      '<h3 class="settings-section-title">Newspapers</h3>' +
      '<p class="small">Pin newspapers for quick access to any stories featured in Pheme.</p>' +
      '<div class="settings-search">' + ICON.search + '<label for="src-q" class="sr-only">Search newspapers</label>' +
      '<input id="src-q" type="search" placeholder="Search newspapers, e.g. Telegraph" value="' + esc(state.srcQuery) + '" autocomplete="off"></div>' +
      '<div id="src-list">' + sourceListHtml() + '</div>' +
      '</div><div class="settings-foot"><button class="darkbtn" data-act="close">Done</button></div></div>';
  }

  /* Workspace widget controls: enlarge dense third-party embeds without a page reload. */
  function enhanceMarketWidgets() {
    if (state.view !== 'trading' || state.reading) return;
    app.querySelectorAll('.ws-panel .ws-map-panel, #octal-bot .ws-widget, #evidence-bot').forEach(function (widget, idx) {
      var head = widget.querySelector(':scope > .ws-widget-head');
      if (!head || head.querySelector('[data-act="wsexpand"]')) return;
      var heading = head.querySelector('h2,h3');
      if (!heading) return;
      if (!widget.id) widget.id = 'ws-panel-' + idx;
      var controls = document.createElement('span');
      controls.className = 'ws-widget-actions';
      var control = document.createElement('button');
      control.type = 'button';
      control.className = 'ws-expand-button';
      control.setAttribute('data-act', 'wsexpand');
      control.setAttribute('data-id', widget.id);
      control.setAttribute('aria-label', 'Expand ' + heading.textContent);
      control.setAttribute('aria-expanded','false');
      control.title = 'Expand widget';
      control.textContent = '⤢';
      controls.appendChild(control);
      head.appendChild(controls);
    });
  }

  function closeExpandedMarketWidget() {
    var widget = app.querySelector('.ws-widget.ws-expanded');
    if (!widget) return false;
    widget.classList.remove('ws-expanded');
    document.body.classList.remove('ws-expanded-active');
    var button = widget.querySelector('[data-act="wsexpand"]');
    if (button) {
      button.setAttribute('aria-expanded', 'false');
      button.setAttribute('aria-label', button.getAttribute('aria-label').replace(/^Collapse /,'Expand '));
      button.textContent = '⤢';
      button.title = 'Expand widget';
      button.focus();
    }
    if (exchangeMap && widget.querySelector('#exchange-world-map')) {
      setTimeout(function () { if (exchangeMap) exchangeMap.invalidateSize(); }, 0);
    }
    return true;
  }

  function render(opts) {
    syncUrl();
    syncTitle();
    document.body.classList.toggle('market-chart-open', !!state.marketOpen);
    var previousMarkets = document.getElementById('market-widgets');
    var previousTicker = document.getElementById('ws-ticker-tape');
    var settingsScroll = app.querySelector('.settings-body');
    var previousSettingsScroll = settingsScroll ? settingsScroll.scrollTop : 0;
    if (worldMap) { worldMap.remove(); worldMap = null; worldMarkerLayer = null; mapPinById = Object.create(null); }
    if (publisherMap) { publisherMap.remove(); publisherMap = null; publisherMapLayer = null; }
    if (exchangeMap) { exchangeMap.remove(); exchangeMap = null; exchangeMapLayer = null; }
    var reading = state.reading ? byId[state.reading] : null;
    syncBodyReaderClasses();
    var main;
    if (state.publisherArticle) main = renderPublisherArticle(state.publisherArticle);
    else if (reading) main = renderReader(reading);
    else if (state.view === 'papers') main = renderPapers();
    else if (state.view === 'trading') main = renderTrading();
    else main = renderBriefing();

    var mobileMenuOpen = !opts?.closeMobileMenu && (opts?.openMobileMenu || app.querySelector('#mobile-menu')?.open);
    app.innerHTML = '<div class="dashboard-shell">' + renderSidebar() + '<div class="dashboard-body">' + renderHeader(mobileMenuOpen) +
      '<main class="wrap page-main" id="main">' + main + '</main></div></div>' +
      '<div id="site-narration-root">' + renderNarrationDock() + '</div>' + renderSettings() + renderMarketDialog();

    if (state.view === 'papers') {
      if (!publisherDirectory && !publisherDirectoryError) loadPublisherDirectory();
      loadPublisherShard(state.paper);
    }
    if (state.publisherArticle) loadPublisherArticleContent(state.publisherArticle);

    var nextMarkets = document.getElementById('market-widgets');
    if (previousMarkets && nextMarkets && previousMarkets.getAttribute('data-markets') === nextMarkets.getAttribute('data-markets')) {
      nextMarkets.replaceWith(previousMarkets);
    }
    var nextTicker = document.getElementById('ws-ticker-tape');
    if (previousTicker && nextTicker && previousTicker.getAttribute('data-tv-loaded') === 'yes') {
      nextTicker.replaceWith(previousTicker);
    }
    settingsScroll = app.querySelector('.settings-body');
    if (settingsScroll) settingsScroll.scrollTop = previousSettingsScroll;
    updateClocks();
    updateSessionCards();

    if (state.view === 'trading' && !state.publisherArticle && !state.reading) {
      var selectedTab = app.querySelector('.ws-tabs button.active');
      if (selectedTab && selectedTab.parentElement) {
        var rail = selectedTab.parentElement;
        var desiredLeft = selectedTab.offsetLeft - rail.offsetLeft - (rail.clientWidth - selectedTab.offsetWidth) / 2;
        rail.scrollLeft = Math.max(0, desiredLeft);
      }
    }
    if (state.view === 'trading') loadCompanyDirectory();
    mountWorldMap();
    mountPublisherMap();
    mountExchangeMap();
    enhanceMarketWidgets();
    updateReadProgress();
    if (opts && opts.focus) {
      var el = document.getElementById(opts.focus);
      if (el) { el.focus(); if (el.setSelectionRange && el.value) el.setSelectionRange(el.value.length, el.value.length); }
    }
    if (opts && opts.scrollReader) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  /* ---------- events ---------- */
  app.addEventListener('toggle', function (event) {
    if (event.target.id === 'paper-directory') paperDirectoryOpen = event.target.open;
  }, true);

  app.addEventListener('change', function (event) {
    if (event.target?.id === 'paper-directory-country') {
      paperDirectoryCountry = event.target.value;
      paperDirectoryPage = 0;
      syncUrl();
      refreshPaperDirectory();
      refreshPublisherMap();
      return;
    }
    if (event.target && (event.target.id === 'ws-discover-exchange' || event.target.id === 'ws-discover-sector')) {
      state.discover[event.target.id === 'ws-discover-exchange' ? 'exchange' : 'sector'] = event.target.value;
      state.discover.page = 0;
      refreshDiscoverResults();
      return;
    }
    if (event.target?.id === 'ws-native-chart-company' && state.marketWorkspaceTab === 'tradingview') {
      var chartCompany = findMarketCompany(event.target.value);
      if (chartCompany) { state.marketSelectedCompany = chartCompany.tv; render({focus:'ws-native-chart-company'}); }
      return;
    }
    if (event.target?.id === 'ws-octal-company' && state.marketWorkspaceTab === 'octal') {
      var issuer = findMarketCompany(event.target.value);
      if (issuer && issuer.tv !== selectedMarketCompany().tv) {
        state.marketSelectedCompany = issuer.tv;
        render({focus: 'ws-octal-company'});
      }
      return;
    }
    if (!event.target || event.target.id !== 'ws-mobile-section') return;
    var next = event.target.value;
    if (!isMarketWorkspace(next) ||
        next === state.marketWorkspaceTab) return;
    closeExpandedMarketWidget();
    state.marketWorkspaceTab = next;
    hideWorkspaceSearchResults();
    render({ focus: 'ws-mobile-section' });
  });

  app.addEventListener('click', function (e) {
    var mobileMenu = app.querySelector('#mobile-menu');
    if (mobileMenu?.open && !e.target.closest('#mobile-menu')) mobileMenu.open = false;
    if (state.aaOpen && !e.target.closest('.aa-popover') && !e.target.closest('[data-act="toggleaa"]')) {
      state.aaOpen = false;
      render();
      return;
    }
    var t = e.target.closest('[data-act]');
    if (state.utilityOpen && !e.target.closest('#mobile-menu')) {
      state.utilityOpen = null;
      if (!t) { render(); return; }
    }
    if (!t) return;
    var act = t.getAttribute('data-act');
    var id = t.getAttribute('data-id');
    var mobileNavigation = mobileMenu?.open && e.target.closest('.mobile-menu-panel');
    var navigationOptions = mobileNavigation ? { closeMobileMenu: true, focus: 'mobile-menu-toggle' } : undefined;
    if (act !== 'headermenu' && act !== 'readdigest') state.utilityOpen = null;
    switch (act) {
      case 'wsexpand':
        var expanding = app.querySelector('#' + id);
        if (!expanding || !expanding.classList.contains('ws-widget')) break;
        if (expanding.classList.contains('ws-expanded')) {
          closeExpandedMarketWidget();
        } else {
          closeExpandedMarketWidget();
          expanding.classList.add('ws-expanded');
          document.body.classList.add('ws-expanded-active');
          var expandButton = expanding.querySelector('[data-act="wsexpand"]');
          if (expandButton) {
            var expandedName = (expanding.querySelector('.ws-widget-head h2,.ws-widget-head h3') || {}).textContent || 'widget';
            expandButton.setAttribute('aria-expanded','true');
            expandButton.setAttribute('aria-label','Collapse ' + expandedName);
            expandButton.textContent = '×';
            expandButton.title = 'Close expanded widget';
            expandButton.focus();
          }
          if (exchangeMap && expanding.querySelector('#exchange-world-map')) {
            setTimeout(function () { if (exchangeMap) exchangeMap.invalidateSize(); }, 0);
          }
        }
        break;
      case 'wsoctalrefresh':
        if (state.marketWorkspaceTab === 'octal') { loadOctalNews(true); render(); }
        break;
      case 'wsoctaljump':
        if (state.marketWorkspaceTab !== 'octal' || !/^ws-octal-(signals|broker|evidence|resources|financials)$/.test(id)) break;
        var destination = document.getElementById(id);
        if (destination) { destination.focus({preventScroll:true}); destination.scrollIntoView({block:'start',behavior:'auto'}); }
        break;
      case 'wstab':
        if (!isMarketWorkspace(id)) break;
        closeExpandedMarketWidget();
        state.marketWorkspaceTab = id;
        hideWorkspaceSearchResults();
        render();
        break;
      case 'wscompanypanel':
        if (!COMPANY_PANELS.some(function (p) { return p.id === id; })) break;
        state.marketCompanyPanel = id;
        syncUrl();
        app.querySelectorAll('[data-act="wscompanypanel"]').forEach(function (button) {
          button.setAttribute('aria-pressed', String(button.getAttribute('data-id') === id));
        });
        var companyPanelBox = app.querySelector('#ws-company-panel');
        if (companyPanelBox) {
          companyPanelBox.innerHTML = companyPanel(selectedMarketCompany());
        } else render();
        break;
      case 'wsmonitorrange':
        if (!PERIOD_DAYS[id]) break;
        state.monitorRange = id; render(); break;
      case 'wsheatrange':
        if (!PERIOD_DAYS[id]) break;
        state.heatRange = id; render(); break;
      case 'wscalregion':
        state.calRegion = id === 'all' || (calendarData && calendarData.regions && calendarData.regions[id]) ? id : 'all'; render(); break;
      case 'wscaltype':
        state.calType = ['all', 'central-bank', 'data'].indexOf(id) !== -1 ? id : 'all'; render(); break;
      case 'wscalpast':
        state.calPast = !!t.checked; render(); break;
      case 'wsdiscoversort':
        state.discover.sort = state.discover.sort === id ? '' : id; state.discover.page = 0; refreshDiscoverResults(); break;
      case 'wsdiscoverpage':
        state.discover.page = Math.max(0, Number(id) || 0); refreshDiscoverResults();
        var discoverTop = app.querySelector('.ws-discover-panel');
        if (discoverTop && discoverTop.scrollIntoView) discoverTop.scrollIntoView({ block: 'start', behavior: 'smooth' });
        break;
      case 'wscompany':
        var selectedCompany = findMarketCompany(id);
        if (!selectedCompany) break;
        state.marketSelectedCompany = selectedCompany.tv;
        state.marketWorkspaceTab = 'company';
        state.marketSearch = '';
        render();
        break;
      case 'wscompanycustom':
        var customCompany = ensureCustomCompany(id);
        if (!customCompany) break;
        state.marketSelectedCompany = customCompany.tv;
        state.marketWorkspaceTab = 'company';
        state.marketSearch = '';
        render();
        break;
      case 'wsmarket':
        if (MARKETS.some(function (m) { return m.id === id; })) {
          state.tradingMarket = id;
          state.marketOpen = id;
          render({ focus: 'market-dialog' });
        }
        break;
      case 'wswatch':
      case 'wsremove':
        var watchCompany = findMarketCompany(id) || ensureCustomCompany(id);
        if (!watchCompany) break;
        var watchByTv = state.marketWatch.indexOf(watchCompany.tv);
        var watchByName = state.marketWatch.indexOf(watchCompany.name);
        if (watchByTv >= 0) state.marketWatch.splice(watchByTv, 1);
        else if (watchByName >= 0) state.marketWatch.splice(watchByName, 1);
        else if (act === 'wswatch') state.marketWatch.push(watchCompany.tv);
        state.marketWatch = state.marketWatch.slice(0,32);
        persist();
        updateMarketWatchlistInPlace();
        refreshDiscoverResults();
        break;
      case 'wssearchnews':
        state.marketWorkspaceTab = 'news';
        state.marketNewsFocus = 'all';
        hideWorkspaceSearchResults();
        render();
        break;
      case 'wsnewsfilter':
        if (id !== 'all' && id !== 'watchlist') break;
        state.marketNewsFocus = id;
        app.querySelectorAll('[data-act="wsnewsfilter"]').forEach(function (button) {
          button.setAttribute('aria-pressed', String(button.getAttribute('data-id') === id));
        });
        refreshWorkspaceNews();
        break;
      case 'terminalmarket':
      case 'exchangefocus':
        if (MARKETS.some(function (m) { return m.id === id; })) {
          state.tradingMarket = id;
          state.marketOpen = id;
          state.marketHover = null;
          render({ focus: 'market-dialog' });
        }
        break;
      case 'terminalrange':
        if (['1M','3M','6M','1Y'].indexOf(id) >= 0) { state.marketRange = id; render(); }
        break;
      case 'exchangereset':
        if (exchangeMap) exchangeMap.fitBounds(window.L.latLngBounds(EXCHANGE_PLACES.map(function (p) { return [p.lat,p.lng]; })), { padding: [20,20], maxZoom: 2 });
        break;
      case 'togglemarketwatch':
        var watchName = t.getAttribute('data-name');
        if (!MARKET_COMPANIES.some(function (c) { return c.name === watchName; })) break;
        var watchIndex = state.marketWatch.indexOf(watchName);
        if (watchIndex === -1) state.marketWatch.push(watchName);
        else state.marketWatch.splice(watchIndex, 1);
        persist();
        var watchArea = app.querySelector('.market-watch-options');
        if (watchArea) watchArea.querySelectorAll('[data-act="togglemarketwatch"]').forEach(function (btn) {
          var enabled = state.marketWatch.indexOf(btn.getAttribute('data-name')) !== -1;
          btn.classList.toggle('on', enabled);
          btn.setAttribute('aria-pressed', String(enabled));
          btn.querySelector('span').textContent = enabled ? '★' : '☆';
          btn.setAttribute('aria-label', (enabled ? 'Remove ' : 'Add ') + btn.getAttribute('data-name') + (enabled ? ' from' : ' to') + ' watchlist');
        });
        if (state.marketNewsFocus === 'watchlist') {
          var watchNews = app.querySelector('#market-news-content');
          if (watchNews) watchNews.innerHTML = marketNewsHtml();
        }
        break;
      case 'marketnews':
        state.marketNewsFocus = t.getAttribute('data-name') || 'all';
        var newsContent = app.querySelector('#market-news-content');
        if (newsContent) {
          newsContent.innerHTML = marketNewsHtml();
          app.querySelectorAll('[data-act="marketnews"]').forEach(function (btn) {
            var active = btn.getAttribute('data-name') === state.marketNewsFocus;
            btn.classList.toggle('on', active);
            btn.setAttribute('aria-pressed', String(active));
          });
        }
        break;
      case 'openmarket':
        if (!MARKETS.some(function (m) { return m.id === id; })) break;
        state.marketOpen = id; state.marketHover = null; state.utilityOpen = null;
        render({ focus: 'market-dialog' }); break;
      case 'closemarket':
        var returnMarket = state.marketOpen;
        state.marketOpen = null; state.marketHover = null;
        render({ focus: 'market-card-' + returnMarket }); break;
      case 'marketrange':
        if (['1M', '3M', '6M', '1Y'].indexOf(id) === -1) break;
        state.marketRange = id; state.marketHover = null;
        render({ focus: 'market-range-' + id }); break;
      case 'retrymarkets':
        loadMarketData(); break;
      case 'headermenu':
        if (['digest','coverage','newspapers'].indexOf(id) === -1) break;
        state.utilityOpen = state.utilityOpen === id ? null : id;
        render({ openMobileMenu: true, focus: state.utilityOpen ? 'menu-' + id : 'menu-toggle-' + id }); break;
      case 'home':
        if (t.tagName === 'A' && !followInApp(e)) return;
        leavePublisherArticle();
        state.view = 'briefing'; state.topic = 'all'; state.query = ''; state.searchOpen = false;
        if (state.reading) changeStory(null);
        render(navigationOptions); break;
      case 'topic':
        if (t.tagName === 'A' && !followInApp(e)) return;
        leavePublisherArticle();
        state.view = 'briefing'; state.topic = id;
        if (state.reading) changeStory(null);
        render(navigationOptions); break;
      case 'maptopic':
        state.mapTopic = id;
        if (worldMap) {
          var pills = app.querySelectorAll('[data-act="maptopic"]');
          pills.forEach(function (el) {
            var active = el.getAttribute('data-id') === id;
            el.classList.toggle('on', active);
            el.setAttribute('aria-pressed', String(active));
          });
          var filtered = getMapStories();
          if (filtered.length > 1) {
            worldMap.fitBounds(window.L.latLngBounds(filtered.map(function (s) { return [s.location.lat, s.location.lng]; })), { padding: [50, 50], maxZoom: 6, animate: true });
          } else if (filtered.length === 1) {
            worldMap.setView([filtered[0].location.lat, filtered[0].location.lng], 6, { animate: true });
          }
          refreshWorldMapMarkers();
        } else {
          render();
        }
        break;
      case 'mapregion':
        if (worldMap && MAP_REGIONS[id]) {
          var reg = MAP_REGIONS[id];
          worldMap.fitBounds(reg.bounds, { padding: [36, 36], maxZoom: reg.maxZoom, animate: true });
        }
        break;
      case 'focuspin':
        if (worldMap && byId[id] && byId[id].location) {
          var loc = byId[id].location;
          worldMap.once('moveend', function () {
            refreshWorldMapMarkers();
            if (mapPinById[id]) mapPinById[id].openPopup();
          });
          worldMap.setView([loc.lat, loc.lng], 11, { animate: true });
          var mapEl = document.getElementById('world-map');
          if (mapEl && mapEl.scrollIntoView) mapEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        break;
      case 'openonmap':
        if (byId[id] && byId[id].location) {
          state.view = 'briefing';
          state.topic = 'world';
          state.mapTopic = 'all';
          changeStory(null);
          render();
          if (worldMap) {
            var targetLoc = byId[id].location;
            worldMap.once('moveend', function () {
              refreshWorldMapMarkers();
              if (mapPinById[id]) mapPinById[id].openPopup();
            });
            worldMap.setView([targetLoc.lat, targetLoc.lng], 11, { animate: true });
          }
        }
        break;
      case 'view':
        if (t.tagName === 'A' && !followInApp(e)) return;
        leavePublisherArticle();
        state.view = t.getAttribute('data-view');
        if (state.reading) changeStory(null);
        if (state.view === 'briefing') state.topic = state.topic || 'all';
        render(navigationOptions); break;
      case 'publishermapcountry':
      case 'publishermapreset':
        if (t.tagName === 'A' && !followInApp(e)) return;
        paperDirectoryCountry = t.getAttribute('data-country') || '';
        paperDirectoryQuery = t.getAttribute('data-city') || '';
        paperDirectoryPage = 0;
        paperDirectoryOpen = true;
        var details = app.querySelector('#paper-directory');
        if (details) details.open = true;
        var search = app.querySelector('#paper-directory-q');
        if (search) search.value = paperDirectoryQuery;
        syncUrl();
        refreshPaperDirectory(true);
        refreshPublisherMap();
        if (t.getAttribute('data-act') === 'publishermapcountry') app.querySelector('#paper-directory-country')?.focus();
        break;
      case 'publishermapview':
        state.view = 'papers'; state.paper = null; changeStory(null); render();
        var publisherMapEl = app.querySelector('#publisher-map-heading');
        if (publisherMapEl) publisherMapEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        break;
      case 'paperscroll':
        var providerTrack = app.querySelector('#paper-provider-track');
        if (providerTrack) providerTrack.scrollBy({ left: (Number(t.getAttribute('data-dir')) || 1) * Math.max(240, providerTrack.clientWidth * 0.72), behavior: 'smooth' });
        break;
      case 'paperdirectorypage':
        paperDirectoryPage += Number(t.getAttribute('data-dir'));
        refreshPaperDirectory();
        app.querySelector('.paper-directory-meta')?.focus();
        break;
      case 'paperdirectoryselect':
        if (!followInApp(e)) return;
        selectPaperInPlace(t.getAttribute('data-name'));
        app.querySelector('#paper-name')?.focus();
        break;
      case 'paper':
        if (mobileNavigation) mobileMenu.open = false;
        if (state.publisherArticle) leavePublisherArticle();
        if (state.view === 'papers' && !state.reading && !state.publisherArticle) {
          selectPaperInPlace(t.getAttribute('data-name'));
        } else {
          state.view = 'papers';
          state.paper = t.getAttribute('data-name');
          if (state.reading) changeStory(null);
          state.settingsOpen = false;
          render();
        }
        break;
      case 'open':
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault(); changeStory(id); state.settingsOpen = false;
        render({ scrollReader: true }); break;
      case 'opensource':
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault(); changeStory(id, t.getAttribute('data-source')); state.settingsOpen = false;
        render({ scrollReader: true }); break;
      case 'publisherarticle':
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        var publisherArticleUrl = safeExternalUrl(t.getAttribute('data-url'));
        if (!publisherArticleUrl) break;
        state.publisherArticle = {
          name: t.getAttribute('data-name') || '', url: publisherArticleUrl,
          title: t.getAttribute('data-title') || '',
          published: t.getAttribute('data-published') || ''
        };
        state.view = 'papers'; state.paper = state.publisherArticle.name;
        state.reading = null; state.readingSource = null; state.settingsOpen = false;
        render({ focus: 'source-reader-title', scrollReader: true }); break;
      case 'closesourcearticle':
        if (t.tagName === 'A' && !followInApp(e)) return;
        state.publisherArticle = null; state.view = 'papers'; state.paper = t.getAttribute('data-name') || state.paper;
        render({ focus: 'paper-name' }); break;
      case 'back':
        changeStory(state.readingSource ? state.reading : null); render({ scrollReader: true }); break;
      case 'save':
        state.saved[id] = !state.saved[id]; persist(); render(); break;
      case 'toggleaa':
        state.aaOpen = !state.aaOpen; render(); break;
      case 'rpref':
        var key = t.getAttribute('data-key');
        var val = t.getAttribute('data-val');
        if (key && val) {
          state.readerPrefs[key] = val;
          persist();
          render();
        }
        break;
      case 'togglefocus':
        state.readerFocus = !state.readerFocus;
        state.aaOpen = false;
        render(); break;
      case 'togglelisten':
        playStoryNarration(byId[state.reading]);
        break;
      case 'voiceplay':
        playStoryNarration(byId[state.audioStoryId]);
        break;
      case 'readstory':
        playStoryNarration(byId[id]);
        break;
      case 'readpublisher':
        playPublisherNarration(t);
        break;
      case 'readdigest':
        startBrowserNarration({ key: 'digest', title: '60-second digest', parts: D.META.digest });
        break;
      case 'readbrowserstory':
        if (byId[id]) startBrowserNarration(storyNarration(byId[id]));
        break;
      case 'browservoice-toggle':
        toggleBrowserNarration();
        break;
      case 'closeaudio':
        stopSpeech();
        render();
        break;
      case 'voiceseek':
        if (voiceAudio && state.audioStoryId) {
          var delta = Number(id) || 0;
          var durLimit = state.audioDuration || voiceAudio.duration || 0;
          var nextPos = Math.max(0, Math.min(durLimit, (voiceAudio.currentTime || 0) + delta));
          try { voiceAudio.currentTime = nextPos; } catch (e) { /* ignore */ }
          state.audioTime = nextPos;
          syncSpeakingDom();
        }
        break;
      case 'voicepick':
        if (id && state.audioStoryId && byId[state.audioStoryId]) {
          state.readerPrefs.voice = id;
          persist();
          var resumeAt = state.audioTime;
          var keepPlaying = state.speaking;
          startSpeech(byId[state.audioStoryId], { voice: id, seekTo: resumeAt, autoplay: keepPlaying });
        }
        break;
      case 'speechrate':
        var rates = [1, 1.15, 1.25, 1.5, 0.9];
        state.speechRate = rates[(rates.indexOf(state.speechRate) + 1) % rates.length];
        state.readerPrefs.rate = state.speechRate;
        persist();
        applyPlaybackRate(state.speechRate);
        syncSpeakingDom();
        break;
      case 'highlight':
        var pidx = t.getAttribute('data-pidx');
        if (id && pidx !== null) {
          if (!state.highlights[id]) state.highlights[id] = {};
          state.highlights[id][pidx] = !state.highlights[id][pidx];
          persist();
          t.classList.toggle('hl-on', !!state.highlights[id][pidx]);
        }
        break;
      case 'covfilter':
        state.covFilter = id || 'all';
        render(); break;
      case 'copylink':
        var fullUrl = state.readingSource
          ? location.origin + location.pathname + sourceHref(id, state.readingSource)
          : location.origin + '/stories/' + encodeURIComponent(id) + '/';
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(fullUrl).catch(function () {});
        }
        state.copiedId = id;
        render();
        setTimeout(function () {
          if (state.copiedId === id) { state.copiedId = null; render(); }
        }, 1800);
        break;
      case 'togglesearch':
        state.searchOpen = !state.searchOpen;
        if (!state.searchOpen) state.query = '';
        render({ focus: state.searchOpen ? 'q' : null }); break;
      case 'clearsearch':
        state.query = ''; render({ focus: 'q' }); break;
      case 'settings':
        state.settingsOpen = true; render({ closeMobileMenu: !!mobileNavigation, focus: 'show-clock' }); break;
      case 'close':
        state.settingsOpen = false; render({ focus: 'settings-toggle' }); break;
      case 'addsrc':
        state.added[id] = !state.added[id]; persist();
        render({ focus: null });
        var b = app.querySelector('[data-act="addsrc"][data-id="' + id + '"]');
        if (b) b.focus();
        break;
    }
  });

  app.addEventListener('change', function (e) {
    var marketId = e.target.getAttribute('data-market');
    if (marketId && MARKETS.some(function (m) { return m.id === marketId; })) {
      state.headerPrefs.markets = MARKETS.filter(function (m) {
        return m.id === marketId ? e.target.checked : state.headerPrefs.markets.indexOf(m.id) !== -1;
      }).map(function (m) { return m.id; });
      persist(); render({ focus: e.target.id });
    } else if (e.target.id === 'show-clock') {
      state.headerPrefs.showClock = e.target.checked;
      persist(); render({ focus: 'show-clock' });
    }
  });

  function exploreMarketPointer(e) {
    var plot = e.target.closest('.market-plot');
    if (!plot || !state.marketOpen) return;
    var rect = plot.querySelector('svg').getBoundingClientRect();
    var count = displayedMarketPoints().length;
    var position = ((e.clientX - rect.left) / rect.width * 1000 - 110) / 866;
    setMarketHover(Math.round(position * (count - 1)));
  }
  app.addEventListener('pointermove', exploreMarketPointer);
  app.addEventListener('pointerdown', exploreMarketPointer);

  app.addEventListener('input', function (e) {
    if (e.target.id === 'paper-directory-q') {
      paperDirectoryQuery = e.target.value;
      paperDirectoryPage = 0;
      refreshPaperDirectory();
      return;
    }
    if (e.target.id === 'ws-discover-q') {
      state.discover.q = e.target.value.slice(0, 80); state.discover.page = 0;
      refreshDiscoverResults();
      return;
    }
    if (e.target.id === 'ws-company-search') {
      state.marketSearch = e.target.value.slice(0,120);
      showWorkspaceSearchResults();
      if (state.marketWorkspaceTab === 'news' && state.marketNewsFocus === 'all') refreshWorkspaceNews();
      return;
    }
    if (e.target.id === 'src-q') {
      state.srcQuery = e.target.value;
      var box = document.getElementById('src-list');
      if (box) box.innerHTML = sourceListHtml();
    } else if (e.target.id === 'q') {
      leavePublisherArticle();
      state.query = e.target.value;
      urlMode = 'replace';
      if (state.reading) changeStory(null);
      if (state.view === 'papers') state.view = 'briefing';
      render({ focus: 'q' });
    } else if (e.target.id === 'voice-scrub' && voiceAudio) {
      var seekVal = parseFloat(e.target.value);
      if (Number.isFinite(seekVal)) {
        try { voiceAudio.currentTime = seekVal; } catch (err) { /* ignore */ }
        state.audioTime = seekVal;
        syncSpeakingDom();
      }
    }
  });

  app.addEventListener('keydown', function (e) {
    if (e.target.id !== 'ws-company-search') return;
    if (e.key === 'Escape') { hideWorkspaceSearchResults(); return; }
    if (e.key === 'Enter') {
      e.preventDefault();
      var found = searchMarketCompanies(state.marketSearch, 5);
      if (found.length) {
        state.marketSelectedCompany = found[0].tv;
        state.marketWorkspaceTab = 'company';
        state.marketSearch = '';
      } else {
        var customHit = ensureCustomCompany(state.marketSearch);
        if (customHit) {
          state.marketSelectedCompany = customHit.tv;
          state.marketWorkspaceTab = 'company';
          state.marketSearch = '';
        } else {
          state.marketWorkspaceTab = 'news';
          state.marketNewsFocus = 'all';
        }
      }
      render();
    }
  });
  app.addEventListener('focusin', function (e) {
    if (e.target.id === 'ws-company-search') {
      loadCompanyDirectory();
      showWorkspaceSearchResults();
    }
  });
  app.addEventListener('click', function (e) {
    if (!e.target.closest('.ws-search-area')) hideWorkspaceSearchResults();
  });
  app.addEventListener('submit', function (e) { e.preventDefault(); });
  app.addEventListener('error', function (e) {
    var target = e.target;
    if (target && target.tagName === 'IMG') {
      if (target.classList.contains('paper-logo-image')) {
        target.hidden = true;
        return;
      }
      var sourcePhoto = target.closest('.source-reader-photo');
      if (sourcePhoto) {
        sourcePhoto.hidden = true;
        return;
      }
      var box = target.closest('.dashboard-image, .hero-figure, .reader-photo, .market-news-image, .paper-source-image');
      if (box && !box.querySelector('.broken-media-fallback')) {
        var fallback = document.createElement('span');
        fallback.className = 'broken-media-fallback';
        fallback.textContent = 'Image unavailable';
        box.classList.add('image-unavailable');
        target.hidden = true;
        box.appendChild(fallback);
      }
    }
  }, true);
  document.addEventListener('keydown', function (e) {
    var tag = e.target && e.target.tagName;
    var typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if (e.key === 'Tab' && (state.settingsOpen || state.marketOpen)) {
      var controls = state.marketOpen
        ? app.querySelectorAll('.market-dialog button, .market-dialog a[href], .market-dialog [tabindex="0"]')
        : app.querySelectorAll('.settings button, .settings input');
      var first = controls[0], last = controls[controls.length - 1];
      if (e.target.id === 'market-dialog') { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
      else if (e.shiftKey && e.target === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && e.target === last) { e.preventDefault(); first.focus(); }
    }
    if (state.marketOpen && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && e.target.closest('.market-plot')) {
      e.preventDefault();
      var hoverIndex = state.marketHover === null ? displayedMarketPoints().length - 1 : state.marketHover;
      setMarketHover(hoverIndex + (e.key === 'ArrowLeft' ? -1 : 1));
      return;
    }
    if (e.key === 'Escape') {
      var mobileMenu = app.querySelector('#mobile-menu');
      if (mobileMenu?.open) {
        if (state.utilityOpen) {
          var utility = state.utilityOpen;
          state.utilityOpen = null;
          render({ openMobileMenu: true, focus: 'menu-toggle-' + utility });
        } else {
          mobileMenu.open = false;
          app.querySelector('#mobile-menu-toggle')?.focus();
        }
        return;
      }
      if (closeExpandedMarketWidget()) return;
      if (state.marketOpen) { var marketId = state.marketOpen; state.marketOpen = null; render({ focus: 'market-card-' + marketId }); }
      else if (state.settingsOpen) { state.settingsOpen = false; render({ focus: 'settings-toggle' }); }
      else if (state.utilityOpen) { var menuId = state.utilityOpen; state.utilityOpen = null; render({ focus: 'menu-toggle-' + menuId }); }
      else if (state.aaOpen) { state.aaOpen = false; render(); }
      else if (state.readerFocus) { state.readerFocus = false; render(); }
      else if (state.searchOpen) { state.searchOpen = false; state.query = ''; render(); }
      else if (state.publisherArticle) { leavePublisherArticle(); state.view = 'papers'; render(); }
      else if (state.reading) { changeStory(null); render(); }
    } else if (!typing && state.reading && !state.settingsOpen && !state.marketOpen) {
      if (e.key === ' ' && (state.audioOpen || deviceNarration) && tag !== 'BUTTON' && tag !== 'A') {
        e.preventDefault();
        if (deviceNarration) toggleBrowserNarration();
        else playStoryNarration(byId[state.audioStoryId]);
      } else if (e.key === 'f' || e.key === 'F') {
        state.readerFocus = !state.readerFocus;
        state.aaOpen = false;
        render();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        var idx = CURRENT.findIndex(function (item) { return item.id === state.reading; });
        if (idx !== -1) {
          var nextIdx = e.key === 'ArrowLeft' ? idx - 1 : idx + 1;
          if (CURRENT[nextIdx]) {
            changeStory(CURRENT[nextIdx].id);
            render({ scrollReader: true });
          }
        }
      }
    }
  });

  document.getElementById('world-map-library')?.addEventListener('load', function () {
    if (state.view === 'trading') loadCompanyDirectory();
    mountWorldMap();
    mountPublisherMap();
    mountExchangeMap();
  });
  applyRoute(new URLSearchParams(location.search));
  urlMode = 'replace';
  render();
  loadMarketData();
  loadServerReaderCache();
  loadPublisherFeeds();
  setInterval(loadPublisherFeeds, 5 * 60 * 1000);
  setInterval(function() { if (state.view === 'trading' && state.marketWorkspaceTab === 'octal' && !state.reading && !state.publisherArticle) loadOctalNews(true); }, 5 * 60 * 1000);
  loadAudioManifest();
  setInterval(function () { updateClocks(); updateSessionCards(); }, 1000);
})();
