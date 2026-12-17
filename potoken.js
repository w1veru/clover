// PO Token (Proof of Origin) генерация через BotGuard VM (bgutils-js)
// Нужен jsdom: BotGuard проверяет DOM-окружение.
const { JSDOM } = require('jsdom');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const REQUEST_KEY = 'O43z0dpjhgX20SCx4KAo';
const GOOG_API_KEY = 'AIzaSyDyT5W0Jh49F30Pqqtyfdf7pDLFKLJoAnw';

let dom = null;
let minter = null;        // WebPoMinter
let visitorData = null;
let initPromise = null;

function ensureDom() {
  if (dom) return;
  dom = new JSDOM('<!DOCTYPE html><html><head><title></title></head><body></body></html>', {
    url: 'https://www.youtube.com/',
    referrer: 'https://www.youtube.com/',
    userAgent: UA,
  });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    location: dom.window.location,
    origin: dom.window.origin,
  });
  if (!Reflect.has(globalThis, 'navigator')) {
    Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator });
  }
}

async function generate(netFetch, yt) {
  ensureDom();

  const { BotGuardClient } = await import('bgutils-js/botguard');

  // 1. Challenge от YouTube (через Innertube)
  const challengeResponse = await yt.getAttestationChallenge('ENGAGEMENT_TYPE_UNBOUND');
  const bg = challengeResponse.bg_challenge;
  if (!bg?.program || !bg?.global_name) throw new Error('no bg_challenge in attestation response');

  // 2. Загружаем interpreter JS и регистрируем VM
  const interpreterUrl = bg.interpreter_url?.private_do_not_access_or_else_trusted_resource_url_wrapped_value;
  if (!interpreterUrl) throw new Error('no interpreter_url');
  const jsRes = await netFetch(`https:${interpreterUrl}`, {
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(15000),
  });
  if (!jsRes.ok) throw new Error(`interpreter fetch HTTP ${jsRes.status}`);
  const interpreterJavascript = await jsRes.text();
  // eslint-disable-next-line no-new-func
  new Function(interpreterJavascript)();

  // 3. BotGuardClient
  const botguard = await BotGuardClient.create({
    program: bg.program,
    globalName: bg.global_name,
    globalObject: globalThis,
  });

  // 4. Snapshot -> botguardResponse + webPoSignalOutput
  const webPoSignalOutput = [];
  const botguardResponse = await botguard.snapshot({ webPoSignalOutput });

  // 5. Integrity token
  const payload = [REQUEST_KEY, botguardResponse];
  const itRes = await netFetch('https://jnn-pa.googleapis.com/$rpc/google.internal.waa.v1.Waa/GenerateIT', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json+protobuf',
      'x-goog-api-key': GOOG_API_KEY,
      'x-user-agent': 'grpc-web-javascript/0.1',
      'User-Agent': UA,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });
  const itJson = await itRes.json();
  if (!Array.isArray(itJson) || !itJson[0]) throw new Error('GenerateIT failed: ' + JSON.stringify(itJson).slice(0, 200));

  // 6. Minter
  const { WebPoMinter } = await import('bgutils-js/webpo');
  const integrityTokenData = {
    integrityToken: itJson[0],
    estimatedTtlSecs: itJson[1],
    mintRefreshThreshold: itJson[2],
    websafeFallbackToken: itJson[3],
  };
  minter = await WebPoMinter.create(integrityTokenData, webPoSignalOutput);
  visitorData = yt.session.context.client.visitorData || '';
}

// Возвращает PO-токен для videoId (GVS) или session-токен
async function getPoToken(videoId, netFetch, yt) {
  if (!minter) {
    if (!initPromise) {
      initPromise = generate(netFetch, yt).catch((e) => {
        initPromise = null;
        minter = null;
        throw e;
      });
    }
    await initPromise;
  }
  // Для стримов биндим на videoId; если не выйдет — пробуем visitorData снаружи
  return await minter.mintAsWebsafeString(videoId || visitorData);
}

function reset() {
  minter = null;
  initPromise = null;
}

module.exports = { getPoToken, reset };
