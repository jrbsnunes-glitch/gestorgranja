import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { JwtService } from '@nestjs/jwt';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { McpActorService } from './auth/mcp-actor.service';
import { McpTokenService } from './auth/mcp-token.service';
import { clientIp } from './client-ip';
import { McpConfig } from './mcp.config';
import { McpRateLimit } from './mcp-rate-limit';
import { redirectAllowed } from './oauth/redirect-uri';
import { assertAllowedResponse } from './tools/response-allowlist';
import { buildPing } from './tools/ping';

const SECRET = '0123456789abcdef0123456789abcdef';

function configOf(env: Record<string, string | undefined>): McpConfig {
  const config = { get: (key: string) => env[key] } as ConfigService;
  return new McpConfig(config);
}

function enabledEnv(extra: Record<string, string> = {}): McpConfig {
  return configOf({
    MCP_ENABLED: 'true',
    MCP_PUBLIC_URL: 'https://gestorgranja.com',
    MCP_TOKEN_SECRET: SECRET,
    MCP_OAUTH_CLIENT_ID: 'claude-granja',
    MCP_OAUTH_REDIRECT_URIS: 'https://claude.ai/api/mcp/auth_callback',
    MCP_ENABLED_TENANTS: 'aurora',
    MCP_RATE_LIMIT_PER_MIN: '2',
    ...extra,
  });
}

describe('MCP na subida', () => {
  it('desligado não exige segredo', () => {
    assert.doesNotThrow(() => configOf({ MCP_ENABLED: 'false' }).onModuleInit());
  });

  it('ligado sem segredo do token recusa iniciar', () => {
    assert.throws(() => enabledEnv({ MCP_TOKEN_SECRET: 'curto' }).onModuleInit(), /MCP_TOKEN_SECRET/);
  });

  it('ligado sem segredo do cliente OAuth inicia, porque o Claude pode usar só PKCE', () => {
    assert.doesNotThrow(() => enabledEnv({ MCP_OAUTH_CLIENT_SECRET: '' }).onModuleInit());
  });
});

describe('tenant e granja', () => {
  it('recusa tenant fora da lista a cada resolução', async () => {
    const actors = actorService({ license: 'ok', user: activeUser(), company: { claudeConnectorEnabled: true } });
    await assert.rejects(
      () => actors.resolve({ sub: 'u1', tenantSlug: 'demo' }),
      (error: unknown) => error instanceof ForbiddenException,
    );
  });

  it('recusa licença suspensa', async () => {
    const actors = actorService({ license: 'suspensa', user: activeUser(), company: { claudeConnectorEnabled: true } });
    await assert.rejects(() => actors.resolve({ sub: 'u1', tenantSlug: 'aurora' }), ForbiddenException);
  });

  it('recusa usuário inativo', async () => {
    const actors = actorService({
      license: 'ok',
      user: { ...activeUser(), isActive: false },
      company: { claudeConnectorEnabled: true },
    });
    await assert.rejects(() => actors.resolve({ sub: 'u1', tenantSlug: 'aurora' }), UnauthorizedException);
  });

  it('recusa senha pendente', async () => {
    const actors = actorService({
      license: 'ok',
      user: { ...activeUser(), mustChangePassword: true },
      company: { claudeConnectorEnabled: true },
    });
    await assert.rejects(() => actors.resolve({ sub: 'u1', tenantSlug: 'aurora' }), ForbiddenException);
  });

  it('recusa granja que não ligou o Claude', async () => {
    const actors = actorService({
      license: 'ok',
      user: activeUser(),
      company: { claudeConnectorEnabled: false, tradeName: 'Aurora', legalName: 'Aurora' },
    });
    await assert.rejects(
      () => actors.resolve({ sub: 'u1', tenantSlug: 'aurora' }),
      /desativado/,
    );
  });
});

describe('token', () => {
  it('token do painel, assinado com outro segredo, não vale', async () => {
    const tokens = tokenService();
    const painel = new JwtService({ secret: 'outro-segredo-outro-segredo-outro' });
    const header = `Bearer ${painel.sign({ sub: 'u1', tenantSlug: 'aurora' })}`;
    await assert.rejects(() => tokens.verify(header), UnauthorizedException);
  });

  it('emite e confere o token do conector, sem rota solta de geração', async () => {
    const tokens = tokenService();
    const raw = tokens.issueAccess({ sub: 'u1', tenantSlug: 'aurora' });
    const claims = await tokens.verify(`Bearer ${raw}`);
    assert.equal(claims.sub, 'u1');
    assert.equal(claims.tenantSlug, 'aurora');
  });
});

describe('limites', () => {
  it('o teto do usuário é o principal e não consome o teto de IP', () => {
    const rate = new McpRateLimit(enabledEnv({ MCP_RATE_LIMIT_IP_PER_MIN: '5' }));
    rate.consumeUser('u1');
    rate.consumeUser('u1');
    assert.throws(() => rate.consumeUser('u1'));
    assert.doesNotThrow(() => rate.consumeIp('1.2.3.4'));
    for (let i = 0; i < 4; i += 1) rate.consumeIp('1.2.3.4');
    assert.throws(() => rate.consumeIp('1.2.3.4'));
  });

  it('rejeita resposta acima de 128 KB e usa 32 KB e 20 linhas como padrão', () => {
    const config = enabledEnv();
    assert.equal(config.maxResponseKb, 32);
    assert.equal(config.maxRows, 20);
    assert.equal(config.rateLimitIpPerMin, 600);
    assert.doesNotThrow(() => enabledEnv({ MCP_MAX_RESPONSE_KB: '128' }).onModuleInit());
    assert.throws(() => enabledEnv({ MCP_MAX_RESPONSE_KB: '129' }).onModuleInit(), /128/);
  });

  it('atrás do Nginx usa o IP real; conexão direta ignora cabeçalho forjado', () => {
    const behind = { socket: { remoteAddress: '127.0.0.1' }, header: () => '200.1.1.1', ip: '127.0.0.1' } as unknown as Request;
    assert.equal(clientIp(behind), '200.1.1.1');
    const direct = { socket: { remoteAddress: '198.51.100.8' }, header: () => '1.1.1.1', ip: '198.51.100.8' } as unknown as Request;
    assert.equal(clientIp(direct), '198.51.100.8');
  });

  it('origem estranha é recusada e ausência de origem não', () => {
    const config = enabledEnv();
    assert.equal(config.originAllowed('https://evil.example'), false);
    assert.equal(config.originAllowed(undefined), true);
    assert.equal(config.originAllowed('https://claude.ai'), true);
  });

  it('argumento tenant no ping é recusado', () => {
    const payload = buildPing({ tenantName: 'Aurora', userName: 'Ana', roles: ['admin'] });
    assert.throws(() => assertAllowedResponse('ping', { ...payload, tenant: 'outro' }));
  });

  it('compara o retorno por igualdade e deixa o loopback desligado', () => {
    const allowed = ['https://claude.ai/api/mcp/auth_callback'];
    assert.equal(redirectAllowed('https://claude.ai/api/mcp/auth_callback', allowed), true);
    assert.equal(redirectAllowed('https://claude.ai/api/mcp/auth_callback/extra', allowed), false);
    assert.equal(redirectAllowed('http://127.0.0.1:3118/callback', allowed), false);
    assert.equal(redirectAllowed('http://127.0.0.1:3118/callback', allowed, true), true);
    assert.equal(redirectAllowed('https://evil.example/callback', allowed, true), false);
  });
});

function tokenService(): McpTokenService {
  return new McpTokenService(new JwtService({ secret: SECRET }), enabledEnv());
}

function activeUser() {
  return {
    id: 'u1',
    name: 'Ana',
    isActive: true,
    mustChangePassword: false,
    roleAssignments: [
      { role: { name: 'admin', permissions: [{ permission: { code: '*' } }] } },
    ],
  };
}

function actorService(opts: {
  license: 'ok' | 'suspensa';
  user: ReturnType<typeof activeUser> | null;
  company: { claudeConnectorEnabled: boolean; tradeName?: string; legalName?: string } | null;
}): McpActorService {
  const tenants = {
    assertLicenseActive: async () => {
      if (opts.license === 'suspensa') throw new Error('suspensa');
    },
    getBySlug: async () => ({ companyName: 'Aurora' }),
  };
  const prisma = {
    user: { findUnique: async () => opts.user },
    company: { findFirst: async () => opts.company },
  };
  return new McpActorService(enabledEnv(), tenants as never, { getClient: async () => prisma } as never);
}
