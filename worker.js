// Cloudflare Worker: serves the static site, plus one endpoint that turns a
// recording into text.
//
// The Groq API key lives here as a secret and never reaches the browser. A key
// shipped inside the page would be readable by anyone who opened devtools and
// usable by anyone who found it — the whole reason this endpoint exists rather
// than calling Groq from dashboard.js directly.
//
// Set it once with:   wrangler secret put GROQ_API_KEY

const GROQ_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const MODEL = 'whisper-large-v3-turbo';
// Comfortably longer than any spoken note, and well under Groq's own limit.
const MAX_BYTES = 20 * 1024 * 1024;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/transcribe') return handleTranscribe(request, env);
    if (url.pathname === '/api/economic-events') return handleEconomicEvents(request);
    if (url.pathname === '/api/volume') return handleVolume(request, url);
    if (url.pathname === '/api/push-test') return handlePushTest(request, env);
    const up = url.pathname.match(/^\/api\/upscale\/(check|link|unlink|quote|order|cancel|status|move_be)$/);
    if (up) return handleUpscale(request, env, up[1]);
    // Everything else is the site itself.
    return serveAsset(request, env);
  },
  // Bawat minuto (wrangler.toml → [triggers]): ang phone push na takdang oras na.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runPushCron(env, event.scheduledTime).catch(e => console.error('push cron', e)));
    ctx.waitUntil(expireTradeAlerts(env).catch(e => console.error('alert expiry', e)));
    ctx.waitUntil(runNewsResultCron(env, event.scheduledTime).catch(e => console.error('news result', e)));
  }
};

/* ANG TRADE ALERT AY 24 NA ORAS LANG (dating 6). Binubura ng cron ang bawat alert na
   lampas na roon, para hindi tambak ang Trade Alerts. Totoong pagbura ito sa
   database (pinili niya), at iisa ang listahan ng lahat ng user. Ang
   accuracy tracking (signal_outcomes) ay nakatali sa symbol + setup, hindi sa
   alert, kaya hindi ito apektado. Tumutugma sa ALERT_TTL_HOURS sa dashboard.js. */
const ALERT_TTL_HOURS = 24;   // 6 until 2026-11-26
async function expireTradeAlerts(env){
  if (!env.SUPABASE_SERVICE_ROLE_KEY) return;
  const cutoff = new Date(Date.now() - ALERT_TTL_HOURS * 3600000).toISOString();
  const r = await fetch(`${SB_URL}/rest/v1/signal_alerts?alert_at=lt.${cutoff}`, {
    method: 'DELETE',
    headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, Prefer: 'return=minimal' }
  });
  if (!r.ok) console.error('alert expiry', r.status, await r.text());
}

/* ANG HTML AY HINDI DAPAT MA-CACHE. ANG IBA, OO.

   Ang bawat <script> at <link> sa mga pahina ay may `?v=NNN`, at iyon ang
   nagsasabi sa browser na may bagong bersyon. Pero ang bilang na iyon ay
   NAKASULAT SA LOOB ng dashboard.html — kaya kung ang HTML mismo ang naka-cache,
   hihingin pa rin nito ang lumang `?v=` at hindi mababago ang pahina kahit
   ilang beses pang mag-deploy.

   Iyon mismo ang nangyari: naka-push at naka-deploy na ang bagong code, pero
   ang browser ay nagsasalita pa rin sa lumang HTML. Walang error, walang
   babala — mukhang hindi lang gumagana ang mga pagbabago.

   `no-cache` ay HINDI "huwag itabi": itinatabi pa rin ito, tinatanong lang muna
   kung nagbago bago gamitin. Isang mabilis na 304 kapag pareho, ang bagong
   pahina kapag hindi. Ang JS at CSS ay nananatiling naka-cache nang matagal —
   sila ang may `?v=`, at iyon ang tamang paraan para sa kanila. */
async function serveAsset(request, env) {
  const res = await env.ASSETS.fetch(request);
  const type = res.headers.get('content-type') || '';
  if (!type.includes('text/html')) return res;

  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', 'no-cache, must-revalidate');
  return out;
}

/* ANG CALENDAR NA HINDI UMAASA SA BOT.

   Ang economic_events ay pinupunan ng isang bot sa Google Apps Script tuwing
   anim na oras. Kapag tumigil ang trigger nito — at tahimik itong tumitigil,
   walang babala sa app — walang balita para sa buong buwan, gaya ng nangyari
   noong Oktubre.

   Kaya kinukuha rin ito ng Worker nang direkta mula sa parehong pinagkukunan.
   Ang browser ay hindi makakakuha nito mismo: hinihingi ng TradingView ang
   Origin header nila, na hindi maitatakda ng isang pahina. Pampublikong datos
   ito at walang susi, kaya walang secret dito. Naka-cache nang 30 minuto para
   hindi tamaan ang TradingView sa bawat pagbukas. Medium at High lamang, gaya
   ng bot, para iisa ang laman ng dalawa. */
const CALENDAR_URL = 'https://economic-calendar.tradingview.com/events';
const CALENDAR_COUNTRIES = 'US,EU,GB,JP,CN,AU,CA,NZ,CH';
const CALENDAR_IMPACT = { '0': 'Medium', '1': 'High' };

/* VOLUME KADA ORAS para sa Market Hours. Ang Gold ay COMEX gold futures (GC=F)
   mula sa Yahoo — walang CORS ang Yahoo kaya dito dumadaan. Ang BTC ay kinukuha
   ng browser mismo sa Binance. Huling ~30 araw, 1 oras bawat bar; naka-cache
   nang isang oras para iisang kuha lang ng lahat. */
async function handleVolume(request, url) {
  if (request.method !== 'GET') return json({ error: 'GET only.' }, 405);
  const symbol = url.searchParams.get('symbol');
  if (symbol !== 'gold') return json({ error: 'Unknown symbol.' }, 400);
  const cache = caches.default;
  const cacheKey = new Request(`https://cache.local/volume/gold/${new Date().toISOString().slice(0, 13)}`);
  const hit = await cache.match(cacheKey);
  if (hit) return hit;
  let data;
  try {
    const res = await fetch('https://query1.finance.yahoo.com/v8/finance/chart/GC=F?interval=1h&range=1mo', {
      headers: { 'User-Agent': 'Mozilla/5.0' }
    });
    if (!res.ok) return json({ error: `Volume source returned ${res.status}.` }, 502);
    data = await res.json();
  } catch {
    return json({ error: 'Could not reach the volume source.' }, 502);
  }
  const r = data && data.chart && data.chart.result && data.chart.result[0];
  const ts = (r && r.timestamp) || [];
  const vol = (r && r.indicators && r.indicators.quote && r.indicators.quote[0] && r.indicators.quote[0].volume) || [];
  const bars = [];
  ts.forEach((t, i) => { const v = vol[i]; if (Number.isFinite(v) && v > 0) bars.push([t * 1000, v]); });
  const out = json({ symbol: 'gold', source: 'COMEX gold futures (GC=F)', bars });
  out.headers.set('Cache-Control', 'public, max-age=3600');
  await cache.put(cacheKey, out.clone());
  return out;
}

async function handleEconomicEvents(request) {
  if (request.method !== 'GET') return json({ error: 'GET only.' }, 405);

  const cache = caches.default;
  const now = new Date();
  // Isang susi kada oras: sapat na sariwa, at iisa ang cache ng lahat.
  const cacheKey = new Request(`https://cache.local/econ/${now.toISOString().slice(0, 13)}`);
  const hit = await cache.match(cacheKey);
  if (hit) return hit;

  // Mula sa simula ng buwang ito hanggang 35 araw pasulong, para may laman ang
  // buong kasalukuyang buwan sa calendar, hindi lang mula ngayon.
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const to = new Date(now.getTime() + 35 * 86400000);
  const upstream = `${CALENDAR_URL}?from=${encodeURIComponent(from.toISOString())}`
    + `&to=${encodeURIComponent(to.toISOString())}&countries=${CALENDAR_COUNTRIES}`;

  let data;
  try {
    const res = await fetch(upstream, {
      headers: { Origin: 'https://www.tradingview.com', 'User-Agent': 'Mozilla/5.0' }
    });
    if (!res.ok) return json({ error: `Calendar source returned ${res.status}.` }, 502);
    data = await res.json();
  } catch {
    return json({ error: 'Could not reach the calendar source.' }, 502);
  }

  const seen = new Set();
  const events = [];
  for (const e of (data && data.result) || []) {
    const impact = CALENDAR_IMPACT[String(e.importance)];
    const title = (e.title || '').trim();
    if (!impact || !title || !e.date) continue;
    const key = `${title}|${e.country || ''}|${e.date}`;
    if (seen.has(key)) continue;
    seen.add(key);
    events.push({
      title, country: e.country || null, event_date: e.date, impact,
      forecast: e.forecast ?? null, previous: e.previous ?? null,
      actual: e.actual ?? null, comment: e.comment || null, comment_tl: null
    });
  }

  const out = new Response(JSON.stringify({ events, fetched_at: now.toISOString() }), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=1800' }
  });
  await cache.put(cacheKey, out.clone());
  return out;
}

/* ANG ORDER SA UPSCALE.

   Bawat account sa journal ay may sariling Upscale API key. Ang key ay
   hinding-hindi itinatago nang hubad: ine-encrypt ito rito (AES-GCM) gamit ang
   UPSCALE_ENC_KEY, isang Cloudflare secret, bago isulat sa trading_accounts —
   at hindi na ito ibinabalik sa browser kailanman. Ang browser ay nagpapadala
   lang ng "aling account" at ng mga presyo; ang Worker ang bumabasa ng key,
   at sa pamamagitan lang ng login ng user (RLS), kaya ang account ng iba ay
   hindi maaabot.

   Set once in Cloudflare → Workers → ppp-crypto-journal → Settings →
   Variables and Secrets:   UPSCALE_ENC_KEY  (32 random bytes, base64)

   Lahat ng numero sa Upscale API ay "fp9": integer string na ×10⁹. */
const SB_URL = 'https://ofohjebtyppsxgjuqxme.supabase.co';
// The public anon key — the same one js/supabase.js ships to every browser.
// RLS is the real boundary; every call below carries the user's own token.
const SB_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9mb2hqZWJ0eXBwc3hnanVxeG1lIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODI4MTEyODUsImV4cCI6MjA5ODM4NzI4NX0.koW1I7dFrBToH9azx3TPZwyFrY1HIr2XAgFS72DRI34';
const UPSCALE_API = 'https://api.upscale.trade';

class UpscaleError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

const toFp9 = (n) => {
  const s = Number(n).toFixed(9);
  const neg = s.startsWith('-');
  const [w, f] = (neg ? s.slice(1) : s).split('.');
  const v = BigInt(w) * 1000000000n + BigInt(f);
  return (neg ? -v : v).toString();
};
const fromFp9 = (raw) => (raw == null || raw === '') ? null : Number(BigInt(String(raw))) / 1e9;

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function encKey(env) {
  const raw = unb64(env.UPSCALE_ENC_KEY);
  if (raw.length !== 32) throw new UpscaleError(500, 'bad_enc_key', 'UPSCALE_ENC_KEY must be 32 bytes, base64.');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function encrypt(env, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await encKey(env), new TextEncoder().encode(text));
  return `v1:${b64(iv)}:${b64(ct)}`;
}
async function decrypt(env, stored) {
  const [v, iv, ct] = String(stored || '').split(':');
  if (v !== 'v1' || !iv || !ct) throw new UpscaleError(400, 'no_key', 'This account has no Upscale API key.');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await encKey(env), unb64(ct));
  return new TextDecoder().decode(pt);
}

async function sbUser(token) {
  const res = await fetch(`${SB_URL}/auth/v1/user`, { headers: { apikey: SB_ANON, Authorization: `Bearer ${token}` } });
  if (!res.ok) return null;
  const u = await res.json().catch(() => null);
  return u && u.id ? u : null;
}
async function sbAccount(token, id) {
  const res = await fetch(`${SB_URL}/rest/v1/trading_accounts?id=eq.${encodeURIComponent(id)}`
    + '&select=id,account_name,upscale_api_key_enc,upscale_account_id', {
    headers: { apikey: SB_ANON, Authorization: `Bearer ${token}` }
  });
  if (!res.ok) {
    const t = await res.text();
    if (t.includes('upscale_')) throw new UpscaleError(500, 'no_columns', 'Run supabase_trading_accounts_upscale_api.sql in Supabase first.');
    throw new UpscaleError(502, 'db', 'Could not read the account.');
  }
  const rows = await res.json();
  if (!rows.length) throw new UpscaleError(404, 'not_found', 'Account not found.');
  return rows[0];
}
async function sbPatchAccount(token, id, patch) {
  const res = await fetch(`${SB_URL}/rest/v1/trading_accounts?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { apikey: SB_ANON, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify(patch)
  });
  if (!res.ok) {
    const t = await res.text();
    if (t.includes('upscale_')) throw new UpscaleError(500, 'no_columns', 'Run supabase_trading_accounts_upscale_api.sql in Supabase first.');
    throw new UpscaleError(502, 'db', 'Could not save the account.');
  }
}

// Plain-language versions of Upscale's error codes — the part he will read.
const UPSCALE_MESSAGES = {
  session_expired: 'The Upscale API key was rejected — it may be expired or deleted. Add a new one in Edit account.',
  api_trading_not_enabled: 'API trading is not switched on for this Upscale account.',
  account_access_denied: 'This API key cannot trade that Upscale account.',
  insufficient_balance: 'Not enough available balance on Upscale for this order.',
  market_paused: 'This market is paused on Upscale right now.',
  market_close_only: 'This market is close-only on Upscale right now.',
  market_price_stale: 'Upscale had no fresh price for this market — try again in a moment.',
  api_key_rate_limit_exceeded: 'Upscale rate limit reached — wait a few seconds and try again.',
  idempotency_key_in_flight: 'This order is already being sent.',
  account_not_found: 'Upscale could not find that account.',
  market_not_found: 'Upscale has no such market.',
};

async function upscale(key, method, path, body, idem) {
  const res = await fetch(`${UPSCALE_API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(idem ? { 'x-idempotency-key': idem } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const payload = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    const code = payload && payload.error;
    const detail = payload && payload.message;
    throw new UpscaleError(res.status, code || 'upscale',
      UPSCALE_MESSAGES[code] || `Upscale said: ${Array.isArray(detail) ? detail.join('; ') : (detail || res.status)}`);
  }
  return payload;
}

const PHASE_LABEL = {
  active_evaluation: 'Evaluation', active_verification: 'Verification',
  funded: 'Funded', funded_success: 'Funded'
};
function summarizeAccount(a) {
  const size = fromFp9(a.initialAccountBalance);
  const bal = fromFp9(a.riskStatus && a.riskStatus.currentBalance) ?? fromFp9(a.accountBalance);
  const r = a.riskStatus || {};
  return {
    accountId: a.accountId,
    phase: PHASE_LABEL[a.currentPhase] || a.currentPhase || '',
    status: a.status, apiTrading: !!a.apiTrading,
    size, balance: bal,
    label: `${size != null ? '$' + size.toLocaleString('en-US') : '?'} · ${PHASE_LABEL[a.currentPhase] || a.currentPhase || ''}`,
    consistency: r.consistencyRuleApplies ? {
      met: !!r.consistencyRuleMet,
      ratio: fromFp9(r.consistencyRuleRatio),
      limit: fromFp9(r.consistencyRuleLimit),
      bestDay: fromFp9(r.maxPeriodDailyEquityDelta)
    } : null
  };
}

// "BTC", "btc/usd", "BTCUSDT", "BTC-PERP" -> "BTC"
function baseAssetOf(symbol) {
  const s = String(symbol || '').toUpperCase().trim();
  if (!s) return '';
  const head = s.split(/[\/\-_: ]/)[0];
  return head.replace(/(USDT|USDC|USD|PERP)$/, '') || head;
}

async function findMarket(key, accountId, symbol) {
  const asset = baseAssetOf(symbol);
  if (!asset) throw new UpscaleError(400, 'no_symbol', 'Put the Symbol in the calculator first (e.g. BTC).');
  const markets = await upscale(key, 'GET', `/v2/markets?accountId=${encodeURIComponent(accountId)}`);
  const m = (markets || []).find(x => x.config && String(x.config.baseAsset).toUpperCase() === asset);
  if (!m) throw new UpscaleError(404, 'market_not_found', `Upscale has no ${asset} market for this account.`);
  return {
    id: m.id, asset, ticker: m.config.ticker || `${asset}/USD`,
    price: fromFp9(m.state && m.state.indexPrice),
    paused: !!(m.settings && m.settings.isPaused) || !!(m.schedule && m.schedule.inPause),
    closeOnly: !!(m.settings && m.settings.isCloseOnly)
  };
}

const STOP_TYPES = new Set(['stop', 'stop_market', 'trailing_stop']);
// The executed order's own records: `parentOrderId` on the TP/SL it spawned.
const isChildOf = (o, id) => [].concat(o.parentOrderId || []).includes(id);
// Fill price of an executed entry order: indexPrice is the execution price,
// triggerPrice the requested level (crypto fills at the trigger).
const entryOf = (o) => fromFp9(o.indexPrice) || fromFp9(o.triggerPrice);
// When an order was filled, as ISO. Upscale's field name is not pinned down in
// its docs, so the likely ones are tried in order; seconds or ms both work.
// Null when none is there — the app then uses the time it saw the change.
const tsOf = (o) => {
  const v = o && (o.executedAt ?? o.filledAt ?? o.updatedAt ?? o.updateTime ?? o.createdAt);
  if (v == null || v === '') return null;
  const n = Number(v);
  const d = Number.isFinite(n) ? new Date(n < 1e12 ? n * 1000 : n) : new Date(v);
  return isNaN(d) ? null : d.toISOString();
};
// Two prices the same level, within 0.02% (a tick or the spread).
const sameLevel = (a, b) => a > 0 && b > 0 && Math.abs(a - b) / b < 0.0002;

// Long: an entry below the market waits for price to come down (limit);
// above it waits for price to break up (stop). Short is the mirror.
function pickOrderType(direction, entry, price) {
  if (!(price > 0)) return null;
  const better = direction === 'long' ? entry < price : entry > price;
  return better ? 'limit' : 'stop_market';
}

/* ============================ TRADELOCKER ============================
   (hal. Goat Funded Trader). Ginagamit ang PAREHONG mga column ng Upscale sa
   trading_accounts, kaya walang bagong SQL at gumagana agad ang Place Order,
   status, Cancel, Move SL to BE at auto-journal ng app:
     upscale_api_key_enc   'tl:' + JSON {email, password, server, env}, AES-GCM
                           encrypted (gaya ng Upscale key; hindi kailanman sa browser)
     upscale_account_id    'tl:<env>:<accountId>:<accNum>'
     upscale_account_label 'TradeLocker #2571666 · $100,000'
   Ang mga sagot ay nasa anyo ng Upscale (quote / order / status / cancel /
   move_be), kaya ang app ay hindi na kailangang magkaroon ng ibang daan.
   Ang qty ng app ay units (BTC, oz); ang TradeLocker ay lots (lotSize ng
   instrument: BTC 1, XAU 100), kaya kino-convert dito. Basa lang ang
   lahat maliban sa 'order', 'cancel' at 'move_be'. */
const TL_TOKENS = new Map();      // sha256(email|password|server|env) -> { token, exp }
const TL_INSTRUMENTS = new Map(); // accountId -> { at, list }
const tlBase = env => `https://${env === 'live' ? 'live' : 'demo'}.tradelocker.com/backend-api`;

async function tlToken(c, fresh) {
  // Ang susi ng cache ay may hash ng PASSWORD din: kung email lang, ang maling
  // password ay papasok gamit ang session ng naunang tamang login.
  const raw = new TextEncoder().encode(`${c.email}|${c.password}|${c.server}|${c.env}`);
  const k = b64(await crypto.subtle.digest('SHA-256', raw));
  const hit = TL_TOKENS.get(k);
  if (!fresh && hit && hit.exp > Date.now() + 60000) return hit.token;
  const res = await fetch(`${tlBase(c.env)}/auth/jwt/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: c.email, password: c.password, server: c.server })
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.accessToken) throw new UpscaleError(401, 'tl_login',
    'TradeLocker did not accept the login. Check the email, password and server (e.g. GFTTL), and Demo or Live.');
  const exp = j.expireDate ? Date.parse(j.expireDate) : Date.now() + 30 * 60000;
  TL_TOKENS.set(k, { token: j.accessToken, exp });
  return j.accessToken;
}
async function tl(c, method, path, accNum, body) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await tlToken(c, attempt > 0);
    const res = await fetch(`${tlBase(c.env)}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(accNum ? { accNum: String(accNum) } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    if (res.status === 401 && attempt === 0) continue;   // token ran out: log in again once
    const j = await res.json().catch(() => null);
    if (!res.ok || (j && j.s && j.s !== 'ok')) {
      if (res.status === 429) throw new UpscaleError(429, 'rate', 'TradeLocker asked to slow down — try again in a few seconds.');
      const msg = (j && (j.errmsg || j.message)) || res.status;
      throw new UpscaleError(res.status >= 400 ? res.status : 502, 'tradelocker', `TradeLocker said: ${msg}`);
    }
    return j;
  }
}
// Mga hilera ng TradeLocker ay array ng values; ang /trade/config ang nagsasabi ng pangalan.
const tlRows = (rows, cols) => (rows || []).map(r => Object.fromEntries(cols.map((k, i) => [k, r[i]])));
const TL_ORDER_COLS = ['id', 'tradableInstrumentId', 'routeId', 'qty', 'side', 'type', 'status', 'filledQty', 'avgPrice', 'price', 'stopPrice', 'validity', 'expireDate', 'createdDate', 'lastModified', 'isOpen', 'positionId', 'stopLoss', 'stopLossType', 'takeProfit', 'takeProfitType', 'strategyId'];
const TL_POS_COLS = ['id', 'tradableInstrumentId', 'routeId', 'side', 'qty', 'avgPrice', 'stopLossId', 'takeProfitId', 'openDate', 'unrealizedPl', 'strategyId'];
const tlNum = v => (v == null || v === '' ? null : Number(v));
const tlIso = v => { const n = Number(v); if (!v) return null; const d = Number.isFinite(n) ? new Date(n < 1e12 ? n * 1000 : n) : new Date(v); return isNaN(d) ? null : d.toISOString(); };

async function tlInstrument(c, acc, symbol) {
  const want = String(symbol || '').toUpperCase().replace(/[^A-Z0-9]/g, '');   // "BTC/USD" -> "BTCUSD"
  if (!want) throw new UpscaleError(400, 'no_symbol', 'Put the Symbol in the calculator first (e.g. BTC/USD).');
  let cache = TL_INSTRUMENTS.get(acc.id);
  if (!cache || Date.now() - cache.at > 6 * 3600000) {
    const j = await tl(c, 'GET', `/trade/accounts/${acc.id}/instruments`, acc.accNum);
    cache = { at: Date.now(), list: ((j && j.d) || {}).instruments || [] };
    TL_INSTRUMENTS.set(acc.id, cache);
  }
  const norm = n => String(n || '').toUpperCase().replace(/\.[A-Z0-9]+$/, '').replace(/[^A-Z0-9]/g, '');
  const ins = cache.list.find(i => norm(i.name) === want) || cache.list.find(i => norm(i.name) === want + 'T')
    || cache.list.find(i => norm(i.name).startsWith(baseAssetOf(symbol)));
  if (!ins) throw new UpscaleError(404, 'market_not_found', `This TradeLocker account has no ${symbol} to trade.`);
  const route = t => ((ins.routes || []).find(r => r.type === t) || {}).id;
  const info = route('INFO'), trade = route('TRADE');
  const det = ((await tl(c, 'GET', `/trade/instruments/${ins.tradableInstrumentId}?routeId=${info}&locale=en`, acc.accNum)) || {}).d || {};
  const q = ((await tl(c, 'GET', `/trade/quotes?routeId=${info}&tradableInstrumentId=${ins.tradableInstrumentId}`, acc.accNum)) || {}).d || {};
  const price = q.ap > 0 && q.bp > 0 ? (Number(q.ap) + Number(q.bp)) / 2 : Number(q.ap || q.bp) || null;
  return { id: ins.tradableInstrumentId, ticker: ins.name, info, trade, price,
    lotSize: Number(det.lotSize) || 1, lotStep: Number(det.lotStep) || 0.01, minLot: Number(det.minLot) || 0.01, maxLot: Number(det.maxLot) || null,
    paused: det.symbolStatus && det.symbolStatus !== 'FULLY_OPEN', closeOnly: det.symbolStatus === 'CLOSE_ONLY' };
}
function tlParseAccount(id) {
  const m = String(id || '').match(/^tl:(demo|live):(\d+):(\d+)$/);
  if (!m) throw new UpscaleError(400, 'bad_account', 'This TradeLocker link is damaged. Remove it and connect again.');
  return { env: m[1], id: m[2], accNum: m[3] };
}

async function handleTradeLocker(env, token, row, accId, action, body) {
  if (action === 'check' || action === 'link') {
    const c = { email: String(body.email || '').trim(), password: String(body.password || ''), server: String(body.server || '').trim(),
      env: body.env === 'live' ? 'live' : 'demo' };
    if (!/^[^@\s]+@[^@\s]+$/.test(c.email) || !c.password || !/^[\w.-]{2,40}$/.test(c.server))
      throw new UpscaleError(400, 'bad_login', 'Fill in the TradeLocker email, password and server.');
    const j = await tl(c, 'GET', '/auth/jwt/all-accounts');
    const accounts = ((j && j.accounts) || []).map(a => {
      const bal = Number(a.accountBalance);
      return { accountId: `tl:${c.env}:${a.id}:${a.accNum}`, status: String(a.status).toUpperCase() === 'ACTIVE' ? 'active' : String(a.status).toLowerCase(),
        apiTrading: true, balance: Number.isFinite(bal) ? bal : null,
        label: `TradeLocker #${a.id}${Number.isFinite(bal) ? ' · $' + bal.toLocaleString('en-US') : ''}${c.env === 'demo' ? ' · Demo' : ''}` };
    });
    if (action === 'check') return json({ accounts });
    const pick = accounts.find(a => a.accountId === body.upscaleAccountId);
    if (!pick) throw new UpscaleError(400, 'bad_account', 'That account is not under this TradeLocker login.');
    await sbPatchAccount(token, accId, {
      upscale_api_key_enc: await encrypt(env, 'tl:' + JSON.stringify(c)),
      upscale_account_id: pick.accountId, upscale_account_label: pick.label
    });
    return json({ ok: true, label: pick.label, accountId: pick.accountId });
  }

  const plain = await decrypt(env, row.upscale_api_key_enc);
  if (!plain.startsWith('tl:')) throw new UpscaleError(400, 'bad_account', 'This account is not linked to TradeLocker.');
  const c = JSON.parse(plain.slice(3));
  const acc = tlParseAccount(row.upscale_account_id);
  const okId = v => /^\d{1,30}$/.test(String(v || ''));

  const state = async () => {
    const d = (((await tl(c, 'GET', `/trade/accounts/${acc.id}/state`, acc.accNum)) || {}).d || {}).accountDetailsData || [];
    return { balance: tlNum(d[0]), consistency: null };
  };

  if (action === 'status') {
    const ids = (Array.isArray(body.orderIds) ? body.orderIds : []).map(String).filter(okId).slice(0, 20);
    if (!ids.length) return json({ states: {} });
    const open = tlRows((((await tl(c, 'GET', `/trade/accounts/${acc.id}/orders`, acc.accNum)) || {}).d || {}).orders, TL_ORDER_COLS);
    const hist = tlRows((((await tl(c, 'GET', `/trade/accounts/${acc.id}/ordersHistory`, acc.accNum)) || {}).d || {}).ordersHistory, TL_ORDER_COLS);
    const positions = tlRows((((await tl(c, 'GET', `/trade/accounts/${acc.id}/positions`, acc.accNum)) || {}).d || {}).positions, TL_POS_COLS);
    let closedRows = null;
    const states = {};
    for (const id of ids) {
      const o = open.find(x => String(x.id) === id) || hist.find(x => String(x.id) === id);
      if (!o) { states[id] = { state: 'Unknown' }; continue; }
      const st = String(o.status || '').toLowerCase();
      if (/cancel|reject|refus|expire/.test(st)) { states[id] = { state: 'Cancelled' }; continue; }
      if (!/fill/.test(st) || !o.positionId) { states[id] = { state: 'Order Placed' }; continue; }
      const entry = tlNum(o.avgPrice) || tlNum(o.price) || tlNum(o.stopPrice);
      const pos = positions.find(p => String(p.id) === String(o.positionId));
      if (pos) {
        const sl = open.find(x => String(x.id) === String(pos.stopLossId));
        const stop = sl ? (tlNum(sl.stopPrice) || tlNum(sl.price)) : null;
        states[id] = { state: 'In Position', entry: tlNum(pos.avgPrice) || entry, stop, atBE: !!(stop && sameLevel(stop, tlNum(pos.avgPrice) || entry)) };
        continue;
      }
      // Sarado: ang order na nagsara ng parehong posisyon.
      const closer = hist.filter(x => String(x.positionId) === String(o.positionId) && String(x.id) !== id && /fill/i.test(x.status || ''))
        .sort((a, b) => Number(b.lastModified || 0) - Number(a.lastModified || 0))[0];
      const exit = closer ? (tlNum(closer.avgPrice) || tlNum(closer.stopPrice) || tlNum(closer.price)) : null;
      // P&L at fee: mula sa ulat ng mga saradong trade kung naroon; kung hindi,
      // kinukuwenta mula sa presyo × lots × lotSize (gross, walang fee).
      if (closedRows === null) {
        try { const r = await tl(c, 'GET', '/trade/reports/close-trades-history', acc.accNum); closedRows = (r && (r.data || (r.d && r.d.data))) || []; }
        catch { closedRows = []; }
      }
      const rep = closedRows.find(r => r && Object.values(r).some(v => String(v) === String(o.positionId)));
      const pick = (r, re) => { if (!r) return null; const k = Object.keys(r).find(k => re.test(k)); return k ? tlNum(r[k]) : null; };
      let pnl = pick(rep, /^(net)?(profit|pnl|pl)$|realized/i);
      const fee = pick(rep, /commission|fee/i);
      if (pnl == null && exit != null && entry != null) {
        let lotSize = 1;
        try { const ins = (TL_INSTRUMENTS.get(acc.id) || { list: [] }).list.find(i => String(i.tradableInstrumentId) === String(o.tradableInstrumentId));
          if (ins) { const info = ((ins.routes || []).find(r => r.type === 'INFO') || {}).id;
            lotSize = Number((((await tl(c, 'GET', `/trade/instruments/${ins.tradableInstrumentId}?routeId=${info}&locale=en`, acc.accNum)) || {}).d || {}).lotSize) || 1; } } catch {}
        pnl = Math.round((exit - entry) * (String(o.side).toLowerCase() === 'buy' ? 1 : -1) * Number(o.filledQty || o.qty) * lotSize * 100) / 100;
      }
      let how = null;
      if (closer) {
        const t = String(closer.type || '').toLowerCase();
        if (t === 'limit') how = 'TP Hit';
        else if (t === 'stop') how = exit != null && entry != null && sameLevel(exit, entry) ? 'BE Hit' : (pnl > 0 ? 'Stop Profit' : 'SL Hit');
      }
      states[id] = { state: 'Closed', how, pnl, entry, exit, fee: fee != null ? Math.abs(fee) : null,
        openedAt: tlIso(o.lastModified) || tlIso(o.createdDate), closedAt: closer ? (tlIso(closer.lastModified) || tlIso(closer.createdDate)) : null };
    }
    return json({ states });
  }

  if (action === 'cancel') {
    const orderId = String(body.orderId || '');
    if (!okId(orderId)) throw new UpscaleError(400, 'bad_order', 'Which order?');
    const open = tlRows((((await tl(c, 'GET', `/trade/accounts/${acc.id}/orders`, acc.accNum)) || {}).d || {}).orders, TL_ORDER_COLS);
    const o = open.find(x => String(x.id) === orderId);
    if (!o || /fill/i.test(o.status || '')) throw new UpscaleError(409, 'not_active',
      'That order is no longer waiting on TradeLocker — it has filled or was already cancelled. If it filled, close the position there.');
    await tl(c, 'DELETE', `/trade/orders/${orderId}`, acc.accNum);
    return json({ ok: true });
  }

  if (action === 'move_be') {
    const id = String(body.orderId || '');
    if (!okId(id)) throw new UpscaleError(400, 'bad_order', 'Which order?');
    const hist = tlRows((((await tl(c, 'GET', `/trade/accounts/${acc.id}/ordersHistory`, acc.accNum)) || {}).d || {}).ordersHistory, TL_ORDER_COLS);
    const o = hist.find(x => String(x.id) === id);
    const positions = tlRows((((await tl(c, 'GET', `/trade/accounts/${acc.id}/positions`, acc.accNum)) || {}).d || {}).positions, TL_POS_COLS);
    const pos = o && positions.find(p => String(p.id) === String(o.positionId));
    if (!pos) throw new UpscaleError(409, 'no_stop', 'No open position for this order — it may not be filled yet, or it is already closed.');
    const entry = tlNum(pos.avgPrice);
    const ins = await tlInstrument(c, acc, body.symbol);
    const long = String(pos.side).toLowerCase() === 'buy';
    if (!(long ? ins.price > entry : ins.price < entry)) throw new UpscaleError(409, 'not_in_profit',
      `Price (${ins.price}) is not past your entry (${entry}) yet — a stop at breakeven would close the trade straight away.`);
    await tl(c, 'PATCH', `/trade/positions/${pos.id}`, acc.accNum, { stopLoss: entry });
    return json({ ok: true, stop: entry });
  }

  const ins = await tlInstrument(c, acc, body.symbol);
  const market = { id: ins.id, asset: baseAssetOf(body.symbol), ticker: ins.ticker, price: ins.price, paused: ins.paused, closeOnly: ins.closeOnly };
  if (action === 'quote') return json({ market, account: await state().catch(() => null) });

  if (action !== 'order') throw new UpscaleError(400, 'bad_request', 'Unknown action.');
  const entry = Number(body.entry), sl = Number(body.sl), tp = body.tp == null || body.tp === '' ? null : Number(body.tp);
  const units = Number(body.quantity);
  if (!(entry > 0) || !(sl > 0) || entry === sl) throw new UpscaleError(400, 'bad_prices', 'Entry and SL are needed, and must differ.');
  if (!(units > 0)) throw new UpscaleError(400, 'bad_qty', 'Quantity must be above zero.');
  const direction = entry > sl ? 'long' : 'short';
  if (tp != null && (!(tp > 0) || (direction === 'long' ? tp <= entry : tp >= entry))) throw new UpscaleError(400, 'bad_tp', 'TP is on the wrong side of Entry.');
  if (ins.paused) throw new UpscaleError(403, 'market_paused', `${ins.ticker} is not open for trading right now.`);
  const type = pickOrderType(direction, entry, ins.price);
  if (!type) throw new UpscaleError(409, 'market_price_stale', 'TradeLocker had no price for this market — try again in a moment.');
  // Units → lots, pababa sa lotStep: hindi lalampas sa risk mo.
  const step = ins.lotStep, lots = Math.floor((units / ins.lotSize) / step + 1e-9) * step;
  const qty = Number(lots.toFixed(6));
  if (qty < ins.minLot) throw new UpscaleError(400, 'bad_qty',
    `That size is ${(units / ins.lotSize).toFixed(4)} lots — below the minimum ${ins.minLot} lot for ${ins.ticker}. Raise the risk amount to send it.`);
  if (ins.maxLot && qty > ins.maxLot) throw new UpscaleError(400, 'bad_qty', `That is ${qty} lots — above the ${ins.maxLot} lot maximum for ${ins.ticker}.`);
  const order = { qty: String(qty), routeId: ins.trade, side: direction === 'long' ? 'buy' : 'sell', validity: 'GTC',
    type: type === 'limit' ? 'limit' : 'stop', tradableInstrumentId: String(ins.id),
    stopLoss: sl, stopLossType: 'absolute' };
  if (type === 'limit') order.price = entry; else order.stopPrice = entry;
  if (tp != null) { order.takeProfit = tp; order.takeProfitType = 'absolute'; }
  const res = await tl(c, 'POST', `/trade/accounts/${acc.id}/orders`, acc.accNum, order);
  const orderId = res && res.d && res.d.orderId;
  if (!orderId) throw new UpscaleError(502, 'tradelocker', 'TradeLocker did not return an order id.');
  return json({ ok: true, orderId: String(orderId), status: 'active', type, direction, price: ins.price, ticker: ins.ticker, lots: qty });
}

async function handleUpscale(request, env, action) {
  if (request.method !== 'POST') return json({ error: 'POST only.' }, 405);
  try {
    if (!env.UPSCALE_ENC_KEY) throw new UpscaleError(500, 'not_configured',
      'Upscale trading is not set up on the server yet — add the UPSCALE_ENC_KEY secret in Cloudflare.');
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (!token || !(await sbUser(token))) throw new UpscaleError(401, 'auth', 'Your session expired — sign in again.');
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') throw new UpscaleError(400, 'bad_request', 'Bad request.');
    const accId = String(body.tradingAccountId ?? '');
    if (!/^[\w-]{1,64}$/.test(accId)) throw new UpscaleError(400, 'bad_request', 'Which account?');

    // Make sure the journal account is the caller's before touching anything.
    const row = await sbAccount(token, accId);

    // TradeLocker (hal. GFT): sariling daan, parehong anyo ng sagot.
    const isTL = (action === 'check' || action === 'link') ? body.broker === 'tradelocker'
      : action !== 'unlink' && String(row.upscale_account_id || '').startsWith('tl:');
    if (isTL) return await handleTradeLocker(env, token, row, accId, action, body);

    if (action === 'check' || action === 'link') {
      const apiKey = String(body.apiKey || '').trim();
      if (!/^usk_[\w-]{8,256}$/.test(apiKey)) throw new UpscaleError(400, 'bad_key', 'That does not look like an Upscale API key (it starts with usk_).');
      const accounts = (await upscale(apiKey, 'GET', '/accounts/with-risk-status') || []).map(summarizeAccount);
      if (action === 'check') return json({ accounts });

      const pick = accounts.find(a => a.accountId === body.upscaleAccountId);
      if (!pick) throw new UpscaleError(400, 'bad_account', 'That Upscale account is not under this key.');
      if (!pick.apiTrading) throw new UpscaleError(400, 'api_trading_not_enabled', UPSCALE_MESSAGES.api_trading_not_enabled);
      await sbPatchAccount(token, accId, {
        upscale_api_key_enc: await encrypt(env, apiKey),
        upscale_account_id: pick.accountId,
        upscale_account_label: pick.label
      });
      return json({ ok: true, label: pick.label, accountId: pick.accountId });
    }

    if (action === 'unlink') {
      await sbPatchAccount(token, accId, { upscale_api_key_enc: null, upscale_account_id: null, upscale_account_label: null });
      return json({ ok: true });
    }

    // quote / order need a linked account.
    if (!row.upscale_api_key_enc || !row.upscale_account_id)
      throw new UpscaleError(400, 'not_linked', `${row.account_name} has no Upscale API key yet.`);
    const key = await decrypt(env, row.upscale_api_key_enc);
    const upId = row.upscale_account_id;

    /* ANG KALAGAYAN NG MGA ORDER NA NILAGAY NATIN.

       Order Placed  → nasa active orders pa (naghihintay ng presyo)
       In Position   → na-execute na, at may bukas pang TP/SL na anak nito
       Closed        → na-execute, at wala nang bukas na anak; ang TP o SL na
                       na-execute ang nagsasabi kung alin ang tumama
       Cancelled     → kinansela (ng tao, ng posisyon, o ng error)
       Unknown       → hindi makita sa huling 100 — iniiwan ng app ang dati. */
    if (action === 'status') {
      const ids = (Array.isArray(body.orderIds) ? body.orderIds : [])
        .map(String).filter(x => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 20);
      if (!ids.length) return json({ states: {} });
      const asset = baseAssetOf(body.symbol) || 'BTC';
      const asArr = x => Array.isArray(x) ? x : ((x && (x.data || x.items)) || []);
      const active = asArr(await upscale(key, 'GET', `/orders/${encodeURIComponent(upId)}/active`));
      const history = asArr(await upscale(key, 'GET',
        `/orders/${encodeURIComponent(upId)}/${encodeURIComponent(asset)}/history?limit=100`));
      const states = {};
      for (const id of ids) {
        if (active.some(o => o.id === id)) { states[id] = { state: 'Order Placed' }; continue; }
        const h = history.find(o => o.id === id);
        if (!h) { states[id] = { state: 'Unknown' }; continue; }
        if (String(h.status).startsWith('canceled')) { states[id] = { state: 'Cancelled' }; continue; }
        if (h.status === 'active') { states[id] = { state: 'Order Placed' }; continue; }
        if (h.status !== 'executed') { states[id] = { state: 'Unknown' }; continue; }
        const entry = entryOf(h);
        const liveStop = active.find(o => isChildOf(o, id) && STOP_TYPES.has(o.type));
        if (active.some(o => isChildOf(o, id))) {
          states[id] = { state: 'In Position', entry,
            stop: liveStop ? fromFp9(liveStop.triggerPrice) : null,
            atBE: !!(liveStop && sameLevel(fromFp9(liveStop.triggerPrice), entry)) };
          continue;
        }
        const closer = history.find(o => isChildOf(o, id) && o.status === 'executed');
        const pnl = closer ? fromFp9(closer.realizedPnl) : null;
        let how = null;
        if (closer) {
          if (closer.type === 'take') how = 'TP Hit';
          else if (STOP_TYPES.has(closer.type)) {
            // Ang stop na may kita at wala sa entry ay isang trailing stop na
            // nag-lock ng kita: "Stop Profit", gaya ng sa Easy Add.
            how = sameLevel(fromFp9(closer.triggerPrice), entry) ? 'BE Hit'
              : (pnl != null && pnl > 0) ? 'Stop Profit' : 'SL Hit';
          }
        }
        // Para sa auto-journal: ang exit at ang oras ng fill at ng pagsara.
        /* Ang fee ay wala sa order — nasa POSITION (ayon sa Upscale API spec:
           PositionResponse.fee = "trading fees charged over the life of the
           position"). Ang close order ay may positionId; ang position ang
           pinagkukunan ng Pnl at Fee, gaya ng "Pnl:" at "Fee:" sa position card
           na idinidikit sa Easy Add. */
        let pos = null;
        const posId = closer && closer.positionId != null ? String(Array.isArray(closer.positionId) ? closer.positionId[0] : closer.positionId) : null;
        if (posId && /^[\w-]{1,80}$/.test(posId)) {
          try { pos = await upscale(key, 'GET', `/positions/${encodeURIComponent(posId)}`); } catch { pos = null; }
          if (pos && (pos.data || pos.item)) pos = pos.data || pos.item;
        }
        const posFee = pos ? fromFp9(pos.fee) : null;
        const posPnl = pos ? fromFp9(pos.pnl) : null;
        /* Ang oras ng pagbukas: ang position, o ang fill ng entry order. HINDI
           ang updatedAt ng order — nag-a-update iyon pagsara ng posisyon, kaya
           dati ay pareho ang Open at Close (11:30 · 11:30). Walang mahanap?
           null, at blangko sa journal, kaysa maling oras. */
        const at = (o, keys) => { for (const k of keys) { const t = o && o[k] != null && o[k] !== '' ? tsOf({ executedAt: o[k] }) : null; if (t) return t; } return null; };
        const closedAt = at(pos, ['closedAt', 'closeTime', 'closedTime']) || (closer ? tsOf(closer) : null);
        let openedAt = at(pos, ['openedAt', 'openTime', 'openedTime', 'createdAt', 'created'])
          || at(h, ['executedAt', 'filledAt', 'executionTime', 'fillTime']);
        if (openedAt && closedAt && openedAt === closedAt) openedAt = null;
        states[id] = { state: 'Closed', how, pnl: posPnl ?? pnl, entry,
          fee: posFee != null && isFinite(posFee) ? Math.abs(posFee) : null,
          funding: pos ? fromFp9(pos.funding) : null,
          exit: closer ? entryOf(closer) : null,
          openedAt, closedAt };
      }
      return json({ states });
    }

    /* MOVE SL TO BE. Ang SL na nakakabit sa posisyon ay isang "stop" order na
       anak ng entry order; inililipat ito sa presyong pinasukan. Hindi ito
       ginagawa kung lampas na ang presyo sa entry sa maling panig — ang stop
       sa entry ay tatamaan agad at isasara ang posisyon. */
    if (action === 'move_be') {
      const id = String(body.orderId || '');
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new UpscaleError(400, 'bad_order', 'Which order?');
      const asset = baseAssetOf(body.symbol) || 'BTC';
      const asArr = x => Array.isArray(x) ? x : ((x && (x.data || x.items)) || []);
      const active = asArr(await upscale(key, 'GET', `/orders/${encodeURIComponent(upId)}/active`));
      const stop = active.find(o => isChildOf(o, id) && STOP_TYPES.has(o.type));
      if (!stop) throw new UpscaleError(409, 'no_stop', 'No open stop loss found for this order — it may not be filled yet, or it is already closed.');
      const history = asArr(await upscale(key, 'GET',
        `/orders/${encodeURIComponent(upId)}/${encodeURIComponent(asset)}/history?limit=100`));
      const h = history.find(o => o.id === id);
      const entry = h ? entryOf(h) : null;
      if (!(entry > 0)) throw new UpscaleError(409, 'no_entry', 'Could not read the fill price from Upscale.');
      if (sameLevel(fromFp9(stop.triggerPrice), entry)) return json({ ok: true, stop: entry, already: true });
      const market = await findMarket(key, upId, asset);
      const dir = h.direction || stop.direction;
      const ahead = dir === 'long' ? market.price > entry : market.price < entry;
      if (!ahead) throw new UpscaleError(409, 'not_in_profit',
        `Price (${market.price}) is not past your entry (${entry}) yet — a stop at breakeven would close the trade straight away.`);
      const res = await upscale(key, 'PATCH', `/orders/${encodeURIComponent(stop.id)}`, { triggerPrice: toFp9(entry) });
      return json({ ok: true, stop: entry, stopOrderId: res && res.id });
    }

    if (action === 'cancel') {
      const orderId = String(body.orderId || '');
      if (!/^[0-9a-f-]{36}$/i.test(orderId)) throw new UpscaleError(400, 'bad_order', 'Which order?');
      // Make sure the order belongs to this account before cancelling it.
      const active = await upscale(key, 'GET', `/orders/${encodeURIComponent(upId)}/active`) || [];
      const list = Array.isArray(active) ? active : (active.items || active.data || []);
      if (!list.some(o => o && o.id === orderId)) {
        throw new UpscaleError(409, 'not_active',
          'That order is no longer waiting on Upscale — it has filled or was already cancelled. Check the terminal; if it filled, close the position there.');
      }
      await upscale(key, 'DELETE', `/orders/${encodeURIComponent(orderId)}`);
      return json({ ok: true });
    }

    const market = await findMarket(key, upId, body.symbol);

    if (action === 'quote') {
      const all = (await upscale(key, 'GET', '/accounts/with-risk-status') || []).map(summarizeAccount);
      const acct = all.find(a => a.accountId === upId) || null;
      return json({ market, account: acct });
    }

    // ---- order ----
    const entry = Number(body.entry), sl = Number(body.sl), tp = body.tp == null || body.tp === '' ? null : Number(body.tp);
    const qty = Number(body.quantity), lev = Math.round(Number(body.leverage));
    if (!(entry > 0) || !(sl > 0) || entry === sl) throw new UpscaleError(400, 'bad_prices', 'Entry and SL are needed, and must differ.');
    if (!(qty > 0)) throw new UpscaleError(400, 'bad_qty', 'Quantity must be above zero.');
    if (!(lev >= 1 && lev <= 200)) throw new UpscaleError(400, 'bad_lev', 'Leverage is missing.');
    const direction = entry > sl ? 'long' : 'short';
    if (tp != null && (!(tp > 0) || (direction === 'long' ? tp <= entry : tp >= entry)))
      throw new UpscaleError(400, 'bad_tp', 'TP is on the wrong side of Entry.');
    if (market.paused) throw new UpscaleError(403, 'market_paused', UPSCALE_MESSAGES.market_paused);
    if (market.closeOnly) throw new UpscaleError(403, 'market_close_only', UPSCALE_MESSAGES.market_close_only);
    const type = pickOrderType(direction, entry, market.price);
    if (!type) throw new UpscaleError(409, 'market_price_stale', UPSCALE_MESSAGES.market_price_stale);

    // Sized by quantity (sizeMode base), so the loss at SL is exactly the
    // risk amount. `amount` is the RESERVE taken from the free balance, and per
    // Upscale's docs it must cover "margin, fee, spread and buffer" — not the
    // margin alone. Sending the bare margin got a stop_market cancelled with
    // "reserved amount was insufficient for execution due to an increase in
    // slippage": it fills past the trigger and needs a little more than that.
    // So: margin with room for price to slip, plus fees and spread on the
    // notional, kept inside the account's free balance.
    const notional = qty * entry;
    const margin = notional / lev;
    const SLIP = type === 'limit' ? 0.005 : 0.02;   // a stop fills past its trigger; a limit does not
    const FEES = 0.003;                              // fee + spread, both legs, on the notional
    let reserve = margin * (1 + SLIP) + notional * FEES;
    try {
      const all = (await upscale(key, 'GET', '/accounts/with-risk-status') || []).map(summarizeAccount);
      const acct = all.find(a => a.accountId === upId);
      const free = acct && Number(acct.balance);
      if (free > 0 && reserve > free * 0.99) {
        // Not enough room for the full buffer: reserve what there is, as long
        // as it still covers the margin and the fees.
        if (free * 0.99 < margin + notional * FEES) throw new UpscaleError(400, 'insufficient_balance', UPSCALE_MESSAGES.insufficient_balance);
        reserve = free * 0.99;
      }
    } catch (e) { if (e instanceof UpscaleError) throw e; /* balance unknown: keep the buffer */ }
    const order = {
      accountId: upId, marketId: market.id, type, direction,
      sizeMode: 'base', baseSize: toFp9(qty),
      amount: toFp9(reserve), leverage: toFp9(lev),
      triggerPrice: toFp9(entry), stopTriggerPrice: toFp9(sl)
    };
    if (tp != null) order.takeTriggerPrice = toFp9(tp);
    const idem = /^[\w-]{8,80}$/.test(String(body.idempotencyKey || '')) ? body.idempotencyKey : crypto.randomUUID();
    const res = await upscale(key, 'POST', '/orders', order, idem);
    if (res && res.status === 'canceled_by_error') {
      throw new UpscaleError(400, 'canceled_by_error',
        `Upscale cancelled the order: ${(res.errorCode || []).join(', ') || res.reason || 'unknown reason'}.`);
    }
    return json({ ok: true, orderId: res && res.id, status: res && res.status, type, direction,
      price: market.price, ticker: market.ticker });
  } catch (e) {
    if (e instanceof UpscaleError) return json({ error: e.message, code: e.code }, e.status >= 400 && e.status < 600 ? e.status : 500);
    console.error('upscale handler failed', e && e.message);
    return json({ error: 'Something went wrong talking to Upscale.' }, 502);
  }
}

async function handleTranscribe(request, env) {
  // Open /api/transcribe in a browser to see whether this Worker can actually
  // see the key. "I set the secret but it still says not configured" is almost
  // always a name that doesn't match, or a secret added to a different Worker
  // than the one serving the site — and neither is visible from the outside.
  // Binding NAMES only; no value, no length, nothing derived from the key.
  if (request.method === 'GET') {
    return json({
      configured: Boolean(env.GROQ_API_KEY),
      expecting: 'GROQ_API_KEY',
      bindings: Object.keys(env).sort()
    });
  }
  if (request.method !== 'POST') return json({ error: 'POST only.' }, 405);
  if (!env.GROQ_API_KEY) {
    return json({ error: 'Transcription is not set up on the server yet.' }, 500);
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return json({ error: 'Could not read the recording.' }, 400);
  }

  const audio = form.get('audio');
  if (!audio || typeof audio === 'string') return json({ error: 'No audio was sent.' }, 400);
  if (audio.size === 0) return json({ error: 'The recording was empty.' }, 400);
  if (audio.size > MAX_BYTES) return json({ error: 'That recording is too long.' }, 413);

  // Only the two values the page can send. Anything else is ignored rather
  // than passed through to the upstream API.
  const language = form.get('language') === 'en' ? 'en' : 'tl';

  const upstream = new FormData();
  upstream.append('file', audio, audio.name || 'note.webm');
  upstream.append('model', MODEL);
  upstream.append('language', language);
  upstream.append('response_format', 'json');

  let res;
  try {
    res = await fetch(GROQ_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.GROQ_API_KEY}` },
      body: upstream
    });
  } catch {
    return json({ error: 'Could not reach the transcription service.' }, 502);
  }

  // Out of quota. Worth naming plainly and with a time, because "failed (429)"
  // reads like a bug when it is simply the free tier doing what it says.
  if (res.status === 429) {
    const header = res.headers.get('retry-after');
    const secs = header ? Math.ceil(Number(header)) : NaN;
    return json({
      error: Number.isFinite(secs) && secs > 0
        ? `Free-tier limit reached — try again in about ${humanWait(secs)}.`
        : 'Free-tier limit reached — try again in a little while.',
      retryAfter: Number.isFinite(secs) ? secs : null
    }, 429);
  }

  if (res.status === 401 || res.status === 403) {
    console.error('groq rejected the API key', res.status);
    return json({ error: 'The transcription key was rejected — check GROQ_API_KEY.' }, 502);
  }

  if (!res.ok) {
    // The upstream body can carry request ids and account detail. Log it,
    // don't hand it to the browser.
    const detail = await res.text().catch(() => '');
    console.error('groq transcription failed', res.status, detail);
    return json({ error: `Transcription failed (${res.status}).` }, 502);
  }

  const data = await res.json().catch(() => null);
  const text = data && typeof data.text === 'string' ? data.text.trim() : '';
  return json({ text });
}

// "about 40 seconds" / "about 6 minutes" / "about 2 hours" — enough to tell a
// per-minute limit apart from a daily one, which is the only decision the
// number actually informs.
function humanWait(seconds) {
  if (seconds < 90) return `${seconds} second${seconds === 1 ? '' : 's'}`;
  const mins = Math.round(seconds / 60);
  if (mins < 90) return `${mins} minute${mins === 1 ? '' : 's'}`;
  const hours = Math.round(seconds / 3600);
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      // A transcript is one-off and personal; nothing should cache it.
      'Cache-Control': 'no-store'
    }
  });
}


/* ======================== PHONE PUSH ========================
   Ang notification na dumarating sa phone kahit sarado ang Tanaydana.

   Ang bawat device na nag-on ay may hilera sa push_subscriptions (isinulat
   ng browser mismo, may RLS). Bawat minuto, binabasa ng cron na ito ang lahat
   gamit ang SUPABASE_SERVICE_ROLE_KEY at ipinapadala ang takdang oras na:
     - market na naka-🔔: 30 minuto bago bumukas, at pagsara
     - High impact news: 15 minuto bago
     - Daily Plan sa umaga at review sa gabi, kapag hindi pa nagagawa
   Ang mensahe ay naka-encrypt para sa device lang (RFC 8291) at pirmado ng
   VAPID key (RFC 8292). Ang device na wala na (404/410) ay binubura.

   Cloudflare → Workers → ppp-crypto-journal → Settings → Variables and Secrets:
     SUPABASE_SERVICE_ROLE_KEY   (Supabase → Project Settings → API → service_role)
     VAPID_PRIVATE_KEY           (ang JWK na ibinigay kasama ng feature na ito)
   Ang public key ay nasa VAPID_PUBLIC sa ibaba at sa dashboard.js — pampubliko
   ito ayon sa disenyo. */
const VAPID_PUBLIC = 'BIM-dsB8ahQUIqnmz8PMvOrVh1_MgeGiKCkc4TVnD74PlJc11ZmVJXfQtPcIQvs_SHGmKDSlDP8Cdq9cBfA7ruk';
const VAPID_SUBJECT = 'mailto:support@tanaydana.com';

// Kapareho ng MARKET_HOURS sa dashboard.js (oras sa sariling orasan ng market).
const PUSH_MARKETS = {
  sydney:  { name: 'Sydney',              tz: 'Australia/Sydney', from: 7,   dur: 9,   days: [1, 2, 3, 4, 5] },
  tokyo:   { name: 'Tokyo · Asia',        tz: 'Asia/Tokyo',       from: 9,   dur: 9,   days: [1, 2, 3, 4, 5] },
  london:  { name: 'London',              tz: 'Europe/London',    from: 8,   dur: 9,   days: [1, 2, 3, 4, 5] },
  newyork: { name: 'New York',            tz: 'America/New_York', from: 8,   dur: 9,   days: [1, 2, 3, 4, 5] },
  overlap: { name: 'London + NY Overlap', overlap: ['london', 'newyork'] },
  nyse:    { name: 'US stock market',     tz: 'America/New_York', from: 9.5, dur: 6.5, days: [1, 2, 3, 4, 5] },
  gold:    { name: 'Gold (XAU/USD)',      tz: 'America/New_York', from: 18,  dur: 23,  days: [0, 1, 2, 3, 4] }
};
const _WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function _pzOffset(tz, at) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  }).formatToParts(at).map(x => [x.type, x.value]));
  const asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute);
  return Math.round((asUTC - Math.floor(at.getTime() / 60000) * 60000) / 60000) / 60;
}
function _pzLocalToUtc(tz, y, mo, d, hours) {
  const guess = Date.UTC(y, mo, d) + hours * 3600000;
  const off = _pzOffset(tz, new Date(guess));
  let t = guess - off * 3600000;
  const off2 = _pzOffset(tz, new Date(t));
  if (off2 !== off) t = guess - off2 * 3600000;
  return t;
}
function pushMarketIntervals(id, fromMs, toMs) {
  const m = PUSH_MARKETS[id];
  if (!m) return [];
  if (m.overlap) {
    const a = pushMarketIntervals(m.overlap[0], fromMs, toMs), b = pushMarketIntervals(m.overlap[1], fromMs, toMs);
    const out = [];
    a.forEach(x => b.forEach(y => { const s = Math.max(x[0], y[0]), e = Math.min(x[1], y[1]); if (e > s) out.push([s, e]); }));
    return out;
  }
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: m.tz, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' });
  const seen = new Set(), out = [];
  for (let t = fromMs - 2 * 86400000; t < toMs + 86400000; t += 86400000) {
    const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map(x => [x.type, x.value]));
    const key = `${p.year}-${p.month}-${p.day}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!m.days.includes(_WD[p.weekday])) continue;
    const s = _pzLocalToUtc(m.tz, +p.year, +p.month - 1, +p.day, m.from), e = s + m.dur * 3600000;
    if (e > fromMs && s < toMs) out.push([s, e]);
  }
  return out.sort((x, y) => x[0] - y[0]);
}
const _pzTime = (ms, tz) => new Date(ms).toLocaleTimeString('en-US', { timeZone: tz || 'Asia/Dubai', hour: 'numeric', minute: '2-digit' });

// Ano ang dapat ipadala sa minutong ito [minute, minute + 60s) para sa isang device.
function pushMarketMessages(prefs, minute) {
  if (prefs.market === false) return [];
  const tz = prefs.tz || 'Asia/Dubai';
  const out = [];
  (prefs.markets || []).forEach(id => {
    const m = PUSH_MARKETS[id];
    if (!m) return;
    pushMarketIntervals(id, minute - 86400000, minute + 86400000).forEach(([s, e]) => {
      const pre = s - 30 * 60000;
      if (pre >= minute && pre < minute + 60000)
        out.push({ title: `${m.name} opens in 30 min`, body: `At ${_pzTime(s, tz)} your time.`, tag: `mh-${id}-pre`, url: `dashboard.html#open=mh-${id}:pre` });
      if (e >= minute && e < minute + 60000)
        out.push({ title: id === 'gold' ? 'Gold: daily break / close' : `${m.name} is now closed`, body: `Closed at ${_pzTime(e, tz)} your time.`, tag: `mh-${id}-close`, url: `dashboard.html#open=mh-${id}:close` });
    });
  });
  return out;
}
function pushNewsMessages(prefs, events, minute) {
  if (prefs.news === false) return [];
  const tz = prefs.tz || 'Asia/Dubai';
  return events.filter(e => {
    if (String(e.impact || '').toLowerCase() !== 'high') return false;
    const pre = new Date(e.event_date).getTime() - 15 * 60000;
    return pre >= minute && pre < minute + 60000;
  }).map(e => {
    const t = new Date(e.event_date).getTime();
    const bits = [`At ${_pzTime(t, tz)} your time`, e.forecast != null && e.forecast !== '' ? `Forecast ${e.forecast}` : '', e.previous != null && e.previous !== '' ? `Previous ${e.previous}` : ''].filter(Boolean);
    return { title: `${e.country ? e.country + ' ' : ''}${e.title} in 15 min`, body: bits.join(' · '), tag: `econ-${t}`, url: `dashboard.html#open=econ-${t}:pre` };
  });
}
// Ang lokal na oras na "HH:MM" at petsa ng device sa sarili nitong timezone.
function _pzLocalClock(minute, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  }).formatToParts(new Date(minute)).map(x => [x.type, x.value]));
  return { hm: `${String(+p.hour % 24).padStart(2, '0')}:${p.minute}`, date: `${p.year}-${p.month}-${p.day}` };
}

/* ANG RESULTA NG NEWS SA TELEGRAM (2026-11-25). Pagkalabas ng Actual ng isang
   US High impact news, isang message sa BTC Signal Alert group: Actual /
   Forecast / Previous, Bull / Bear / Neutral bawat isa, ang overall, at kung
   bakit. Parehong rules ng "How the market may react" (ECON_REACTION sa
   dashboard.js): kapag binago ang isa, baguhin din ang isa. Ang sabay na news
   (hal. Core PCE + GDP sa 8:30 ET) ay iisang message, ipinapadala kapag
   kumpleto na ang lahat ng Actual, o 5 minuto matapos ang release kahit kulang
   pa. Hindi na inuulit: ang news_results_sent (supabase_news_results_sent.sql)
   ang tanda. Cloudflare secrets: TELEGRAM_BOT_TOKEN at TELEGRAM_NEWS_CHAT_ID;
   kapag wala, walang ipinapadala. */
const NEWS_REACTION = [
  { keys: ['unemployment rate', 'jobless claims', 'unemployment claims', 'initial claims', 'continuing claims'],
    up: { why: 'Weaker labor market', fx: 'gives the Fed room to ease', bull: true }, down: { why: 'Stronger labor market', fx: 'keeps the Fed hawkish', bull: false } },
  { keys: ['inflation rate', 'core inflation', 'pce', 'cpi', 'ppi', 'producer price', 'average hourly earnings', 'wage', 'inflation expectations', 'employment cost', 'prices paid', 'gdp price index', 'deflator'],
    up: { why: 'Hotter inflation', fx: 'Fed more likely to hike or keep rates high', bull: false }, down: { why: 'Cooler inflation', fx: 'less pressure on the Fed to hike', bull: true } },
  { keys: ['non farm', 'nonfarm', 'non-farm', 'payrolls', 'employment change', 'adp', 'jolts', 'job openings'],
    up: { why: 'Stronger jobs', fx: 'keeps the Fed hawkish', bull: false }, down: { why: 'Weaker jobs', fx: 'gives the Fed room to ease', bull: true } },
  { keys: ['interest rate decision', 'rate decision', 'fed funds', 'interest rate'],
    up: { why: 'Higher rate', fx: 'tighter policy', bull: false }, down: { why: 'Lower rate', fx: 'looser policy', bull: true } },
  { keys: ['fomc', 'press conference', ' speaks', 'speech', 'testifies', 'testimony'], talk: true },
  { keys: ['gdp', 'retail sales', 'pmi', 'ism', 'consumer confidence', 'consumer sentiment', 'durable goods', 'housing starts', 'building permits', 'home sales', 'industrial production', 'personal spending', 'personal income'],
    up: { why: 'Stronger economy', fx: 'keeps the Fed hawkish', bull: false }, down: { why: 'Weaker economy', fx: 'gives the Fed room to ease', bull: true } }
];
// Ang mga pinakamabigat sa Fed: doble ang bilang nila sa overall.
// TradingView calls the Fed decision just "Interest Rate".
const NEWS_KEY_EVENTS = ['core pce', 'core inflation', 'core cpi', 'non farm', 'nonfarm', 'non-farm', 'payrolls', 'interest rate', 'fed funds'];
const NEWS_FULL_WAIT_MIN = 5, NEWS_GIVE_UP_MIN = 30;

const _newsTitle = e => ' ' + String(e.title || '').toLowerCase();
const _newsRule = e => NEWS_REACTION.find(x => x.keys.some(k => _newsTitle(e).includes(k))) || null;
function _newsNum(v) {
  const m = String(v == null ? '' : v).replace(/,/g, '').match(/(-?\d+(?:\.\d+)?)\s*([KMBT])?/i);
  if (!m) return null;
  return parseFloat(m[1]) * ({ K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[(m[2] || '').toUpperCase()] || 1);
}
const _hasVal = v => v != null && v !== '';
const _esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Ang Bull / Bear / Neutral ng isang news na may Actual na. null kapag wala.
function newsVerdict(e) {
  const r = _newsRule(e);
  const an = _newsNum(e.actual), fn = _newsNum(e.forecast);
  if (!r || r.talk || an == null || fn == null) return null;
  const weight = NEWS_KEY_EVENTS.some(k => _newsTitle(e).includes(k)) ? 2 : 1;
  const d = an - fn;
  if (Math.abs(d) < 1e-9) return { dir: 'mid', weight, text: 'In line with the forecast. Usually a small move.' };
  const s = d > 0 ? r.up : r.down;
  return { dir: s.bull ? 'up' : 'down', weight, text: `${s.why} than expected: ${s.bull ? 'weaker' : 'stronger'} USD, ${s.fx}.` };
}

function newsResultMessage(group, t) {
  const fmt = (e, v) => _hasVal(v) ? `${v}${e.scale || ''}${e.unit || ''}` : '—';
  const icon = { up: '🟢 Bull', down: '🔴 Bear', mid: '⚪ Neutral' };
  let score = 0, allMid = true;
  const blocks = [], missing = [];
  for (const e of group) {
    const v = newsVerdict(e);
    const star = NEWS_KEY_EVENTS.some(k => _newsTitle(e).includes(k)) ? ' ⭐' : '';
    if (!_hasVal(e.actual)) { if (_newsRule(e) && !_newsRule(e).talk) missing.push(e.title); continue; }
    blocks.push(`<b>${_esc(e.title)}</b>${star}\nActual <b>${_esc(fmt(e, e.actual))}</b> · Forecast ${_esc(fmt(e, e.forecast))} · Previous ${_esc(fmt(e, e.previous))}`
      + (v ? `\n${icon[v.dir]}: ${_esc(v.text)}` : ''));
    if (v) { score += v.dir === 'up' ? v.weight : v.dir === 'down' ? -v.weight : 0; if (v.dir !== 'mid') allMid = false; }
  }
  const overall = score > 0 ? '🟢 <b>BULLISH</b>' : score < 0 ? '🔴 <b>BEARISH</b>' : allMid ? '⚪ <b>NEUTRAL</b> (in line)' : '⚪ <b>MIXED</b>';
  const lines = [`📰 <b>US News Result</b> · ${_pzTime(t, 'Asia/Dubai')} UAE`, `Overall: ${overall}`, '', blocks.join('\n\n')];
  if (missing.length) lines.push('', `Not out yet: ${_esc(missing.join(', '))}`);
  if (group.some(e => NEWS_KEY_EVENTS.some(k => _newsTitle(e).includes(k)))) lines.push('', '⭐ Key release for the Fed: it counts double in the overall.');
  lines.push('⚡ Expect fast spikes in the first 5–15 minutes. Wait for the candle to close before entering.', '<i>Typical reaction, not a guarantee.</i>');
  return lines.join('\n');
}

// Diretso sa TradingView, walang cache: ang Actual ay lumalabas ilang segundo
// matapos ang release, at ang /api/economic-events ay naka-cache nang isang oras.
async function fetchCalendarFresh(from, to) {
  const res = await fetch(`${CALENDAR_URL}?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}&countries=US`, {
    headers: { Origin: 'https://www.tradingview.com', 'User-Agent': 'Mozilla/5.0' }
  });
  if (!res.ok) return null;
  return ((await res.json()).result || []).map(e => ({
    title: (e.title || '').trim(), country: e.country || null, event_date: e.date, impact: CALENDAR_IMPACT[String(e.importance)] || null,
    actual: e.actual ?? null, forecast: e.forecast ?? null, previous: e.previous ?? null, unit: e.unit || '', scale: e.scale || ''
  }));
}

async function runNewsResultCron(env, scheduledTime) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_NEWS_CHAT_ID || !env.SUPABASE_SERVICE_ROLE_KEY) return;
  const minute = Math.floor((scheduledTime || Date.now()) / 60000) * 60000;
  const isUsHigh = e => e.country === 'US' && e.impact === 'High';
  let events = [];
  try { const r = await handleEconomicEvents(new Request('https://local/api/economic-events')); events = r.ok ? ((await r.json()).events || []) : []; }
  catch { return; }
  // Ang mga release na kalalabas lang (hanggang 30 minuto ang nakalipas).
  const due = [...new Set(events.filter(isUsHigh).map(e => Date.parse(e.event_date)))]
    .filter(t => t <= minute && minute - t <= NEWS_GIVE_UP_MIN * 60000);
  if (!due.length) return;
  const fresh = await fetchCalendarFresh(new Date(Math.min(...due) - 60000), new Date(Math.max(...due) + 60000));
  if (!fresh) return;

  const sb = (path, init = {}) => fetch(`${SB_URL}/rest/v1/${path}`, {
    ...init, headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json', ...(init.headers || {}) }
  });
  for (const t of due) {
    const group = fresh.filter(e => isUsHigh(e) && Date.parse(e.event_date) === t);
    const expected = group.filter(e => _newsRule(e) && !_newsRule(e).talk);
    if (!expected.length || !expected.some(e => _hasVal(e.actual))) continue;
    if (!expected.every(e => _hasVal(e.actual)) && minute - t < NEWS_FULL_WAIT_MIN * 60000) continue;

    // Angkinin muna ang release bago magpadala: kung may nauna nang cron, walang
    // maibabalik na row at hindi na uulitin.
    const key = `US|${new Date(t).toISOString()}`;
    const claim = await sb('news_results_sent?on_conflict=key', {
      method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=representation' }, body: JSON.stringify([{ key }])
    });
    if (!claim.ok || !(await claim.json()).length) continue;

    const tg = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: env.TELEGRAM_NEWS_CHAT_ID, text: newsResultMessage(group, t), parse_mode: 'HTML', disable_web_page_preview: true })
    });
    if (!tg.ok) {
      console.error('news result telegram', tg.status, await tg.text());
      // Bitawan para subukan ulit sa susunod na minuto.
      await sb(`news_results_sent?key=eq.${encodeURIComponent(key)}`, { method: 'DELETE' });
    }
  }
}

async function runPushCron(env, scheduledTime) {
  if (!env.SUPABASE_SERVICE_ROLE_KEY || !env.VAPID_PRIVATE_KEY) return;
  const minute = Math.floor((scheduledTime || Date.now()) / 60000) * 60000;
  const sb = (path, init = {}) => fetch(`${SB_URL}/rest/v1/${path}`, {
    ...init, headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json', ...(init.headers || {}) }
  });
  const res = await sb('push_subscriptions?select=*');
  if (!res.ok) return;
  const subs = await res.json();
  if (!subs.length) return;

  let events = null;
  const getEvents = async () => {
    if (events) return events;
    try { const r = await handleEconomicEvents(new Request('https://local/api/economic-events')); events = r.ok ? ((await r.json()).events || []) : []; }
    catch { events = []; }
    return events;
  };

  // Bagong Trade Alerts sa nakaraang minuto (isinusulat ng BTC bot sa
  // signal_alerts). Isang beses kinukuha para sa lahat ng device.
  let alertMsgs = null;
  const getAlertMsgs = async () => {
    if (alertMsgs) return alertMsgs;
    alertMsgs = [];
    try {
      const from = new Date(minute - 60000).toISOString(), to = new Date(minute).toISOString();
      const r = await sb(`signal_alerts?select=id,symbol,setup,message,alert_at&alert_at=gte.${from}&alert_at=lt.${to}&order=alert_at.asc`);
      const rows = r.ok ? await r.json() : [];
      if (rows.length > 2) {
        alertMsgs = [{ title: `${rows.length} new trade alerts`, body: rows.slice(-3).map(a => a.setup || a.symbol).filter(Boolean).join(' · '), tag: 'alerts', url: 'dashboard.html#view=alerts' }];
      } else {
        alertMsgs = rows.map(a => ({
          title: `Trade alert: ${a.setup || a.symbol || 'signal'}`,
          body: (String(a.message || '').split('\n').find(Boolean) || '').slice(0, 140),
          tag: `alert-${a.id}`, url: `dashboard.html#open=alerts:${a.id}`
        }));
      }
    } catch { alertMsgs = []; }
    return alertMsgs;
  };

  /* BANTAY SA BTC BOT. Ang bot ay nag-a-update ng trading_signals.heartbeat_at
     bawat takbo (ilang minuto). Kapag 2 oras nang walang bago — natulog o
     nag-battery ang laptop, o nag-crash — sasabihan ang admin (siya ang may-ari
     ng bot), at muli sa 8 oras. Hindi sa 12AM–7AM UAE; kung offline pa rin
     pagsapit ng 7:00, doon ipinapadala. */
  let botMsgs = [], admins = new Set();
  try {
    const r = await sb('trading_signals?symbol=eq.XAU&select=heartbeat_at');
    const hb = r.ok ? ((await r.json())[0] || {}).heartbeat_at : null;
    if (hb) {
      const age = Math.floor((minute - Date.parse(hb)) / 60000);
      const hm = _pzLocalClock(minute, 'Asia/Dubai').hm, quiet = hm < '07:00';
      /* Isang 5-minutong bintana, hindi isang eksaktong minuto: kapag nalaktawan
         o nahuli ang cron sa minutong iyon (nangyari: 9 AM huminto ang bot, walang
         dumating sa 11 AM), wala nang alert. Ang mga sumunod sa bintana ay may
         parehong tag, kaya pinapalitan lang nang tahimik ang nauna sa telepono. */
      const inWin = (a, at) => a >= at && a < at + 5;
      const due = (!quiet && (inWin(age, 120) || inWin(age, 480))) || (hm >= '07:00' && hm < '07:05' && age >= 120);
      if (due) {
        const h = Math.floor(age / 60);
        botMsgs = [{ title: 'Gold Bot is offline', body: `No update from the bot for ${h} hour${h === 1 ? '' : 's'}. Check the office laptop: plugged in, awake, and the XAU Bot v2 task running.`, tag: `bot-offline-${age >= 480 ? 8 : 2}`, url: 'dashboard.html#view=alerts' }];
        const a = await sb('user_access?role=eq.admin&select=user_id');
        if (a.ok) (await a.json()).forEach(x => admins.add(x.user_id));
      }
    }
  } catch { botMsgs = []; }

  const sends = [];
  for (const s of subs) {
    const prefs = s.prefs || {};
    const msgs = pushMarketMessages(prefs, minute);
    if (botMsgs.length && admins.has(s.user_id)) msgs.push(...botMsgs);
    if (prefs.alerts !== false) msgs.push(...await getAlertMsgs());
    if (prefs.news !== false) msgs.push(...pushNewsMessages(prefs, await getEvents(), minute));
    if (prefs.reminders !== false) {
      const tz = prefs.tz || 'Asia/Dubai';
      const clock = _pzLocalClock(minute, tz);
      const wantMorning = prefs.plan !== false && clock.hm === (prefs.morning || '08:00');
      const wantEvening = prefs.review !== false && clock.hm === (prefs.evening || '21:00');
      if (wantMorning || wantEvening) {
        const r = await sb(`daily_plans?user_id=eq.${s.user_id}&plan_date=eq.${clock.date}&select=bias,max_trades,psych,followed,went_well,improve`);
        const plan = r.ok ? (await r.json())[0] : null;
        const planned = plan && (plan.bias || plan.max_trades != null || (plan.psych && Object.keys(plan.psych).length));
        const reviewed = plan && (plan.followed || plan.went_well || plan.improve);
        if (wantMorning && !planned) msgs.push({ title: 'Plan your day', body: 'Bias, max trades and a quick mindset check before your first trade.', tag: 'rm-plan', url: 'dashboard.html#open=plan' });
        if (wantEvening && planned && !reviewed) msgs.push({ title: 'Review your day', body: 'Did you follow the plan? Two minutes now saves the lesson.', tag: 'rm-review', url: 'dashboard.html#open=review' });
      }
    }
    msgs.forEach(m => sends.push(sendWebPush(s, m, env).then(async r => {
      if (r.status === 404 || r.status === 410) await sb(`push_subscriptions?id=eq.${s.id}`, { method: 'DELETE' });
    }).catch(e => console.error('push send', e))));
  }
  await Promise.all(sends);
}

// Pagsubok mula sa Configuration: ipinapadala sa lahat ng device ng NAKA-LOGIN na user.
async function handlePushTest(request, env) {
  if (request.method !== 'POST') return json({ error: 'POST only.' }, 405);
  if (!env.SUPABASE_SERVICE_ROLE_KEY || !env.VAPID_PRIVATE_KEY) return json({ error: 'not_configured' }, 503);
  const auth = request.headers.get('Authorization') || '';
  const who = await fetch(`${SB_URL}/auth/v1/user`, { headers: { apikey: SB_ANON, Authorization: auth } });
  if (!who.ok) return json({ error: 'Not signed in.' }, 401);
  const user = await who.json();
  const res = await fetch(`${SB_URL}/rest/v1/push_subscriptions?user_id=eq.${user.id}&select=*`, {
    headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` }
  });
  if (!res.ok) return json({ error: 'Could not read devices.' }, 502);
  const subs = await res.json();
  const results = await Promise.all(subs.map(s => sendWebPush(s, {
    title: 'Tanaydana test', body: 'Phone notifications work on this device.', tag: 'test', url: 'dashboard.html#view=hours'
  }, env).then(r => r.status).catch(() => 0)));
  return json({ devices: subs.length, sent: results.filter(s => s >= 200 && s < 300).length, statuses: results });
}

/* ---- Web Push: VAPID (RFC 8292) + aes128gcm (RFC 8291), WebCrypto lang ---- */
const _b64uDec = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const _b64uEnc = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const _cat = (...arrs) => { const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0)); let o = 0; arrs.forEach(a => { out.set(a, o); o += a.length; }); return out; };
const _utf8 = s => new TextEncoder().encode(s);

async function _hkdf(salt, ikm, info, len) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, len * 8));
}
async function vapidJwt(audience, privateJwk) {
  const header = _b64uEnc(_utf8(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = _b64uEnc(_utf8(JSON.stringify({ aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: VAPID_SUBJECT })));
  const key = await crypto.subtle.importKey('jwk', privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, _utf8(`${header}.${claims}`));
  return `${header}.${claims}.${_b64uEnc(sig)}`;
}
async function encryptPushPayload(p256dh, authSecret, plaintext) {
  const uaPublic = _b64uDec(p256dh), auth = _b64uDec(authSecret);
  const as = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const ikm = await _hkdf(auth, shared, _cat(_utf8('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await _hkdf(salt, ikm, _utf8('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await _hkdf(salt, ikm, _utf8('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, _cat(plaintext, new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]);   // 4096
  return _cat(salt, rs, new Uint8Array([asPublic.length]), asPublic, ct);
}
async function sendWebPush(sub, message, env) {
  const jwk = typeof env.VAPID_PRIVATE_KEY === 'string' ? JSON.parse(env.VAPID_PRIVATE_KEY) : env.VAPID_PRIVATE_KEY;
  const jwt = await vapidJwt(new URL(sub.endpoint).origin, jwk);
  const body = await encryptPushPayload(sub.p256dh, sub.auth, _utf8(JSON.stringify(message)));
  return fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: `vapid t=${jwt}, k=${VAPID_PUBLIC}`,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '3600',
      Urgency: 'high'
    },
    body
  });
}
