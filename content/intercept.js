// ── MAIN WORLD: fetch/XHR interceptor & YouTube Meta Scanner ──
// Sayfa yüklendiğinde ve kullanıcı etkileşiminde 20 saniyelik akıllı dinleme penceresi açar.
// Ayrıca YouTube meta verilerinden tüm altyazı dillerini güvenle yakalar.

(function() {
  'use strict';

  const MAX_SIZE  = 2 * 1024 * 1024; // 2MB üzeri büyük medya/video dosyalarını atla
  const MIN_SIZE  = 20;
  const SENT_URLS = new Set();

  let interceptUntil = Date.now() + 20_000; // İlk yüklemede 20 sn aktif

  let defaultLang1 = 'EN';
  let defaultLang2 = 'TR';

  function getSavedDefaultLangs() {
    try {
      const stored = localStorage.getItem('__dual_sub_saved_langs');
      if (stored) {
        const obj = JSON.parse(stored);
        if (obj.lang1) defaultLang1 = obj.lang1.toUpperCase();
        if (obj.lang2) defaultLang2 = obj.lang2.toUpperCase();
      }
    } catch(e) {}
  }
  getSavedDefaultLangs();

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data) return;
    if (event.data.action === 'setDefaultLangs') {
      defaultLang1 = (event.data.lang1 || 'EN').toUpperCase();
      defaultLang2 = (event.data.lang2 || 'TR').toUpperCase();
      try {
        localStorage.setItem('__dual_sub_saved_langs', JSON.stringify({ lang1: defaultLang1, lang2: defaultLang2 }));
      } catch(e) {}
      scanYouTubeCaptions();
    }
  });

  // ── YouTube Altyazı Meta Veri Taraması ──
  async function fetchTrackContent(url, langCode, labelName) {
    try {
      let fetchUrl = url;
      if (!fetchUrl.includes('fmt=')) {
        fetchUrl += (fetchUrl.includes('?') ? '&' : '?') + 'fmt=json3';
      }
      const res = await originalFetch(fetchUrl);
      if (res.ok) {
        const text = await res.text();
        if (isSubtitleContent(text)) {
          window.postMessage({
            action: 'subtitleIntercepted',
            url: fetchUrl,
            content: text,
            format: detectFormat(text),
            langCode: langCode,
            labelName: labelName
          }, '*');
          console.log('[AltyazıEklentisi:intercept] YouTube altyazı çekildi:', langCode, labelName);
        }
      }
    } catch(e) {
      console.warn('[AltyazıEklentisi:intercept] YouTube altyazı fetch hatası:', e.message);
    }
  }

  function getYouTubeCaptionTracks() {
    try {
      const player = document.querySelector('#movie_player');
      const pr = (typeof player?.getPlayerResponse === 'function' ? player.getPlayerResponse() : null) ||
                 window.ytInitialPlayerResponse ||
                 window.ytplayer?.config?.args?.raw_player_response ||
                 (document.querySelector('ytd-watch-flexy')?.playerData);
      
      const tracks = pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      if (Array.isArray(tracks) && tracks.length > 0) return tracks;
    } catch(e) {}
    return null;
  }

  let lastTriggeredUrl = '';
  let lastTriggeredTime = 0;

  // ── YouTube Player setOption API ile PoToken Korumalı Altyazı Tetikleme (Korumalı ve Güvenli) ──
  function triggerYouTubePlayerCaptions() {
    const now = Date.now();
    if (now - lastTriggeredTime < 3000) return; // En az 3 saniye ara ile çalışır
    const currentUrl = location.href;
    if (lastTriggeredUrl === currentUrl && (now - lastTriggeredTime < 15000)) return;

    try {
      const player = document.getElementById('movie_player') || document.querySelector('#movie_player');
      if (!player) return;

      if (typeof player.loadModule === 'function') {
        try { player.loadModule('captions'); } catch(e) {}
      }

      if (typeof player.getOption !== 'function') return;

      const tracklist = player.getOption('captions', 'tracklist') || [];
      if (!tracklist.length) return;

      lastTriggeredUrl = currentUrl;
      lastTriggeredTime = now;
      getSavedDefaultLangs();

      const targets = [...new Set([defaultLang1, defaultLang2])].filter(Boolean);
      for (const tLang of targets) {
        const clean = tLang.toLowerCase();
        let match = tracklist.find(t => {
          const c = (t.languageCode || t.vssId || '').toLowerCase();
          return c === clean || c.startsWith(clean + '-') || c.startsWith(clean + '_');
        });

        if (match) {
          if (typeof player.setOption === 'function') {
            player.setOption('captions', 'track', match);
            console.log('[AltyazıEklentisi:intercept] YouTube Player altyazı aktif edildi:', clean);
            break;
          }
        } else if (tracklist.length > 0) {
          const baseTrack = tracklist[0];
          if (typeof player.setOption === 'function') {
            player.setOption('captions', 'track', {
              languageCode: baseTrack.languageCode,
              translationLanguage: { languageCode: clean }
            });
            console.log('[AltyazıEklentisi:intercept] YouTube Player otomatik çeviri aktif edildi:', clean);
            break;
          }
        }
      }
    } catch(e) {}
  }

  function scanYouTubeCaptions() {
    getSavedDefaultLangs();
    triggerYouTubePlayerCaptions();

    const tracks = getYouTubeCaptionTracks();
    if (!tracks || tracks.length === 0) return;

    // 1) Mevcut tüm dilleri arka planda tara
    tracks.forEach(track => {
      if (track && track.baseUrl) {
        const url = track.baseUrl;
        const langCode = track.languageCode || (track.vssId ? track.vssId.replace(/^\./, '').replace(/^a\./, '') : '');
        const labelName = track.name?.simpleText || track.name?.runs?.[0]?.text || '';
        if (!SENT_URLS.has(url)) {
          SENT_URLS.add(url);
          fetchTrackContent(url, langCode, labelName);
        }
      }
    });

    // 2) Kayıtlı varsayılan dilleri linke ekleyip anında çek
    const primaryUrl = tracks[0].baseUrl;
    if (primaryUrl) {
      const targetLangs = [...new Set([defaultLang1, defaultLang2])];
      targetLangs.forEach(tLang => {
        const cleanCode = tLang.toLowerCase();
        const existingTrack = tracks.find(t => {
          const tc = (t.languageCode || t.vssId || '').toLowerCase();
          return tc === cleanCode || tc.startsWith(cleanCode + '-') || tc.startsWith(cleanCode + '_');
        });

        let fetchUrl = existingTrack ? existingTrack.baseUrl : primaryUrl.replace(/&tlang=[^&]+/, '').replace(/&lang=[^&]+/, '') + `&tlang=${cleanCode}&fmt=json3`;
        if (!fetchUrl.includes('fmt=')) {
          fetchUrl += (fetchUrl.includes('?') ? '&' : '?') + 'fmt=json3';
        }

        if (!SENT_URLS.has(fetchUrl)) {
          SENT_URLS.add(fetchUrl);
          fetchTrackContent(fetchUrl, tLang.toUpperCase(), `${tLang.toUpperCase()} (Otomatik)`);
        }
      });

      if (!SENT_URLS.has('preFetch_' + primaryUrl)) {
        SENT_URLS.add('preFetch_' + primaryUrl);
        window.postMessage({
          action: 'triggerPreFetchDefaults',
          baseUrl: primaryUrl
        }, '*');
      }
    }
  }

  // İlk yüklemede tek seferlik güvenli taramalar
  setTimeout(scanYouTubeCaptions, 600);
  setTimeout(scanYouTubeCaptions, 1800);
  setTimeout(scanYouTubeCaptions, 3500);

  window.addEventListener('yt-navigate-finish', () => {
    SENT_URLS.clear();
    lastTriggeredUrl = '';
    setTimeout(scanYouTubeCaptions, 500);
    setTimeout(scanYouTubeCaptions, 1500);
  });

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data) return;
    if (event.data.action === 'activateInterceptWindow') {
      const dur = event.data.durationMs || 20_000;
      interceptUntil = Date.now() + dur;
      scanYouTubeCaptions();
      console.log('[AltyazıEklentisi:intercept] 20 sn dinleme penceresi aktifleşti');
    }
  });

  function isListeningActive() {
    return Date.now() < interceptUntil;
  }

  function isSubtitleUrl(url) {
    const ul = (url || '').toLowerCase();
    return ul.includes('timedtext') ||
           ul.includes('.srt') || ul.includes('.vtt') ||
           ul.includes('subtitle') || ul.includes('caption') ||
           ul.includes('sub?') || ul.includes('track?') ||
           ul.includes('altyazi') || ul.includes('webvtt') ||
           ul.includes('transcript') || ul.includes('closedcaption') ||
           ul.includes('texttracks') || ul.includes('/cc/') ||
           ul.includes('/sub/') || ul.includes('/subs/') || ul.includes('lang=');
  }

  function isSubtitleContent(text) {
    if (!text || text.length < MIN_SIZE || text.length > MAX_SIZE) return false;
    const t = text.trimStart();
    if (t.startsWith('WEBVTT')) return true;
    if (/^\d+\s*[\r\n]+\d{1,2}:\d{2}:\d{2}[.,]\d{3}\s*-->/.test(t)) return true;
    if (/\d{1,2}:\d{2}:\d{2}[.,]\d{3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[.,]\d{3}/.test(t)) return true;
    if (/\d{1,2}:\d{2}[.,]\d{3}\s*-->\s*\d{1,2}:\d{2}[.,]\d{3}/.test(t)) return true;
    if (t.includes('"wireMagic"')) return true;
    if (t.includes('"tStartMs"') && t.includes('"segs"')) return true;
    if (/<transcript\b|<timedtext\b|<text\b[^>]*\bstart=/i.test(t)) return true; // YouTube XML
    if (/<tt[\s>]|<p\b[^>]*\bbegin=|<\/p>/i.test(t)) return true;
    if (/^\s*Dialogue\s*:/im.test(t)) return true;
    if (/^[\s\n\r]*[\[{]/.test(t) && /"(start|startTime|startMs|begin|from)"\s*:/.test(t)) return true;
    return false;
  }

  function detectFormat(text) {
    const t = text.trimStart();
    if (t.startsWith('WEBVTT')) return 'vtt';
    if (/\d{1,2}:\d{2}:\d{2}[.,]\d{3}\s*-->/.test(t)) return 'vtt';
    if (/\d{1,2}:\d{2}[.,]\d{3}\s*-->/.test(t)) return 'vtt';
    if (t.includes('"wireMagic"') || (t.includes('"tStartMs"') && t.includes('"segs"'))) return 'json3';
    if (/<transcript\b|<timedtext\b|<text\b[^>]*\bstart=/i.test(t)) return 'xml';
    if (/<tt[\s>]|<p\b[^>]*\bbegin=|<\/p>/i.test(t)) return 'ttml';
    return 'srt';
  }

  function sendToContentScript(url, content) {
    const key = url + '|' + (content ? content.length : 0);
    if (SENT_URLS.has(key)) return;
    SENT_URLS.add(key);
    window.postMessage({
      action: 'subtitleIntercepted',
      url: typeof url === 'string' ? url : String(url),
      content,
      format: detectFormat(content)
    }, '*');
  }

  const originalFetch = window.fetch;
  const origOpen      = XMLHttpRequest.prototype.open;
  const origSend      = XMLHttpRequest.prototype.send;

  window.fetch = async function(...args) {
    const response = await originalFetch.apply(this, args);

    try {
      const url = (typeof args[0] === 'string')
        ? args[0]
        : (args[0]?.url || args[0]?.href || '');

      if (isListeningActive() || isSubtitleUrl(url)) {
        const cl = parseInt(response.headers?.get('content-length') || '0');

        if (cl <= MAX_SIZE) {
          const clone = response.clone();
          clone.text().then(text => {
            if (isSubtitleContent(text)) {
              console.log('[AltyazıEklentisi:intercept] fetch:', url.slice(0, 80));
              sendToContentScript(url, text);
            }
          }).catch(() => {});
        }
      }
    } catch(e) {}

    return response;
  };

  XMLHttpRequest.prototype.open = function(method, url, ...rest) {
    this._subUrl = url;
    return origOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function(...args) {
    const url = (this._subUrl || '').toString();
    if (isListeningActive() || isSubtitleUrl(url)) {
      this.addEventListener('load', function() {
        try {
          const text = this.responseText || '';
          if (isSubtitleContent(text)) {
            console.log('[AltyazıEklentisi:intercept] XHR:', url.slice(0, 80));
            sendToContentScript(url, text);
          }
        } catch(e) {}
      });
    }
    return origSend.apply(this, args);
  };

  console.log('%c🔍 AltyazıEklentisi intercept aktif', 'color:#ff88ff;font-size:12px;');
})();
