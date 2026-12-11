/** Resposta de um refresh recém-trocado, reaproveitada se a mesma requisição repetir. */
export class RefreshReplay {
  private readonly entries = new Map<string, { response: Record<string, unknown>; until: number }>();

  constructor(private readonly windowMs: number) {}

  remember(tokenHash: string, response: Record<string, unknown>, now = Date.now()): void {
    this.entries.set(tokenHash, { response, until: now + this.windowMs });
  }

  take(tokenHash: string, now = Date.now()): Record<string, unknown> | null {
    const entry = this.entries.get(tokenHash);
    if (!entry) return null;
    if (now >= entry.until) {
      this.entries.delete(tokenHash);
      return null;
    }
    return entry.response;
  }
}
