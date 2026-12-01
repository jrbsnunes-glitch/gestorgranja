'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Button } from '@gestor-granja/ui';
import { AdminShell } from '@/components/admin-shell';
import { FormCadastroModal, PageIntro } from '@/components/crud';
import { ChartAccountSelect } from '@/components/chart-account-select';
import { BrlMoneyInput } from '@/components/brl-money-input';
import { SaleReceiptButtons } from '@/components/vendas/sale-receipt-actions';
import { ErrorBox, Field, inputClass } from '@/components/ui-parts';
import { apiFetch } from '@/lib/api';
import { businessTodayDayKey, formatCalendarDatePtBR } from '@/lib/calendar-date';
import { formatBrl } from '@/lib/money';
import { formatRecordControl } from '@/lib/record-control';

type ExpenseRow = {
  id: string;
  amount: string | number;
  reason?: string | null;
  chartAccountId?: string | null;
  chartAccount?: { code: string; name: string } | null;
};

type DayBook = {
  date: string;
  sessionId: string | null;
  summary: { inflow: number; outflow: number; expenses: number; expectedBalance: number };
  expenses: ExpenseRow[];
  sales: { id: string; controlNumber: number; partnerName: string; totalAmount: number; paymentLabel: string }[];
};

function shiftDayKey(key: string, days: number) {
  const d = new Date(`${key}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function labelDay(key: string) {
  return formatCalendarDatePtBR(`${key}T12:00:00.000Z`);
}

export default function VendasDoDiaPage() {
  const [dayKey, setDayKey] = useState(businessTodayDayKey);
  const [book, setBook] = useState<DayBook | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [editing, setEditing] = useState<ExpenseRow | null>(null);
  const [busy, setBusy] = useState(false);
  const today = businessTodayDayKey();

  const load = useCallback((date: string) => {
    void apiFetch<DayBook>(`/v1/cash/day-book?date=${encodeURIComponent(date)}`)
      .then(setBook)
      .catch((err) => {
        setBook(null);
        setError(err instanceof Error ? err.message : 'Erro ao carregar o dia');
      });
  }, []);

  useEffect(() => {
    load(dayKey);
  }, [dayKey, load]);

  function openNewExpense() {
    setError(null);
    setEditing(null);
    setExpenseOpen(true);
  }

  async function submitExpense(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const fd = new FormData(e.currentTarget);
    const amount = Number(fd.get('amount'));
    const reason = String(fd.get('reason') || '').trim() || undefined;
    const chartAccountId = String(fd.get('chartAccountId') || '').trim() || undefined;
    try {
      if (editing) {
        if (!shown?.sessionId) throw new Error('Não há movimento neste dia para alterar.');
        await apiFetch(`/v1/cash/sessions/${shown.sessionId}/movements/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ type: 'OUT', isExpense: true, amount, reason, chartAccountId, paymentMethod: 'CASH' }),
        });
      } else {
        await apiFetch('/v1/cash/day-book/expenses', {
          method: 'POST',
          body: JSON.stringify({ date: dayKey, amount, reason, chartAccountId }),
        });
      }
      setExpenseOpen(false);
      setEditing(null);
      load(dayKey);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao lançar despesa');
    } finally {
      setBusy(false);
    }
  }

  async function deleteExpense(row: ExpenseRow) {
    if (!shown?.sessionId) return;
    if (!confirm('Excluir esta despesa do dia?')) return;
    setError(null);
    try {
      await apiFetch(`/v1/cash/sessions/${shown.sessionId}/movements/${row.id}`, { method: 'DELETE' });
      load(dayKey);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir despesa');
    }
  }

  const shown = book?.date === dayKey ? book : null;
  const summary = shown?.summary;

  return (
    <AdminShell title="Vendas do Dia">
      <PageIntro
        title="Vendas do Dia"
        description="Vendas e despesas agrupadas pelo dia civil de Manaus, sem abertura de caixa."
        showModuleTabs={false}
      />
      <ErrorBox message={error} />

      <section className="mx-auto w-full max-w-7xl space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/vendas"
            className="inline-flex h-11 items-center justify-center rounded-md bg-white px-4 text-sm font-semibold text-slate-800 ring-1 ring-slate-300 hover:bg-slate-50"
          >
            Voltar às vendas
          </Link>
          <Button type="button" variant="secondary" className="h-11 px-4" onClick={openNewExpense}>
            Despesa
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" className="h-11 px-4" onClick={() => setDayKey(shiftDayKey(dayKey, -1))}>
            Dia anterior
          </Button>
          <label className="block">
            <span className="sr-only">Data</span>
            <input
              type="date"
              aria-label="Data"
              className={`${inputClass} h-11 w-auto py-0`}
              value={dayKey}
              onChange={(e) => e.target.value && setDayKey(e.target.value)}
            />
          </label>
          <Button type="button" variant="secondary" className="h-11 px-4" onClick={() => setDayKey(shiftDayKey(dayKey, 1))}>
            Dia seguinte
          </Button>
          {dayKey !== today ? (
            <Button type="button" variant="secondary" className="h-11 px-4" onClick={() => setDayKey(today)}>
              Hoje
            </Button>
          ) : null}
          <p className="flex h-11 items-center text-sm text-slate-600">{labelDay(dayKey)} · horário de Manaus</p>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          <div className="rounded-xl border border-emerald-200 bg-white px-4 py-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">Entradas</p>
            <p className="mt-1 text-3xl font-bold tabular-nums text-emerald-950">{formatBrl(summary?.inflow ?? 0)}</p>
            <p className="mt-2 text-sm text-slate-600">Vendas à vista deste dia. Boleto e requisição ficam de fora.</p>
          </div>
          <div className="rounded-xl border border-rose-200 bg-white px-4 py-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-rose-800">Saídas</p>
            <p className="mt-1 text-3xl font-bold tabular-nums text-rose-900">{formatBrl(summary?.outflow ?? 0)}</p>
            <p className="mt-2 text-sm text-slate-600">
              {(summary?.expenses ?? 0) > 0
                ? `Despesas do dia: ${formatBrl(summary?.expenses ?? 0)}.`
                : 'Despesas lançadas neste dia.'}
            </p>
          </div>
          <div className="rounded-xl border border-slate-300 bg-slate-900 px-4 py-4 text-white">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-300">Saldo do dia</p>
            <p className="mt-1 text-3xl font-bold tabular-nums">{formatBrl(summary?.expectedBalance ?? 0)}</p>
            <p className="mt-2 text-sm text-slate-300">Entradas menos saídas deste dia.</p>
          </div>
        </div>

        <div className="grid gap-4 xl:grid-cols-12">
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm xl:col-span-7">
            <div className="border-b border-slate-100 px-4 py-3">
              <h3 className="text-base font-semibold text-slate-900">Vendas de {labelDay(dayKey)}</h3>
            </div>
            {!shown || shown.sales.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-slate-500">Nenhuma venda confirmada neste dia.</p>
            ) : (
              <ul className="max-h-[28rem] divide-y divide-slate-100 overflow-y-auto">
                {shown.sales.map((sale) => (
                  <li key={sale.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-900">
                        {formatRecordControl(sale.controlNumber)} · {sale.partnerName}
                      </p>
                      <p className="truncate text-xs text-slate-500">
                        {formatBrl(sale.totalAmount)} · {sale.paymentLabel}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                      <SaleReceiptButtons orderId={sale.id} returnHref="/vendas/dia" compact />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm xl:col-span-5">
            <div className="border-b border-slate-100 px-4 py-3">
              <h3 className="text-base font-semibold text-slate-900">Despesas de {labelDay(dayKey)}</h3>
            </div>
            {!shown || shown.expenses.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-slate-500">Nenhuma despesa neste dia.</p>
            ) : (
              <ul className="max-h-[28rem] divide-y divide-slate-100 overflow-y-auto">
                {shown.expenses.map((row) => (
                  <li key={row.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-900">
                        {formatBrl(Number(row.amount))}
                        {row.reason ? ` · ${row.reason}` : ''}
                      </p>
                      <p className="truncate text-xs text-slate-500">
                        {row.chartAccount ? `${row.chartAccount.code} — ${row.chartAccount.name}` : 'Sem centro de custo'}
                      </p>
                    </div>
                    <div className="flex shrink-0 gap-1.5">
                      <Button
                        type="button"
                        variant="secondary"
                        className="h-8 px-2.5 text-xs"
                        onClick={() => {
                          setEditing(row);
                          setExpenseOpen(true);
                        }}
                      >
                        Editar
                      </Button>
                      <Button type="button" variant="secondary" className="h-8 px-2.5 text-xs" onClick={() => void deleteExpense(row)}>
                        Excluir
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      <FormCadastroModal
        open={expenseOpen}
        onClose={() => {
          setExpenseOpen(false);
          setEditing(null);
        }}
        title={editing ? 'Editar despesa' : 'Despesa do dia'}
        hint={`Lançamento em ${labelDay(dayKey)}, horário de Manaus.`}
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setExpenseOpen(false);
                setEditing(null);
              }}
            >
              Cancelar
            </Button>
            <Button type="submit" form="day-expense-form" disabled={busy}>
              {editing ? 'Salvar despesa' : 'Incluir despesa'}
            </Button>
          </>
        }
      >
        <form id="day-expense-form" onSubmit={submitExpense} className="grid gap-3" key={editing?.id ?? `new-${dayKey}`}>
          <Field label="Valor (R$)">
            <BrlMoneyInput name="amount" className={inputClass} required min={0.01} defaultValue={editing ? Number(editing.amount) : undefined} />
          </Field>
          <Field label="Centro de custo">
            <ChartAccountSelect flow="payable" allowEmpty emptyLabel="Selecione…" defaultValue={editing?.chartAccountId ?? ''} />
          </Field>
          <Field label="Observação">
            <input name="reason" className={inputClass} placeholder="Descrição da despesa" defaultValue={editing?.reason ?? ''} />
          </Field>
        </form>
      </FormCadastroModal>
    </AdminShell>
  );
}
