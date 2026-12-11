'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@gestor-granja/ui';
import { PageCard } from '@/components/ui-parts';
import { apiFetch } from '@/lib/api';
import { errorMessage } from '@/lib/labels';

type Connection = {
  id: string;
  userName: string;
  username: string;
  connectedAt: string;
  lastUsedAt: string | null;
};

function when(value: string | null): string {
  if (!value) return 'Ainda não usado';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Manaus',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(value));
}

export function ClaudeConnections() {
  const [rows, setRows] = useState<Connection[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    void apiFetch<Connection[]>('/v1/mcp/connections')
      .then((list) => {
        setRows(list);
        setError(null);
      })
      .catch((err) => setError(errorMessage(err)));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function revoke(id: string) {
    setBusy(id);
    setError(null);
    try {
      await apiFetch(`/v1/mcp/connections/${id}/revoke`, { method: 'POST', body: '{}' });
      load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <PageCard title="Conexões do Claude">
      {error ? <p className="mb-3 text-sm text-red-700">{error}</p> : null}
      {rows == null ? <p className="text-sm text-slate-500">Carregando…</p> : null}
      {rows?.length === 0 ? <p className="text-sm text-slate-500">Nenhuma conexão ativa.</p> : null}
      {rows && rows.length > 0 ? (
        <ul className="divide-y divide-slate-100">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
              <div>
                <p className="font-medium text-slate-800">
                  {row.userName}
                  {row.username ? <span className="font-normal text-slate-500"> · {row.username}</span> : null}
                </p>
                <p className="text-slate-500">Conectou em {when(row.connectedAt)}</p>
                <p className="text-slate-500">Último uso {when(row.lastUsedAt)}</p>
              </div>
              <Button type="button" variant="secondary" disabled={busy === row.id} onClick={() => void revoke(row.id)}>
                Revogar
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </PageCard>
  );
}
