// ── 20 Dil (dünyada en çok konuşulan) ──
const LANGUAGES = [
  { code: 'TR', name: 'Türkçe'       , flag: '🇹🇷' },
  { code: 'EN', name: 'İngilizce'    , flag: '🇬🇧' },
  { code: 'ZH', name: 'Çince'        , flag: '🇨🇳' },
  { code: 'HI', name: 'Hintçe'       , flag: '🇮🇳' },
  { code: 'ES', name: 'İspanyolca'   , flag: '🇪🇸' },
  { code: 'FR', name: 'Fransızca'    , flag: '🇫🇷' },
  { code: 'AR', name: 'Arapça'       , flag: '🇸🇦' },
  { code: 'BN', name: 'Bengalce'     , flag: '🇧🇩' },
  { code: 'RU', name: 'Rusça'        , flag: '🇷🇺' },
  { code: 'PT', name: 'Portekizce'   , flag: '🇧🇷' },
  { code: 'ID', name: 'Endonezce'    , flag: '🇮🇩' },
  { code: 'DE', name: 'Almanca'      , flag: '🇩🇪' },
  { code: 'JA', name: 'Japonca'      , flag: '🇯🇵' },
  { code: 'KO', name: 'Korece'       , flag: '🇰🇷' },
  { code: 'IT', name: 'İtalyanca'    , flag: '🇮🇹' },
  { code: 'VI', name: 'Vietnamca'    , flag: '🇻🇳' },
  { code: 'PL', name: 'Lehçe'        , flag: '🇵🇱' },
  { code: 'NL', name: 'Hollandaca'   , flag: '🇳🇱' },
  { code: 'FA', name: 'Farsça'       , flag: '🇮🇷' },
  { code: 'UK', name: 'Ukraynaca'    , flag: '🇺🇦' },
];

const LANG_MAP = Object.fromEntries(LANGUAGES.map(l => [l.code, l]));

// ── State ──
let currentTabId  = null;
let capturedList  = [];   // [{url, label, langCode, format}]
let lang1Code     = null; // seçili Dil 1 kodu
let lang2Code     = null; // seçili Dil 2 kodu
let activeSlot    = null; // hangi slot için picker açık: 1 veya 2

// ── DOM ──
const langBtn1          = document.getElementById('langBtn1');
const langBtn2          = document.getElementById('langBtn2');
const langLabel1        = document.getElementById('langLabel1');
const langLabel2        = document.getElementById('langLabel2');
const status1           = document.getElementById('status1');
const status2           = document.getElementById('status2');
const clear1Btn         = document.getElementById('clear1');
const clear2Btn         = document.getElementById('clear2');
const capturedInfo      = document.getElementById('captured-info');
const refreshBtn        = document.getElementById('refreshBtn');
const clearAllBtn       = document.getElementById('clearAllBtn');
const reloadPageBtn     = document.getElementById('reloadPageBtn');
const langPicker        = document.getElementById('lang-picker');
const langGrid          = document.getElementById('lang-grid');
const closePicker       = document.getElementById('closePicker');

// ── Dil butonlarını güncelle ──
function updateButtons() {
  const l1 = LANG_MAP[lang1Code];
  const l2 = LANG_MAP[lang2Code];

  const hasSub1 = lang1Code && findSubtitle(lang1Code, 1) !== -1;
  const hasSub2 = lang2Code && findSubtitle(lang2Code, 2) !== -1;

  langLabel1.textContent = l1 ? `${l1.flag} ${l1.name} ▼` : 'Dil Seç ▼';
  langLabel2.textContent = l2 ? `${l2.flag} ${l2.name} ▼` : 'Dil Seç ▼';

  clear1Btn.className = (l1 && hasSub1) ? 'clear-btn' : 'clear-btn hidden';
  clear2Btn.className = (l2 && hasSub2) ? 'clear-btn' : 'clear-btn hidden';
}

// ── Yakalanan altyazı bilgisi ──
function updateCapturedInfo() {
  if (!capturedList.length) {
    capturedInfo.textContent = '⏳ Altyazı bekleniyor... Sayfayı yenileyin veya videoyu oynatın.';
    capturedInfo.style.color = '#888';
    return;
  }
  const known   = capturedList.filter(s => s.langCode && s.langCode !== '??');
  const unknown = capturedList.filter(s => !s.langCode || s.langCode === '??');

  const codes  = [...new Set(known.map(s => s.langCode))];
  const labels = codes.map(c => (LANG_MAP[c]?.flag || '') + ' ' + (LANG_MAP[c]?.name || c)).join(', ');

  let txt = `✅ Yakalanan: ${labels || '—'}`;
  if (unknown.length) txt += `  •  ⚠️ ${unknown.length} tespit edilemeyen`;

  capturedInfo.textContent = txt;
  capturedInfo.style.color = unknown.length ? '#ffaa44' : '#55cc88';
}

// ── Background'dan altyazıları yükle ──
function loadCaptured(cb) {
  if (currentTabId) {
    chrome.runtime.sendMessage({ action: 'triggerListenWindow', tabId: currentTabId }).catch(() => {});
  }
  chrome.runtime.sendMessage({ action: 'getCapturedSubtitles', tabId: currentTabId }, (res) => {
    if (chrome.runtime.lastError) { capturedList = []; updateCapturedInfo(); if (cb) cb(); return; }
    capturedList = (res?.subtitles) || [];
    updateCapturedInfo();
    updateButtons();
    if (cb) cb();
  });
}

const ISO3TO2_MAP = {
  TUR:'TR', ENG:'EN', SPA:'ES', FRA:'FR', FRE:'FR', DEU:'DE', GER:'DE',
  ITA:'IT', POR:'PT', RUS:'RU', ARA:'AR', JPN:'JA', KOR:'KO', ZHO:'ZH',
  CHI:'ZH', CMN:'ZH', YUE:'ZH', HIN:'HI', BEN:'BN', POL:'PL', NLD:'NL',
  DUT:'NL', IND:'ID', VIE:'VI', FAS:'FA', PER:'FA', UKR:'UK', SWE:'SV',
  NOR:'NO', DAN:'DA', FIN:'FI', ELL:'EL', GRE:'EL', RON:'RO', RUM:'RO',
  CES:'CS', CZE:'CS', HUN:'HU', BUL:'BG', SRP:'SR', SRB:'SR', HEB:'HE'
};

function normCode(code) {
  if (!code) return '';
  const u = code.trim().toUpperCase();
  return ISO3TO2_MAP[u] || u.slice(0, 2);
}

// ── Dil için yakalanan altyazıyı bul ──
function findSubtitle(langCode, slot = null) {
  const targetNorm = normCode(langCode);
  const byScore = (arr) => arr
    .map((s, i) => ({ i, s }))
    .sort((a, b) => (b.s.cueCount || 0) - (a.s.cueCount || 0));

  let candidates = capturedList.filter(s => normCode(s.langCode) === targetNorm);
  if (candidates.length) return byScore(candidates).map(x => capturedList.indexOf(x.s))[0];

  candidates = capturedList.filter(s =>
    (s.label && normCode(s.label) === targetNorm) ||
    (s.label && s.label.toUpperCase().startsWith(targetNorm)) ||
    (s.langCode && s.langCode.toUpperCase().startsWith(targetNorm))
  );
  if (candidates.length) return byScore(candidates).map(x => capturedList.indexOf(x.s))[0];

  return -1;
}

// ── Altyazı seç ve uygula ──
function applyLang(slot, langCode) {
  const statusEl = slot === 1 ? status1 : status2;
  const slotKey  = slot === 1 ? 'lang1' : 'lang2';

  const idx = findSubtitle(langCode, slot);
  if (idx === -1) {
    statusEl.textContent = '⚠️ Bu dil dosyası mevcut değil, eklenemedi.';
    statusEl.style.color = '#ff6666';
    setTimeout(() => {
      if (statusEl.textContent.includes('mevcut değil')) {
        statusEl.textContent = '';
      }
    }, 3500);
    return;
  }

  if (slot === 1) { lang1Code = langCode; }
  else            { lang2Code = langCode; }

  saveState();
  updateButtons();

  chrome.runtime.sendMessage({
    action: 'applySubtitle', tabId: currentTabId, index: idx, slot: slotKey
  }, (res) => {
    if (chrome.runtime.lastError || !res?.success) {
      statusEl.textContent = `⚠️ Hata: ${res?.error || 'Bilinmiyor'}`;
      statusEl.style.color = '#ff6666';
    } else {
      const l = LANG_MAP[langCode];
      const sub = capturedList[idx];
      const meta = sub?.cueCount ? ` (${sub.cueCount} cue)` : '';
      statusEl.textContent = `✅ ${l?.flag || ''} ${l?.name || langCode} eklendi!${meta}`;
      statusEl.style.color = '#55cc88';
      setTimeout(() => {
        if (statusEl.textContent.includes('eklendi')) {
          statusEl.textContent = '';
        }
      }, 3000);
    }
  });
}

// ── Dil seçici aç ──
function openPicker(slot) {
  activeSlot = slot;
  langGrid.innerHTML = '';

  LANGUAGES.forEach(lang => {
    const btn      = document.createElement('button');
    const isAvail  = findSubtitle(lang.code, slot) !== -1;
    const isCurrent = slot === 1 ? lang1Code === lang.code : lang2Code === lang.code;
    const isActive  = isCurrent && isAvail;

    btn.className = 'lang-option' + (isActive ? ' selected' : '') + (isAvail ? ' available' : '');

    btn.innerHTML = `
      <span class="l-flag">${lang.flag}</span>
      <span class="l-name">${lang.name}</span>
      <span class="l-code">${lang.code}</span>
      ${isAvail ? '<span class="avail-dot"></span>' : ''}
    `;
    btn.onclick = () => {
      applyLang(slot, lang.code);
      langPicker.classList.add('hidden');
    };
    langGrid.appendChild(btn);
  });

  langPicker.classList.remove('hidden');
}

langBtn1.onclick = () => { loadCaptured(() => openPicker(1)); };
langBtn2.onclick = () => { loadCaptured(() => openPicker(2)); };
closePicker.onclick = () => langPicker.classList.add('hidden');

// ── Temizle ──
function clearSlot(slot) {
  const slotKey = slot === 1 ? 'lang1' : 'lang2';
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (!tabs[0]) return;
    chrome.scripting.executeScript({
      target: { tabId: tabs[0].id, allFrames: true },
      func: (s) => window.postMessage({ action: 'applySubtitle', content: '', format: 'srt', slot: s }, '*'),
      args: [slotKey]
    });
  });
  if (slot === 1) { lang1Code = null; status1.textContent = ''; }
  else            { lang2Code = null; status2.textContent = ''; }
  saveState();
  updateButtons();
}

clear1Btn.onclick = () => clearSlot(1);
clear2Btn.onclick = () => clearSlot(2);

reloadPageBtn.onclick = () => {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (tabs[0]) chrome.tabs.reload(tabs[0].id);
  });
  window.close();
};

refreshBtn.onclick = () => {
  loadCaptured(() => {
    if (lang1Code && findSubtitle(lang1Code, 1) !== -1) applyLang(1, lang1Code);
    if (lang2Code && findSubtitle(lang2Code, 2) !== -1) applyLang(2, lang2Code);
  });
};

clearAllBtn.onclick = () => {
  lang1Code = null; lang2Code = null;
  status1.textContent = ''; status2.textContent = '';
  saveState(); updateButtons();
  chrome.runtime.sendMessage({ action: 'clearSubtitles', tabId: currentTabId });
};

// ── Storage (Session + Local Kalıcı Varsayılan Diller) ──
function saveState() {
  chrome.storage.session.set({
    [`sub_${currentTabId}`]: { lang1Code, lang2Code }
  });
  if (lang1Code || lang2Code) {
    const l1 = lang1Code || 'EN';
    const l2 = lang2Code || 'TR';
    chrome.storage.local.set({
      defaultLang1: l1,
      defaultLang2: l2
    });
    if (currentTabId) {
      chrome.scripting.executeScript({
        target: { tabId: currentTabId, allFrames: true },
        func: (l1, l2) => {
          try { localStorage.setItem('__dual_sub_saved_langs', JSON.stringify({ lang1: l1, lang2: l2 })); } catch(e) {}
          window.postMessage({ action: 'setDefaultLangs', lang1: l1, lang2: l2 }, '*');
        },
        args: [l1, l2]
      }).catch(() => {});
    }
  }
}

function restoreState(cb) {
  chrome.storage.session.get([`sub_${currentTabId}`], (res) => {
    const s = res[`sub_${currentTabId}`] || {};
    if (s.lang1Code || s.lang2Code) {
      lang1Code = s.lang1Code || null;
      lang2Code = s.lang2Code || null;
      if (cb) cb();
    } else {
      // Kalıcı varsayılan dilleri oku (Varsayılan: EN ve TR)
      chrome.storage.local.get(['defaultLang1', 'defaultLang2'], (loc) => {
        const def1 = loc.defaultLang1 || 'EN';
        const def2 = loc.defaultLang2 || 'TR';

        const has1 = findSubtitle(def1, 1) !== -1;
        const has2 = findSubtitle(def2, 2) !== -1;

        lang1Code = has1 ? def1 : null;
        lang2Code = has2 ? def2 : null;
        if (has1 || has2) {
          saveState();
        }
        if (cb) cb();
      });
    }
  });
}

// ── Yeni altyazı yakalandığında / temizlenince ──
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.action === 'subtitleCaptured' && msg.tabId === currentTabId) {
    loadCaptured(() => {
      chrome.storage.local.get(['defaultLang1', 'defaultLang2'], (loc) => {
        const def1 = loc.defaultLang1 || 'EN';
        const def2 = loc.defaultLang2 || 'TR';

        if (!lang1Code && findSubtitle(def1, 1) !== -1) {
          applyLang(1, def1);
        } else if (lang1Code && findSubtitle(lang1Code, 1) !== -1 && !status1.textContent.includes('✅')) {
          applyLang(1, lang1Code);
        }

        if (!lang2Code && findSubtitle(def2, 2) !== -1) {
          applyLang(2, def2);
        } else if (lang2Code && findSubtitle(lang2Code, 2) !== -1 && !status2.textContent.includes('✅')) {
          applyLang(2, lang2Code);
        }
      });
    });
  }

  if (msg.action === 'subtitlesCleared' && msg.tabId === currentTabId) {
    capturedList = [];
    lang1Code = null;
    lang2Code = null;
    updateCapturedInfo();
    updateButtons();
    status1.textContent = '';
    status2.textContent = '';
  }
});

// ── Başlat ──
chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
  if (!tabs[0]) return;
  currentTabId = tabs[0].id;
  loadCaptured(() => {
    restoreState(() => {
      updateButtons();
      if (lang1Code && findSubtitle(lang1Code, 1) !== -1) applyLang(1, lang1Code);
      if (lang2Code && findSubtitle(lang2Code, 2) !== -1) applyLang(2, lang2Code);
    });
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (tabId !== currentTabId) return;

  if (changeInfo.status === 'complete') {
    setTimeout(() => {
      loadCaptured(() => {
        restoreState(() => {
          updateButtons();
          if (lang1Code && findSubtitle(lang1Code, 1) !== -1) applyLang(1, lang1Code);
          if (lang2Code && findSubtitle(lang2Code, 2) !== -1) applyLang(2, lang2Code);
        });
      });
    }, 800);
  }
});