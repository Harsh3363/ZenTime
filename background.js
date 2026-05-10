// ============================================================
// ZenTime Background Service Worker
// Handles: tracking, blocking, alarms, notifications
// ============================================================
import {
  getDateKey,
  splitIntervalByLocalDay,
} from './utils/dayBoundary.js';

const STORAGE_KEYS = {
  DAILY_USAGE: 'dailyUsage',
  SITE_LIMITS: 'siteLimits',
  BLOCKED_TODAY: 'blockedToday',
  SETTINGS: 'settings',
  ACTIVE_START: 'activeStart',
  WHITELIST: 'whitelist',
  FOCUS_MODE: 'focusMode',
  FOCUS_SITES: 'focusSites',
  WEEKLY_USAGE: 'weeklyUsage',
  LAST_DATE: 'lastDate',
};

const DEFAULT_SETTINGS = {
  reminderEnabled: true,
  reminderInterval: 20, // minutes of continuous use before reminder
  reminderSnooze: 5,   // minutes to snooze reminder
  breakDuration: 5,    // suggested break in minutes
  focusModeActive: false,
  theme: 'dark',
  motivationalQuotes: true,
  notificationsEnabled: true,
};

// ── Alarm names ──────────────────────────────────────────────
const ALARM_TRACKER = 'zentime_tracker';   // every 1 min heartbeat
const ALARM_REMINDER = 'zentime_reminder';  // continuous-use reminder
const ALARM_MIDNIGHT = 'zentime_midnight';  // daily reset

// ── State ────────────────────────────────────────────────────
let activeTabId = null;
let activeTabUrl = null;
let activeTabStart = null; // timestamp when current site activated

// ============================================================
// INITIALISATION
// ============================================================
chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  if (!existing[STORAGE_KEYS.SETTINGS]) {
    await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: DEFAULT_SETTINGS });
  }
  await initDailyData();
  setupAlarms();
  await syncBlockRules(); // Install DNR rules for any already-blocked sites
});

chrome.runtime.onStartup.addListener(async () => {
  await checkDateRollover();
  setupAlarms();
  await initActiveTab();    // Re-anchor tracking after Chrome restart
  await syncBlockRules();   // Re-apply DNR rules (they persist, but re-sync to be safe)
});

// Re-establish which tab is active when the service worker wakes up.
// MV3 service workers can be killed at any time; in-memory state (activeTabId etc.)
// is lost. This queries Chrome to restore it.
async function initActiveTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.id) {
      const domain = extractDomain(tab.url || '');
      if (domain) {
        activeTabId = tab.id;
        activeTabUrl = domain;
        activeTabStart = Date.now();
        await saveTrackingState();
      }
    }
  } catch (_) { }
}

// ── Session-persisted tracking state ──────────────────────────
// chrome.storage.session survives SW kills within a browser session.
// Without this, every alarm wake resets activeTabStart to 'now',
// causing near-zero seconds to flush each tick (major tracking loss).

async function saveTrackingState() {
  try {
    if (activeTabId && activeTabUrl && activeTabStart) {
      await chrome.storage.session.set({
        _ztId: activeTabId,
        _ztUrl: activeTabUrl,
        _ztStart: activeTabStart,
      });
    } else {
      await chrome.storage.session.remove(['_ztId', '_ztUrl', '_ztStart']);
    }
  } catch (_) { }
}

/**
 * Restore in-memory tracking vars after SW was killed.
 * Only restores if the saved tab still shows the same domain.
 * Returns true if restored, false if stale/missing (fall back to initActiveTab).
 */
async function restoreTrackingState() {
  try {
    const d = await chrome.storage.session.get(['_ztId', '_ztUrl', '_ztStart']);
    if (!d._ztId || !d._ztUrl || !d._ztStart) return false;
    const tab = await chrome.tabs.get(d._ztId);
    const domain = extractDomain(tab.url || '');
    if (domain === d._ztUrl) {
      activeTabId = d._ztId;
      activeTabUrl = d._ztUrl;
      activeTabStart = d._ztStart; // ← Real original start, NOT now!
      return true;
    }
    await chrome.storage.session.remove(['_ztId', '_ztUrl', '_ztStart']);
    return false;
  } catch (_) {
    return false;
  }
}

function setupAlarms() {
  chrome.alarms.create(ALARM_TRACKER, { periodInMinutes: 1 });
  scheduleMidnightAlarm();
}

function scheduleMidnightAlarm() {
  const now = new Date();
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  const minsUntilMidnight = (midnight - now) / 60000;
  chrome.alarms.create(ALARM_MIDNIGHT, { delayInMinutes: minsUntilMidnight });
}

// ============================================================
// DATE ROLLOVER
// ============================================================
async function initDailyData() {
  const today = getToday();
  const data = await chrome.storage.local.get([STORAGE_KEYS.LAST_DATE, STORAGE_KEYS.DAILY_USAGE, STORAGE_KEYS.WEEKLY_USAGE]);

  if (data[STORAGE_KEYS.LAST_DATE] !== today) {
    // Archive yesterday's data into weekly
    const weekly = data[STORAGE_KEYS.WEEKLY_USAGE] || {};
    if (data[STORAGE_KEYS.DAILY_USAGE] && data[STORAGE_KEYS.LAST_DATE]) {
      const entries = Object.entries(weekly);
      if (entries.length >= 7) {
        const sorted = entries.sort((a, b) => a[0].localeCompare(b[0]));
        delete weekly[sorted[0][0]];
      }
      weekly[data[STORAGE_KEYS.LAST_DATE]] = data[STORAGE_KEYS.DAILY_USAGE];
    }
    await chrome.storage.local.set({
      [STORAGE_KEYS.LAST_DATE]: today,
      [STORAGE_KEYS.DAILY_USAGE]: {},
      [STORAGE_KEYS.BLOCKED_TODAY]: [],
      [STORAGE_KEYS.WEEKLY_USAGE]: weekly,
    });
    // Remove all DNR block rules on the new day
    await clearAllBlockRules();
  }
}

async function checkDateRollover() {
  await initDailyData();
}

function getToday() {
  return getDateKey();
}

async function addElapsedToDailyUsage(domain, elapsedSeconds) {
  if (!domain || elapsedSeconds <= 0) return;

  const data = await chrome.storage.local.get(STORAGE_KEYS.DAILY_USAGE);
  const usage = data[STORAGE_KEYS.DAILY_USAGE] || {};
  usage[domain] = (usage[domain] || 0) + elapsedSeconds;
  await chrome.storage.local.set({ [STORAGE_KEYS.DAILY_USAGE]: usage });
}

// ============================================================
// TAB TRACKING
// ============================================================
async function onTabActivated(tabId) {
  // Flush previous tab's time (with real start from session or in-memory)
  await flushActiveTime();

  try {
    const tab = await chrome.tabs.get(tabId);
    if (tab && tab.url) {
      const domain = extractDomain(tab.url);
      if (domain) {
        activeTabId = tabId;
        activeTabUrl = domain;
        activeTabStart = Date.now();
        await saveTrackingState(); // Persist so next SW wake knows real start
        await checkSiteStatus(domain, tab.id);
      } else {
        activeTabId = activeTabUrl = activeTabStart = null;
        await saveTrackingState(); // Clear session (chrome:// page)
      }
    }
  } catch (_) {
    activeTabId = activeTabUrl = activeTabStart = null;
    await saveTrackingState();
  }
}

async function flushActiveTime() {
  if (!activeTabUrl || !activeTabStart) return;

  const now = Date.now();
  const chunks = splitIntervalByLocalDay(activeTabStart, now);
  for (const chunk of chunks) {
    await addElapsedToDailyUsage(activeTabUrl, chunk.seconds);
    if (chunk.dateKey !== getToday()) {
      await checkDateRollover();
    }
  }

  // Move the window forward and persist so next SW wake uses correct value.
  activeTabStart = now;
  await saveTrackingState();
}

function extractDomain(url) {
  try {
    const u = new URL(url);
    if (!['http:', 'https:'].includes(u.protocol)) return null;
    return u.hostname.replace(/^www\./, '');
  } catch (_) {
    return null;
  }
}

/**
 * Returns true if `tabDomain` matches `limitDomain` exactly OR is a subdomain of it.
 * e.g. limitDomain='primevideo.com' matches 'primevideo.com', 'watch.primevideo.com' etc.
 */
function domainMatchesLimit(tabDomain, limitDomain) {
  return tabDomain === limitDomain || tabDomain.endsWith('.' + limitDomain);
}

async function maybeUnblockDomainAfterLimitChange(domain) {
  const data = await chrome.storage.local.get([
    STORAGE_KEYS.SITE_LIMITS,
    STORAGE_KEYS.DAILY_USAGE,
    STORAGE_KEYS.BLOCKED_TODAY,
  ]);

  const limits = data[STORAGE_KEYS.SITE_LIMITS] || {};
  const usage = data[STORAGE_KEYS.DAILY_USAGE] || {};
  const blockedToday = data[STORAGE_KEYS.BLOCKED_TODAY] || [];
  const limitMins = limits[domain];

  if (!limitMins) return { unblocked: false, reason: 'no-limit' };

  const usedSeconds = Object.entries(usage)
    .filter(([d]) => domainMatchesLimit(d, domain))
    .reduce((sum, [, secs]) => sum + secs, 0);
  const limitSeconds = limitMins * 60;

  if (usedSeconds >= limitSeconds) return { unblocked: false, reason: 'still-over-limit' };

  const toRemove = blockedToday.filter(b => domainMatchesLimit(domain, b));
  if (!toRemove.length) return { unblocked: false, reason: 'not-blocked' };

  const updatedBlocked = blockedToday.filter(b => !toRemove.includes(b));
  await chrome.storage.local.set({ [STORAGE_KEYS.BLOCKED_TODAY]: updatedBlocked });
  for (const blockedDomain of toRemove) {
    await removeBlockRule(blockedDomain);
  }

  return { unblocked: true, reason: 'limit-increased' };
}

// ============================================================
// SITE STATUS / BLOCKING
// ============================================================
async function checkSiteStatus(domain, tabId) {
  const data = await chrome.storage.local.get([
    STORAGE_KEYS.SITE_LIMITS,
    STORAGE_KEYS.BLOCKED_TODAY,
    STORAGE_KEYS.DAILY_USAGE,
    STORAGE_KEYS.WHITELIST,
    STORAGE_KEYS.SETTINGS,
    STORAGE_KEYS.FOCUS_MODE,
    STORAGE_KEYS.FOCUS_SITES,
  ]);

  const whitelist = data[STORAGE_KEYS.WHITELIST] || [];
  const blockedToday = data[STORAGE_KEYS.BLOCKED_TODAY] || [];
  const limits = data[STORAGE_KEYS.SITE_LIMITS] || {};
  const usage = data[STORAGE_KEYS.DAILY_USAGE] || {};
  const focusMode = data[STORAGE_KEYS.FOCUS_MODE] || false;
  const focusSites = data[STORAGE_KEYS.FOCUS_SITES] || [];
  const settings = data[STORAGE_KEYS.SETTINGS] || DEFAULT_SETTINGS;

  // Whitelist: exact match OR subdomain match
  if (whitelist.some(w => domainMatchesLimit(domain, w))) return;

  // Focus mode: block everything unless domain matches an allowed focus site
  if (focusMode && !focusSites.some(f => domainMatchesLimit(domain, f))) {
    redirectToBlocked(tabId, domain, 'focus');
    return;
  }

  // Already blocked for today: match if any blocked entry covers current domain
  const blockingEntry = blockedToday.find(b => domainMatchesLimit(domain, b));
  if (blockingEntry) {
    redirectToBlocked(tabId, blockingEntry, 'limit');
    return;
  }

  // Find the limit entry that applies to this domain (exact or parent domain)
  const limitEntry = Object.entries(limits).find(([ld]) => domainMatchesLimit(domain, ld));
  if (limitEntry) {
    const [limitDomain, limitMins] = limitEntry;
    // Sum usage across the limit domain AND all its tracked subdomains
    const usedSeconds = Object.entries(usage)
      .filter(([d]) => domainMatchesLimit(d, limitDomain))
      .reduce((sum, [, secs]) => sum + secs, 0);
    const limitSeconds = limitMins * 60;
    if (usedSeconds >= limitSeconds) {
      // Store the parent limit domain as blocked (covers all subdomains)
      const updated = [...new Set([...blockedToday, limitDomain])];
      await chrome.storage.local.set({ [STORAGE_KEYS.BLOCKED_TODAY]: updated });
      // Add DNR rule first (network-level, survives SW sleep) then redirect current tab
      await addBlockRule(limitDomain);
      redirectToBlocked(tabId, limitDomain, 'limit');

      if (settings.notificationsEnabled) {
        chrome.notifications.create({
          type: 'basic',
          iconUrl: '../icons/icon128.png',
          title: '⏰ Time Limit Reached',
          message: `You've used up your daily time on ${limitDomain}.`,
          priority: 2,
        });
      }
    }
  }
}

function redirectToBlocked(tabId, domain, reason) {
  // Immediately redirect the current tab (fast UX feedback on the active tab)
  const blockedUrl = chrome.runtime.getURL(`blocked/blocked.html?site=${encodeURIComponent(domain)}&reason=${reason}`);
  chrome.tabs.update(tabId, { url: blockedUrl }).catch(() => { });
}

// ============================================================
// DNR-BASED BLOCKING (network-level, reliable across all tabs)
// declarativeNetRequest rules intercept requests BEFORE the page
// loads, so blocking works even when the service worker is asleep.
// ============================================================

/** Stable integer rule ID for a domain (djb2 hash). */
function domainToRuleId(domain) {
  let h = 5381;
  for (let i = 0; i < domain.length; i++) {
    h = (((h << 5) + h) ^ domain.charCodeAt(i)) & 0x7FFFFFFF;
  }
  return (h % 999000) + 1000; // IDs 1000-999999
}

/** Add a DNR redirect rule so the domain (and all subdomains) go to blocked.html. */
async function addBlockRule(domain) {
  const ruleId = domainToRuleId(domain);
  const extensionPath = `/blocked/blocked.html?site=${encodeURIComponent(domain)}&reason=limit`;
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [ruleId], // replace if already exists
      addRules: [{
        id: ruleId,
        priority: 10,
        action: { type: 'redirect', redirect: { extensionPath } },
        condition: {
          // ||domain matches domain + all subdomains
          urlFilter: `||${domain}`,
          resourceTypes: ['main_frame'],
        },
      }],
    });
  } catch (e) {
    console.error('ZenTime DNR addBlockRule error:', e);
  }
}

/** Remove the DNR rule for a domain (when unblocking). */
async function removeBlockRule(domain) {
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [domainToRuleId(domain)] });
  } catch (_) { }
}

/** Remove ALL dynamic block rules (used on midnight reset or full data wipe). */
async function clearAllBlockRules() {
  try {
    const existing = await chrome.declarativeNetRequest.getDynamicRules();
    if (existing.length) {
      await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: existing.map(r => r.id) });
    }
  } catch (_) { }
}

/** Sync DNR rules with persisted blockedToday (called on startup). */
async function syncBlockRules() {
  await clearAllBlockRules();
  const data = await chrome.storage.local.get(STORAGE_KEYS.BLOCKED_TODAY);
  const blockedToday = data[STORAGE_KEYS.BLOCKED_TODAY] || [];
  for (const domain of blockedToday) {
    await addBlockRule(domain);
  }
}

// ============================================================
// CONTINUOUS USE REMINDER
// ============================================================
let continuousUseStart = null;
let reminderSnoozedUntil = null;

async function handleReminderCheck() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  const settings = data[STORAGE_KEYS.SETTINGS] || DEFAULT_SETTINGS;

  if (!settings.reminderEnabled) return;

  const now = Date.now();

  // Snoozed?
  if (reminderSnoozedUntil && now < reminderSnoozedUntil) return;

  if (!continuousUseStart) {
    continuousUseStart = now;
    return;
  }

  const minutesUsed = (now - continuousUseStart) / 60000;
  if (minutesUsed >= settings.reminderInterval) {
    // Fire notification
    chrome.notifications.create('zentime_break', {
      type: 'basic',
      iconUrl: '../icons/icon128.png',
      title: '👁️ Time for a Break!',
      message: `You've been using your screen for ${Math.round(minutesUsed)} minutes. Take a ${settings.breakDuration}-minute break!`,
      buttons: [{ title: 'Snooze 5 min' }, { title: 'Dismiss' }],
      priority: 2,
    });

    // Send message to content script for overlay
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id) {
        chrome.tabs.sendMessage(tab.id, {
          type: 'SHOW_BREAK_REMINDER',
          minutesUsed: Math.round(minutesUsed),
          breakDuration: settings.breakDuration,
        }).catch(() => { });
      }
    } catch (_) { }

    continuousUseStart = now; // reset after reminder
  }
}

// ============================================================
// ALARM HANDLER
// ============================================================
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_TRACKER) {
    // If SW was restarted (in-memory state is null), try to restore from session.
    // restoreTrackingState recovers the REAL activeTabStart from before SW was killed.
    // Only fall back to initActiveTab (sets start = now) if session has no data.
    if (!activeTabId) {
      const restored = await restoreTrackingState();
      if (!restored) await initActiveTab();
    }

    await flushActiveTime();
    await checkDateRollover();
    await handleReminderCheck();

    if (activeTabId && activeTabUrl) {
      await checkSiteStatus(activeTabUrl, activeTabId);
    }
  }

  if (alarm.name === ALARM_MIDNIGHT) {
    await checkDateRollover();
    scheduleMidnightAlarm();
  }
});

// Handle notification button clicks
chrome.notifications.onButtonClicked.addListener((notifId, btnIdx) => {
  if (notifId === 'zentime_break') {
    if (btnIdx === 0) {
      // Snooze
      reminderSnoozedUntil = Date.now() + 5 * 60000;
      continuousUseStart = Date.now();
    } else {
      continuousUseStart = Date.now();
    }
  }
  chrome.notifications.clear(notifId);
});

// ============================================================
// TAB EVENT LISTENERS
// ============================================================
chrome.tabs.onActivated.addListener(async (info) => {
  await onTabActivated(info.tabId);
  continuousUseStart = null; // reset on tab switch
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete') return;
  const domain = extractDomain(tab.url || '');
  if (!domain) return;

  // Only act on the currently active tab.
  // Use tabId === activeTabId (reliable) rather than tab.active (unreliable in MV3).
  // If activeTabId is null (SW just woke up), fall back to tab.active.
  const isActiveTab = (activeTabId !== null)
    ? tabId === activeTabId
    : tab.active === true;

  if (isActiveTab) {
    if (domain !== activeTabUrl) {
      // Tab navigated to a new domain (e.g. typed a URL in a new tab)
      await onTabActivated(tabId);
      continuousUseStart = null;
    } else {
      // Same domain reload — just re-check block status
      await checkSiteStatus(domain, tabId);
    }
  }
});

chrome.windows.onFocusChanged.addListener(async (windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) {
    await flushActiveTime();    // flushActiveTime saves new start — then we null it
    activeTabStart = null;      // Stop accumulating while browser is not focused
    await saveTrackingState();  // Persist null start so SW wake doesn't double-count
    continuousUseStart = null;
  } else {
    const [tab] = await chrome.tabs.query({ active: true, windowId }).catch(() => [[]]);
    if (tab) await onTabActivated(tab.id);
  }
});

// ============================================================
// MESSAGE HANDLER (from popup / options / content)
// ============================================================
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    if (msg.type === 'GET_STATS') {
      await flushActiveTime();
      await checkDateRollover();
      const data = await chrome.storage.local.get([
        STORAGE_KEYS.DAILY_USAGE,
        STORAGE_KEYS.SITE_LIMITS,
        STORAGE_KEYS.BLOCKED_TODAY,
        STORAGE_KEYS.WEEKLY_USAGE,
        STORAGE_KEYS.SETTINGS,
        STORAGE_KEYS.WHITELIST,
        STORAGE_KEYS.FOCUS_MODE,
        STORAGE_KEYS.FOCUS_SITES,
      ]);
      // Include any unflushed time for the active tab
      const usage = { ...(data[STORAGE_KEYS.DAILY_USAGE] || {}) };
      if (activeTabUrl && activeTabStart) {
        const extra = Math.floor((Date.now() - activeTabStart) / 1000);
        usage[activeTabUrl] = (usage[activeTabUrl] || 0) + extra;
      }
      sendResponse({ ...data, [STORAGE_KEYS.DAILY_USAGE]: usage });
    }

    if (msg.type === 'UNBLOCK_SITE') {
      const data = await chrome.storage.local.get(STORAGE_KEYS.BLOCKED_TODAY);
      const blockedToday = data[STORAGE_KEYS.BLOCKED_TODAY] || [];
      const toRemove = blockedToday.filter(d => domainMatchesLimit(msg.domain, d));
      const blocked = blockedToday.filter(d => !toRemove.includes(d));
      await chrome.storage.local.set({ [STORAGE_KEYS.BLOCKED_TODAY]: blocked });
      for (const domain of toRemove) {
        await removeBlockRule(domain); // Remove DNR rules so site is accessible again
      }
      sendResponse({ ok: true });
    }

    if (msg.type === 'RESET_SITE') {
      const data = await chrome.storage.local.get(STORAGE_KEYS.DAILY_USAGE);
      const usage = data[STORAGE_KEYS.DAILY_USAGE] || {};
      delete usage[msg.domain];
      const blocked = ((await chrome.storage.local.get(STORAGE_KEYS.BLOCKED_TODAY))[STORAGE_KEYS.BLOCKED_TODAY] || []).filter(d => d !== msg.domain);
      await chrome.storage.local.set({ [STORAGE_KEYS.DAILY_USAGE]: usage, [STORAGE_KEYS.BLOCKED_TODAY]: blocked });
      await removeBlockRule(msg.domain); // Remove DNR rule so site is accessible again
      sendResponse({ ok: true });
    }

    if (msg.type === 'SNOOZE_REMINDER') {
      reminderSnoozedUntil = Date.now() + (msg.minutes || 5) * 60000;
      continuousUseStart = Date.now();
      sendResponse({ ok: true });
    }

    if (msg.type === 'SET_SITE_LIMIT') {
      const domain = (msg.domain || '').toLowerCase().trim();
      const minutes = Number(msg.minutes);
      if (!domain || !Number.isFinite(minutes) || minutes < 1) {
        sendResponse({ ok: false, error: 'invalid-payload' });
        return;
      }

      const data = await chrome.storage.local.get(STORAGE_KEYS.SITE_LIMITS);
      const limits = data[STORAGE_KEYS.SITE_LIMITS] || {};
      limits[domain] = Math.floor(minutes);
      await chrome.storage.local.set({ [STORAGE_KEYS.SITE_LIMITS]: limits });

      let result = { unblocked: false, reason: 'not-requested' };
      if (msg.unblockIfAllowed !== false) {
        result = await maybeUnblockDomainAfterLimitChange(domain);
      }
      sendResponse({ ok: true, ...result, minutes: limits[domain] });
    }

    if (msg.type === 'INCREASE_LIMIT') {
      const domain = (msg.domain || '').toLowerCase().trim();
      const delta = Number(msg.deltaMinutes || 0);
      if (!domain || !Number.isFinite(delta) || delta < 1) {
        sendResponse({ ok: false, error: 'invalid-payload' });
        return;
      }

      const data = await chrome.storage.local.get(STORAGE_KEYS.SITE_LIMITS);
      const limits = data[STORAGE_KEYS.SITE_LIMITS] || {};
      const current = Number(limits[domain] || 0);
      if (current < 1) {
        sendResponse({ ok: false, error: 'missing-limit' });
        return;
      }

      limits[domain] = current + Math.floor(delta);
      await chrome.storage.local.set({ [STORAGE_KEYS.SITE_LIMITS]: limits });

      const result = await maybeUnblockDomainAfterLimitChange(domain);
      sendResponse({ ok: true, ...result, minutes: limits[domain] });
    }

    if (msg.type === 'TOGGLE_FOCUS') {
      await chrome.storage.local.set({ [STORAGE_KEYS.FOCUS_MODE]: msg.active });
      sendResponse({ ok: true });
    }

    if (msg.type === 'OPEN_OPTIONS') {
      chrome.runtime.openOptionsPage();
      sendResponse({ ok: true });
    }

    if (msg.type === 'CLEAR_ALL_RULES') {
      await clearAllBlockRules();
      sendResponse({ ok: true });
    }
  })();
  return true; // keep channel open for async
});
