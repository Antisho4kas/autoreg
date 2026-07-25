// popup.js

// ── Элементы: регистрация ─────────────────────────────────────────────────────
const btnStart         = document.getElementById('btn-start');
const btnStop          = document.getElementById('btn-stop');
const btnClear         = document.getElementById('btn-clear');
const btnDownload      = document.getElementById('btn-download');
const btnResetAccounts = document.getElementById('btn-reset-accounts');
const confirmOverlay   = document.getElementById('confirm-overlay');
const confirmYes       = document.getElementById('confirm-yes');
const confirmNo        = document.getElementById('confirm-no');
const logEl       = document.getElementById('log');
const counterEl   = document.getElementById('counter');
const dotEl       = document.getElementById('dot');
const slider1     = document.getElementById('slider1');
const num1        = document.getElementById('num1');
const preview     = document.getElementById('preview');
const delayInput  = document.getElementById('delay');
const siteBadge   = document.getElementById('site-badge');
const siteText    = document.getElementById('site-text');
const acCount     = document.getElementById('accounts-count');
const emailDomain = document.getElementById('email-domain');

// ── Элементы: аккаунты ───────────────────────────────────────────────────────
const btnScan     = document.getElementById('btn-scan');
const btnDelSel   = document.getElementById('btn-del-sel');
const btnResetSel = document.getElementById('btn-reset-sel');
const accInfo     = document.getElementById('acc-info');
const accFilter   = document.getElementById('acc-filter');
const accList     = document.getElementById('acc-list');
const accProgress = document.getElementById('acc-progress');

const MAX_LOG = 300;
// Проверяет что hostname относится к AWS/Amazon консоли
function isAwsHost(hostname) {
  return hostname.includes('aws') || hostname.includes('amazon');
}

let sessionAccounts = {};
let scannedUsers    = [];  // [{username, status}]
let selectedUsers   = new Set();

// ── Tabs ──────────────────────────────────────────────────────────────────────
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById('tab-' + tab.dataset.tab).classList.add('active');
  });
});

// ── Домен / Генерация ─────────────────────────────────────────────────────────
const FIRST_NAMES = [
  'Alex', 'Blake', 'Casey', 'Drew', 'Elliot', 'Jamie', 'Jordan', 'Morgan',
  'Parker', 'Quinn', 'Reese', 'Riley', 'Robin', 'Rowan', 'Sam', 'Taylor'
];
const LAST_NAMES = [
  'Adams', 'Brooks', 'Carter', 'Collins', 'Cooper', 'Foster', 'Gray', 'Hayes',
  'Morgan', 'Parker', 'Reed', 'Rivera', 'Scott', 'Turner', 'Walker', 'Ward'
];
const usedUsernames = new Set();

function getDomain() {
  return (emailDomain.value || '').trim().replace(/^@/, '') || 'gmail.com';
}

function randomItem(items) {
  const value = new Uint32Array(1);
  crypto.getRandomValues(value);
  return items[value[0] % items.length];
}

function randomToken(length = 12) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const values = new Uint32Array(length);
  crypto.getRandomValues(values);
  return Array.from(values, value => alphabet[value % alphabet.length]).join('');
}

function generateUsers(_base, count) {
  const domain = getDomain();
  const users = [];

  while (users.length < count) {
    const firstName = randomItem(FIRST_NAMES);
    const lastName = randomItem(LAST_NAMES);
    const username = `${firstName.toLowerCase()}-${lastName.toLowerCase()}-${randomToken()}`;

    if (usedUsernames.has(username)) continue;
    usedUsernames.add(username);
    users.push({
      username,
      email: `${username}@${domain}`,
      firstName,
      lastName,
      displayName: `${firstName} ${lastName}`
    });
  }

  return users;
}

// ── Preview ───────────────────────────────────────────────────────────────────
function updatePreview() {
  const count = parseInt(num1.value, 10) || 0;
  if (count === 0) { preview.textContent = '→ 0 аккаунтов (пропустить)'; return; }
  preview.textContent = `→ ${count} уникальных логинов вида alex-carter-a1b2c3d4e5f6  |  @${getDomain()}`;
}

slider1.addEventListener('input', () => {
  num1.value = slider1.value;
  chrome.storage.local.set({ count1: slider1.value });
  updatePreview();
});
num1.addEventListener('input', () => {
  let v = parseInt(num1.value, 10);
  if (isNaN(v) || v < 0) v = 0;
  if (v > 500) v = 500;
  slider1.value = Math.max(v, 1);
  chrome.storage.local.set({ count1: v });
  updatePreview();
});
num1.addEventListener('blur', () => {
  if (num1.value === '') { num1.value = 0; slider1.value = 1; }
  updatePreview();
});
emailDomain.addEventListener('input', () => { chrome.storage.local.set({ emailDomain: emailDomain.value }); updatePreview(); });
delayInput.addEventListener('input', () => chrome.storage.local.set({ delay: delayInput.value }));

// ── Логирование ───────────────────────────────────────────────────────────────
function ts() { return new Date().toLocaleTimeString('ru-RU', { hour12: false }); }
const TYPE_CLS = { LOG:'', LOG_OK:'l-ok', LOG_ERR:'l-err', LOG_SYS:'l-sys', LOG_WARN:'l-warn' };

function appendLog(type, text) {
  const line = document.createElement('div');
  const cls  = TYPE_CLS[type] || '';
  if (cls) line.className = cls;
  const t = document.createElement('span'); t.className = 'l-info'; t.textContent = `[${ts()}] `;
  const m = document.createElement('span'); m.textContent = text;
  line.appendChild(t); line.appendChild(m);
  logEl.appendChild(line);
  while (logEl.children.length > MAX_LOG) logEl.removeChild(logEl.firstChild);
  logEl.scrollTop = logEl.scrollHeight;
}
const log     = t => appendLog('LOG',      t);
const logOk   = t => appendLog('LOG_OK',   t);
const logErr  = t => appendLog('LOG_ERR',  t);
const logSys  = t => appendLog('LOG_SYS',  t);
const logWarn = t => appendLog('LOG_WARN', t);

// ── Детекция ──────────────────────────────────────────────────────────────────
async function detectSite() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url) { setSite('err', 'нет вкладки'); return; }
    const url = new URL(tab.url);
    if (!isAwsHost(url.hostname)) { setSite('err', `не тот сайт: ${url.hostname}`); btnStart.disabled = true; return; }
    if (!url.pathname.includes('identitystore')) { setSite('warn', 'IAM Identity Center → Users'); btnStart.disabled = false; return; }
    setSite('ok', url.hostname); btnStart.disabled = false;
  } catch { setSite('err', 'ошибка'); }
}
function setSite(cls, text) { siteBadge.className = cls; siteText.textContent = text; }

// ── Accounts UI ───────────────────────────────────────────────────────────────
function updateAccountsUI() {
  const total = Array.isArray(sessionAccounts)
    ? sessionAccounts.length
    : Object.values(sessionAccounts).flat().length;
  acCount.textContent = total ? `accounts: ${total}` : '';
  btnDownload.disabled      = total === 0;
  btnResetAccounts.disabled = total === 0;
}
function downloadAccounts() {
  const entries = Array.isArray(sessionAccounts)
    ? [['accounts', sessionAccounts]]
    : Object.entries(sessionAccounts);
  entries.forEach(([base, lines]) => {
    if (!lines?.length) return;
    const blob = new Blob([lines.join('\n') + '\n'], { type: 'text/plain' });
    const url  = URL.createObjectURL(blob);
    chrome.downloads.download({ url, filename: `${base}_accounts.txt`, saveAs: false }, (id) => {
      setTimeout(() => URL.revokeObjectURL(url), 3000);
      if (chrome.runtime.lastError) logErr('download: ' + chrome.runtime.lastError.message);
      else logOk(`${base}_accounts.txt — ${lines.length} строк`);
    });
  });
}

// ── Scanned users list ────────────────────────────────────────────────────────
function renderAccList(filter = '') {
  const q = filter.toLowerCase();
  const visible = scannedUsers.filter(u => !q || u.username.toLowerCase().includes(q));

  if (!visible.length) {
    accList.innerHTML = `<div class="acc-empty">${scannedUsers.length ? 'Ничего не найдено' : 'Нажми «Сканировать»'}</div>`;
    return;
  }

  accList.innerHTML = '';
  visible.forEach(user => {
    const item = document.createElement('div');
    item.className = 'acc-item' + (selectedUsers.has(user.username) ? ' selected' : '');
    item.dataset.username = user.username;

    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.className = 'acc-cb';
    cb.checked = selectedUsers.has(user.username);
    cb.addEventListener('change', e => { e.stopPropagation(); toggleSelect(user.username, cb.checked); });

    const name = document.createElement('div');
    name.className = 'acc-name'; name.textContent = user.username;

    const status = document.createElement('span');
    status.className = 'acc-status ' + (user.status === 'Enabled' ? 'enabled' : 'disabled');
    status.textContent = user.status || '';

    const btns = document.createElement('div');
    btns.className = 'acc-btns';

    const resetBtn = document.createElement('button');
    resetBtn.className = 'acc-btn rst'; resetBtn.title = 'Сбросить пароль';
    resetBtn.textContent = '🔑';
    resetBtn.addEventListener('click', e => { e.stopPropagation(); runResetPassword([user.username]); });

    const delBtn = document.createElement('button');
    delBtn.className = 'acc-btn del'; delBtn.title = 'Удалить пользователя';
    delBtn.textContent = '🗑';
    delBtn.addEventListener('click', e => { e.stopPropagation(); runDeleteUsers([user.username]); });

    btns.appendChild(resetBtn); btns.appendChild(delBtn);
    item.appendChild(cb); item.appendChild(name); item.appendChild(status); item.appendChild(btns);

    // Клик на строку = toggle
    item.addEventListener('click', () => toggleSelect(user.username, !selectedUsers.has(user.username)));

    accList.appendChild(item);
  });
}

function toggleSelect(username, val) {
  if (val) selectedUsers.add(username); else selectedUsers.delete(username);
  updateSelectionUI();
  // Перерисовать только нужный элемент
  const item = accList.querySelector(`[data-username="${CSS.escape(username)}"]`);
  if (item) {
    item.classList.toggle('selected', val);
    const cb = item.querySelector('.acc-cb'); if (cb) cb.checked = val;
  }
}

function updateSelectionUI() {
  const n = selectedUsers.size;
  btnDelSel.disabled   = n === 0;
  btnResetSel.disabled = n === 0;
  if (n > 0) {
    btnDelSel.textContent   = `🗑 Удалить (${n})`;
    btnResetSel.textContent = `🔑 Сбросить (${n})`;
  } else {
    btnDelSel.textContent   = '🗑 Удалить';
    btnResetSel.textContent = '🔑 Сбросить пароли';
  }
}

accFilter.addEventListener('input', () => renderAccList(accFilter.value));

// ── Прогресс менеджера ────────────────────────────────────────────────────────
function setProgress(text, active = true) {
  accProgress.textContent = text;
  accProgress.className   = 'acc-progress' + (active ? ' active' : '');
}

// ── Scan ──────────────────────────────────────────────────────────────────────
btnScan.addEventListener('click', async () => {
  const [tab] = await getTab(); if (!tab) return;
  btnScan.disabled = true; setProgress('сканирую...');
  try {
    await injectContent(tab.id);
    chrome.tabs.sendMessage(tab.id, { action: 'SCAN_USERS' }, (resp) => {
      btnScan.disabled = false;
      if (chrome.runtime.lastError || !resp) { setProgress('ошибка сканирования', false); return; }
      scannedUsers = resp.users || [];
      selectedUsers.clear();
      updateSelectionUI();
      renderAccList(accFilter.value);
      accInfo.textContent = `${scannedUsers.length} пользователей`;
      setProgress(`загружено: ${scannedUsers.length}`, false);
    });
  } catch (e) { btnScan.disabled = false; setProgress('ошибка: ' + e.message, false); }
});

// ── Delete ────────────────────────────────────────────────────────────────────
async function runDeleteUsers(usernames) {
  const [tab] = await getTab(); if (!tab) return;
  if (!usernames.length) return;
  if (!confirm(`Удалить ${usernames.length} пользователей?\n\n${usernames.slice(0,5).join('\n')}${usernames.length > 5 ? '\n...' : ''}`)) return;

  setProgress(`удаляю ${usernames.length} пользователей...`);
  await injectContent(tab.id);

  chrome.tabs.sendMessage(tab.id, { action: 'DELETE_USERS', usernames, delay: parseInt(delayInput.value,10)||700 },
    (resp) => {
      if (chrome.runtime.lastError) { setProgress('ошибка удаления', false); return; }
      const done = resp?.done || 0;
      setProgress(`удалено ${done} из ${usernames.length}`, false);
      // Убрать удалённых из списка
      scannedUsers = scannedUsers.filter(u => !usernames.slice(0, done).includes(u.username));
      usernames.forEach(u => selectedUsers.delete(u));
      updateSelectionUI();
      renderAccList(accFilter.value);
      accInfo.textContent = `${scannedUsers.length} пользователей`;
    }
  );
}

btnDelSel.addEventListener('click', () => runDeleteUsers([...selectedUsers]));

// ── Reset password ────────────────────────────────────────────────────────────
async function runResetPassword(usernames) {
  const [tab] = await getTab(); if (!tab) return;
  if (!usernames.length) return;

  setProgress(`сбрасываю пароли: ${usernames.length} пользователей...`);
  await injectContent(tab.id);

  chrome.tabs.sendMessage(tab.id,
    { action: 'RESET_PASSWORDS', usernames, delay: parseInt(delayInput.value,10)||700 },
    (resp) => {
      if (chrome.runtime.lastError) { setProgress('ошибка сброса', false); return; }
      const results = resp?.results || [];
      const saved = results.filter(r => r.password).length;
      setProgress(`сброшено ${saved} из ${usernames.length}`, false);
      // Сохранить новые пароли
      if (results.length) {
        const base = 'reset';
        if (!sessionAccounts[base]) sessionAccounts[base] = [];
        results.forEach(r => {
          if (r.password) {
            const line = `login = ${r.username} / onetime password = ${r.password}`;
            if (!sessionAccounts[base].includes(line)) sessionAccounts[base].push(line);
          }
        });
        chrome.storage.local.set({ accounts: sessionAccounts });
        updateAccountsUI();
      }
    }
  );
}

btnResetSel.addEventListener('click', () => runResetPassword([...selectedUsers]));

// ── Helpers ───────────────────────────────────────────────────────────────────
async function getTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab  = tabs[0];
  if (!tab) { setProgress('нет активной вкладки', false); return [null]; }
  if (!isAwsHost(new URL(tab.url).hostname)) { setProgress('открой IAM Identity Center', false); return [null]; }
  return [tab];
}
async function injectContent(tabId) {
  try { await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] }); } catch (_) {}
  await new Promise(r => setTimeout(r, 200));
}

// ── Восстановление ────────────────────────────────────────────────────────────
function restoreState() {
  chrome.storage.local.get(
    ['count1','delay','emailDomain','accounts','logLines','lastCounter','running'],
    (data) => {
      if (data.count1)      { slider1.value   = data.count1; num1.value = data.count1; }
      if (data.delay)       delayInput.value  = data.delay;
      if (data.emailDomain) emailDomain.value = data.emailDomain;
      updatePreview();
      if (data.accounts) {
        sessionAccounts = Array.isArray(data.accounts)
          ? { accounts: data.accounts }
          : (typeof data.accounts === 'object' ? data.accounts : {});
        updateAccountsUI();
      }
      if (data.logLines?.length) {
        logSys(`── восстановлено ${data.logLines.length} строк ──`);
        data.logLines.forEach(e => appendLog(e.type, e.text));
        logEl.scrollTop = logEl.scrollHeight;
      }
      if (data.lastCounter) counterEl.textContent = data.lastCounter;
      if (data.running) {
        logWarn('скрипт ещё работает');
        dotEl.className = 'dot run'; btnStart.disabled = true; btnStop.disabled = false;
      }
    }
  );
}

// ── Старт ─────────────────────────────────────────────────────────────────────
btnStart.addEventListener('click', async () => {
  const base  = 'accounts';
  const count = parseInt(num1.value, 10) || 0;
  const delay = parseInt(delayInput.value, 10) || 700;
  if (count === 0) { logWarn('количество = 0, пропускаю'); return; }

  const [tab] = await getTab(); if (!tab) return;

  // Загружаем все ранее выданные имена. Они остаются зарезервированными,
  // даже если список аккаунтов или лог был очищен.
  const stored = await chrome.storage.local.get('usedUsernames');
  const previousUsernames = Array.isArray(stored.usedUsernames) ? stored.usedUsernames : [];
  previousUsernames.forEach(username => usedUsernames.add(username));

  // Учитываем аккаунты старых версий, созданные до появления usedUsernames.
  Object.values(sessionAccounts).flat().forEach(line => {
    const match = /^login = ([^ ]+) \/ /.exec(line);
    if (match) usedUsernames.add(match[1]);
  });

  const users = generateUsers(base, count);
  const batches = [{ base, users }];
  await chrome.storage.local.set({
    logLines: [],
    lastCounter: '',
    running: true,
    usedUsernames: [...usedUsernames]
  });
  btnStart.disabled = true; btnStop.disabled = false; dotEl.className = 'dot run';
  logSys(`── старт ──  ${count} уникальных аккаунтов  @${getDomain()}  ${delay}мс`);
  logSys('──────────────────────────────');

  await injectContent(tab.id);
  logSys('content.js загружен');

  chrome.tabs.sendMessage(tab.id, { action: 'START_AUTOREGISTER', batches, delay }, (resp) => {
    if (chrome.runtime.lastError) {
      logErr('content.js: ' + chrome.runtime.lastError.message);
      chrome.storage.local.set({ running: false });
      dotEl.className = 'dot err'; btnStart.disabled = false; btnStop.disabled = true;
    }
  });
});

// ── Стоп ──────────────────────────────────────────────────────────────────────
btnStop.addEventListener('click', async () => {
  await chrome.storage.local.set({ running: false });
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tabs[0]) chrome.tabs.sendMessage(tabs[0].id, { action: 'STOP_AUTOREGISTER' });
  logWarn('остановлено'); dotEl.className = 'dot'; btnStart.disabled = false; btnStop.disabled = true;
});

btnClear.addEventListener('click', () => {
  logEl.innerHTML = ''; counterEl.textContent = ''; dotEl.className = 'dot';
  chrome.storage.local.set({ logLines: [], lastCounter: '' });
});
btnDownload.addEventListener('click', downloadAccounts);

// ── Сброс аккаунтов ───────────────────────────────────────────────────────────
btnResetAccounts.addEventListener('click', () => {
  confirmOverlay.classList.add('visible');
});
confirmNo.addEventListener('click', () => {
  confirmOverlay.classList.remove('visible');
});
confirmYes.addEventListener('click', () => {
  confirmOverlay.classList.remove('visible');
  sessionAccounts = {};
  chrome.storage.local.remove('accounts');
  updateAccountsUI();
  logWarn('аккаунты очищены');
});

// ── Messages from content.js ──────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg) => {
  switch (msg.type) {
    case 'LOG':      log(msg.text);     break;
    case 'LOG_OK':   logOk(msg.text);   break;
    case 'LOG_ERR':  logErr(msg.text);  break;
    case 'LOG_SYS':  logSys(msg.text);  break;
    case 'LOG_WARN': logWarn(msg.text); break;
    case 'COUNTER':  counterEl.textContent = msg.text; break;
    case 'MGR_PROGRESS': setProgress(msg.text, true); break;
    case 'DELETE_DONE': {
      const deleted = msg.usernames || [];
      scannedUsers = scannedUsers.filter(u => !deleted.includes(u.username));
      deleted.forEach(u => selectedUsers.delete(u));
      updateSelectionUI();
      renderAccList(accFilter.value);
      accInfo.textContent = `${scannedUsers.length} пользователей`;
      break;
    }
    case 'RESET_RESULTS': {      const results = msg.results || [];
      const saved = results.filter(r => r.password).length;
      setProgress(`получено паролей: ${saved}/${results.length}`, false);
      if (results.length) {
        const base = 'reset';
        if (!sessionAccounts[base]) sessionAccounts[base] = [];
        results.forEach(r => {
          if (r.password) {
            const line = `login = ${r.username} / onetime password = ${r.password}`;
            if (!sessionAccounts[base].includes(line)) sessionAccounts[base].push(line);
          }
        });
        chrome.storage.local.set({ accounts: sessionAccounts });
        updateAccountsUI();
      }
      break;
    }
    case 'ACCOUNT_SAVED': {
      const { base, line } = msg;
      if (!sessionAccounts[base]) sessionAccounts[base] = [];
      if (!sessionAccounts[base].includes(line)) {
        sessionAccounts[base].push(line);
        chrome.storage.local.set({ accounts: sessionAccounts });
        updateAccountsUI();
        logOk(`💾 ${line.split(' / ')[0].replace('login = ', '')}`);
      }
      break;
    }
    case 'DONE':
      if (msg.accountsByBase) {
        for (const [b, lines] of Object.entries(msg.accountsByBase)) {
          if (!sessionAccounts[b]) sessionAccounts[b] = [];
          for (const l of lines) if (!sessionAccounts[b].includes(l)) sessionAccounts[b].push(l);
        }
        chrome.storage.local.set({ accounts: sessionAccounts }); updateAccountsUI();
      }
      logOk('── ' + msg.text + ' ──');
      if (msg.counter) counterEl.textContent = msg.counter;
      dotEl.className = 'dot ok'; btnStart.disabled = false; btnStop.disabled = true; break;
    case 'ERROR':
      logErr('FATAL: ' + msg.text);
      dotEl.className = 'dot err'; btnStart.disabled = false; btnStop.disabled = true; break;
  }
});

// ── Init ──────────────────────────────────────────────────────────────────────
restoreState();
detectSite();
chrome.tabs.onActivated.addListener(() => detectSite());
chrome.tabs.onUpdated.addListener((id, info) => { if (info.status === 'complete') detectSite(); });
