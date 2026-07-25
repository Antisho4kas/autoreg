// content.js — AWS IAM Identity Center Auto Register
// Инжектируется на console.aws.amazon.com

(function () {
  'use strict';

  // Защита от двойного listener при повторной инжекции через executeScript.
  // При повторной инжекции — только сбрасываем getStop() и выходим.
  if (window.__iamAutoRegLoaded) {
    window.__iamStopFlag = false;
    console.log('[IAM] re-injected: reset getStop(), reusing listener');
    return;
  }
  window.__iamAutoRegLoaded = true;
  window.__iamStopFlag = false;

  // getStop() через window чтобы повторная инжекция могла его сбросить
  const getStop = () => !!window.__iamStopFlag;
  const setStop = (v) => { window.__iamStopFlag = v; };

  // ── Логирование ───────────────────────────────────────────────────────────────
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function emit(type, text) {
    try { chrome.runtime.sendMessage({ type, text }); } catch (_) {}
    console.log(`[IAM] [${type}] ${text}`);
  }
  const log     = t => emit('LOG', t);
  const logOk   = t => emit('LOG_OK', t);
  const logErr  = t => emit('LOG_ERR', t);
  const logSys  = t => emit('LOG_SYS', t);
  const logWarn = t => emit('LOG_WARN', t);

  // ── DEBUG: полный анализ DOM ──────────────────────────────────────────────────
  function debugPage() {
    logSys('=== DEBUG PAGE SCAN ===');

    // 1. Все iframes
    const frames = document.querySelectorAll('iframe');
    logSys(`iframes: ${frames.length}`);
    frames.forEach((f, i) => log(`  frame[${i}]: src="${f.src}" id="${f.id}" name="${f.name}"`));

    // 2. Все кликабельные элементы с текстом (button, a, [role=button])
    const clickable = Array.from(document.querySelectorAll(
      'button, a[href], a[role="button"], [role="button"], [role="menuitem"]'
    ));
    const withText = clickable
      .map(el => ({
        tag:  el.tagName.toLowerCase(),
        text: el.textContent.replace(/\s+/g, ' ').trim().slice(0, 50),
        id:   el.id || '',
        cls:  (el.className || '').toString().slice(0, 60),
        dis:  el.disabled || el.getAttribute('aria-disabled') === 'true',
        aria: el.getAttribute('aria-label') || '',
      }))
      .filter(el => el.text.length > 0 || el.aria.length > 0);

    logSys(`кликабельных с текстом: ${withText.length}`);
    withText.forEach((el, i) => {
      log(`  [${i}] <${el.tag}> "${el.text || el.aria}" disabled=${el.dis} id="${el.id}"`);
    });

    // 3. Ищем конкретно "Add user" разными способами
    logSys('--- поиск "Add user" ---');

    // По textContent
    const byContent = Array.from(document.querySelectorAll('*')).filter(el => {
      const oc = el.childNodes;
      for (const n of oc) {
        if (n.nodeType === 3 && n.textContent.trim() === 'Add user') return true;
      }
      return false;
    });
    log(`  текст "Add user" (точный): ${byContent.length} элементов`);
    byContent.forEach((el, i) => log(`  >> [${i}] <${el.tagName}> class="${(el.className||'').toString().slice(0,80)}"`));

    // По XPath
    try {
      const xr = document.evaluate(
        '//*[normalize-space(text())="Add user"]',
        document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null
      );
      log(`  XPath normalize(text)="Add user": ${xr.snapshotLength} элементов`);
      for (let i = 0; i < xr.snapshotLength; i++) {
        const n = xr.snapshotItem(i);
        log(`  >> [${i}] <${n.tagName}> parent=<${n.parentElement?.tagName}>`);
      }
    } catch (e) { logErr(`XPath ошибка: ${e.message}`); }

    // По частичному тексту
    const partial = Array.from(document.querySelectorAll('button, a, span, div'))
      .filter(el => el.textContent.includes('Add user') && el.children.length === 0);
    log(`  содержит "Add user" (leaf nodes): ${partial.length}`);
    partial.forEach((el, i) => log(`  >> [${i}] <${el.tagName}> "${el.textContent.trim().slice(0,60)}"`));

    // 4. Структура заголовка страницы (h1, h2)
    const headings = document.querySelectorAll('h1, h2, [class*="header"] h1, [class*="title"]');
    logSys(`заголовки: ${headings.length}`);
    Array.from(headings).slice(0, 5).forEach((h, i) =>
      log(`  h[${i}]: "${h.textContent.trim().slice(0, 80)}"`)
    );

    logSys('=== END DEBUG ===');
  }

  // ── DOM-утилиты ───────────────────────────────────────────────────────────────

  /**
   * XPath поиск — надёжнее textContent для вложенных CloudScape span.
   */
  function xpathFirst(xpath, ctx = document) {
    return document.evaluate(
      xpath, ctx, null,
      XPathResult.FIRST_ORDERED_NODE_TYPE, null
    ).singleNodeValue;
  }

  /**
   * Ищет кнопку/ссылку с нужным текстом — все стратегии.
   * AWS CloudScape рендерит "Add user" как <a>, не <button>.
   */
  function findBtn(text) {
    // XPath: ищем <button> или <a> у которых leaf-узел = text
    // (нельзя смешивать // и |, поэтому два вызова)
    const xpathTpl = tag =>
      `//${tag}[.//*[normalize-space(text())="${text}"] or normalize-space(text())="${text}"]`;

    for (const tag of ['button', 'a']) {
      try {
        const el = xpathFirst(xpathTpl(tag));
        if (el && !el.disabled && el.getAttribute('aria-disabled') !== 'true') return el;
      } catch (_) {}
    }

    // aria-label на любом элементе
    const byAria = document.querySelector(
      `[aria-label="${text}"]:not([aria-disabled="true"])`
    );
    if (byAria) return byAria;

    // Перебор: button + a + [role=button]
    for (const el of document.querySelectorAll('button, a, [role="button"]')) {
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
      const t = el.textContent.replace(/\s+/g, ' ').trim();
      if (t === text || t.includes(text)) return el;
    }
    return null;
  }

  /**
   * Ждёт кнопку с нужным текстом. Проверяет каждые 200мс.
   */
  function waitForBtn(text, timeout = 12000) {
    return new Promise((resolve, reject) => {
      const found = findBtn(text);
      if (found) { log(`найдена сразу: "${text}"`); return resolve(found); }

      log(`жду "${text}"...`);
      const start = Date.now();
      const iv = setInterval(() => {
        if (getStop()) { clearInterval(iv); return reject(new Error('STOP')); }
        const el = findBtn(text);
        if (el) {
          clearInterval(iv);
          log(`найдена за ${Date.now()-start}мс: "${text}"`);
          return resolve(el);
        }
        if (Date.now() - start > timeout) {
          clearInterval(iv);
          logErr(`не найдена за ${timeout}мс: "${text}" — запускаю debug`);
          debugPage();
          reject(new Error(`timeout: кнопка "${text}" не найдена`));
        }
      }, 200);
    });
  }

  /**
   * Ждёт input по селектору.
   */
  function waitForInput(selector, timeout = 12000) {
    return new Promise((resolve, reject) => {
      const el = document.querySelector(selector);
      if (el) return resolve(el);

      const start = Date.now();
      const iv = setInterval(() => {
        const found = document.querySelector(selector);
        if (found) { clearInterval(iv); return resolve(found); }
        if (Date.now() - start > timeout) {
          clearInterval(iv);
          reject(new Error(`timeout: input "${selector}" не найден`));
        }
      }, 200);
    });
  }

  /**
   * Устанавливает значение в React-controlled input.
   */
  function reactSet(el, value) {
    const proto = el.tagName === 'TEXTAREA'
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, value);
    el.dispatchEvent(new Event('input',  { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur',   { bubbles: true }));
  }

  // ── Шаги ─────────────────────────────────────────────────────────────────────

  /** Шаг 0: нажать "Add user" на странице Users */
  async function clickAddUser(delay) {
    log('ищу Add user...');
    const btn = await waitForBtn('Add user');
    log(`нашёл <${btn.tagName}> "${btn.textContent.replace(/\s+/g,' ').trim()}"`);
    btn.click();
    logOk('Add user — клик');
    await sleep(delay);
  }

  /** Шаг 1: заполнить форму Specify user details */
  async function fillUserDetails(user, delay) {
    logSys(`заполняю: ${user.username}`);

    // Username
    const usernameInput = await waitForInput('input[placeholder="Enter username"]');
    usernameInput.focus();
    reactSet(usernameInput, user.username);
    log(`username: ${user.username}`);
    await sleep(delay / 2);

    // Radio: "Generate a one-time password"
    // XPath — ищем input[type=radio] рядом со span содержащим "Generate"
    await sleep(300);
    let otpRadio = xpathFirst(
      '//input[@type="radio"][following-sibling::*[contains(., "Generate")] or ' +
      'preceding-sibling::*[contains(., "Generate")] or ' +
      '..//*[contains(text(), "Generate")] or ' +
      '../..//*[contains(text(), "Generate")]]'
    );

    // Если XPath не нашёл — ищем через перебор label-текстов
    if (!otpRadio) {
      const radios = Array.from(document.querySelectorAll('input[type="radio"]'));
      log(`radio поиск: всего ${radios.length} radio`);
      for (const r of radios) {
        // Собираем текст из родительского контейнера до 3 уровней вверх
        let node = r.parentElement;
        let containerText = '';
        for (let i = 0; i < 4; i++) {
          if (!node) break;
          containerText = node.textContent;
          if (containerText.includes('Generate') || containerText.includes('one-time')) {
            otpRadio = r;
            break;
          }
          node = node.parentElement;
        }
        if (otpRadio) break;
      }
    }

    // Последний запасной — второй radio по индексу
    if (!otpRadio) {
      const radios = document.querySelectorAll('input[type="radio"]');
      if (radios.length >= 2) {
        otpRadio = radios[1];
        logWarn('radio[1] по индексу');
      }
    }

    if (otpRadio) {
      if (!otpRadio.checked) {
        // Кликаем по label если radio скрыт (CloudScape прячет нативный input)
        const id = otpRadio.id;
        const lbl = id
          ? document.querySelector(`label[for="${id}"]`)
          : otpRadio.parentElement?.querySelector('label') || otpRadio.parentElement;
        if (lbl) { lbl.click(); await sleep(100); }
        otpRadio.click();
        otpRadio.dispatchEvent(new Event('change', { bubbles: true }));
      }
      logOk('one-time password radio — выбран');
    } else {
      logWarn('radio не найден');
    }
    await sleep(delay / 2);

    // Email
    const emailInputs = document.querySelectorAll('input[placeholder="email@example.com"]');
    log(`email полей: ${emailInputs.length}`);
    if (emailInputs[0]) { emailInputs[0].focus(); reactSet(emailInputs[0], user.email); }
    await sleep(300);
    if (emailInputs[1]) { emailInputs[1].focus(); reactSet(emailInputs[1], user.email); }
    log(`email: ${user.email}`);
    await sleep(delay / 2);

    // First name
    const fn = document.querySelector('input[placeholder="Enter first name"]');
    if (fn) { fn.focus(); reactSet(fn, user.firstName); log(`first: ${user.firstName}`); }
    await sleep(300);

    // Last name
    const ln = document.querySelector('input[placeholder="Enter last name"]');
    if (ln) { ln.focus(); reactSet(ln, user.lastName); log(`last: ${user.lastName}`); }
    await sleep(300);

    // Display name
    const dn = document.querySelector('input[placeholder="Enter display name"]');
    if (dn) {
      dn.focus();
      reactSet(dn, user.displayName || `${user.firstName} ${user.lastName}`.trim());
      log(`display: ${dn.value}`);
    }
    await sleep(delay / 2);
  }

  /** Next кнопка */
  async function clickNext(delay) {
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
    await sleep(400);
    log('ищу Next...');
    const btn = await waitForBtn('Next');
    log(`Next: <${btn.tagName}>`);
    btn.click();
    logOk('Next — клик');
    await sleep(delay);
  }

  /** Шаг 2: выбрать все группы */
  async function selectAllGroups(delay) {
    logSys('Add to groups');

    // Ждём загрузки страницы — увеличенная пауза
    await sleep(delay);

    let groupTable = null;
    const start = Date.now();
    while (Date.now() - start < 12000) {
      const tables = document.querySelectorAll('table, [role="grid"], [class*="table"]');
      for (const t of tables) {
        if (t.textContent.includes('Group name') || t.textContent.includes('Groups')) {
          groupTable = t; break;
        }
      }
      if (groupTable) break;
      const pageTitle = Array.from(document.querySelectorAll('h1,h2,[class*="header"],[class*="title"]'))
        .find(el => el.textContent.includes('Add user to groups') || el.textContent.includes('group'));
      if (pageTitle) {
        groupTable = pageTitle.closest('[class*="content"],[class*="container"],main,section') || document.body;
        break;
      }
      await sleep(400);
    }

    const searchRoot = groupTable || document.body;
    const cbs = searchRoot.querySelectorAll('input[type="checkbox"]');
    log(`чекбоксов: ${cbs.length}`);

    if (cbs.length === 0) {
      logWarn('чекбоксы не найдены — продолжаю');
      await sleep(delay);
      return;
    }

    const header = cbs[0];
    log(`header.checked=${header.checked} aria="${header.getAttribute('aria-label')||''}"`);

    if (!header.checked) {
      header.click();
      header.dispatchEvent(new Event('change', {bubbles:true}));
      logOk('select all groups — клик');
    } else {
      // Уже checked — снимаем и ставим заново чтобы гарантировать React update
      header.click();
      await sleep(400);
      header.click();
      header.dispatchEvent(new Event('change', {bubbles:true}));
      logOk('select all groups — переклик');
    }

    // Polling: ждём пока React применит состояние (до 3 сек)
    const pollStart = Date.now();
    while (Date.now() - pollStart < 3000) {
      await sleep(300);
      if (header.checked) { log('чекбокс confirmed: checked=true'); break; }
    }
    log(`после клика: header.checked=${header.checked}`);

    // Если чекбокс так и не стал checked — пробуем кликнуть каждую строку отдельно
    if (!header.checked) {
      logWarn('header checkbox не реагирует — кликаю все строки');
      for (const cb of cbs) {
        if (!cb.checked) { cb.click(); await sleep(100); }
      }
      await sleep(delay / 2);
    }

    // Дополнительный delay для React re-render и активации кнопки Next
    await sleep(delay);
  }

  /** Шаг 3: финальная кнопка Add user на Review */
  async function confirmAddUser(delay) {
    logSys('Review → Add user');
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
    await sleep(500);

    // На Review "Add user" рендерится как <a> (CloudScape primary link-button)
    const start = Date.now();
    while (Date.now() - start < 12000) {
      if (getStop()) throw new Error('STOP');

      const candidates = Array.from(
        document.querySelectorAll('button, a, [role="button"]')
      ).filter(el => {
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
        return el.textContent.replace(/\s+/g, ' ').trim() === 'Add user';
      });

      log(`Add user кандидатов: ${candidates.length} (теги: ${candidates.map(e => e.tagName).join(',')})`);

      if (candidates.length > 0) {
        const btn = candidates[candidates.length - 1];
        btn.click();
        logOk(`Add user (confirm) — клик <${btn.tagName}>`);
        await sleep(delay * 1.5);
        return;
      }
      await sleep(300);
    }
    throw new Error('confirm Add user не найден');
  }

  /**
   * Читает username и password из модала "One-time password".
   * Порядок: 1) Show password + retry DOM -> 2) TreeWalker DOM -> 3) Copy+clipboard fallback
   */
  async function captureCredentials(delay) {
    logSys('жду модал с паролем...');
    // Увеличенная начальная пауза — даём AWS время отрендерить модал полностью
    await sleep(Math.max(delay * 1.5, 1500));

    const credKeywords = ['One-time password', 'one-time password', 'Temporary password'];
    const start = Date.now();

    while (Date.now() - start < 20000) {
      if (getStop()) return null;
      if (!credKeywords.some(k => document.body.textContent.includes(k))) {
        await sleep(400); continue;
      }
      log('модал обнаружен');

      // Найти правильный модал (не cookie banner)
      const allDialogs = Array.from(document.querySelectorAll('[role="dialog"],[role="alertdialog"]'));
      let modal = allDialogs.find(m =>
        m.textContent.includes('One-time password') ||
        m.textContent.includes('one-time password') ||
        m.textContent.includes('Temporary password')
      );
      if (!modal) {
        const pwdLbl = xpathFirst('//*[normalize-space(text())="One-time password"]');
        if (pwdLbl) {
          modal = pwdLbl.closest('[class*="modal"],[class*="dialog"],[class*="panel"]') ||
                  pwdLbl.parentElement?.parentElement?.parentElement;
        }
      }
      if (!modal) { log('модал не найден, жду...'); await sleep(500); continue; }

      log('модал: ' + modal.tagName + ' ' + (modal.className||'').toString().slice(0,60));

      // ── ШАГ 1: Show password ──────────────────────────────────────────────
      let showEl = null;

      // 1a. По aria-label
      showEl = modal.querySelector(
        'button[aria-label*="Show"],button[aria-label*="show"],' +
        'button[aria-label*="Reveal"],[role="switch"]'
      );
      if (showEl) log('Show: aria="' + (showEl.getAttribute('aria-label')||showEl.tagName) + '"');

      // 1b. По тексту кнопки
      if (!showEl) {
        showEl = Array.from(modal.querySelectorAll('button,label,[role="button"]')).find(el => {
          const t = el.textContent.replace(/\s+/g, ' ').trim();
          return t === 'Show password' || t === 'Show' || t.startsWith('Show password');
        });
        if (showEl) log('Show: text="' + showEl.textContent.trim().slice(0,30) + '"');
      }

      // 1c. Последний checkbox (toggle пароля)
      if (!showEl) {
        const cbs = modal.querySelectorAll('input[type="checkbox"]');
        if (cbs.length > 0) {
          showEl = cbs[cbs.length - 1];
          log('Show: checkbox[' + (cbs.length-1) + ']');
        }
      }

      if (showEl) {
        showEl.click();
        log('Show password — клик');
        // Увеличенное ожидание: AWS анимирует reveal пароля, длинные пароли рендерятся дольше
        await sleep(2000);
        // Второй клик если элемент — toggle и не сработал с первого раза
        const stillHidden = modal.querySelector('input[type="password"]');
        if (stillHidden) {
          log('пароль всё ещё скрыт, повторный клик Show');
          showEl.click();
          await sleep(1500);
        }
      } else {
        logWarn('Show password не найден');
        await sleep(800);
      }

      // ── ШАГ 2: Retry-loop чтения DOM ─────────────────────────────────────
      // Повторяем чтение DOM до 5 раз с паузами — для длинных паролей
      // которые рендерятся медленнее
      let username = '';
      let password = '';

      for (let attempt = 0; attempt < 5; attempt++) {
        if (attempt > 0) {
          log('DOM retry #' + attempt + '...');
          await sleep(800);
        }

        const allTexts = [];
        const walker = document.createTreeWalker(modal, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          const v = node.textContent.trim();
          if (v) allTexts.push(v);
        }
        if (attempt === 0) log('тексты: ' + JSON.stringify(allTexts.slice(0, 50)));

        // Username
        if (!username) {
          for (let i = 0; i < allTexts.length; i++) {
            if (allTexts[i].toLowerCase() === 'username') {
              for (let j = i + 1; j < Math.min(i + 10, allTexts.length); j++) {
                const v = allTexts[j];
                if (v && v !== 'Copy' && !v.toLowerCase().includes('password') &&
                    !v.toLowerCase().includes('http') && !v.includes(' ') && v.length < 128) {
                  username = v; log('username: "' + username + '"'); break;
                }
              }
              break;
            }
          }
        }

        // Password стратегия A — через кнопку "Copy One-time password"
        if (!password) {
          const copyOtpBtn = modal.querySelector('button[aria-label="Copy One-time password"]') ||
                             Array.from(modal.querySelectorAll('button')).find(b =>
                               (b.getAttribute('aria-label')||'').includes('One-time'));
          if (copyOtpBtn) {
            let node2 = copyOtpBtn.previousSibling || copyOtpBtn.parentElement?.previousSibling;
            while (node2) {
              const v = (node2.textContent || '').trim();
              if (v && v.length >= 8 && !v.includes(' ') && v !== 'Copy' &&
                  !v.toLowerCase().includes('show') && !v.includes('●') && !v.includes('•')) {
                password = v; log('password из sibling: len=' + password.length); break;
              }
              node2 = node2.previousSibling;
            }
            if (!password) {
              const container = copyOtpBtn.closest('[class*="key-value"],[class*="value-with"],div');
              if (container) {
                const tw2 = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
                let tn2;
                while ((tn2 = tw2.nextNode())) {
                  const v = tn2.textContent.trim();
                  if (v && v.length >= 8 && v.length <= 256 && !v.includes(' ') &&
                      v !== 'Copy' && !v.toLowerCase().includes('show') &&
                      !v.includes('●') && !v.includes('•') &&
                      !v.toLowerCase().startsWith('copy') &&
                      /[a-zA-Z]/.test(v)) {
                    password = v; log('password из контейнера: len=' + password.length); break;
                  }
                }
              }
            }
          }
        }

        // Password стратегия B — allTexts после лейбла
        if (!password) {
          for (let i = 0; i < allTexts.length; i++) {
            const lbl = allTexts[i];
            if (lbl === 'One-time password' || lbl === 'Temporary password' || lbl === 'one-time password') {
              for (let j = i + 1; j < Math.min(i + 20, allTexts.length); j++) {
                const v = allTexts[j];
                if (v && v.length >= 8 && v.length <= 256 &&
                    !v.includes(' ') &&
                    v !== 'Copy' && v !== 'Hide password' && v !== 'Show password' &&
                    !v.toLowerCase().startsWith('user ') &&
                    !v.toLowerCase().includes('reset') && !v.toLowerCase().includes('successfully') &&
                    !v.toLowerCase().includes('copy') &&
                    !v.includes('http') && !v.includes('●') && !v.includes('•') &&
                    /[a-zA-Z]/.test(v) && /[0-9!@#$%^&*()\-_+=/<>?]/.test(v)) {
                  password = v;
                  log('password из allTexts: len=' + password.length);
                  break;
                }
              }
              break;
            }
          }
        }

        // Нашли оба — выходим из retry loop
        if (username && password) break;
      }

      // ── ШАГ 3: clipboard fallback если DOM не дал пароль ─────────────────
      if (!password) {
        logWarn('DOM не дал пароль, пробую Copy + clipboard перехват');

        let capturedText = '';

        // Перехватываем copy event (execCommand)
        const copyHandler = (e) => {
          const text = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
          if (text) { capturedText = text; log('copy event перехвачен: len=' + text.length); }
        };
        document.addEventListener('copy', copyHandler, true);

        // Перехватываем navigator.clipboard.writeText
        let origWrite = null;
        try {
          origWrite = navigator.clipboard.writeText.bind(navigator.clipboard);
          navigator.clipboard.writeText = async (text) => {
            if (text) { capturedText = text; log('writeText перехвачен: len=' + text.length); }
            return origWrite(text);
          };
        } catch(_) {}

        const copyBtns = Array.from(modal.querySelectorAll('button')).filter(b => {
          const aria = (b.getAttribute('aria-label') || '').toLowerCase();
          const txt  = b.textContent.replace(/\s+/g, ' ').trim().toLowerCase();
          return aria.includes('copy') || txt === 'copy';
        });
        log('Copy кнопок: ' + copyBtns.length);

        const copyPwd = copyBtns.find(b => (b.getAttribute('aria-label') || '').toLowerCase().includes('password'))
                     || (copyBtns.length > 0 ? copyBtns[copyBtns.length - 1] : null);

        if (copyPwd) {
          copyPwd.click();
          log('Copy — клик');
          // Ждём дольше — длинный пароль может дольше записываться в clipboard
          await sleep(1200);
          // Если ещё не захвачен — кликаем ещё раз
          if (!capturedText) {
            log('clipboard пустой, повторный клик Copy...');
            copyPwd.click();
            await sleep(1200);
          }
        }

        // Убираем перехватчики
        document.removeEventListener('copy', copyHandler, true);
        if (origWrite) { try { navigator.clipboard.writeText = origWrite; } catch(_) {} }

        log('capturedText: len=' + capturedText.length);

        if (capturedText && capturedText.length >= 4 &&
            !capturedText.includes('was reset') && !capturedText.includes('successfully') &&
            !capturedText.includes('http')) {
          password = capturedText.trim();
          log('password из clipboard: len=' + password.length);
        }

        // Последний fallback — readText
        if (!password) {
          try {
            await sleep(500);
            const clip = await navigator.clipboard.readText();
            if (clip && clip.length >= 4 && !clip.includes('was reset')) {
              password = clip.trim();
              log('clipboard readText: len=' + password.length);
            }
          } catch(e) { log('clipboard readText failed: ' + e.message); }
        }
      }

      log('итог: u="' + username + '" p_len=' + password.length);
      return { username, password };
    }

    logWarn('модал не появился за 20 сек');
    return null;
  }


  /**
   * Парсит текст из clipboard после нажатия Copy в AWS.
   * AWS копирует что-то вроде:
   * "Username: john\nPassword: Abc123!@#"
   * или просто "john\nAbc123!@#"
   */
  function parseClipboardCreds(text) {
    const result = { username: '', password: '' };
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

    for (const line of lines) {
      const lower = line.toLowerCase();
      if (lower.startsWith('username:') || lower.startsWith('user name:')) {
        result.username = line.split(':').slice(1).join(':').trim();
      } else if (lower.startsWith('password:') || lower.startsWith('one-time password:')) {
        result.password = line.split(':').slice(1).join(':').trim();
      }
    }

    // Если не нашли через label — берём построчно (первая = username, вторая = password)
    if (!result.username && lines.length >= 1) result.username = lines[0];
    if (!result.password && lines.length >= 2) result.password = lines[1];

    return result;
  }

  async function closeModal(delay) {
    logSys('закрываю модал (жду Close)...');
    await sleep(delay / 2);

    function isVisible(el) {
      if (!el) return false;
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }

    function findModalRoot() {
      const dialogs = Array.from(
        document.querySelectorAll('[role="dialog"],[role="alertdialog"]')
      ).filter(d => { const r = d.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
      if (dialogs.length) return dialogs[dialogs.length - 1];
      const x = document.querySelector('button[aria-label="Close modal"]');
      if (x) {
        const cont = x.closest('[class*="dialog"],[class*="modal"]');
        if (cont && cont !== document.body && cont.tagName !== 'HTML') return cont;
        return x.parentElement;
      }
      return null;
    }

    // Надёжный поиск кнопки закрытия ИМЕННО модалки (а не флешбара/навигации).
    function findCloseBtn() {
      const x = document.querySelector('button[aria-label="Close modal"]');
      if (isVisible(x)) return x;
      const root = findModalRoot();
      if (root) {
        const buttons = Array.from(root.querySelectorAll('button, [role="button"]'));
        let btn = buttons.find(b => isVisible(b) &&
          b.textContent.replace(/\s+/g, ' ').trim() === 'Close' &&
          /variant-primary/.test((b.className || '').toString()));
        if (btn) return btn;
        btn = buttons.find(b => isVisible(b) &&
          ['Close', 'Cancel'].includes(b.textContent.replace(/\s+/g, ' ').trim()));
        if (btn) return btn;
        btn = buttons.find(b => isVisible(b) && /dismiss/.test((b.className || '').toString()));
        if (btn) return btn;
      }
      return null;
    }

    function waitForClose(timeout) {
      return new Promise((resolve, reject) => {
        const found = findCloseBtn();
        if (found) return resolve(found);
        const start = Date.now();
        const iv = setInterval(() => {
          if (getStop()) { clearInterval(iv); return reject(new Error('STOP')); }
          const el = findCloseBtn();
          if (el) { clearInterval(iv); return resolve(el); }
          if (Date.now() - start > timeout) {
            clearInterval(iv);
            reject(new Error('timeout: Close не найден'));
          }
        }, 200);
      });
    }

    function clickBtn(btn) {
      const rect = btn.getBoundingClientRect();
      if (rect.width > 0) {
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const el = document.elementFromPoint(cx, cy) || btn;
        log(`click: (${Math.round(cx)},${Math.round(cy)}) via <${el.tagName}>`);
        ['mousedown', 'mouseup', 'click'].forEach(t =>
          el.dispatchEvent(new MouseEvent(t, {
            bubbles: true, cancelable: true, clientX: cx, clientY: cy, view: window
          }))
        );
      } else { btn.click(); }
    }


    try {
      const btn = await waitForClose(10000);
      log(`Close: <${btn.tagName}> txt="${btn.textContent.replace(/\s+/g, ' ').trim().slice(0, 20)}" aria="${btn.getAttribute('aria-label') || ''}"`);
      clickBtn(btn);
      logOk('модал закрыт');
      await sleep(delay);
    } catch (e) {
      logWarn(`Close не найден (${e.message}) — Escape`);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await sleep(delay);
    }
  }

  // ── Менеджер аккаунтов ───────────────────────────────────────────────────────

  /**
   * Сканирует таблицу Users на текущей странице, возвращает [{username, status}].
   */
  function scanUsers() {
    const rows = document.querySelectorAll('tr');
    const users = [];
    const seen  = new Set();
    rows.forEach(row => {
      // Ищем ссылку на пользователя (username link) и статус в строке
      const link = row.querySelector('a[id^="link-self:"]');
      if (!link) return;
      const username = link.textContent.trim();
      if (!username || seen.has(username)) return;
      seen.add(username);
      // Статус — ищем span с "Enabled"/"Disabled" в той же строке
      const statusEl = row.querySelector('[class*="status"], [class*="Status"]') ||
                       Array.from(row.querySelectorAll('span')).find(s => s.textContent === 'Enabled' || s.textContent === 'Disabled');
      const status = statusEl ? statusEl.textContent.trim() : '';
      users.push({ username, status });
    });
    log('scan: найдено ' + users.length + ' пользователей');
    return users;
  }

  /**
   * Закрывает cookie banner через Decline (не Accept — чтобы не менять тему).
   */
  async function dismissCookieBannerSilent() {
    const btns = Array.from(document.querySelectorAll('button')).slice(0, 10);
    const decline = btns.find(b => {
      const t = b.textContent.trim();
      const container = b.closest('[class*="awsccc"],[class*="cookie"],[id*="cookie"]');
      return container && (t === 'Decline' || t === 'Reject all');
    });
    if (decline) {
      decline.click();
      log('cookie banner: Decline');
      await sleep(400);
    }
  }

  /**
   * Ищет пользователя через поиск на странице Users.
   */
  async function findUserInTable(username, delay) {
    // Закрыть cookie banner если есть
    await dismissCookieBannerSilent();

    const searchInput = document.querySelector('input[placeholder="Search users"]') ||
                        document.querySelector('[placeholder*="Search"]');
    if (!searchInput) throw new Error('поисковое поле не найдено');

    searchInput.focus();
    reactSet(searchInput, username);
    await sleep(1000);

    // Закрыть banner если появился после ввода
    await dismissCookieBannerSilent();

    const links = Array.from(document.querySelectorAll('a[id^="link-self:"]'));
    const link  = links.find(a => a.textContent.trim() === username);
    return link || null;
  }

  /**
   * Очищает поисковое поле.
   */
  async function clearSearch(delay) {
    const searchInput = document.querySelector('input[placeholder="Search users"]') ||
                        document.querySelector('[placeholder*="Search"]');
    if (searchInput) {
      searchInput.focus();
      reactSet(searchInput, '');
      await sleep(500);
      // Кнопка очистки поиска (×)
      const clearBtn = document.querySelector('button[aria-label*="clear"], button[aria-label*="Clear"]');
      if (clearBtn) clearBtn.click();
      await sleep(300);
    }
  }

  /**
   * Удаляет список пользователей.
   * Одиночный: открыть профиль → Delete user → подтвердить Delete user
   * Множественный: выбрать чекбоксы в таблице → Delete users → ввести "Delete" → подтвердить
   */
  async function deleteUsers(usernames, delay) {
    let done = 0;

    if (usernames.length === 1) {
      // ── Одиночное удаление через профиль ──────────────────────────────────
      const username = usernames[0];
      try {
        emit('MGR_PROGRESS', `удаляю: ${username}`);
        log('delete single: ' + username);

        const link = await findUserInTable(username, delay);
        if (!link) { logWarn(`${username}: не найден`); return; }

        link.click();
        await sleep(delay * 1.5);

        // Нажать "Delete user" на странице профиля
        const deleteBtn = await waitForBtn('Delete user', 8000);
        log(`Delete user найден: <${deleteBtn.tagName}>`);
        deleteBtn.click();
        await sleep(delay);

        // Закрыть banner если появился
        await dismissCookieBannerSilent();

        // Модал подтверждения — кнопка "Delete user" (одна, не disabled)
        const confirmBtn = await waitForBtn('Delete user', 8000);
        log(`confirm Delete user: <${confirmBtn.tagName}>`);
        confirmBtn.click();
        await sleep(delay * 2);

        logOk(`✓ удалён: ${username}`);
        done++;

      } catch (err) {
        logErr(`✗ delete ${username}: ${err.message}`);
      }

      // Вернуться к списку
      try {
        await sleep(delay);
        const back = document.querySelector('a[href*="identitystore/users"]');
        if (back) { back.click(); await sleep(delay); }
      } catch (_) {}
      await clearSearch(delay);

    } else {
      // ── Множественное удаление через таблицу с выбором ────────────────────
      // Очищаем поиск чтобы видеть всех
      await clearSearch(delay);
      await sleep(delay);

      // Последовательно ищем и чекаем каждого юзера
      for (const username of usernames) {
        if (getStop()) break;
        emit('MGR_PROGRESS', `выбираю для удаления: ${username}`);
        log('select for delete: ' + username);

        const link = await findUserInTable(username, delay);
        if (!link) { logWarn(`${username}: не найден`); continue; }

        // Найти чекбокс в той же строке
        const row = link.closest('tr');
        if (row) {
          const cb = row.querySelector('input[type="checkbox"]');
          if (cb && !cb.checked) {
            cb.click();
            await sleep(300);
            logOk(`отмечен: ${username}`);
          }
        }
        await clearSearch(delay);
      }

      await sleep(delay);

      // Нажать кнопку "Delete users" в header таблицы
      const deleteUsersBtn = await waitForBtn('Delete users', 5000);
      log(`Delete users btn: <${deleteUsersBtn.tagName}>`);
      deleteUsersBtn.click();
      await sleep(delay * 1.5);

      // Закрыть banner если появился
      await dismissCookieBannerSilent();

      // Модал "Delete N users?" — нужно ввести "Delete" в поле
      const confirmInput = document.querySelector('input[placeholder="Delete"]') ||
                           Array.from(document.querySelectorAll('input[type="text"]'))
                             .find(i => (i.placeholder || '').includes('Delete'));
      if (confirmInput) {
        log('нашёл поле подтверждения, ввожу "Delete"');
        confirmInput.focus();
        reactSet(confirmInput, 'Delete');
        await sleep(500);
        logOk('введено "Delete"');
      } else {
        logWarn('поле подтверждения не найдено');
      }

      await sleep(delay);

      // Кнопка "Delete N users" или "Delete users"
      const finalBtn = await waitForBtn('Delete', 5000);
      log(`финальная кнопка: "${finalBtn.textContent.replace(/\s+/g,' ').trim()}"`);
      finalBtn.click();
      await sleep(delay * 2);

      done = usernames.length;
      logOk(`✓ удалено: ${done} пользователей`);
    }

    try {
      chrome.runtime.sendMessage({ type: 'MGR_PROGRESS', text: `удалено ${done}/${usernames.length}` });
      chrome.runtime.sendMessage({ type: 'DELETE_DONE', done, usernames });
    } catch (_) {}
    log('delete done: ' + done + '/' + usernames.length);
  }

  /**
   * Сбрасывает пароли. После сброса логирует в формате accounts.txt.
   */
  async function resetPasswords(usernames, delay) {
    const results = [];
    for (const username of usernames) {
      if (getStop()) break;
      try {
        emit('MGR_PROGRESS', `сбрасываю пароль ${results.length+1}/${usernames.length}: ${username}`);
        log('reset: ' + username);

        const link = await findUserInTable(username, delay);
        if (!link) { logWarn(`${username}: не найден`); results.push({username, password:''}); continue; }

        link.click();
        await sleep(delay * 1.5);

        // Reset password на странице профиля
        const resetBtn = await waitForBtn('Reset password', 8000);
        log(`Reset password: <${resetBtn.tagName}>`);
        resetBtn.click();
        await sleep(delay);

        // Закрыть cookie banner если появился
        await dismissCookieBannerSilent();

        // Radio: "Generate a one-time password" — ищем по тексту контейнера
        await sleep(600);
        const allRadios = Array.from(document.querySelectorAll('input[type="radio"]'));
        log(`radio кнопок в модале: ${allRadios.length}`);
        let otpRadio = null;

        for (const r of allRadios) {
          const id  = r.id;
          const labelByFor = id ? document.querySelector(`label[for="${id}"]`) : null;
          const container  = r.closest('div,[class*="radio"],label');
          const combined   = [labelByFor, container].filter(Boolean).map(e => e.textContent).join(' ');
          log(`  radio: "${combined.slice(0,70).replace(/\s+/g,' ').trim()}"`);
          if (combined.includes('Generate') || combined.includes('one-time')) {
            otpRadio = r; break;
          }
        }
        if (!otpRadio && allRadios.length >= 2) {
          otpRadio = allRadios[1];
          logWarn('radio по индексу [1]');
        }

        if (otpRadio) {
          if (!otpRadio.checked) {
            // Кликаем label если есть — надёжнее для CloudScape
            const id2 = otpRadio.id;
            const lbl = id2 ? document.querySelector(`label[for="${id2}"]`) : null;
            if (lbl) { lbl.click(); await sleep(150); }
            otpRadio.click();
            otpRadio.dispatchEvent(new Event('change', {bubbles:true}));
          }
          logOk('one-time radio — выбран');
          await sleep(500);
        }

        // "Reset password" в модале
        const confirmReset = await waitForBtn('Reset password', 6000);
        log(`confirm Reset: <${confirmReset.tagName}>`);
        confirmReset.click();
        await sleep(delay * 1.5);

        // Захватить пароль
        const creds    = await captureCredentials(delay);
        const password = creds?.password || '';
        results.push({ username, password });

        if (password) {
          const line = `login = ${username} / onetime password = ${password}`;
          logOk(`💾 ${line}`);
        } else {
          logWarn(`${username}: пароль не получен`);
        }

        await closeModal(delay);

        // Вернуться к списку
        try {
          const back = document.querySelector('a[href*="identitystore/users"]');
          if (back) { back.click(); await sleep(delay); }
        } catch (_) {}
        await clearSearch(delay);

      } catch (err) {
        logErr(`✗ reset ${username}: ${err.message}`);
        results.push({ username, password: '' });
        try {
          const back = document.querySelector('a[href*="identitystore/users"]');
          if (back) { back.click(); await sleep(delay); }
        } catch (_) {}
      }
    }

    try {
      chrome.runtime.sendMessage({ type: 'MGR_PROGRESS', text: `сброшено: ${results.filter(r=>r.password).length}/${usernames.length}` });
      chrome.runtime.sendMessage({ type: 'RESET_RESULTS', results });
    } catch (_) {}
  }

  // ── Главный цикл ─────────────────────────────────────────────────────────────

  async function autoRegister(batches, delay) {
    // batches = [{base, users}, ...]
    const accountsByBase = {};

    logSys(`батчей: ${batches.length}`);

    // Закрыть cookie banner
    await sleep(500);
    const declineBtn = Array.from(document.querySelectorAll('button')).find(b =>
      b.textContent.trim() === 'Decline' &&
      b.closest('[class*="awsccc"],[class*="cookie"],[id*="cookie"]')
    );
    if (declineBtn) { declineBtn.click(); log('cookie banner: Decline'); await sleep(500); }

    let totalDone = 0;
    let totalAll  = batches.reduce((s, b) => s + b.users.length, 0);

    for (const batch of batches) {
      const {base, users} = batch;
      const total = users.length;
      let done = 0;
      accountsByBase[base] = [];

      logSys(`── батч "${base}": ${total} аккаунтов ──`);

      for (const user of users) {
        if (getStop()) { logWarn('STOP'); break; }

        logSys(`[${done+1}/${total}] ${user.username}`);

        try {
          await clickAddUser(delay);
          await fillUserDetails(user, delay);
          window.scrollTo({top: document.body.scrollHeight, behavior:'smooth'});
          await sleep(300);
          await clickNext(delay);
          await selectAllGroups(delay);
          await clickNext(delay);
          await confirmAddUser(delay);

          const creds = await captureCredentials(delay);
          const pass  = (creds?.password) || '';
          const uname = (creds?.username?.trim()) || user.username;

          // Сохраняем всегда — даже если пароль не получен
          const line = pass
            ? `login = ${user.username} / onetime password = ${pass}`
            : `login = ${user.username} / onetime password = (не получен)`;
          accountsByBase[base].push(line);
          if (pass) logOk(`💾 ${uname} / ${'*'.repeat(Math.min(pass.length,8))}`);
          else      logWarn(`💾 ${uname} — пароль не получен`);
          try { chrome.runtime.sendMessage({type:'ACCOUNT_SAVED', base, line}); } catch(_) {}

          await closeModal(delay);
          done++; totalDone++;
          try { chrome.runtime.sendMessage({type:'COUNTER', text:`создано: ${totalDone}/${totalAll}`}); } catch(_) {}
          logOk(`✓ [${done}/${total}] ${user.username}`);
          await sleep(delay);

        } catch(err) {
          if (err.message === 'STOP') break;
          logErr(`✗ ${user.username}: ${err.message}`);
          try { const c = findBtn('Cancel'); if(c){c.click();await sleep(delay);} } catch(_) {}
          await sleep(delay);
        }
      }
      if (getStop()) break;
    }

    try {
      chrome.runtime.sendMessage({
        type: 'DONE',
        text: `готово — ${totalDone} из ${totalAll}`,
        counter: `итого: ${totalDone}/${totalAll}`,
        accountsByBase,
      });
    } catch(_) {}
  }

  // ── Listener ──────────────────────────────────────────────────────────────────

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.action === 'START_AUTOREGISTER') {
      setStop(false);
      logSys('START');
      sendResponse({ok: true});
      const batches = msg.batches || [{base: msg.base || 'accounts', users: msg.users || []}];
      autoRegister(batches, msg.delay).catch(err => {
        try { chrome.runtime.sendMessage({type:'ERROR', text:err.message}); } catch(_) {}
      });
    }
    if (msg.action === 'STOP_AUTOREGISTER') { setStop(true); sendResponse({ok:true}); }
    if (msg.action === 'DEBUG_PAGE')         { sendResponse({ok:true}); debugPage(); }

    // ── Сканирование пользователей ──────────────────────────────────────────
    if (msg.action === 'SCAN_USERS') {
      sendResponse({ users: scanUsers() });
    }

    // ── Удаление пользователей ──────────────────────────────────────────────
    if (msg.action === 'DELETE_USERS') {
      setStop(false);
      sendResponse({ok: true});
      deleteUsers(msg.usernames, msg.delay).catch(err => {
        try { chrome.runtime.sendMessage({type:'LOG_ERR', text:'delete error: '+err.message}); } catch(_) {}
      });
    }

    // ── Сброс паролей ───────────────────────────────────────────────────────
    if (msg.action === 'RESET_PASSWORDS') {
      setStop(false);
      sendResponse({ok: true});
      resetPasswords(msg.usernames, msg.delay).catch(err => {
        try { chrome.runtime.sendMessage({type:'LOG_ERR', text:'reset error: '+err.message}); } catch(_) {}
      });
    }

    return true;
  });

  logSys('content.js ready');

})();
