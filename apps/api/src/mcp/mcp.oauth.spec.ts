import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { JwtService } from '@nestjs/jwt';
import { UnauthorizedException } from '@nestjs/common';
import { assertPanelToken } from '../auth/panel-token';
import { McpTokenService } from './auth/mcp-token.service';
import { mcpCallAllowed, McpConnectionService } from './connections/mcp-connection.service';
import { McpConfig } from './mcp.config';
import { applyConsentHeaders } from './oauth/consent-headers';
import { consentMatches, signConsent } from './oauth/consent-csrf';
import { OAuthLoginLock } from './oauth/login-lock';
import { RefreshReplay } from './oauth/refresh-replay';
import { renderAuthorizePage } from './oauth/oauth-page';
import { redirectAllowed, withAuthResult } from './oauth/redirect-uri';
import { OAuthError, OAuthService } from './oauth/oauth.service';
import { createHash, randomBytes } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';

const SECRET = '0123456789abcdef0123456789abcdef';
const PANEL = 'painel-secret-painel-secret-painel';

function configOf(env: Record<string, string | undefined>): McpConfig {
  return new McpConfig({ get: (key: string) => env[key] } as ConfigService);
}

function tokenService(config: McpConfig): McpTokenService {
  return new McpTokenService(new JwtService({ secret: SECRET }), config);
}

describe('token MCP no painel', () => {
  it('o segredo do painel recusa o token do conector', async () => {
    const mcp = new McpTokenService(
      new JwtService({ secret: SECRET }),
      configOf({
        MCP_ENABLED: 'true',
        MCP_PUBLIC_URL: 'https://gestorgranja.com',
        MCP_TOKEN_SECRET: SECRET,
        MCP_OAUTH_CLIENT_ID: 'claude',
        MCP_OAUTH_REDIRECT_URIS: 'https://claude.ai/api/mcp/auth_callback',
      }),
    );
    const raw = mcp.issueAccess({ sub: 'u1', tenantSlug: 'aurora' });
    const panel = new JwtService({ secret: PANEL });
    await assert.rejects(() => panel.verifyAsync(raw), /invalid signature|jwt/i);
  });

  it('audiência /mcp é recusada mesmo se a assinatura fosse a do painel', () => {
    assert.throws(
      () => assertPanelToken({ aud: 'https://gestorgranja.com/mcp' }),
      (error: unknown) => error instanceof UnauthorizedException,
    );
    assert.doesNotThrow(() => assertPanelToken({}));
  });
});

describe('login OAuth', () => {
  it('bloqueia depois de cinco tentativas', () => {
    const lock = new OAuthLoginLock();
    for (let attempt = 0; attempt < 4; attempt += 1) lock.fail('user:aurora:ana');
    assert.equal(lock.blocked('user:aurora:ana'), false);
    lock.fail('user:aurora:ana');
    assert.equal(lock.blocked('user:aurora:ana'), true);
    lock.clear('user:aurora:ana');
    assert.equal(lock.blocked('user:aurora:ana'), false);
  });

  it('o formulário exige o token CSRF preso ao state', () => {
    const fields = {
      clientId: 'claude',
      redirectUri: 'https://claude.ai/api/mcp/auth_callback',
      state: 'estado-1',
      codeChallenge: 'a'.repeat(43),
    };
    const token = signConsent(SECRET, fields);
    assert.equal(consentMatches(SECRET, token, fields), true);
    assert.equal(consentMatches(SECRET, token, { ...fields, state: 'outro' }), false);
    assert.equal(consentMatches(SECRET, 'falso', fields), false);
  });

  it('devolve o state sem alteração e o iss do emissor', () => {
    const state = 'abc def&x=1';
    const location = withAuthResult(
      'https://claude.ai/api/mcp/auth_callback',
      'codigo',
      state,
      'https://gestorgranja.com',
    );
    const url = new URL(location);
    assert.equal(url.searchParams.get('state'), state);
    assert.equal(url.searchParams.get('iss'), 'https://gestorgranja.com');
  });

  it('a tela de consentimento não entra em frame nem em cache', () => {
    const headers = new Map<string, string>();
    applyConsentHeaders({ setHeader: (name, value) => headers.set(name, value) });
    assert.equal(headers.get('Content-Security-Policy'), "frame-ancestors 'none'");
    assert.equal(headers.get('X-Frame-Options'), 'DENY');
    assert.equal(headers.get('Cache-Control'), 'no-store');
    assert.equal(headers.get('Referrer-Policy'), 'no-referrer');
  });

  it('repetir o refresh dentro da janela devolve a mesma resposta', () => {
    const replay = new RefreshReplay(10_000);
    const now = 1_000;
    replay.remember('hash', { refresh_token: 'novo' }, now);
    assert.deepEqual(replay.take('hash', now + 9_999), { refresh_token: 'novo' });
    assert.equal(replay.take('hash', now + 10_000), null);
  });

  it('loopback só entra quando a variável permite', () => {
    const allowed = ['https://claude.ai/api/mcp/auth_callback'];
    assert.equal(redirectAllowed('http://localhost:43111/callback', allowed, false), false);
    assert.equal(redirectAllowed('http://127.0.0.1:43111/callback', allowed, true), true);
    assert.equal(redirectAllowed('http://127.0.0.1:43111/oauth/callback', allowed, true), false);
  });

  it('trava o slug quando a lista tem uma granja', () => {
    const html = renderAuthorizePage({
      clientId: 'claude',
      redirectUri: 'https://claude.ai/api/mcp/auth_callback',
      redirectHost: 'claude.ai',
      state: 's',
      codeChallenge: 'a'.repeat(43),
      csrf: 'tok',
      lockedSlug: 'aurora',
      loopback: false,
    });
    assert.match(html, /name="tenantSlug" value="aurora" readonly/);
    assert.match(html, /name="csrf" value="tok"/);
  });
});

describe('revogação pelo endpoint', () => {
  it('depois de revogar, o refresh e o acesso falham', async () => {
    const raw = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(raw).digest('hex');
    const rows = [
      {
        id: 'r1',
        tokenHash: hash,
        clientId: 'claude',
        userId: 'u1',
        tenantSlug: 'demo',
        expiresAt: new Date(Date.now() + 86_400_000),
        revokedAt: null as Date | null,
        connectedAt: new Date(),
        lastUsedAt: null as Date | null,
      },
    ];
    const central = {
      mcpRefreshToken: {
        findUnique: async ({ where }: { where: { tokenHash: string } }) =>
          rows.find((row) => row.tokenHash === where.tokenHash) ?? null,
        updateMany: async ({
          where,
          data,
        }: {
          where: { userId?: string; tenantSlug?: string; clientId?: string; revokedAt: null };
          data: { revokedAt: Date };
        }) => {
          let count = 0;
          for (const row of rows) {
            const sameFamily =
              row.userId === (where.userId ?? row.userId) &&
              row.tenantSlug === (where.tenantSlug ?? row.tenantSlug) &&
              row.clientId === (where.clientId ?? row.clientId) &&
              row.revokedAt == null;
            if (sameFamily) {
              row.revokedAt = data.revokedAt;
              count += 1;
            }
          }
          return { count };
        },
        create: async () => {
          throw new Error('não emite outro refresh neste teste');
        },
      },
    };
    const config = configOf({
      MCP_ENABLED: 'true',
      MCP_PUBLIC_URL: 'https://gestorgranja.com',
      MCP_TOKEN_SECRET: SECRET,
      MCP_OAUTH_CLIENT_ID: 'claude',
      MCP_OAUTH_REDIRECT_URIS: 'https://claude.ai/api/mcp/auth_callback',
    });
    const oauth = new OAuthService(config, {} as never, tokenService(config), central as never, {} as never);
    await oauth.revoke(raw);
    await assert.rejects(
      () => oauth.exchange({ grant_type: 'refresh_token', client_id: 'claude', refresh_token: raw }),
      (error: unknown) => error instanceof OAuthError,
    );
    assert.equal(mcpCallAllowed(true, rows.some((row) => row.revokedAt == null)), false);
  });
});

describe('revogação', () => {
  it('desligar a granja e revogar o refresh impedem a próxima chamada', async () => {
    const rows = [
      { tenantSlug: 'demo', userId: 'u1', revokedAt: null as Date | null, expiresAt: new Date(Date.now() + 60_000) },
    ];
    const central = {
      mcpRefreshToken: {
        updateMany: async ({ where, data }: { where: { tenantSlug: string; revokedAt: null }; data: { revokedAt: Date } }) => {
          for (const row of rows) {
            if (row.tenantSlug === where.tenantSlug && row.revokedAt == null) row.revokedAt = data.revokedAt;
          }
          return { count: 1 };
        },
        count: async ({ where }: { where: { tenantSlug: string; userId: string; revokedAt: null } }) =>
          rows.filter((row) => row.tenantSlug === where.tenantSlug && row.userId === where.userId && row.revokedAt == null).length,
      },
    };
    const service = new McpConnectionService(central as never, {} as never);
    assert.equal(await service.hasActive('demo', 'u1'), true);
    await service.revokeTenant('demo');
    assert.equal(await service.hasActive('demo', 'u1'), false);
    assert.equal(mcpCallAllowed(false, true), false);
    assert.equal(mcpCallAllowed(true, false), false);
  });
});
