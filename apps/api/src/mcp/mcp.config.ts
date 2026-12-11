import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DEFAULT_BUSINESS_TZ } from '../common/calendar-date.util';

const DEFAULT_ORIGINS = ['https://claude.ai', 'https://claude.com'];

@Injectable()
export class McpConfig implements OnModuleInit {
  readonly enabled: boolean;
  readonly tenants: string[];
  readonly publicUrl: string;
  readonly audience: string;
  readonly issuer: string;
  readonly tokenSecret: string;
  readonly oauthClientId: string;
  readonly oauthClientSecret: string;
  readonly redirectUris: string[];
  readonly allowedOrigins: string[];
  readonly accessTtlMin: number;
  readonly refreshTtlDays: number;
  readonly rateLimitPerMin: number;
  readonly rateLimitIpPerMin: number;
  readonly maxRows: number;
  readonly maxRangeDays: number;
  readonly maxResponseKb: number;
  readonly requestTimeoutMs: number;
  readonly allowLoopback: boolean;
  readonly refreshReplayMs: number;
  readonly maxBodyBytes = 256 * 1024;
  readonly timeZone = DEFAULT_BUSINESS_TZ;

  constructor(private readonly config: ConfigService) {
    this.enabled = this.config.get<string>('MCP_ENABLED') === 'true';
    this.tenants = splitList(this.config.get<string>('MCP_ENABLED_TENANTS'));
    this.publicUrl = trimSlash(this.config.get<string>('MCP_PUBLIC_URL') ?? '');
    this.issuer = this.publicUrl;
    this.audience = this.publicUrl ? `${this.publicUrl}/mcp` : '';
    this.tokenSecret = this.config.get<string>('MCP_TOKEN_SECRET') ?? '';
    this.oauthClientId = this.config.get<string>('MCP_OAUTH_CLIENT_ID') ?? '';
    this.oauthClientSecret = this.config.get<string>('MCP_OAUTH_CLIENT_SECRET') ?? '';
    this.redirectUris = splitList(this.config.get<string>('MCP_OAUTH_REDIRECT_URIS'));
    const extraOrigins = splitList(this.config.get<string>('MCP_ALLOWED_ORIGINS'));
    this.allowedOrigins = [...new Set([...DEFAULT_ORIGINS, ...extraOrigins])];
    this.accessTtlMin = intEnv(this.config.get<string>('MCP_ACCESS_TTL_MIN'), 30);
    this.refreshTtlDays = intEnv(this.config.get<string>('MCP_REFRESH_TTL_DAYS'), 30);
    this.rateLimitPerMin = intEnv(this.config.get<string>('MCP_RATE_LIMIT_PER_MIN'), 60);
    // O Claude sai de IPs compartilhados da nuvem da Anthropic. O teto apertado é o do usuário.
    this.rateLimitIpPerMin = intEnv(this.config.get<string>('MCP_RATE_LIMIT_IP_PER_MIN'), 600);
    this.maxRows = intEnv(this.config.get<string>('MCP_MAX_ROWS'), 20);
    this.maxRangeDays = intEnv(this.config.get<string>('MCP_MAX_RANGE_DAYS'), 92);
    // https://claude.com/docs/connectors/building (11/12/2026): claude.ai e o
    // Desktop cortam o resultado em cerca de 150.000 caracteres e a chamada em
    // 240 s. O padrão de 32 KB existe por causa do custo de tokens do plano,
    // não por causa desse teto. 128 KB é o máximo que a API aceita.
    this.maxResponseKb = intEnv(this.config.get<string>('MCP_MAX_RESPONSE_KB'), 32);
    this.requestTimeoutMs = intEnv(this.config.get<string>('MCP_REQUEST_TIMEOUT_MS'), 230_000);
    this.allowLoopback = this.config.get<string>('MCP_ALLOW_LOOPBACK_REDIRECT') === 'true';
    this.refreshReplayMs = intEnv(this.config.get<string>('MCP_REFRESH_REPLAY_SECONDS'), 10) * 1000;
  }

  onModuleInit(): void {
    if (!this.enabled) return;
    const missing: string[] = [];
    if (!this.publicUrl) missing.push('MCP_PUBLIC_URL');
    if (this.tokenSecret.length < 32) missing.push('MCP_TOKEN_SECRET');
    if (!this.oauthClientId) missing.push('MCP_OAUTH_CLIENT_ID');
    if (!this.redirectUris.length) missing.push('MCP_OAUTH_REDIRECT_URIS');
    if (missing.length) {
      throw new Error(`MCP ligado com configuração incompleta: ${missing.join(', ')}`);
    }
    for (const name of [
      'accessTtlMin',
      'refreshTtlDays',
      'rateLimitPerMin',
      'rateLimitIpPerMin',
      'maxRows',
      'maxRangeDays',
      'maxResponseKb',
      'requestTimeoutMs',
    ] as const) {
      if (!Number.isFinite(this[name]) || this[name] <= 0) {
        throw new Error(`MCP ligado com limite inválido: ${name}`);
      }
    }
    if (this.maxResponseKb > 128) {
      throw new Error('MCP_MAX_RESPONSE_KB acima do máximo aceito (128)');
    }
    if (this.rateLimitIpPerMin < this.rateLimitPerMin) {
      throw new Error('MCP_RATE_LIMIT_IP_PER_MIN precisa ser pelo menos o limite por usuário');
    }
  }

  metadataUrl(): string {
    return `${this.publicUrl}/.well-known/oauth-protected-resource`;
  }

  tenantAllowed(slug: string): boolean {
    return this.tenants.includes(slug);
  }

  /** O operador ofereceu o conector a esta granja. A granja ainda precisa ligar o interruptor. */
  offeredTo(slug: string): boolean {
    return this.enabled && this.tenantAllowed(slug);
  }

  originAllowed(origin: string | undefined): boolean {
    if (!origin) return true;
    return this.allowedOrigins.includes(origin);
  }
}

function splitList(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  return raw
    .split(/[,\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function trimSlash(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

function intEnv(raw: string | undefined, fallback: number): number {
  if (raw == null || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : Number.NaN;
}
