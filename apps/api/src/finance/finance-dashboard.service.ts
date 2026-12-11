import { Injectable } from '@nestjs/common';
import { JwtPayload } from '../auth/jwt.strategy';
import {
  AccountPayable,
  AccountReceivable,
  AlertStatus,
  AlertType,
  CashMovementType,
  CashSessionStatus,
  Partner,
  Prisma,
} from '../generated/tenant-client';
import { TenantPrismaService } from '../prisma/tenant-prisma.service';
import { zonedDayEndExclusiveUtc, zonedDayStartUtc } from '../common/calendar-date.util';
import { humanizeUserMessage } from '../common/humanize-user-message.util';
import { BudgetService } from './budget.service';
import { addDayKey, localDateKey, storedDateKey } from './finance-date.util';
import {
  daysOverdue,
  dec,
  isPayableSettled,
  isReceivableSettled,
  isTitleCancelled,
  titleBalance,
} from './finance-title-utils';

const FINANCE_ALERT_TYPES: AlertType[] = [
  AlertType.PAYMENT_DUE,
  AlertType.RECEIVABLE_OVERDUE,
  AlertType.CASH_PROJECTION_BELOW_LIMIT,
  AlertType.BUDGET_PACE_WARNING,
  AlertType.PURCHASE_CASH_IMPACT,
];

const DASHBOARD_CASH_SESSION_STATUSES: CashSessionStatus[] = [
  CashSessionStatus.OPEN,
  CashSessionStatus.PENDING_RECONCILIATION,
  CashSessionStatus.RECONCILED,
];

export type DailyFlowPoint = {
  date: string;
  entradas: number;
  saidas: number;
  crAVencer: number;
  cpAVencer: number;
};

@Injectable()
export class FinanceDashboardService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly budget: BudgetService,
  ) {}

  async dashboard(user: JwtPayload) {
    const prisma = await this.tenantPrisma.getClient(user.tenantSlug);
    const now = new Date();
    const todayKey = localDateKey(now);
    const in3 = addDayKey(todayKey, 3);
    const in7 = addDayKey(todayKey, 7);
    const in30 = addDayKey(todayKey, 30);
    const monthStartKey = `${todayKey.slice(0, 7)}-01`;
    const movementFrom = zonedDayStartUtc(monthStartKey);
    const movementTo = zonedDayEndExclusiveUtc(in30);

    const [payables, receivables, alerts, bankAccounts, reconciledSessions, cashMovements] =
      await Promise.all([
      prisma.accountPayable.findMany({ include: { partner: true } }),
      prisma.accountReceivable.findMany({ include: { partner: true } }),
      prisma.alert.findMany({
        where: { status: AlertStatus.OPEN, type: { in: FINANCE_ALERT_TYPES } },
        orderBy: { createdAt: 'desc' },
        take: 12,
      }),
      prisma.bankAccount.findMany(),
      prisma.cashRegisterSession.findMany({
        where: { status: CashSessionStatus.RECONCILED },
        take: 20,
        orderBy: { closedAt: 'desc' },
      }),
      prisma.cashMovement.findMany({
        where: {
          createdAt: { gte: movementFrom, lt: movementTo },
          session: { status: { in: DASHBOARD_CASH_SESSION_STATUSES } },
        },
      }),
    ]);

    let cpOpen = 0;
    let cpOverdue = 0;
    let cpDueToday = 0;
    let cpDue3 = 0;
    let cpDue7 = 0;
    let cpDue30 = 0;
    for (const p of payables) {
      if (isTitleCancelled(p.approvalStatus)) continue;
      if (isPayableSettled(p)) continue;
      const bal = titleBalance(p.amount, p.amountPaid);
      const dueKey = storedDateKey(p.dueDate);
      cpOpen += bal;
      if (daysOverdue(p.dueDate, now) > 0) cpOverdue += bal;
      else if (dueKey === todayKey) cpDueToday += bal;
      if (dueKey <= in3) cpDue3 += bal;
      if (dueKey <= in7) cpDue7 += bal;
      if (dueKey <= in30) cpDue30 += bal;
    }

    let crOpen = 0;
    let crOverdue = 0;
    let crDueToday = 0;
    let crDue3 = 0;
    let crDue7 = 0;
    let crDue30 = 0;
    const byPartner = new Map<string, { name: string; open: number }>();
    for (const r of receivables) {
      if (isTitleCancelled(r.approvalStatus)) continue;
      if (isReceivableSettled(r)) continue;
      const bal = titleBalance(r.amount, r.amountPaid);
      const dueKey = storedDateKey(r.dueDate);
      crOpen += bal;
      if (daysOverdue(r.dueDate, now) > 0) crOverdue += bal;
      else if (dueKey === todayKey) crDueToday += bal;
      if (dueKey <= in3) crDue3 += bal;
      if (dueKey <= in7) crDue7 += bal;
      if (dueKey <= in30) crDue30 += bal;
      const cur = byPartner.get(r.partnerId) ?? { name: r.partner.name, open: 0 };
      cur.open += bal;
      byPartner.set(r.partnerId, cur);
    }

    const topClients = [...byPartner.entries()]
      .map(([partnerId, v]) => ({
        partnerId,
        partnerName: v.name,
        openBalance: v.open,
        sharePct: crOpen > 0 ? (v.open / crOpen) * 100 : 0,
      }))
      .sort((a, b) => b.openBalance - a.openBalance)
      .slice(0, 5);

    let cashBase = bankAccounts.reduce((s, b) => s + dec(b.balance), 0);
    if (reconciledSessions[0]?.closingBalance != null) {
      cashBase += dec(reconciledSessions[0].closingBalance);
    }

    const dailyFlow = this.buildDailyFlow(todayKey, payables, receivables, cashMovements);

    const ym = todayKey.slice(0, 7);
    const budgetProgress = await this.budget.listWithProgress(user, ym);

    return {
      payables: {
        open: cpOpen,
        overdue: cpOverdue,
        dueToday: cpDueToday,
        dueNext3: cpDue3,
        dueNext7: cpDue7,
        dueNext30: cpDue30,
      },
      receivables: {
        open: crOpen,
        overdue: crOverdue,
        dueToday: crDueToday,
        dueNext3: crDue3,
        dueNext7: crDue7,
        dueNext30: crDue30,
      },
      openAlertsCount: alerts.length,
      topClients,
      alerts: alerts.map((a) => ({ ...a, message: humanizeUserMessage(a.message) })),
      cashBase,
      dailyFlow,
      budgetYearMonth: ym,
      budgetProgress,
    };
  }

  private buildDailyFlow(
    todayKey: string,
    payables: (AccountPayable & { partner: Partner })[],
    receivables: (AccountReceivable & { partner: Partner })[],
    cashMovements: { type: CashMovementType; amount: Prisma.Decimal; createdAt: Date }[],
  ): DailyFlowPoint[] {
    const monthStart = `${todayKey.slice(0, 7)}-01`;
    const lastChartDay = addDayKey(todayKey, 30);
    const map = new Map<string, DailyFlowPoint>();

    const ensure = (date: string): DailyFlowPoint => {
      let row = map.get(date);
      if (!row) {
        row = { date, entradas: 0, saidas: 0, crAVencer: 0, cpAVencer: 0 };
        map.set(date, row);
      }
      return row;
    };

    for (let key = monthStart; key <= lastChartDay; key = addDayKey(key, 1)) {
      ensure(key);
    }

    for (const p of payables) {
      const dueKey = storedDateKey(p.dueDate);
      if (map.has(dueKey) && !isPayableSettled(p)) {
        ensure(dueKey).cpAVencer += titleBalance(p.amount, p.amountPaid);
      }
      if (isPayableSettled(p)) {
        const paidKey = p.paidAt ? localDateKey(p.paidAt) : dueKey;
        if (map.has(paidKey)) {
          ensure(paidKey).saidas += dec(p.amountPaid);
        }
      }
    }

    for (const r of receivables) {
      const dueKey = storedDateKey(r.dueDate);
      if (map.has(dueKey) && !isReceivableSettled(r)) {
        ensure(dueKey).crAVencer += titleBalance(r.amount, r.amountPaid);
      }
      if (isReceivableSettled(r)) {
        const recvKey = r.receivedAt ? localDateKey(r.receivedAt) : dueKey;
        if (map.has(recvKey)) {
          ensure(recvKey).entradas += dec(r.amountPaid);
        }
      }
    }

    for (const m of cashMovements) {
      const key = localDateKey(m.createdAt);
      if (!map.has(key)) continue;
      const v = dec(m.amount);
      if (m.type === CashMovementType.IN) ensure(key).entradas += v;
      else ensure(key).saidas += v;
    }

    for (const row of map.values()) {
      row.entradas = Math.round(row.entradas * 100) / 100;
      row.saidas = Math.round(row.saidas * 100) / 100;
      row.crAVencer = Math.round(row.crAVencer * 100) / 100;
      row.cpAVencer = Math.round(row.cpAVencer * 100) / 100;
    }

    return [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
  }
}
