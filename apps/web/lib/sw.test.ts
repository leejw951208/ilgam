import { readFileSync } from 'node:fs';
import { beforeEach, expect, test } from 'vitest';

const ORIGIN = 'https://ilgam.test';
const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');

/** 서비스 워커를 가짜 저장소와 가짜 서버에 붙여 돌린다. */
function start() {
  const stores = new Map<string, Map<string, Response>>();
  const caches = {
    open: async (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      return {
        match: async (key: string) => store.get(key)?.clone(),
        put: async (key: string, response: Response) => { store.delete(key); store.set(key, response); },
        delete: async (key: string) => store.delete(key),
        keys: async () => [...store.keys()],
      };
    },
    delete: async (name: string) => stores.delete(name),
    keys: async () => [...stores.keys()],
  };
  const listeners: Record<string, (event: unknown) => void> = {};
  const shown: { title: string; body: string; url: unknown }[] = [];
  const opened: string[] = [];
  const windows: { url: string; focus: () => Promise<void>; navigate: (url: string) => Promise<void> }[] = [];
  const worker = {
    shown, opened, windows,
    /** 서버가 보낸 푸시. text가 JSON이 아니면 읽지 못한 것으로 본다. */
    push: async (text: string) => {
      const waits: Promise<unknown>[] = [];
      listeners.push!({ data: { json: () => JSON.parse(text) }, waitUntil: (work: Promise<unknown>) => waits.push(work) });
      await Promise.all(waits);
    },
    click: async (url: unknown) => {
      const waits: Promise<unknown>[] = [];
      listeners.notificationclick!({ notification: { close: () => {}, data: { url } }, waitUntil: (work: Promise<unknown>) => waits.push(work) });
      await Promise.all(waits);
    },
    server: (_path: string, _method: string): Response | Promise<Response> => { throw new TypeError('offline'); },
    saved: () => [...stores.values()].flatMap((store) => [...store.keys()]).map((key) => key.replace(ORIGIN, '')),
    request: async (path: string, method = 'GET', mode = 'cors', body?: object) => {
      const waits: Promise<unknown>[] = [];
      let answer: Promise<Response> | undefined;
      listeners.fetch!({
        request: { url: ORIGIN + path, method, mode, clone: () => ({ json: async () => body }) },
        respondWith: (response: Promise<Response>) => { answer = response; },
        waitUntil: (work: Promise<unknown>) => waits.push(work),
      });
      const response = await answer;
      await Promise.all(waits);
      return response;
    },
    visit: async (path: string) => {
      const waits: Promise<unknown>[] = [];
      listeners.message!({ data: { type: 'visit', path }, waitUntil: (work: Promise<unknown>) => waits.push(work) });
      await Promise.all(waits);
    },
  };
  const self = {
    location: { origin: ORIGIN }, skipWaiting: () => {},
    clients: { claim: async () => {}, matchAll: async () => windows, openWindow: async (url: string) => { opened.push(url.replace(ORIGIN, '')); } },
    registration: {
      showNotification: async (title: string, options: { body: string; data: { url: unknown } }) => { shown.push({ title, body: options.body, url: options.data.url }); },
    },
    addEventListener: (type: string, listener: (event: unknown) => void) => { listeners[type] = listener; },
  };
  const fetch = async (input: string | { url: string; method: string }) => {
    const { url, method } = typeof input === 'string' ? { url: input, method: 'GET' } : input;
    return worker.server(url.replace(ORIGIN, ''), method);
  };
  new Function('self', 'caches', 'fetch', source)(self, caches, fetch);
  return worker;
}

const offline = () => { throw new TypeError('offline'); };
let sw: ReturnType<typeof start>;
beforeEach(() => { sw = start(); });

test('연결되어 있으면 서버 응답을, 끊기면 마지막으로 받은 응답을 준다', async () => {
  sw.server = () => Response.json({ title: '처음' });
  await sw.request('/api/tasks/1');
  sw.server = () => Response.json({ title: '나중' });
  const online = await sw.request('/api/tasks/1');
  expect(online!.headers.get('x-ilgam-saved')).toBeNull();
  sw.server = offline;
  const saved = await sw.request('/api/tasks/1');
  expect(saved!.headers.get('x-ilgam-saved')).toBe('1');
  expect(await saved!.json()).toEqual({ title: '나중' });
  await expect(sw.request('/api/tasks/2')).rejects.toThrow('offline');
});

test('업무를 고치면 저장본도 바뀌고, 지우면 사라진다', async () => {
  sw.server = () => Response.json({ title: '전' });
  await sw.request('/api/tasks/1');
  sw.server = () => Response.json({ title: '후' });
  await sw.request('/api/tasks/1', 'PATCH');
  sw.server = offline;
  expect(await (await sw.request('/api/tasks/1'))!.json()).toEqual({ title: '후' });
  sw.server = () => new Response(null, { status: 204 });
  await sw.request('/api/tasks/1', 'DELETE');
  expect(sw.saved()).toEqual([]);
});

test('여러 업무를 한 번에 고치면 그 업무들의 저장본만 지우고, 실패하면 남겨 둔다', async () => {
  sw.server = () => Response.json({});
  for (const id of [1, 2, 3]) await sw.request(`/api/tasks/${id}`);
  const body = { tasks: [{ id: 1 }, { id: 3 }] };
  sw.server = () => new Response(null, { status: 400 });
  expect((await sw.request('/api/tasks', 'PATCH', 'cors', body))!.status).toBe(400);
  expect(sw.saved()).toHaveLength(3);
  sw.server = () => new Response(null, { status: 204 });
  await sw.request('/api/tasks', 'PATCH', 'cors', body);
  expect(sw.saved()).toEqual(['/api/tasks/2']);
});

test('임시공휴일도 저장해 오프라인 달력에서 보인다', async () => {
  sw.server = () => Response.json({ items: [] });
  await sw.request('/api/holidays');
  expect(sw.saved()).toEqual(['/api/holidays']);
});

test('링크, 멤버 관리, Slack 연결, 검색 결과, 로그인 화면은 저장하지 않는다', async () => {
  sw.server = () => Response.json({});
  for (const path of ['/api/links/token', '/api/invites', '/api/users', '/api/activities', '/api/health', '/api/projects/1/slack', '/api/tasks/search?q=%EB%B0%B0%ED%8F%AC']) expect(await sw.request(path)).toBeUndefined();
  for (const path of ['/links/token', '/login', '/password']) await sw.visit(path);
  expect(sw.saved()).toEqual([]);
});

test.each([['/api/auth/logout', 'POST', 204], ['/api/auth/login', 'POST', 200], ['/api/me', 'GET', 401]])('%s %s %i이면 저장한 화면과 내용을 지운다', async (path, method, status) => {
  sw.server = () => Response.json({});
  await sw.visit('/');
  await sw.request('/api/tasks?assignee=me');
  expect(sw.saved()).toHaveLength(2);
  sw.server = () => new Response(null, { status });
  await sw.request(path, method);
  expect(sw.saved()).toEqual([]);
});

test('로그아웃하기 전에 보낸 요청의 응답은 뒤늦게 와도 저장하지 않는다', async () => {
  let answer = (_: Response) => {};
  sw.server = () => new Promise<Response>((resolve) => { answer = resolve; });
  const late = sw.request('/api/tasks/1');
  sw.server = () => new Response(null, { status: 204 });
  await sw.request('/api/auth/logout', 'POST');
  answer(Response.json({}));
  await late;
  expect(sw.saved()).toEqual([]);
});

test.each([403, 404])('볼 수 없게 된 자원(%i)은 저장본을 지운다', async (status) => {
  sw.server = () => Response.json({});
  await sw.request('/api/projects/1');
  sw.server = () => new Response(null, { status });
  await sw.request('/api/projects/1');
  expect(sw.saved()).toEqual([]);
});

test('열어 본 화면은 쓰는 파일까지 저장하고, 주소의 조건이 달라도 보여 준다', async () => {
  sw.server = (path) => new Response(path === '/projects/1' ? '<script src="/_next/static/a.js"></script>"\\"/_next/static/b.css\\"' : path);
  await sw.visit('/projects/1');
  expect(sw.saved()).toEqual(['/projects/1', '/_next/static/a.js', '/_next/static/b.css']);
  sw.server = offline;
  expect((await sw.request('/projects/1?task=2', 'GET', 'navigate'))!.status).toBe(200);
  expect(await (await sw.request('/_next/static/b.css'))!.text()).toBe('/_next/static/b.css');
  const missing = await sw.request('/projects/2', 'GET', 'navigate');
  expect(missing!.status).toBe(503);
  expect(await missing!.text()).toContain('저장된 화면이 없습니다');
});

test('검색 화면은 저장해 오프라인에서도 열린다', async () => {
  sw.server = (path) => new Response(path);
  await sw.visit('/search');
  sw.server = offline;
  expect((await sw.request('/search?q=a', 'GET', 'navigate'))!.status).toBe(200);
});

test('저장한 조회가 300개를 넘으면 오래된 것부터 지운다', async () => {
  sw.server = () => Response.json({});
  for (let i = 0; i <= 300; i += 1) await sw.request(`/api/tasks/${i}`);
  expect(sw.saved()).toHaveLength(300);
  expect(sw.saved()).not.toContain('/api/tasks/0');
});

test('푸시가 오면 알림을 띄우고, 내용을 읽지 못해도 띄운다', async () => {
  await sw.push(JSON.stringify({ title: '하나 님이 댓글을 달았습니다', body: '로그인 오류: 확인했습니다', url: '/tasks/1' }));
  await sw.push('깨진 내용');
  expect(sw.shown).toEqual([
    { title: '하나 님이 댓글을 달았습니다', body: '로그인 오류: 확인했습니다', url: '/tasks/1' },
    { title: '일감', body: '', url: undefined },
  ]);
});

test('알림을 누르면 그 화면을 새 창으로 열고, 다른 사이트 주소는 열지 않는다', async () => {
  await sw.click('/tasks/1');
  await sw.click('https://evil.test/steal');
  await sw.click(undefined);
  expect(sw.opened).toEqual(['/tasks/1', '/', '/']);
});

test('열려 있는 창이 있으면 그 창에서 연다', async () => {
  const moved: string[] = [];
  let focused = 0;
  sw.windows.push({ url: ORIGIN + '/projects/1', focus: async () => { focused += 1; }, navigate: async (url) => { moved.push(url.replace(ORIGIN, '')); } });
  await sw.click('/tasks/2');
  expect([focused, moved, sw.opened]).toEqual([1, ['/tasks/2'], []]);
});
