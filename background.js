// ── Session storage yardımcıları ──
async function getSubtitles(tabId) {
  return new Promise(resolve => {
    chrome.storage.session.get([`subs_${tabId}`], res => {
      resolve(res[`subs_${tabId}`] || []);
    });
  });
}

// Session storage limiti ~10MB. Büyük içerikleri content alanı olmadan kaydet
// (content popup'a aktarılırken tekrar fetchlenir — bu yeterlidir)
const STORAGE_CONTENT_LIMIT = 200 * 1024; // 200KB üzeri içerikleri kırp

async function saveSubtitles(tabId, list) {
  // Her girişin boyutunu tahmin et; çok büyükse content'i session'dan at
  const safeList = list.map(s => {
    const contentSize = (s.content || '').length;
    if (contentSize > STORAGE_CONTENT_LIMIT) {
      // Content'i saklamak yerine URL'den yeniden fetch edilebilir işaretle
      const { content: _dropped, ...rest } = s;
      return { ...rest, contentDropped: true };
    }
    return s;
  });
  return new Promise(resolve => {
    chrome.storage.session.set({ [`subs_${tabId}`]: safeList }, () => {
      if (chrome.runtime.lastError) {
        // Yine de çöktüyse content'i tamamen drop et
        const minList = safeList.map(({ content: _c, ...rest }) => ({ ...rest, contentDropped: true }));
        chrome.storage.session.set({ [`subs_${tabId}`]: minList }, resolve);
      } else {
        resolve();
      }
    });
  });
}

function extractPreview(content) {
  if (!content) return '';
  // YouTube JSON3 için özel önizleme
  if (content.includes('"wireMagic"') || (content.includes('"tStartMs"') && content.includes('"segs"'))) {
    try {
      const obj = JSON.parse(content);
      const firstEvent = (obj.events || []).find(e => e.segs && e.segs.length);
      if (firstEvent) {
        return firstEvent.segs.map(s => s.utf8 || '').join('').replace(/\n/g, ' ').trim().slice(0, 90);
      }
    } catch(e) {}
  }
  const lines = content
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(l => l.trim())
    .filter(l => l && !l.includes('-->') && !/^\d+$/.test(l) && !/^WEBVTT$/i.test(l));
  return (lines[0] || '').replace(/\s+/g, ' ').slice(0, 90);
}

function estimateCueCount(content) {
  if (!content) return 0;
  const m = content.match(/-->/g);
  return m ? m.length : 0;
}

function isLikelySubtitlePayload(content) {
  if (!content || content.trim().length < 20) return false;
  const t = content.trimStart();
  if (t.startsWith('WEBVTT')) return true;
  if (/^\d+\s*[\r\n]+\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}\s*-->/m.test(t)) return true;
  if (/\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}/.test(t)) return true;
  if (/\d{1,2}:\d{2}[.,]\d{1,3}\s*-->\s*\d{1,2}:\d{2}[.,]\d{1,3}/.test(t)) return true;
  if (/<tt[\s>]|<p\b[^>]*\bbegin=|<\/p>/i.test(t)) return true; // TTML/DFXP
  if (/^\s*Dialogue\s*:/im.test(t)) return true; // ASS/SSA
  // DÜZELTME: /[\s\S]*"wireMagic"/ → catastrophic backtracking riski
  // String.includes() ile O(n) güvenli kontrol
  if (t.includes('"wireMagic"')) return true;
  if (/"tStartMs"\s*:/.test(t) && /"segs"\s*:/.test(t)) return true;
  if (/^[\s\n\r]*[\[{]/.test(t)) {
    if (/"(start|startTime|startMs|begin|from)"\s*:/.test(t) && /"(end|endTime|endMs|to|stop)"\s*:/.test(t)) return true;
    if (/"(text|caption|content|subtitle|line)"\s*:/.test(t) && /"(start|startTime|startMs|begin|from)"\s*:/.test(t)) return true;
  }
  return false;
}

// Bilinen format/genel terimler — dil kodu değil
const SKIP_WORDS = new Set([
  'vtt','srt','sub','cap','txt','www','com','net','org',
  'cdn','api','get','set','new','old','all','any','raw',
  'src','lib','app','web','dev','pro','max','min'
]);

const KNOWN_LANG_CODES = new Set([
  'tr','en','es','fr','de','it','pt','ru','ar','ja','ko','zh',
  'pl','nl','sv','no','da','fi','hu','cs','ro','hr','sk','bg',
  'sr','uk','he','th','vi','id','ms','el','lt','lv','et','sl',
  'tur','eng','spa','fra','deu','ita','por','rus','ara','jpn','kor','zho',
  'hi','bn','fa','uk'
]);

const ISO3TO2 = {
  tur:'TR',eng:'EN',spa:'ES',fra:'FR',deu:'DE',ita:'IT',
  por:'PT',rus:'RU',ara:'AR',jpn:'JA',kor:'KO',zho:'ZH'
};

function detectLanguage(url, content) {
  const ul = url.toLowerCase();

  // 1) URL query param
  const qm = url.match(/[?&](?:l|lng|lang(?:uage)?|locale|sub_lang|subtitle_lang|language_code|sublang|srclang)=([a-zA-Z]{2,3})(?:[-_][a-zA-Z]{2})?/i);
  if (qm) {
    const c = qm[1].toLowerCase();
    if (KNOWN_LANG_CODES.has(c)) return ISO3TO2[c] || c.toUpperCase();
  }

  // 2) URL path (sadece bilinen kodlar)
  const pathRe = [
    /[_\-\.](tr|en|fr|de|es|it|pt|ru|ar|ja|ko|zh|pl|nl|vi|id|uk|fa|hi|bn|sv|no|da|fi|tur|eng|spa|fra|deu|ita|por|rus|ara|jpn|kor|zho)\.(?:vtt|srt)(?:[&?#]|$)/i,
    /\/([a-z]{2,3})\.(?:vtt|srt)(?:[&?#]|$)/i,
    /\/(tr|en|fr|de|es|it|pt|ru|ar|ja|ko|zh|pl|nl|vi|id|uk|fa|hi|bn|sv|no|da|fi)[\/\-_]/i,
    /\/(turkish|english|french|german|spanish|portuguese|russian|arabic|japanese|korean|chinese|italian|dutch|polish)(?:\/|\.|_|-|$)/i,
  ];
  for (const re of pathRe) {
    const m = url.match(re);
    if (!m) continue;
    const c = m[1].toLowerCase();
    const longMap = { turkish:'TR', english:'EN', french:'FR', german:'DE',
      spanish:'ES', portuguese:'PT', russian:'RU', arabic:'AR',
      japanese:'JA', korean:'KO', chinese:'ZH', italian:'IT',
      dutch:'NL', polish:'PL' };
    if (longMap[c]) return longMap[c];
    if (KNOWN_LANG_CODES.has(c) && !SKIP_WORDS.has(c)) return ISO3TO2[c] || c.toUpperCase();
  }

  // 2b) URL içinde belirgin dil keyword'leri
  if (ul.includes('english') || ul.includes('_eng') || ul.includes('-eng') || ul.includes('/eng')) return 'EN';
  if (ul.includes('turkish') || ul.includes('_tur') || ul.includes('-tur') || ul.includes('/tur')) return 'TR';

  // 3) VTT header
  if (content) {
    const hm = content.match(/^(?:Language|LANGUAGE)[:\s]+([a-zA-Z]{2,10})/m);
    if (hm) {
      const c = hm[1].toLowerCase().slice(0,3);
      return ISO3TO2[c] || c.toUpperCase();
    }
    const km = content.match(/\blang(?:uage)?[=:\s]+["']?([a-z]{2,3})["']?/i);
    if (km) {
      const c = km[1].toLowerCase();
      return ISO3TO2[c] || c.toUpperCase();
    }
  }

  // 4) Karakter + kelime analizi
  if (content) {
    const raw = content.replace(/^\s*WEBVTT[\s\S]*?\n\n/,'');
    const sample = raw.split(/\n\s*\n/).slice(0,25)
      .flatMap(b => b.split('\n').filter(l => !l.includes('-->') && !/^\d+$/.test(l.trim())))
      .join(' ').slice(0,1500);
    const s = sample.toLowerCase();

    if (/[şğ]/.test(s) || (/ı/.test(s) && /\b(bir|ve|bu|için|ile|da|de|mi|mı|ne|ya|ki|biz|sen|ben|ama|ise|ile|da|de|o|bu|şu)\b/.test(s))) return 'TR';
    if (/[çöü]/.test(s) && /\b(bir|ve|bu|için|ile|da|de|ya|ne|ki|biz|sen|ben)\b/.test(s)) return 'TR';
    if (/[а-яёА-ЯЁ]/.test(sample)) return 'RU';
    if (/[\u0600-\u06FF]/.test(sample)) return 'AR';
    if (/[\u3040-\u309F\u30A0-\u30FF]/.test(sample)) return 'JA';
    if (/[\uAC00-\uD7AF]/.test(sample)) return 'KO';
    if (/[\u0900-\u097F]/.test(sample)) return 'HI';
    if (/[ñ¿¡]/.test(s) || (/[áéíóú]/.test(s) && /\b(que|con|una|del|por|está|él|no|para|como|pero)\b/.test(s))) return 'ES';
    if (/[ãõ]/.test(s) || (/[àâê]/.test(s) && /\b(que|com|não|uma|para|por)\b/.test(s))) return 'PT';
    if (/[àâœæ]/.test(s) || (/[êîôùû]/.test(s) && /\b(que|les|des|une|est|pas|vous|dans|pour|avec)\b/.test(s))) return 'FR';
    if (/ß/.test(s) || (/[äöü]/.test(s) && /\b(und|der|die|das|ist|ich|nicht|ein|zu|auf|sie)\b/.test(s))) return 'DE';
    if (/\b(the|and|with|that|this|have|from|they|will|you|are|was|for|not|but|can|had|his|her|it|we|do|go|no|so|up|if|or|me|he|she|my|us|to|is|in|a|an|of|at|on|by|as|be|all|one|out|get|just|now|come|know|like|think|look|want|would|could|should|there|when|what|where|who|how|your|our|been|has|did|said|its|more|about|into|time|than|them|then|some|these|were|got|need|here|well|also|very|really|still|even|too|back|only|after|over|year|good|much|new|other|people|way|make|first|right|any|man|day|same|give|most|both|tell|old|before|take|going|never|let|put|away|might|must|may|again|down|him|own|see|every|last|next|little|without|few|always|something|nothing|everything|everyone|anyone|someone|around|between|long|life|world|place|hand|those|while|though|through|off|along|under|against|hold|each|great|high|keep|ever|show|another|yes|ok|hey|yeah|okay|wait|sorry|please|thank|thanks|help|stop|happen|become|seem|appear|believe|understand|remember|forget|hope|wish|decide|choose|begin|start|end|continue|change|mean|open|close|break|win|lose|bring|send|fall|draw|follow|meet|grow|cut|pay|lead|build)\b/.test(s)) return 'EN';

    const cleanedSample = sample
      .replace(/[\u2018\u2019\u201A\u201B\u2032\u2035]/g, "'")
      .replace(/[\u201C\u201D\u201E\u201F\u2033\u2036]/g, '"')
      .replace(/[\u2013\u2014\u2015\u2212]/g, '-')
      .replace(/[\u2026]/g, '...')
      .replace(/[\u00A0\u202F\u2009\u200A]/g, ' ')
      .replace(/[\u2122\u00AE\u00A9]/g, '');
    if (/^[\x20-\x7E\s\n\r]+$/.test(cleanedSample.trim()) && cleanedSample.trim().length > 10) return 'EN';
  }
  return '??';
}

function buildLabel(langCode, existingList) {
  if (!langCode) return '??';
  const count = existingList.filter(s => s.langCode === langCode).length;
  return count === 0 ? langCode : `${langCode}-${count+1}`;
}

// ── Yakalama penceresi: tab başına 30 sn ──
// Sayfa yüklendiğinde pencereyi aç, süre dolunca kapat.
// Bu sayede webRequest dinleyicisi 7/24 tüm trafiği işlemez.
const captureWindows = {}; // tabId → timestamp (pencere açılış ms)
const CAPTURE_WINDOW_MS = 30_000; // 30 saniye

function openCaptureWindow(tabId) {
  captureWindows[tabId] = Date.now();
  setTimeout(() => {
    if (captureWindows[tabId] && Date.now() - captureWindows[tabId] >= CAPTURE_WINDOW_MS) {
      delete captureWindows[tabId];
      console.log('[AltyazıEklentisi] Tab', tabId, 'yakalama penceresi kapandı.');
    }
  }, CAPTURE_WINDOW_MS + 200);
  console.log('[AltyazıEklentisi] Tab', tabId, 'yakalama penceresi açıldı (30 sn).');
}

function isCaptureWindowOpen(tabId) {
  const t = captureWindows[tabId];
  if (!t) return false;
  if (Date.now() - t > CAPTURE_WINDOW_MS) {
    delete captureWindows[tabId];
    return false;
  }
  return true;
}

// ── Ağ trafiğini izle (sadece yakalama penceresi açıkken işle) ──
chrome.webRequest.onCompleted.addListener(
  async (details) => {
    // Yakalama penceresi kapalıysa bu tab için hiçbir şey yapma
    if (!isCaptureWindowOpen(details.tabId)) return;

    const url = details.url;
    const ul  = url.toLowerCase();

    const isSub = ul.includes('.srt') || ul.includes('.vtt') ||
                  ul.includes('subtitle') || ul.includes('caption') ||
                  ul.includes('sub?') || ul.includes('track?') ||
                  ul.includes('altyazi') || ul.includes('captions') ||
                  ul.includes('rapidrame') || ul.includes('subfile') ||
                  ul.includes('/sub/') || ul.includes('/subs/') ||
                  ul.includes('/cc/') || ul.includes('/text/') ||
                  ul.includes('webvtt') || ul.includes('closedcaption') ||
                  ul.includes('transcript') || ul.includes('texttracks') ||
                  // YouTube timedtext API
                  ul.includes('timedtext') ||
                  /\/(?:tr|en|fr|de|es|it|pt|ru|ar|ja|ko|zh)\/[^/]+\.(?:vtt|srt)/i.test(ul);
    if (!isSub) return;

    const existing = await getSubtitles(details.tabId);
    if (existing.some(s => s.url === url)) return;

    try {
      const res = await fetch(url, { credentials: 'omit' });
      if (!res.ok) return;
      const content = await res.text();
      if (!content || content.trim().length < 20) return;
      if (!isLikelySubtitlePayload(content)) return;

      const fingerprint = content.trim().slice(0,200);
      const nowExisting = await getSubtitles(details.tabId);
      if (nowExisting.some(s => s.url === url || s.fingerprint === fingerprint)) return;

      const format   = ul.includes('.vtt') || content.trimStart().startsWith('WEBVTT') ? 'vtt' : 'srt';
      const langCode = detectLanguage(url, content);
      const label    = buildLabel(langCode, nowExisting);

      nowExisting.push({
        url,
        content,
        format,
        langCode,
        label,
        fingerprint,
        source: 'webRequest',
        preview: extractPreview(content),
        cueCount: estimateCueCount(content)
      });
      await saveSubtitles(details.tabId, nowExisting);

      console.log('[AltyazıEklentisi] Kaydedildi:', label, url.slice(0,60));

      chrome.runtime.sendMessage({
        action: 'subtitleCaptured',
        tabId: details.tabId,
        subtitle: { url, label, format, langCode }
      }).catch(() => {});

    } catch(e) {
      console.log('[AltyazıEklentisi] Hata:', e.message);
    }
  },
  { urls: ['<all_urls>'] }
);

chrome.tabs.onRemoved.addListener(tabId => {
  chrome.storage.session.remove([`subs_${tabId}`]);
  delete captureWindows[tabId];
});

// ── Sayfa yenilenince / yeni URL'ye gidilince altyazı cache'ini temizle ──
let lastClearTime = {};
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  // Tam sayfa yüklemesi
  if (changeInfo.status === 'loading') {
    const now = Date.now();
    if (lastClearTime[tabId] && now - lastClearTime[tabId] < 1000) return;
    lastClearTime[tabId] = now;

    openCaptureWindow(tabId);

    chrome.storage.session.remove([`subs_${tabId}`], () => {
      console.log('[AltyazıEklentisi] Tab', tabId, 'cache temizlendi (sayfa yenileme)');
    });

    chrome.runtime.sendMessage({ action: 'subtitlesCleared', tabId }).catch(() => {});

    chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => window.postMessage({ action: 'clearSubtitles' }, '*')
    }).catch(() => {});
  }

  // YouTube / SPA navigasyonu: URL değiştiğinde (status 'loading' olmayabilir)
  if (changeInfo.url) {
    const now = Date.now();
    if (lastClearTime[tabId] && now - lastClearTime[tabId] < 1000) return;
    lastClearTime[tabId] = now;
    openCaptureWindow(tabId);
    console.log('[AltyazıEklentisi] Tab', tabId, 'URL değişti, pencere açıldı:', changeInfo.url?.slice(0, 60));
  }
});

// ── Mesaj yönetimi ──
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {

  if (msg.action === 'getCapturedSubtitles') {
    getSubtitles(msg.tabId).then(list => {
      sendResponse({
        subtitles: list.map(s => ({
          url: s.url,
          label: s.label,
          format: s.format,
          langCode: s.langCode,
          source: s.source || 'network',
          preview: s.preview || '',
          cueCount: s.cueCount || 0
        }))
      });
    });
    return true;
  }

  if (msg.action === 'applySubtitle') {
    getSubtitles(msg.tabId).then(async list => {
      const chosen = list[msg.index];
      if (!chosen) { sendResponse({ success: false, error: 'Bulunamadı' }); return; }

      // contentDropped: büyük içerik storage'a sığmadı, URL'den yeniden fetch et
      let content = chosen.content;
      if (!content && chosen.contentDropped && chosen.url) {
        try {
          const res = await fetch(chosen.url, { credentials: 'omit' });
          if (res.ok) content = await res.text();
        } catch(e) {
          sendResponse({ success: false, error: 'İçerik yeniden alınamadı: ' + e.message });
          return;
        }
      }

      if (!content) { sendResponse({ success: false, error: 'İçerik boş' }); return; }

      chrome.scripting.executeScript({
        target: { tabId: msg.tabId, allFrames: true },
        func: (content, format, slot, langCode) => {
          window.postMessage({ action: 'applySubtitle', content, format, slot, langCode }, '*');
        },
        args: [content, chosen.format, msg.slot, chosen.langCode || '']
      }).then(() => sendResponse({ success: true }))
        .catch(e => sendResponse({ success: false, error: e.message }));
    });
    return true;
  }

  // Ağdan yakalanamayan siteler için: video textTracks üzerinden dile göre uygula
  if (msg.action === 'applySubtitleByLang') {
    chrome.scripting.executeScript({
      target: { tabId: msg.tabId, allFrames: true },
      func: (langCode, slot) => {
        const toSeconds = (v) => {
          const n = Number(v);
          return Number.isFinite(n) ? n : null;
        };
        const secToVtt = (sec) => {
          const ms = Math.max(0, Math.round(sec * 1000));
          const h = Math.floor(ms / 3600000);
          const m = Math.floor((ms % 3600000) / 60000);
          const s = Math.floor((ms % 60000) / 1000);
          const mm = ms % 1000;
          const pad2 = (n) => String(n).padStart(2, '0');
          const pad3 = (n) => String(n).padStart(3, '0');
          return `${pad2(h)}:${pad2(m)}:${pad2(s)}.${pad3(mm)}`;
        };

        const candidates = [];
        document.querySelectorAll('video').forEach(v => {
          if (!v.textTracks) return;
          for (let i = 0; i < v.textTracks.length; i++) {
            candidates.push(v.textTracks[i]);
          }
        });
        if (!candidates.length) return { success: false };

        const wanted = (langCode || '').toLowerCase();
        const aliasMap = {
          en: ['en', 'eng', 'english', 'ingilizce'],
          tr: ['tr', 'tur', 'turkish', 'turkce', 'türkçe'],
          es: ['es', 'spa', 'spanish', 'espanol'],
          fr: ['fr', 'fra', 'french'],
          de: ['de', 'deu', 'ger', 'german'],
          ar: ['ar', 'ara', 'arabic'],
          ru: ['ru', 'rus', 'russian'],
          it: ['it', 'ita', 'italian'],
          pt: ['pt', 'por', 'portuguese'],
          ja: ['ja', 'jpn', 'japanese'],
          ko: ['ko', 'kor', 'korean'],
          zh: ['zh', 'zho', 'chi', 'chinese']
        };
        const aliases = aliasMap[wanted] || [wanted];
        const track = candidates.find(t => {
          const lang  = (t.language || '').toLowerCase();
          const label = (t.label || '').toLowerCase();
          return aliases.some(a =>
            lang === a || lang.startsWith(a) || label === a || label.includes(a)
          );
        });
        if (!track) return { success: false };

        try { track.mode = 'hidden'; } catch (e) {}

        const cues = Array.from(track.cues || []);
        if (!cues.length) return { success: false };

        const body = cues
          .map(c => `${secToVtt(toSeconds(c.startTime) || 0)} --> ${secToVtt(toSeconds(c.endTime) || 0)}\n${(c.text || '').toString()}`)
          .join('\n\n');
        const vtt = `WEBVTT\n\n${body}`;

        window.postMessage({ action: 'applySubtitle', content: vtt, format: 'vtt', slot }, '*');
        return { success: true, cueCount: cues.length, trackLang: track.language || '', trackLabel: track.label || '' };
      },
      args: [msg.langCode, msg.slot]
    })
      .then((results) => {
        const hit = (results || []).map(r => r?.result).find(r => r && r.success);
        if (!hit) {
          sendResponse({ success: false, error: 'Sayfada bu dil için text track bulunamadı' });
          return;
        }
        sendResponse({ success: true, cueCount: hit.cueCount || 0, trackLang: hit.trackLang || '', trackLabel: hit.trackLabel || '' });
      })
      .catch(e => sendResponse({ success: false, error: e.message }));
    return true;
  }

  if (msg.action === 'clearSubtitles') {
    chrome.scripting.executeScript({
      target: { tabId: msg.tabId, allFrames: true },
      func: () => window.postMessage({ action: 'clearSubtitles' }, '*')
    });
    sendResponse({ success: true });
    return true;
  }

  // ── intercept.js → content.js → background: fetch/XHR ile yakalanan altyazılar ──
  if (msg.action === 'subtitleIntercepted') {
    const tabId = sender.tab?.id;
    if (!tabId) return;

    const url     = msg.url || '';
    const content = msg.content || '';
    const format  = msg.format || 'srt';

    if (!content || content.trim().length < 20) return;
    if (!isLikelySubtitlePayload(content)) return;

    const fingerprint = content.trim().slice(0, 200);

    getSubtitles(tabId).then(async (existing) => {
      if (existing.some(s => s.url === url || s.fingerprint === fingerprint)) return;

      const langCode = detectLanguage(url, content);
      const label    = buildLabel(langCode, existing);

      existing.push({
        url,
        content,
        format,
        langCode,
        label,
        fingerprint,
        source: 'intercept',
        preview: extractPreview(content),
        cueCount: estimateCueCount(content)
      });
      await saveSubtitles(tabId, existing);

      console.log('[AltyazıEklentisi] Intercept kaydedildi:', label, url.slice(0, 60));

      chrome.runtime.sendMessage({
        action: 'subtitleCaptured',
        tabId: tabId,
        subtitle: { url, label, format, langCode }
      }).catch(() => {});
    });

    return false;
  }
});
