import { Injectable } from '@nestjs/common';

const LIMIT = 10;
const WINDOW = 15 * 60_000;

interface Entry { count: number; startedAt: number; blockedUntil: number }

/** 아이디별 로그인 실패 횟수. 동시에 여러 번 시도해도 한도를 넘지 못하도록 비밀번호를 확인하기 전에 센다. */
@Injectable()
export class LoginLimiter {
  private readonly entries = new Map<string, Entry>();

  tryAttempt(loginId: string, now = Date.now()): boolean {
    let entry = this.entries.get(loginId);
    if (entry && entry.blockedUntil > now) return false;
    if (!entry || entry.blockedUntil || now - entry.startedAt >= WINDOW) {
      if (this.entries.size > 10_000) this.prune(now);
      entry = { count: 0, startedAt: now, blockedUntil: 0 };
      this.entries.set(loginId, entry);
    }
    entry.count++;
    if (entry.count >= LIMIT) entry.blockedUntil = now + WINDOW;
    return true;
  }

  clear(loginId: string): void {
    this.entries.delete(loginId);
  }

  private prune(now: number) {
    for (const [key, e] of this.entries) {
      if (Math.max(e.blockedUntil, e.startedAt + WINDOW) <= now) this.entries.delete(key);
    }
  }
}
