'use client';

import Link from 'next/link';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Button } from '@gestor-granja/ui';
import { AdminShell } from '@/components/admin-shell';
import { BrlMoneyInput } from '@/components/brl-money-input';
import { ChartAccountSelect } from '@/components/chart-account-select';
import { FilterModal, FormCadastroModal, PageIntro } from '@/components/crud';
import { ErrorBox, Field, inputClass } from '@/components/ui-parts';
import { apiFetch } from '@/lib/api';
import { businessTodayDayKey, formatCalendarDatePtBR } from '@/lib/calendar-date';
import { formatBrl } from '@/lib/money';
import { formatRecordControl } from '@/lib/record-control';
import { navigateToReportPrint } from '@/lib/report-print-nav';

type SalesDeskMode = 'DAILY_CASH' | 'DAY_SALES';

type ExpenseRow = {
  id: string;
  amount: number;
  reason: string | null;
  dayKey: string;
  chartAccountId: string | null;
  chartAccount: { id: string; code: string; name: string } | null;
  sessionId: string;
  sessionStatus: string;
  sessionControlNumber: number;
  dayBook: boolean;
};

type ExpenseList = {
  total: number;
  items: ExpenseRow[];
  chartAccount: { id: string; code: string; name: string } | null;
};

type Filters = { from: string; to: string; chartAccountId: string };

function currentMonthRange(): Filters {
  const today = businessTodayDayKey();
  const [year, month] = today.split('-');
  const last = new Date(Number(year), Number(month), 0).getDate();
  return {
    from: `${year}-${month}-01`,
    to: `${year}-${month}-${String(last).padStart(2, '0')}`,
    chartAccountId: '',
  };
}

function expenseQuery(filters: Filters) {
  const q = new URLSearchParams();
  if (filters.from) q.set('from', filters.from);
  if (filters.to) q.set('to', filters.to);
  if (filters.chartAccountId) q.set('chartAccountId', filters.chartAccountId);
  return q;
}

function canEdit(row: ExpenseRow) {
  return row.sessionStatus === 'OPEN' || row.sessionStatus === 'PENDING_RECONCILIATION';
}

export default function DespesasPage() {
  const [filters, setFilters] = useState<Filters>(currentMonthRange);
  const [filterOpen, setFilterOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ExpenseRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [list, setList] = useState<ExpenseList | null>(null);
  const [mode, setMode] = useState<SalesDeskMode>('DAILY_CASH');
  const [openCashId, setOpenCashId] = useState<string | null>(null);

  const load = useCallback(() => {
    const q = expenseQuery(filters);
    void apiFetch<ExpenseList>(`/v1/cash/expenses?${q.toString()}`)
      .then(setList)
      .catch((err) => setError(err instanceof Error ? err.message : 'Erro ao carregar despesas'));
  }, [filters]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    void apiFetch<{ salesDeskMode?: SalesDeskMode }>('/v1/cadastros/company').then((company) => {
      setMode(company.salesDeskMode === 'DAY_SALES' ? 'DAY_SALES' : 'DAILY_CASH');
    });
    void apiFetch<{ id: string } | null>('/v1/cash/sessions/open/me')
      .then((session) => setOpenCashId(session?.id ?? null))
      .catch(() => setOpenCashId(null));
  }, []);

  function readFilters(fd: FormData): Filters {
    return {
      from: String(fd.get('from') || ''),
      to: String(fd.get('to') || ''),
      chartAccountId: String(fd.get('chartAccountId') || ''),
    };
  }

  function applyFilters(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setFilters(readFilters(new FormData(e.currentTarget)));
    setFilterOpen(false);
  }

  function printReport(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const next = readFilters(new FormData(e.currentTarget));
    if (!next.from || !next.to) {
      setError('Informe o período da impressão.');
      return;
    }
    setError(null);
    setPrintOpen(false);
    navigateToReportPrint(`/relatorios/vendas/despesas/impressao?${expenseQuery(next).toString()}`, '/vendas/despesas');
  }

  function openCreate() {
    setEditing(null);
    setError(null);
    setFormOpen(true);
  }

  async function submitExpense(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const fd = new FormData(e.currentTarget);
    const amount = Number(fd.get('amount'));
    const chartAccountId = String(fd.get('chartAccountId') || '');
    const reason = String(fd.get('reason') || '').trim() || undefined;
    const date = String(fd.get('date') || '') || businessTodayDayKey();
    try {
      if (editing) {
        await apiFetch(`/v1/cash/sessions/${editing.sessionId}/movements/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            type: 'OUT',
            isExpense: true,
            amount,
            chartAccountId,
            reason,
            paymentMethod: 'CASH',
          }),
        });
      } else if (mode === 'DAY_SALES') {
        await apiFetch('/v1/cash/day-book/expenses', {
          method: 'POST',
          body: JSON.stringify({ date, amount, chartAccountId, reason }),
        });
      } else {
        if (!openCashId) {
          setError('Abra o caixa antes de lançar despesas.');
          return;
        }
        await apiFetch(`/v1/cash/sessions/${openCashId}/movements`, {
          method: 'POST',
          body: JSON.stringify({
            type: 'OUT',
            isExpense: true,
            amount,
            chartAccountId,
            reason,
            paymentMethod: 'CASH',
          }),
        });
      }
      setFormOpen(false);
      setEditing(null);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar a despesa');
    } finally {
      setBusy(false);
    }
  }

  async function deleteExpense(row: ExpenseRow) {
    if (!canEdit(row)) return;
    if (!confirm('Excluir esta despesa?')) return;
    setError(null);
    try {
      await apiFetch(`/v1/cash/sessions/${row.sessionId}/movements/${row.id}`, { method: 'DELETE' });
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir a despesa');
    }
  }

  const periodText =
    filters.from || filters.to
      ? `${filters.from ? formatCalendarDatePtBR(filters.from) : '…'} a ${filters.to ? formatCalendarDatePtBR(filters.to) : '…'}`
      : 'Todo o período';
  const accountText = list?.chartAccount
    ? `${list.chartAccount.code} — ${list.chartAccount.name}`
    : 'Todos os centros de custo';

  return (
    <AdminShell title="Despesas">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <PageIntro
          title="Despesas"
          description="Despesas lançadas no caixa ou em Vendas do Dia, no horário de Manaus."
          showModuleTabs={false}
        />
        <div className="flex flex-wrap gap-2">
          <Link
            href="/vendas"
            className="inline-flex h-11 items-center justify-center rounded-md bg-slate-200 px-4 text-sm font-medium text-slate-900 hover:bg-slate-300"
          >
            Voltar às vendas
          </Link>
          <Button type="button" variant="secondary" className="h-11" onClick={() => setFilterOpen(true)}>
            Filtrar
          </Button>
          <Button type="button" variant="secondary" className="h-11" onClick={() => setPrintOpen(true)}>
            Imprimir
          </Button>
          <Button type="button" className="h-11" onClick={openCreate}>
            Nova despesa
          </Button>
        </div>
      </div>

      <ErrorBox message={error} />

      <p className="mb-3 text-sm text-slate-600">
        {periodText} · {accountText} · {list?.items.length ?? 0} despesa(s) ·{' '}
        <span className="font-semibold tabular-nums text-slate-900">{formatBrl(list?.total ?? 0)}</span>
      </p>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {!list ? (
          <p className="px-4 py-10 text-center text-sm text-slate-500">Carregando…</p>
        ) : list.items.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-slate-500">Nenhuma despesa neste filtro.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {list.items.map((row) => (
              <li key={row.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-900">
                    {formatCalendarDatePtBR(row.dayKey)} · {formatBrl(row.amount)}
                    {row.reason ? ` · ${row.reason}` : ''}
                  </p>
                  <p className="truncate text-xs text-slate-500">
                    {row.chartAccount ? `${row.chartAccount.code} — ${row.chartAccount.name}` : 'Sem centro de custo'}
                    {' · '}
                    {row.dayBook ? 'Vendas do dia' : `Caixa ${formatRecordControl(row.sessionControlNumber)}`}
                  </p>
                </div>
                {canEdit(row) ? (
                  <div className="flex shrink-0 gap-1.5">
                    <Button
                      type="button"
                      variant="secondary"
                      className="h-8 px-2.5 text-xs"
                      onClick={() => {
                        setEditing(row);
                        setFormOpen(true);
                      }}
                    >
                      Editar
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      className="h-8 px-2.5 text-xs"
                      onClick={() => void deleteExpense(row)}
                    >
                      Excluir
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      <FilterModal open={filterOpen} title="Filtrar despesas" onClose={() => setFilterOpen(false)}>
        <form key={`${filters.from}-${filters.to}-${filters.chartAccountId}`} onSubmit={applyFilters} className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Período de">
              <input type="date" name="from" className={inputClass} defaultValue={filters.from} />
            </Field>
            <Field label="Período até">
              <input type="date" name="to" className={inputClass} defaultValue={filters.to} />
            </Field>
          </div>
          <Field label="Centro de custo">
            <ChartAccountSelect
              flow="payable"
              allowEmpty
              emptyLabel="Todos os centros de custo"
              defaultValue={filters.chartAccountId}
            />
          </Field>
          <div className="mt-1 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setFilters({ from: '', to: '', chartAccountId: '' });
                setFilterOpen(false);
              }}
            >
              Limpar
            </Button>
            <Button type="button" variant="secondary" onClick={() => setFilterOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit">Aplicar</Button>
          </div>
        </form>
      </FilterModal>

      <FormCadastroModal
        open={printOpen}
        onClose={() => setPrintOpen(false)}
        title="Impressão de despesas"
        hint="Escolha o período e, se quiser, um centro de custo."
        footer={
          <>
            <Button type="button" variant="secondary" onClick={() => setPrintOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" form="despesas-print-form">
              Imprimir
            </Button>
          </>
        }
      >
        <form id="despesas-print-form" onSubmit={printReport} className="grid gap-3" key={`print-${filters.from}-${filters.to}-${filters.chartAccountId}`}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Período de">
              <input type="date" name="from" className={inputClass} required defaultValue={filters.from} />
            </Field>
            <Field label="Período até">
              <input type="date" name="to" className={inputClass} required defaultValue={filters.to} />
            </Field>
          </div>
          <Field label="Centro de custo">
            <ChartAccountSelect
              flow="payable"
              allowEmpty
              emptyLabel="Todos os centros de custo"
              defaultValue={filters.chartAccountId}
            />
          </Field>
        </form>
      </FormCadastroModal>

      <FormCadastroModal
        open={formOpen}
        onClose={() => {
          setFormOpen(false);
          setEditing(null);
        }}
        title={editing ? 'Editar despesa' : 'Nova despesa'}
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setFormOpen(false);
                setEditing(null);
              }}
            >
              Cancelar
            </Button>
            <Button type="submit" form="despesa-form" disabled={busy}>
              {editing ? 'Salvar despesa' : 'Lançar despesa'}
            </Button>
          </>
        }
      >
        <form id="despesa-form" onSubmit={submitExpense} className="grid gap-3" key={editing?.id ?? 'nova'}>
          {!editing && mode === 'DAY_SALES' ? (
            <Field label="Data">
              <input type="date" name="date" className={inputClass} required defaultValue={businessTodayDayKey()} />
            </Field>
          ) : null}
          {!editing && mode === 'DAILY_CASH' ? (
            <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-800">
              A despesa entra no caixa aberto.
            </p>
          ) : null}
          <Field label="Valor (R$)">
            <BrlMoneyInput
              name="amount"
              className={inputClass}
              required
              min={0.01}
              defaultValue={editing ? editing.amount : undefined}
            />
          </Field>
          <Field label="Centro de custo">
            <ChartAccountSelect flow="payable" required defaultValue={editing?.chartAccountId ?? ''} />
          </Field>
          <Field label="Observação">
            <input
              name="reason"
              className={inputClass}
              placeholder="Ex.: combustível, material de limpeza…"
              defaultValue={editing?.reason ?? ''}
            />
          </Field>
        </form>
      </FormCadastroModal>
    </AdminShell>
  );
}
