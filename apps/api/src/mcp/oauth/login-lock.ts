const FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;

type Bucket = { count: number; lockedUntil: number };

/** Bloqueio de tentativas do login OAuth. O login do painel não tem este controle. */
export class OAuthLoginLock {
  private readonly buckets = new Map<string, Bucket>();

  blocked(key: string, now = Date.now()): boolean {
    const bucket = this.buckets.get(key);
    if (!bucket) return false;
    if (bucket.lockedUntil > now) return true;
    if (bucket.lockedUntil && bucket.lockedUntil <= now) this.buckets.delete(key);
    return false;
  }

  fail(key: string, now = Date.now()): void {
    const bucket = this.buckets.get(key) ?? { count: 0, lockedUntil: 0 };
    if (bucket.lockedUntil > now) return;
    bucket.count += 1;
    if (bucket.count >= FAILURES) bucket.lockedUntil = now + LOCK_MS;
    this.buckets.set(key, bucket);
  }

  clear(key: string): void {
    this.buckets.delete(key);
  }
}
