'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Button } from '@gestor-granja/ui';
import { AdminShell } from '@/components/admin-shell';
import { MiniPdvModal } from '@/components/vendas/mini-pdv-modal';
import { apiFetch } from '@/lib/api';
import { formatRecordControl } from '@/lib/record-control';

type SalesDeskMode = 'DAILY_CASH' | 'DAY_SALES';

function safeReturnTo(raw: string | null) {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return '/vendas';
  return raw;
}

function RealizarVendaBody() {
  const router = useRouter();
  const params = useSearchParams();
  const returnTo = safeReturnTo(params.get('returnTo'));
  const cashSessionId = params.get('cashSessionId');
  const cashSaleDate = params.get('cashSaleDate');
  const [gate, setGate] = useState<'loading' | 'ok' | 'blocked'>('loading');
  const [title, setTitle] = useState('Realizar vendas');
  const [daySales, setDaySales] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const company = await apiFetch<{ salesDeskMode?: SalesDeskMode }>('/v1/cadastros/company');
        const mode = company.salesDeskMode === 'DAY_SALES' ? 'DAY_SALES' : 'DAILY_CASH';
        if (cancelled) return;
        if (mode === 'DAY_SALES') {
          setDaySales(true);
          setTitle('Realizar vendas');
          setGate('ok');
          return;
        }
        if (!cashSessionId) {
          setGate('blocked');
          return;
        }
        const sessions = await apiFetch<{ id: string; controlNumber: number; status: string }[]>(
          '/v1/cash/sessions/open/list',
        );
        if (cancelled) return;
        const session = sessions.find((row) => row.id === cashSessionId && row.status === 'OPEN');
        if (!session) {
          setGate('blocked');
          return;
        }
        setTitle(`Realizar vendas — caixa ${formatRecordControl(session.controlNumber)}`);
        setGate('ok');
      } catch {
        if (!cancelled) setGate('blocked');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cashSessionId]);

  function leave() {
    router.push(returnTo);
  }

  return (
    <AdminShell title="Realizar venda">
      {gate === 'loading' ? <p className="text-sm text-slate-600">Carregando…</p> : null}
      {gate === 'blocked' ? (
        <div className="mx-auto max-w-lg rounded-2xl border border-amber-200 bg-amber-50 px-5 py-6">
          <p className="text-sm text-amber-950">Abra o caixa antes de registrar vendas.</p>
          <Button type="button" className="mt-4" onClick={leave}>
            Voltar
          </Button>
        </div>
      ) : null}
      {gate === 'ok' ? (
        <MiniPdvModal
          open
          layout="page"
          title={title}
          onClose={leave}
          cashSessionId={daySales ? null : cashSessionId}
          cashSaleDate={daySales ? null : cashSaleDate}
        />
      ) : null}
    </AdminShell>
  );
}

export default function RealizarVendaPage() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-slate-600">Carregando…</p>}>
      <RealizarVendaBody />
    </Suspense>
  );
}
