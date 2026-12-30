export type SlackSend = (webhookUrl: string, text: string) => Promise<void>;

export const SLACK_SEND = Symbol('SLACK_SEND');

/** Slack이 받지 않았을 때의 응답 코드. 연결하지 못했으면 null. 웹훅 주소는 담지 않는다. */
export class SlackError extends Error {
  constructor(readonly status: number | null) {
    super(status === null ? 'Slack에 연결하지 못했습니다.' : `Slack이 받지 않았습니다(${status}).`);
  }
}

export async function sendToSlack(webhookUrl: string, text: string, timeout = 5000): Promise<void> {
  const response = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, unfurl_links: false, unfurl_media: false }),
    redirect: 'manual',
    signal: AbortSignal.timeout(timeout),
  }).catch(() => {
    throw new SlackError(null);
  });
  await response.body?.cancel().catch(() => {});
  if (!response.ok) throw new SlackError(response.status);
}
