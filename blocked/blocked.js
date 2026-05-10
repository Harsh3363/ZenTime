// ── Blocked Page JS ───────────────────────────────────────────
const QUOTES = [
    { text: "Almost everything will work again if you unplug it for a few minutes, including you.", author: "Anne Lamott" },
    { text: "Rest when you're weary. Refresh and renew yourself, your body, your mind, your spirit.", author: "Ralph Marston" },
    { text: "The secret of getting ahead is getting started.", author: "Mark Twain" },
    { text: "You don't have to be great to get started, but you have to get started to be great.", author: "Les Brown" },
    { text: "Take a deep breath. It's just a bad day, not a bad life.", author: "Unknown" },
    { text: "Productivity is never an accident. It is always the result of a commitment to excellence.", author: "Paul J. Meyer" },
    { text: "Your future self is watching you right now through your memories.", author: "Aubrey de Grey" },
    { text: "Digital detox is not about giving up technology. It's about reclaiming your attention.", author: "Cal Newport" },
    { text: "The ability to focus attention on important things is a defining characteristic of intelligence.", author: "Robert J. Shiller" },
    { text: "Spend your time on what matters. You only have 24 hours.", author: "Brian Tracy" },
];

function getParams() {
    const p = new URLSearchParams(window.location.search);
    return { site: p.get('site') || 'this site', reason: p.get('reason') || 'limit' };
}

function countdown() {
    const now = new Date();
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    const diff = midnight - now;
    const h = Math.floor(diff / 3600000);
    const m = Math.floor((diff % 3600000) / 60000);
    const s = Math.floor((diff % 60000) / 1000);
    document.getElementById('countdown').textContent =
        `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function init() {
    const { site, reason } = getParams();
    const isFocus = reason === 'focus';

    // Site info
    document.getElementById('siteTitle').textContent = site;
    document.getElementById('domainBadge').textContent = site;

    if (isFocus) {
        document.getElementById('emoji').textContent = '🎯';
        document.getElementById('reasonText').textContent = 'Focus Mode is active. Stay focused on your work!';
        document.getElementById('timerSection').style.display = 'none';
    } else {
        document.getElementById('reasonText').textContent = `You've used up your daily limit for ${site}. Come back tomorrow!`;
        document.getElementById('extend15Btn').classList.remove('hidden');
        document.getElementById('unblockBtn').classList.remove('hidden');
    }

    // Random quote
    const q = QUOTES[Math.floor(Math.random() * QUOTES.length)];
    document.getElementById('quoteText').textContent = `"${q.text}"`;
    document.getElementById('quoteAuthor').textContent = `– ${q.author}`;

    // Countdown
    if (!isFocus) {
        countdown();
        setInterval(countdown, 1000);
    }

    // Buttons
    document.getElementById('goBackBtn').addEventListener('click', () => history.back());
    document.getElementById('unblockBtn').addEventListener('click', async () => {
        const btn = document.getElementById('unblockBtn');
        btn.disabled = true;
        btn.textContent = 'Unblocking...';
        const res = await chrome.runtime.sendMessage({ type: 'UNBLOCK_SITE', domain: site });
        if (res?.ok) {
            window.location.href = `https://${site}`;
        } else {
            btn.disabled = false;
            btn.textContent = 'Unblock for Today';
        }
    });
    document.getElementById('extend15Btn').addEventListener('click', async () => {
        const btn = document.getElementById('extend15Btn');
        btn.disabled = true;
        btn.textContent = 'Updating limit...';
        const res = await chrome.runtime.sendMessage({ type: 'INCREASE_LIMIT', domain: site, deltaMinutes: 15 });
        if (res?.ok) {
            window.location.href = `https://${site}`;
        } else {
            btn.disabled = false;
            btn.textContent = '+ Add 15 min and Unblock';
        }
    });
    document.getElementById('openSettingsBtn').addEventListener('click', () => {
        chrome.runtime.sendMessage({ type: 'OPEN_OPTIONS' });
    });
}

init();
