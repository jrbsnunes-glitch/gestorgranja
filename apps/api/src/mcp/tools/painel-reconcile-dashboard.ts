/**
 * Roda FinanceDashboardService.dashboard() com o relógio fixo.
 * O serviço não recebe data. RECONCILE_SERVICE aponta para o arquivo da
 * branch atual ou da worktree temporária do PR #1. Não grava nada.
 */
import { PrismaClient } from '../../generated/tenant-client';
import { pathToFileURL } from 'node:url';

const INSTANTES = [
  { nome: '15h Manaus', iso: '2026-12-10T19:00:00.000Z' },
  { nome: '21h Manaus', iso: '2026-12-11T01:00:00.000Z' },
];

function money(value: number): string {
  return value.toFixed(2);
}

async function withClock<T>(iso: string, work: () => Promise<T>): Promise<T> {
  const fixed = new Date(iso).getTime();
  const RealDate = Date;
  class Clock extends RealDate {
    constructor(...args: ConstructorParameters<typeof RealDate>) {
      if (args.length === 0) super(fixed);
      else super(...args);
    }

    static override now(): number {
      return fixed;
    }
  }
  globalThis.Date = Clock as DateConstructor;
  try {
    return await work();
  } finally {
    globalThis.Date = RealDate;
  }
}

async function main(): Promise<void> {
  const url = process.env.RECONCILE_DB_URL ?? '';
  const serviceFile = process.env.RECONCILE_SERVICE ?? '';
  const parsed = new URL(url);
  if (parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
    throw new Error('banco fora de localhost');
  }
  if (parsed.pathname !== '/gestorgranja_mcpreconcile') {
    throw new Error('banco diferente de gestorgranja_mcpreconcile');
  }
  const loaded = await import(pathToFileURL(serviceFile).href);
  const Service = loaded.FinanceDashboardService as new (
    tenants: { getClient: (slug: string) => Promise<PrismaClient> },
    budget: { listWithProgress: () => Promise<unknown[]> },
  ) => { dashboard: (user: { tenantSlug: string }) => Promise<{ payables: Record<string, number>; receivables: Record<string, number> }> };
  const db = new PrismaClient({ datasources: { db: { url } } });
  const service = new Service(
    { getClient: async () => db },
    { listWithProgress: async () => [] },
  );
  const user = { tenantSlug: 'mcpreconcile' };
  const cenarios = [];
  for (const instante of INSTANTES) {
    const dashboard = await withClock(instante.iso, () => service.dashboard(user));
    const lado = (row: Record<string, number>) => ({
      hoje: money(row.dueToday),
      atrasadas: money(row.overdue),
      vencendo_ate_7_dias_incluindo_hoje_e_atrasadas: money(row.dueNext7),
    });
    cenarios.push({
      instante: instante.nome,
      iso: instante.iso,
      pagar: lado(dashboard.payables),
      receber: lado(dashboard.receivables),
    });
  }
  await db.$disconnect();
  process.stdout.write(JSON.stringify({
    rotulo: process.env.RECONCILE_LABEL ?? '',
    fusoDoProcesso: Intl.DateTimeFormat().resolvedOptions().timeZone,
    cenarios,
  }));
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  process.stderr.write(message);
  process.exit(1);
});
