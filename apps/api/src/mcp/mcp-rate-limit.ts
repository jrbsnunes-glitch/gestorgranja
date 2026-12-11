import { HttpException, Injectable } from '@nestjs/common';
import { McpConfig } from './mcp.config';

@Injectable()
export class McpRateLimit {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly config: McpConfig) {}

  /** Teto folgado. As chamadas do Claude saem de IPs compartilhados. */
  consumeIp(ip: string): void {
    this.hit(`ip:${ip}`, this.config.rateLimitIpPerMin);
  }

  /** Teto principal: subject do token de acesso. */
  consumeUser(userId: string): void {
    this.hit(`user:${userId}`, this.config.rateLimitPerMin);
  }

  private hit(key: string, limit: number): void {
    const now = Date.now();
    const current = this.hits.get(key);
    if (!current || current.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + 60_000 });
      return;
    }
    current.count += 1;
    if (current.count > limit) {
      throw new HttpException('Muitas chamadas. Aguarde um minuto.', 429);
    }
  }
}
