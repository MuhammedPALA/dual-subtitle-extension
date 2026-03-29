let subtitlesLang1 = [];
let subtitlesLang2 = [];
let overlayLang1 = null;
let overlayLang2 = null;
let currentVideo = null;

// ----- Yardımcı: HTML entity decode -----
function decodeEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&apos;/g, "'");
}

// ----- Paylaşılan parseTime (SRT ve VTT için) -----
function parseTime(timeStr) {
  try {
    const clean = timeStr.trim().replace('.', ','); // VTT noktalı ms → SRT virgüllü
    const parts = clean.split(':');
    let h = 0, m, rest;
    if (parts.length === 3) { [h, m, rest] = parts; }
    else if (parts.length === 2) { [m, rest] = parts; }
    else return null;
    const [sec, ms] = rest.split(',');
    const result = parseInt(h)*3600 + parseInt(m)*60 + parseInt(sec) + parseInt(ms||0)/1000;
    return isNaN(result) ? null : result;
  } catch(e) { return null; }
}

// ----- SRT parser -----
function parseSRT(text) {
  const subs = [];
  // \r\n / \r normalize et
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

// ----- VTT parser (daha sağlam) -----
function parseVTT(text) {
  const subs = [];
  // \r\n normalize + BOM kaldır
  const normalized = text.replace(/\uFEFF/g, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  // WEBVTT başlığını ve NOTE bloklarını atla
  const blocks = normalized.split(/\n{2,}/).filter(b => {
    const trimmed = b.trim();
    return trimmed && !trimmed.startsWith('WEBVTT') && !trimmed.startsWith('NOTE') && !trimmed.startsWith('STYLE');
  });

  for (const block of blocks) {
    const lines = block.split('\n').map(l => l.trim()).filter(l => l);
    if (lines.length < 2) continue;

    // Zamanlama satırını bul (cue ID satırı atlanır)
    const timeLineIdx = lines.findIndex(l => l.includes('-->'));
    if (timeLineIdx === -1) continue;

    const timeLine = lines[timeLineIdx];
    const tParts = timeLine.split('-->');
    if (tParts.length < 2) continue;

    const start = parseTime(tParts[0].trim());
    const end   = parseTime(tParts[1].trim().split(/\s/)[0]); // position tag'larını at

    const textLines = lines.slice(timeLineIdx + 1);
    const textContent = decodeEntities(
      textLines.join('\n')
        .replace(/<[^>]+>/g, '') // HTML/VTT tag'lerini temizle
        .trim()
    );

    if (textContent && start !== null && end !== null) {
      subs.push({ start, end, text: textContent });
    }
  }
  return subs;
}

// ----- Overlay wrapper (her iki altyazıyı barındıran kapsayıcı) -----
function buildOverlays() {
  // Kapsayıcı: altyazıları dikey sıralar, siteyle çakışmayı önler
  const wrapper = document.createElement('div');
  wrapper.style.cssText = `
    position: absolute; bottom: 8%; left: 50%; transform: translateX(-50%);
    display: flex; flex-direction: column; align-items: center; gap: 6px;
    pointer-events: none; z-index: 2147483647; width: 90%; max-width: 860px;
  `;

  // Ortak altyazı overlay stili (her ikisi için aynı)
  const overlayStyle = `
    background: rgba(0,0,0,0.82); padding: 6px 22px;
    border-radius: 8px; text-align: center; white-space: pre-line;
    font-family: Arial, sans-serif; font-size: 25px;
    text-shadow: 2px 2px 5px rgba(0,0,0,1); line-height: 1.4;
    display: none; max-width: 100%;
  `;

  overlayLang1 = document.createElement('div');
  overlayLang1.style.cssText = overlayStyle + 'color: #ffffff;';

  overlayLang2 = document.createElement('div');
  overlayLang2.style.cssText = overlayStyle + 'color: #ffcc00;';

  wrapper.appendChild(overlayLang1); // Beyaz üstte (Üst altyazı)
  wrapper.appendChild(overlayLang2); // Sarı altta (Alt altyazı)
  return wrapper;
}

function positionOverlays() {} // artık wrapper hallediyor

// ----- Video'ya altyazı sistemi enjekte et -----
function injectIntoVideo(video) {
  if (video.dataset.subInjected) return;
  video.dataset.subInjected = 'true';
  currentVideo = video;

  const parent = video.parentElement;
  const pos = getComputedStyle(parent).position;
  if (pos === 'static') parent.style.position = 'relative';

  const wrapper = buildOverlays();
  parent.appendChild(wrapper);

  video.addEventListener('timeupdate', onTimeUpdate);
}

function onTimeUpdate() {
  if (!currentVideo) return;
  const t = currentVideo.currentTime;

  if (overlayLang1) {
    const sub = subtitlesLang1.find(s => t >= s.start && t <= s.end);
    if (sub) { overlayLang1.textContent = sub.text; overlayLang1.style.display = 'block'; }
    else { overlayLang1.style.display = 'none'; }
  }
  if (overlayLang2) {
    const sub = subtitlesLang2.find(s => t >= s.start && t <= s.end);
    if (sub) { overlayLang2.textContent = sub.text; overlayLang2.style.display = 'block'; }
    else { overlayLang2.style.display = 'none'; }
  }
}

// ----- Video'ları bul (dinamik siteler için MutationObserver) -----
function observeVideos() {
  document.querySelectorAll('video').forEach(injectIntoVideo);
  new MutationObserver(() => {
    document.querySelectorAll('video:not([data-sub-injected])').forEach(injectIntoVideo);
  }).observe(document.body, { childList: true, subtree: true });
}

// ----- Background script'ten / popup'tan gelen mesajlar -----
window.addEventListener('message', (event) => {
  if (!event.data || !event.data.action) return;
  const { action, content, format, slot } = event.data;

  if (action === 'applySubtitle') {
    const parsed = format === 'vtt' ? parseVTT(content) : parseSRT(content);
    if (slot === 'lang1') subtitlesLang1 = parsed;
    if (slot === 'lang2') subtitlesLang2 = parsed;
    console.log(`[AltyazıEklentisi] ${slot} yüklendi: ${parsed.length} satır`);
  }

  if (action === 'clearSubtitles') {
    subtitlesLang1 = [];
    subtitlesLang2 = [];
    if (overlayLang1) overlayLang1.style.display = 'none';
    if (overlayLang2) overlayLang2.style.display = 'none';
  }
});

observeVideos();
console.log('%c✅ AltyazıEklentisi content script aktif!', 'color:#00ff88;font-size:14px;');