import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { config } from 'dotenv';
import { PrismaClient } from '../../generated/tenant-client';
import { addDays } from './read/format';
import { painelFinanceiro } from './read/queries';

const here = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(here, '../../..');
const repoRoot = path.resolve(apiRoot, '../..');
config({ path: path.join(repoRoot, '.env') });

const DB_NAME = 'gestorgranja_mcpreconcile';
const WORKTREE = 'D:\\sistemas\\GestorGranja-reconcile';
const TEMP_BRANCH = 'tmp/reconcile-pr1';
const PR_BRANCH = 'fix/dashboard-fuso';
const FROM = '2026-11-20';
const TO = '2026-12-31';
const MANAUS_TODAY = '2026-12-10';
const limits = { maxRows: 20, maxRangeDays: 92, maxResponseKb: 32 };
const actor = { permissions: ['*'], barnIds: [] as string[] };

function valorDoDia(dayKey: string, kind: 'pagar' | 'receber'): number {
  const [, month, day] = dayKey.split('-').map(Number);
  const base = month * 100 + day;
  return kind === 'pagar' ? base : 50000 + base;
}

function days(from: string, to: string): string[] {
  const keys: string[] = [];
  for (let key = from; key <= to; key = addDays(key, 1)) keys.push(key);
  return keys;
}

function soma(keys: string[], kind: 'pagar' | 'receber'): string {
  return keys.reduce((total, key) => total + valorDoDia(key, kind), 0).toFixed(2);
}

function faixaEsperada(kind: 'pagar' | 'receber') {
  const keys = days(FROM, TO);
  const hoje = keys.filter((key) => key === MANAUS_TODAY);
  const seguintes = keys.filter((key) => key > MANAUS_TODAY && key <= addDays(MANAUS_TODAY, 7));
  const atrasadas = keys.filter((key) => key < MANAUS_TODAY);
  return {
    hoje: soma(hoje, kind),
    de_1_a_7_dias: soma(seguintes, kind),
    atrasadas: soma(atrasadas, kind),
    vencendo_ate_7_dias_incluindo_hoje_e_atrasadas: soma([...atrasadas, ...hoje, ...seguintes], kind),
  };
}

function localUrl(): string {
  if (process.env.NODE_ENV === 'production') throw new Error('recusado em produção');
  if (process.env.MCP_BENCH_CONFIRM !== 'local') throw new Error('defina MCP_BENCH_CONFIRM=local');
  const template = process.env.TENANT_DATABASE_URL;
  if (!template) throw new Error('TENANT_DATABASE_URL ausente');
  const url = new URL(template);
  if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') throw new Error('banco fora de localhost');
  url.pathname = `/${DB_NAME}`;
  return url.toString();
}

function ensureDatabase(): void {
  const exists = spawnSync(
    'docker',
    ['exec', 'gestorgranja-postgres', 'psql', '-U', 'gestorgranja', '-d', 'postgres', '-tAc', `SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'`],
    { encoding: 'utf8' },
  );
  if (exists.status !== 0) throw new Error(exists.stderr || 'não foi possível consultar o Postgres local');
  if (exists.stdout.trim() === '1') return;
  const created = spawnSync(
    'docker',
    ['exec', 'gestorgranja-postgres', 'psql', '-U', 'gestorgranja', '-d', 'postgres', '-c', `CREATE DATABASE ${DB_NAME} TEMPLATE gestorgranja_tenant_template`],
    { encoding: 'utf8' },
  );
  if (created.status !== 0) throw new Error(created.stderr || created.stdout || 'não foi possível criar o banco');
}

function git(args: string[], cwd: string): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || args.join(' '));
  return result.stdout.trim();
}

function ensurePrWorktree(prCommit: string): void {
  const hasBranch = spawnSync('git', ['rev-parse', '--verify', TEMP_BRANCH], { cwd: repoRoot, encoding: 'utf8' });
  if (hasBranch.status !== 0) git(['branch', TEMP_BRANCH, prCommit], repoRoot);
  else if (hasBranch.stdout.trim() !== prCommit) throw new Error(`${TEMP_BRANCH} não aponta para o PR #1`);
  if (!existsSync(WORKTREE)) git(['worktree', 'add', WORKTREE, TEMP_BRANCH], repoRoot);
  if (git(['rev-parse', 'HEAD'], WORKTREE) !== prCommit) throw new Error('worktree temporária saiu do commit do PR #1');
  const dirty = spawnSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd: WORKTREE, encoding: 'utf8' });
  if (dirty.stdout.trim()) throw new Error('a worktree do PR #1 tem alteração rastreada');
  const link = path.join(WORKTREE, 'apps', 'api', 'src', 'generated');
  const target = path.join(repoRoot, 'apps', 'api', 'src', 'generated');
  if (!existsSync(link)) {
    const junction = spawnSync('cmd', ['/c', 'mklink', '/J', link, target], { encoding: 'utf8' });
    if (junction.status !== 0) throw new Error(junction.stderr || junction.stdout || 'não foi possível ligar o client Prisma');
  }
}

async function seed(db: PrismaClient): Promise<void> {
  await db.accountPayable.deleteMany();
  await db.accountReceivable.deleteMany();
  const chart = await db.chartAccount.upsert({
    where: { code: 'MCP-RECON' },
    update: {},
    create: { code: 'MCP-RECON', name: 'Reconciliacao', type: 'EXPENSE' },
  });
  let partner = await db.partner.findFirst({ where: { name: 'Reconciliacao MCP' } });
  if (!partner) {
    partner = await db.partner.create({
      data: { name: 'Reconciliacao MCP', personType: 'PJ', isCustomer: true, isSupplier: true },
    });
  }
  const keys = days(FROM, TO);
  await db.accountPayable.createMany({
    data: keys.map((key, index) => ({
      controlNumber: 920000 + index,
      partnerId: partner.id,
      chartAccountId: chart.id,
      description: `pagar ${key}`,
      amount: valorDoDia(key, 'pagar'),
      amountPaid: 0,
      dueDate: new Date(`${key}T00:00:00.000Z`),
      approvalStatus: 'PENDING' as const,
    })),
  });
  await db.accountReceivable.createMany({
    data: keys.map((key, index) => ({
      controlNumber: 930000 + index,
      partnerId: partner.id,
      chartAccountId: chart.id,
      description: `receber ${key}`,
      amount: valorDoDia(key, 'receber'),
      amountPaid: 0,
      dueDate: new Date(`${key}T00:00:00.000Z`),
      approvalStatus: 'PENDING' as const,
    })),
  });
}

function runDashboard(label: string, serviceFile: string, url: string): {
  rotulo: string;
  fusoDoProcesso: string;
  cenarios: Array<{ instante: string; iso: string; pagar: Record<string, string>; receber: Record<string, string> }>;
} {
  const nodePath = [path.join(repoRoot, 'node_modules'), path.join(apiRoot, 'node_modules')].join(path.delimiter);
  const result = spawnSync('pnpm', ['exec', 'tsx', 'src/mcp/tools/painel-reconcile-dashboard.ts'], {
    cwd: apiRoot,
    encoding: 'utf8',
    shell: true,
    env: {
      ...process.env,
      TZ: 'UTC',
      NODE_PATH: nodePath,
      RECONCILE_DB_URL: url,
      RECONCILE_SERVICE: serviceFile,
      RECONCILE_LABEL: label,
    },
  });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || `painel ${label} falhou`);
  return JSON.parse(result.stdout);
}

function diaDoValor(total: string, kind: 'pagar' | 'receber'): string {
  const hits = days(FROM, TO).filter((key) => valorDoDia(key, kind).toFixed(2) === total);
  return hits.length === 1 ? hits[0] : 'não é um único dia';
}

describe('reconciliação do painel em UTC', () => {
  it('às 15h e às 21h de Manaus compara a ferramenta com o painel sem o PR #1 e com ele', async (t) => {
    if (process.env.MCP_BENCH_CONFIRM !== 'local' || process.env.NODE_ENV === 'production') {
      t.skip('sem a carga local');
      return;
    }
    assert.equal(Intl.DateTimeFormat().resolvedOptions().timeZone, 'UTC');
    assert.equal(new Date().getTimezoneOffset(), 0);
    assert.notEqual(valorDoDia('2026-12-09', 'pagar'), valorDoDia('2026-12-10', 'pagar'));
    assert.notEqual(valorDoDia('2026-12-10', 'pagar'), valorDoDia('2026-12-11', 'pagar'));
    const prCommit = git(['rev-parse', PR_BRANCH], repoRoot);
    const prStatus = spawnSync('git', ['status', '--porcelain', '--untracked-files=no'], {
      cwd: 'D:\\sistemas\\GestorGranja-fuso',
      encoding: 'utf8',
    });
    assert.equal(prStatus.status, 0);
    assert.equal(prStatus.stdout.trim(), '');
    ensurePrWorktree(prCommit);
    ensureDatabase();
    const url = localUrl();
    const db = new PrismaClient({ datasources: { db: { url } } });
    await seed(db);
    const ferramenta = [];
    for (const iso of ['2026-12-10T19:00:00.000Z', '2026-12-11T01:00:00.000Z']) {
      const payload = await painelFinanceiro(db as never, actor, limits, new Date(iso));
      ferramenta.push({
        iso,
        periodo: payload.periodo,
        pagar: payload.pagar,
        receber: payload.receber,
      });
    }
    await db.$disconnect();
    const semPr = runDashboard('sem-pr-1', path.join(apiRoot, 'src', 'finance', 'finance-dashboard.service.ts'), url);
    const comPr = runDashboard('com-pr-1', path.join(WORKTREE, 'apps', 'api', 'src', 'finance', 'finance-dashboard.service.ts'), url);
    const esperadoPagar = faixaEsperada('pagar');
    const esperadoReceber = faixaEsperada('receber');
    for (const item of ferramenta) {
      assert.equal(item.periodo, MANAUS_TODAY);
      assert.deepEqual(item.pagar, esperadoPagar);
      assert.deepEqual(item.receber, esperadoReceber);
    }
    assert.equal(semPr.fusoDoProcesso, 'UTC');
    assert.equal(comPr.fusoDoProcesso, 'UTC');
    assert.notEqual(semPr.cenarios[0].pagar.hoje, semPr.cenarios[1].pagar.hoje);
    assert.equal(comPr.cenarios[0].pagar.hoje, valorDoDia(MANAUS_TODAY, 'pagar').toFixed(2));
    assert.equal(comPr.cenarios[1].pagar.hoje, valorDoDia(MANAUS_TODAY, 'pagar').toFixed(2));
    assert.equal(comPr.cenarios[0].pagar.vencendo_ate_7_dias_incluindo_hoje_e_atrasadas, esperadoPagar.vencendo_ate_7_dias_incluindo_hoje_e_atrasadas);
    assert.equal(comPr.cenarios[1].pagar.vencendo_ate_7_dias_incluindo_hoje_e_atrasadas, esperadoPagar.vencendo_ate_7_dias_incluindo_hoje_e_atrasadas);
    assert.equal(comPr.cenarios[0].receber.vencendo_ate_7_dias_incluindo_hoje_e_atrasadas, esperadoReceber.vencendo_ate_7_dias_incluindo_hoje_e_atrasadas);
    assert.equal(comPr.cenarios[1].receber.vencendo_ate_7_dias_incluindo_hoje_e_atrasadas, esperadoReceber.vencendo_ate_7_dias_incluindo_hoje_e_atrasadas);
    const tabela = {
      processo: 'UTC',
      pr1: prCommit,
      valoresDistintosPorDia: true,
      ferramenta: ferramenta.map((item) => ({
        ...item,
        pagar_hoje_dia: MANAUS_TODAY,
      })),
      sem_pr_1: semPr.cenarios.map((item) => ({
        ...item,
        pagar_hoje_dia: diaDoValor(item.pagar.hoje, 'pagar'),
        receber_hoje_dia: diaDoValor(item.receber.hoje, 'receber'),
      })),
      com_pr_1: comPr.cenarios.map((item) => ({
        ...item,
        pagar_hoje_dia: diaDoValor(item.pagar.hoje, 'pagar'),
        receber_hoje_dia: diaDoValor(item.receber.hoje, 'receber'),
      })),
    };
    console.log(JSON.stringify(tabela));
    const tarde = tabela.sem_pr_1[0];
    const noite = tabela.sem_pr_1[1];
    assert.equal(tarde.pagar_hoje_dia, MANAUS_TODAY);
    assert.equal(tarde.pagar.vencendo_ate_7_dias_incluindo_hoje_e_atrasadas, esperadoPagar.vencendo_ate_7_dias_incluindo_hoje_e_atrasadas);
    assert.equal(tarde.receber.vencendo_ate_7_dias_incluindo_hoje_e_atrasadas, esperadoReceber.vencendo_ate_7_dias_incluindo_hoje_e_atrasadas);
    assert.equal(tarde.pagar.atrasadas, (Number(esperadoPagar.atrasadas) - valorDoDia('2026-12-09', 'pagar')).toFixed(2));
    assert.equal(tarde.receber.atrasadas, (Number(esperadoReceber.atrasadas) - valorDoDia('2026-12-09', 'receber')).toFixed(2));
    assert.equal(noite.pagar_hoje_dia, '2026-12-11');
    assert.equal(noite.receber_hoje_dia, '2026-12-11');
    assert.equal(
      noite.pagar.vencendo_ate_7_dias_incluindo_hoje_e_atrasadas,
      (Number(esperadoPagar.vencendo_ate_7_dias_incluindo_hoje_e_atrasadas) + valorDoDia('2026-12-18', 'pagar')).toFixed(2),
    );
    assert.equal(
      noite.receber.vencendo_ate_7_dias_incluindo_hoje_e_atrasadas,
      (Number(esperadoReceber.vencendo_ate_7_dias_incluindo_hoje_e_atrasadas) + valorDoDia('2026-12-18', 'receber')).toFixed(2),
    );
  });
});
