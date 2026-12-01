import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { summarizeCashSession } from './cash-session-summary.util';
import { JwtPayload } from '../auth/jwt.strategy';
import {
  calendarDayKeyInTz,
  prismaDateOnly,
  zonedDayEndExclusiveUtc,
  zonedDayStartUtc,
} from '../common/calendar-date.util';
import { CashMovementType, CashSessionStatus } from '../generated/tenant-client';
import { TenantPrismaService } from '../prisma/tenant-prisma.service';

const operatorSession = { dayKey: null };

function hasPerm(user: JwtPayload, ...codes: string[]) {
  if (user.permissions.includes('*')) return true;
  return codes.some((c) => user.permissions.includes(c));
}

function reconciliationLabel(status: CashSessionStatus) {
  switch (status) {
    case CashSessionStatus.OPEN:
      return 'Aberto';
    case CashSessionStatus.PENDING_RECONCILIATION:
      return 'Pendente conferência';
    case CashSessionStatus.RECONCILED:
      return 'Conferido';
    default:
      return String(status);
  }
}

@Injectable()
export class CashService {
  constructor(private readonly tenantPrisma: TenantPrismaService) {}

  private db(user: JwtPayload) {
    return this.tenantPrisma.getClient(user.tenantSlug);
  }

  async openSession(user: JwtPayload, openingBalance: number) {
    const prisma = await this.db(user);
    const open = await prisma.cashRegisterSession.findFirst({
      where: { userId: user.sub, status: CashSessionStatus.OPEN, ...operatorSession },
    });
    if (open) throw new BadRequestException('Já existe caixa aberto');
    return prisma.cashRegisterSession.create({
      data: { userId: user.sub, openingBalance },
    });
  }

  private sessionWithMovementsInclude() {
    return {
      movements: {
        orderBy: { createdAt: 'desc' as const },
        include: { chartAccount: { select: { code: true, name: true } } },
      },
      user: { select: { name: true, username: true } },
    };
  }

  async myOpenSession(user: JwtPayload) {
    const prisma = await this.db(user);
    return prisma.cashRegisterSession.findFirst({
      where: { userId: user.sub, status: CashSessionStatus.OPEN, ...operatorSession },
      orderBy: { openedAt: 'asc' },
      include: this.sessionWithMovementsInclude(),
    });
  }

  async listOpenSessions(user: JwtPayload) {
    const prisma = await this.db(user);
    const rows = await prisma.cashRegisterSession.findMany({
      where: { status: CashSessionStatus.OPEN, ...operatorSession },
      orderBy: { openedAt: 'asc' },
      include: { user: { select: { name: true, username: true } } },
    });
    return rows.map((s) => ({
      id: s.id,
      controlNumber: s.controlNumber,
      openedAt: s.openedAt,
      openingBalance: s.openingBalance,
      status: s.status,
      user: s.user,
      isMine: s.userId === user.sub,
    }));
  }

  async getSession(user: JwtPayload, sessionId: string) {
    const prisma = await this.db(user);
    const session = await prisma.cashRegisterSession.findUnique({
      where: { id: sessionId },
      include: this.sessionWithMovementsInclude(),
    });
    if (!session) throw new NotFoundException();
    if (session.userId !== user.sub) {
      throw new BadRequestException('Somente o operador da sessão pode abrir o detalhe para lançamentos.');
    }
    if (session.status !== CashSessionStatus.OPEN) {
      throw new BadRequestException('Esta sessão não está aberta.');
    }
    return session;
  }

  listSessions(user: JwtPayload) {
    return this.db(user).then((p) =>
      p.cashRegisterSession.findMany({
        where: operatorSession,
        orderBy: { openedAt: 'desc' },
        take: 100,
        include: {
          user: { select: { name: true, username: true } },
          movements: { include: { chartAccount: { select: { code: true, name: true } } } },
        },
      }),
    );
  }

  async listSessionsSummary(
    user: JwtPayload,
    query: { status?: string; from?: string; to?: string; take?: number; skip?: number },
  ) {
    const prisma = await this.db(user);
    const take = Math.min(Math.max(query.take ?? 30, 1), 200);
    const skip = Math.max(query.skip ?? 0, 0);
    const openedAt: { gte?: Date; lte?: Date } = {};
    if (query.from) openedAt.gte = new Date(`${query.from.slice(0, 10)}T00:00:00.000Z`);
    if (query.to) openedAt.lte = new Date(`${query.to.slice(0, 10)}T23:59:59.999Z`);

    const allowedStatuses = new Set<string>([
      CashSessionStatus.OPEN,
      CashSessionStatus.PENDING_RECONCILIATION,
      CashSessionStatus.RECONCILED,
    ]);
    const statusList = (query.status ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => allowedStatuses.has(s)) as CashSessionStatus[];

    const where = {
      ...operatorSession,
      ...(statusList.length === 1
        ? { status: statusList[0] }
        : statusList.length > 1
          ? { status: { in: statusList } }
          : {}),
      ...(Object.keys(openedAt).length ? { openedAt } : {}),
    };

    const [total, rows] = await Promise.all([
      prisma.cashRegisterSession.count({ where }),
      prisma.cashRegisterSession.findMany({
        where,
        orderBy: { openedAt: 'desc' },
        take,
        skip,
        include: {
          user: { select: { id: true, name: true, username: true } },
          movements: { select: { type: true, amount: true, isExpense: true } },
        },
      }),
    ]);

    const items = rows.map((s) => {
      const summary = summarizeCashSession(
        Number(s.openingBalance),
        s.movements.map((m) => ({ type: m.type, amount: Number(m.amount), isExpense: m.isExpense })),
      );
      const closing = s.closingBalance != null ? Number(s.closingBalance) : null;
      const variance =
        closing != null ? Math.round((closing - summary.expectedBalance) * 100) / 100 : null;
      return {
        id: s.id,
        controlNumber: s.controlNumber,
        status: s.status,
        reconciliationStatusLabel: reconciliationLabel(s.status),
        openedAt: s.openedAt,
        closedAt: s.closedAt,
        openingBalance: Number(s.openingBalance),
        closingBalance: closing,
        salesInflow: Math.round(summary.salesInflow * 100) / 100,
        expectedBalance: Math.round(summary.expectedBalance * 100) / 100,
        variance,
        isMine: s.userId === user.sub,
        user: s.user,
      };
    });

    return { total, items };
  }

  async saveSessionDraft(
    user: JwtPayload,
    sessionId: string,
    data: { reconciliationNotes?: string; closingNotes?: string },
  ) {
    const prisma = await this.db(user);
    const session = await prisma.cashRegisterSession.findUnique({ where: { id: sessionId } });
    if (!session) throw new NotFoundException();
    if (session.status === CashSessionStatus.RECONCILED) {
      throw new BadRequestException('Caixa já conferido — somente visualização.');
    }
    if (session.status === CashSessionStatus.PENDING_RECONCILIATION) {
      if (!hasPerm(user, 'cash.reconcile', 'cash.write', '*')) {
        throw new ForbiddenException('Sem permissão para gravar a conferência.');
      }
    } else if (session.status === CashSessionStatus.OPEN) {
      if (session.userId !== user.sub && !hasPerm(user, 'cash.reconcile', '*')) {
        throw new ForbiddenException('Somente o operador ou conferente pode gravar.');
      }
    }
    return prisma.cashRegisterSession.update({
      where: { id: sessionId },
      data: {
        ...(data.reconciliationNotes !== undefined
          ? { reconciliationNotes: data.reconciliationNotes || null }
          : {}),
        ...(data.closingNotes !== undefined ? { closingNotes: data.closingNotes || null } : {}),
      },
    });
  }

  async getSessionManagement(user: JwtPayload, sessionId: string) {
    const prisma = await this.db(user);
    const session = await prisma.cashRegisterSession.findUnique({
      where: { id: sessionId },
      include: this.sessionWithMovementsInclude(),
    });
    if (!session) throw new NotFoundException();

    const isOwner = session.userId === user.sub;
    let mode: 'operate' | 'reconcile' | 'view' = 'view';

    if (session.status === CashSessionStatus.OPEN) {
      if (isOwner && hasPerm(user, 'cash.write')) mode = 'operate';
      else if (hasPerm(user, 'cash.read', 'cash.reconcile')) mode = 'view';
      else throw new ForbiddenException('Sem permissão para ver este caixa.');
    } else if (session.status === CashSessionStatus.PENDING_RECONCILIATION) {
      if (hasPerm(user, 'cash.reconcile', 'cash.write', '*')) mode = 'reconcile';
      else if (hasPerm(user, 'cash.read')) mode = 'view';
      else throw new ForbiddenException('Sem permissão para conferir este caixa.');
    } else if (session.status === CashSessionStatus.RECONCILED) {
      if (!hasPerm(user, 'cash.read', 'cash.reconcile', 'cash.write')) {
        throw new ForbiddenException('Sem permissão para ver este caixa.');
      }
      mode = 'view';
    }

    const summary = summarizeCashSession(
      Number(session.openingBalance),
      session.movements.map((m) => ({
        type: m.type,
        amount: Number(m.amount),
        isExpense: m.isExpense,
      })),
    );
    const closing = session.closingBalance != null ? Number(session.closingBalance) : null;
    return {
      mode,
      isOwner,
      summary: {
        ...summary,
        closingBalance: closing,
        variance:
          closing != null ? Math.round((closing - summary.expectedBalance) * 100) / 100 : null,
      },
      session,
    };
  }

  async countSessionsByStatus(user: JwtPayload) {
    const prisma = await this.db(user);
    const [open, pending] = await Promise.all([
      prisma.cashRegisterSession.count({ where: { status: CashSessionStatus.OPEN, ...operatorSession } }),
      prisma.cashRegisterSession.count({
        where: { status: CashSessionStatus.PENDING_RECONCILIATION, ...operatorSession },
      }),
    ]);
    return { open, pendingReconciliation: pending };
  }

  async addMovement(
    user: JwtPayload,
    sessionId: string,
    data: {
      type: 'IN' | 'OUT';
      amount: number;
      reason?: string;
      paymentMethod?: string;
      chartAccountId?: string;
      isExpense?: boolean;
    },
  ) {
    const prisma = await this.db(user);
    const session = await prisma.cashRegisterSession.findUnique({ where: { id: sessionId } });
    if (!session) throw new BadRequestException('Sessão não encontrada');
    if (session.status === CashSessionStatus.RECONCILED) {
      throw new BadRequestException('Caixa conferido — não é possível incluir despesas ou lançamentos.');
    }
    if (session.status !== CashSessionStatus.OPEN && session.status !== CashSessionStatus.PENDING_RECONCILIATION) {
      throw new BadRequestException('Só é possível lançar com caixa aberto ou em conferência.');
    }
    const isExpense = Boolean(data.isExpense);
    if (data.type === 'OUT' && !isExpense) {
      throw new BadRequestException('Registre retiradas do caixa como despesa (com classificação contábil).');
    }
    if (isExpense && data.type !== 'OUT') {
      throw new BadRequestException('Despesa deve ser registrada como saída');
    }
    if (data.chartAccountId?.trim()) {
      const acc = await prisma.chartAccount.findFirst({
        where: { id: data.chartAccountId.trim(), isActive: true },
      });
      if (!acc) throw new BadRequestException('Conta contábil inválida');
    }
    return prisma.cashMovement.create({
      data: {
        sessionId,
        type: data.type as CashMovementType,
        isExpense,
        amount: data.amount,
        reason: data.reason,
        paymentMethod: data.paymentMethod,
        chartAccountId: data.chartAccountId?.trim() || null,
      },
      include: { chartAccount: { select: { code: true, name: true } } },
    });
  }

  private assertMovementMutable(status: CashSessionStatus, isExpense: boolean, dayBook: boolean) {
    if (dayBook) {
      if (!isExpense) {
        throw new BadRequestException('Em Vendas do Dia, só a despesa pode ser alterada. O movimento fica na data.');
      }
      return;
    }
    if (isExpense) return;
    if (status === CashSessionStatus.OPEN) {
      throw new BadRequestException(
        'Só a despesa pode ser editada ou excluída, e apenas enquanto o caixa estiver aberto.',
      );
    }
    if (status === CashSessionStatus.PENDING_RECONCILIATION) return;
    throw new BadRequestException(
      'A despesa só pode ser editada ou excluída enquanto o caixa estiver aberto.',
    );
  }

  async updateMovement(
    user: JwtPayload,
    sessionId: string,
    movementId: string,
    data: {
      type?: 'IN' | 'OUT';
      amount?: number;
      reason?: string;
      paymentMethod?: string;
      chartAccountId?: string | null;
      isExpense?: boolean;
      date?: string;
    },
  ) {
    const prisma = await this.db(user);
    const session = await prisma.cashRegisterSession.findUnique({ where: { id: sessionId } });
    const existing = await prisma.cashMovement.findFirst({
      where: { id: movementId, sessionId },
    });
    if (!session || !existing) throw new NotFoundException();
    this.assertMovementMutable(session.status, existing.isExpense, Boolean(session.dayKey));
    const type = (data.type ?? existing.type) as CashMovementType;
    const isExpense = data.isExpense !== undefined ? Boolean(data.isExpense) : existing.isExpense;
    if (type === CashMovementType.OUT && !isExpense) {
      throw new BadRequestException('Registre retiradas do caixa como despesa (com classificação contábil).');
    }
    if (isExpense && type !== CashMovementType.OUT) {
      throw new BadRequestException('Despesa deve ser registrada como saída');
    }
    const chartAccountId =
      data.chartAccountId !== undefined
        ? data.chartAccountId?.trim() || null
        : existing.chartAccountId;
    if (chartAccountId) {
      const acc = await prisma.chartAccount.findFirst({ where: { id: chartAccountId, isActive: true } });
      if (!acc) throw new BadRequestException('Conta contábil inválida');
    }
    let nextSessionId: string | undefined;
    if (data.date && isExpense) {
      const company = await prisma.company.findFirst({ select: { salesDeskMode: true } });
      if (company?.salesDeskMode !== 'DAY_SALES') {
        throw new BadRequestException('A data da despesa acompanha o caixa aberto.');
      }
      const dayKey = data.date.slice(0, 10);
      this.assertDayKey(dayKey);
      const book = await this.ensureDayBook(user, dayKey);
      nextSessionId = book.id;
    }
    return prisma.cashMovement.update({
      where: { id: movementId },
      data: {
        ...(nextSessionId ? { sessionId: nextSessionId } : {}),
        ...(data.type !== undefined ? { type: type as CashMovementType } : {}),
        ...(data.amount !== undefined ? { amount: data.amount } : {}),
        ...(data.reason !== undefined ? { reason: data.reason || null } : {}),
        ...(data.paymentMethod !== undefined ? { paymentMethod: data.paymentMethod || null } : {}),
        isExpense,
        chartAccountId,
      },
      include: { chartAccount: { select: { code: true, name: true } } },
    });
  }

  async deleteMovement(user: JwtPayload, sessionId: string, movementId: string) {
    const prisma = await this.db(user);
    const session = await prisma.cashRegisterSession.findUnique({ where: { id: sessionId } });
    const existing = await prisma.cashMovement.findFirst({
      where: { id: movementId, sessionId },
    });
    if (!session || !existing) throw new NotFoundException();
    this.assertMovementMutable(session.status, existing.isExpense, Boolean(session.dayKey));
    await prisma.cashMovement.delete({ where: { id: movementId } });
    return { ok: true };
  }

  async requestClose(
    user: JwtPayload,
    sessionId: string,
    closingBalance: number,
    closingNotes?: string,
    closingByMethod?: Record<string, number>,
  ) {
    const prisma = await this.db(user);
    const session = await prisma.cashRegisterSession.findUnique({ where: { id: sessionId } });
    if (!session || session.userId !== user.sub) throw new NotFoundException();
    if (session.dayKey) {
      throw new BadRequestException('Vendas do dia não usam fechamento de caixa.');
    }
    if (session.status !== CashSessionStatus.OPEN) throw new BadRequestException('Caixa não está aberto');

    let breakdown: Record<string, number> | undefined;
    if (closingByMethod && typeof closingByMethod === 'object') {
      breakdown = {};
      for (const [k, v] of Object.entries(closingByMethod)) {
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0) {
          throw new BadRequestException(`Valor inválido para ${k}`);
        }
        if (n > 0) breakdown[k.toUpperCase()] = Math.round(n * 100) / 100;
      }
    }

    return prisma.cashRegisterSession.update({
      where: { id: sessionId },
      data: {
        status: CashSessionStatus.PENDING_RECONCILIATION,
        closingBalance,
        closingBreakdown: breakdown ?? undefined,
        closingNotes,
        closedAt: new Date(),
      },
    });
  }

  listPendingReconciliation(user: JwtPayload) {
    return this.db(user).then((p) =>
      p.cashRegisterSession.findMany({
        where: { status: CashSessionStatus.PENDING_RECONCILIATION, ...operatorSession },
        include: {
          user: { select: { name: true, username: true } },
          movements: { include: { chartAccount: { select: { code: true, name: true } } } },
        },
        orderBy: { closedAt: 'desc' },
      }),
    );
  }

  async getSessionReconciliation(user: JwtPayload, sessionId: string) {
    const prisma = await this.db(user);
    const session = await prisma.cashRegisterSession.findUnique({
      where: { id: sessionId },
      include: this.sessionWithMovementsInclude(),
    });
    if (!session) throw new NotFoundException();
    if (session.status !== CashSessionStatus.PENDING_RECONCILIATION) {
      throw new BadRequestException('Sessão não está aguardando conciliação.');
    }
    return session;
  }

  async reconcile(user: JwtPayload, sessionId: string, notes?: string) {
    const prisma = await this.db(user);
    const session = await prisma.cashRegisterSession.findUnique({ where: { id: sessionId } });
    if (!session) throw new NotFoundException();
    if (session.status !== CashSessionStatus.PENDING_RECONCILIATION) {
      throw new BadRequestException('Sessão não está aguardando conciliação.');
    }
    return prisma.cashRegisterSession.update({
      where: { id: sessionId },
      data: {
        status: CashSessionStatus.RECONCILED,
        reconciledAt: new Date(),
        reconciledByUserId: user.sub,
        reconciliationNotes: notes,
      },
    });
  }

  private assertDayKey(dayKey: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
      throw new BadRequestException('Informe a data no formato AAAA-MM-DD.');
    }
  }

  /** Livro do dia civil em Manaus. Criado na primeira venda ou despesa, sem abertura manual. */
  async ensureDayBook(user: JwtPayload, dayKey: string) {
    this.assertDayKey(dayKey);
    const prisma = await this.db(user);
    const existing = await prisma.cashRegisterSession.findUnique({ where: { dayKey } });
    if (existing) return existing;
    try {
      return await prisma.cashRegisterSession.create({
        data: {
          userId: user.sub,
          openingBalance: 0,
          dayKey,
          status: CashSessionStatus.OPEN,
        },
      });
    } catch {
      const again = await prisma.cashRegisterSession.findUnique({ where: { dayKey } });
      if (again) return again;
      throw new BadRequestException('Não foi possível guardar o movimento do dia.');
    }
  }

  async getDayBook(user: JwtPayload, date?: string) {
    const dayKey = (date?.slice(0, 10) || calendarDayKeyInTz(new Date()));
    this.assertDayKey(dayKey);
    const prisma = await this.db(user);
    const session = await prisma.cashRegisterSession.findUnique({
      where: { dayKey },
      include: {
        movements: {
          orderBy: { createdAt: 'desc' },
          include: { chartAccount: { select: { code: true, name: true } } },
        },
      },
    });
    const sales = await prisma.salesOrder.findMany({
      where: { status: 'CONFIRMED', orderDate: prismaDateOnly(dayKey) },
      orderBy: { controlNumber: 'desc' },
      include: {
        partner: { select: { name: true } },
        paymentForm: { select: { name: true } },
        secondaryPaymentForm: { select: { name: true } },
      },
    });
    const movements = session?.movements ?? [];
    const summary = summarizeCashSession(0, movements);
    return {
      date: dayKey,
      sessionId: session?.id ?? null,
      summary,
      expenses: movements.filter((m) => m.isExpense),
      sales: sales.map((sale) => ({
        id: sale.id,
        controlNumber: sale.controlNumber,
        partnerName: sale.partner.name,
        totalAmount: Number(sale.totalAmount),
        paymentLabel: [sale.paymentForm?.name, sale.secondaryPaymentForm?.name].filter(Boolean).join(' + ') || '—',
      })),
    };
  }

  async addDayExpense(
    user: JwtPayload,
    date: string | undefined,
    data: { amount: number; reason?: string; chartAccountId?: string },
  ) {
    const dayKey = date?.slice(0, 10) || calendarDayKeyInTz(new Date());
    const session = await this.ensureDayBook(user, dayKey);
    return this.addMovement(user, session.id, {
      type: 'OUT',
      isExpense: true,
      amount: data.amount,
      reason: data.reason,
      paymentMethod: 'CASH',
      chartAccountId: data.chartAccountId,
    });
  }

  private expenseDateWhere(from: string, to: string) {
    this.assertDayKey(from);
    this.assertDayKey(to);
    if (from > to) throw new BadRequestException('A data inicial é posterior à data final.');
    return {
      OR: [
        { session: { dayKey: { gte: from, lte: to } } },
        {
          session: { dayKey: null },
          createdAt: { gte: zonedDayStartUtc(from), lt: zonedDayEndExclusiveUtc(to) },
        },
      ],
    };
  }

  async listExpenses(
    user: JwtPayload,
    query: { from?: string; to?: string; chartAccountId?: string },
  ) {
    const prisma = await this.db(user);
    const from = query.from?.slice(0, 10) || '';
    const to = query.to?.slice(0, 10) || '';
    const chartAccountId = query.chartAccountId?.trim() || '';
    const rows = await prisma.cashMovement.findMany({
      where: {
        isExpense: true,
        ...(chartAccountId ? { chartAccountId } : {}),
        ...(from || to ? this.expenseDateWhere(from || to, to || from) : {}),
      },
      include: {
        chartAccount: { select: { id: true, code: true, name: true } },
        session: { select: { id: true, status: true, dayKey: true, controlNumber: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 1000,
    });
    const items = rows.map((row) => ({
      id: row.id,
      amount: Number(row.amount),
      reason: row.reason,
      createdAt: row.createdAt,
      dayKey: row.session.dayKey ?? calendarDayKeyInTz(row.createdAt),
      chartAccountId: row.chartAccountId,
      chartAccount: row.chartAccount,
      sessionId: row.session.id,
      sessionStatus: row.session.status,
      sessionControlNumber: row.session.controlNumber,
      dayBook: Boolean(row.session.dayKey),
    }));
    const total = Math.round(items.reduce((sum, row) => sum + row.amount, 0) * 100) / 100;
    const chartAccount = chartAccountId
      ? await prisma.chartAccount.findUnique({
          where: { id: chartAccountId },
          select: { id: true, code: true, name: true },
        })
      : null;
    return { total, items, chartAccount };
  }

  async sumExpenses(user: JwtPayload, from: string, to: string) {
    const { total } = await this.listExpenses(user, { from, to });
    return total;
  }
}
