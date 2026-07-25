// background.js — service worker (MV3)
// Живёт между сессиями попапа: принимает сообщения от content.js,
// сохраняет лог и аккаунты в chrome.storage.local.

const MAX_LOG = 300; // максимум строк лога в storage

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const logTypes = ['LOG', 'LOG_OK', 'LOG_ERR', 'LOG_SYS', 'LOG_WARN'];

  if (logTypes.includes(msg.type)) {
    // Добавить строку лога в storage
    chrome.storage.local.get(['logLines'], (data) => {
      const lines = data.logLines || [];
      lines.push({ type: msg.type, text: msg.text, ts: Date.now() });
      if (lines.length > MAX_LOG) lines.splice(0, lines.length - MAX_LOG);
      chrome.storage.local.set({ logLines: lines });
    });
  }

  if (msg.type === 'ACCOUNT_SAVED' && msg.line && msg.base) {
    chrome.storage.local.get(['accounts'], (data) => {
      const accounts = data.accounts || {};
      if (!accounts[msg.base]) accounts[msg.base] = [];
      if (!accounts[msg.base].includes(msg.line)) {
        accounts[msg.base].push(msg.line);
        chrome.storage.local.set({ accounts });
      }
    });
  }

  if (msg.type === 'DONE') {
    chrome.storage.local.set({ running: false });
    if (msg.accountsByBase) {
      chrome.storage.local.get(['accounts'], (data) => {
        const accounts = data.accounts || {};
        for (const [base, lines] of Object.entries(msg.accountsByBase)) {
          if (!accounts[base]) accounts[base] = [];
          for (const l of lines) if (!accounts[base].includes(l)) accounts[base].push(l);
        }
        chrome.storage.local.set({ accounts });
      });
    }
  }

  if (msg.type === 'ERROR') {
    chrome.storage.local.set({ running: false });
  }

  // COUNTER — сохраняем последний статус
  if (msg.type === 'COUNTER') {
    chrome.storage.local.set({ lastCounter: msg.text });
  }

  sendResponse({ ok: true });
  return true;
});

// При старте расширения — сбросить флаг running на случай краша
chrome.runtime.onStartup.addListener(() => {
  chrome.storage.local.set({ running: false });
});
