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

  langLabel1.textContent = l1 ? `${l1.flag} ${l1.name} ▼` : 'Dil Seç ▼';
  langLabel2.textContent = l2 ? `${l2.flag} ${l2.name} ▼` : 'Dil Seç ▼';

  clear1Btn.className = l1 ? 'clear-btn' : 'clear-btn hidden';
  clear2Btn.className = l2 ? 'clear-btn' : 'clear-btn hidden';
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
  chrome.runtime.sendMessage({ action: 'getCapturedSubtitles', tabId: currentTabId }, (res) => {
    if (chrome.runtime.lastError) { capturedList = []; updateCapturedInfo(); if (cb) cb(); return; }
    capturedList = (res?.subtitles) || [];
    updateCapturedInfo();
    if (cb) cb();
  });
}

// ── Dil için yakalanan altyazıyı bul ──
function findSubtitle(langCode, slot = null) {
  // Aynı dilde birden fazla kayıt varsa en yüksek cueCount olanı seç
  const byScore = (arr) => arr
    .map((s, i) => ({ i, s }))
    .sort((a, b) => (b.s.cueCount || 0) - (a.s.cueCount || 0));

  // 1. Tam eşleşme
  let candidates = capturedList.filter(s => s.langCode === langCode);
  if (candidates.length) return byScore(candidates).map(x => capturedList.indexOf(x.s))[0];

  // 2. Prefix eşleşme: TR-2 gibi
  candidates = capturedList.filter(s => s.label && s.label.startsWith(langCode));
  if (candidates.length) return byScore(candidates).map(x => capturedList.indexOf(x.s))[0];

  // 2b. EN-US / en_GB gibi kod türevleri
  candidates = capturedList.filter(s => (s.langCode || '').toUpperCase().startsWith(langCode));
  if (candidates.length) return byScore(candidates).map(x => capturedList.indexOf(x.s))[0];

  // 3. Tespit edilemeyen (??) altyazılar için fallback
  if (langCode === 'EN' || langCode === 'TR') {
    const otherCode = slot === 1 ? lang2Code : lang1Code;
    const otherIdx  = otherCode ? (
      capturedList.findIndex(s =>
        s.langCode === otherCode ||
        (s.label && s.label.startsWith(otherCode)) ||
        (s.langCode || '').toUpperCase().startsWith(otherCode)
      )
    ) : -1;
    const found = capturedList.find((s, i) =>   // DÜZELTME: 'let' → 'const' ile düzgün kapsamda tanımlandı
      (s.langCode === '??' || !s.langCode) && i !== otherIdx
    );
    if (found) return capturedList.indexOf(found);
  }

  return -1;
}

// ── Altyazı seç ve uygula ──
function applyLang(slot, langCode) {
  if (slot === 1) { lang1Code = langCode; }
  else            { lang2Code = langCode; }

  saveState();
  updateButtons();

  const statusEl = slot === 1 ? status1 : status2;
  const slotKey  = slot === 1 ? 'lang1' : 'lang2';

  const idx = findSubtitle(langCode, slot);
  if (idx === -1) {
    // Ağdan yakalanmadıysa sayfadaki textTracks üzerinden dene
    chrome.runtime.sendMessage({
      action: 'applySubtitleByLang', tabId: currentTabId, langCode, slot: slotKey
    }, (res) => {
      if (chrome.runtime.lastError || !res?.success) {
        statusEl.textContent = '⚠️ Bu dil henüz yakalanamadı. Videoyu oynatıp Yenile\'ye basın.';
        statusEl.style.color = '#ff9944';
      } else {
        const l = LANG_MAP[langCode];
        const meta = res?.cueCount ? ` (${res.cueCount} cue, textTrack)` : ' (textTrack)';
        statusEl.textContent = `✅ ${l?.flag || ''} ${l?.name || langCode} eklendi!${meta}`;
        statusEl.style.color = '#55cc88';
        setTimeout(() => { statusEl.textContent = ''; }, 3000);
      }
    });
    return;
  }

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
      setTimeout(() => { statusEl.textContent = ''; }, 3000);
    }
  });
}

// ── Dil seçici aç ──
function openPicker(slot) {
  activeSlot = slot;
  langGrid.innerHTML = '';

  LANGUAGES.forEach(lang => {
    const btn     = document.createElement('button');
    const isActive = slot === 1 ? lang1Code === lang.code : lang2Code === lang.code;
    const isAvail  = findSubtitle(lang.code, slot) !== -1;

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
    if (lang1Code) applyLang(1, lang1Code);
    if (lang2Code) applyLang(2, lang2Code);
  });
};

clearAllBtn.onclick = () => {
  lang1Code = null; lang2Code = null;
  status1.textContent = ''; status2.textContent = '';
  saveState(); updateButtons();
  chrome.runtime.sendMessage({ action: 'clearSubtitles', tabId: currentTabId });
};

// ── Session storage ──
function saveState() {
  chrome.storage.session.set({
    [`sub_${currentTabId}`]: { lang1Code, lang2Code }
  });
}
function restoreState(cb) {
  chrome.storage.session.get([`sub_${currentTabId}`], (res) => {
    const s = res[`sub_${currentTabId}`] || {};
    lang1Code = s.lang1Code || null;
    lang2Code = s.lang2Code || null;
    cb();
  });
}

// ── Yeni altyazı yakalandığında / temizlenince ──
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.action === 'subtitleCaptured' && msg.tabId === currentTabId) {
    loadCaptured(() => {
      // Seçili dil yeni yakalandıysa otomatik uygula
      if (lang1Code && findSubtitle(lang1Code, 1) !== -1 && !status1.textContent.includes('✅')) applyLang(1, lang1Code);
      if (lang2Code && findSubtitle(lang2Code, 2) !== -1 && !status2.textContent.includes('✅')) applyLang(2, lang2Code);
    });
  }

  // Sayfa yenilendi / navigate edildi → captured listesini sıfırla,
  // dil seçimlerini KORU (kullanıcı tekrar seçmek zorunda kalmasın)
  if (msg.action === 'subtitlesCleared' && msg.tabId === currentTabId) {
    capturedList = [];
    updateCapturedInfo();
    status1.textContent = '';
    status2.textContent = '';
  }
});

// ── Başlat ──
chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
  if (!tabs[0]) return;
  currentTabId = tabs[0].id;
  restoreState(() => {
    updateButtons();
    loadCaptured(() => {
      // Daha önce seçilmişse yeniden uygula
      if (lang1Code) applyLang(1, lang1Code);
      if (lang2Code) applyLang(2, lang2Code);
    });
  });
});

// ── Popup açıkken tab yüklenince (sayfa yenilendi / geçiş yapıldı) ──
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (tabId !== currentTabId) return;

  if (changeInfo.status === 'complete') {
    // Sayfa tamamen yüklendi: kısa bekleme sonrası altyazıları yenile
    setTimeout(() => {
      loadCaptured(() => {
        if (lang1Code && findSubtitle(lang1Code, 1) !== -1) applyLang(1, lang1Code);
        if (lang2Code && findSubtitle(lang2Code, 2) !== -1) applyLang(2, lang2Code);
      });
    }, 800);
  }
});