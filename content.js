// ── ZenTime Content Script ────────────────────────────────────
// Shows a non-intrusive break reminder overlay on the current page

let overlayEl = null;
let overlayTimer = null;

function createOverlay(minutesUsed, breakDuration) {
    if (overlayEl) removeOverlay();

    overlayEl = document.createElement('div');
    overlayEl.id = 'zentime-overlay';
    overlayEl.innerHTML = `
    <div id="zt-card">
      <div id="zt-icon">👁️</div>
      <div id="zt-title">Time for a Break!</div>
      <div id="zt-body">You've been on screen for <strong>${minutesUsed} minutes</strong>.<br>Take a ${breakDuration}-minute break for your eyes and mind.</div>
      <div id="zt-actions">
        <button id="zt-snooze">Snooze 5 min</button>
        <button id="zt-dismiss">I'll take a break ✓</button>
      </div>
      <div id="zt-tip">💡 Tip: Look at something 20 feet away for 20 seconds (20-20-20 rule)</div>
    </div>
  `;

    const style = document.createElement('style');
    style.id = 'zentime-style';
    style.textContent = `
    #zentime-overlay {
      position: fixed;
      bottom: 24px;
      right: 24px;
      z-index: 2147483647;
      font-family: 'Inter', system-ui, -apple-system, sans-serif;
      animation: zt-slideIn 0.4s cubic-bezier(.4,2,.6,1) both;
    }
    @keyframes zt-slideIn {
      from { opacity: 0; transform: translateX(80px) scale(0.9); }
      to   { opacity: 1; transform: none; }
    }
    #zt-card {
      background: linear-gradient(135deg, #1a1a2e, #16213e);
      border: 1px solid rgba(124,110,240,0.5);
      border-radius: 16px;
      padding: 20px 22px 16px;
      max-width: 300px;
      box-shadow: 0 20px 60px rgba(0,0,0,0.5), 0 0 0 1px rgba(124,110,240,0.2);
      color: #e8e8f0;
    }
    #zt-icon { font-size: 32px; margin-bottom: 8px; animation: zt-pulse 2s ease-in-out infinite; }
    @keyframes zt-pulse { 0%,100% { transform: scale(1); } 50% { transform: scale(1.1); } }
    #zt-title { font-size: 16px; font-weight: 700; color: #7c6ef0; margin-bottom: 6px; }
    #zt-body { font-size: 13px; line-height: 1.5; color: #b0b0d0; margin-bottom: 14px; }
    #zt-body strong { color: #e8e8f0; }
    #zt-actions { display: flex; gap: 8px; margin-bottom: 10px; }
    #zt-snooze {
      flex: 1;
      padding: 8px;
      background: transparent;
      border: 1px solid rgba(124,110,240,0.4);
      border-radius: 8px;
      color: #7c6ef0;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      font-family: inherit;
      transition: background 0.2s;
    }
    #zt-snooze:hover { background: rgba(124,110,240,0.15); }
    #zt-dismiss {
      flex: 1;
      padding: 8px;
      background: linear-gradient(90deg, #7c6ef0, #9d8ffd);
      border: none;
      border-radius: 8px;
      color: #fff;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      font-family: inherit;
      transition: opacity 0.2s;
    }
    #zt-dismiss:hover { opacity: 0.85; }
    #zt-tip {
      font-size: 11px;
      color: #5656a0;
      line-height: 1.4;
      border-top: 1px solid rgba(255,255,255,0.06);
      padding-top: 8px;
    }
  `;

    document.head.appendChild(style);
    document.body.appendChild(overlayEl);

    // Auto-dismiss after 30 seconds
    overlayTimer = setTimeout(removeOverlay, 30000);

    document.getElementById('zt-dismiss').addEventListener('click', () => {
        chrome.runtime.sendMessage({ type: 'SNOOZE_REMINDER', minutes: 0 }).catch(() => { });
        removeOverlay();
    });

    document.getElementById('zt-snooze').addEventListener('click', () => {
        chrome.runtime.sendMessage({ type: 'SNOOZE_REMINDER', minutes: 5 }).catch(() => { });
        removeOverlay();
    });
}

function removeOverlay() {
    if (overlayTimer) { clearTimeout(overlayTimer); overlayTimer = null; }
    if (overlayEl) { overlayEl.remove(); overlayEl = null; }
    const s = document.getElementById('zentime-style');
    if (s) s.remove();
}

chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'SHOW_BREAK_REMINDER') {
        createOverlay(msg.minutesUsed, msg.breakDuration);
    }
});
