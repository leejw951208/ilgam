import type { PushKey } from '@ilgam/contract';
import { api } from './api';

/** unsupported: 이 브라우저나 접속 방식으로는 받을 수 없음, blocked: 브라우저에서 막음 */
export type PushState = 'unsupported' | 'blocked' | 'off' | 'on';

/** 이 브라우저에서 알림을 켠 사람. 다른 사람이 로그인하면 알림이 따라가지 않게 한다. */
const OWNER = 'ilgam-push-user';

/** 서비스 워커는 https나 localhost에서, 그리고 빌드한 앱에서만 등록된다. iPhone은 홈 화면에 추가한 앱에서만 PushManager가 있다. */
async function registration(): Promise<ServiceWorkerRegistration | undefined> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return undefined;
  // 처음 연 화면에서는 등록이 아직 끝나지 않았을 수 있어 잠깐 기다린다.
  return (await navigator.serviceWorker.getRegistration())
    ?? Promise.race([navigator.serviceWorker.ready, new Promise<undefined>((resolve) => { setTimeout(() => resolve(undefined), 3000); })]);
}

const toBytes = (key: string) => Uint8Array.from(atob(key.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0));
const sameKey = (a: ArrayBuffer | null | undefined, b: Uint8Array) => !!a && a.byteLength === b.length && new Uint8Array(a).every((byte, i) => byte === b[i]);

const save = (subscription: PushSubscription) => {
  const { endpoint, keys } = subscription.toJSON();
  return api<void>('/push/subscription', 'PUT', { endpoint, keys: { p256dh: keys?.p256dh, auth: keys?.auth } });
};

export async function pushState(userId: string): Promise<PushState> {
  const found = await registration();
  if (!found) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  return (await found.pushManager.getSubscription()) && localStorage.getItem(OWNER) === userId ? 'on' : 'off';
}

/** 이 기기에서 알림을 켠다. 브라우저가 허용을 묻는다. */
export async function enablePush(userId: string): Promise<void> {
  const found = await registration();
  if (!found) throw new Error('이 브라우저에서는 알림을 받을 수 없습니다.');
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('브라우저에서 알림을 허용해야 받을 수 있습니다.');
  const key = toBytes((await api<PushKey>('/push/key')).publicKey);
  let subscription = await found.pushManager.getSubscription();
  // 서버의 키가 바뀌었으면(DB를 새로 만든 경우) 옛 구독으로는 받을 수 없다.
  if (subscription && !sameKey(subscription.options.applicationServerKey, key)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await found.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await save(subscription);
  localStorage.setItem(OWNER, userId);
}

/** 이 기기에서 알림을 끈다. 로그아웃하기 전에도 부른다. 서버에 닿지 않아도 기기 쪽은 끈다. */
export async function disablePush(): Promise<void> {
  const subscription = await (await registration())?.pushManager.getSubscription();
  localStorage.removeItem(OWNER);
  if (!subscription) return;
  await api<void>('/push/subscription', 'DELETE', { endpoint: subscription.endpoint }).catch(() => {});
  await subscription.unsubscribe();
}

/** 로그인이 끊긴 것을 알았을 때 부른다. 로그인하지 않은 기기로 알림이 오지 않게 기기 쪽 구독을 없앤다. 서버의 기록은 다음에 보낼 때 지워진다. */
export async function forgetPush(): Promise<void> {
  localStorage.removeItem(OWNER);
  await (await (await registration())?.pushManager.getSubscription())?.unsubscribe();
}

/** 앱을 열 때 맞춘다. 알림을 켠 사람이면 서버에 다시 적어 두고(서버의 기록만 없어진 때를 메운다), 다른 사람이 로그인했으면 끈다. */
export async function syncPush(userId: string): Promise<void> {
  const subscription = await (await registration())?.pushManager.getSubscription();
  if (!subscription) return;
  if (localStorage.getItem(OWNER) === userId) await save(subscription);
  else {
    localStorage.removeItem(OWNER);
    await subscription.unsubscribe();
  }
}
