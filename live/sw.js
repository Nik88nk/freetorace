// Free to Race Live: service worker.
// 1) Serve perche' Chrome proponga l'installazione con un tocco. Non tiene niente in memoria: le pagine arrivano dalla
//    rete come sempre (senza rete, una pagina minima); il resto (feed, dati) non passa di qui.
// 2) Notifiche web push (contratto notifiche/NOTIFICHE_api.md §4): mostra l'avviso, al tocco apre l'indirizzo giusto.
//    Si attivano solo da Impostazioni › Notifiche: senza iscrizione questi gestori non scattano mai.
//    L'indirizzo del server non e' scritto qui: lo salva l'app (costante PUSH_API di index.html) nella cache 'ftr-push'.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response(
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
    '<body style="margin:0;background:#0b0d12;color:#eef1f6;font:16px system-ui;padding:60px 20px;text-align:center">' +
    '<b>Free to Race</b><p>Senza connessione · Offline</p><button onclick="location.reload()">↻</button></body>',
    {headers: {'Content-Type': 'text/html; charset=utf-8'}})));
});

// ---------------- notifiche ----------------
const CFG_CACHE = 'ftr-push', CFG_URL = 'push-cfg';   // {api, key, lang, tz, prefs}: scritto dall'app a ogni salvataggio
async function ftrCfg() {
  try { const r = await (await caches.open(CFG_CACHE)).match(CFG_URL); return r ? await r.json() : {}; } catch (_) { return {}; }
}
async function ftrPost(path, body) {
  const c = await ftrCfg();
  if (!c.api) return false;
  try {
    const r = await fetch(c.api + path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    return r.ok;
  } catch (_) { return false; }
}

self.addEventListener('push', e => {
  let m;
  try { m = e.data.json(); } catch (_) { m = {v: 0, title: 'Free to Race', body: e.data ? e.data.text() : ''}; }
  if (!m || typeof m !== 'object') m = {v: 0};
  // sempre una notifica visibile (Chrome e Safari tolgono il permesso a chi riceve push senza mostrarle), anche con v > 1
  const opt = {
    body: String(m.body || ''), icon: 'icon-192.png', badge: 'badge-96.png', lang: m.lang || undefined,
    data: {url: m.url, meeting: m.meeting, type: m.type, session: m.session},
    actions: Array.isArray(m.actions) ? m.actions.filter(a => a && a.action && a.title).slice(0, 2) : [],
  };
  if (m.tag) { opt.tag = String(m.tag); opt.renotify = true; }   // l'avviso d'inizio sostituisce quello dei 15 minuti e suona
  e.waitUntil((async () => {
    await self.registration.showNotification(String(m.title || 'Free to Race'), opt);
    for (const c of await self.clients.matchAll({type: 'window', includeUncontrolled: true})) c.postMessage({ftrPushIn: m});
  })());
});

// indirizzo da aprire: l'app per before15/start (con ?n=start l'app fa la domanda sul ritardo TV), la pagina dei
// risultati del sito per results (fuori dall'app: si apre nel browser). Solo indirizzi di questo sito.
function ftrUrl(d) {
  const scope = self.registration.scope;   // https://free-to-race.com/live/
  let u;
  try { u = new URL(d && d.url ? d.url : scope, scope); } catch (_) { u = new URL(scope); }
  if (u.origin !== new URL(scope).origin) u = new URL(scope);
  if (u.href.startsWith(scope) && d && d.type === 'start') u.searchParams.set('n', 'start');
  return u.href;
}

async function ftrClick(d, action) {
  d = d || {};
  if (action === 'mute_gp') {   // «Non per questo GP»
    const reg = self.registration, sub = await reg.pushManager.getSubscription();
    if (sub && d.meeting) await ftrPost('/v1/mute', {endpoint: sub.endpoint, gp: d.meeting});
    return 'mute';
  }
  const url = ftrUrl(d), scope = self.registration.scope;
  if (url.startsWith(scope)) {
    // app gia' aperta: in primo piano, e le si dice cosa mostrare (senza ricaricarla: il ritardo TV impostato resta)
    const list = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
    const c = list.find(x => x.url.startsWith(scope));
    if (c) {
      c.postMessage({ftrOpen: {type: d.type || '', session: d.session || ''}});
      try { await c.focus(); } catch (_) {}
      return 'focus';
    }
  }
  await self.clients.openWindow(url);
  return 'open';
}

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(ftrClick(e.notification.data, e.action));
});

// il servizio push ha rinnovato l'iscrizione: nuova iscrizione con la stessa chiave, il server cancella la vecchia
async function ftrResub(oldSub, newSub) {
  const c = await ftrCfg();
  if (!c.api || !c.on) return false;
  let sub = newSub;
  if (!sub) {
    const key = (oldSub && oldSub.options && oldSub.options.applicationServerKey) || (c.key ? ftrKey(c.key) : null);
    if (!key) return false;
    try { sub = await self.registration.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: key}); } catch (_) { return false; }
  }
  return ftrPost('/v1/subscribe', {subscription: sub.toJSON(), lang: c.lang, tz: c.tz, prefs: c.prefs,
    old_endpoint: oldSub ? oldSub.endpoint : undefined});
}
function ftrKey(k) {
  const s = atob(k.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - k.length % 4) % 4));
  return Uint8Array.from(s, ch => ch.charCodeAt(0));
}
self.addEventListener('pushsubscriptionchange', e => e.waitUntil(ftrResub(e.oldSubscription, e.newSubscription)));
