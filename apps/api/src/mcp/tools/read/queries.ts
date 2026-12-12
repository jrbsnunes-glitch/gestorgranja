/**
 * Leituras do conector. Não alteram os serviços do painel.
 * Galpões: barnIds vazio significa todos, como o painel (filterLotsByBarnScope).
 * Permissões são as das rotas do painel. O curinga * sempre passa.
 * Totais saem de aggregate/groupBy no banco.
 */
import { NotFoundException } from '@nestjs/common';
import { dayKeysDiff, monthDayKeysInTz, prismaDateToDayKey, zonedDayEndExclusiveUtc, zonedDayStartUtc } from '../../../common/calendar-date.util';
import { computeFlockBalance } from '../../../production/flock-balance.util';
import { summarizeCashSession } from '../../../cash/cash-session-summary.util';
import { FlockMovementType } from '../../../generated/tenant-client';
import { assertAllowedResponse, assertRows } from '../response-allowlist';
import {
  AVISO,
  addDays,
  afterCursor,
  assertAny,
  assertRange,
  barnFilter,
  clip,
  dayRange,
  DEFAULT_BUSINESS_TZ,
  manausToday,
  money,
  nextCursor,
  num,
  pack,
  page,
  partnerDocument,
  prismaDateOnly,
  qty,
  ReadActor,
} from './format';

type Agg = { _sum: Record<string, unknown> };
type Model = {
  // any deixa o cliente Prisma encaixar sem alterar os serviços existentes.
  aggregate: (args: any) => Promise<Agg>;
  findMany: (args: any) => Promise<any[]>;
  groupBy: (args: any) => Promise<any[]>;
  findUnique: (args: any) => Promise<any>;
  findFirst: (args: any) => Promise<any>;
};

export type ReadDb = {
  accountPayable: Model;
  accountReceivable: Model;
  cashRegisterSession: Model;
  cashMovement: Model;
  flockLot: Model;
  dailyEggProduction: Model;
  dailyMortality: Model;
  dailyFeedConsumption: Model;
  flockMovement: Model;
  product: Model;
  stockMovement: Model;
  salesOrder: Model;
  alert: Model;
  operationalOccurrence: Model;
  partner: Model;
  chartAccount: Model;
};

export type ReadLimits = { maxRows: number; maxRangeDays: number; maxResponseKb: number };

const OPEN = { approvalStatus: { notIn: ['CANCELLED', 'PAID'] } };

const FAIXAS =
  'hoje é o dia em America/Manaus. de_1_a_7_dias vai do dia seguinte até o 7º dia. atrasadas são os vencimentos anteriores. As três faixas não se sobrepõem. vencendo_ate_7_dias_incluindo_hoje_e_atrasadas soma as três.';

async function openSum(model: Model, where: Record<string, unknown>): Promise<string> {
  const row = await model.aggregate({ where: { ...OPEN, ...where }, _sum: { amount: true, amountPaid: true } });
  return money(num(row._sum.amount) - num(row._sum.amountPaid));
}

function faixas(hoje: string, seguintes: string, atrasadas: string) {
  return {
    hoje,
    de_1_a_7_dias: seguintes,
    atrasadas,
    vencendo_ate_7_dias_incluindo_hoje_e_atrasadas: money(num(hoje) + num(seguintes) + num(atrasadas)),
  };
}

export async function painelFinanceiro(db: ReadDb, actor: ReadActor, limits: ReadLimits, now = new Date()) {
  assertAny(actor, ['finance.write', 'reports.read'], 'painel_financeiro');
  const today = manausToday(now);
  const todayWhere = { dueDate: prismaDateOnly(today) };
  const ahead = { dueDate: { gt: prismaDateOnly(today), lte: prismaDateOnly(addDays(today, 7)) } };
  const late = { dueDate: { lt: prismaDateOnly(today) } };
  const [pagarHoje, pagar7, pagarAtraso, receberHoje, receber7, receberAtraso] = await Promise.all([
    openSum(db.accountPayable, todayWhere),
    openSum(db.accountPayable, ahead),
    openSum(db.accountPayable, late),
    openSum(db.accountReceivable, todayWhere),
    openSum(db.accountReceivable, ahead),
    openSum(db.accountReceivable, late),
  ]);
  const payload = {
    periodo: today,
    fuso: DEFAULT_BUSINESS_TZ,
    moeda: 'BRL',
    definicao: FAIXAS,
    pagar: faixas(pagarHoje, pagar7, pagarAtraso),
    receber: faixas(receberHoje, receber7, receberAtraso),
    truncated: false,
    aviso: null,
  };
  assertAllowedResponse('painel_financeiro', payload);
  return pack(payload, limits.maxResponseKb);
}

function titleWhere(input: {
  situacao?: 'abertos' | 'pagos' | 'cancelados';
  parceiro?: string;
  vencimento_de?: string;
  vencimento_ate?: string;
}, limits: ReadLimits, today: string) {
  const from = input.vencimento_de ?? today;
  const to = input.vencimento_ate ?? from;
  assertRange(from, to, limits.maxRangeDays);
  const where: Record<string, unknown> = { dueDate: dayRange(from, to) };
  if (input.situacao === 'abertos') Object.assign(where, OPEN);
  if (input.situacao === 'pagos') where.approvalStatus = 'PAID';
  if (input.situacao === 'cancelados') where.approvalStatus = 'CANCELLED';
  if (input.parceiro) where.partner = { name: { contains: input.parceiro, mode: 'insensitive' } };
  return { where, from, to };
}

export async function titulosListar(
  db: ReadDb,
  actor: ReadActor,
  limits: ReadLimits,
  input: {
    tipo: 'pagar' | 'receber';
    situacao?: 'abertos' | 'pagos' | 'cancelados';
    parceiro?: string;
    vencimento_de?: string;
    vencimento_ate?: string;
    cursor?: string;
  },
  now = new Date(),
) {
  assertAny(actor, ['finance.write'], 'titulos_listar');
  const today = manausToday(now);
  const { where, from, to } = titleWhere(input, limits, today);
  const model = input.tipo === 'pagar' ? db.accountPayable : db.accountReceivable;
  const found = await model.findMany({
    where: { AND: [where, afterCursor(input.cursor, 'dueDate')] },
    select: {
      id: true,
      controlNumber: true,
      description: true,
      amount: true,
      amountPaid: true,
      dueDate: true,
      approvalStatus: true,
      partner: { select: { name: true, cpf: true, cnpj: true, document: true } },
    },
    orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
    take: limits.maxRows + 1,
  });
  const sliced = page(found, limits.maxRows);
  const linhas = sliced.rows.map((row) => {
    const partner = row.partner as { name: string; cpf?: string | null; cnpj?: string | null; document?: string | null };
    return {
      id: row.id,
      numero: row.controlNumber,
      parceiro: partner.name,
      documento: partnerDocument(partner),
      descricao: clip(String(row.description ?? '')),
      vencimento: prismaDateToDayKey(row.dueDate as Date),
      situacao: row.approvalStatus,
      valor: money(row.amount),
      valor_pago: money(row.amountPaid),
      aberto: money(num(row.amount) - num(row.amountPaid)),
    };
  });
  assertRows(linhas, TITULO_FIELDS);
  const last = sliced.rows.at(-1);
  const payload = {
    tipo: input.tipo,
    periodo: { de: from, ate: to },
    fuso: DEFAULT_BUSINESS_TZ,
    moeda: 'BRL',
    truncated: sliced.truncated,
    aviso: sliced.truncated ? AVISO : null,
    cursor_proximo: last ? nextCursor(last.dueDate as Date, String(last.id), sliced.truncated) : null,
    linhas,
  };
  assertAllowedResponse('titulos_listar', payload);
  return pack(payload, limits.maxResponseKb);
}

export const TITULO_FIELDS = ['id', 'numero', 'parceiro', 'documento', 'descricao', 'vencimento', 'situacao', 'valor', 'valor_pago', 'aberto'] as const;

export async function caixaSituacao(db: ReadDb, actor: ReadActor, limits: ReadLimits, now = new Date()) {
  assertAny(actor, ['cash.read', 'cash.write'], 'caixa_situacao');
  const today = manausToday(now);
  const start = zonedDayStartUtc(today);
  const end = zonedDayEndExclusiveUtc(today);
  const sessions = await db.cashRegisterSession.findMany({
    where: { status: 'OPEN' },
    select: { id: true, controlNumber: true, openingBalance: true, openedAt: true, user: { select: { name: true } } },
    take: limits.maxRows + 1,
  });
  const sliced = page(sessions, limits.maxRows);
  const caixas = [];
  for (const session of sliced.rows) {
    const sums = await db.cashMovement.groupBy({
      by: ['type', 'isExpense'],
      where: { sessionId: session.id },
      _sum: { amount: true },
    });
    const summary = summarizeCashSession(
      session.openingBalance as string | number,
      sums.map((row) => ({
        type: String(row.type),
        isExpense: row.isExpense === true,
        amount: num(row._sum && (row._sum as { amount?: unknown }).amount),
      })),
    );
    const movements = await db.cashMovement.findMany({
      where: { sessionId: session.id, createdAt: { gte: start, lt: end } },
      select: { createdAt: true, type: true, isExpense: true, amount: true, reason: true },
      orderBy: { createdAt: 'asc' },
      take: limits.maxRows + 1,
    });
    const day = page(movements, limits.maxRows);
    if (day.truncated) sliced.truncated = true;
    caixas.push({
      numero: session.controlNumber,
      operador: (session.user as { name?: string } | undefined)?.name ?? '',
      aberto_em: (session.openedAt as Date).toISOString(),
      aberto_ha_mais_de_24h: now.getTime() - (session.openedAt as Date).getTime() > 86_400_000,
      saldo: money(summary.expectedBalance),
      movimentos_do_dia: day.rows.map((row) => ({
        hora: manausClock(row.createdAt as Date),
        tipo: row.type,
        despesa: row.isExpense === true,
        valor: money(row.amount),
        motivo: clip(String(row.reason ?? '')),
      })),
    });
  }
  for (const caixa of caixas) assertRows(caixa.movimentos_do_dia, CAIXA_MOV_FIELDS);
  const payload = {
    fuso: DEFAULT_BUSINESS_TZ,
    dia: today,
    moeda: 'BRL',
    caixa_aberto: caixas.length > 0,
    truncated: sliced.truncated,
    aviso: sliced.truncated ? AVISO : null,
    caixas,
  };
  assertAllowedResponse('caixa_situacao', payload);
  return pack(payload, limits.maxResponseKb);
}

export const CAIXA_MOV_FIELDS = ['hora', 'tipo', 'despesa', 'valor', 'motivo'] as const;

function manausClock(date: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: DEFAULT_BUSINESS_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);
}

export async function producaoResumo(
  db: ReadDb,
  actor: ReadActor,
  limits: ReadLimits,
  input: { de?: string; ate?: string; galpao?: string; lote?: string },
  now = new Date(),
) {
  assertAny(actor, ['production.read', 'reports.read'], 'producao_resumo');
  const month = monthDayKeysInTz(now, DEFAULT_BUSINESS_TZ);
  const from = input.de ?? month.from;
  const to = input.ate ?? month.to;
  assertRange(from, to, limits.maxRangeDays);
  const lots = await db.flockLot.findMany({
    where: {
      ...barnFilter(actor),
      ...(input.galpao ? { barn: { name: { contains: input.galpao, mode: 'insensitive' } } } : {}),
      ...(input.lote ? { code: { contains: input.lote, mode: 'insensitive' } } : {}),
      status: 'ACTIVE',
    },
    select: { id: true, code: true, housedQty: true, barn: { select: { name: true } } },
    take: limits.maxRows + 1,
  });
  const sliced = page(lots, limits.maxRows);
  const ids = sliced.rows.map((row) => String(row.id));
  const eggs = ids.length
    ? await db.dailyEggProduction.groupBy({
        by: ['flockLotId'],
        where: { flockLotId: { in: ids }, date: dayRange(from, to) },
        _sum: { extra: true, large: true, medium: true, small: true, cracked: true, dirty: true, deformed: true, discard: true },
      })
    : [];
  const deaths = ids.length
    ? await db.dailyMortality.groupBy({
        by: ['flockLotId'],
        where: { flockLotId: { in: ids }, date: { lte: prismaDateOnly(to) } },
        _sum: { quantity: true },
      })
    : [];
  const days = Math.max(dayKeysDiff(from, to) + 1, 1);
  const linhas = sliced.rows.map((lot) => {
    const egg = eggs.find((row) => row.flockLotId === lot.id);
    const sum = (egg?._sum ?? {}) as Record<string, unknown>;
    const commercial = num(sum.extra) + num(sum.large) + num(sum.medium) + num(sum.small);
    const death = num((deaths.find((row) => row.flockLotId === lot.id)?._sum as { quantity?: unknown } | undefined)?.quantity);
    const birds = Math.max(num(lot.housedQty) - death, 0);
    const posture = birds > 0 ? ((commercial / (birds * days)) * 100).toFixed(1) : '0.0';
    return {
      galpao: (lot.barn as { name?: string } | undefined)?.name ?? '',
      lote: lot.code,
      ovos: String(commercial),
      postura_percentual: posture,
      perdas: String(num(sum.dirty) + num(sum.deformed) + num(sum.discard)),
      quebras: String(num(sum.cracked)),
    };
  });
  assertRows(linhas, PRODUCAO_FIELDS);
  const payload = {
    periodo: { de: from, ate: to },
    fuso: DEFAULT_BUSINESS_TZ,
    unidade: 'ovos',
    truncated: sliced.truncated,
    aviso: sliced.truncated ? AVISO : null,
    linhas,
  };
  assertAllowedResponse('producao_resumo', payload);
  return pack(payload, limits.maxResponseKb);
}

export const PRODUCAO_FIELDS = ['galpao', 'lote', 'ovos', 'postura_percentual', 'perdas', 'quebras'] as const;

export async function lotesListar(db: ReadDb, actor: ReadActor, limits: ReadLimits, now = new Date()) {
  assertAny(actor, ['production.read'], 'lotes_listar');
  const today = manausToday(now);
  const lots = await db.flockLot.findMany({
    where: { status: 'ACTIVE', ...barnFilter(actor) },
    select: {
      id: true,
      code: true,
      housedQty: true,
      initialAgeWeeks: true,
      housingDate: true,
      status: true,
      barn: { select: { name: true } },
    },
    orderBy: { code: 'asc' },
    take: limits.maxRows + 1,
  });
  const sliced = page(lots, limits.maxRows);
  const ids = sliced.rows.map((row) => String(row.id));
  const deaths = ids.length
    ? await db.dailyMortality.groupBy({ by: ['flockLotId'], where: { flockLotId: { in: ids } }, _sum: { quantity: true } })
    : [];
  const movements = ids.length
    ? await db.flockMovement.groupBy({ by: ['flockLotId', 'type'], where: { flockLotId: { in: ids } }, _sum: { quantity: true } })
    : [];
  const linhas = sliced.rows.map((lot) => {
    const death = num((deaths.find((row) => row.flockLotId === lot.id)?._sum as { quantity?: unknown } | undefined)?.quantity);
    const synthetic = movements
      .filter((row) => row.flockLotId === lot.id)
      .map((row) => ({ type: row.type as FlockMovementType, quantity: num((row._sum as { quantity?: unknown }).quantity) }));
    const balance = computeFlockBalance(num(lot.housedQty), synthetic, death);
    const ageDays = Math.max(0, dayKeysDiff(prismaDateToDayKey(lot.housingDate as Date), today));
    return {
      codigo: lot.code,
      galpao: (lot.barn as { name?: string } | undefined)?.name ?? '',
      idade_semanas: num(lot.initialAgeWeeks) + Math.floor(ageDays / 7),
      aves_alojadas: balance.housedQty,
      mortalidade_acumulada: balance.mortalityTotal,
      aves_vivas: balance.liveBirds,
    };
  });
  assertRows(linhas, LOTE_FIELDS);
  const payload = { fuso: DEFAULT_BUSINESS_TZ, hoje: today, truncated: sliced.truncated, aviso: sliced.truncated ? AVISO : null, linhas };
  assertAllowedResponse('lotes_listar', payload);
  return pack(payload, limits.maxResponseKb);
}

export const LOTE_FIELDS = ['codigo', 'galpao', 'idade_semanas', 'aves_alojadas', 'mortalidade_acumulada', 'aves_vivas'] as const;

export async function estoqueConsultar(db: ReadDb, actor: ReadActor, limits: ReadLimits) {
  assertAny(actor, ['inventory.write', 'inventory.read'], 'estoque_consultar');
  const products = await db.product.findMany({
    select: { id: true, sku: true, name: true, type: true, unit: true, minStockQty: true },
    orderBy: { name: 'asc' },
    take: limits.maxRows + 1,
  });
  const sliced = page(products, limits.maxRows);
  const ids = sliced.rows.map((row) => String(row.id));
  const moves = ids.length
    ? await db.stockMovement.groupBy({ by: ['productId', 'type'], where: { productId: { in: ids } }, _sum: { quantity: true } })
    : [];
  const linhas = sliced.rows.map((product) => {
    let balance = 0;
    for (const move of moves.filter((row) => row.productId === product.id)) {
      const quantity = num((move._sum as { quantity?: unknown }).quantity);
      balance += move.type === 'OUT' ? -quantity : quantity;
    }
    return {
      sku: product.sku,
      nome: product.name,
      tipo: product.type,
      unidade: product.unit,
      saldo: qty(balance),
      minimo: qty(product.minStockQty),
    };
  });
  assertRows(linhas, ESTOQUE_FIELDS);
  const payload = { truncated: sliced.truncated, aviso: sliced.truncated ? AVISO : null, linhas };
  assertAllowedResponse('estoque_consultar', payload);
  return pack(payload, limits.maxResponseKb);
}

export const ESTOQUE_FIELDS = ['sku', 'nome', 'tipo', 'unidade', 'saldo', 'minimo'] as const;

export async function vendasListar(
  db: ReadDb,
  actor: ReadActor,
  limits: ReadLimits,
  input: { de?: string; ate?: string; situacao?: string; cursor?: string },
  now = new Date(),
) {
  assertAny(actor, ['sales.read', 'finance.write'], 'vendas_listar');
  const today = manausToday(now);
  const from = input.de ?? today;
  const to = input.ate ?? from;
  assertRange(from, to, limits.maxRangeDays);
  const found = await db.salesOrder.findMany({
    where: {
      AND: [
        { orderDate: dayRange(from, to), ...(input.situacao ? { status: input.situacao } : {}) },
        afterCursor(input.cursor, 'orderDate'),
      ],
    },
    select: {
      id: true,
      controlNumber: true,
      orderDate: true,
      status: true,
      totalAmount: true,
      partner: { select: { name: true } },
    },
    orderBy: [{ orderDate: 'asc' }, { id: 'asc' }],
    take: limits.maxRows + 1,
  });
  const sliced = page(found, limits.maxRows);
  const linhas = sliced.rows.map((row) => ({
    id: row.id,
    numero: row.controlNumber,
    data: prismaDateToDayKey(row.orderDate as Date),
    parceiro: (row.partner as { name?: string } | undefined)?.name ?? '',
    situacao: row.status,
    total: money(row.totalAmount),
  }));
  assertRows(linhas, VENDA_FIELDS);
  const last = sliced.rows.at(-1);
  const payload = {
    periodo: { de: from, ate: to },
    moeda: 'BRL',
    truncated: sliced.truncated,
    aviso: sliced.truncated ? AVISO : null,
    cursor_proximo: last ? nextCursor(last.orderDate as Date, String(last.id), sliced.truncated) : null,
    linhas,
  };
  assertAllowedResponse('vendas_listar', payload);
  return pack(payload, limits.maxResponseKb);
}

export const VENDA_FIELDS = ['id', 'numero', 'data', 'parceiro', 'situacao', 'total'] as const;

export async function vendaDetalhe(db: ReadDb, actor: ReadActor, limits: ReadLimits, input: { id: string }) {
  assertAny(actor, ['sales.read', 'sales.write', 'cash.read'], 'venda_detalhe');
  const order = await db.salesOrder.findUnique({
    where: { id: input.id },
    select: {
      id: true,
      controlNumber: true,
      orderDate: true,
      status: true,
      totalAmount: true,
      partner: { select: { name: true } },
      items: {
        select: { quantity: true, unitPrice: true, discount: true, product: { select: { name: true } } },
        take: limits.maxRows + 1,
      },
    },
  });
  if (!order) throw new NotFoundException('Venda não encontrada.');
  const items = (order.items as Array<Record<string, unknown>>) ?? [];
  const sliced = page(items, limits.maxRows);
  const itens = sliced.rows.map((item) => ({
    produto: (item.product as { name?: string } | null)?.name ?? '',
    quantidade: qty(item.quantity),
    preco: money(item.unitPrice),
    desconto: money(item.discount),
  }));
  assertRows(itens, ITEM_FIELDS);
  const payload = {
    id: order.id,
    numero: order.controlNumber,
    data: prismaDateToDayKey(order.orderDate as Date),
    parceiro: (order.partner as { name?: string } | undefined)?.name ?? '',
    situacao: order.status,
    moeda: 'BRL',
    total: money(order.totalAmount),
    truncated: sliced.truncated,
    aviso: sliced.truncated ? AVISO : null,
    itens,
  };
  assertAllowedResponse('venda_detalhe', payload);
  return pack(payload, limits.maxResponseKb);
}

export const ITEM_FIELDS = ['produto', 'quantidade', 'preco', 'desconto'] as const;

export async function alertasPendencias(db: ReadDb, actor: ReadActor, limits: ReadLimits) {
  const canAlert = actor.permissions.includes('*') || actor.permissions.includes('reports.read');
  const canPending = actor.permissions.includes('*') || actor.permissions.includes('production.read');
  const canOccurrence =
    actor.permissions.includes('*') ||
    actor.permissions.includes('production.read') ||
    actor.permissions.includes('occurrences.write');
  if (!canAlert && !canPending && !canOccurrence) {
    assertAny(actor, ['reports.read', 'production.read', 'occurrences.write'], 'alertas_pendencias');
  }
  const take = limits.maxRows + 1;
  const alerts = canAlert
    ? await db.alert.findMany({
        where: { status: 'OPEN' },
        select: { type: true, title: true, message: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take,
      })
    : [];
  const eggs = canPending
    ? await db.dailyEggProduction.findMany({
        where: { status: 'PENDING', flockLot: barnFilter(actor) },
        select: { date: true, flockLot: { select: { code: true } } },
        take,
      })
    : [];
  const deaths = canPending
    ? await db.dailyMortality.findMany({
        where: { status: 'PENDING', flockLot: barnFilter(actor) },
        select: { date: true, flockLot: { select: { code: true } } },
        take,
      })
    : [];
  const occurrences = canOccurrence
    ? await db.operationalOccurrence.findMany({
        where: { status: 'OPEN', ...barnFilter(actor) },
        select: { type: true, description: true, priority: true, occurredAt: true },
        orderBy: { occurredAt: 'desc' },
        take,
      })
    : [];
  const alertPage = page(alerts, limits.maxRows);
  const pendingPage = page(
    [
      ...eggs.map((row) => ({ tipo: 'postura', lote: (row.flockLot as { code?: string })?.code ?? '', data: prismaDateToDayKey(row.date as Date) })),
      ...deaths.map((row) => ({ tipo: 'mortalidade', lote: (row.flockLot as { code?: string })?.code ?? '', data: prismaDateToDayKey(row.date as Date) })),
    ],
    limits.maxRows,
  );
  const occurrencePage = page(occurrences, limits.maxRows);
  const alertas = alertPage.rows.map((row) => ({
    tipo: row.type,
    titulo: clip(String(row.title ?? '')),
    mensagem: clip(String(row.message ?? '')),
    criado_em: (row.createdAt as Date).toISOString(),
  }));
  const ocorrencias = occurrencePage.rows.map((row) => ({
    tipo: row.type,
    descricao: clip(String(row.description ?? '')),
    prioridade: row.priority,
    quando: (row.occurredAt as Date).toISOString(),
  }));
  assertRows(alertas, ALERTA_FIELDS);
  assertRows(pendingPage.rows, PENDENCIA_FIELDS);
  assertRows(ocorrencias, OCORRENCIA_FIELDS);
  const truncated = alertPage.truncated || pendingPage.truncated || occurrencePage.truncated;
  const payload = {
    truncated,
    aviso: truncated ? AVISO : null,
    alertas,
    pendencias: pendingPage.rows,
    ocorrencias,
  };
  assertAllowedResponse('alertas_pendencias', payload);
  return pack(payload, limits.maxResponseKb);
}

export const ALERTA_FIELDS = ['tipo', 'titulo', 'mensagem', 'criado_em'] as const;
export const PENDENCIA_FIELDS = ['tipo', 'lote', 'data'] as const;
export const OCORRENCIA_FIELDS = ['tipo', 'descricao', 'prioridade', 'quando'] as const;

export async function parceirosBuscar(
  db: ReadDb,
  actor: ReadActor,
  limits: ReadLimits,
  input: { tipo: 'cliente' | 'fornecedor'; busca?: string },
) {
  assertAny(actor, ['finance.write'], 'parceiros_buscar');
  const busca = input.busca?.trim();
  const digits = busca?.replace(/\D/g, '');
  const found = await db.partner.findMany({
    where: {
      ...(input.tipo === 'cliente' ? { isCustomer: true } : { isSupplier: true }),
      ...(busca
        ? {
            OR: [
              { name: { contains: busca, mode: 'insensitive' } },
              { tradeName: { contains: busca, mode: 'insensitive' } },
              ...(digits ? [{ document: { contains: digits } }, { cpf: { contains: digits } }, { cnpj: { contains: digits } }] : []),
            ],
          }
        : {}),
    },
    select: { id: true, name: true, tradeName: true, document: true, cpf: true, cnpj: true },
    orderBy: { name: 'asc' },
    take: limits.maxRows + 1,
  });
  const sliced = page(found, limits.maxRows);
  const linhas = sliced.rows.map((row) => ({
    id: row.id,
    nome: row.name,
    nome_fantasia: row.tradeName ?? null,
    documento: partnerDocument(row as { cpf?: string | null; cnpj?: string | null; document?: string | null }),
  }));
  assertRows(linhas, PARCEIRO_FIELDS);
  const payload = { tipo: input.tipo, truncated: sliced.truncated, aviso: sliced.truncated ? AVISO : null, linhas };
  assertAllowedResponse('parceiros_buscar', payload);
  return pack(payload, limits.maxResponseKb);
}

export const PARCEIRO_FIELDS = ['id', 'nome', 'nome_fantasia', 'documento'] as const;

export async function contasContabeisListar(db: ReadDb, actor: ReadActor, limits: ReadLimits) {
  assertAny(actor, ['cadastros.read', 'finance.write', 'inventory.write'], 'contas_contabeis_listar');
  const found = await db.chartAccount.findMany({
    where: { isActive: true, isPosting: true },
    select: { code: true, name: true, type: true },
    orderBy: { code: 'asc' },
    take: limits.maxRows + 1,
  });
  const sliced = page(found, limits.maxRows);
  const linhas = sliced.rows.map((row) => ({ codigo: row.code, nome: row.name, tipo: row.type }));
  assertRows(linhas, CONTA_FIELDS);
  const payload = { truncated: sliced.truncated, aviso: sliced.truncated ? AVISO : null, linhas };
  assertAllowedResponse('contas_contabeis_listar', payload);
  return pack(payload, limits.maxResponseKb);
}

export const CONTA_FIELDS = ['codigo', 'nome', 'tipo'] as const;

