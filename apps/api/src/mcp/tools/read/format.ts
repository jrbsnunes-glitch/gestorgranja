import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  calendarDayKeyInTz,
  dayKeysDiff,
  DEFAULT_BUSINESS_TZ,
  prismaDateOnly,
  prismaDateToDayKey,
} from '../../../common/calendar-date.util';

/** Único relógio das leituras MCP: hoje, atrasadas e mês em America/Manaus. */
export function manausToday(now = new Date()): string {
  return calendarDayKeyInTz(now, DEFAULT_BUSINESS_TZ);
}

export function addDays(dayKey: string, days: number): string {
  const [year, month, day] = dayKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export function money(value: unknown): string {
  const n = Number(value ?? 0);
  return (Number.isFinite(n) ? n : 0).toFixed(2);
}

export function num(value: unknown): number {
  if (value == null) return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function qty(value: unknown): string {
  const n = num(value);
  return Number.isInteger(n) ? String(n) : n.toFixed(3);
}

/** CPF vira ***.456.789-**. CNPJ e o restante permanecem. */
export function maskDocument(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, '');
  if (digits.length === 11) return `***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`;
  return value;
}

export function partnerDocument(row: {
  cpf?: string | null;
  cnpj?: string | null;
  document?: string | null;
}): string | null {
  if (row.cnpj) return row.cnpj;
  if (row.cpf) return maskDocument(row.cpf);
  return maskDocument(row.document);
}

export type ReadActor = {
  permissions: string[];
  barnIds?: string[];
};

export function assertAny(actor: ReadActor, codes: string[], tool: string): void {
  if (actor.permissions.includes('*') || codes.some((code) => actor.permissions.includes(code))) return;
  throw new ForbiddenException(`Sem permissão para ${tool}.`);
}

/** barnIds vazio = todos os galpões, o mesmo critério do painel. */
export function barnFilter(actor: ReadActor): { barnId?: { in: string[] } } {
  if (!actor.barnIds?.length) return {};
  return { barnId: { in: actor.barnIds } };
}

export function assertRange(from: string, to: string, maxDays: number): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    throw new BadRequestException('Período inválido. Use AAAA-MM-DD.');
  }
  const days = dayKeysDiff(from, to);
  if (days < 0) throw new BadRequestException('A data inicial é posterior à final.');
  if (days > maxDays) {
    throw new BadRequestException(`O período passa de ${maxDays} dias.`);
  }
}

export function dayRange(from: string, to: string): { gte: Date; lte: Date } {
  return { gte: prismaDateOnly(from), lte: prismaDateOnly(to) };
}

export function encodeCursor(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string | undefined): string | undefined {
  if (!cursor) return undefined;
  const value = Buffer.from(cursor, 'base64url').toString('utf8');
  if (!/^(\d{4}-\d{2}-\d{2})\|[0-9a-f-]{8,}$/i.test(value)) {
    throw new BadRequestException('Cursor inválido.');
  }
  return value;
}

export function afterCursor(cursor: string | undefined, dateField: 'dueDate' | 'orderDate'): Record<string, unknown> {
  const decoded = decodeCursor(cursor);
  if (!decoded) return {};
  const [day, id] = decoded.split('|');
  const onDay = prismaDateOnly(day);
  return {
    OR: [{ [dateField]: { gt: onDay } }, { [dateField]: onDay, id: { gt: id } }],
  };
}

export function nextCursor(date: Date, id: string, truncated: boolean): string | null {
  if (!truncated) return null;
  return encodeCursor(`${prismaDateToDayKey(date)}|${id}`);
}

const AVISO = 'Resultado truncado. Peça a página seguinte ou reduza o filtro.';

export function pack(payload: Record<string, unknown>, maxKb: number): Record<string, unknown> {
  const limit = maxKb * 1024;
  let current = payload;
  const size = () => Buffer.byteLength(JSON.stringify(current));
  if (size() <= limit) return current;
  const rows = Array.isArray(current.linhas) ? [...current.linhas] : null;
  if (rows && rows.length > 1) {
    while (rows.length > 1 && Buffer.byteLength(JSON.stringify({ ...current, linhas: rows, truncated: true, aviso: AVISO })) > limit) {
      rows.pop();
    }
    current = { ...current, linhas: rows, truncated: true, aviso: AVISO };
  }
  return current;
}

export function page<T>(rows: T[], maxRows: number): { rows: T[]; truncated: boolean } {
  if (rows.length <= maxRows) return { rows, truncated: false };
  return { rows: rows.slice(0, maxRows), truncated: true };
}

export function clip(value: string | null | undefined, max = 240): string {
  const text = value ?? '';
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export { AVISO, DEFAULT_BUSINESS_TZ, prismaDateOnly, prismaDateToDayKey };
