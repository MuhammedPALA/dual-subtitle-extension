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
const langBtn1     = document.getElementById('langBtn1');
const langBtn2     = document.getElementById('langBtn2');
const langLabel1   = document.getElementById('langLabel1');
const langLabel2   = document.getElementById('langLabel2');
const status1      = document.getElementById('status1');
const status2      = document.getElementById('status2');
const clear1Btn    = document.getElementById('clear1');
const clear2Btn    = document.getElementById('clear2');
const capturedInfo = document.getElementById('captured-info');
const refreshBtn   = document.getElementById('refreshBtn');
const clearAllBtn  = document.getElementById('clearAllBtn');
const langPicker   = document.getElementById('lang-picker');
const langGrid     = document.getElementById('lang-grid');
const closePicker  = document.getElementById('closePicker');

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
  const codes = [...new Set(capturedList.map(s => s.langCode).filter(Boolean))];
  const labels = codes.map(c => (LANG_MAP[c]?.flag || '') + ' ' + (LANG_MAP[c]?.name || c)).join(', ');
  capturedInfo.textContent = `✅ Yakalanan: ${labels}`;
  capturedInfo.style.color = '#55cc88';
}

// ── Background'dan altyazıları yükle ──
function loadCaptured(cb) {
  chrome.runtime.sendMessage({ action: 'getCapturedSubtitles', tabId: currentTabId }, (res) => {
    if (chrome.runtime.lastError) { capturedList = []; if (cb) cb(); return; }
    capturedList = (res?.subtitles) || [];
    updateCapturedInfo();
    if (cb) cb();
  });
}

// ── Dil için yakalanan altyazıyı bul ──
function findSubtitle(langCode) {
  // Tam eşleşme
  let found = capturedList.find(s => s.langCode === langCode);
  if (!found) {
    // Prefix eşleşme: TR-2 gibi
    found = capturedList.find(s => s.label && s.label.startsWith(langCode));
  }
  return found ? capturedList.indexOf(found) : -1;
}

// ── Altyazı seç ve uygula ──
function applyLang(slot, langCode) {
  if (slot === 1) { lang1Code = langCode; }
  else            { lang2Code = langCode; }

  saveState();
  updateButtons();

  const statusEl = slot === 1 ? status1 : status2;
  const slotKey  = slot === 1 ? 'lang1' : 'lang2';

  const idx = findSubtitle(langCode);
  if (idx === -1) {
    statusEl.textContent = '⚠️ Bu dil henüz yakalanamadı. Videoyu oynatıp Yenile\'ye basın.';
    statusEl.style.color = '#ff9944';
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
      statusEl.textContent = `✅ ${l?.flag || ''} ${l?.name || langCode} eklendi!`;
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
    const btn = document.createElement('button');
    const isActive = slot === 1 ? lang1Code === lang.code : lang2Code === lang.code;
    const isAvail  = findSubtitle(lang.code) !== -1;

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

// ── Yeni altyazı yakalandığında ──
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.action === 'subtitleCaptured' && msg.tabId === currentTabId) {
    loadCaptured(() => {
      // Seçili dil yeni yakalandıysa otomatik uygula
      if (lang1Code && findSubtitle(lang1Code) !== -1 && !status1.textContent.includes('✅')) applyLang(1, lang1Code);
      if (lang2Code && findSubtitle(lang2Code) !== -1 && !status2.textContent.includes('✅')) applyLang(2, lang2Code);
    });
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