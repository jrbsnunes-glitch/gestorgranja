'use client';

import { Button } from '@gestor-granja/ui';
import { navigateToReportPrint } from '@/lib/report-print-nav';

export function saleReceiptHref(orderId: string, secondCopy = false) {
  const q = new URLSearchParams({ id: orderId });
  if (secondCopy) q.set('via', '2');
  return `/vendas/impressao?${q.toString()}`;
}

export function SaleReceiptButtons({
  orderId,
  returnHref = '/vendas',
  compact = false,
}: {
  orderId: string;
  returnHref?: string;
  compact?: boolean;
}) {
  const className = compact ? 'h-8 px-2.5 text-xs' : undefined;
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        className={className}
        onClick={() => navigateToReportPrint(saleReceiptHref(orderId), returnHref)}
      >
        Visualizar
      </Button>
      <Button
        type="button"
        variant="secondary"
        className={className}
        onClick={() => navigateToReportPrint(saleReceiptHref(orderId, true), returnHref)}
      >
        Segunda via
      </Button>
    </>
  );
}
