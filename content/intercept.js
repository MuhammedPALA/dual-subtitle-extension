// ── MAIN WORLD: fetch/XHR interceptor ──
// Bu script sayfanın kendi bağlamında çalışır (MAIN world).
// Sayfanın fetch/XHR çağrılarını dinler, altyazı içeriklerini yakalar,
// window.postMessage ile content script'e (ISOLATED world) iletir.
//
// Optimizasyon: override'lar sayfa yüklendikten 30 saniye sonra
// otomatik olarak orijinal fetch/XHR'ye geri döner.

(function() {
  'use strict';

  const MAX_SIZE        = 2 * 1024 * 1024; // 2MB üzeri dosyaları atla
  const MIN_SIZE        = 20;
  const SENT_URLS       = new Set();
  const CAPTURE_MS      = 30_000;
  let   interceptActive = true;

  // URL'ye bakarak hızlı altyazı URL tespiti (içerik okumadan önce)
  function isSubtitleUrl(url) {
    const ul = url.toLowerCase();
    return ul.includes('timedtext') ||        // YouTube timedtext API
           ul.includes('.srt') || ul.includes('.vtt') ||
           ul.includes('subtitle') || ul.includes('caption') ||
           ul.includes('sub?') || ul.includes('track?') ||
           ul.includes('altyazi') || ul.includes('webvtt') ||
           ul.includes('transcript') || ul.includes('closedcaption') ||
           ul.includes('texttracks') || ul.includes('/cc/');
  }

  // İçeriğe bakarak altyazı kontrolü
  function isSubtitleContent(text) {
    if (!text || text.length < MIN_SIZE || text.length > MAX_SIZE) return false;
    const t = text.trimStart();
    if (t.startsWith('WEBVTT')) return true;
    if (/^\d+\s*[\r\n]+\d{1,2}:\d{2}:\d{2}[.,]\d{3}\s*-->/.test(t)) return true;
    if (/\d{1,2}:\d{2}:\d{2}[.,]\d{3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[.,]\d{3}/.test(t)) return true;
    if (/\d{1,2}:\d{2}[.,]\d{3}\s*-->\s*\d{1,2}:\d{2}[.,]\d{3}/.test(t)) return true;
    // DÜZELTME: String.includes() ile O(n) güvenli kontrol (regex backtracking yok)
    if (t.includes('"wireMagic"')) return true;
    if (t.includes('"tStartMs"') && t.includes('"segs"')) return true;
    return false;
  }

  function detectFormat(text) {
    const t = text.trimStart();
    if (t.startsWith('WEBVTT')) return 'vtt';
    if (/\d{1,2}:\d{2}:\d{2}[.,]\d{3}\s*-->/.test(t)) return 'vtt';
    if (/\d{1,2}:\d{2}[.,]\d{3}\s*-->/.test(t)) return 'vtt';
    if (t.includes('"wireMagic"') || (t.includes('"tStartMs"') && t.includes('"segs"'))) return 'json3';
    return 'srt';
  }

  function sendToContentScript(url, content) {
    const key = url + '|' + content.length;
    if (SENT_URLS.has(key)) return;
    SENT_URLS.add(key);
    window.postMessage({
      action: 'subtitleIntercepted',
      url: typeof url === 'string' ? url : String(url),
      content,
      format: detectFormat(content)
    }, '*');
  }

  // ── Orijinal referansları sakla ──
  const originalFetch = window.fetch;
  const origOpen      = XMLHttpRequest.prototype.open;
  const origSend      = XMLHttpRequest.prototype.send;

  // ── fetch override ──
  window.fetch = async function(...args) {
    const response = await originalFetch.apply(this, args);

    if (interceptActive) {
      try {
        const url = (typeof args[0] === 'string')
          ? args[0]
          : (args[0]?.url || args[0]?.href || '');

        const cl  = parseInt(response.headers?.get('content-length') || '0');
        const big = cl > MAX_SIZE;

        if (!big) {
          // Altyazı URL'si kesinse hepsini kontrol et; değilse küçük yanıtları tara
          const worthChecking = isSubtitleUrl(url) || cl < 512 * 1024;
          if (worthChecking) {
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
    }

    return response;
  };

  // ── XHR override ──
  XMLHttpRequest.prototype.open = function(method, url, ...rest) {
    this._subUrl = url;
    return origOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function(...args) {
    if (interceptActive) {
      this.addEventListener('load', function() {
        try {
          const url  = (this._subUrl || '').toString();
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

  // ── 30 sn sonra devre dışı ──
  setTimeout(() => {
    interceptActive = false;
    window.fetch = originalFetch;
    console.log('%c⏹ AltyazıEklentisi intercept devre dışı (30 sn)', 'color:#aaa;font-size:11px;');
  }, CAPTURE_MS);

  console.log('%c🔍 AltyazıEklentisi intercept aktif (MAIN world, 30 sn)', 'color:#ff88ff;font-size:12px;');
})();
