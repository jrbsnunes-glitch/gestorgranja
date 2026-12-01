'use client';

import { useEffect, useState } from 'react';
import { RecordViewModal } from '@/components/crud';
import { apiFetch } from '@/lib/api';
import { formatCalendarDatePtBR } from '@/lib/calendar-date';
import { formatBrl } from '@/lib/money';
import { formatRecordControl } from '@/lib/record-control';

type ReceiptPayload = {
  sale: {
    controlNumber: number;
    status: string;
    orderDate: string;
    totalAmount: number;
    subtotal: number;
    discount: number;
    paymentLabel: string;
    partnerName: string;
    items: {
      name: string;
      quantity: number;
      unit: string;
      unitPrice: number;
      discount: number;
      lineTotal: number;
    }[];
  };
};

function statusLabel(status: string) {
  if (status === 'CONFIRMED') return 'Confirmada';
  if (status === 'CANCELLED') return 'Cancelada';
  if (status === 'DRAFT') return 'Rascunho';
  return status;
}

export function SaleRecordModal({ orderId, onClose }: { orderId: string | null; onClose: () => void }) {
  const [data, setData] = useState<ReceiptPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!orderId) {
      setData(null);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    void apiFetch<ReceiptPayload>(`/v1/commercial/orders/${encodeURIComponent(orderId)}/receipt`)
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Não foi possível abrir a venda'))
      .finally(() => setLoading(false));
  }, [orderId]);

  const sale = data?.sale;

  return (
    <RecordViewModal
      open={orderId != null}
      onClose={onClose}
      title={sale ? `Venda ${formatRecordControl(sale.controlNumber)}` : 'Venda'}
      wide
      loading={loading}
      error={error}
      sections={
        sale
          ? [
              {
                title: 'Cadastro',
                fields: [
                  { label: 'Controle', value: formatRecordControl(sale.controlNumber) },
                  { label: 'Data', value: formatCalendarDatePtBR(sale.orderDate) },
                  { label: 'Cliente', value: sale.partnerName },
                  { label: 'Situação', value: statusLabel(sale.status) },
                  { label: 'Pagamento', value: sale.paymentLabel },
                  { label: 'Total', value: formatBrl(sale.totalAmount) },
                  { label: 'Subtotal', value: formatBrl(sale.subtotal) },
                  { label: 'Desconto', value: formatBrl(sale.discount) },
                ],
              },
              {
                title: 'Itens',
                empty: 'Nenhum item nesta venda.',
                columns: ['Produto', 'Qtd', 'Unitário', 'Desconto', 'Total'],
                rows: sale.items.map((item) => [
                  item.name,
                  `${item.quantity.toLocaleString('pt-BR')} ${item.unit}`,
                  formatBrl(item.unitPrice),
                  formatBrl(item.discount),
                  formatBrl(item.lineTotal),
                ]),
              },
            ]
          : []
      }
    />
  );
}
