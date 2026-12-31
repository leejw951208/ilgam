import { generateVAPIDKeys, sendNotification, WebPushError } from 'web-push';

export interface PushTarget { endpoint: string; p256dh: string; auth: string }
export interface PushKeys { publicKey: string; privateKey: string }
/** subject는 알림을 보내는 곳이 연락할 주소로, 서명에 넣는다. */
export type PushSend = (target: PushTarget, payload: string, keys: PushKeys, subject: string) => Promise<void>;

export const PUSH_SEND = Symbol('PUSH_SEND');

/** 알림을 보내 주는 곳이 받지 않았을 때의 응답 코드. 연결하지 못했으면 null. 기기의 주소는 담지 않는다. */
export class PushError extends Error {
  constructor(readonly status: number | null) {
    super(status === null ? '알림을 보내 주는 곳에 연결하지 못했습니다.' : `알림을 보내 주는 곳이 받지 않았습니다(${status}).`);
  }
  /** 구독이 없어졌다. 다시 보내도 받지 못하므로 지운다. */
  get gone(): boolean {
    return this.status === 404 || this.status === 410;
  }
}

export const newPushKeys = (): PushKeys => generateVAPIDKeys();

/** 하루 안에 기기가 켜지지 않으면 버린다. 오래된 알림이 뒤늦게 오지 않게 한다. */
const KEEP_SECONDS = 86_400;

export async function sendPush(target: PushTarget, payload: string, keys: PushKeys, subject: string, timeout = 5000): Promise<void> {
  try {
    await sendNotification(
      { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
      payload,
      { vapidDetails: { subject, ...keys }, TTL: KEEP_SECONDS, timeout },
    );
  } catch (error) {
    throw new PushError(error instanceof WebPushError ? error.statusCode : null);
  }
}
