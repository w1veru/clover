const express = require('express');
const path = require('path');
const fs = require('fs');
const { Readable } = require('stream');
const YT = require('youtubei.js');
const { fetch: ufetch, ProxyAgent, Socks5ProxyAgent } = require('undici');
const { getPoToken, reset: resetPoToken } = require('./potoken');

// --- env / proxy -----------------------------------------------------------
try { process.loadEnvFile(path.join(__dirname, '.env')); } catch {}

const PROXY_URL = process.env.PROXY_URL || '';

let dispatcher = null;
if (PROXY_URL) {
  try {
    dispatcher = PROXY_URL.startsWith('socks')
      ? new Socks5ProxyAgent(PROXY_URL)
      : new ProxyAgent(PROXY_URL);
    console.log(`[proxy] using ${PROXY_URL}`);
  } catch (e) {
    console.error('[proxy] invalid PROXY_URL:', e.message);
  }
}

// fetch с учётом прокси. youtubei.js передаёт Request-объект —
// undici не принимает чужие Request, поэтому нормализуем в url+init.
const netFetch = dispatcher
  ? (input, init = {}) => {
      if (typeof input === 'string' || input instanceof URL) {
        return ufetch(String(input), { ...init, dispatcher });
      }
      return ufetch(input.url, {
        method: init.method || input.method || 'GET',
        headers: init.headers || input.headers,
        body: init.body !== undefined ? init.body : undefined,
        redirect: init.redirect || input.redirect || 'follow',
        credentials: init.credentials || input.credentials || 'same-origin',
        signal: init.signal || input.signal,
        dispatcher,
      });
    }
  : (...args) => fetch(...args);

const app = express();
const PORT = process.env.PORT || 3000;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SEARCH_TIMEOUT = 4000;

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, rej) => setTimeout(() => rej(new Error(`${label}: timeout ${ms}ms`)), ms)),
  ]);
}

// --- cookies (YouTube bot-check обход) --------------------------------------
function loadCookies() {
  const file = process.env.COOKIES_FILE || 'cookies.txt';
  const p = path.join(__dirname, file);
  try {
    const txt = fs.readFileSync(p, 'utf8');
    if (file.endsWith('.json')) {
      const arr = JSON.parse(txt);
      return arr.map((c) => `${c.name}=${c.value}`).join('; ');
    }
    return txt
      .split(/\r?\n/)
      .filter((l) => l && !l.startsWith('#'))
      .map((l) => {
        const parts = l.split('\t');
        return parts.length >= 7 ? `${parts[5]}=${parts[6]}` : null;
      })
      .filter(Boolean)
      .join('; ');
  } catch {
    return '';
  }
}
const COOKIE_HEADER = loadCookies();
if (COOKIE_HEADER) console.log(`[cookies] loaded ${COOKIE_HEADER.split(';').length} cookies`);

// --- youtubei (Innertube) ---------------------------------------------------
let ytPromise = null;

function getYT() {
  if (!ytPromise) {
    ytPromise = YT.Innertube.create({
      fetch: netFetch,
      cookie: COOKIE_HEADER || undefined,
      po_token: process.env.PO_TOKEN || undefined,
    }).catch((e) => { ytPromise = null; throw e; });
  }
  return ytPromise;
}

// --- invidious fallback (только стримы/поиск yt-контента) --------------------
const IV_INSTANCES = [
  'https://invidious.f5.si',
  'https://inv.nadeko.net',
  'https://invidious.nerdvpn.de',
  'https://iv.melmac.space',
  'https://inv.tux.pizza',
  'https://invidious.jing.rocks',
  'https://invidious.einfachzocken.eu',
  'https://iv.datura.network',
  'https://invidious.lunar.icu',
];
const PIPED_INSTANCES = [
  'https://pipedapi.drgns.space',
  'https://api.piped.private.coffee',
  'https://pipedapi.leptons.xyz',
  'https://pipedapi.reallyaweso.me',
];
let ivCursor = 0;
let lastGoodIV = -1;

async function ivFetch(apiPath, timeoutMs = 12000) {
  const order = [];
  if (lastGoodIV >= 0) order.push(IV_INSTANCES[lastGoodIV]);
  for (let i = 0; i < IV_INSTANCES.length; i++) {
    const idx = (ivCursor + i) % IV_INSTANCES.length;
    if (IV_INSTANCES[idx] !== order[0]) order.push(IV_INSTANCES[idx]);
  }
  let lastErr;
  for (const host of order.slice(0, 5)) {
    const idx = IV_INSTANCES.indexOf(host);
    try {
      const r = await netFetch(host + apiPath, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!r.ok) { lastErr = new Error(`${host} -> HTTP ${r.status}`); continue; }
      lastGoodIV = idx;
      return await r.json();
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('all invidious instances failed');
}

// --- parsing helpers --------------------------------------------------------
function pickThumb(item) {
  const contents = item?.thumbnail?.contents || item?.thumbnails || item?.videoThumbnails || [];
  if (!contents.length) return '';
  const sorted = [...contents].sort((a, b) => (b.width || 0) - (a.width || 0));
  return sorted[0].url || '';
}

function pickDuration(item) {
  const cols = [...(item?.flex_columns || []), ...(item?.fixed_columns || [])];
  for (const c of cols) {
    const t = c?.title?.text || '';
    const m = t.match(/\d+:\d{2}(?::\d{2})?/);
    if (m) return m[0];
  }
  return '';
}

function mapYtTrack(item) {
  const artists = (item.artists || item.authors || [])
    .map((a) => a?.name)
    .filter(Boolean)
    .join(', ');
  return {
    id: item.id,
    src: 'yt',
    title: item.title || '',
    artists,
    thumb: pickThumb(item),
    duration: pickDuration(item) || '',
  };
}

function mapIvTrack(v) {
  const thumbs = v.videoThumbnails || [];
  const thumb = thumbs.length
    ? thumbs.reduce((a, b) => ((b.width || 0) > (a.width || 0) ? b : a)).url
    : '';
  const dur = v.lengthSeconds ? `${Math.floor(v.lengthSeconds / 60)}:${String(v.lengthSeconds % 60).padStart(2, '0')}` : '';
  return { id: v.videoId, src: 'yt', title: v.title || '', artists: v.author || '', thumb, duration: dur };
}

function parseYtSearch(result) {
  const songs = [];
  const albums = [];
  const artists = [];
  const playlists = [];

  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    const t = node.item_type;
    if (t === 'song' || t === 'video') {
      if (node.id) songs.push(mapYtTrack(node));
      return;
    }
    if (t === 'album') {
      albums.push({ id: node.id, title: node.title || '', thumb: pickThumb(node), artists: (node.artists || []).map((a) => a?.name).filter(Boolean).join(', ') });
      return;
    }
    if (t === 'artist') {
      artists.push({ id: node.id, title: node.title || node.name || '', thumb: pickThumb(node) });
      return;
    }
    if (t === 'playlist') {
      playlists.push({ id: node.id, title: node.title || '', thumb: pickThumb(node), subtitle: typeof node.subtitle === 'string' ? node.subtitle : '' });
      return;
    }
    for (const key of ['contents', 'items', 'tabs', 'sections']) {
      if (node[key]) walk(node[key]);
    }
  };
  walk(result.contents || result);
  return { songs, albums, artists, playlists };
}

// --- search ----------------------------------------------------------------
async function searchYt(q) {
  const client = await getYT();
  const result = await client.music.search(q, { type: 'song' });
  const data = parseYtSearch(result);
  if (data.songs.length) return data;
  const all = await client.music.search(q);
  return parseYtSearch(all);
}

async function searchInvidious(q) {
  const data = await ivFetch(`/api/v1/search?q=${encodeURIComponent(q)}&type=video`, SEARCH_TIMEOUT);
  if (!Array.isArray(data)) throw new Error('unexpected invidious response');
  return {
    songs: data.slice(0, 30).map(mapIvTrack),
    albums: [],
    artists: [],
    playlists: [],
  };
}

app.get('/api/search', async (req, res) => {
  const q = (req.query.q || '').trim();
  if (!q) return res.json({ songs: [], albums: [], artists: [], playlists: [] });

  const errors = [];

  // 1) YouTube Music
  try {
    const data = await withTimeout(searchYt(q), SEARCH_TIMEOUT, 'youtube');
    if (data.songs.length) return res.json(data);
    errors.push('youtube: пусто');
  } catch (e) {
    errors.push(`youtube: ${e.message}`);
    console.error('[search] youtube failed:', e?.message || e);
  }

  // 2) Invidious
  try {
    const data = await withTimeout(searchInvidious(q), SEARCH_TIMEOUT, 'invidious');
    return res.json(data);
  } catch (e) {
    errors.push(`invidious: ${e.message}`);
    console.error('[search] invidious failed:', e?.message || e);
  }

  return res.status(502).json({ error: 'search failed', detail: errors.join(' | ') });
});

// --- stream ----------------------------------------------------------------
const streamCache = new Map(); // key -> { url, hls?, exp }

async function pickYtAudio(client, id) {
  const attempts = [];
  // с PO-токеном
  try {
    const tok = await getPoToken(id, netFetch, await getYT());
    attempts.push(() => client.getBasicInfo(id, { po_token: tok }));
  } catch (e) {
    console.error(`[stream] ${id}: po_token failed:`, e?.message || e);
    resetPoToken();
  }
  attempts.push(() => client.getBasicInfo(id));

  for (const fn of attempts) {
    try {
      const info = await fn();
      const sd = info.streaming_data;
      const formats = [...(sd?.formats || []), ...(sd?.adaptive_formats || [])];
      const audio = formats
        .filter((f) => (f.mime_type || f.mimeType || '').startsWith('audio/'))
        .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
      if (audio) {
        const url = await audio.decipher(client.session.player);
        if (url) return url;
      }
      console.error(`[stream] ${id}: no audio url (playability=${info.playability_status?.status})`);
    } catch (e) {
      console.error(`[stream] ${id}: getBasicInfo failed:`, e?.message || e);
    }
  }
  return null;
}

async function resolveYtStream(id) {
  const cacheKey = `yt:${id}`;
  const cached = streamCache.get(cacheKey);
  if (cached && cached.exp > Date.now()) return cached;

  // 1) YouTube Innertube (+ PO token)
  try {
    const client = await getYT();
    const url = await pickYtAudio(client, id);
    if (url) {
      const entry = { url, hls: false, exp: Date.now() + 6 * 3600e3 };
      streamCache.set(cacheKey, entry);
      return entry;
    }
  } catch (e) {
    console.error(`[stream] ${id}: youtubei failed:`, e?.message || e);
  }

  // 2) Invidious adaptiveFormats
  try {
    const data = await ivFetch(`/api/v1/videos/${id}?fields=adaptiveFormats`, 20000);
    const af = (data.adaptiveFormats || [])
      .filter((f) => f.type === 'audio' && f.url)
      .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
    if (af?.url) {
      const entry = { url: af.url, hls: false, exp: Date.now() + 6 * 3600e3 };
      streamCache.set(cacheKey, entry);
      return entry;
    }
  } catch (e) {
    console.error(`[stream] ${id}: invidious failed:`, e?.message || e);
  }

  // 3) Piped
  for (const host of PIPED_INSTANCES) {
    try {
      const data = await netFetch(`${host}/streams/${id}`, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(10000),
      });
      if (!data.ok) continue;
      const j = await data.json();
      const au = (j.audioStreams || []).sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
      if (au?.url) {
        const entry = { url: au.url, hls: false, exp: Date.now() + 6 * 3600e3 };
        streamCache.set(cacheKey, entry);
        return entry;
      }
    } catch {}
  }
  throw new Error('YouTube: все источники недоступны (нужен PO-token / чистый IP / VPS)');
}

app.get('/api/stream', async (req, res) => {
  const src = String(req.query.src || 'yt');
  const id = String(req.query.id || '');
  try {
    // yt (и фолбэки)
    if (!/^[\w-]{11}$/.test(id)) return res.status(400).end('bad id');
    const entry = await resolveYtStream(id);
    const headers = {};
    if (req.headers.range) headers.Range = req.headers.range;
    const up = await netFetch(entry.url, { headers, redirect: 'follow' });
    if (!up.ok && up.status !== 206) {
      return res.status(502).end(`upstream ${up.status}`);
    }
    res.status(up.status === 206 ? 206 : 200);
    for (const h of ['content-type', 'content-length', 'content-range']) {
      const v = up.headers.get(h);
      if (v) res.setHeader(h, v);
    }
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'no-store');
    if (!up.body) return res.end();
    Readable.fromWeb(up.body).pipe(res);
  } catch (e) {
    console.error('[stream] error:', e?.message || e);
    res.status(502).json({ error: 'stream failed', detail: e?.message || String(e) });
  }
});

app.get('/api/health', (req, res) => res.json({ ok: true, proxy: !!dispatcher }));

app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res, filePath) => {
    if (/\.(html|js|css)$/.test(filePath)) res.setHeader('Cache-Control', 'no-store');
  },
}));

app.listen(PORT, '0.0.0.0', () => console.log(`Clover running at http://0.0.0.0:${PORT} ${PROXY_URL ? `(proxy: ${PROXY_URL})` : '(no proxy)'}`));
