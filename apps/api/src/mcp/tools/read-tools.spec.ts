import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ForbiddenException } from '@nestjs/common';
import { prismaDateOnly } from '../../common/calendar-date.util';
import { maskDocument, pack } from './read/format';
import { readSchemas } from './read/register';
import {
  alertasPendencias,
  caixaSituacao,
  contasContabeisListar,
  estoqueConsultar,
  lotesListar,
  painelFinanceiro,
  parceirosBuscar,
  producaoResumo,
  ReadDb,
  titulosListar,
  vendaDetalhe,
  vendasListar,
} from './read/queries';
import { assertAllowedResponse } from './response-allowlist';

const admin = { permissions: ['*'], barnIds: [] as string[] };
const blocked = { permissions: ['cadastros.write'], barnIds: [] as string[] };
const limits = { maxRows: 20, maxRangeDays: 92, maxResponseKb: 32 };
const now = new Date('2026-12-11T01:00:00.000Z');

function model(rows: unknown[] = [], extra: Record<string, unknown> = {}): any {
  return {
    aggregate: async () => ({ _sum: { amount: 10, amountPaid: 2, quantity: 3, extra: 8, large: 0, medium: 0, small: 0, cracked: 1, dirty: 2, deformed: 0, discard: 1 } }),
    findMany: async () => rows,
    groupBy: async () => extra.groups ?? [],
    findUnique: async () => extra.unique ?? null,
    findFirst: async () => null,
    ...extra,
  };
}

function database(overrides: Partial<ReadDb> = {}): ReadDb {
  const empty = model();
  return {
    accountPayable: empty,
    accountReceivable: empty,
    cashRegisterSession: empty,
    cashMovement: empty,
    flockLot: empty,
    dailyEggProduction: empty,
    dailyMortality: empty,
    dailyFeedConsumption: empty,
    flockMovement: empty,
    product: empty,
    stockMovement: empty,
    salesOrder: empty,
    alert: empty,
    operationalOccurrence: empty,
    partner: empty,
    chartAccount: empty,
    ...overrides,
  } as ReadDb;
}

describe('ferramentas de leitura', () => {
  it('rejeita tenant, slug e empresaId em todos os schemas', () => {
    const samples: Record<string, Record<string, unknown>> = {
      painel_financeiro: {},
      titulos_listar: { tipo: 'pagar' },
      caixa_situacao: {},
      producao_resumo: {},
      lotes_listar: {},
      estoque_consultar: {},
      vendas_listar: {},
      venda_detalhe: { id: '11111111-1111-4111-8111-111111111111' },
      alertas_pendencias: {},
      parceiros_buscar: { tipo: 'cliente' },
      contas_contabeis_listar: {},
    };
    for (const [name, sample] of Object.entries(samples)) {
      const schema = readSchemas[name as keyof typeof readSchemas];
      assert.equal(schema.safeParse(sample).success, true, name);
      for (const extra of ['tenant', 'slug', 'empresaId']) {
        assert.equal(schema.safeParse({ ...sample, [extra]: 'demo' }).success, false, `${name} ${extra}`);
      }
    }
  });

  it('mascara CPF e mantém CNPJ', () => {
    assert.equal(maskDocument('123.456.789-00'), '***.456.789-**');
    assert.equal(maskDocument('12.345.678/0001-99'), '12.345.678/0001-99');
  });

  it('hoje em Manaus às 21h não usa o dia UTC', async () => {
    let captured: { where?: { dueDate?: Date } } | undefined;
    const payable = model();
    payable.aggregate = async (args: { where?: { dueDate?: Date } }) => {
      if (args.where?.dueDate instanceof Date) captured = args;
      return { _sum: { amount: 10, amountPaid: 2 } };
    };
    const payload = await painelFinanceiro(database({ accountPayable: payable as never, accountReceivable: payable as never }), admin, limits, now);
    const pagar = payload.pagar as { hoje: string; de_1_a_7_dias: string; atrasadas: string; vencendo_ate_7_dias_incluindo_hoje_e_atrasadas: string };
    assert.equal(payload.periodo, '2026-12-10');
    assert.equal(captured?.where?.dueDate?.toISOString(), prismaDateOnly('2026-12-10').toISOString());
    assert.equal(pagar.hoje, '8.00');
    assert.equal(pagar.de_1_a_7_dias, '8.00');
    assert.equal(pagar.atrasadas, '8.00');
    assert.equal(pagar.vencendo_ate_7_dias_incluindo_hoje_e_atrasadas, '24.00');
    assert.match(String(payload.definicao), /não se sobrepõem/);
    assertAllowedResponse('painel_financeiro', payload);
  });

  it('lista títulos com campos fechados, trunca e recusa período longo', async () => {
    const rows = [1, 2].map((n) => ({
      id: `11111111-1111-4111-8111-11111111111${n}`,
      controlNumber: n,
      description: 'ração',
      amount: 10,
      amountPaid: 0,
      dueDate: prismaDateOnly('2026-12-10'),
      approvalStatus: 'PENDING',
      partner: { name: 'Ana', cpf: '12345678900', cnpj: null, document: null },
    }));
    const db = database({ accountPayable: model(rows) as never });
    const payload = await titulosListar(db, admin, { ...limits, maxRows: 1 }, { tipo: 'pagar' }, now);
    assert.equal(payload.truncated, true);
    assert.equal((payload.linhas as Array<{ documento: string }>).length, 1);
    assert.equal((payload.linhas as Array<{ documento: string }>)[0].documento, '***.456.789-**');
    assert.equal(Object.hasOwn(payload.linhas as object[], 'items'), false);
    await assert.rejects(
      () => titulosListar(db, admin, limits, { tipo: 'pagar', vencimento_de: '2026-01-01', vencimento_ate: '2026-12-31' }, now),
      (error: unknown) => error instanceof Error && /92 dias/.test(error.message),
    );
    await assert.rejects(() => titulosListar(db, blocked, limits, { tipo: 'pagar' }, now), ForbiddenException);
  });

  it('caixa só pede movimentos do dia e avisa abertura longa', async () => {
    const wheres: unknown[] = [];
    const session = model([
      {
        id: 's1',
        controlNumber: 2,
        openingBalance: 100,
        openedAt: new Date(now.getTime() - 25 * 3600 * 1000),
        user: { name: 'Ana' },
      },
    ]);
    const movement = model([
      { createdAt: now, type: 'OUT', isExpense: true, amount: 12, reason: 'ração' },
    ]);
    movement.groupBy = async () => [{ type: 'IN', isExpense: false, _sum: { amount: 20 } }];
    movement.findMany = async (args: unknown) => {
      wheres.push(args);
      return [{ createdAt: now, type: 'OUT', isExpense: true, amount: 12, reason: 'ração' }];
    };
    const payload = await caixaSituacao(database({ cashRegisterSession: session as never, cashMovement: movement as never }), admin, limits, now);
    const caixa = (payload.caixas as Array<{ aberto_ha_mais_de_24h: boolean; saldo: string; movimentos_do_dia: unknown[] }>)[0];
    assert.equal(caixa.aberto_ha_mais_de_24h, true);
    assert.equal(caixa.saldo, '120.00');
    assert.equal(caixa.movimentos_do_dia.length, 1);
    assert.match(JSON.stringify(wheres[0]), /createdAt/);
    await assert.rejects(() => caixaSituacao(database(), blocked, limits, now), ForbiddenException);
  });

  it('produção, lotes, estoque, vendas, detalhe, alertas, parceiros e contas ficam na lista de campos', async () => {
    const lot = {
      id: 'l1',
      code: 'L1',
      housedQty: 100,
      initialAgeWeeks: 0,
      housingDate: prismaDateOnly('2026-12-04'),
      status: 'ACTIVE',
      barn: { name: 'G1' },
    };
    const lots = model([lot]);
    lots.groupBy = async () => [];
    const eggs = model();
    eggs.groupBy = async () => [{ flockLotId: 'l1', _sum: { extra: 10, large: 0, medium: 0, small: 0, cracked: 1, dirty: 1, deformed: 0, discard: 0 } }];
    const deaths = model();
    deaths.groupBy = async () => [{ flockLotId: 'l1', _sum: { quantity: 2 } }];
    const moves = model();
    moves.groupBy = async () => [{ flockLotId: 'l1', type: 'ENTRY', _sum: { quantity: 5 } }];
    const products = model([{ id: 'p1', sku: 'R1', name: 'Ração', type: 'FEED', unit: 'KG', minStockQty: 10 }]);
    const stock = model();
    stock.groupBy = async () => [
      { productId: 'p1', type: 'IN', _sum: { quantity: 5 } },
      { productId: 'p1', type: 'OUT', _sum: { quantity: 2 } },
    ];
    const sale = {
      id: '11111111-1111-4111-8111-111111111111',
      controlNumber: 9,
      orderDate: prismaDateOnly('2026-12-10'),
      status: 'CONFIRMED',
      totalAmount: 30,
      partner: { name: 'Ana' },
    };
    const orders = model([sale]);
    orders.findUnique = async () => ({
      ...sale,
      items: [{ quantity: 2, unitPrice: 15, discount: 0, product: { name: 'Ovo' } }],
    });
    const alerts = model([{ type: 'OPEN_OCCURRENCE', title: 'Porta', message: 'aberta', createdAt: now }]);
    const occurrences = model([{ type: 'OTHER', description: 'porta', priority: 'MEDIUM', occurredAt: now }]);
    const partners = model([{ id: 'c1', name: 'Ana', tradeName: null, document: null, cpf: '12345678900', cnpj: '12345678000199' }]);
    const accounts = model([{ code: '3.1', name: 'Ração', type: 'EXPENSE' }]);
    const db = database({
      flockLot: lots as never,
      dailyEggProduction: eggs as never,
      dailyMortality: deaths as never,
      flockMovement: moves as never,
      product: products as never,
      stockMovement: stock as never,
      salesOrder: orders as never,
      alert: alerts as never,
      operationalOccurrence: occurrences as never,
      partner: partners as never,
      chartAccount: accounts as never,
    });
    const producao = await producaoResumo(db, admin, limits, {}, now);
    const lote = await lotesListar(db, admin, limits, now);
    const estoque = await estoqueConsultar(db, admin, limits);
    const vendas = await vendasListar(db, admin, limits, {}, now);
    const detalhe = await vendaDetalhe(db, admin, limits, { id: sale.id });
    const alertas = await alertasPendencias(db, admin, limits);
    const parceiros = await parceirosBuscar(db, admin, limits, { tipo: 'cliente', busca: 'Ana' });
    const contas = await contasContabeisListar(db, admin, limits);
    assert.equal((lote.linhas as Array<{ idade_semanas: number }>)[0].idade_semanas, 0);
    assert.equal((estoque.linhas as Array<{ saldo: string }>)[0].saldo, '3');
    assert.equal((parceiros.linhas as Array<{ documento: string }>)[0].documento, '12345678000199');
    assert.equal(Object.hasOwn(vendas, 'itens'), false);
    assert.equal(Object.hasOwn(vendas, 'boletos'), false);
    for (const [name, payload] of [
      ['producao_resumo', producao],
      ['lotes_listar', lote],
      ['estoque_consultar', estoque],
      ['vendas_listar', vendas],
      ['venda_detalhe', detalhe],
      ['alertas_pendencias', alertas],
      ['parceiros_buscar', parceiros],
      ['contas_contabeis_listar', contas],
    ] as const) {
      assertAllowedResponse(name, payload);
    }
    await assert.rejects(() => producaoResumo(db, blocked, limits, {}, now), ForbiddenException);
    await assert.rejects(() => lotesListar(db, blocked, limits, now), ForbiddenException);
    await assert.rejects(() => estoqueConsultar(db, blocked, limits), ForbiddenException);
    await assert.rejects(() => vendasListar(db, blocked, limits, {}, now), ForbiddenException);
    await assert.rejects(() => vendaDetalhe(db, blocked, limits, { id: sale.id }), ForbiddenException);
    await assert.rejects(() => alertasPendencias(db, blocked, limits), ForbiddenException);
    await assert.rejects(() => parceirosBuscar(db, blocked, limits, { tipo: 'cliente' }), ForbiddenException);
    await assert.rejects(() => contasContabeisListar(db, blocked, limits), ForbiddenException);
  });

  it('corta a resposta quando o JSON passa do teto', () => {
    const linhas = Array.from({ length: 20 }, (_, index) => ({ id: String(index), texto: 'x'.repeat(80) }));
    const packed = pack({ linhas, truncated: false, aviso: null }, 1);
    assert.equal(packed.truncated, true);
    assert.ok((packed.linhas as unknown[]).length < linhas.length);
  });
});
