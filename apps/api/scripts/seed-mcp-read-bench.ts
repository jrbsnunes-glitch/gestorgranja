/**
 * Carga sintética para medir as leituras do conector.
 * Não participa do deploy e recusa NODE_ENV=production.
 *
 *   MCP_BENCH_CONFIRM=local pnpm exec tsx scripts/seed-mcp-read-bench.ts
 *
 * Grava só no banco local gestorgranja_mcpbench.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { config } from 'dotenv';
import { PrismaClient } from '../src/generated/tenant-client';
import { addDays, manausToday } from '../src/mcp/tools/read/format';
import {
  alertasPendencias,
  caixaSituacao,
  contasContabeisListar,
  estoqueConsultar,
  lotesListar,
  painelFinanceiro,
  parceirosBuscar,
  producaoResumo,
  titulosListar,
  vendaDetalhe,
  vendasListar,
} from '../src/mcp/tools/read/queries';

config({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../.env') });

const BENCH_DB = 'gestorgranja_mcpbench';
const actor = { permissions: ['*'], barnIds: [] as string[] };
const limits = { maxRows: 20, maxRangeDays: 92, maxResponseKb: 32 };

function refuse(message: string): never {
  console.error(message);
  process.exit(1);
}

function assertLocalOnly(): string {
  if (process.env.NODE_ENV === 'production') {
    refuse('Recusado: este script não roda com NODE_ENV=production.');
  }
  if (process.env.MCP_BENCH_CONFIRM !== 'local') {
    refuse('Recusado. Rode com MCP_BENCH_CONFIRM=local. Não use em produção.');
  }
  const template = process.env.TENANT_DATABASE_URL;
  if (!template) refuse('TENANT_DATABASE_URL ausente.');
  let host = '';
  try {
    host = new URL(template).hostname;
  } catch {
    refuse('TENANT_DATABASE_URL inválida.');
  }
  if (host !== 'localhost' && host !== '127.0.0.1') {
    refuse(`Recusado: o banco ${host} não é local.`);
  }
  return template.replace(/\/[^/?]+(\?|$)/, `/${BENCH_DB}$1`);
}

function ensureDatabase(): void {
  const exists = spawnSync(
    'docker',
    ['exec', 'gestorgranja-postgres', 'psql', '-U', 'gestorgranja', '-d', 'postgres', '-tAc', `SELECT 1 FROM pg_database WHERE datname='${BENCH_DB}'`],
    { encoding: 'utf8' },
  );
  if (exists.status !== 0) refuse(exists.stderr || 'não foi possível consultar o Postgres local');
  if (exists.stdout.trim() === '1') return;
  const created = spawnSync(
    'docker',
    ['exec', 'gestorgranja-postgres', 'psql', '-U', 'gestorgranja', '-d', 'postgres', '-c', `CREATE DATABASE ${BENCH_DB} TEMPLATE gestorgranja_tenant_template`],
    { encoding: 'utf8' },
  );
  if (created.status !== 0) refuse(created.stderr || created.stdout || 'não foi possível criar o banco de teste');
}

async function seed(db: PrismaClient): Promise<void> {
  const payables = await db.accountPayable.count();
  if (payables >= 10_000) {
    console.log('carga já existe; medindo de novo');
    return;
  }
  const barn = await db.barn.create({ data: { code: 'BENCH', name: 'Galpão bench' } });
  const breed = await db.breedLineage.create({ data: { code: 'BENCH', name: 'Linhagem bench' } });
  const partner = await db.partner.create({
    data: { name: 'Cliente Bench', isCustomer: true, isSupplier: true, cnpj: '00000000000191' },
  });
  const account = await db.chartAccount.create({
    data: { code: '9.9.99', name: 'Conta bench', type: 'EXPENSE' },
  });
  await db.$executeRaw`
    INSERT INTO "FlockLot" (id, code, "barnId", "breedLineageId", "housingDate", "initialAgeWeeks", "housedQty", status)
    SELECT gen_random_uuid()::text, 'B' || i, ${barn.id}, ${breed.id}, DATE '2024-01-01', 20, 1000, 'ACTIVE'
    FROM generate_series(1, 50) AS i
  `;
  await db.$executeRaw`
    INSERT INTO "AccountPayable" (id, "controlNumber", "partnerId", "chartAccountId", description, amount, "amountPaid", "dueDate", "approvalStatus")
    SELECT gen_random_uuid()::text, 100000 + i, ${partner.id}, ${account.id}, 'titulo sintetico', 10.00, 0,
      DATE '2024-01-01' + (i % 1100), 'PENDING'
    FROM generate_series(1, 10000) AS i
  `;
  await db.$executeRaw`
    INSERT INTO "AccountReceivable" (id, "controlNumber", "partnerId", "chartAccountId", description, amount, "amountPaid", "dueDate", "approvalStatus")
    SELECT gen_random_uuid()::text, 200000 + i, ${partner.id}, ${account.id}, 'titulo sintetico', 15.00, 0,
      DATE '2024-01-01' + (i % 1100), 'PENDING'
    FROM generate_series(1, 10000) AS i
  `;
  const eggStart = addDays(manausToday(), -1999);
  await db.$executeRaw`
    INSERT INTO "DailyEggProduction" (id, "controlNumber", "flockLotId", date, extra, large, medium, small, cracked, dirty, deformed, discard, "updatedAt")
    SELECT gen_random_uuid()::text, 3000000 + row_number() OVER (), lot.id, ${eggStart}::date + d, 10, 20, 15, 5, 1, 1, 0, 0, NOW()
    FROM "FlockLot" lot
    CROSS JOIN generate_series(0, 1999) AS d
    WHERE lot."barnId" = ${barn.id}
  `;
  await db.$executeRaw`
    INSERT INTO "DailyMortality" (id, "controlNumber", "flockLotId", date, quantity, "updatedAt")
    SELECT gen_random_uuid()::text, 4000000 + row_number() OVER (), lot.id, ${eggStart}::date + d, 1, NOW()
    FROM "FlockLot" lot
    CROSS JOIN generate_series(0, 1999) AS d
    WHERE lot."barnId" = ${barn.id}
  `;
  await db.$executeRaw`
    INSERT INTO "SalesOrder" (id, "partnerId", "orderDate", status, "totalAmount")
    SELECT gen_random_uuid()::text, ${partner.id}, DATE '2025-01-01' + (i % 700), 'CONFIRMED', 25.00
    FROM generate_series(1, 5000) AS i
  `;
}

async function time(name: string, run: () => Promise<unknown>): Promise<void> {
  const start = performance.now();
  const payload = await run();
  const ms = Math.round(performance.now() - start);
  const bytes = Buffer.byteLength(JSON.stringify(payload));
  console.log(`${name}\t${ms} ms\t${bytes} bytes`);
}

async function explain(db: PrismaClient, title: string, sql: string): Promise<void> {
  const rows = await db.$queryRawUnsafe<Array<Record<string, string>>>(sql);
  console.log(`\n## ${title}`);
  for (const row of rows) console.log(row['QUERY PLAN']);
}

async function main(): Promise<void> {
  const url = assertLocalOnly();
  ensureDatabase();
  const db = new PrismaClient({ datasources: { db: { url } } });
  await db.$connect();
  const started = performance.now();
  await seed(db);
  console.log(`carga em ${Math.round(performance.now() - started)} ms`);
  const counts = {
    titulos: await db.accountPayable.count() + await db.accountReceivable.count(),
    postura: await db.dailyEggProduction.count(),
    mortalidade: await db.dailyMortality.count(),
    lotes: await db.flockLot.count(),
    vendas: await db.salesOrder.count(),
  };
  console.log(counts);
  const today = manausToday();
  const from = addDays(today, -91);
  const sale = await db.salesOrder.findFirst({ select: { id: true } });
  await time('painel_financeiro', () => painelFinanceiro(db as never, actor, limits));
  await time('titulos_listar', () => titulosListar(db as never, actor, limits, { tipo: 'pagar', vencimento_de: from, vencimento_ate: today }));
  await time('caixa_situacao', () => caixaSituacao(db as never, actor, limits));
  await time('producao_resumo', () => producaoResumo(db as never, actor, limits, { de: from, ate: today }));
  await time('lotes_listar', () => lotesListar(db as never, actor, limits));
  await time('estoque_consultar', () => estoqueConsultar(db as never, actor, limits));
  await time('vendas_listar', () => vendasListar(db as never, actor, limits, { de: from, ate: today }));
  if (sale) await time('venda_detalhe', () => vendaDetalhe(db as never, actor, limits, { id: sale.id }));
  await time('alertas_pendencias', () => alertasPendencias(db as never, actor, limits));
  await time('parceiros_buscar', () => parceirosBuscar(db as never, actor, limits, { tipo: 'cliente', busca: 'Bench' }));
  await time('contas_contabeis_listar', () => contasContabeisListar(db as never, actor, limits));

  await explain(db, 'titulos_listar', `
    EXPLAIN (ANALYZE, BUFFERS)
    SELECT id FROM "AccountPayable"
    WHERE "dueDate" >= DATE '${from}' AND "dueDate" <= DATE '${today}'
    ORDER BY "dueDate" ASC, id ASC
    LIMIT 21
  `);
  await explain(db, 'painel_financeiro atrasadas', `
    EXPLAIN (ANALYZE, BUFFERS)
    SELECT COALESCE(SUM(amount), 0), COALESCE(SUM("amountPaid"), 0)
    FROM "AccountPayable"
    WHERE "approvalStatus" NOT IN ('CANCELLED', 'PAID')
      AND "dueDate" < DATE '${today}'
  `);
  await explain(db, 'producao_resumo', `
    EXPLAIN (ANALYZE, BUFFERS)
    SELECT "flockLotId", SUM(extra), SUM(large), SUM(medium), SUM(small), SUM(cracked), SUM(dirty), SUM(deformed), SUM(discard)
    FROM "DailyEggProduction"
    WHERE "flockLotId" IN (SELECT id FROM "FlockLot" WHERE status = 'ACTIVE' ORDER BY code LIMIT 20)
      AND date >= DATE '${from}' AND date <= DATE '${today}'
    GROUP BY "flockLotId"
  `);
  await explain(db, 'pendencias de postura', `
    EXPLAIN (ANALYZE, BUFFERS)
    SELECT id FROM "DailyEggProduction" WHERE status = 'PENDING' LIMIT 21
  `);
  await db.$disconnect();
}

void main();
