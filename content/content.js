let subtitlesLang1 = [];
let subtitlesLang2 = [];
let overlayLang1   = null;
let overlayLang2   = null;

// ----- Yardımcı: HTML entity decode -----
function decodeEntities(str) {
  if (!str) return '';
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&apos;/g, "'");
}

// ----- parseTime (SRT ve VTT) -----
// DÜZELTME: replace('.', ',') → replace(/\./g, ',') — global flag eklendi
function parseTime(timeStr) {
  try {
    const clean = timeStr.trim().replace(/\./g, ','); // global replace
    const parts = clean.split(':');
    let h = 0, m, rest;
    if (parts.length === 3)      { [h, m, rest] = parts; }
    else if (parts.length === 2) { [m, rest] = parts; }
    else return null;
    const [sec, ms] = rest.split(',');
    const result = parseInt(h)*3600 + parseInt(m)*60 + parseInt(sec) + parseInt(ms||0)/1000;
    return isNaN(result) ? null : result;
  } catch(e) { return null; }
}

// mm:ss,mmm veya mm:ss.mmm formatı için yardımcı
// DÜZELTME: global replace burada da uygulandı
function parseTimeFlexible(timeStr) {
  const direct = parseTime(timeStr);
  if (direct !== null) return direct;
  try {
    const t = timeStr.trim().replace(/\./g, ','); // global replace
    const parts = t.split(':');
    if (parts.length !== 2) return null;
    const [m, rest] = parts;
    const [sec, ms] = rest.split(',');
    const result = parseInt(m) * 60 + parseInt(sec) + parseInt(ms || 0) / 1000;
    return isNaN(result) ? null : result;
  } catch (e) {
    return null;
  }
}

// ----- SRT parser -----
function parseSRT(text) {
  const subs = [];
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.trim().split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split('\n').map(l => l.trim()).filter(l => l);
    if (lines.length < 2) continue;
    const timeLine = lines.find(l => l.includes('-->'));
    if (!timeLine) continue;
    const parts = timeLine.split('-->');
    if (parts.length < 2) continue;
    const start = parseTime(parts[0].trim());
    const end   = parseTime(parts[1].trim().split(/\s/)[0]);
    const textLines = lines.slice(lines.indexOf(timeLine) + 1);
    const textContent = decodeEntities(
      textLines.join('\n').replace(/<[^>]*>/g, '').trim()
    );
    if (textContent && start !== null && end !== null) {
      subs.push({ start, end, text: textContent });
    }
  }
  return subs;
}

// ----- VTT parser -----
function parseVTT(text) {
  const subs = [];
  const normalized = text.replace(/\uFEFF/g, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n{2,}/).filter(b => {
    const t = b.trim();
    return t && !t.startsWith('WEBVTT') && !t.startsWith('NOTE') && !t.startsWith('STYLE');
  });

  for (const block of blocks) {
    const lines = block.split('\n').map(l => l.trim()).filter(l => l);
    if (lines.length < 2) continue;
    const timeIdx = lines.findIndex(l => l.includes('-->'));
    if (timeIdx === -1) continue;
    const tParts = lines[timeIdx].split('-->');
    if (tParts.length < 2) continue;
    const start = parseTime(tParts[0].trim());
    const end   = parseTime(tParts[1].trim().split(/\s/)[0]);
    const textContent = decodeEntities(
      lines.slice(timeIdx + 1).join('\n').replace(/<[^>]+>/g, '').trim()
    );
    if (textContent && start !== null && end !== null) {
      subs.push({ start, end, text: textContent });
    }
  }
  return subs;
}

// Cue-only VTT parça parser'ı (WEBVTT header olmayan kısa parçalar)
function parseCueOnly(text) {
  const subs = [];
  const normalized = text.replace(/\uFEFF/g, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    const timeIdx = lines.findIndex(l => l.includes('-->'));
    if (timeIdx === -1) continue;
    const tParts = lines[timeIdx].split('-->');
    if (tParts.length < 2) continue;
    const start = parseTimeFlexible(tParts[0].trim());
    const end = parseTimeFlexible(tParts[1].trim().split(/\s/)[0]);
    const textContent = decodeEntities(
      lines.slice(timeIdx + 1).join('\n').replace(/<[^>]+>/g, '').trim()
    );
    if (textContent && start !== null && end !== null) {
      subs.push({ start, end, text: textContent });
    }
  }
  return subs;
}

// TTML / DFXP parser
function parseTTML(text) {
  const subs = [];
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const re = /<p\b[^>]*\bbegin=["']([^"']+)["'][^>]*\bend=["']([^"']+)["'][^>]*>([\s\S]*?)<\/p>/gi;
  let m;
  while ((m = re.exec(normalized)) !== null) {
    const start = parseTimeFlexible(m[1].trim());
    const end = parseTimeFlexible(m[2].trim());
    const textContent = decodeEntities(
      (m[3] || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').trim()
    );
    if (textContent && start !== null && end !== null) {
      subs.push({ start, end, text: textContent });
    }
  }
  return subs;
}

function toSecondsAny(v) {
  if (v == null) return null;
  if (typeof v === 'number') return isNaN(v) ? null : v;
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (!t) return null;
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
  return parseTimeFlexible(t);
}

// JSON altyazı parser'ı (yaygın alan adlarını tarar)
// DÜZELTME: walk() fonksiyonu artık ziyaret edilen node'ları takip ediyor
// (eskiden recursive walk + Object.values birlikte duplicate cue üretiyordu)
function parseJSONSubtitles(text) {
  try {
    const obj = JSON.parse(text);
    const cues = [];
    const visited = new WeakSet();

    function walk(node) {
      if (!node || typeof node !== 'object') return;
      if (visited.has(node)) return;
      visited.add(node);

      if (Array.isArray(node)) {
        node.forEach(walk);
        return;
      }

      const start =
        toSecondsAny(node.start) ??
        toSecondsAny(node.startTime) ??
        toSecondsAny(node.from) ??
        toSecondsAny(node.begin) ??
        toSecondsAny(node.startMs != null ? node.startMs / 1000 : null) ??
        toSecondsAny(node.start_ms != null ? node.start_ms / 1000 : null);
      const end =
        toSecondsAny(node.end) ??
        toSecondsAny(node.endTime) ??
        toSecondsAny(node.to) ??
        toSecondsAny(node.stop) ??
        toSecondsAny(node.endMs != null ? node.endMs / 1000 : null) ??
        toSecondsAny(node.end_ms != null ? node.end_ms / 1000 : null);
      const textVal =
        node.text ??
        node.content ??
        node.caption ??
        node.value ??
        node.line ??
        node.subtitle;

      if (start !== null && end !== null && typeof textVal === 'string' && textVal.trim()) {
        cues.push({
          start,
          end,
          text: decodeEntities(textVal.replace(/<[^>]+>/g, '').trim())
        });
      }

      // Sadece object değer olan child'ları gez
      for (const val of Object.values(node)) {
        if (val && typeof val === 'object') walk(val);
      }
    }

    walk(obj);
    return cues;
  } catch (e) {
    return [];
  }
}

// YouTube JSON3 (timedtext API) parser'ı
function parseYouTubeJSON3(text) {
  try {
    const obj = JSON.parse(text);
    if (!obj.wireMagic && !obj.events) return [];
    const events = obj.events || [];
    const cues = [];
    for (const ev of events) {
      if (!ev.segs || !Array.isArray(ev.segs)) continue;
      const startMs = ev.tStartMs ?? ev.tOffsetMs ?? 0;
      const durMs   = ev.dDurationMs ?? 0;
      if (durMs <= 0) continue;
      const startSec = startMs / 1000;
      const endSec   = (startMs + durMs) / 1000;
      const rawText = ev.segs.map(s => s.utf8 || '').join('').replace(/\n/g, ' ').trim();
      if (!rawText) continue;
      const decodedText = decodeEntities(rawText.replace(/<[^>]+>/g, '').trim());
      if (!decodedText) continue;
      cues.push({ start: startSec, end: endSec, text: decodedText });
    }
    return cues;
  } catch (e) {
    return [];
  }
}

// ASS/SSA Dialogue satırları
function parseASS(text) {
  const subs = [];
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  const headRe = /^Dialogue:\s*\d+,(\d+:\d{2}:\d{2}[.,]\d+),(\d+:\d{2}:\d{2}[.,]\d+),/;
  for (const raw of lines) {
    const line = raw.trim();
    const m = line.match(headRe);
    if (!m) continue;
    const start = parseTimeFlexible(m[1]);
    const end = parseTimeFlexible(m[2]);
    const afterTimes = line.slice(m[0].length);
    const textContent = decodeEntities(
      afterTimes.replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n').replace(/\\n/g, '\n').trim()
    );
    if (textContent && start !== null && end !== null) {
      subs.push({ start, end, text: textContent });
    }
  }
  return subs;
}

// Satır tarama: bozuk VTT/SRT için son çare
function parseLineScan(text) {
  const subs = [];
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  const cueRe = /^(\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}|\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}|\d{1,2}:\d{2}[.,]\d{1,3})/;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const m = line.match(cueRe);
    if (!m) continue;
    const start = parseTimeFlexible(m[1]);
    const end = parseTimeFlexible(m[2]);
    const textLines = [];
    for (let j = i + 1; j < lines.length; j++) {
      const L = lines[j].trim();
      if (!L) break;
      if (cueRe.test(L)) break;
      textLines.push(L);
    }
    const textContent = decodeEntities(textLines.join('\n').replace(/<[^>]+>/g, '').trim());
    if (textContent && start !== null && end !== null) {
      subs.push({ start, end, text: textContent });
    }
  }
  return subs;
}

// ----- State sıfırla -----
function resetState() {
  subtitlesLang1 = [];
  subtitlesLang2 = [];
  document.querySelectorAll('#alt-eklenti-wrapper').forEach((w) => {
    if (w.children[0]) w.children[0].style.display = 'none';
    if (w.children[1]) w.children[1].style.display = 'none';
  });
  console.log('[AltyazıEklentisi] State sıfırlandı');
}

// ----- RTL dil desteği -----
const RTL_LANGS = new Set(['AR','FA','HE','UR','PS','SD','YI','DV']);

function setOverlayDir(el, langCode) {
  if (!el) return;
  const dir = RTL_LANGS.has((langCode || '').toUpperCase()) ? 'rtl' : 'ltr';
  el.style.direction = dir;
  el.style.textAlign = 'center';
  el.style.unicodeBidi = 'embed';
}

// ----- Overlay oluştur -----
function buildOverlays() {
  const wrapper = document.createElement('div');
  wrapper.id = 'alt-eklenti-wrapper';
  wrapper.style.cssText = `
    position: absolute; bottom: 8%; left: 50%; transform: translateX(-50%);
    display: flex; flex-direction: column; align-items: center; gap: 6px;
    pointer-events: none; z-index: 2147483647; width: 90%; max-width: 860px;
  `;

  const base = `
    background: rgba(0,0,0,0.82); padding: 6px 22px;
    border-radius: 8px; text-align: center; white-space: pre-line;
    font-family: Arial, sans-serif; font-size: 25px;
    text-shadow: 2px 2px 5px rgba(0,0,0,1); line-height: 1.4;
    display: none; max-width: 100%;
  `;

  overlayLang1 = document.createElement('div');
  overlayLang1.style.cssText = base + 'color: #ffffff;';

  overlayLang2 = document.createElement('div');
  overlayLang2.style.cssText = base + 'color: #ffcc00;';

  wrapper.appendChild(overlayLang1);
  wrapper.appendChild(overlayLang2);
  return wrapper;
}

// ----- Video'ya enjekte et -----
function injectIntoVideo(video) {
  if (video.dataset.subInjected) return;
  video.dataset.subInjected = 'true';

  const parent = video.parentElement;
  if (!parent) return;

  if (getComputedStyle(parent).position === 'static') {
    parent.style.position = 'relative';
  }

  const old = parent.querySelector('#alt-eklenti-wrapper');
  if (old) old.remove();

  parent.appendChild(buildOverlays());
  video.addEventListener('timeupdate', onTimeUpdate);

  console.log('[AltyazıEklentisi] Video enjekte edildi');
}

// DÜZELTME: O(n) Array.find → ikili arama (binary search) ile O(log n)
// Büyük altyazı listelerinde timeupdate (4Hz) çok daha az CPU harcayacak
function findActiveSub(subs, currentTime) {
  if (!subs.length) return null;
  let lo = 0, hi = subs.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = subs[mid];
    if (currentTime < s.start) { hi = mid - 1; }
    else if (currentTime >= s.end + 0.1) { lo = mid + 1; }
    else { return s; } // currentTime >= s.start && currentTime < s.end + 0.1
  }
  return null;
}

function onTimeUpdate(ev) {
  const video = ev.target;
  if (!video || video.tagName !== 'VIDEO') return;
  const wrapper = video.parentElement && video.parentElement.querySelector('#alt-eklenti-wrapper');
  if (!wrapper || wrapper.children.length < 2) return;
  const o1 = wrapper.children[0];
  const o2 = wrapper.children[1];
  const t = video.currentTime;

  const sub1 = findActiveSub(subtitlesLang1, t);
  if (sub1) { o1.textContent = sub1.text; o1.style.display = 'block'; }
  else { o1.style.display = 'none'; }

  const sub2 = findActiveSub(subtitlesLang2, t);
  if (sub2) { o2.textContent = sub2.text; o2.style.display = 'block'; }
  else { o2.style.display = 'none'; }
}

// ----- Video'ları izle (MutationObserver) -----
function observeVideos() {
  document.querySelectorAll('video').forEach(injectIntoVideo);
  new MutationObserver(() => {
    document.querySelectorAll('video:not([data-sub-injected])').forEach(injectIntoVideo);
  }).observe(document.body, { childList: true, subtree: true });
}

// ----- Mesajları dinle -----
window.addEventListener('message', (event) => {
  if (!event.data || !event.data.action) return;
  // Güvenlik: sadece kendi sayfamızdan gelen mesajları işle
  if (event.source !== window) return;

  const { action, content, format, slot } = event.data;

  if (action === 'applySubtitle') {
    let parsed = [];

    if (format === 'json3') {
      parsed = parseYouTubeJSON3(content);
      if (parsed.length === 0) parsed = parseJSONSubtitles(content);
    } else if (format === 'vtt') {
      parsed = parseVTT(content);
      if (parsed.length === 0) parsed = parseSRT(content);
    } else {
      parsed = parseSRT(content);
      if (parsed.length === 0) parsed = parseVTT(content);
    }

    // Kalan fallback'ler
    if (parsed.length === 0) parsed = parseCueOnly(content);
    if (parsed.length === 0 && /<tt[\s>]|<p\b[^>]*\bbegin=|<\/p>/i.test(content || '')) {
      parsed = parseTTML(content);
    }
    if (parsed.length === 0 && /"wireMagic"\s*:/.test(content || '')) {
      parsed = parseYouTubeJSON3(content);
    }
    if (parsed.length === 0 && /"tStartMs"\s*:/.test(content || '') && /"segs"\s*:/.test(content || '')) {
      parsed = parseYouTubeJSON3(content);
    }
    if (parsed.length === 0 && /^[\s\n\r]*[\[{]/.test((content || '').trimStart())) {
      parsed = parseJSONSubtitles(content);
    }
    if (parsed.length === 0 && /^\s*Dialogue\s*:/im.test(content || '')) {
      parsed = parseASS(content);
    }
    if (parsed.length === 0) parsed = parseLineScan(content);

    // Altyazıları zaman sırasına göre sırala (binary search için şart)
    parsed.sort((a, b) => a.start - b.start);

    if (slot === 'lang1') {
      subtitlesLang1 = parsed;
      if (overlayLang1) setOverlayDir(overlayLang1, event.data.langCode || '');
    } else if (slot === 'lang2') {
      subtitlesLang2 = parsed;
      if (overlayLang2) setOverlayDir(overlayLang2, event.data.langCode || '');
    }
    console.log(`[AltyazıEklentisi] ${slot} yüklendi: ${parsed.length} satır (format: ${format})`);

    if (parsed.length === 0) {
      console.warn('[AltyazıEklentisi] UYARI: 0 satır parse edildi! İçeriğin ilk 200 karakteri:',
        (content || '').slice(0, 200));
    }
  }

  if (action === 'clearSubtitles') {
    resetState();
  }

  // intercept.js (MAIN world) → content.js (ISOLATED) → background.js
  if (action === 'subtitleIntercepted') {
    try {
      chrome.runtime.sendMessage({
        action: 'subtitleIntercepted',
        url: event.data.url,
        content: event.data.content,
        format: event.data.format
      });
      console.log('[AltyazıEklentisi] Intercept → background:', event.data.url?.slice(0, 60));
    } catch(e) {
      console.warn('[AltyazıEklentisi] Intercept iletim hatası:', e.message);
    }
  }
});

// ----- SPA desteği -----
let lastUrl = location.href;
let spaIntervalId = null; // DÜZELTME: interval ID saklanıyor (gelecekte temizlenebilir)

window.addEventListener('popstate', () => {
  if (location.href !== lastUrl) {
    lastUrl = location.href;
    resetState();
    console.log('[AltyazıEklentisi] popstate: URL değişti');
  }
});

// Periyodik URL izleme (bazı SPAlar popstate kullanmaz)
spaIntervalId = setInterval(() => {
  if (location.href !== lastUrl) {
    lastUrl = location.href;
    resetState();
    setTimeout(() => {
      document.querySelectorAll('video:not([data-sub-injected])').forEach(injectIntoVideo);
    }, 600);
  }
}, 1500);

observeVideos();
console.log('%c✅ AltyazıEklentisi content script aktif!', 'color:#00ff88;font-size:14px;');