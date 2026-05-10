// ── ZenTime Popup JS ──────────────────────────────────────────
const STORAGE_KEYS = {
    DAILY_USAGE: 'dailyUsage',
    SITE_LIMITS: 'siteLimits',
    BLOCKED_TODAY: 'blockedToday',
    SETTINGS: 'settings',
    WHITELIST: 'whitelist',
    FOCUS_MODE: 'focusMode',
    FOCUS_SITES: 'focusSites',
    WEEKLY_USAGE: 'weeklyUsage',
};

let stats = {};

// ── Helpers ───────────────────────────────────────────────────
function fmtSeconds(s) {
    s = Math.floor(s);
    if (s < 60) return `${s}s`;
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (h > 0) return `${h}h ${m}m ${sec}s`;
    return `${m}m ${sec}s`;
}

function totalSeconds(usage) {
    return Object.values(usage || {}).reduce((a, b) => a + b, 0);
}

function sortedSites(usage) {
    return Object.entries(usage || {}).sort((a, b) => b[1] - a[1]);
}

function faviconUrl(domain) {
    return `https://www.google.com/s2/favicons?domain=${domain}&sz=16`;
}

/**
 * Parse a user-entered domain or full URL into a bare hostname.
 * Handles: 'youtube.com', 'www.youtube.com', 'https://www.youtube.com/watch?v=xxx'
 */
function parseDomain(raw) {
    raw = (raw || '').trim().toLowerCase();
    if (!raw) return '';
    try {
        // Prepend scheme if missing so URL() can parse it
        const u = new URL(raw.includes('://') ? raw : `https://${raw}`);
        return u.hostname.replace(/^www\./, '');
    } catch (_) {
        return raw.replace(/^www\./, '');
    }
}

// ── Load & render ──────────────────────────────────────────────
async function load() {
    stats = await chrome.runtime.sendMessage({ type: 'GET_STATS' });
    renderHero();
    renderToday();
    renderLimits();
    renderWeek();
    renderFocusState();
}

function renderHero() {
    const usage = stats.dailyUsage || {};
    const total = totalSeconds(usage);
    document.getElementById('totalTime').textContent = fmtSeconds(total);

    const sorted = sortedSites(usage);
    const top = sorted[0];
    document.getElementById('topSite').textContent = top
        ? `Most visited: ${top[0]} (${fmtSeconds(top[1])})`
        : 'No activity yet';

    const today = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
    document.getElementById('dateLabel').textContent = today;
}

function renderToday() {
    const usage = stats.dailyUsage || {};
    const limits = stats.siteLimits || {};
    const blocked = stats.blockedToday || [];
    const sorted = sortedSites(usage);
    const maxTime = sorted[0]?.[1] || 1;
    const list = document.getElementById('siteList');

    if (sorted.length === 0) {
        list.innerHTML = '<div class="empty-state">No activity yet today 🌱</div>';
        return;
    }

    list.innerHTML = sorted.slice(0, 10).map(([domain, secs]) => {
        const pct = Math.round((secs / maxTime) * 100);
        const limit = limits[domain];
        const isBlocked = blocked.includes(domain);
        const limitSecs = limit ? limit * 60 : null;
        let barClass = '';
        let limitInfo = '';
        if (limitSecs) {
            const pctOfLimit = secs / limitSecs;
            barClass = pctOfLimit >= 1 ? 'over' : pctOfLimit >= 0.75 ? 'warn' : '';
            const remaining = Math.max(0, limitSecs - secs);
            limitInfo = pctOfLimit >= 1
                ? ''
                : `<span class="site-time" style="color:var(--muted);font-size:10px">-${fmtSeconds(remaining)}</span>`;
        }

        return `
    <div class="site-row">
      <img class="site-favicon" src="${faviconUrl(domain)}" onerror="this.style.display='none'" />
      <span class="site-domain" title="${domain}">${domain}</span>
      ${limitInfo}
      <span class="site-time">${fmtSeconds(secs)}</span>
      ${isBlocked ? '<span class="blocked-tag">Blocked</span>' : ''}
      <div class="site-bar-wrap">
        <div class="site-bar ${barClass}" style="width:${pct}%"></div>
      </div>
    </div>`;
    }).join('');
}

function renderLimits() {
    const limits = stats.siteLimits || {};
    const blocked = stats.blockedToday || [];
    const list = document.getElementById('limitsList');
    const entries = Object.entries(limits);

    if (entries.length === 0) {
        list.innerHTML = '<div class="empty-state">No limits set yet 🤷</div>';
        return;
    }

    list.innerHTML = entries.map(([domain, mins]) => {
        const isBlocked = blocked.some(b => domain === b || domain.endsWith(`.${b}`) || b.endsWith(`.${domain}`));
        return `
    <div class="limit-row">
      <img class="site-favicon" src="${faviconUrl(domain)}" onerror="this.style.display='none'" />
      <span class="limit-domain" title="${domain}">${domain}</span>
      <span class="limit-val">${mins}m/day</span>
      <button class="limit-plus" data-domain="${domain}" title="Add 5 minutes">+5m</button>
      ${isBlocked ? `<button class="limit-unblock" data-domain="${domain}" title="Unblock this site">Unblock</button>` : ''}
      <button class="limit-del" data-domain="${domain}" title="Remove limit">✕</button>
    </div>`;
    }).join('');

    list.querySelectorAll('.limit-plus').forEach(btn => {
        btn.addEventListener('click', async () => {
            const domain = btn.dataset.domain;
            await chrome.runtime.sendMessage({ type: 'INCREASE_LIMIT', domain, deltaMinutes: 5 });
            await load();
        });
    });

    list.querySelectorAll('.limit-unblock').forEach(btn => {
        btn.addEventListener('click', async () => {
            const domain = btn.dataset.domain;
            await chrome.runtime.sendMessage({ type: 'UNBLOCK_SITE', domain });
            await load();
        });
    });

    list.querySelectorAll('.limit-del').forEach(btn => {
        btn.addEventListener('click', async () => {
            const domain = btn.dataset.domain;
            const data = await chrome.storage.local.get('siteLimits');
            const lim = data.siteLimits || {};
            delete lim[domain];
            await chrome.storage.local.set({ siteLimits: lim });
            await load();
        });
    });
}

function renderWeek() {
    const weekly = stats.weeklyUsage || {};
    const today = new Date().toISOString().slice(0, 10);

    // Build 7-day array ending today
    const days = [];
    for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        const key = d.toISOString().slice(0, 10);
        const dayUsage = key === today
            ? (stats.dailyUsage || {})
            : (weekly[key] || {});
        const total = totalSeconds(dayUsage);
        days.push({ key, label: d.toLocaleDateString('en', { weekday: 'short' }).slice(0, 3), total });
    }

    const maxTotal = Math.max(...days.map(d => d.total), 1);
    const chart = document.getElementById('weekChart');
    chart.innerHTML = days.map(d => {
        const pct = Math.round((d.total / maxTotal) * 100);
        const isToday = d.key === today;
        return `
    <div class="week-bar-wrap">
      <div class="week-bar-outer">
        <div class="week-bar-inner" style="height:${pct}%;opacity:${isToday ? 1 : 0.6}"></div>
      </div>
      <div class="week-bar-label" style="color:${isToday ? 'var(--accent)' : 'var(--muted)'}">${d.label}</div>
      <div class="week-bar-time">${d.total ? fmtSeconds(d.total) : ''}</div>
    </div>`;
    }).join('');

    // Stats
    const allTotals = days.map(d => d.total);
    const avg = Math.round(allTotals.reduce((a, b) => a + b, 0) / 7);
    const best = Math.min(...allTotals.filter(t => t > 0)) || 0;
    const busiest = Math.max(...allTotals);
    document.getElementById('weekStats').innerHTML = `
    <div class="week-stat"><div class="week-stat-val">${fmtSeconds(avg)}</div><div class="week-stat-lbl">Daily Average</div></div>
    <div class="week-stat"><div class="week-stat-val">${fmtSeconds(best)}</div><div class="week-stat-lbl">Best Day</div></div>
    <div class="week-stat"><div class="week-stat-val">${fmtSeconds(busiest)}</div><div class="week-stat-lbl">Busiest Day</div></div>
    <div class="week-stat"><div class="week-stat-val">${days.filter(d => d.total > 0).length}</div><div class="week-stat-lbl">Active Days</div></div>`;
}

function renderFocusState() {
    const active = stats.focusMode || false;
    const badge = document.getElementById('focusBadge');
    const btn = document.getElementById('focusToggle');
    badge.classList.toggle('hidden', !active);
    btn.classList.toggle('active', active);
    btn.title = active ? 'Disable Focus Mode' : 'Enable Focus Mode';
}

// ── Tabs ──────────────────────────────────────────────────────
document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
        document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
        tab.classList.add('active');
        document.getElementById(`tab-${tab.dataset.tab}`).classList.add('active');
    });
});

// ── Add limit form ────────────────────────────────────────────
document.getElementById('addLimitBtn').addEventListener('click', () => {
    document.getElementById('addLimitForm').classList.toggle('hidden');
    // Pre-fill with current tab's domain
    chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
        if (tab?.url) {
            try {
                const domain = new URL(tab.url).hostname.replace(/^www\./, '');
                if (domain) document.getElementById('limitDomain').value = domain;
            } catch (_) { }
        }
    });
});

document.getElementById('cancelLimitBtn').addEventListener('click', () => {
    document.getElementById('addLimitForm').classList.add('hidden');
});

document.getElementById('saveLimitBtn').addEventListener('click', async () => {
    const domain = parseDomain(document.getElementById('limitDomain').value);
    const mins = parseInt(document.getElementById('limitMinutes').value);
    if (!domain || isNaN(mins) || mins < 1) return;

    await chrome.runtime.sendMessage({ type: 'SET_SITE_LIMIT', domain, minutes: mins, unblockIfAllowed: true });
    document.getElementById('addLimitForm').classList.add('hidden');
    document.getElementById('limitDomain').value = '';
    document.getElementById('limitMinutes').value = '';
    await load();
});

// ── Focus mode toggle ─────────────────────────────────────────
document.getElementById('focusToggle').addEventListener('click', async () => {
    const active = !(stats.focusMode || false);
    await chrome.runtime.sendMessage({ type: 'TOGGLE_FOCUS', active });
    await load();
});

// ── Settings link ─────────────────────────────────────────────
document.getElementById('openOptions').addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
});

// ── Break Now button ──────────────────────────────────────────
document.getElementById('breakBtn').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'SNOOZE_REMINDER', minutes: 5 });
    // Show a quick visual feedback
    const btn = document.getElementById('breakBtn');
    btn.textContent = '✅ Great! Come back in 5 min';
    btn.style.color = 'var(--accent2)';
    setTimeout(() => window.close(), 1500);
});

// ── Init ──────────────────────────────────────────────────────
load();
