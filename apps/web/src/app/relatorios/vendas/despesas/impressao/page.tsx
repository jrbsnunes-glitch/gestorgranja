'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ReportPrintActions } from '@/components/report-print-actions';
import { StandardReportHeader } from '@/components/crud/standard-report-header';
import { apiFetch } from '@/lib/api';
import { formatCalendarDatePtBR } from '@/lib/calendar-date';
import { formatBrl } from '@/lib/money';
import { formatRecordControl } from '@/lib/record-control';
import { useReportAutoPrint } from '@/lib/use-report-auto-print';

type ExpenseRow = {
  id: string;
  amount: number;
  reason: string | null;
  dayKey: string;
  chartAccount: { code: string; name: string } | null;
  sessionControlNumber: number;
  dayBook: boolean;
};

type ExpenseList = {
  total: number;
  items: ExpenseRow[];
  chartAccount: { code: string; name: string } | null;
};

function PrintBody() {
  const sp = useSearchParams();
  const from = sp.get('from') ?? '';
  const to = sp.get('to') ?? '';
  const chartAccountId = sp.get('chartAccountId') ?? '';
  const [data, setData] = useState<ExpenseList | null>(null);
  const [daySales, setDaySales] = useState(false);
  const [modeReady, setModeReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = new URLSearchParams();
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    if (chartAccountId) q.set('chartAccountId', chartAccountId);
    void apiFetch<ExpenseList>(`/v1/cash/expenses?${q.toString()}`)
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Erro ao carregar despesas'));
    void apiFetch<{ salesDeskMode?: string }>('/v1/cadastros/company')
      .then((company) => setDaySales(company.salesDeskMode === 'DAY_SALES'))
      .catch(() => setDaySales(false))
      .finally(() => setModeReady(true));
  }, [from, to, chartAccountId]);

  useReportAutoPrint(data != null && modeReady && !error);

  const periodText = useMemo(() => {
    if (!from && !to) return 'Todo o período';
    return `${from ? formatCalendarDatePtBR(from) : '…'} a ${to ? formatCalendarDatePtBR(to) : '…'}`;
  }, [from, to]);
  const accountText = data?.chartAccount
    ? `${data.chartAccount.code} — ${data.chartAccount.name}`
    : 'Todos os centros de custo';

  return (
    <div className="mx-auto max-w-6xl p-6 print:p-0">
      <ReportPrintActions />
      <StandardReportHeader
        documentTitle="Despesas"
        documentExtras={
          <p className="mt-1 text-sm text-slate-600">
            Período: {periodText} · Centro de custo: {accountText} · {data?.items.length ?? 0} despesa(s) ·{' '}
            {formatBrl(data?.total ?? 0)}
          </p>
        }
      />
      {error ? <p className="text-sm text-red-700">{error}</p> : null}
      {!data && !error ? <p className="text-sm text-slate-600">Carregando dados…</p> : null}
      {data && !error ? (
        <table className="w-full min-w-[640px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-slate-300 text-left text-xs uppercase tracking-wide text-slate-600">
              <th className="py-2 pr-2">Data</th>
              <th className="py-2 pr-2">Centro de custo</th>
              <th className="py-2 pr-2">Observação</th>
              <th className="py-2 pr-2">Origem</th>
              <th className="py-2 text-right">Valor</th>
            </tr>
          </thead>
          <tbody>
            {data.items.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-6 text-center text-slate-500">
                  Nenhuma despesa encontrada com os filtros informados.
                </td>
              </tr>
            ) : (
              data.items.map((row) => (
                <tr key={row.id} className="border-b border-slate-100">
                  <td className="py-2 pr-2 tabular-nums">{formatCalendarDatePtBR(row.dayKey)}</td>
                  <td className="py-2 pr-2">
                    {row.chartAccount ? `${row.chartAccount.code} — ${row.chartAccount.name}` : '—'}
                  </td>
                  <td className="py-2 pr-2">{row.reason || '—'}</td>
                  <td className="py-2 pr-2">
                    {daySales || row.dayBook
                      ? 'Vendas do dia'
                      : `Caixa ${formatRecordControl(row.sessionControlNumber)}`}
                  </td>
                  <td className="py-2 text-right tabular-nums">{formatBrl(row.amount)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}

export default function DespesasImpressaoPage() {
  return (
    <Suspense fallback={<p className="p-6 text-sm">Carregando…</p>}>
      <PrintBody />
    </Suspense>
  );
}
