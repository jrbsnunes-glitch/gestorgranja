import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { AuthService } from '../../auth/auth.service';
import { CentralPrismaService } from '../../prisma/central-prisma.service';
import { TenantPrismaService } from '../../prisma/tenant-prisma.service';
import { McpTokenService } from '../auth/mcp-token.service';
import { McpConfig } from '../mcp.config';
import { consentMatches, signConsent } from './consent-csrf';
import { OAuthLoginLock } from './login-lock';
import { RefreshReplay } from './refresh-replay';
import { redirectAllowed, redirectHost, withAuthResult } from './redirect-uri';

const CODE_TTL_MS = 10 * 60 * 1000;

export type AuthorizeQuery = {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  codeChallengeMethod: string;
};

@Injectable()
export class OAuthService {
  private readonly logger = new Logger(OAuthService.name);
  private readonly lock = new OAuthLoginLock();
  private replayStore?: RefreshReplay;

  private replayWindow(): RefreshReplay {
    this.replayStore ??= new RefreshReplay(this.config.refreshReplayMs);
    return this.replayStore;
  }

  constructor(
    private readonly config: McpConfig,
    private readonly auth: AuthService,
    private readonly tokens: McpTokenService,
    private readonly central: CentralPrismaService,
    private readonly tenantPrisma: TenantPrismaService,
  ) {}

  validateAuthorizeQuery(query: AuthorizeQuery): string | null {
    if (query.clientId !== this.config.oauthClientId) return 'Aplicativo não reconhecido.';
    if (!query.state.trim() || query.state.length > 512) return 'Falta o state da conexão.';
    if (query.codeChallengeMethod !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(query.codeChallenge)) {
      return 'A conexão precisa do PKCE S256.';
    }
    if (!redirectAllowed(query.redirectUri, this.config.redirectUris, this.config.allowLoopback)) {
      return 'Retorno não permitido.';
    }
    return null;
  }

  consentToken(query: AuthorizeQuery): string {
    return signConsent(this.config.tokenSecret, query);
  }

  lockedSlug(): string | null {
    return this.config.tenants.length === 1 ? this.config.tenants[0] : null;
  }

  async loginAndRedirect(input: AuthorizeQuery & {
    tenantSlug: string;
    username: string;
    password: string;
    csrf: string;
    ip: string;
  }): Promise<{ ok: true; location: string } | { ok: false; message: string }> {
    const invalid = this.validateAuthorizeQuery(input);
    if (invalid) {
      this.log('authorize', input.clientId, input.redirectUri, 'recusado');
      return { ok: false, message: invalid };
    }
    if (!consentMatches(this.config.tokenSecret, input.csrf, input)) {
      this.log('authorize', input.clientId, input.redirectUri, 'csrf');
      return { ok: false, message: 'Formulário expirado. Comece a conexão de novo.' };
    }
    const accountKey = `user:${input.tenantSlug.trim().toLowerCase()}:${input.username.trim().toLowerCase()}`;
    const ipKey = `ip:${input.ip}`;
    if (this.lock.blocked(accountKey) || this.lock.blocked(ipKey)) {
      this.log('authorize', input.clientId, input.redirectUri, 'bloqueado');
      return { ok: false, message: 'Muitas tentativas. Aguarde 15 minutos.' };
    }
    const slug = input.tenantSlug.trim();
    const only = this.lockedSlug();
    if ((only && slug !== only) || !this.config.tenantAllowed(slug)) {
      this.lock.fail(accountKey);
      this.lock.fail(ipKey);
      this.log('authorize', input.clientId, input.redirectUri, 'granja-fora');
      return { ok: false, message: 'Credenciais inválidas' };
    }

    let session: Awaited<ReturnType<AuthService['login']>>;
    try {
      session = await this.auth.login({
        tenantSlug: slug,
        username: input.username,
        password: input.password,
      });
    } catch {
      this.lock.fail(accountKey);
      this.lock.fail(ipKey);
      this.log('authorize', input.clientId, input.redirectUri, 'credencial');
      return { ok: false, message: 'Credenciais inválidas' };
    }
    this.lock.clear(accountKey);
    if (session.mustChangePassword) {
      return { ok: false, message: 'Defina uma nova senha no painel antes de conectar o Claude.' };
    }

    const prisma = await this.tenantPrisma.getClient(slug);
    const company = await prisma.company.findFirst({ select: { claudeConnectorEnabled: true } });
    if (!company?.claudeConnectorEnabled) {
      this.log('authorize', input.clientId, input.redirectUri, 'desativado', input.tenantSlug, session.user.id);
      return {
        ok: false,
        message: 'O Claude está desativado nesta granja. Quem administra pode ligar em Dados da empresa.',
      };
    }

    const raw = randomBytes(32).toString('base64url');
    await this.central.mcpAuthCode.create({
      data: {
        codeHash: sha256(raw),
        clientId: input.clientId,
        userId: session.user.id,
        tenantSlug: slug,
        redirectUri: input.redirectUri,
        codeChallenge: input.codeChallenge,
        expiresAt: new Date(Date.now() + CODE_TTL_MS),
      },
    });
    this.log('authorize', input.clientId, input.redirectUri, 'ok', slug, session.user.id);
    return { ok: true, location: withAuthResult(input.redirectUri, raw, input.state, this.config.issuer) };
  }

  async exchange(body: Record<string, string>): Promise<Record<string, unknown>> {
    const clientId = body.client_id ?? '';
    const grant = body.grant_type ?? '';
    if (clientId !== this.config.oauthClientId) {
      this.log('token', clientId, body.redirect_uri ?? '', 'cliente');
      throw new OAuthError('invalid_client');
    }
    if (this.config.oauthClientSecret && !safeEqual(body.client_secret ?? '', this.config.oauthClientSecret)) {
      this.log('token', clientId, body.redirect_uri ?? '', 'segredo');
      throw new OAuthError('invalid_client');
    }

    if (grant === 'authorization_code') {
      return this.exchangeCode(body);
    }
    if (grant === 'refresh_token') {
      return this.exchangeRefresh(body);
    }
    throw new OAuthError('unsupported_grant_type');
  }

  async revoke(rawToken: string): Promise<void> {
    if (!rawToken) return;
    const row = await this.central.mcpRefreshToken.findUnique({ where: { tokenHash: sha256(rawToken) } });
    if (!row || row.revokedAt) return;
    await this.central.mcpRefreshToken.updateMany({
      where: { userId: row.userId, tenantSlug: row.tenantSlug, clientId: row.clientId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    this.log('revoke', row.clientId, '', 'ok', row.tenantSlug, row.userId);
  }

  private async exchangeCode(body: Record<string, string>): Promise<Record<string, unknown>> {
    const redirectUri = body.redirect_uri ?? '';
    const raw = body.code ?? '';
    const verifier = body.code_verifier ?? '';
    if (!raw || !verifier || !redirectAllowed(redirectUri, this.config.redirectUris, this.config.allowLoopback)) {
      throw new OAuthError('invalid_grant');
    }
    const row = await this.central.mcpAuthCode.findUnique({ where: { codeHash: sha256(raw) } });
    if (!row || row.usedAt || row.expiresAt.getTime() < Date.now() || row.redirectUri !== redirectUri) {
      this.log('token', body.client_id ?? '', redirectUri, 'codigo');
      throw new OAuthError('invalid_grant');
    }
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    if (!safeEqual(challenge, row.codeChallenge)) {
      this.log('token', row.clientId, redirectUri, 'pkce', row.tenantSlug, row.userId);
      throw new OAuthError('invalid_grant');
    }
    const consumed = await this.central.mcpAuthCode.updateMany({
      where: { id: row.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (consumed.count !== 1) throw new OAuthError('invalid_grant');
    const issued = await this.issuePair(row.userId, row.tenantSlug, row.clientId);
    this.log('token', row.clientId, redirectUri, 'ok', row.tenantSlug, row.userId);
    return issued;
  }

  private async exchangeRefresh(body: Record<string, string>): Promise<Record<string, unknown>> {
    const raw = body.refresh_token ?? '';
    const hash = raw ? sha256(raw) : '';
    const repeated = hash ? this.replayWindow().take(hash) : null;
    if (repeated) {
      this.log('token', body.client_id ?? '', '', 'refresh-repetido');
      return repeated;
    }
    const row = hash
      ? await this.central.mcpRefreshToken.findUnique({ where: { tokenHash: hash } })
      : null;
    if (!row || row.expiresAt.getTime() < Date.now()) {
      this.log('token', body.client_id ?? '', '', 'refresh');
      throw new OAuthError('invalid_grant');
    }
    if (row.revokedAt) {
      const again = this.replayWindow().take(hash);
      if (again) return again;
      await this.central.mcpRefreshToken.updateMany({
        where: { userId: row.userId, tenantSlug: row.tenantSlug, clientId: row.clientId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      this.log('token', row.clientId, '', 'refresh-reuso', row.tenantSlug, row.userId);
      throw new OAuthError('invalid_grant');
    }
    const claimed = await this.central.mcpRefreshToken.updateMany({
      where: { id: row.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (claimed.count !== 1) {
      const again = this.replayWindow().take(hash);
      if (again) return again;
      throw new OAuthError('invalid_grant');
    }
    const issued = await this.issuePair(row.userId, row.tenantSlug, row.clientId, row.connectedAt);
    this.replayWindow().remember(hash, issued);
    this.log('token', row.clientId, '', 'refresh-ok', row.tenantSlug, row.userId);
    return issued;
  }

  private async issuePair(userId: string, tenantSlug: string, clientId: string, connectedAt?: Date) {
    const access = this.tokens.issueAccess({ sub: userId, tenantSlug });
    const refresh = randomBytes(32).toString('base64url');
    await this.central.mcpRefreshToken.create({
      data: {
        tokenHash: sha256(refresh),
        clientId,
        userId,
        tenantSlug,
        connectedAt: connectedAt ?? new Date(),
        lastUsedAt: connectedAt ? new Date() : null,
        expiresAt: new Date(Date.now() + this.config.refreshTtlDays * 86_400_000),
      },
    });
    return {
      access_token: access,
      token_type: 'Bearer',
      expires_in: this.config.accessTtlMin * 60,
      refresh_token: refresh,
    };
  }

  private log(step: string, clientId: string, redirectUri: string, result: string, tenant?: string, userId?: string) {
    this.logger.log(
      `${step} client=${clientId || '-'} host=${redirectHost(redirectUri) || '-'} result=${result} tenant=${tenant || '-'} user=${userId || '-'}`,
    );
  }
}

export class OAuthError extends Error {
  constructor(readonly oauthError: string) {
    super(oauthError);
  }
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
