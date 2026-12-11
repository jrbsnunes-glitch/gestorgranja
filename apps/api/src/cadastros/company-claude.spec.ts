import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ConfigService } from '@nestjs/config';
import { ForbiddenException } from '@nestjs/common';
import { JwtPayload } from '../auth/jwt.strategy';
import { McpConfig } from '../mcp/mcp.config';
import { GeneralCadastrosService } from './general-cadastros.service';

function configOf(env: Record<string, string | undefined>): McpConfig {
  return new McpConfig({ get: (key: string) => env[key] } as ConfigService);
}

const admin = {
  sub: 'u1',
  username: 'admin',
  name: 'Ana',
  email: 'ana@granja.test',
  tenantSlug: 'demo',
  permissions: ['*'],
  roles: ['admin'],
  barnIds: [],
} as JwtPayload;

const user = {
  sub: 'u1',
  username: 'admin',
  name: 'Ana',
  email: 'ana@granja.test',
  tenantSlug: 'demo',
  permissions: ['cadastros.write'],
  roles: ['admin'],
  barnIds: [],
} as JwtPayload;

function companyService(enabled: boolean, _audits: unknown[] = []) {
  let company = {
    id: 'c1',
    legalName: 'Granja',
    cnpj: '00000000000000',
    tradeName: 'Granja',
    logoUrl: null as string | null,
    claudeConnectorEnabled: enabled,
  };
  const prisma = {
    company: {
      findFirst: async () => company,
      update: async ({ data }: { data: Partial<typeof company> }) => {
        company = { ...company, ...data };
        return company;
      },
      create: async () => company,
    },
  };
  return new GeneralCadastrosService(
    { getClient: async () => prisma } as never,
    configOf({ MCP_ENABLED: 'true', MCP_ENABLED_TENANTS: 'demo' }),
    { log: async () => undefined } as never,
    { revokeTenant: async () => undefined } as never,
  );
}

describe('interruptor do Claude', () => {
  it('quem não é administrador não liga nem desliga', async () => {
    const service = companyService(false, []);
    await assert.rejects(
      () => service.updateCompany(user, { claudeConnectorEnabled: true }),
      (error: unknown) => error instanceof ForbiddenException,
    );
  });

  it('grava auditoria e revoga os refresh ao desligar', async () => {
    const audits: Array<{ action: string; before: unknown; after: unknown; userId?: string }> = [];
    const revoked: string[] = [];
    let company = {
      id: 'c1',
      legalName: 'Granja',
      cnpj: '00000000000000',
      tradeName: 'Granja',
      logoUrl: null as string | null,
      claudeConnectorEnabled: true,
    };
    const prisma = {
      company: {
        findFirst: async () => company,
        update: async ({ data }: { data: Partial<typeof company> }) => {
          company = { ...company, ...data };
          return company;
        },
        create: async () => company,
      },
    };
    const service = new GeneralCadastrosService(
      { getClient: async () => prisma } as never,
      configOf({ MCP_ENABLED: 'true', MCP_ENABLED_TENANTS: 'demo' }),
      { log: async (entry: (typeof audits)[number]) => { audits.push(entry); } } as never,
      { revokeTenant: async (slug: string) => { revoked.push(slug); } } as never,
    );

    await service.updateCompany(admin, { claudeConnectorEnabled: false }, '127.0.0.1');

    assert.equal(company.claudeConnectorEnabled, false);
    assert.deepEqual(revoked, ['demo']);
    assert.equal(audits.length, 1);
    assert.equal(audits[0].action, 'disable');
    assert.equal(audits[0].userId, 'u1');
    assert.deepEqual(audits[0].before, { claudeConnectorEnabled: true });
    assert.deepEqual(audits[0].after, { claudeConnectorEnabled: false });
  });

  it('não revoga quando o valor não muda', async () => {
    const revoked: string[] = [];
    let company = {
      id: 'c1',
      legalName: 'Granja',
      cnpj: '00000000000000',
      tradeName: 'Granja',
      logoUrl: null as string | null,
      claudeConnectorEnabled: false,
    };
    const prisma = {
      company: {
        findFirst: async () => company,
        update: async ({ data }: { data: Partial<typeof company> }) => {
          company = { ...company, ...data };
          return company;
        },
        create: async () => company,
      },
    };
    const service = new GeneralCadastrosService(
      { getClient: async () => prisma } as never,
      configOf({ MCP_ENABLED: 'true', MCP_ENABLED_TENANTS: 'demo' }),
      { log: async () => { throw new Error('não deveria auditar'); } } as never,
      { revokeTenant: async (slug: string) => { revoked.push(slug); } } as never,
    );

    await service.updateCompany(user, { claudeConnectorEnabled: false });
    assert.deepEqual(revoked, []);
  });
});
