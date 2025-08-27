(() => {
  const recognitionCtor = window.webkitSpeechRecognition || window.SpeechRecognition;
  if (!recognitionCtor) {
    // Browser not supported; don't inject UI
    return;
  }

  let recognition = null;
  let isListening = false;
  let currentTarget = null; // The active editable element
  let interimSpan = null; // For contenteditable interim node
  let inputInterim = null; // For input/textarea interim state

  // Create mic button
  const micBtn = document.createElement('button');
  micBtn.setAttribute('type', 'button');
  micBtn.setAttribute('aria-label', 'Speak2Type microphone');
  micBtn.id = 'speak2type-mic';
  Object.assign(micBtn.style, {
    position: 'fixed',
    bottom: '20px',
    right: '20px',
    width: '48px',
    height: '48px',
    borderRadius: '50%',
    border: 'none',
    boxShadow: '0 4px 12px rgba(0,0,0,0.2)',
    background: '#c62828', // red when idle
    color: '#fff',
    zIndex: '2147483647',
    display: 'none',
    cursor: 'grab',
  });
  micBtn.innerHTML = getMicSvg();

  // Dragging logic
  let dragOffsetX = 0;
  let dragOffsetY = 0;
  let dragging = false;
  micBtn.addEventListener('mousedown', (e) => {
    dragging = true;
    micBtn.style.cursor = 'grabbing';
    dragOffsetX = e.clientX - micBtn.getBoundingClientRect().left;
    dragOffsetY = e.clientY - micBtn.getBoundingClientRect().top;
    e.preventDefault();
  });
  document.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const x = e.clientX - dragOffsetX;
    const y = e.clientY - dragOffsetY;
    micBtn.style.left = `${Math.max(0, Math.min(window.innerWidth - micBtn.offsetWidth, x))}px`;
    micBtn.style.top = `${Math.max(0, Math.min(window.innerHeight - micBtn.offsetHeight, y))}px`;
    micBtn.style.right = 'auto';
    micBtn.style.bottom = 'auto';
  });
  document.addEventListener('mouseup', () => {
    dragging = false;
    micBtn.style.cursor = 'grab';
  });

  // Toggle recognition on click
  micBtn.addEventListener('click', (e) => {
    if (dragging) return; // Ignore click at end of drag
    toggleListening();
  });

  document.documentElement.appendChild(micBtn);

  function setMicActive(active) {
    isListening = active;
    micBtn.style.background = active ? '#2e7d32' : '#c62828';
    try {
      chrome.runtime && chrome.runtime.sendMessage({ type: 'S2T_STATUS', payload: { listening: isListening } });
    } catch (_) {}
  }

  function isEditable(el) {
    if (!el) return false;
    if (el instanceof HTMLInputElement) {
      const type = (el.type || '').toLowerCase();
      return ['text', 'search', 'email', 'url', 'tel', 'password'].includes(type) || el.isContentEditable;
    }
    if (el instanceof HTMLTextAreaElement) return true;
    if (el.isContentEditable) return true;
    return false;
  }

  function getActiveEditable() {
    const el = document.activeElement;
    return isEditable(el) ? el : null;
  }

  function showMicIfNeeded() {
    currentTarget = getActiveEditable();
    micBtn.style.display = currentTarget ? 'inline-flex' : 'none';
    micBtn.style.alignItems = 'center';
    micBtn.style.justifyContent = 'center';
  }

  // Observe focus changes
  document.addEventListener('focusin', showMicIfNeeded, true);
  document.addEventListener('focusout', showMicIfNeeded, true);
  document.addEventListener('selectionchange', () => {
    // Keep currentTarget fresh if user changes focus via script
    currentTarget = getActiveEditable();
    if (currentTarget && inputInterim && inputInterim.target !== currentTarget) {
      inputInterim = null;
    }
  });
  showMicIfNeeded();

  function ensureRecognition(language) {
    if (recognition) return recognition;
    recognition = new recognitionCtor();
    recognition.lang = language || (navigator.language || 'en-US');
    recognition.interimResults = true;
    recognition.continuous = true;

    recognition.onresult = (event) => {
      handleSpeechResults(event);
    };
    recognition.onerror = () => {
      setMicActive(false);
    };
    recognition.onend = () => {
      setMicActive(false);
    };
    return recognition;
  }

  function toggleListening() {
    if (isListening) {
      stopListening();
    } else {
      startListening();
    }
  }

  function startListening() {
    currentTarget = getActiveEditable();
    if (!currentTarget) return;
    ensureRecognition(getStoredLangCached());
    try {
      recognition.start();
      setMicActive(true);
      prepareInterimForContentEditable();
    } catch (e) {
      // Some browsers throw if already started
    }
  }

  function stopListening() {
    if (!recognition) return;
    try { recognition.stop(); } catch (e) {}
    setMicActive(false);
    clearInterimNode();
    inputInterim = null;
  }

  function insertTextIntoTarget(target, text, isFinal) {
    if (!target) return;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
      // Manage interim text without duplications
      if (!isFinal) {
        if (!inputInterim || inputInterim.target !== target) {
          const start = target.selectionStart ?? target.value.length;
          const end = target.selectionEnd ?? target.value.length;
          inputInterim = {
            target,
            baseBefore: target.value.slice(0, start),
            baseAfter: target.value.slice(end),
          };
        }
        target.value = inputInterim.baseBefore + text + inputInterim.baseAfter;
        const newCursor = inputInterim.baseBefore.length + text.length;
        target.setSelectionRange(newCursor, newCursor);
        target.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        if (inputInterim && inputInterim.target === target) {
          target.value = inputInterim.baseBefore + text + inputInterim.baseAfter;
          const newCursor = inputInterim.baseBefore.length + text.length;
          target.setSelectionRange(newCursor, newCursor);
          target.dispatchEvent(new Event('input', { bubbles: true }));
          inputInterim = null;
        } else {
          const start = target.selectionStart ?? target.value.length;
          const end = target.selectionEnd ?? target.value.length;
          const before = target.value.slice(0, start);
          const after = target.value.slice(end);
          target.value = before + text + after;
          const newCursor = before.length + text.length;
          target.setSelectionRange(newCursor, newCursor);
          target.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
    } else if (target.isContentEditable) {
      const sel = window.getSelection();
      if (!sel) return;
      if (!sel.rangeCount) return;
      const range = sel.getRangeAt(0);
      if (!isFinal) {
        // Interim text in a dedicated span
        if (!interimSpan) {
          interimSpan = document.createElement('span');
          interimSpan.style.opacity = '0.6';
          interimSpan.style.background = 'transparent';
        }
        interimSpan.textContent = text;
        // Insert or replace interim span
        if (!interimSpan.isConnected) {
          range.insertNode(interimSpan);
          sel.collapse(interimSpan, 1);
        }
      } else {
        // Replace interim with final text, or insert new text node
        if (interimSpan && interimSpan.isConnected) {
          const finalNode = document.createTextNode(text);
          interimSpan.replaceWith(finalNode);
          sel.collapse(finalNode, finalNode.length);
        } else {
          const textNode = document.createTextNode(text);
          range.insertNode(textNode);
          sel.collapse(textNode, textNode.length);
        }
      }
    }
  }

  function clearInterimNode() {
    if (interimSpan && interimSpan.isConnected) {
      interimSpan.remove();
    }
    interimSpan = null;
  }

  function prepareInterimForContentEditable() {
    clearInterimNode();
  }

  function handleSpeechResults(event) {
    if (!currentTarget) return;
    let interimTranscript = '';
    let finalTranscript = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      const transcript = result[0].transcript;
      if (result.isFinal) {
        finalTranscript += transcript;
      } else {
        interimTranscript += transcript;
      }
    }

    if (interimTranscript) {
      insertTextIntoTarget(currentTarget, interimTranscript, false);
    }
    if (finalTranscript) {
      // Remove previous interim then add final
      clearInterimNode();
      insertTextIntoTarget(currentTarget, finalTranscript, true);
    }
  }

  // Storage: language preference used by popup
  let cachedLang = null;
  function getStoredLangCached() {
    if (cachedLang) return cachedLang;
    try {
      chrome.storage && chrome.storage.sync.get({ language: navigator.language || 'en-US' }, (res) => {
        cachedLang = res.language;
        if (recognition) recognition.lang = cachedLang;
      });
    } catch (_) {}
    return cachedLang || navigator.language || 'en-US';
  }

  // Listen for language updates from popup
  try {
    chrome.storage && chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'sync' && changes.language) {
        cachedLang = changes.language.newValue;
        if (recognition) recognition.lang = cachedLang;
      }
    });
  } catch (_) {}

  // Messages from popup
  try {
    chrome.runtime && chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || !msg.type) return;
      if (msg.type === 'S2T_START') {
        startListening();
        sendResponse && sendResponse({ ok: true });
      } else if (msg.type === 'S2T_STOP') {
        stopListening();
        sendResponse && sendResponse({ ok: true });
      } else if (msg.type === 'S2T_STATUS') {
        sendResponse && sendResponse({ listening: isListening });
      }
      return true;
    });
  } catch (_) {}

  function getMicSvg() {
    return `
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <path d="M12 14c1.66 0 3-1.34 3-3V6c0-1.66-1.34-3-3-3S9 4.34 9 6v5c0 1.66 1.34 3 3 3z" fill="currentColor"/>
        <path d="M19 11c0 3.07-2.13 5.64-5 6.32V20h2v2H8v-2h2v-2.68C7.13 16.64 5 14.07 5 11h2c0 2.21 1.79 4 4 4s4-1.79 4-4h2z" fill="currentColor"/>
      </svg>
    `;
  }
})();


