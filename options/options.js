// ── ZenTime Options JS ─────────────────────────────────────────

const STORAGE_KEYS = {
    SETTINGS: 'settings',
    SITE_LIMITS: 'siteLimits',
    WHITELIST: 'whitelist',
    FOCUS_MODE: 'focusMode',
    FOCUS_SITES: 'focusSites',
    DAILY_USAGE: 'dailyUsage',
    BLOCKED_TODAY: 'blockedToday',
    WEEKLY_USAGE: 'weeklyUsage',
    LAST_DATE: 'lastDate',
};

const DEFAULT_SETTINGS = {
    reminderEnabled: true,
    reminderInterval: 20,
    reminderSnooze: 5,
    breakDuration: 5,
    focusModeActive: false,
    theme: 'dark',
    motivationalQuotes: true,
    notificationsEnabled: true,
};

/**
 * Parse user-typed domain/URL into a bare hostname.
 * Handles: 'youtube.com', 'www.youtube.com', 'https://www.youtube.com/watch?v=xxx'
 */
function parseDomain(raw) {
    raw = (raw || '').trim().toLowerCase();
    if (!raw) return '';
    try {
        const u = new URL(raw.includes('://') ? raw : `https://${raw}`);
        return u.hostname.replace(/^www\./, '');
    } catch (_) {
        return raw.replace(/^www\./, '');
    }
}

// ── Sidebar navigation ─────────────────────────────────────────
document.querySelectorAll('.nav-item').forEach(item => {
    item.addEventListener('click', () => {
        document.querySelectorAll('.nav-item').forEach(i => i.classList.remove('active'));
        document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
        item.classList.add('active');
        document.getElementById(`sec-${item.dataset.section}`).classList.add('active');
    });
});

// ── Toast ──────────────────────────────────────────────────────
function showToast(msg = '✅ Saved!') {
    const t = document.getElementById('saveToast');
    t.textContent = msg;
    t.classList.add('show');
    setTimeout(() => t.classList.remove('show'), 2000);
}

// ── Load all settings ──────────────────────────────────────────
async function loadAll() {
    const data = await chrome.storage.local.get(null);
    const settings = { ...DEFAULT_SETTINGS, ...(data[STORAGE_KEYS.SETTINGS] || {}) };

    // General
    document.getElementById('notifEnabled').checked = settings.notificationsEnabled;
    document.getElementById('quotesEnabled').checked = settings.motivationalQuotes;

    // Reminders
    document.getElementById('reminderEnabled').checked = settings.reminderEnabled;
    document.getElementById('reminderInterval').value = settings.reminderInterval;
    document.getElementById('reminderSnooze').value = settings.reminderSnooze;
    document.getElementById('breakDuration').value = settings.breakDuration;

    // Limits
    renderLimits(data[STORAGE_KEYS.SITE_LIMITS] || {});

    // Whitelist
    renderWhitelist(data[STORAGE_KEYS.WHITELIST] || []);

    // Focus mode
    document.getElementById('focusModeToggle').checked = data[STORAGE_KEYS.FOCUS_MODE] || false;
    renderFocusSites(data[STORAGE_KEYS.FOCUS_SITES] || []);
}

// ── Save settings helper ───────────────────────────────────────
async function saveSettings() {
    const settings = {
        notificationsEnabled: document.getElementById('notifEnabled').checked,
        motivationalQuotes: document.getElementById('quotesEnabled').checked,
        reminderEnabled: document.getElementById('reminderEnabled').checked,
        reminderInterval: parseInt(document.getElementById('reminderInterval').value) || 20,
        reminderSnooze: parseInt(document.getElementById('reminderSnooze').value) || 5,
        breakDuration: parseInt(document.getElementById('breakDuration').value) || 5,
    };
    await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: settings });
    showToast();
}

// Auto-save on change for all setting inputs
document.querySelectorAll('#sec-general input, #sec-reminders input').forEach(el => {
    el.addEventListener('change', saveSettings);
});

// ── Site Limits ────────────────────────────────────────────────
async function renderLimits(limits) {
    const container = document.getElementById('limitsTable');
    const entries = Object.entries(limits);
    if (entries.length === 0) {
        container.innerHTML = '<div class="empty">No limits set yet. Add one above!</div>';
        return;
    }
    container.innerHTML = entries.map(([domain, mins]) => `
    <div class="table-row">
      <img src="https://www.google.com/s2/favicons?domain=${domain}&sz=16" style="width:16px;height:16px;border-radius:3px" onerror="this.style.display='none'" />
      <span class="table-domain">${domain}</span>
      <span class="table-val">${mins} min/day</span>
      <button class="table-del" data-domain="${domain}">✕</button>
    </div>`).join('');

    container.querySelectorAll('.table-del').forEach(btn => {
        btn.addEventListener('click', async () => {
            const data = await chrome.storage.local.get(STORAGE_KEYS.SITE_LIMITS);
            const lim = data[STORAGE_KEYS.SITE_LIMITS] || {};
            delete lim[btn.dataset.domain];
            await chrome.storage.local.set({ [STORAGE_KEYS.SITE_LIMITS]: lim });
            renderLimits(lim);
            showToast('🗑️ Limit removed');
        });
    });
}

document.getElementById('addLimitBtn').addEventListener('click', async () => {
    const domain = parseDomain(document.getElementById('newLimitDomain').value);
    const mins = parseInt(document.getElementById('newLimitMins').value);
    if (!domain || isNaN(mins) || mins < 1) return;
    await chrome.runtime.sendMessage({ type: 'SET_SITE_LIMIT', domain, minutes: mins, unblockIfAllowed: true });
    const data = await chrome.storage.local.get(STORAGE_KEYS.SITE_LIMITS);
    const limits = data[STORAGE_KEYS.SITE_LIMITS] || {};
    document.getElementById('newLimitDomain').value = '';
    document.getElementById('newLimitMins').value = '';
    renderLimits(limits);
    showToast('⏱ Limit saved');
});

// ── Whitelist ──────────────────────────────────────────────────
async function renderWhitelist(list) {
    const container = document.getElementById('whitelistTable');
    if (list.length === 0) {
        container.innerHTML = '<div class="empty">No whitelisted sites.</div>';
        return;
    }
    container.innerHTML = list.map(domain => `
    <div class="table-row">
      <img src="https://www.google.com/s2/favicons?domain=${domain}&sz=16" style="width:16px;height:16px;border-radius:3px" onerror="this.style.display='none'" />
      <span class="table-domain">${domain}</span>
      <button class="table-del" data-domain="${domain}">✕</button>
    </div>`).join('');

    container.querySelectorAll('.table-del').forEach(btn => {
        btn.addEventListener('click', async () => {
            const data = await chrome.storage.local.get(STORAGE_KEYS.WHITELIST);
            const wl = (data[STORAGE_KEYS.WHITELIST] || []).filter(d => d !== btn.dataset.domain);
            await chrome.storage.local.set({ [STORAGE_KEYS.WHITELIST]: wl });
            renderWhitelist(wl);
            showToast('🗑️ Removed from whitelist');
        });
    });
}

document.getElementById('addWhitelistBtn').addEventListener('click', async () => {
    const domain = parseDomain(document.getElementById('newWhitelistDomain').value);
    if (!domain) return;
    const data = await chrome.storage.local.get(STORAGE_KEYS.WHITELIST);
    const wl = [...new Set([...(data[STORAGE_KEYS.WHITELIST] || []), domain])];
    await chrome.storage.local.set({ [STORAGE_KEYS.WHITELIST]: wl });
    document.getElementById('newWhitelistDomain').value = '';
    renderWhitelist(wl);
    showToast('✅ Added to whitelist');
});

// ── Focus Mode ─────────────────────────────────────────────────
document.getElementById('focusModeToggle').addEventListener('change', async (e) => {
    await chrome.storage.local.set({ [STORAGE_KEYS.FOCUS_MODE]: e.target.checked });
    showToast(e.target.checked ? '🎯 Focus Mode ON' : '🎯 Focus Mode OFF');
});

async function renderFocusSites(sites) {
    const container = document.getElementById('focusSiteList');
    if (sites.length === 0) { container.innerHTML = '<span style="color:var(--muted);font-size:13px">No allowed sites yet.</span>'; return; }
    container.innerHTML = sites.map(s => `
    <span class="tag">${s} <span class="tag-x" data-site="${s}">✕</span></span>`).join('');
    container.querySelectorAll('.tag-x').forEach(x => {
        x.addEventListener('click', async () => {
            const data = await chrome.storage.local.get(STORAGE_KEYS.FOCUS_SITES);
            const fs = (data[STORAGE_KEYS.FOCUS_SITES] || []).filter(d => d !== x.dataset.site);
            await chrome.storage.local.set({ [STORAGE_KEYS.FOCUS_SITES]: fs });
            renderFocusSites(fs);
        });
    });
}

document.getElementById('addFocusSiteBtn').addEventListener('click', async () => {
    const domain = parseDomain(document.getElementById('newFocusSite').value);
    if (!domain) return;
    const data = await chrome.storage.local.get(STORAGE_KEYS.FOCUS_SITES);
    const fs = [...new Set([...(data[STORAGE_KEYS.FOCUS_SITES] || []), domain])];
    await chrome.storage.local.set({ [STORAGE_KEYS.FOCUS_SITES]: fs });
    document.getElementById('newFocusSite').value = '';
    renderFocusSites(fs);
    showToast('✅ Focus site added');
});

// ── Data Management ────────────────────────────────────────────
document.getElementById('resetTodayBtn').addEventListener('click', async () => {
    if (!confirm('Reset all tracking data for today? This will unblock all sites.')) return;
    await chrome.runtime.sendMessage({ type: 'CLEAR_ALL_RULES' }); // Remove DNR block rules
    await chrome.storage.local.set({
        [STORAGE_KEYS.DAILY_USAGE]: {},
        [STORAGE_KEYS.BLOCKED_TODAY]: [],
    });
    showToast('♻️ Today reset!');
});

document.getElementById('resetAllBtn').addEventListener('click', async () => {
    if (!confirm('This will erase ALL data including history, limits, and settings. Are you sure?')) return;
    await chrome.runtime.sendMessage({ type: 'CLEAR_ALL_RULES' }); // Remove all DNR block rules first
    await chrome.storage.local.clear();
    showToast('🗑️ All data cleared');
    setTimeout(() => loadAll(), 500);
});

document.getElementById('exportBtn').addEventListener('click', async () => {
    const data = await chrome.storage.local.get(null);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `zentime-data-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('💾 Exported!');
});

// ── Init ───────────────────────────────────────────────────────
loadAll();
