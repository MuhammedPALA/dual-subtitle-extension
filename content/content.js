let subtitlesLang1 = [];
let subtitlesLang2 = [];
let overlayLang1   = null;
let overlayLang2   = null;

const ISO3TO2_MAP = {
  TUR:'TR', ENG:'EN', SPA:'ES', FRA:'FR', FRE:'FR', DEU:'DE', GER:'DE',
  ITA:'IT', POR:'PT', RUS:'RU', ARA:'AR', JPN:'JA', KOR:'KO', ZHO:'ZH',
  CHI:'ZH', CMN:'ZH', YUE:'ZH', HIN:'HI', BEN:'BN', POL:'PL', NLD:'NL',
  DUT:'NL', IND:'ID', VIE:'VI', FAS:'FA', PER:'FA', UKR:'UK', SWE:'SV',
  NOR:'NO', DAN:'DA', FIN:'FI', ELL:'EL', GRE:'EL', RON:'RO', RUM:'RO',
  CES:'CS', CZE:'CS', HUN:'HU', BUL:'BG', SRP:'SR', SRB:'SR', HEB:'HE'
};

let currentSavedLang1 = 'EN';
let currentSavedLang2 = 'TR';

try {
  chrome.storage.local.get(['defaultLang1', 'defaultLang2'], (res) => {
    currentSavedLang1 = (res.defaultLang1 || 'EN').toUpperCase();
    currentSavedLang2 = (res.defaultLang2 || 'TR').toUpperCase();
    window.postMessage({
      action: 'setDefaultLangs',
      lang1: currentSavedLang1,
      lang2: currentSavedLang2
    }, '*');
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local') {
      if (changes.defaultLang1) currentSavedLang1 = (changes.defaultLang1.newValue || 'EN').toUpperCase();
      if (changes.defaultLang2) currentSavedLang2 = (changes.defaultLang2.newValue || 'TR').toUpperCase();
      window.postMessage({
        action: 'setDefaultLangs',
        lang1: currentSavedLang1,
        lang2: currentSavedLang2
      }, '*');
    }
  });
} catch(e) {}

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
function parseTime(timeStr) {
  try {
    const clean = timeStr.trim().replace(/\./g, ','); // global replace
    const parts = clean.split(':');
    let h = 0, m, rest;
    if (parts.length === 3)      { [h, m, rest] = parts; }
    else if (parts.length === 2) { [m, rest] = parts; }
    else return null;
    const [sec, ms] = rest.split(',');
    const fractional = ms ? parseFloat('0.' + ms) : 0;
    const result = parseInt(h)*3600 + parseInt(m)*60 + parseInt(sec) + (isNaN(fractional) ? 0 : fractional);
    return isNaN(result) ? null : result;
  } catch(e) { return null; }
}

// mm:ss,mmm veya mm:ss.mmm formatı için yardımcı
function parseTimeFlexible(timeStr) {
  const direct = parseTime(timeStr);
  if (direct !== null) return direct;
  try {
    const t = timeStr.trim().replace(/\./g, ','); // global replace
    const parts = t.split(':');
    if (parts.length !== 2) return null;
    const [m, rest] = parts;
    const [sec, ms] = rest.split(',');
    const fractional = ms ? parseFloat('0.' + ms) : 0;
    const result = parseInt(m) * 60 + parseInt(sec) + (isNaN(fractional) ? 0 : fractional);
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
  const rawBlocks = normalized.split(/\n{2,}/);

  for (const rawBlock of rawBlocks) {
    let block = rawBlock.trim();
    if (!block || block.startsWith('NOTE') || block.startsWith('STYLE')) continue;

    if (block.startsWith('WEBVTT') && !block.includes('-->')) continue;

    if (block.startsWith('WEBVTT')) {
      block = block.split('\n').filter(l => !l.startsWith('WEBVTT') && !l.startsWith('Kind:') && !l.startsWith('Language:')).join('\n').trim();
    }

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
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (!ev.segs || !Array.isArray(ev.segs)) continue;
      const startMs = ev.tStartMs ?? ev.tOffsetMs ?? 0;
      let durMs = ev.dDurationMs ?? 0;
      if (durMs <= 0) {
        const nextEv = events[i + 1];
        if (nextEv && (nextEv.tStartMs != null || nextEv.tOffsetMs != null)) {
          const nextStart = nextEv.tStartMs ?? nextEv.tOffsetMs ?? (startMs + 3000);
          durMs = Math.max(1000, nextStart - startMs);
        } else {
          durMs = 3500;
        }
      }
      const startSec = startMs / 1000;
      const endSec   = (startMs + durMs) / 1000;
      const rawText = ev.segs.map(s => s.utf8 || '').join('').replace(/\n/g, ' ').trim();
      if (!rawText || rawText === '\n') continue;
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

// YouTube XML Transcript Parser (<text start="1.5" dur="2.3"> / <p t="1230" d="4560">)
function parseYouTubeXML(text) {
  if (!text) return [];
  const subs = [];
  const reText = /<text\b[^>]*\bstart=["']([\d\.]+)["'][^>]*\bdur=["']([\d\.]+)["'][^>]*>([\s\S]*?)<\/text>/gi;
  let m;
  while ((m = reText.exec(text)) !== null) {
    const start = parseFloat(m[1]);
    const dur = parseFloat(m[2]);
    const textContent = decodeEntities((m[3] || '').replace(/<[^>]+>/g, '').trim());
    if (textContent && !isNaN(start) && !isNaN(dur)) {
      subs.push({ start, end: start + dur, text: textContent });
    }
  }
  if (subs.length > 0) return subs;

  const reP = /<p\b[^>]*\bt=["'](\d+)["'][^>]*\bd=["'](\d+)["'][^>]*>([\s\S]*?)<\/p>/gi;
  while ((m = reP.exec(text)) !== null) {
    const startMs = parseInt(m[1], 10);
    const durMs = parseInt(m[2], 10);
    const textContent = decodeEntities((m[3] || '').replace(/<[^>]+>/g, '').trim());
    if (textContent && !isNaN(startMs) && !isNaN(durMs) && durMs > 0) {
      subs.push({ start: startMs / 1000, end: (startMs + durMs) / 1000, text: textContent });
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
    position: absolute; bottom: 32px; left: 50%; transform: translateX(-50%);
    display: flex; flex-direction: column; align-items: center; gap: 6px;
    pointer-events: none; z-index: 2147483647; width: 90%; max-width: 860px;
    transition: bottom 0.25s cubic-bezier(0.2, 0, 0, 1);
  `;

  const base = `
    background: rgba(0,0,0,0.85); padding: 6px 22px;
    border-radius: 8px; text-align: center; white-space: pre-line;
    font-family: Arial, sans-serif; font-size: 24px;
    text-shadow: 2px 2px 5px rgba(0,0,0,1); line-height: 1.35;
    display: none; max-width: 100%; box-sizing: border-box;
  `;

  overlayLang1 = document.createElement('div');
  overlayLang1.style.cssText = base + 'color: #ffffff;';

  overlayLang2 = document.createElement('div');
  overlayLang2.style.cssText = base + 'color: #ffcc00;';

  wrapper.appendChild(overlayLang1);
  wrapper.appendChild(overlayLang2);
  return wrapper;
}

// ── Dinamik Alt Bar & Kontrol Duyarlı Konumlandırma ──
let hideControlsTimer = null;

function updateSubPosition(active) {
  const currentWrapper = document.querySelector('#alt-eklenti-wrapper');
  if (!currentWrapper) return;
  const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement);

  if (active) {
    currentWrapper.style.bottom = isFs ? '96px' : '88px'; // Kontroller açıkken bar ve butonların üstüne kay
  } else {
    currentWrapper.style.bottom = isFs ? '38px' : '32px'; // Kontroller kapalıyken ideal alt konuma in
  }
}

function onActivity() {
  updateSubPosition(true);
  clearTimeout(hideControlsTimer);
  hideControlsTimer = setTimeout(() => {
    updateSubPosition(false);
  }, 2800);
}

// Global fare ve dokunma dinleyicileri (Normal + Tam Ekran)
document.addEventListener('mousemove', onActivity, { passive: true });
document.addEventListener('pointermove', onActivity, { passive: true });
document.addEventListener('touchstart', onActivity, { passive: true });
document.addEventListener('keydown', onActivity, { passive: true });

// ── Tarayıcı Yerel TextTrack Dinleyicisi (YouTube Player track.cues Desteği) ──
function attachTextTrackListeners(video) {
  if (!video || !video.textTracks) return;

  function onCueChange(track) {
    if (!track || !track.activeCues) return;
    const cues = Array.from(track.activeCues);
    if (!cues.length) return;
    const text = cues.map(c => c.text || '').join('\n').trim();
    if (!text) return;

    const rawLang = (track.language || '').toUpperCase().split(/[-_]/)[0];
    const normLang = ISO3TO2_MAP[rawLang] || rawLang;
    const s1 = (currentSavedLang1 || 'EN').toUpperCase();
    const s2 = (currentSavedLang2 || 'TR').toUpperCase();

    if (normLang === s1) {
      if (overlayLang1) {
        overlayLang1.textContent = text;
        overlayLang1.style.display = 'block';
        setOverlayDir(overlayLang1, normLang);
      }
    } else if (normLang === s2) {
      if (overlayLang2) {
        overlayLang2.textContent = text;
        overlayLang2.style.display = 'block';
        setOverlayDir(overlayLang2, normLang);
      }
    }
  }

  for (let i = 0; i < video.textTracks.length; i++) {
    const tr = video.textTracks[i];
    try { tr.mode = 'hidden'; } catch(e) {}
    tr.oncuechange = () => onCueChange(tr);
  }

  video.textTracks.onaddtrack = (e) => {
    if (e.track) {
      try { e.track.mode = 'hidden'; } catch(e) {}
      e.track.oncuechange = () => onCueChange(e.track);
    }
  };
}

// ----- Video'ya enjekte et -----
function injectIntoVideo(video) {
  if (video.dataset.subInjected) return;
  video.dataset.subInjected = 'true';

  const playerContainer = video.closest('#movie_player, .html5-video-player, .jwplayer, .video-js, [class*="player-container"]') || video.parentElement;
  if (!playerContainer) return;

  if (getComputedStyle(playerContainer).position === 'static') {
    playerContainer.style.position = 'relative';
  }

  const old = document.querySelector('#alt-eklenti-wrapper');
  if (old) old.remove();

  const wrapper = buildOverlays();
  const fsElem = document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement;
  const targetParent = fsElem || playerContainer;

  if (getComputedStyle(targetParent).position === 'static') {
    targetParent.style.position = 'relative';
  }
  targetParent.appendChild(wrapper);

  video.addEventListener('timeupdate', onTimeUpdate);
  attachTextTrackListeners(video);

  console.log('[AltyazıEklentisi] Video enjekte edildi ve TextTrack dinleyicileri bağlandı');
}

function onTimeUpdate(ev) {
  const video = ev.target;
  if (!video || video.tagName !== 'VIDEO') return;
  const wrapper = document.querySelector('#alt-eklenti-wrapper');
  if (!wrapper || wrapper.children.length < 2) return;

  const o1 = wrapper.children[0];
  const o2 = wrapper.children[1];
  const t = video.currentTime;

  const sub1 = subtitlesLang1.find(s => t >= s.start && t <= s.end);
  if (sub1) { o1.textContent = sub1.text; o1.style.display = 'block'; }
  else { o1.style.display = 'none'; }

  const sub2 = subtitlesLang2.find(s => t >= s.start && t <= s.end);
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
  if (event.source !== window) return;

  const { action, content, format, slot } = event.data;

  if (action === 'applySubtitle') {
    let parsed = [];

    if (format === 'json3') {
      parsed = parseYouTubeJSON3(content);
      if (parsed.length === 0) parsed = parseJSONSubtitles(content);
    } else if (format === 'xml') {
      parsed = parseYouTubeXML(content);
    } else if (format === 'vtt') {
      parsed = parseVTT(content);
      if (parsed.length === 0) parsed = parseSRT(content);
    } else {
      parsed = parseSRT(content);
      if (parsed.length === 0) parsed = parseVTT(content);
    }

    if (parsed.length === 0 && (/<transcript\b|<timedtext\b|<text\b[^>]*\bstart=/i.test(content || ''))) {
      parsed = parseYouTubeXML(content);
    }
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

    parsed.sort((a, b) => a.start - b.start);

    if (slot === 'lang1') {
      subtitlesLang1 = parsed;
      if (overlayLang1) setOverlayDir(overlayLang1, event.data.langCode || '');
    } else if (slot === 'lang2') {
      subtitlesLang2 = parsed;
      if (overlayLang2) setOverlayDir(overlayLang2, event.data.langCode || '');
    }
    console.log(`[AltyazıEklentisi] ${slot} yüklendi: ${parsed.length} satır (format: ${format})`);

    // Altyazı yüklendiği an hemen mevcut saniyedeki satırı ekrana çiz
    const currentVideo = document.querySelector('video');
    if (currentVideo) onTimeUpdate({ target: currentVideo });

    if (parsed.length === 0) {
      console.warn('[AltyazıEklentisi] UYARI: 0 satır parse edildi! İçeriğin ilk 200 karakteri:',
        (content || '').slice(0, 200));
    }
  }

  if (action === 'clearSubtitles') {
    resetState();
  }

  if (action === 'subtitleIntercepted') {
    const rawLang = (event.data.langCode || '').toUpperCase().split(/[-_]/)[0];
    const normLang = ISO3TO2_MAP[rawLang] || rawLang;
    const s1 = (currentSavedLang1 || 'EN').toUpperCase();
    const s2 = (currentSavedLang2 || 'TR').toUpperCase();

    if (event.data.content && event.data.content.length > 20) {
      if (normLang === s1 && (!subtitlesLang1 || subtitlesLang1.length === 0)) {
        window.postMessage({
          action: 'applySubtitle',
          content: event.data.content,
          format: event.data.format || 'json3',
          slot: 'lang1',
          langCode: normLang
        }, '*');
        console.log('[AltyazıEklentisi] 1. Dil otomatik ekrana basıldı:', normLang);
      }
      if (normLang === s2 && (!subtitlesLang2 || subtitlesLang2.length === 0)) {
        window.postMessage({
          action: 'applySubtitle',
          content: event.data.content,
          format: event.data.format || 'json3',
          slot: 'lang2',
          langCode: normLang
        }, '*');
        console.log('[AltyazıEklentisi] 2. Dil otomatik ekrana basıldı:', normLang);
      }
    }

    try {
      chrome.runtime.sendMessage({
        action: 'subtitleIntercepted',
        url: event.data.url,
        content: event.data.content,
        format: event.data.format,
        langCode: event.data.langCode,
        labelName: event.data.labelName
      });
      console.log('[AltyazıEklentisi] Intercept → background:', event.data.url?.slice(0, 60));
    } catch(e) {
      console.warn('[AltyazıEklentisi] Intercept iletim hatası:', e.message);
    }
  }

  if (action === 'triggerPreFetchDefaults') {
    try {
      chrome.runtime.sendMessage({
        action: 'triggerPreFetchDefaults',
        baseUrl: event.data.baseUrl
      });
    } catch(e) {}
  }
});

// ----- SPA desteği -----
let lastUrl = location.href;
let spaIntervalId = null;

window.addEventListener('popstate', () => {
  if (location.href !== lastUrl) {
    lastUrl = location.href;
    resetState();
    console.log('[AltyazıEklentisi] popstate: URL değişti');
  }
});

spaIntervalId = setInterval(() => {
  if (location.href !== lastUrl) {
    lastUrl = location.href;
    resetState();
    setTimeout(() => {
      document.querySelectorAll('video:not([data-sub-injected])').forEach(injectIntoVideo);
    }, 600);
  }
}, 1500);

function handleFullscreenChange() {
  const wrapper = document.querySelector('#alt-eklenti-wrapper');
  const video = document.querySelector('video[data-sub-injected="true"]') || document.querySelector('video');
  if (!wrapper) return;

  const fsElem = document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement;
  const playerContainer = video ? (video.closest('#movie_player, .html5-video-player, .jwplayer, .video-js, [class*="player-container"]') || video.parentElement) : null;
  const target = fsElem || playerContainer;
  
  if (target) {
    wrapper.style.position = 'absolute';
    wrapper.style.zIndex = '2147483647';
    if (getComputedStyle(target).position === 'static') {
      target.style.position = 'relative';
    }
    if (wrapper.parentElement !== target) {
      target.appendChild(wrapper);
    }
  }

  updateSubPosition(!!fsElem);
}

['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange', 'MSFullscreenChange'].forEach(evt => {
  document.addEventListener(evt, handleFullscreenChange);
});

document.addEventListener('click', (e) => {
  const target = e.target;
  if (!target) return;
  const isCcClick = target.closest(
    '.ytp-subtitles-button, .ytp-settings-button, button[aria-label*="subtitles"], ' +
    'button[aria-label*="caption"], button[aria-label*="altyazı"], [class*="subtitle"], ' +
    '[class*="caption"], [class*="sub-menu"], [aria-label*="Audio & Subtitles"]'
  );
  if (isCcClick) {
    chrome.runtime.sendMessage({ action: 'triggerListenWindow' }).catch(() => {});
    console.log('[AltyazıEklentisi] Oyuncu altyazı butonuna tıklandı: 20 sn dinleme açıldı');
  }
}, true);

observeVideos();
console.log('%c✅ AltyazıEklentisi content script aktif!', 'color:#00ff88;font-size:14px;');