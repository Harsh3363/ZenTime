# ZenTime – Screen Time Manager (Chrome Extension)

ZenTime helps you **track daily website usage**, **set time limits**, **block distractions**, and **take healthier breaks** with reminders and focus mode.

## Features

- **Daily screen-time tracking (per domain)**
  - Tracks time spent on each website domain (e.g. `youtube.com`).
  - Aggregates subdomains correctly (e.g. `m.youtube.com` counts toward `youtube.com` limits when configured).

- **Automatic new-day reset (local midnight)**
  - Daily usage is **reset automatically at your local midnight**.
  - Time that spans across midnight is **split correctly** so “yesterday” and “today” don’t mix.
  - Yesterday’s usage is archived into **weekly usage history** (keeps up to 7 days).

- **Site time limits + blocking**
  - Set per-site daily limits (minutes).
  - When a site hits its limit, ZenTime blocks it by redirecting to a local blocked page.
  - Blocking is implemented with **Declarative Net Request (DNR)** rules for reliability.

- **Focus Mode**
  - Optional mode that blocks everything except an allowed “focus list”.

- **Break reminders**
  - Optional “continuous use” reminder notifications after a set number of minutes.
  - Includes snooze support.

## Install / Run locally (Developer mode)

1. Open Chrome and go to `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked**
4. Select this project folder:
   - `Screen time extension`
5. Pin ZenTime from the extensions toolbar for easy access.

## How it works (high level)

- **Background service worker** (`background.js`)
  - Maintains the active tab domain and start timestamp.
  - Every minute it “flushes” elapsed time into `chrome.storage.local`.
  - Enforces limits and installs/removes DNR rules for blocked sites.
  - Performs **daily rollover** at local midnight and also self-heals if Chrome misses the exact alarm.

- **Popup UI** (`popup/`)
  - Displays today’s usage and controls actions like setting limits, resetting a site, etc.

- **Options page** (`options/`)
  - Configure settings, whitelist, focus mode allowlist, reminder settings, etc.

- **Blocked page** (`blocked/`)
  - Shown when a limit/focus mode blocks a site.

## Permissions (why ZenTime needs them)

- **storage**: save usage totals, limits, settings
- **tabs**: detect active tab and its URL domain
- **alarms**: periodic tracking heartbeat + daily rollover scheduling
- **notifications**: break reminders and limit notifications
- **declarativeNetRequest / declarativeNetRequestFeedback**: reliable blocking before page load
- **host_permissions `<all_urls>`**: needed to read domains and apply blocking consistently

## Testing

There are lightweight unit tests for day-boundary logic (midnight rollover splitting).

```bash
node --test
```

## Repo structure

```
.
├─ background.js
├─ manifest.json
├─ content.js
├─ popup/
├─ options/
├─ blocked/
├─ utils/
│  └─ dayBoundary.js
└─ tests/
   └─ dayBoundary.test.js
```

## Roadmap ideas

- Export weekly stats (CSV/JSON)
- Per-category rules (social, video, shopping)
- Streaks and goals
- Optional “grace minutes” before blocking

## License

MIT (recommended). If you want a different license, tell me and I’ll add it.

