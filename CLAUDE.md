# Tanaydana (ppp-crypto-journal): project notes for Claude

Multi-user crypto trading journal + personal finance + mood diary web app,
live at tanaydana.com. Static HTML/CSS/JS (no build step, no framework),
Supabase backend (Postgres + Auth + Storage), hosted as a **Cloudflare Worker
with static assets** (`worker.js` + `wrangler.toml`), deployed automatically
on every push to `main` of the GitHub repo
`williamharrysarnonobal-coder/ppp-crypto-journal`.

The owner works on this from more than one machine (office laptop, home, and
Claude Code on the web), so **this file is the shared memory between those
sessions**. Anything a new session must know belongs here.

## Keep this file current (standing rule)

When a change adds a feature, a table, a convention, or a rule the next
session would otherwise have to rediscover, update this file **in the same
commit**. Remove anything that stops being true. Never put secrets here.

## Working with the owner

- Reply in **Tagalog/Taglish** (they sometimes switch to English; follow the
  latest message). All app UI copy stays in **English**.
- Keep answers short: the result and what to do next, not long explanations.
- Ask (with clear options) before building when a UI term or a business rule
  is ambiguous; don't guess repeatedly. Don't build duplicate features; check
  whether something similar already exists first.
- Finish assigned work end-to-end: implement, verify, commit, push, then
  report. Don't stop for routine approvals.
- Check **mobile (390px)** after every UI change: no sideways scroll, nothing
  cut off.
- Analysis panels compare **trades (win/loss counts, R), not money**: account
  sizes differ, so money misleads.
- Not deeply technical with git/Supabase: give exact click paths when they
  must do something themselves (e.g. running a SQL file).

## Verify, then push (every change)

1. `node -c js/dashboard.js` (and `node -c worker.js` if touched).
2. CSS `{`/`}` counts match; HTML open/close tag counts match.
3. Run the test harness in `tests/` (see `tests/README.md`):
   `node tests/runall.js` (~100 sims, must print "lahat pumasa") and
   `node tests/probe-mobile.js` (headless Chrome at 390px, fake Supabase).
   For a one-off browser check of a new feature, write it in
   `tests/mid-dbg.txt`, then `node tests/mk-dbg.js && node tests/probe-dbg.js`.
   When a change alters text a sim greps for, update the sim in the same
   commit. Also check the feature by hand in the browser.
4. Bump the cache-busting `?v=N` on `js/dashboard.js` and/or `css/style.css`
   in **every** `*.html` that loads them (the app is heavily cached; a missed
   bump looks like "walang nagbago").
5. Commit with a descriptive message and `git push origin main`. The push is
   the deploy. Only push when everything passed; batch small edits into one
   push per finished piece of work.

Git note (office laptop only): `git` is not on PATH; use GitHub Desktop's
bundled `git.exe` under `%LOCALAPPDATA%\GitHubDesktop\app-*\resources\app\git\cmd\`.

`dashboard.js` has mixed CRLF/LF line endings: when doing scripted
find/replace, try the LF form, then the CRLF form.

## Security rules (never break)

- Only the Supabase **anon/publishable** key may appear in browser code
  (`js/supabase.js`). The `sb_secret_`/service_role key lives only in
  Cloudflare Worker secrets and the local bot scripts.
- The v2 bots (`btc_live_bot_v2.py`, `crypto_live_bot_v2.py`) ARE committed (as a
  backup); their secrets live in `bot_secrets.py` next to them (gitignored,
  never commit or print it). Keep it that way: never paste a token or key back
  into a committed script. `.assetsignore` keeps every `*.py` off the site.
- `btc_live_bot.py`, `crypto_live_bot.py`, `economic_calendar_bot.py`,
  `screener_bot.py` contain Telegram + Supabase secrets: they are
  `.gitignore`d, must never be committed, and their secrets must never be
  printed or pasted anywhere. They exist only on the office laptop.
- Cloudflare secrets (set in the dashboard, never in code):
  `SUPABASE_SERVICE_ROLE_KEY`, `VAPID_PRIVATE_KEY`, `UPSCALE_ENC_KEY`,
  `TELEGRAM_BOT_TOKEN`, `TELEGRAM_NEWS_CHAT_ID`.
- Upscale API keys are stored **encrypted** (`upscale_api_key_enc`) and never
  returned to the browser; the Worker decrypts and calls Upscale. The data
  backup strips that column. Shared/reused secrets still get real encryption
  at rest, never plaintext or obfuscation.
- **Supabase security advisor** (2026-12-09, `supabase_security_hardening.sql`,
  already applied): Supabase emailed "rls_disabled_in_public" for the unused,
  empty leftover tables `coin_status` / `sync_state` (no SQL file, not used by
  the app or bots) → RLS on, no policies (service key only). The signup trigger
  functions `handle_new_user_access/_profile` are no longer callable via
  `/rpc` (EXECUTE revoked; triggers still fire). Kept on purpose:
  `is_admin`/`is_approved_user` (used by RLS) and `get_email_for_username`
  (username login; lets anyone look up the email behind a username).
  Leaked password protection is a dashboard toggle (Auth → Email), owner's call.
  Claude Code has the **Supabase MCP** (project-scoped to this project) for
  SQL/RLS checks; still confirm destructive or financial edits first.
- Admin status is role-based (`user_access.role`), never a hardcoded email.
  New signups are `pending` and blocked by RLS (`is_approved_user()`) until an
  admin approves them in the Admin Console.

## Stack / files

- Pages: `index.html`, `login.html`, `signup.html`, `forgot-password.html`,
  `reset-password.html`, `dashboard.html` (single-page app shell; views
  switch via `switchView(name)`, no router).
- `js/dashboard.js`: almost all app logic (very large, ~33k lines).
- `css/style.css`: all styling; dark/light via `[data-theme]` + CSS vars.
- `js/supabase.js` (URL + anon key + client), `js/auth.js`.
- `worker.js`: Cloudflare Worker: static assets plus `/api/*` (Upscale proxy,
  volume, push test) and a **cron every minute** (`wrangler.toml`
  `[triggers]`) that sends phone push notifications.
- `sw.js`: service worker for web push; a tap opens the exact item via a
  `#open=KEY` deep link.
- `.assetsignore` keeps non-site files off tanaydana.com: `worker.js`,
  `wrangler.toml`, `CLAUDE.md`, `supabase_*.sql`, `tests/`. Add any new
  internal file there.
- `supabase_*.sql`: one file per feature, run **by the owner** in the Supabase
  SQL Editor. Settings › Database status (`DB_CHECKS` in dashboard.js) shows
  which ones are still missing. Add every new SQL file to `DB_CHECKS`, and
  every new per-user table to `BACKUP_TABLES`.
- `weekly_backup.py` (2026-11-26): the office laptop's scheduled task
  "Tanaydana Weekly Backup" (Sundays 9 AM, pyw.exe, catches up if missed)
  saves the owner's rows of the same tables, same JSON shape as the app's
  Backup button (so Restore accepts it), to
  `G:\My Drive\Tanaydana Backups\tanaydana-backup-YYYY-MM-DD.json` (Google
  Drive for desktop uploads it). Keeps the newest 12; drops
  `upscale_api_key_enc`; stamps `ui_prefs.last_backup` (synced to
  `tanaydana-last-backup`) so the backup reminder stays quiet. Keep its
  `TABLES` list in step with `BACKUP_TABLES`. Log:
  `Documents\BTC_BOT\backup.log`. Service key from `bot_secrets.py`.

## Data conventions

- Per-user tables: `user_id uuid default auth.uid()` + RLS scoped to
  `auth.uid() = user_id` (and `is_approved_user()`).
- Shared tables (`signal_alerts`, `trading_signals`, `economic_events`,
  screener) have no `user_id`; RLS just requires a signed-in user.
- Storage buckets are private, folder-per-user (`{user_id}/...`).
- Trade charts live in `trading_journal.chart_shots` (`{htf, setup, entry}`
  arrays of paths in the `setup-screenshots` bucket). Bulk edit can put one
  uploaded chart on many trades, so **one file can be shared**: only delete a
  file from Storage when `_chartPathInUse(path)` says nothing else uses it.
- Client-side config (columns, form fields, dropdown options) is in
  `localStorage` (per browser). Saved options are **merged** with options
  added in code, never replaced.
- Old spreadsheet days (`past_daily_pnl`, supabase_past_daily_pnl.sql): one
  row per day (pnl, wins, losses, bes), nothing else. Loaded into `PAST_DAYS`
  and used ONLY on the Calendar and Year overview (dashed, labelled "old").
  There they DO count: day/week/month P&L, trades, W/L/BE, win rate, days,
  goal bars, best/worst, green months, and the Calendar/Week/Year share
  images (owner's choice). Only with "All accounts" (`_pastOn`); a single
  account shows no old days. A day with journal + old shows the combined
  number with "incl. old". Avg RR and Rules kept
  stay journal-only. Never in the Dashboard KPIs or any other stats. Owner
  asked for numbers only, no trade detail; P/L in his sheets is net of fee.
- Pattern Types "15 mins LH - 3ger" (Short, Rejection Play) and its mirror
  "15 mins HL - 3ger" (Long, Bounce Play), exec 5 min: the 15 mins LH/HL checklist without the BB50 execution item; the MACD-cross item is
  replaced by "Where did you put your Trigger Entry?" (0.382–0.618, allGood).
  Same treatment (2026-11-13) for **"1 hour HL - 3ger"** (Long, Bounce) and
  **"1 hour LH - 3ger"** (Short, Rejection), exec 15 min: the 1 hour checklist
  minus BB50 execution, MACD-cross replaced by the Trigger Entry question.
- Position Size calculator (`_psComputeRow`): forex pairs whose quote is not
  USD (GBPCHF, EURJPY…) lose in the quote currency, so the SL distance is
  converted to USD first (`_psQuoteUsd`; USDxxx uses the price itself, crosses
  use open.er-api rates cached 6h in `ps_fx_rates_v1`). No rate means no size,
  never a dollar guess. Crypto and xxxUSD are unchanged.

## Trade Alerts (two tables, don't confuse them)

- **`signal_alerts`**: what the Trade Alerts page, the bell and phone push
  read. One inserted row per fired alert. `seen` is shared across devices.
  **Alerts expire after 24 hours** (6 until 2026-11-26): the Worker cron (`expireTradeAlerts`)
  deletes older rows every minute (a real delete, by the owner's choice), and
  the dashboard only fetches the last 24 hours (`ALERT_TTL_HOURS` in both
  `worker.js` and `dashboard.js`; keep them equal). Expired alerts also drop
  out of the 🔔 list, and opening one says it expired.
- **`trading_signals`**: older "current state per symbol" table, upserted
  every bot cycle. Still written by the bots for their own heartbeat; **not**
  read by the dashboard. Don't reintroduce a UI dependency on it.
- **Gold only since 2026-12-09** (owner: "Gold nalang itrade ko"): the "BTC Bot v2"
  and "ALTS Bot v2" tasks are DISABLED and stopped (picked "patayin ang bots" over
  muting them). Only "XAU Bot v2" runs, plus the News result Telegram. The
  offline watchdog now watches `symbol=XAU` ("Gold Bot is offline") and the
  Command Center Bots tile shows Gold only. To bring BTC/alts back: enable the
  tasks and restore BTC/Alts in `cmdcenter.js` `CMD.bots`.
- Bots run locally on the office laptop via Task Scheduler. The ALTS bot
  (`crypto_live_bot.py`) is deliberately disabled, and BTC was removed from
  its coin list so re-enabling it can't double BTC alerts; only the BTC bot
  posts BTC alerts (symbol `BTC`). Code edits need a bot restart
  (Stop/Start-ScheduledTask 'BTC Bot v2' / 'ALTS Bot v2'). The owner's default for bots is
  "check, don't change" unless they ask.
- **BTC bot watchdog**: the bot writes `trading_signals.heartbeat_at` every
  cycle. The Worker cron pushes "BTC Bot is offline" to admins' phones at 2h
  and 8h without a heartbeat (each a 5-minute window, same tag, so one missed
  cron minute can't lose it; not between 12AM and 7AM UAE; sent at 7:00
  instead).
- **`btc_live_bot_v2.py`** (2026-10-16, gitignored, has secrets) replaces v1
  for BTC alerts. Six setups: 5M HL/LH (v1 rules plus the 1-minute MACD
  below zero for the long, above zero for the short), 15M HL/LH (also
  requires the 30M MACD and histogram on the trade's side; the 5M is on the
  far side of zero with its histogram already turned: bear + green for the
  HL, bull + red for the LH) and 30M
  Long / Short Invalidation (the 5M MACD+histogram replaces the 3M; in the
  invalidations the 1H MACD is on the far side of zero with its histogram
  turned, i.e. bear + green for the long, bull + red for the short, as in the
  Playbook, so an invalidation can never fire together with 15M HL/LH).
  Telegram uses 🟢 long / 🔴 short and links each alert to TradingView.
  The 1H setups and the 3M were dropped. v2 keeps its own `bot_v2.log` and
  `btc_last_sent_v2.json` in `Documents\BTC_BOT`. It runs from its own Task
  Scheduler task **"BTC Bot v2"** (at log-on, keeps running on battery,
  restarts within a minute on a crash; created without admin). The old
  **"BTC Bot"** task (v1, `btc_live_bot.py`) is **disabled** and kept only as
  a backup: never run both, or every alert is sent twice.
- **`crypto_live_bot_v2.py`** (alts, gitignored) runs from task **"ALTS Bot
  v2"**: four setups only, 15M HL/LH and 30M Long/Short Invalidation, same
  rules as BTC v2 (5M replaces 3M; histogram-only 1H in the invalidations),
  no 5M or 1H setups, BTC not in its coin list. Log `crypto_bot_v2.log`.
  Same anti-repeat rules as BTC: per coin+setup cooldown (15M 1h, 30M 1.5h)
  saved to `crypto_last_sent_v2.json`, and no alerts 12-7 AM UAE (a setup
  that formed overnight is not sent at 7). The old "ALTS Bot" task stays
  disabled. **Since 2026-11-07 it scans only HYPE, ZEC, PENGU and VET**
  (`ACTIVE_ALTS`; the full list is kept in `ALL_COINS`, set
  `ACTIVE_ALTS = None` to bring all coins back).
- If the log shows `TELEGRAM ERROR ... group chat was upgraded to a supergroup
  chat`, Telegram gave the group a new id (`migrate_to_chat_id`): put it in
  `CHAT_ID` of that bot's v1 and v2 files and restart the task. Alerts still
  reach the app meanwhile; only Telegram fails. (BTC group migrated 2026-10-18.)
- Each v2 Telegram alert carries a per-coin-and-setup count under its title
  ("15M HL - Alert #2 today" = that setup came back for that coin), reset daily
  at 7 AM UAE; saved in `btc_alert_counts_v2.json` / `crypto_alert_counts_v2.json`
  (`count_alert()` in each bot).
- The office laptop drops into Modern Standby often (Kernel-Power 506/507 in
  the System log); right after waking, Wi-Fi isn't up yet and a Telegram send
  fails with an SSL EOF. v2 `send()` retries after 5s, 15s, 30s and 60s (not on
  a 400) and masks the bot token in the log.
- BTC and XAU v2 start with `_connect_binance()` (2026-11-26): python-binance's
  `Client()` pings Binance on creation, and with no Wi-Fi yet that killed the
  bot (task result 1 on 2026-11-11). Now it retries every 30s until connected.
- The 2026-11-11 2:29→8:20 AM gap was a **Windows Update auto-restart**
  (User32 1074, MoUsoCoreWorker), not sleep: AC sleep is already "never". The
  tasks only run after the owner logs in, so nothing ran until 8:18. Not
  changed: it's an office laptop, Windows Update policy is the owner's call.
- Both v2 tasks also have a **every-10-minutes trigger** with MultipleInstances
  = IgnoreNew: if the bot was killed (e.g. a cancelled Restart from the Start
  menu closed it on 2026-10-22), the task starts it again within 10 minutes.
- **`xau_live_bot_v2.py`** (2026-10-30, task **"XAU Bot v2"**): gold, Binance
  XAUUSDT.P (TradFi perpetual), 15M HL/LH and (since 2026-11-07) 30M Long/Short Invalidation, all with the BTC v2 rules. 5M HL/LH alerts were turned off 2026-11-10 (5M plays are BTC only); the 5M conditions are still computed and logged.
  Same Telegram bot (@btc_mtf_alert_bot) and, by the owner's choice, the same
  BTC Signal Alert group (`bot_secrets.XAU_CHAT_ID = BTC_CHAT_ID`; empty = app only). `signal_alerts` category `'gold'`, symbol `XAU` → the
  **Gold** tab in Trade Alerts. Logs `xau_bot_v2.log`.
- **No 4H check** (2026-10-31, owner's choice) in 15M HL/LH and 30M Long/Short
  Invalidation, in all three v2 bots: the lowest higher timeframe is the 1H.
  The 4H stays only in the Telegram "Bias" line.
- **No quiet hours** on BTC and gold (owner's phone is on DND): `ALERT_QUIET_ENABLED = False`.
  The ALTS bot still has its 12–7 AM quiet hours.
- Both v2 tasks run through **`pyw.exe`** (no console window): with `py.exe`
  the bot dies when its window is closed (exit 0xC000013A).
- v2 Telegram carries **setup alerts only**: `SEND_TELEGRAM_HEARTBEAT` and
  `SEND_TELEGRAM_STATUS` (startup message, daily summary, failed-cycles
  warning) are False by the owner's choice. `heartbeat_at` is still written
  to the database every cycle, because the app's offline push depends on it.

## Confluence checklists = Playbooks

- `CONFLUENCE_SETUPS` in dashboard.js holds the built-in checklists, keyed
  `"Direction|Pattern Type"` (e.g. `Long|15 mins HL`); the key is how a setup
  or trade finds its checklist automatically. `CONFLUENCE_DEFAULTS` is an
  untouched copy.
- The **Playbooks** page (Growth › Playbooks) edits them. Saved versions live
  in the `playbooks` table (`supabase_playbooks.sql`) and override the
  built-ins via `applyPlaybooks()` at load. Users can create their own
  playbooks and share/import them as `TDPB1:` codes.
- **Answers are stored by question position** (`confluence_answers = {0:'yes',
  1:'no', ...}`). Never insert or delete a slot: retire a question with
  `archived: true`, append new ones at the end, and reorder with `order`.
  `_cflList()` gives the display list. A question added later carries
  `addedAt`, so older trades aren't penalised for leaving it blank.
- Answer types: plain Yes/No (`plain`), Radio with Yes/No/Almost/Other/Retest
  and per-option `points` (all existing yes/no questions), Buttons/Radio/
  Dropdown/Checkbox with custom options and points, Toggle, Text/Long text
  (record only, `noScore`). Scoring lives in `_confluenceProgress`,
  `_selectCredit`, `_ynCredit`; keep the tooltip, trade page, stats and
  win-rate review consistent with them.
- `SHARED_CHART_PATTERNS_BY_DIR` are merged into every playbook by direction:
  Long gets Trendline BO, Conso BO, Trendline Bounce; Short gets Trendline BD,
  Conso BD, Trendline Rejection, Support BD, Resistance BD (`_withSharedPatterns(list, key)` in
  `applyPlaybooks`; the other side is removed even from a saved list).
- `Long|15M LH Creation` and `Short|15M HL Creation` are copied in code: the
  QUESTIONS from the same direction's 15M Creation (Long = Bear Territory,
  Pre-Breakdown, 1M HL, bounce), the chart patterns from the same PATTERN (tops for
  Long LH, bottoms for Short HL, like Invalidation). Owner's choice, both. Shared
  patterns still follow the key's direction. The Pattern Type
  dropdowns (`_patternTypesForTradeType`, Creation Play in `syncPatternTypeFromSetup`)
  show HL/LH by direction PLUS any pattern with a non-archived checklist for that direction.
- Auto-rules (`_autoUnfollowedRules`) match questions by **exact text**:
  rewording a question can switch an auto-rule off. The editor flags those
  questions and asks before saving a rewording; the list is
  `PB_AUTO_RULE_TEXTS`, which must match the `byText(...)` calls.
- The Confluence window keeps its Yes/Almost/No/Other buttons look (owner's
  choice); "Radio" is only how the editor describes those questions.

## Finance (credit card bills)

- "Paid" takes the bill amount **before** advancing installments, settles only
  card expenses dated up to the end of the bill month, and logs one Transfer.
- A paid month's bill stays as it was: `_finRecBilledIn` keeps an installment that
  is now fully paid on the months of its schedule once that bill is paid. The
  "what to advance" list (`_finRecDueIn`) still skips fully paid ones.
- A bill = installments + card Expenses − card Income (refunds) of that month.
- Undo steps back only items in that bill (started, schedule not over) and clears
  only that month's subscription `last_billed`. A bill payment Transfer can't be
  deleted from Transactions (`_finBillPaymentOwner`); Undo on the card reverses it.
- Recurring: fully paid installments move to a collapsible **Completed** panel
  (open state in localStorage). A credit card has a **Payments** button (next to Edit/Delete)
  that opens its payment history popup (`openFinPayHistory`: every Transfer into
  the card, newest first); it is not in the bill details. Recurring amounts use the paying
  account's currency (`_finRecCur`), not a hard-coded PHP.
- **Installments totals strip** (2026-11-28, `_renderFinInstSummary`, `#finInstSummary`):
  Monthly / Remaining / Total of running installments + Completed (sum of fully
  paid totals), each with ≈ ₱ (today's rate); summed per currency, never mixed.
  Remaining also shows "N% left · M% paid" + a thin bar (Remaining ÷ running
  Total; only when all running installments share one currency). Monthly shows
  "N% of remaining" (Monthly ÷ Remaining), same one-currency rule.
  4 across on desktop, 2×2 on a phone.
- **Subscriptions** (2026-11-28): owner's Claude (74 AED monthly, from Jul),
  Netflix (71 monthly, from Oct), Cloudflare (39.64 yearly, from Jul) on ENBD U
  by Emaar, added from his transactions. `_finSubTxns(r)` = the sub's real
  charges (Expenses on its account whose subcategory = name or description
  contains name). Each sub shows "Since Mon YYYY · N months paid · X total" (`_finSubSinceHtml`; N = months
  with a real charge — owner skipped Claude in Sep; non-monthly = N payments). In a card bill, a monthly sub that already
  has a charge in that month counts 0 ("already in Transactions") — it was
  added on top of the real charge before (double bill).
- **One currency in every Finance total** (owner, 2026-11-28): other-currency
  transactions (BPI/GCash ₱) are CONVERTED into the main currency at the rate
  locked to their date (`_finAmtIn`, `_finTxsIn` → copies with `_cur`/`_src`;
  same daily fixes as the ≈ ₱ lines, today's rate only if a day has no fix).
  They used to be dropped (KPIs, calendar, category/subcategory charts,
  equity, trend, Discipline radar, Reports) or added as if ₱ = AED (Budgets,
  Finance Challenges streaks/best savings/top-category). KPI note now says
  "Includes N PHP transactions (… net), converted to AED at the rate on their
  date". Balances in the radar (credit use, runway) use today's rate. Popups
  still list each transaction in its own currency. "— by category" shows
  "transfer" for transfer-only categories. Savings streak counts Income −
  Expense only (a Correction is neither).
- **Daily Plan photos** (owner 2026-11-28, "for memories"): a Photos card
  under the Diary in the day popup, OUTSIDE the evening lock (can add any
  time). Multiple images, shrunk to max 2000px JPEG before upload. Stored in
  `daily_plans.photos` (jsonb list of paths, supabase_daily_plans.sql) and the
  `setup-screenshots` bucket under `{user_id}/memories/`. Picked photos stay
  in the popup until Save (then upload); removed ones are deleted from
  Storage after the save; closing with unsaved photos asks first. `photos` is
  sent only when photos changed, so saves still work before the column
  exists. Deleting the day deletes its photos. Calendar cell shows 📷N.
  Paste too (2026-12-04): Ctrl+V anywhere in `#dpModal` with an image adds it
  (text pastes pass through), and a "Paste" tile (`pasteDpPhotos`, shown only
  when `navigator.clipboard.read` exists) for phones; both go through
  `_dpAddFiles` like Add photos.
  **Since 2026-11-30 new photos go to the owner's Google Drive** (not
  Supabase): path `gd:<fileId>` in `Tanaydana Memories/<YYYY-MM>`. Google
  Cloud project `tanaydana` on the owner's personal Gmail, OAuth "External /
  Testing" with the owner as the only test user, scope `drive.file` only,
  Web client ID in `GD_CLIENT_ID` (public by design; NO client secret is used
  or stored). Token via Google Identity Services (`_gdToken`, 1 h, kept in
  sessionStorage); it must be requested straight from a tap, so the GIS
  script preloads when the day popup opens and Save asks for it before any
  await. No token → "Show photos (Google Drive)" button, tiles locked. Removed
  Drive photos go to Drive Trash (`_dpDeletePaths`); old Supabase paths still
  load and delete as before. Google closed/failed → nothing saved, photos stay
  "not saved".
- **Feed** (owner 2026-11-30, view `feed`, sidebar right under ARBAB,
  gateable key `feed`): Facebook-like timeline, newest first. A post = a day
  with photos (`daily_plans.photos`) OR a Diary entry (`mood_entries`). Shows
  mood + "N days ago", chips (Readiness, bias, that day's trades W/L/P&L,
  followed the plan), Diary notes + went well / do better, photo grid:
  1/2/3/4 photos simple layouts; 5+ = Facebook collage like the owner's
  sample (2 big left, 3 right, "+N" on the 5th). Tapping any photo opens a
  per-day gallery (`openFeedPhoto`, all photos, ‹ ›, swipe, ←/→/Esc). Each
  post has a share button (`shareFeedPost` → `sharePanel`, "Open day" left
  out of the image). `openFeed` shows memory first then reloads the data.
  A post = any day with plan content (bias/plan/levels/max/psych/review),
  a Diary entry or photos (owner 2026-11-30: the morning plan alone must
  show). The post shows "The plan" + "Key levels" text, "Felt X before
  trading", "Max N trades"; "No trades" is not shown for today. Today card:
  "Today is started" + "Write the diary" once a plan exists. From 5 PM
  (owner 2026-11-30), if today has no Diary yet, today's post shows a
  "Finish your day" warning with "Complete today" (`openDailyPlan(iso,
  'diary')`) and the Today card is hidden so there's one button.
  Feed "Write today" = `openDailyPlan(iso, 'diary')`: scrolls to the lock box
  if After is locked, else to the Diary card; after "I'm done trading" it
  scrolls to the Diary. Every open resets the popup scroll to the top (must
  be done after adding `.open`; scrollTop can't change while hidden). "Open day" opens the Daily Plan popup; saving/deleting there
  re-renders the feed. Top "Today" card nudges writing (days since the last
  diary, Write today button) — owner wants motivation to journal again.
  10 posts per batch ("Show older days"). Drive photos without a token show
  one "Show photos (Google Drive)" button (GIS preloads on openFeed).
- **Budget page** (sidebar › Money › Budget, view `budget`, owner 2026-11-28):
  the family's palengke tracker. Its OWN table `budget_transactions`
  (supabase_budget_transactions.sql, run by the owner; in DB_CHECKS,
  BACKUP_TABLES, weekly_backup.py) — never mixed into Finance totals or
  balances. For now just a list (month groups, This/Last month/All time
  tiles, search, month filter; tap a row to edit/delete) + Easy Add, which
  auto-pastes the copied bank alert (`parseBudAlert`: debit OR credit card
  "Purchase of AED … at …", "Payment of AED … to …") and opens the prefilled
  Add form. Each row keeps its currency (AED/PHP); the other is shown via
  `_budIn` at the rate locked to tx_date (same daily fixes; `_finLoadHistFx`
  also covers BUD_TXNS dates). Gateable feature key `budget`.
  Category + subcategory (2026-11-28): the SAME lists as Finance
  Transactions (`FINANCE_OPTIONS.expense_categories` /
  `expense_subcategories`, edited in Finance › Configuration; owner wanted
  them identical, not a separate palengke list). Subcategory is a select
  like Finance's (row hidden when the category has none). Easy Add/Add
  guesses both from the same store's last purchase (`_budGuessFor`), else
  defaults to 🍽️ Food & Groceries › Grocery (`_budDefaultCat`).
  **Budget periods** (owner: budget runs payday to payday, "depende sa
  sahod"): set BY HAND in the "Budget periods" modal — Start, End, Budget
  (AED); new one defaults to the day after the last end, +1 month −1 day,
  last budget; overlaps refused. Stored as `{periods:[{start,end,limit}]}`
  in localStorage `tanaydana-budget-settings`, synced via ui_prefs
  `budget_settings` (no SQL). With NO periods everything falls back to
  calendar months with no budget. A "scope" (`_budScopes`, newest first) is
  a period or a month; "This/Last period" tiles, the filter (All periods +
  each period), "By category", the list grouping and the Calendar all use
  it. Calendar draws only the scope's days (can cross months; short label
  without year; short amounts "144"/"1.2k" on phones); ‹ › steps through
  periods; tapping a day/week narrows the list (`_budRange`).
  **Add money** (`kind = 'topup'` rows, same table; SQL adds `kind`): its own
  record with date, amount, note; raises the budget of the period its date
  falls in (budget = set budget + added), never counted as spending, green
  "+" rows/calendar marks. This-period tile: bar (green, accent ≥80%, red
  over) "N% of 750 (500 + 250 added)", left, days to go, per-day pace, "+ Add
  money". **₱ on every number, ALL locked** (owner: "hindi magbabago", each
  uses its own day's rate): rows/totals/calendar day+week/subcategories/
  added at the tx date (`_budIn`, NO fallback to today's rate — null until
  the day's fix loads, then re-render); a period's set budget at its START
  date (`_budPhpAt`; `_finLoadHistFx` also covers period starts); Left₱ =
  budget₱ + added₱ − spent₱, Per day₱ = Left₱ / days to go. Never uses
  `_finConvert`. "Can spend / day" = Left ÷ days to go (owner asked what
  "Per day" meant; label renamed). Tile details (owner: "ikaw na bahala"):
  This period "↑/↓ N% vs day N last period" (same number of days, fair
  mid-period; `_budVsLastHtml`); Last period Budget, Saved/Over (% used),
  Avg per day, Top category + Top store (`_budResultHtml`); All time Avg per
  period/month, Avg per day, tops (`_budAllTimeHtml`). Share images: the
  page background is taken from body, else <html>, else #12141C — a
  transparent PNG turned white in the phone's viewer and hid the footer.
  **Budget = Food Budget × 2, automatic** (owner 2027-01-02, "laging x2"): every
  period that has not ended (end ≥ today) uses the Payday plan's Food Budget item
  (base amount, not the +half-over) × 2 (`_budFoodLimit`, applied in
  `_budSettings`, marked "(Food Budget × 2)"; the modal's Budget box is locked with
  a note). `_budLockAutoLimits` writes that number into the stored periods (on
  Payday plan save and on renderBudget), so an ended period keeps its last budget.
  No Food item = typed budget as before. Owner's Food Budget = 600 → 1,200.
  Add money lives only in the header (removed from the This period tile,
  owner). Its rows are permanent history (own dated rows, kept until
  deleted); category filter "Money added (history)" lists only them.
  **Every box has a share button** (owner): the 3 panels via
  `addPanelShareButtons`, the 3 total tiles via their own button
  (`shareBudTile` → `sharePanel`); Add/Easy Add, filters and the Add money /
  Start period links are filtered out of the picture.
- **Subscription Pause / Resume** (2026-12-29, owner stopped Netflix for a while):
  `finance_recurring.pauses` jsonb `[{from:'YYYY-MM', to:'YYYY-MM'|null}]`
  (supabase_finance_recurring_pause.sql, applied via MCP, in DB_CHECKS). Pause = from
  this month, open-ended; Resume closes it at last month (same-month resume removes
  it). A paused month adds 0 to the card bill (`_finSubPausedIn` in
  `_finMonthlyRecurringItems`, row says "paused") unless a real charge is in
  Transactions; Paid skips it (no last_billed, no debit balance move). Card/row shows
  "Paused since Mon YYYY" + Pause/Resume button (`toggleFinSubPause`). History kept.
- `tests/sim-finance-bill.js` runs Paid/Undo end-to-end on the owner's real numbers.
- **Credit card payments per month** chart on the Finance Dashboard (2026-11-26,
  `_finCardPayMonthly`, `renderFinCardPayments`, called from
  `renderFinNetWorth`): sum of Transfers INTO Credit accounts per month, every
  month from the first payment to now (0 when none, so drops show), last 24
  months, other currencies via `_finConvert`. Values on every point (phone:
  no currency, label under the point when it went down); tooltip has ▲/▼ vs
  the month before; header note = average of months with a payment. Hidden
  when there is no credit card. NOT blurred by Hide Balances (owner: payments
  aren't balances).
- **Net worth today** box on the Finance Dashboard (2026-11-26, `renderFinNetWorth`,
  `_finNetWorthData`): cash (every non-Credit account's own balance, sub-accounts
  once each) minus card debt (`finOwedFor`, includes unpaid installments). Not
  filtered by Year/Month/account. Other currencies converted to the main one
  (currency with the most accounts) via open.er-api, sharing the Position Size
  cache `ps_fx_rates_v1` (6h); shown with "≈" and the rate. No rate → one net per
  currency, never a guessed total. Blurs with Hide Balances (`.fin-balance`).
  The Accounts tab's totals (`#finAccountsTotals`) show the same box
  (`_finNetWorthHtml`) instead of the old Cash / Card debt line.
- **Small "≈ ₱X" under every non-PHP Finance amount** (2026-11-26, owner's
  request; amount only, never the rate; skipped for 0). Two kinds, by design:
  - Balances and plans follow **today's rate** (`_finPhpLine`, same FX cache
    as Net worth): account cards, sub-account rows, details popup balance,
    card Owed, bill Recurring/Transactions/Total, recurring items, budget
    "left". The ₱ blurs with Hide Balances where the AED does.
  - Transactions are **locked to their date** (`_finTxPhp`, `_finTxRate`,
    `_finTxPhpSum`): ECB USD→PHP fix of the last business day *before*
    tx_date (always already published → never shifts), from
    `api.frankfurter.dev` (CORS ok); AED pegged 3.6725/USD (`FIN_USD_PEG`).
    Used on Transactions rows/cards, account Full History, card Payment
    history, dashboard KPIs, category legend, day/week breakdown — totals are
    sums of each tx's locked ₱. Daily fixes cached forever in localStorage
    `tanaydana-fx-hist-v1` ({from, fetchedOn, rates}); `_finLoadHistFx`
    fetches only missing days, then `_finRerenderPhp`. A failed fetch isn't
    retried that session (no loop). Not shown: calendar cells, charts, Reports.
- **Net worth over time** chart on the Finance Dashboard (2026-11-26,
  `_finNetWorthHistory`, `renderFinNetWorthHistory`): one point per month-end,
  rebuilt BACKWARDS from today by undoing later transactions (cash: Income/
  Correction −, Expense/Transfer-out +, Transfer-in −; card owed: later
  Expense −, Income/payment +, installments that started later removed). Last
  point always equals "Net worth today"; other currencies at today's rate.
  Blurred by Hide Balances. Tested in `tests/` probe with hand-worked numbers.
  Each point is labelled (owner, 2026-11-26) with the total in the main
  currency and the other one (AED ↔ PHP), as FULL whole amounts ("55,195 AED /
  ₱883,720" — owner wants to see the real PHP amount, not "K"), thinned to ~3
  labels on a phone / ~8 on desktop, latest always shown. "Net worth today"
  also shows the total in the other currency under the main one.
- `sharePanel`: a wide, short box with no `<canvas>` (aspect > 2.4) is laid out
  narrower just for the picture, then restored, so it fills the image instead
  of sitting as a strip in empty space. Minimum image aspect is 0.42.
- **Share on every Finance Dashboard box** (2026-11-26): `addPanelShareButtons`
  runs at the end of `renderFinDashboard`; "Net worth today" has its own share
  button. Box names come from `_panelTitleText(h)` (skips dropdowns / month nav),
  shared with the trading Dashboard.
- Money lent out (2026-11-26, owner's pick over a Receivables account): Expense
  **Debt & Loans › "Lent to someone"**; when paid back, Income **"Loan repayment"**.
  Added via `FINANCE_TAXONOMY_VERSION = 3`, which merges them into existing
  users' saved lists (`_finApplyRecommendedTaxonomy`) without removing anything.
- Discipline radar **Needs vs Wants**: `FIN_NEEDS_CATEGORIES` / `FIN_WANTS_CATEGORIES`.
  **Gifts & Donations is a NEED** (owner, 2026-11-11: church giving and family
  gifts are needs for him). Family Support, Debt & Loans, Savings, Work &
  Business and Miscellaneous are in neither list.
- Finance **Transactions**: a **Clear** button next to the type filter
  (`clearFinTxFilters`, shown only when something differs from the default:
  This Month, All accounts, All types, empty search, no chart drill-down).
  **Delete All was removed** (2026-11-26, owner's request) — don't re-add it.
- Finance **Dashboard period = Year + Month** dropdowns (2026-11-11, owner's
  request; replaced This Month / Previous Month / All time / Custom Range):
  `finDashYearFilter` / `finDashMonthFilter`, `_finDashYM()`,
  `_populateFinDashPeriodFilter()`. Only years/months with a transaction are
  listed, Month has "All months" (whole year), default = this month if it has
  data else the latest. Picking a month moves the Calendar to it; drilling into
  Transactions turns it into a Custom Range there. The Transactions tab keeps
  its own old period filter.
- An account's **Full History** list (details popup) has an **Edit** button per row
  (2026-11-10): opens the same Edit Transaction form as the Transactions tab and,
  on save, re-renders the open history (`_finHistoryShownAccId`) keeping filter
  and ticks. No Edit on Corrections or on a card's bill-payment Transfer.
- Transactions **Easy Add (text)** knows these bank SMS formats: purchase
  ("Purchase of AED x with Credit Card ending NNNN at MERCHANT. Avl Cr. Limit…")
  and card payment ("Payment of AED x to MERCHANT with Credit Card ending NNNN.
  Avl Cr. Limit…", added 2026-11-10), both `parseFinTxEasyAddText`, Expense; card refund ("Purchase amount of AED x at
  MERCHANT on your Credit Card ending NNNN has been refunded…",
  `parseFinTxEasyAddRefundText`, 2026-11-10: Income on that card, category
  "Refund / Reimbursement", description "MERCHANT (refund)") and salary.
  The card is matched by `card_number` (last 4). `tests/sim-finrefund.js`.
  2026-12-12: also "AED 23.00 is charged on your Debit card 511879******2389
  from STORE on 11/12." (`_parseChargedAlert`, date is DD/MM, current year,
  previous year if that lands in the future) in Finance AND Budget Easy Add;
  the date is prefilled. An account's `card_number` may hold several last-4s
  comma-joined ("0725,2389", typed "0725, 2389"); match via `_finAccByCard`.
  Budget never needs a card (owner: only amount + store matter there).
  **Auto-paste** (2026-11-28, `_finEasyAddAutoPaste`): opening Easy Add reads
  the clipboard inside the button tap and fills the Text box, only when one of
  those parsers recognises it (iPhone shows its own "Paste" bubble to tap).
  Denied/empty clipboard = box stays empty, nothing else changes.

## TradeLocker (e.g. Goat Funded Trader)

- Same flow as Upscale and the SAME columns, no SQL: `upscale_api_key_enc` holds
  `'tl:' + JSON {email,password,server,env}` (AES-GCM by the Worker, never sent
  to the browser), `upscale_account_id` = `tl:<demo|live>:<accountId>:<accNum>`.
  `handleUpscale` sends `tl:` accounts (and check/link with `broker:'tradelocker'`)
  to `handleTradeLocker`, which answers in Upscale's shapes (quote/order/status/
  cancel/move_be), so Place Order, Pending Setups status, Cancel, BE and auto-
  journal work unchanged. Edit account → Broker API → TradeLocker tab.
- API base `https://{demo|live}.tradelocker.com/backend-api`; JWT login cached per
  sha256(email|password|server|env) (never per email: a wrong password must fail).
  Rows are arrays mapped by `/trade/config` columns (`TL_ORDER_COLS`, `TL_POS_COLS`).
  Qty: the app sends units; the Worker converts to lots (lotSize: BTC 1, XAU 100)
  and floors to lotStep. Symbols are like `BTCUSD.X`. Closed P&L/fee come from
  `/trade/reports/close-trades-history` when present, else gross from prices.
- Owner's GFT accounts: demo #2571666 (accNum 1), #2571667 (accNum 2), server GFTTL.
  `tradelocker_secrets.json` (gitignored) holds the login for local read-only
  discovery scripts only.

## Login page App preview

- `login.html` has a **tour section** under the login box, above the footer
  (`#appTour`: chips, arrows, swipe, auto-advance every 6s unless hovered or
  reduced motion; "See inside the app ↓" scrolls to it). It shows
  `img/preview/NN-name.webp` (desktop 1280x800) and `NN-name-m.webp` (phone,
  used at ≤600px), 15 screens incl. News calendar, Market hours, Achievements.
  The capture clock is frozen to a Wednesday 5:40 PM so markets look open. **Sample data only**: `node tests/capture-preview.js` makes them
  from fake-supabase.js + its own fictional data; it never touches real Supabase.
  Re-run it after a big UI change. Never replace them with real screenshots
  (the owner's trades, money or names). `tests/probe-login-preview.js` checks it.

## UI conventions

- Reuse the shared modal overlays and share-image pattern (canvas +
  Copy image / Share… / Download PNG; see `drawMarketHoursShare`,
  `drawEconShare`) instead of inventing new ones.
- ARBAB is the first nav item, above the Trading section (2026-11-26).
- ARBAB voice (fixed 2026-11-26): speech is "unlocked" by a silent utterance
  on the first real tap (touchend/click/keydown), because answers arrive
  from polling without a tap and iPhone/Chrome block that; answers are spoken
  in ≤180-char sentence chunks (Chrome cuts long ones); cancel only when
  something is playing; Tagalog without a fil voice uses the default voice.
  Voice on → says "Voice is on." Mic: no SpeechRecognition / any error →
  toast with the reason + focus the text box so the iPhone keyboard's 🎤
  dictation can be used (the Home Screen app usually has no web speech input).
- ARBAB **voice messages** (2026-11-26; iPhone has NO Tagalog speech-to-text
  anywhere): on iPhone (or no SpeechRecognition) the 🎤 records (MediaRecorder,
  tap to start / tap to send, max 2 min, status shows RECORDING · m:ss) and
  uploads `{uid}/arbab/voice-<ms>-<en|tl>.<m4a|webm|ogg>` to the
  profile-images bucket (allowed MIME types now `image/*` + `audio/*`, still
  private, 5 MB) with a user row "🎤 Voice message (Ns) · transcribing…".
  `arbab/wait-msg.cjs` posts progress "🎧 Got your voice message…", runs
  `arbab/transcribe.py` (faster-whisper "small", CPU int8, ~5 s; decodes
  audio itself because PyAV 19 broke faster-whisper's decode_audio; TL uses
  language=tl + a Taglish prompt), PATCHes the user row to "🎤 <text>",
  posts "📝 Heard: …  Working on it…", then prints the message for Claude.
  The app polls pending voice rows (`ARBAB.pendingVoice`) and shows an
  audio player under your bubble. Laptop Chrome keeps the live mic.
- ARBAB **voice → Groq first** (owner 2026-12-01, `_arbabTranscribe`): after
  the tap-to-stop recording, the clip goes to `/api/transcribe` (Groq Whisper,
  tl/en from ARBAB.lang) and the text is SENT as a normal text message (mic
  shows `.working` meanwhile, a tap is ignored). Only if that fails (Groq
  limit/offline) does it fall back to the voice-message upload above.
- ARBAB **chat scroll on iPhone** (2026-12-01): `.arbab-log` has
  -webkit-overflow-scrolling/overscroll-behavior:contain/touch-action:pan-y and
  the mobile chat height uses `100dvh` (100vh fallback). Headless could not
  reproduce the bug (touch scroll worked in Chrome); real iPhone unverified.
- ARBAB **working bubble** (`_arbabWorkingRow`): while your last message has
  no final answer, the chat ends with "ARBAB is working… m:ss" (voice:
  "Turning your voice message into text…", offline: "Waiting for the laptop",
  > 3 min: "taking longer than usual"). Owner wants to always see progress:
  when answering anything that takes more than a few seconds, send a
  `reply.cjs --progress` line first saying what you're doing.
- Phone top bar: 🔔 · Refresh · ☰ (2026-11-26, `#appRefreshBtn`,
  `hardRefreshApp`): the iPhone home-screen app has no reload. Clears Cache
  Storage, `reg.update()` (service worker stays registered: push lives on it),
  reloads with `?_r=<time>` which is stripped from the address on load.
  Phone only (`.notif-top-btn` rules).
- Phone cards instead of wide tables: Trade Journals (`_journalCardCell`) and
  Finance › Transactions (`_finTxCardCell`, `#finTxTable`; tap card = Edit,
  Duplicate/Delete stay, Edit button hidden on phone). Same `.jcard*` CSS.
- Grids holding nowrap/ellipsis text need `minmax(0,1fr)` + `min-width:0`,
  or iPhone Safari widens the track and zooms the whole page out
  (Finance Dashboard bug, 2026-11-26).
- My Accounts cards are compact, 3 across at 1440 / 4 at 1900 (`.account-grid`
  minmax 340px); the journal-vs-balance note (`.acct-gap`) is one line with
  the full explanation in its hover title (2026-11-26).
- **Command Center** (2026-11-26, `js/cmdcenter.js`, `#cmdCenter` above the
  Dashboard header): tiles for Bots (BTC / Gold / Alts from
  `trading_signals.heartbeat_at`; alive < 15 min, Alts = newest `altcoin` row),
  Last alert, Next news (US High impact, countdown), Today's P&L (real trades
  closed today) and This week's P&L (Monday → now, W/L counts; replaced the
  Net worth tile 2026-11-26, owner didn't want money totals on the Dashboard). Data every
  60 s, countdowns every 30 s. Same file: the **HUD header reactor** inside every
  page `<h1>` (shown only in HUD), accent when all bots run, red pulse when one
  is down or the browser is offline. Inside the h1 on purpose: header.top's
  `> div:first-child` layout rule must keep matching.
- **ARBAB quick questions** (`#arbabQuick`, `arbabAsk`): one-tap English
  prompts above the chat input.
- **ARBAB** (2026-11-26, owner: "same sa ANGE"): the assistant page (sidebar →
  System → ARBAB, admin only; `js/arbab.js`, styles `.arbab*` in style.css).
  Like the MPD IT Console's ANGE, **no paid API**: a message is a row in
  `arbab_messages` (supabase_arbab.sql, run by the owner); the laptop watcher
  `arbab/wait-msg.cjs` (run by the Claude Code session) picks it up, Claude
  answers with `arbab/reply.cjs <file> [--progress]`; `arbab/beat.cjs` keeps
  the status alive. Single instance (2026-12-04, two Claude sessions both
  started them after a restart → doubled): `onlyOne(name)` in lib.cjs holds
  `%TEMP%\arbab-<beat|wait-msg>.pid`; a second copy prints "already running"
  and exits 0. On Windows the "is it alive" test is `tasklist` (must be a
  node.exe with that pid), not `process.kill(pid,0)`: after a restart a dead
  pid still passed that test (open handle) and blocked wait-msg (2026-12-07). `arbab_state` = beat_at / listen_at / seen_id → OFFLINE,
  ONLINE · STANDING BY, PROCESSING… (your message not answered), WORKING…
  (Claude busy). Tools read the service key from gitignored `bot_secrets.py`;
  `arbab/` is in `.assetsignore`, `arbab/uploads/` (attached images) is
  gitignored. Images go to `profile-images/{uid}/arbab/`. Enter sends,
  Shift+Enter = new line, paste/attach image, voice (speechSynthesis) and mic
  (SpeechRecognition), EN/TL, sidebar badge for unread answers. The SessionStart
  hook in the IT Console folder (`ange\tools\session-start.ps1`) also reminds a
  new session to start the two ARBAB watchers. Tests use fake-supabase, which
  answers `[]` for any table — stub a 404 to test the "NOT SET UP" state.
- **HUD theme** (2026-11-26): Settings → Theme → Dark / Light / **HUD** — the
  MPD IT Console's HUD look in the user's accent (orange/gold) instead of cyan.
  `applyTheme('hud')` keeps `data-theme` dark (or absent) and adds `data-hud` on
  `<html>`; `ledger-theme` = 'hud' (synced like any theme; `applyUIPrefsFromProfile`
  passes it through). All styles are `:root[data-hud] …` at the end of
  style.css: moving grid + scanlines (body::before/::after), glowing uppercase
  page titles, lit sidebar item, corner brackets on `.panel` / `.fin-networth`
  via background gradients. Deliberately no clip-path / transforms on
  containers (they break dropdowns and position:fixed popups inside).
- **PIN lock** (2026-11-26, `js/pinlock.js`, loaded after dashboard.js; styles
  `.pinlock*` at the end of style.css): the IT Console's lock screen in
  Tanaydana gold. Off until the user sets a **6-digit** PIN (exactly 6, owner 2026-11-26) in Settings → PIN
  lock (Set / Change / Turn off / Lock now; change and off need the current
  PIN). Locks after **15 min idle** and on opening/returning when the last
  activity (`tanaydana-last-active`, shared by tabs) is older than that.
  Stored as a salted PBKDF2-SHA256 hash (150k iterations) in
  `tanaydana-pin`, synced via `UI_PREF_LS_KEYS.pin_lock`; `'off'` (not a
  removed key) so turning it off syncs too. "Forgot PIN?" and 5 wrong tries
  set `tanaydana-pin-reset` and sign out; `_pinAfterLogin()` (called from
  `applyUIPrefsFromProfile`) clears the PIN after the password login. It is a
  screen lock, not a security boundary — the account password guards the data.
- **Show Balances check** (2026-11-26, `finRevealVerify` in pinlock.js):
  Finance Show Balances needs Face ID on a phone (WebAuthn platform passkey
  made on first use, id in `tanaydana-faceid`, per device, never synced) or
  the PIN on a laptop; Face ID fail/cancel → PIN; no PIN → create one.
  Hiding never asks. Balances always start hidden (shown is not saved) and
  `pinLockNow` hides them again. Shown balances also auto-hide
  (`hideFinBalancesNow`): after 5 min (`FIN_BALANCES_SHOW_MS`), on leaving
  the Finance view (switchView), and when the tab/app goes to the background.
  WebAuthn needs a real host name: the probe
  server's 127.0.0.1 fails with "invalid domain", use `localhost`.
- **Face ID unlock** (owner 2026-11-29, **phone only**, pinlock.js): lock
  screen shows "Unlock with Face ID" above the keypad when this phone has the
  passkey (`tanaydana-faceid`, same one as Show Balances); PIN is the backup
  (cancel/fail → PIN hint). Must be a tap (iPhone). The lock screen NEVER
  creates a passkey (else the phone passcode would bypass the PIN): it is made
  only while unlocked — Settings → PIN lock "Set up Face ID" (PIN first), a
  one-time offer after a PIN unlock (`tanaydana-faceid-offered`), or Show
  Balances. "Turn off Face ID" removes the key for this phone.
- **Unlock = hard refresh** (owner 2026-11-30, `_pinHardRefresh`): a right PIN
  or Face ID re-fetches the page HTML with `cache:'reload'` then reloads (like
  Ctrl+Shift+R), so the newest build loads. The unlock time is saved first, so
  the reload does not lock again. Skipped (plain unlock) when any
  `.modal-overlay.open` (unsaved typing) and once for the Face ID offer.
- **Feed comments** (owner 2026-11-30, `supabase_feed_comments.sql`, table
  `feed_comments` id/user_id/day/body/created_at/updated_at, own-rows RLS):
  Facebook-style comments under each Feed post for things remembered later.
  `loadFeedComments` runs with `loadDailyPlans` in `openFeed`; `_feedCmtsHtml`
  renders list + "Write a comment…" (Enter = Post, Shift+Enter = new line).
  Edit inline (Esc cancels, empty = delete), Delete asks first, "Edited" when
  updated_at > created_at. Typed text survives a re-render (`_fcDraft`).
  Missing table → note to run the SQL (also in DB_CHECKS). Share image keeps
  the comments but not the box or Edit/Delete.
- **Feed Memories / "On this day"** (owner 2026-11-30, `_feedMemories`,
  `_feedMemoriesHtml`): past-year Feed days with today's month-day show at the
  top ("1 year ago today"), full post so comments work there too. Feb 29 shows
  on Feb 28 in non-leap years. None → no section. The day also stays in the
  list, so `_fcRefresh` updates every copy and edit Save reads `_fcEditVal`
  (what was typed), not the first textarea. Oldest Diary is 2026-07-10, so the
  first memory appears 2027-07-10.
- **Payday box on the Finance Dashboard** (2026-12-03; moved there from the Dashboard
  greeting at the owner's request): `#finDashPayday`, `renderFinPayday` (called from
  `renderFinNetWorth`). `PAYDAY_DOM = 26`. Salary (`_salarySettings().monthly_salary`,
  AED) − credit card bill of the month BEFORE the payday (owner: Dec 26 salary pays the
  November card; `_finMonthlyRecurringTotal + _finMonthTxTotal` of every Credit account,
  same as Pay Bill) − fixed items = "Left after payday". Since 2026-12-16 (owner:
  "ilagay mo hiwalay yung recurring") the card is two rows: "Card purchases"
  (that month's card Expenses − refunds) and "Card recurring" (installments +
  subscriptions, hidden when 0); `_paydayCardBill` returns `purchases` /
  `recurring` next to `total`. Since 2026-12-24 (owner) the Food Budget item (first
  plan item named /food/i) adds HALF of the Budget page over-spend (`_paydayBudgetOver`):
  the budget period containing the day before that payday (Nov 26 – Dec 26 → Dec 26
  payday; owner picked this over the next payday, knowing it can still grow until the
  period ends), over = spent − (limit + added). Row note "500.00 + 90.90 (half of
  181.79 over budget, …)". No over / no period = plain amount. Loads BUD_TXNS if needed.
  ‹ › arrows in the header
  (`FIN_PAYDAY_OFFSET` 0/1, `finPaydayShift`; 2026-12-06 replaced the old "Next:"
  line) switch the whole box to the next payday, whose card is this month's "so far". Fixed items default to Housing 1000,
  Food Budget 500, Mama and Papa 1000, Savings 3000; edited in `#paydayPlanModal`
  (pencil), stored in localStorage `tanaydana-payday-plan`, synced via ui_prefs
  `payday_plan`. Amounts use `.fin-balance`, so they blur with Show Balances off.
  Salary per payday (owner: "baka maiba iba"): the modal has a Salary box for the
  coming and the next payday, stored as `salary: {"YYYY-MM": amount}` in the same
  object; empty = `monthly_salary` from Payslip vs P&L. A set month shows "set for <Month>".
  Since 2026-12-24 (owner: "kung magkano naging salary ko") a recorded Salary Income
  (category/subcategory /salary/i) dated payday −12 … +6 days WINS over both
  (`_paydayReceived`, shows "received Dec 24"); none yet = set/default, "expected".
- **Finance Year Overview tab** (2026-12-06, owner: "calendar type" like the Trade one):
  Finance subnav `data-tab="year"`, `#financePanel-year`, `renderFinYearOverview()`,
  `FIN_YEAR` + `shiftFinYear`. Reuses the Trade `.yo-*` classes. Income/Expense only
  (Transfers out), primary currency via `_finTxsIn`. Year stats: Income, Expense, Saved,
  Savings rate, Avg spend / month, Months saved (complete months only). Each month: saved
  (+/−) in the head, mini calendar (day green = more in than out, red = spent), ↑ income
  ↓ expense, savings rate, top expense category. Amounts are `.fin-balance` (blur).
  Added same day (owner "Sige" to all 6 ideas): expense days are a red HEAT (`.fin-heat`,
  `--h` 14–70% by √(day spend ÷ the year's biggest day)); a gold dot on the 26th
  (`.pay`, PAYDAY_DOM); tap a day → Transactions for that day, tap a month name →
  that month (`finDrillToMonth(date, 'all', day?)`, day param added); per month Needs %
  (FIN_NEEDS/WANTS lists) and Card bill (`_paydayCardBill` of the next month's payday =
  that month's bill, past/current months only); a "Save 30%" goal bar per month and a
  "Year savings goal" strip (`FIN_SAVE_TARGET = 30`, `_goalTone`, same `.yo-bar` build).
  sim-accountbar's end-cap count is now 6.
  Owner follow-up (same day): the gold dot marks days with a recorded Salary income
  (category /salary/i), not the fixed 26th; the 30% goals are 30% of that month's SALARY
  records (year = all salary records), not all income, since salary varies and other
  income (loan repayments, refunds, gifts) is not pay. No salary record = no goal bar.
  `#finYearEye` in the header gets `FIN_EYE_BTN` + its own share button (the eye has
  class `panel-share`, so `addPanelShareButtons` would otherwise skip this h2).
- **Net worth "After payday"** (2026-12-06, owner picked "Savings + natira" knowing it
  counts the card bill against cash although the debt is already in net worth, i.e. on the
  low side): `_finNetWorthNextHtml(d)` under Net worth today = total + the coming payday's
  plan items named /saving/i + its "Left after payday" (always the coming payday, not the
  Payday box arrow). Hidden when salary is 0 or currencies can't be converted.
- **Income vs Expense bar values** (2026-12-06, owner): `renderFinDashTrendChart` has an
  inline plugin `finBarValues` that writes each bar's amount above it ("7.4k"; falls back
  to "7k" then 8px "7k" always; 2026-12-06 the old "otherwise none" left the phone blank).
  Panel share on iPhone Safari came out with an EMPTY chart (html-to-image loses canvas
  pixels there): `sharePanel` now paints every visible `<canvas>` of the box straight
  onto the shot at its own position after `toCanvas`. y `grace:'14%'`
  makes room. Not drawn while Show Balances is off; `applyFinBalanceVisibility` redraws it.
- **Savings goal box** (2026-12-03, owner; called "Savings goal", NOT "target"):
  Finance Dashboard `#finDashSavings`, `renderFinSavings` (from `renderFinNetWorth`),
  below Payday. Each tracked Debit account's `current_balance` vs its goal, drawn with
  the SAME bar as My Accounts (owner asked): `.account-progress-bar` up/hit, knob, %
  bubble, trophy cap (reached → % in the cap), "X to go", ₱ line for BOTH balance and goal ("≈ ₱A of ₱B", owner). Under it a ✦
  estimate (`_savingsEstimate`, plain math, no AI call): pace = balance change over the
  last ≤90 days (`_savingsBalanceAt` undoes later txns, same rules as Net worth over
  time) → "reach it around <Month Year>, about N months"; falling/flat → "won't get
  there… putting in X a month reaches it in about 6 months"; <28 days of history →
  "not enough history". Defaults to the accounts named Savings, Vacation, Trading with
  no goal ("Set a goal"). `#savingsModal` (pencil) ticks accounts + target in the
  account's currency; stored `{items:[{account_id,target}]}` in localStorage
  `tanaydana-savings-targets`, synced via ui_prefs `savings_targets`.
- **👁 on the Finance Dashboard** (2026-12-03, owner: Show Balances was only on
  Accounts): `FIN_EYE_BTN` in the Net worth and Payday headers calls the same
  `toggleFinBalances` (PIN / Face ID via `finRevealVerify`); icon swaps on
  `body.fin-balances-hidden`.
- **Real-data sweep fixes** (2026-12-03): Weekly/Monthly/Yearly review Win rate now
  uses `_winRateOf` (BE out, same as the Dashboard KPI; was 36% vs 37.8%); Command
  Center P&L has thousands separators; Daily Plan phone calendar hides `.dp-phc`
  (📷N overlapped "1T"); Reports best/worst trade colour follows the sign; an odd
  last `.kpi` in any phone `.kpi-grid` spans both columns (empty cell in Reports).
- **Account card bar green when up** (2026-12-03, owner: "green kapag positive"): any
  plPct > 0 below target uses tone `up` (`--gt: var(--win)`), not the gold `_goalTone`
  ramp; reached = `hit`, negative = red bar (below).
- **Equity curve months** (2026-12-03, owner: "walang date… lagay don month?"): the x
  axis always shows (was hidden at ≥25 trades) with only the first trade of each month
  labelled ("Jun", "Jul"…, year added on Jan when the range spans years); tooltip has
  the full date. Chart y/x money ticks use `_usd` ("−$2,000", "$10,000").
- **Real-data audit harness**: `tests/fake-supabase.js` uses `window.__REAL_TABLES` /
  `__REAL_UID` when a probe injects them (Page.addScriptToEvaluateOnNewDocument) —
  the dump lives only in the scratchpad (read-only service-key GET), never in the repo.
- **Account card bar when negative** (2026-12-03, owner: "nasa 0 padin… red bar sa
  left"; owner then PICKED "Hiwalay na pulang bar" over a centred zero): plPct < 0
  renders `.account-progress-bar.missed.neg` — a red bar from the LEFT whose width is
  loss ÷ Max DD, end cap = red ring with the Max DD number (no trophy while down),
  bubble = account % ("−1.5%", was "−19%" of target), label "Down 1.5% · 8.5% left
  before Max DD 10%". No Max DD set → scaled to the target %.
- **Trade Journals Profit/Loss = net** (2026-12-03, owner: trade 326 showed $21 in the
  table but −$53.95 when opened): `_journalCellValue('profit_loss')` now shows
  `netPnl` (gross − fee), same as the View header; hover (`_plBreakdown`) gives
  "Before fees … · fees …". Stored `profit_loss` is still GROSS (edit form unchanged).
- **Check-in streak shows at once** (2026-12-03, owner: "hindi agad lumalabas"):
  `APP_VISITS` is seeded from localStorage `tanaydana-visits` at startup, and
  `recordAppVisit` runs right in `initApp` (was only a 3 s timer, then every 60 s if
  the token wasn't ready). One server fetch per page load (`_visitFresh`) keeps other
  devices' days; after it `COMPUTED_CHALLENGES` is cleared so Profile recomputes.
- **ARBAB compact phone header** (2026-12-03, owner: "hindi ko makita agad text box"):
  in mobile-mode the page sub is hidden and `.arbab-core` is a 2-row grid (44px reactor +
  state/link, chips below, ~100px tall); chat = `100dvh - 250px`, min 300. Probe: input
  fully on screen at 390×844 and 390×664 without scrolling. Placeholder shortened.
- **Menu drawer scroll lock** (2026-12-03): the phone menu (`.sidebar.mobile-open`)
  and the trade drawer (`.drawer-overlay.open`) join the `html:has(...)` overflow lock;
  the sidebar uses `100dvh` + `overscroll-behavior:contain` so it scrolls on its own.
- **Real-data sweep 2026-12-17** (all 25 views + tabs at 390/1366, every button
  clicked, full-page screenshots reviewed). Fixed: Reports kpi-grids use
  auto-fit (3/4 tiles left an empty rule-coloured strip in the 8-col grid);
  Reports loads the PHP rates itself and `_finRerenderPhp` re-renders it (a
  PHP tx stayed "left out" until Finance was opened; note now says "no
  exchange rate for its date yet"); Budget "Last period" with no earlier
  period shows "—" + note (was 0.00 AED); trade page Details Date = close
  date like the header (overnight trades showed two days); Payslip PDF
  "typical" = lower median like the page (PDF averaged the middle two);
  Market Hours help text times come from `data-et` (ET → UAE, DST-aware;
  were summer-only 4pm/5:30pm); Finance equity curve: Income/Expense only
  (a Correction counted as spending) and each date labelled once.
- **Full-app sweep** (2026-12-01): headless sweep of all 26 views at 390 and
  1366 (NaN/undefined/Infinity/[object/"$-" text, horizontal overflow, broken
  images, JS errors), every visible button clicked (558) plus every button
  inside the popups they open (37 popups, 128 buttons), and overlapping/cut
  text. Found + fixed: Salary showed "$-1,209.11" (`_salMoney` now "−$"),
  Admin → Performance crashed on a user row with no user_id. New `_usd(n)`
  helper (minus before $) used where a dollar figure can go negative (prop
  earnings/achieved/daily profit, salary PDF, account fmt). Known noise, not a
  bug: html-to-image logs "cssRules"/"Error while reading CSS rules" for the
  cross-origin Google Fonts sheet on every Share.
- **Tap to speak, every mic** (owner 2026-12-01, "parang sa Claude"): no more
  hold. All 18 `.mic-bar` buttons use `onclick="voiceTap(id, mode, this)"`
  (tap = voiceHoldStart, tap again = voiceHoldEnd, auto-stop 2 min, a tap on
  another mic stops the live one). Labels "Tap to speak" / "Listening… tap to
  stop" / "Transcribing…". While live the mic svg hides and a ■ square shows
  (`.mic-live::before`, `#arbabMic.on::before`) for the bars, the small icons
  and ARBAB. Price mics (SpeechRecognition) stop by themselves after one
  utterance and reset `_voiceHolding` in onend. touch-action is manipulation.
- **Comment mic** (owner 2026-12-01, `feedCommentMic`): mic icon beside Post in
  every Feed comment box. TAP to start, TAP again to stop (auto-stop 2 min);
  same recorder + `/api/transcribe` (Groq Whisper, language tl) as Hold to
  speak. Text goes to a hidden `#fcVoiceSink` textarea, then appended to
  `_fcDraft[iso]` and every copy of that day's box (survives a re-render).
  Never posts by itself.
- **Pop-up scroll lock** (owner 2026-12-01, CSS only): `html:has(.modal-overlay.open,
  .feed-gal.open, #pinLockOverlay.open)` (and its body) get overflow:hidden, so
  the page behind never scrolls; `.modal-overlay/.modal-box/.feed-gal` have
  overscroll-behavior:contain; the gallery has touch-action:pinch-zoom. New
  overlays should use `.modal-overlay` (or be added to that selector).
- **Share image and `<img>`** (2026-11-30): `sharePanel` leaves out any `<img>`
  that has not loaded (a locked Feed photo made html-to-image fail with
  "[object Event]"), and turns off cacheBust for `.feed-post` (blob: URLs).
- **Page speed** (2026-11-26): jsPDF is no longer a blocking `<script>` in
  `<head>`; `_loadJsPdf()` / `_withJsPdf()` fetch it when a PDF is made
  (`downloadSalaryPDF`, `downloadReportPDF`). Measured domInteractive at 4×
  CPU, warm cache: median ~450 ms → ~180 ms. supabase-js is pinned to
  **2.119.2** on every page (was the floating `@2`). Chart.js and supabase-js
  must stay synchronous in `<head>`: dashboard.js uses them at load. Assets are
  already Brotli + 1-year cache with `?v=`; HTML is `must-revalidate`.
- **Form controls base style** (2026-11-26, owner: "luma ang itsura"), top of
  style.css after `select{}`: every text/date/number input, textarea, select,
  checkbox and radio gets one modern look via `:where()` (zero specificity, so
  any existing class/id rule still wins). `color-scheme` follows the theme so
  native pickers are dark/light. Two parts are pinned with `!important` because
  many controls set a `background:` shorthand that would wipe them: the select
  chevron (+ padding-right 28px) and the 🔍 on any `input[placeholder^="Search"]`.
  Checkboxes/radios are `appearance:none`, gold when checked with a dark ✓.
  An inline `style="padding:…"` on a select must leave ~26px on the right.
- UI polish pass (2026-11-26):
  - **Reminder banners stack** (`_upBannerStackSync`, MutationObserver on
    `#upBannerWrap`): only the newest shows, "+N more" chip opens the rest with
    "Dismiss all".
  - **One filled main button per area**: `.poscalc-accent-btn.btn-primary`
    (+ Quick Add, + Add Account/Transaction/Installment/Subscription, Update
    Password, mood Save). "Clear filters" buttons are `.drawer-secondary-btn`.
  - **Filtered-empty lists** say "No … match these filters" + a
    `.empty-clear-link` (Finance Transactions, Trade Journals).
  - **Phone**: Finance and Alerts tabs are one sideways-scrolling row; Finance
    Income/Expense/Net KPIs stay 3 across (smaller).
  - **Trade Journals table**: CSS scroll shadows on `.journal-wrap` show there
    are more columns. A sticky checkbox column was tried and **removed** at
    the owner's request (its row lines looked off) — don't re-add. Table uses
    `border-collapse:separate`. The checkbox cell (`.jsel`) looks exactly like
    the Finance Transactions one: normal 12px padding, box on the left, no divider.
  - **Trade Journals on a phone = cards** (`_journalCardCell`, one extra
    `td.jcard` per row, hidden on desktop): symbol · direction + Win/Loss,
    date · pattern + P/L. In `body.mobile-mode` every other column is hidden
    (scoped to `#journalTable`; the Finance table also uses `.journal`).
    Checkbox, ⚠ and tap-to-open still work; the header row becomes "Select all".
  - **Loading skeletons** are written straight into dashboard.html (`#kpiGrid`,
    `#journalTable` `.skel-rows`) and get replaced by the first real render.
  - Phone fixes found on the way: the Dashboard Calendar header wraps
    (`body.mobile-mode .panel h2.cal-h2` — was 9px too wide, the 4 old
    probe-mobile failures), and the month P&L tile (`.cal-sum-cell.lead`) takes
    a full row under 900px (it shrank to 61px and clipped "+$2,491.82").
    `tests/probe-mobile.js` passes fully again.
- Page top spacing: desktop `.content` padding-top is **20px** (2026-11-26; was
  76px for top-right buttons that now float bottom-right, leaving an empty band
  on every page). `body.mobile-mode .content` keeps 76px for the fixed 🔔 / ☰.
- Times shown to the owner are UAE time (Asia/Dubai). Exception (2026-11-10):
  the Economic Calendar share image has a **Time zone** pick: UAE, PH, or
  UAE + PH ("9:30 PM UAE" with "1:30 AM PH +1" under it, same size; "+1" when
  PH is already the next day; grouped by UAE day) (`ECON_SHARE_TZ`, remembered in localStorage `econShareTz`); times, day
  headers and day grouping follow it, so a UAE-evening news can land on the
  next PH day. Which news are included still follows the app's day/week/month.
- Economic Calendar **CPI MoM + YoY = one row** (2026-11-26, `_econMergeMoMYoY`
  right after load, `_econValueLines`): "Inflation Rate MoM/YoY" and "Core
  Inflation Rate MoM/YoY" at the same minute become "Inflation Rate" / "Core
  Inflation Rate" with the MoM numbers (used for Bull/Bear, texts say "MoM …")
  and `e.yoy` shown as a second line in the day panel, popup and share images.
  A YoY with no MoM partner stays separate. The "US Only" chip has no 🇺🇸
  (Windows shows flag emoji as "us").
- Economic Calendar default filter (2026-11-10): **High + US Only**
  (`activeEconImpactFilters`, `econUSOnly`); "All" clears both. Not remembered
  between visits; every page load starts on the default.
- Economic news **"How the market may react"** (2026-11-10, `ECON_REACTION`,
  `econReaction`, `renderEconReactionHtml`): in the news popup and the single-news
  share image. Rules only, no live sentiment: for US news, Above/Below/At the
  Forecast → often bullish/bearish for BTC & Gold; after release a bold verdict
  (hotter/cooler/stronger/weaker/in line, via `_econNum` which reads K/M/B/%);
  speeches → hawkish/dovish; non-US → "mostly moves that currency"; High impact
  adds a 5–15 min volatility warning; always "Typical reaction, not a guarantee."
  First keyword match wins, so unemployment/claims come before jobs.
  **News result to Telegram** (2026-11-25, `runNewsResultCron` in worker.js,
  every cron minute): when a **US High impact** release gets its Actual, one
  English message to the BTC Signal Alert group (Actual/Forecast/Previous, Bull/
  Bear/Neutral per news, Overall BULLISH/BEARISH/NEUTRAL/MIXED, why). Same-time
  releases share one message; sent once all Actuals are in, or 5 min after
  release with "Not out yet"; gives up after 30 min. Key releases (Core PCE/CPI,
  NFP, rate decision) count double, marked ⭐. Rules = `NEWS_REACTION` in
  worker.js, a copy of `ECON_REACTION`: change both together. Dedupe table
  `news_results_sent` (supabase_news_results_sent.sql). Needs Cloudflare secrets
  `TELEGRAM_BOT_TOKEN` (= BTC_BOT_TOKEN) and `TELEGRAM_NEWS_CHAT_ID`
  (= BTC_CHAT_ID); without them it sends nothing.
  The day/week share list has a one-line version under each US news
  (`econReactionShort`: "[Bear] Above 0.2  [Bull] Below 0.2", or the Actual
  verdict). Direction is a **Bull / Bear / Neutral pill** like the High impact
  pill (`ECON_REACT_PILL`, canvas `_econNotePill`, HTML `.pill pill-green/red/muted`);
  owner asked for words in a box, not arrows or dots, and no "for BTC & Gold". plus one footer note; the month list has none
  (too many rows). TradingView names CPI "Inflation Rate MoM/YoY" and "Core
  Inflation Rate", so those keywords are in both ECON_REACTION and the glossary.
- Notification on/off is **per device** (owner's choice): the 🔔 ⚙ categories
  and the Phone notifications list are one switch (`setNfCategory` writes both the
  in-app mute and that device's `push_subscriptions.prefs`). They are NOT in
  `UI_PREF_LS_KEYS`, so they never sync across devices. Off wins if they disagree.
- **Setup Status** (Pending Setups): the pill is a dropdown (Pending / Order Placed
  (Upscale only) / In Position / Closed / Cancelled), set by the owner; Upscale-linked
  setups still move on their own (incl. a Pending one linked late). **Journal only
  when Closed** (`_setupJournalBlock`), single and bulk. Confluence is NOT required
  (owner removed that lock 2026-11-07).
  The "N closed trades to journal" reminder counts setups with Status Closed.
  The bulk bar has **Set Status…** (`bulkSetSetupStatus`, one PATCH, keeps the ticks).
- Upscale auto-journal needs the setup's `upscale_order_id`. Orders placed from
  the Calculator are remembered per browser (localStorage, 24h, keyed
  account|entry|SL) and linked to the setup whichever comes first: at Trade This
  Setup, right after Place Order (`_linkSetupToOrder`), or at Journal time
  (`_linkPlacedOrderToSetup`). Orders placed in the Upscale terminal itself, or
  from another device, can't be linked, so those still need a paste.
- **Quick Add** (Trade Journals header, `openQuickAddModal`, 2026-11-03): paste one
  closed trade from The5ers or Upscale (auto-detected: a `Pnl:` line = Upscale), pick
  the account (remembered per browser), see a preview, **Save trade** inserts it at
  once as a plain Win/Loss: no drawer, no setup. Same parsers and fee convention as
  Easy Add. Account Type is filled from the account; Session/Day/Duration/Objective
  are derived on load as usual. Same account+symbol+close time warns ("Save anyway").
  The modal stays open, ready for the next paste. Optional SL/TP Price inputs give
  it an RR (live "RR 1:x" next to them).
- **RR** is the planned reward:risk. From a Setup it is carried over; otherwise
  `_collectDrawerPatch` fills a BLANK `rr` from Entry/SL/TP (`_rrFromPrices`) on
  save. An existing RR is never overwritten. A real (non-paper) trade with no RR
  gets the ⚠️ ("RR" in `_journalMissingFields`); its Fill in shows Entry/SL/TP
  instead of RR. SL/TP themselves are NOT required (95 old trades have RR from a
  Setup but no SL/TP). Quick Add shows "RR — · needed" but still saves.
- Entry Confluence suggestions (`ecSuggest`) list every matching tag, no limit; `.ec-pop`
  scrolls and its `onmousedown` preventDefault keeps it open when the scrollbar is pressed.
- **Unjournaled trades** (`position_id` starts with `UNJ-`, `_isUnjournaled`): real
  broker trades the owner never journaled and already typed into the account's
  Current Balance. They are in `ALL_TRADES` (Calendar, Dashboard, account card) but
  `_realRawTrades` and `_rebuildTradeNumbers` skip them, so they are not in Trade
  Journals and have no "No.". Inserted directly, never through `adjustAccountBalance`
  (that would double the balance), and deleting one doesn't touch the balance.
- **Add RR** button on the trade page (next to Confluence, `openTradeRRModal`): paste
  the broker order ticket ("Entry price / PROFIT LEVEL Ticks,Price / STOP LEVEL
  Ticks,Price"; `_parseLevelsPaste` takes the Price, never the Ticks; one-line
  "Take Profit: x" works too) or type Entry/SL/TP. Saves SL, TP and RR (an explicit
  action, so it replaces an existing RR, with a note); Entry only if the trade had
  none. Warns if the prices point the other way from the trade's Long/Short.
- Trade page multi-select dropdowns (`.tp-multi-pop`, Mistakes / Trade Management)
  are `position:fixed`, placed by `_placeTpMultiPop` (below, or above when there's
  no room) so a card's overflow can't clip them; closed on scroll/resize.
- **Entry Confluence** (`entry_confluence`, comma-joined text, widget `'tags'`,
  `supabase_trading_journal_entry_confluence.sql`): chips + type-ahead right after
  Pattern Type in the drawer. Suggestions = tags used before on the SAME Pattern
  Type, most used first, topped up from other patterns ("· other pattern"); a new
  tag shows "(New)"; Enter/comma adds, Backspace removes; an existing tag typed in
  another case reuses its spelling. On the trade page it is NOT in Details; it sits
  at the top of the Confluence tab, editable inline (`_tpEntryConfluenceHtml`,
  `.ec-box[data-k]` → `_ecSet` → `onTradeInlineTags` → `_tpDirty` / Save bar),
  under an "Entry" title with Pattern Type shown READ-ONLY above it (owner: "para
  alam ko lang"); Pattern Type is still edited in Details, and changing it there
  re-renders the page so the Confluence tab follows. Both rows are `.tp-side`
  (label beside value, same as Details).
  The old confluence checklist is untouched (owner's call: keep it for now).
- Trade **Add Note** modal (`tradeNoteModal`) has the same "Hold to speak"
  `.mic-bar` as Setup Notes: `voiceHoldStart(event,'tradeNoteNewEntry','text',this)`
  → `/api/transcribe` (Tagalog) → `_voiceInsert` into the note box.
- **Trade Tags without Edit** on the trade page Review tab (real trades; paper
  keeps read-only chips): a `.tt-open` button with the chips (colour per kind via
  `_tpChipCls`: breach red / sentinel green / observation grey) opens the
  `tradeTagsModal` POPUP — owner wanted it grouped, not a flat dropdown. It reuses
  the Edit form's grouped `_checklistBoxesHtml('unfollowed_rules', …)`; the boxes'
  `_refreshDerivedRulesFollowed(this)` hands off to `_onTradeTagsTick` when inside
  the modal. Shows "Rules Followed? will be Yes/No"; `saveTradeTags` PATCHes
  `unfollowed_rules` + derived `rules_followed` straight away (no Save bar).
  "Rules Followed" (sentinel) and any breach are mutually exclusive
  (`_tagsSentinelExclusive`) in the popup AND the Edit form. Trade-off: those
  chips no longer click through to the journal filter.
- Trade Tags **TP Could Reach 1:3 / 1:4 / 1:5 / 1:6** (owner request): notes, not
  rules — listed in BOTH `UNFOLLOWED_RULES_OPTIONS` and `TAG_OBSERVATIONS` (a tag in
  the options list but not in observations becomes a breach), plus `TAG_HELP`.
  They land in the "What happened → Everything else" group. Write them as literal
  strings: sims slice these array literals from the source, so a spread breaks ~20.
- **Confluence Score column** is hidden from Trade Journals once (owner: "alisin
  muna"). `loadColumnConfig` sets `visible:false` + `hid1:1` on its COLUMN_CONFIG
  entry; the marker lives in the config (synced to the profile), so an old
  profile copy can't bring it back, and re-enabling it in Column settings sticks.
- Mistakes has **N/A** (= no mistake): always first (moved there even after an old
  saved Options list is merged), exclusive with every other mistake
  (`_mistakesNaExclusive`, trade page dropdown + drawer checklist), neutral chip,
  and left out of the Rules Followed tooltip's mistakes.
- The ⚠️ on a Trade Journals row is a button (`fillJournalMissing`): it opens the
  normal Edit drawer scoped (`_drawerScope = {only}`) to the missing + invalid fields
  only (plus Post-BE/Cut/Stop when Exit Type or Win/Loss is missing; Trade Tags are
  not added). Same save; `closeDrawer` clears the scope so the next Edit is full.
- Calendar shares: a day popup has **Share day** + **Daily post**; a week (Σ)
  popup has **Share week** (`calShareModal` with `_calShareKind = 'week'`) +
  **Weekly post** (the Daily post modal with `_dpostScope = 'week'`: one row
  per traded day, lesson saved per week in localStorage). DAY N / WEEK N count
  every calendar day/week since the first trade (owner's choice). Weeks start Sunday,
  like the Calendar.
- Breakeven shows everywhere a W–L does: `_wlTxt(w, l, be)` → "0W 0L 1BE";
  an all-BE day/week/cell is orange (not red), and BE-only setups are not "Worst".
- Every share defaults to **$ as the main number** (Show $ amounts checked;
  Main number = $ amount) and always shows **Rules followed** (_rulesFollowedTxt,
  "5 of 6") next to the win rate, by the owner's choice.
- **HUD checkbox fix** (2026-11-27): `:root[data-hud] :where(input,…)` outranked the `:where()` :checked fill, so ticked boxes looked unticked in HUD mode. HUD now re-applies `--accent` on :checked. Any new HUD rule on inputs must not override checkbox/radio state.
- **Quick Add refuses 0 prices** (2026-11-27): a parsed row with Entry, Exit or Qty of 0 counts as unreadable (two mis-read The5ers rows were saved that way).
- **Command Center Today's / This week's P&L** (2026-11-27): net of fees (`netPnl`) and W/L from `_isWin`/`_isLoss`, matching the KPIs and calendar. They were gross and counted W/L by P&L sign.
- **Number audit fixes** (2026-11-27): My Accounts card shows "-$743.49 · -1.5%" for a loss (the money part had no minus); Discipline Score consistency uses `|profit_loss|` as the loss size (it subtracted the fee from an already-gross P/L); Reports "Logged X of N days" uses floor (was one day too many); Profile "Trades journaled" leaves out UNJ- trades and Best session reads `computeSession`. Known convention, not a bug: Dashboard win-rate cards count breakevens, Profile/Playbooks/Breakdown don't.
- **iPhone date boxes** (2026-11-28, `@supports (-webkit-touch-callout:none)` at the end of style.css): iOS date/time inputs get `appearance:none`, `min-width:0`, left-aligned value; the native one ran past the modal edge (Add Transaction). Headless Chrome can't show it; check on the iPhone.
- **Year overview on a phone** (2026-11-28, `@media (max-width:640px)` at the end of style.css): title on its own row, toggle/Share/year picker wrap below it (picker used to slide under the ✕), year-goal amount above its bar, stats in a 3-column grid, and months with no trades (`.yo-month.quiet`) hide their blank calendar.
