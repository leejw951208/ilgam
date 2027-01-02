// 열어 본 화면과 그때 받은 내용을 저장해 두고, 서버에 닿지 않을 때만 꺼내 쓴다.
const STATIC = 'ilgam-static-1';
const PAGES = 'ilgam-pages-1';
const DATA = 'ilgam-data-1';
const LIMIT = { [STATIC]: 400, [PAGES]: 100, [DATA]: 300 };

// 링크 토큰이나 멤버 관리 정보가 기기에 남지 않게, 저장할 것만 적는다.
const PAGE = /^\/(projects(\/[^/]+(\/settings)?)?|tasks\/[^/]+|settings|search)?$/;
const API = /^\/api\/(me|projects|tasks|news|holidays)(\/|$)/;
/** 프로젝트 관리자만 보는 Slack 연결은 저장하지 않는다. 검색 결과도 찾는 말마다 달라 다른 저장본을 밀어내므로 저장하지 않는다. */
const UNSAVED = /^\/api\/(projects\/[^/]+\/slack|tasks\/search)$/;
/** 고치고 받은 응답이 조회 응답과 같은 자원 */
const RESOURCE = /^\/api\/(me|projects\/[^/]+|tasks\/[^/]+)$/;
/** 여러 업무를 한 번에 고치는 요청. 응답에 내용이 없다. */
const MANY = '/api/tasks';
const AUTH = /^\/api\/(auth\/|links\/)/;

// 저장한 내용을 지울 때마다 올린다. 지우기 전에 보낸 요청의 응답이 뒤늦게 저장되는 것을 막는다.
let epoch = 0;

async function clearSaved() {
  epoch += 1;
  await Promise.all([caches.delete(PAGES), caches.delete(DATA)]);
}

async function save(name, key, response, since = epoch) {
  const cache = await caches.open(name);
  if (since !== epoch) return;
  await cache.put(key, response);
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - LIMIT[name])).map((old) => cache.delete(old)));
}

async function read(event, url) {
  const since = epoch;
  let response;
  try {
    response = await fetch(event.request);
  } catch (error) {
    const saved = await (await caches.open(DATA)).match(url.href);
    if (!saved) throw error;
    const headers = new Headers(saved.headers);
    headers.set('x-ilgam-saved', '1');
    return new Response(saved.body, { status: saved.status, headers });
  }
  if (response.ok) event.waitUntil(save(DATA, url.href, response.clone(), since));
  else if (response.status === 401) event.waitUntil(clearSaved());
  else if (response.status === 403 || response.status === 404) event.waitUntil(caches.open(DATA).then((cache) => cache.delete(url.href)));
  return response;
}

async function change(event, url) {
  const since = epoch;
  const response = await fetch(event.request);
  if (!response.ok) return response;
  // 화면이 다시 읽기 전에 끊겨도 옛 내용이 남지 않게 한다.
  if (AUTH.test(url.pathname)) await clearSaved();
  else if (event.request.method === 'PATCH') event.waitUntil(save(DATA, url.href, response.clone(), since));
  else event.waitUntil(caches.open(DATA).then((cache) => cache.delete(url.href)));
  return response;
}

/** 한 번에 고친 업무들의 저장본을 지운다. 화면이 다시 읽기 전에 끊겨도 옛 상태나 담당자가 보이지 않게 한다. */
async function changeMany(event, url) {
  const asked = event.request.clone();
  const response = await fetch(event.request);
  if (response.ok) {
    event.waitUntil((async () => {
      const { tasks } = await asked.json();
      const cache = await caches.open(DATA);
      await Promise.all(tasks.map(({ id }) => cache.delete(`${url.href}/${id}`)));
    })());
  }
  return response;
}

async function asset(event) {
  const saved = await (await caches.open(STATIC)).match(event.request.url);
  if (saved) return saved;
  const response = await fetch(event.request);
  if (response.ok) event.waitUntil(save(STATIC, event.request.url, response.clone()));
  return response;
}

const NOT_SAVED = `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>일감</title>
<body style="margin:0;display:grid;min-height:100dvh;place-content:center;gap:12px;padding:20px;text-align:center;font-family:'Apple SD Gothic Neo','Noto Sans KR',sans-serif;color:#172030">
<h1 style="margin:0;font-size:22px">저장된 화면이 없습니다</h1><p style="margin:0;color:#556173">오프라인에서는 열어 본 화면만 볼 수 있습니다.</p><p style="margin:0"><a href="/" style="color:inherit">내 업무로 가기</a></p>`;

async function page(event, url) {
  try {
    return await fetch(event.request);
  } catch {
    const saved = await (await caches.open(PAGES)).match(url.origin + url.pathname);
    return saved ?? new Response(NOT_SAVED, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
}

/** 앱 안에서 옮겨 다닐 때는 화면 문서를 받지 않으므로, 열어 본 주소의 문서와 거기에 쓰는 파일을 따로 받아 둔다. */
async function visit(path) {
  if (!PAGE.test(path)) return;
  const since = epoch;
  const url = self.location.origin + path;
  const response = await fetch(url);
  if (!response.ok || response.redirected) return;
  const html = await response.clone().text();
  await save(PAGES, url, response, since);
  const files = new Set([...html.matchAll(/\/_next\/static\/[^"'\\\s<>)]+/g)].map(([file]) => self.location.origin + file));
  const cache = await caches.open(STATIC);
  await Promise.all([...files].map(async (file) => {
    if (await cache.match(file)) return;
    const found = await fetch(file);
    if (found.ok) await save(STATIC, file, found);
  }));
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  const names = await caches.keys();
  await Promise.all(names.filter((name) => name.startsWith('ilgam-') && !(name in LIMIT)).map((name) => caches.delete(name)));
  await self.clients.claim();
})()));
self.addEventListener('message', (event) => {
  if (event.data?.type === 'visit') event.waitUntil(visit(event.data.path).catch(() => {}));
});
// 서버가 보낸 푸시 알림을 띄운다. 내용은 { title, body, url }이다.
self.addEventListener('push', (event) => {
  let message = {};
  try {
    message = event.data.json();
  } catch {
    // 읽지 못해도 알림은 띄워야 한다. 띄우지 않으면 브라우저가 구독을 끊을 수 있다.
  }
  event.waitUntil(self.registration.showNotification(message.title || '일감', {
    body: message.body || '', icon: '/icon-192.png', badge: '/icon-192.png', data: { url: message.url },
  }));
});

// 알림을 누르면 그 화면을 연다. 열려 있는 창이 있으면 그 창에서 연다.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // 이 앱의 주소만 연다.
  let target = new URL('/', self.location.origin);
  try {
    const wanted = new URL(event.notification.data?.url ?? '/', self.location.origin);
    if (wanted.origin === self.location.origin) target = wanted;
  } catch {
    // 주소를 읽지 못하면 첫 화면을 연다.
  }
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
    if (!open) return self.clients.openWindow(target.href);
    await open.focus();
    return open.navigate(target.href).catch(() => self.clients.openWindow(target.href));
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.method !== 'GET') {
    if (AUTH.test(url.pathname) || RESOURCE.test(url.pathname)) event.respondWith(change(event, url));
    else if (request.method === 'PATCH' && url.pathname === MANY) event.respondWith(changeMany(event, url));
  } else if (request.mode === 'navigate') event.respondWith(page(event, url));
  else if (API.test(url.pathname) && !UNSAVED.test(url.pathname)) event.respondWith(read(event, url));
  else if (url.pathname.startsWith('/_next/static/')) event.respondWith(asset(event));
});
