// ── Session storage yardımcıları ──
async function getSubtitles(tabId) {
  return new Promise(resolve => {
    chrome.storage.session.get([`subs_${tabId}`], res => {
      resolve(res[`subs_${tabId}`] || []);
    });
  });
}

async function saveSubtitles(tabId, list) {
  return new Promise(resolve => {
    // Büyük içerikleri session storage'a yaz
    chrome.storage.session.set({ [`subs_${tabId}`]: list }, resolve);
  });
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
  // 1) URL query param
  const qm = url.match(/[?&](?:lang(?:uage)?|locale|sub_lang|subtitle_lang)=([a-zA-Z]{2,3})/i);
  if (qm) {
    const c = qm[1].toLowerCase();
    if (KNOWN_LANG_CODES.has(c)) return ISO3TO2[c] || c.toUpperCase();
  }

  // 2) URL path (sadece bilinen kodlar)
  const pathRe = [
    /[_\-]([a-z]{2,3})\.(?:vtt|srt)(?:\?|$)/i,
    /\/([a-z]{2,3})\.(?:vtt|srt)(?:\?|$)/i,
    /\/(tr|en|fr|de|es|it|pt|ru|ar|ja|ko|zh|pl|nl|vi|id|uk|fa|hi|bn|ko|sv|no|da|fi)\//i,
  ];
  for (const re of pathRe) {
    const m = url.match(re);
    if (m) {
      const c = m[1].toLowerCase();
      if (KNOWN_LANG_CODES.has(c) && !SKIP_WORDS.has(c)) return ISO3TO2[c] || c.toUpperCase();
    }
  }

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

    if (/[şğ]/.test(s) || (/ı/.test(s) && /\b(bir|ve|bu|için|ile|da|de|mi|mı)\b/.test(s))) return 'TR';
    if (/[çöü]/.test(s) && /\b(bir|ve|bu|için|ile|da|de|ya|ne|ki|biz|sen|ben)\b/.test(s)) return 'TR';
    if (/[а-яёА-ЯЁ]/.test(sample)) return 'RU';
    if (/[\u0600-\u06FF]/.test(sample)) return 'AR';
    if (/[\u3040-\u309F\u30A0-\u30FF]/.test(sample)) return 'JA';
    if (/[\uAC00-\uD7AF]/.test(sample)) return 'KO';
    if (/[\u0900-\u097F]/.test(sample)) return 'HI';
    if (/[ñ¿¡]/.test(s) || (/[áéíóú]/.test(s) && /\b(que|con|una|del|por|está|él|no)\b/.test(s))) return 'ES';
    if (/[ãõ]/.test(s) || (/[àâê]/.test(s) && /\b(que|com|não|uma|para|por)\b/.test(s))) return 'PT';
    if (/[àâœæ]/.test(s) || (/[êîôùû]/.test(s) && /\b(que|les|des|une|est|pas|vous)\b/.test(s))) return 'FR';
    if (/ß/.test(s) || (/[äöü]/.test(s) && /\b(und|der|die|das|ist|ich|nicht)\b/.test(s))) return 'DE';
    if (/\b(the|and|with|that|this|have|from|they|will|you|are|was)\b/.test(s)) return 'EN';
  }
  return '??';
}

function buildLabel(langCode, existingList) {
  if (!langCode) return '??';
  const count = existingList.filter(s => s.langCode === langCode).length;
  return count === 0 ? langCode : `${langCode}-${count+1}`;
}

// ── Ağ trafiğini izle ──
chrome.webRequest.onCompleted.addListener(
  async (details) => {
    const url = details.url;
    const ul  = url.toLowerCase();

    const isSub = ul.includes('.srt') || ul.includes('.vtt') ||
                  ul.includes('subtitle') || ul.includes('caption') ||
                  ul.includes('sub?') || ul.includes('track?') ||
                  ul.includes('altyazi') || ul.includes('captions');
    if (!isSub) return;

    // Hızlı URL kontrolü (storage olmadan, sync)
    const existing = await getSubtitles(details.tabId);
    if (existing.some(s => s.url === url)) return;

    try {
      const res = await fetch(url, { credentials: 'omit' });
      if (!res.ok) return;
      const content = await res.text();
      if (!content || content.trim().length < 20) return;

      // Async race: fetch sonrası tekrar kontrol
      const fingerprint = content.trim().slice(0,200);
      const nowExisting = await getSubtitles(details.tabId);
      if (nowExisting.some(s => s.url === url || s.fingerprint === fingerprint)) return;

      const format   = ul.includes('.vtt') || content.trimStart().startsWith('WEBVTT') ? 'vtt' : 'srt';
      const langCode = detectLanguage(url, content);
      const label    = buildLabel(langCode, nowExisting);

      nowExisting.push({ url, content, format, langCode, label, fingerprint });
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
});

// ── Mesaj yönetimi ──
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {

  if (msg.action === 'getCapturedSubtitles') {
    getSubtitles(msg.tabId).then(list => {
      sendResponse({
        subtitles: list.map(s => ({
          url: s.url, label: s.label, format: s.format, langCode: s.langCode
        }))
      });
    });
    return true;
  }

  if (msg.action === 'applySubtitle') {
    getSubtitles(msg.tabId).then(list => {
      const chosen = list[msg.index];
      if (!chosen) { sendResponse({ success: false, error: 'Bulunamadı' }); return; }

      chrome.scripting.executeScript({
        target: { tabId: msg.tabId, allFrames: true },
        func: (content, format, slot) => {
          window.postMessage({ action: 'applySubtitle', content, format, slot }, '*');
        },
        args: [chosen.content, chosen.format, msg.slot]
      }).then(() => sendResponse({ success: true }))
        .catch(e => sendResponse({ success: false, error: e.message }));
    });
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
});
