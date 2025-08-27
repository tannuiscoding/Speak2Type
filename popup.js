(function () {
  const languageSelect = document.getElementById('language');
  const startBtn = document.getElementById('start');
  const stopBtn = document.getElementById('stop');
  const statusEl = document.getElementById('status');

  // Load saved language
  chrome.storage.sync.get({ language: navigator.language || 'en-US' }, ({ language }) => {
    languageSelect.value = language;
  });

  languageSelect.addEventListener('change', () => {
    const language = languageSelect.value;
    chrome.storage.sync.set({ language });
  });

  function sendToActiveTab(message) {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]?.id) {
        chrome.tabs.sendMessage(tabs[0].id, message, (response) => {
          // Optional response handling
        });
      }
    });
  }

  startBtn.addEventListener('click', () => {
    statusEl.textContent = 'Starting…';
    sendToActiveTab({ type: 'S2T_START' });
  });

  stopBtn.addEventListener('click', () => {
    statusEl.textContent = 'Stopping…';
    sendToActiveTab({ type: 'S2T_STOP' });
  });

  // Keep basic status in sync based on responses (best-effort)
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'S2T_STATUS') {
      statusEl.textContent = msg.payload?.listening ? 'Listening' : 'Idle';
    }
  });
})();


