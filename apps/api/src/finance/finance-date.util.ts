import {
  calendarDayKeyInTz,
  DEFAULT_BUSINESS_TZ,
  prismaDateToDayKey,
} from '../common/calendar-date.util';

/** Dia civil de um instante (agora, createdAt, paidAt) no fuso da granja. */
export function localDateKey(d: Date, timeZone = DEFAULT_BUSINESS_TZ): string {
  return calendarDayKeyInTz(d, timeZone);
}

/**
 * Dia de uma coluna @db.Date.
 * O Prisma devolve meia-noite UTC. Aplicar America/Manaus nesse instante cairia no dia anterior.
 */
export function storedDateKey(d: Date): string {
  return prismaDateToDayKey(d);
}

export function addDayKey(dayKey: string, days: number): string {
  const [year, month, day] = dayKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export function dateKeyInRange(key: string, fromKey: string, toKey: string): boolean {
  return key >= fromKey && key <= toKey;
}
