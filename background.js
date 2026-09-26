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
  // YouTube XML için önizleme
  if (/<text\b|<p\b/i.test(content)) {
    const m = content.match(/<text\b[^>]*>([\s\S]*?)<\/text>/i) || content.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i);
    if (m && m[1]) {
      return m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 90);
    }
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
  // SRT/VTT: --> sayısı
  const arrowCount = (content.match(/-->/g) || []).length;
  if (arrowCount > 0) return arrowCount;
  // YouTube XML: <text veya <p sayısı
  const xmlCues = (content.match(/<text\b|<p\b/gi) || []).length;
  if (xmlCues > 0) return xmlCues;
  // YouTube JSON3: tStartMs + segs içeren event sayısı
  if (content.includes('"tStartMs"') && content.includes('"segs"')) {
    try {
      const obj = JSON.parse(content);
      return (obj.events || []).filter(e => e.segs && e.segs.length && e.dDurationMs > 0).length;
    } catch(e) {}
  }
  // Genel JSON: start/end çiftleri
  const jsonCues = (content.match(/"(?:start|startTime|startMs|begin|from)"\s*:/g) || []).length;
  if (jsonCues > 0) return jsonCues;
  return 0;
}

function isLikelySubtitlePayload(content) {
  if (!content || content.trim().length < 20) return false;
  const t = content.trimStart();
  if (t.startsWith('WEBVTT')) return true;
  if (/^\d+\s*[\r\n]+\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}\s*-->/m.test(t)) return true;
  if (/\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}/.test(t)) return true;
  if (/\d{1,2}:\d{2}[.,]\d{1,3}\s*-->\s*\d{1,2}:\d{2}[.,]\d{1,3}/.test(t)) return true;
  if (/<tt[\s>]|<p\b[^>]*\bbegin=|<\/p>/i.test(t)) return true; // TTML/DFXP
  if (/<transcript\b|<timedtext\b|<text\b[^>]*\bstart=/i.test(t)) return true; // YouTube XML
  if (/^\s*Dialogue\s*:/im.test(t)) return true; // ASS/SSA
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
  'sr','uk','he','th','vi','id','ms','el','lt','lv','et','sl','fa','hi','bn',
  'tur','eng','spa','fra','fre','deu','ger','ita','por','rus','ara','jpn','kor','zho',
  'chi','cmn','yue','hin','ben','pol','nld','dut','ind','vie','fas','per','ukr'
]);

const ISO3TO2 = {
  tur:'TR', eng:'EN', spa:'ES', fra:'FR', fre:'FR', deu:'DE', ger:'DE',
  ita:'IT', por:'PT', rus:'RU', ara:'AR', jpn:'JA', kor:'KO', zho:'ZH',
  chi:'ZH', cmn:'ZH', yue:'ZH', hin:'HI', ben:'BN', pol:'PL', nld:'NL',
  dut:'NL', ind:'ID', vie:'VI', fas:'FA', per:'FA', ukr:'UK', swe:'SV',
  nor:'NO', dan:'DA', fin:'FI', ell:'EL', gre:'EL', ron:'RO', rum:'RO',
  ces:'CS', cze:'CS', hun:'HU', bul:'BG', srp:'SR', srb:'SR', heb:'HE'
};

function detectLanguage(url, content) {
  const ul = url.toLowerCase();

  // 0) YouTube tlang (hedef çeviri dili - örn: &tlang=ar -> Arapça)
  const tm = url.match(/[?&]tlang=([a-zA-Z]{2,3})(?:[-_][a-zA-Z]{2,4})?/i);
  if (tm) {
    const c = tm[1].toLowerCase();
    if (KNOWN_LANG_CODES.has(c)) return ISO3TO2[c] || c.toUpperCase();
  }

  // 1) URL query param & vss_id (örn: lang=en, vss_id=.en, srclang=en)
  const qm = url.match(/[?&](?:l|lng|lang(?:uage)?|locale|sub_lang|subtitle_lang|language_code|sublang|srclang)=([a-zA-Z]{2,3})(?:[-_][a-zA-Z]{2,4})?/i);
  if (qm) {
    const c = qm[1].toLowerCase();
    if (KNOWN_LANG_CODES.has(c)) return ISO3TO2[c] || c.toUpperCase();
  }
  const vm = url.match(/[?&]vss_id=[a-z]*\.([a-zA-Z]{2,3})/i);
  if (vm) {
    const c = vm[1].toLowerCase();
    if (KNOWN_LANG_CODES.has(c)) return ISO3TO2[c] || c.toUpperCase();
  }

  // 2) URL path (sadece bilinen kodlar ve bölgesel uzantılar: fr-FR, es-419, pt-BR vb.)
  const pathRe = [
    /[_\-\.](tr|en|fr|de|es|it|pt|ru|ar|ja|ko|zh|pl|nl|vi|id|uk|fa|hi|bn|sv|no|da|fi|tur|eng|spa|fra|fre|deu|ger|ita|por|rus|ara|jpn|kor|zho|chi|pol|nld|dut|ind|vie|fas|per|ukr)(?:[-_][a-z0-9]{2,4})?\.(?:vtt|srt)(?:[&?#]|$)/i,
    /\/([a-z]{2,3})(?:[-_][a-z0-9]{2,4})?\.(?:vtt|srt)(?:[&?#]|$)/i,
    /\/(tr|en|fr|de|es|it|pt|ru|ar|ja|ko|zh|pl|nl|vi|id|uk|fa|hi|bn|sv|no|da|fi|tur|eng|spa|fra|fre|deu|ger|ita|por|rus|ara|jpn|kor|zho|chi|pol|nld|dut|ind|vie|fas|per|ukr)(?:[-_][a-z0-9]{2,4})?[\/\-_]/i,
    /\/(turkish|english|french|german|spanish|portuguese|russian|arabic|japanese|korean|chinese|italian|dutch|polish|indonesian|vietnamese|ukrainian|hindi|bengali|persian)(?:\/|\.|_|-|$)/i,
  ];
  for (const re of pathRe) {
    const m = url.match(re);
    if (!m) continue;
    const c = m[1].toLowerCase();
    const longMap = {
      turkish:'TR', english:'EN', french:'FR', german:'DE', spanish:'ES',
      portuguese:'PT', russian:'RU', arabic:'AR', japanese:'JA', korean:'KO',
      chinese:'ZH', italian:'IT', dutch:'NL', polish:'PL', indonesian:'ID',
      vietnamese:'VI', ukrainian:'UK', hindi:'HI', bengali:'BN', persian:'FA'
    };
    if (longMap[c]) return longMap[c];
    if (KNOWN_LANG_CODES.has(c) && !SKIP_WORDS.has(c)) return ISO3TO2[c] || c.toUpperCase();
  }

  // 2b) URL içinde belirgin dil keyword'leri
  if (ul.includes('english') || ul.includes('_eng') || ul.includes('-eng') || ul.includes('/eng') || ul.includes('.en.')) return 'EN';
  if (ul.includes('turkish') || ul.includes('_tur') || ul.includes('-tur') || ul.includes('/tur') || ul.includes('.tr.')) return 'TR';
  if (ul.includes('german') || ul.includes('_ger') || ul.includes('-ger') || ul.includes('/ger') || ul.includes('.de.')) return 'DE';
  if (ul.includes('french') || ul.includes('_fre') || ul.includes('-fre') || ul.includes('/fre') || ul.includes('_fra') || ul.includes('-fr') || ul.includes('.fr.')) return 'FR';
  if (ul.includes('spanish') || ul.includes('_spa') || ul.includes('-spa') || ul.includes('-es') || ul.includes('.es.')) return 'ES';
  if (ul.includes('portuguese') || ul.includes('_por') || ul.includes('-por') || ul.includes('-pt') || ul.includes('.pt.')) return 'PT';
  if (ul.includes('polish') || ul.includes('_pol') || ul.includes('-pol') || ul.includes('.pl.')) return 'PL';
  if (ul.includes('dutch') || ul.includes('_nld') || ul.includes('-nld') || ul.includes('_dut') || ul.includes('.nl.')) return 'NL';
  if (ul.includes('italian') || ul.includes('_ita') || ul.includes('-ita') || ul.includes('.it.')) return 'IT';
  if (ul.includes('indonesian') || ul.includes('_ind') || ul.includes('-ind') || ul.includes('.id.')) return 'ID';
  if (ul.includes('vietnamese') || ul.includes('_vie') || ul.includes('-vie') || ul.includes('.vi.')) return 'VI';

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

  // 4) Karakter + 20 Dil İçin Kelime ve Alfabe Analizi
  if (content) {
    const raw = content
      .replace(/^\s*WEBVTT[\s\S]*?\n\n/,'')
      .replace(/<[^>]+>/g, ' ');
    const sample = raw.split(/\n\s*\n/).slice(0,35)
      .flatMap(b => b.split('\n').filter(l => !l.includes('-->') && !/^\d+$/.test(l.trim())))
      .join(' ').slice(0,2500);
    const s = sample.toLowerCase();

    // Alfabe Temelli Tespit (Non-Latin Alfabesi Olan Diller)
    if (/[\u4E00-\u9FFF]/.test(sample)) return 'ZH'; // Çince
    if (/[\u3040-\u309F\u30A0-\u30FF]/.test(sample)) return 'JA'; // Japonca
    if (/[\uAC00-\uD7AF]/.test(sample)) return 'KO'; // Korece
    if (/[\u0980-\u09FF]/.test(sample)) return 'BN'; // Bengalce
    if (/[\u0900-\u097F]/.test(sample)) return 'HI'; // Hintçe
    if (/[\u0600-\u06FF]/.test(sample)) {
      if (/[پچژگ]/.test(s) || /\b(در|به|az|از|که|این|است|برای|با|می)\b/.test(s)) return 'FA';
      return 'AR';
    }
    if (/[а-яёА-ЯЁ]/.test(sample)) {
      if (/[єіїґЄІЇҐ]/.test(sample) || /\b(та|що|як|на|за|до|від|з|це)\b/.test(s)) return 'UK';
      return 'RU';
    }

    // Latin Alfabesi: Kesin Özel Karakterler
    if (/[şğ]/.test(s)) return 'TR';
    if (/ı/.test(s) && /\b(bir|ve|bu|için|ile|da|de|mi|mı|ne|ya|ki|biz|sen|ben|ama|ise|o|şu|kadar|gibi|çok)\b/.test(s)) return 'TR';
    if (/[çöü]/.test(s) && /\b(bir|ve|bu|için|ile|da|de|ya|ne|ki|biz|sen|ben|kadar|gibi|çok|daha)\b/.test(s)) return 'TR';
    if (/[ąćęłńóśźż]/.test(s)) return 'PL'; // Lehçeye özgü karakterler
    if (/[àáảãạâầấẩẫậăằắẳẵặèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i.test(sample)) return 'VI';
    if (/[ñ¿¡]/.test(s)) return 'ES';
    if (/[ãõ]/.test(s)) return 'PT';
    if (/ß/.test(s)) return 'DE';

    // Latin Alfabesi: Çoklu Kelime Skorlaması (Çakışmaları önlemek için puanlama)
    const scoreMatches = (re) => (s.match(re) || []).length;

    const scores = {
      EN: scoreMatches(/\b(the|and|with|that|this|have|from|they|will|you|are|was|what|when|where|which|who|how|there|their|would|could|should|about|because|these|other|know|think|look|want|just|some|time|into|only|than|then|come|also|back|after|use|two|how|our|work|well|way|even|new|want|because|any|these|give|day|most|us)\b/g),
      TR: scoreMatches(/\b(bir|ve|bu|için|ile|da|de|mi|mı|ne|ya|ki|biz|sen|ben|ama|ise|olarak|kadar|gibi|çok|daha|bunu|şunu|bana|sana|onun|bizi|oldu|olur|etti|yok|var|evet|hayır|neden|nasıl|nerede|kim|zaman)\b/g),
      ES: scoreMatches(/\b(que|con|una|del|por|está|para|como|pero|las|los|este|esta|también|somos|tienen|estamos|bueno|tengo|hacer|tiempo|porque|cuando|todo|donde|quien|sobre|nada|bien|vida|otro|mis|sus)\b/g),
      FR: scoreMatches(/\b(que|les|des|une|est|pas|vous|dans|pour|avec|sur|qui|mais|nous|elle|cette|sont|tout|bien|faire|plus|comme|aussi|leur|autre|peut|fait|temps|sans|mon|ton|son)\b/g),
      DE: scoreMatches(/\b(und|der|die|das|ist|ich|nicht|ein|eine|einen|einem|einer|zu|auf|sie|wir|mit|dem|den|auch|aber|haben|werden|sein|hier|noch|nach|wenn|über|sehr|schon|wird)\b/g),
      PT: scoreMatches(/\b(que|com|não|uma|para|por|em|se|mais|das|dos|está|como|este|esta|também|somos|têm|estamos|muito|agora|porque|quando|tudo|sobre|onde|fazer|isso|aqui|pelo|pela)\b/g),
      IT: scoreMatches(/\b(che|di|del|della|per|con|non|sono|ma|questo|questa|anche|tutto|quando|perché|fare|loro|abbiamo|molto|tutti|cosa|dove|come|dopo|prima|bene)\b/g),
      NL: scoreMatches(/\b(het|een|dat|voor|niet|om|zo|we|er|zijn|hebben|maar|geen|naar|over|deze|door|veel|worden|alles|als|bij|nu|nog)\b/g),
      ID: scoreMatches(/\b(yang|dan|ini|itu|dengan|untuk|tidak|ada|saya|di|ke|dari|kami|mereka|bisa|sudah|akan|juga|kamu|banyak|sangat|oleh|karena|pada|saat)\b/g),
      PL: scoreMatches(/\b(jest|się|nie|tylko|bardzo|jestem|będzie|wszystko|tutaj|teraz|dlaczego|kiedy|gdzie|który|przez|zawsze|dla|oraz|także|mogę|ciebie|mnie|mamy|pana|pani)\b/g),
      VI: scoreMatches(/\b(không|nhưng|với|của|cho|trong|người|có|là|được|này|nhiều|chúng|tôi|anh|em|ông|bà|thì|khi|đã|sẽ|rất)\b/g)
    };

    let bestLang = '??';
    let maxScore = 0;
    for (const [lang, score] of Object.entries(scores)) {
      if (score > maxScore) {
        maxScore = score;
        bestLang = lang;
      }
    }

    if (maxScore >= 2) {
      return bestLang;
    }
  }
  return '??';
}

function buildLabel(langCode, existingList) {
  if (!langCode) return '??';
  const count = existingList.filter(s => s.langCode === langCode).length;
  return count === 0 ? langCode : `${langCode}-${count+1}`;
}

function getLangFlag(langCode) {
  if (!langCode) return '🌐';
  const c = langCode.toUpperCase().slice(0, 2);
  const flags = {
    TR: '🇹🇷', EN: '🇬🇧', ES: '🇪🇸', FR: '🇫🇷', DE: '🇩🇪',
    IT: '🇮🇹', PT: '🇵🇹', RU: '🇷🇺', AR: '🇸🇦', JA: '🇯🇵',
    KO: '🇰🇷', ZH: '🇨🇳', PL: '🇵🇱', NL: '🇳🇱', VI: '🇻🇳',
    ID: '🇮🇩', UK: '🇺🇦', FA: '🇮🇷', HI: '🇮🇳', BN: '🇧🇩',
    SV: '🇸🇪', NO: '🇳🇴', DA: '🇩🇰', FI: '🇫🇮', HU: '🇭🇺',
    CS: '🇨🇿', RO: '🇷🇴', SK: '🇸🇰', BG: '🇧🇬', EL: '🇬🇷'
  };
  return flags[c] || '🌐';
}

// ── Akıllı 20 Saniyelik Dinleme Yönetimi (Güç & CPU Tasarrufu) ──
const activeListenUntil = {}; // tabId → timestamp ms

function startListenWindow(tabId, durationMs = 20_000) {
  if (!tabId || tabId < 0) return;
  activeListenUntil[tabId] = Date.now() + durationMs;

  chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: (dur) => window.postMessage({ action: 'activateInterceptWindow', durationMs: dur }, '*'),
    args: [durationMs]
  }).catch(() => {});

  console.log(`[AltyazıEklentisi] Tab ${tabId} dinleme penceresi ${durationMs/1000} sn açıldı.`);
}

function isListenActive(tabId) {
  const until = activeListenUntil[tabId];
  if (!until) return false;
  if (Date.now() > until) {
    delete activeListenUntil[tabId];
    return false;
  }
  return true;
}

// ── Otomatik Varsayılan Dilleri Ekrana Basma (Popup Açılmadan) ──
function autoApplyIfDefaultLang(tabId, item) {
  if (!tabId || !item || !item.content) return;
  chrome.storage.local.get(['defaultLang1', 'defaultLang2'], (res) => {
    const l1 = (res.defaultLang1 || 'EN').toUpperCase();
    const l2 = (res.defaultLang2 || 'TR').toUpperCase();
    const c = (item.langCode || '').toUpperCase();

    if (c === l1) {
      chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: (content, format, slot, langCode) => {
          window.postMessage({ action: 'applySubtitle', content, format, slot, langCode }, '*');
        },
        args: [item.content, item.format, 'lang1', item.langCode || '']
      }).then(() => {
        chrome.storage.session.get([`sub_${tabId}`], (sRes) => {
          const prev = sRes[`sub_${tabId}`] || {};
          chrome.storage.session.set({ [`sub_${tabId}`]: { ...prev, lang1Code: l1 } });
        });
      }).catch(() => {});
      console.log(`[AltyazıEklentisi] Otomatik 1. Dil (${l1}) uygulandı: Tab ${tabId}`);
    }

    if (c === l2) {
      chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: (content, format, slot, langCode) => {
          window.postMessage({ action: 'applySubtitle', content, format, slot, langCode }, '*');
        },
        args: [item.content, item.format, 'lang2', item.langCode || '']
      }).then(() => {
        chrome.storage.session.get([`sub_${tabId}`], (sRes) => {
          const prev = sRes[`sub_${tabId}`] || {};
          chrome.storage.session.set({ [`sub_${tabId}`]: { ...prev, lang2Code: l2 } });
        });
      }).catch(() => {});
      console.log(`[AltyazıEklentisi] Otomatik 2. Dil (${l2}) uygulandı: Tab ${tabId}`);
    }
  });
}

// ── Otomatik Varsayılan Dilleri Önden Yükleme (YouTube Auto Pre-Fetch) ──
async function autoPreFetchDefaultLangs(tabId, baseSubUrl) {
  if (!tabId || !baseSubUrl || !baseSubUrl.includes('timedtext')) return;

  chrome.storage.local.get(['defaultLang1', 'defaultLang2'], async (res) => {
    const lang1 = (res.defaultLang1 || 'EN').toUpperCase();
    const lang2 = (res.defaultLang2 || 'TR').toUpperCase();
    const targetLangs = [...new Set([lang1, lang2])];

    for (const reqLang of targetLangs) {
      const list = await getSubtitles(tabId);
      const alreadyHas = list.some(s => s.langCode === reqLang);
      if (alreadyHas) continue;

      try {
        let targetUrl = baseSubUrl.replace(/&tlang=[^&]+/, '').replace(/&lang=[^&]+/, '');
        targetUrl += `&tlang=${reqLang.toLowerCase()}&fmt=json3`;

        const response = await fetch(targetUrl, { credentials: 'omit' });
        if (response.ok) {
          const text = await response.text();
          if (isLikelySubtitlePayload(text)) {
            const label = `${getLangFlag(reqLang)} ${reqLang} (Ön-Yükleme)`;
            const item = {
              url: targetUrl,
              content: text,
              format: 'json3',
              langCode: reqLang,
              label,
              source: 'preFetch',
              preview: extractPreview(text),
              cueCount: estimateCueCount(text)
            };
            
            const currentList = await getSubtitles(tabId);
            if (!currentList.some(s => s.langCode === reqLang || s.url === targetUrl)) {
              currentList.push(item);
              await saveSubtitles(tabId, currentList);
              console.log('[AltyazıEklentisi] Varsayılan dil otomatik önden yüklendi:', reqLang, tabId);

              // Popup açılmadan doğrudan videoya bas
              autoApplyIfDefaultLang(tabId, item);

              chrome.runtime.sendMessage({
                action: 'subtitleCaptured',
                tabId: tabId,
                subtitle: { url: targetUrl, label, format: 'json3', langCode: reqLang }
              }).catch(() => {});
            }
          }
        }
      } catch(e) {
        console.warn('[AltyazıEklentisi] Pre-fetch hatası:', reqLang, e.message);
      }
    }
  });
}

// ── Ağ trafiğini izle (20 sn Akıllı Pencere Açıkken) ──
chrome.webRequest.onCompleted.addListener(
  async (details) => {
    if (!details.tabId || details.tabId < 0) return;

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
                  ul.includes('timedtext') || ul.includes('lang=') ||
                  /\/(?:tr|en|fr|de|es|it|pt|ru|ar|ja|ko|zh|pl|nl|vi|id|uk|fa|hi|bn)\/[^/]+\.(?:vtt|srt)/i.test(ul);
    if (!isSub) return;

    const existing = await getSubtitles(details.tabId);
    if (existing.some(s => s.url === url)) return;

    try {
      const res = await fetch(url, { credentials: 'omit' });
      if (!res.ok) return;
      const content = await res.text();
      if (!content || content.trim().length < 20) return;
      if (!isLikelySubtitlePayload(content)) return;

      const langCode = detectLanguage(url, content);
      const nowExisting = await getSubtitles(details.tabId);
      if (nowExisting.some(s => s.url === url || (s.langCode === langCode && s.content === content))) return;

      const format = ul.includes('.vtt') || content.trimStart().startsWith('WEBVTT') ? 'vtt' : 'srt';
      const label  = buildLabel(langCode, nowExisting);

      const newItem = {
        url,
        content,
        format,
        langCode,
        label,
        source: 'webRequest',
        preview: extractPreview(content),
        cueCount: estimateCueCount(content)
      };
      nowExisting.push(newItem);
      await saveSubtitles(details.tabId, nowExisting);

      console.log('[AltyazıEklentisi] Kaydedildi:', label, url.slice(0,60));

      // Varsayılan dili kontrol et ve popup açılmadan otomatik videoya bas
      autoApplyIfDefaultLang(details.tabId, newItem);

      // Varsayılan 2 dili otomatik önden yükle (Pre-fetch)
      autoPreFetchDefaultLangs(details.tabId, url);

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
  chrome.storage.session.remove([`subs_${tabId}`, `sub_${tabId}`]);
  delete activeListenUntil[tabId];
});

// ── Sayfa yenilenince / yeni URL'ye gidilince altyazı cache'ini ve sekme seçimlerini temizle ──
let lastClearTime = {};
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  // Tam sayfa yüklemesi
  if (changeInfo.status === 'loading') {
    const now = Date.now();
    if (lastClearTime[tabId] && now - lastClearTime[tabId] < 1000) return;
    lastClearTime[tabId] = now;

    startListenWindow(tabId, 20_000);

    chrome.storage.session.remove([`subs_${tabId}`, `sub_${tabId}`], () => {
      console.log('[AltyazıEklentisi] Tab', tabId, 'cache ve seçimler temizlendi (sayfa yenileme)');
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
    startListenWindow(tabId, 20_000);
    chrome.storage.session.remove([`subs_${tabId}`, `sub_${tabId}`], () => {
      console.log('[AltyazıEklentisi] Tab', tabId, 'URL değişti, cache ve seçimler sıfırlandı');
    });
    chrome.runtime.sendMessage({ action: 'subtitlesCleared', tabId }).catch(() => {});
    chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: () => window.postMessage({ action: 'clearSubtitles' }, '*')
    }).catch(() => {});
    console.log('[AltyazıEklentisi] Tab', tabId, 'URL değişti, 20 sn pencere açıldı:', changeInfo.url?.slice(0, 60));
  }
});

function secToVttTime(sec) {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const mm = ms % 1000;
  const pad2 = (n) => String(n).padStart(2, '0');
  const pad3 = (n) => String(n).padStart(3, '0');
  return `${pad2(h)}:${pad2(m)}:${pad2(s)}.${pad3(mm)}`;
}

function parseCuesFromContent(content) {
  if (!content) return [];
  if (content.includes('"wireMagic"') || (content.includes('"tStartMs"') && content.includes('"segs"'))) {
    try {
      const obj = JSON.parse(content);
      const events = obj.events || [];
      const cues = [];
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        if (!ev.segs || !Array.isArray(ev.segs)) continue;
        const startMs = ev.tStartMs ?? ev.tOffsetMs ?? 0;
        let durMs   = ev.dDurationMs ?? 0;
        if (durMs <= 0) {
          const nextEv = events[i + 1];
          if (nextEv && (nextEv.tStartMs != null || nextEv.tOffsetMs != null)) {
            const nextStart = nextEv.tStartMs ?? nextEv.tOffsetMs ?? (startMs + 3000);
            durMs = Math.max(1000, nextStart - startMs);
          } else {
            durMs = 3500;
          }
        }
        const rawText = ev.segs.map(s => s.utf8 || '').join('').replace(/\n/g, ' ').trim();
        if (!rawText || rawText === '\n') continue;
        cues.push({ start: startMs / 1000, end: (startMs + durMs) / 1000, text: rawText });
      }
      return cues;
    } catch(e) {}
  }

  // XML format kontrolü
  if (/<text\b|<p\b/i.test(content)) {
    const xmlCues = [];
    const reText = /<text\b[^>]*\bstart=["']([\d\.]+)["'][^>]*\bdur=["']([\d\.]+)["'][^>]*>([\s\S]*?)<\/text>/gi;
    let m;
    while ((m = reText.exec(content)) !== null) {
      const start = parseFloat(m[1]);
      const dur = parseFloat(m[2]);
      const text = (m[3] || '').replace(/<[^>]+>/g, '').trim();
      if (text && !isNaN(start) && !isNaN(dur)) xmlCues.push({ start, end: start + dur, text });
    }
    if (xmlCues.length > 0) return xmlCues;
  }

  const cues = [];
  const normalized = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n\s*\n/);
  for (const block of blocks) {
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
    const timeLineIdx = lines.findIndex(l => l.includes('-->'));
    if (timeLineIdx !== -1) {
      const timeLine = lines[timeLineIdx];
      const m = timeLine.match(/(\d{1,2}:\d{2}:\d{2}[.,]\d+|\d{1,2}:\d{2}[.,]\d+)\s*-->\s*(\d{1,2}:\d{2}:\d{2}[.,]\d+|\d{1,2}:\d{2}[.,]\d+)/);
      if (m) {
        const parseT = (str) => {
          const parts = str.replace(',', '.').split(':');
          if (parts.length === 3) return parseFloat(parts[0])*3600 + parseFloat(parts[1])*60 + parseFloat(parts[2]);
          if (parts.length === 2) return parseFloat(parts[0])*60 + parseFloat(parts[1]);
          return 0;
        };
        const start = parseT(m[1]);
        const end = parseT(m[2]);
        const textLines = lines.slice(timeLineIdx + 1).filter(l => !/^\d+$/.test(l));
        const text = textLines.join(' ').replace(/<[^>]+>/g, '').trim();
        if (text && end > start) {
          cues.push({ start, end, text });
        }
      }
    }
  }
  return cues;
}

function buildVTTFromCues(cues) {
  let vtt = 'WEBVTT\n\n';
  cues.forEach((cue, i) => {
    vtt += `${i + 1}\n${secToVttTime(cue.start)} --> ${secToVttTime(cue.end)}\n${cue.text}\n\n`;
  });
  return vtt;
}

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

  // ── Sitede Desteklenen Dili Uygula (İstek Üzerine Fetch) ──
  if (msg.action === 'applySubtitleByLang') {
    const tabId = msg.tabId;
    const reqLang = (msg.langCode || '').toUpperCase();
    const slot = msg.slot;

    (async () => {
      let list = await getSubtitles(tabId);
      let match = list.find(s => s.langCode === reqLang);

      // ── İstek üzerine doğrudan YouTube/Sunucudan o dili fetch et ──
      if (!match) {
        const baseSub = list.find(s => s.url && s.url.startsWith('http'));
        if (baseSub) {
          try {
            let targetUrl = baseSub.url;
            if (targetUrl.includes('timedtext')) {
              targetUrl = targetUrl.replace(/&tlang=[^&]+/, '').replace(/&lang=[^&]+/, '');
              targetUrl += `&tlang=${reqLang.toLowerCase()}&fmt=json3`;
            }
            const res = await fetch(targetUrl, { credentials: 'omit' });
            if (res.ok) {
              const text = await res.text();
              if (isLikelySubtitlePayload(text)) {
                const label = `${getLangFlag(reqLang)} ${reqLang} (Otomatik Fetch)`;
                match = {
                  url: targetUrl,
                  content: text,
                  format: text.includes('"wireMagic"') || text.includes('"tStartMs"') ? 'json3' : 'vtt',
                  langCode: reqLang,
                  label,
                  source: 'onDemandFetch',
                  preview: extractPreview(text),
                  cueCount: estimateCueCount(text)
                };
                list.push(match);
                await saveSubtitles(tabId, list);
                console.log('[AltyazıEklentisi] İstek üzerine dili indirme başarılı:', reqLang);
              }
            }
          } catch(e) {
            console.warn('[AltyazıEklentisi] İndirme başarısız oldu:', e.message);
          }
        }
      }

      // Bulunan veya üretilen altyazıyı uygula
      if (match) {
        let content = match.content;
        if (!content && match.url) {
          try {
            const res = await fetch(match.url, { credentials: 'omit' });
            if (res.ok) content = await res.text();
          } catch(e) {}
        }
        if (content) {
          chrome.scripting.executeScript({
            target: { tabId, allFrames: true },
            func: (content, format, slot, langCode) => {
              window.postMessage({ action: 'applySubtitle', content, format, slot, langCode }, '*');
            },
            args: [content, match.format, slot, match.langCode]
          }).then(() => sendResponse({ success: true, cueCount: match.cueCount }))
            .catch(e => sendResponse({ success: false, error: e.message }));
          return;
        }
      }

      sendResponse({ success: false, error: 'Altyazı bulunamadı ve çevrilemedi' });
    })();

    return true;
  }

  if (msg.action === 'triggerListenWindow') {
    const tabId = msg.tabId || sender.tab?.id;
    if (tabId) {
      startListenWindow(tabId, 20_000);
    }
    return true;
  }

  if (msg.action === 'triggerPreFetchDefaults') {
    const tabId = sender.tab?.id;
    if (tabId && msg.baseUrl) {
      autoPreFetchDefaultLangs(tabId, msg.baseUrl);
    }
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

    const url       = msg.url || '';
    let content     = msg.content || '';
    const format    = msg.format || 'srt';
    const reqLang   = msg.langCode || '';
    const labelName = msg.labelName || '';

    getSubtitles(tabId).then(async (existing) => {
      if (existing.some(s => s.url === url)) return;

      // İçerik boşsa (ör. YouTube metadata taramasından geldiyse) arka planda fetch et
      if ((!content || content.trim().length < 20) && url) {
        try {
          let fetchUrl = url;
          if (!fetchUrl.includes('fmt=')) {
            fetchUrl += (fetchUrl.includes('?') ? '&' : '?') + 'fmt=json3';
          }
          const res = await fetch(fetchUrl, { credentials: 'omit' });
          if (res.ok) {
            content = await res.text();
          }
        } catch(e) {
          console.warn('[AltyazıEklentisi] Arka plan fetch hatası:', url.slice(0, 60), e.message);
          return;
        }
      }

      if (!content || content.trim().length < 20) return;
      if (!isLikelySubtitlePayload(content)) return;

      const fingerprint = content.trim().slice(0, 200);

      // reqLang normalization: e.g. "fr-FR" -> "FR", "es-419" -> "ES", "por" -> "PT", "pol" -> "PL"
      let normLang = '';
      if (reqLang) {
        const rawCode = reqLang.toLowerCase().split(/[-_]/)[0];
        normLang = ISO3TO2[rawCode] || (KNOWN_LANG_CODES.has(rawCode) ? rawCode.toUpperCase() : '');
      }
      const langCode = normLang || detectLanguage(url, content);

      if (existing.some(s => s.langCode === langCode && s.content === content)) return;

      const label = labelName ? `${getLangFlag(langCode)} ${labelName}` : buildLabel(langCode, existing);

      const interceptedItem = {
        url,
        content,
        format: content.includes('"wireMagic"') || (content.includes('"tStartMs"') && content.includes('"segs"')) ? 'json3' : format,
        langCode,
        label,
        fingerprint,
        source: 'intercept',
        preview: extractPreview(content),
        cueCount: estimateCueCount(content)
      };
      existing.push(interceptedItem);
      await saveSubtitles(tabId, existing);

      console.log('[AltyazıEklentisi] Intercept kaydedildi:', label, url.slice(0, 60));

      // Varsayılan dili kontrol et ve popup açılmadan otomatik videoya bas
      autoApplyIfDefaultLang(tabId, interceptedItem);

      // Varsayılan 2 dili otomatik önden yükle (Pre-fetch)
      autoPreFetchDefaultLangs(tabId, url);

      chrome.runtime.sendMessage({
        action: 'subtitleCaptured',
        tabId: tabId,
        subtitle: { url, label, format, langCode }
      }).catch(() => {});
    });

    return true;
  }
});
