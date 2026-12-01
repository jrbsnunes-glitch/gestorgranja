/** Calendário comercial da granja (Manaus, AM, UTC−4, sem horário de verão). */
export const DEFAULT_BUSINESS_TZ = 'America/Manaus';

/** Chave YYYY-MM-DD no fuso informado. */
export function calendarDayKeyInTz(date: Date, timeZone = DEFAULT_BUSINESS_TZ): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(date);
}

/** Valor @db.Date estável (meio-dia UTC evita mudar o dia ao serializar). */
export function prismaDateOnly(dayKey: string): Date {
  return new Date(`${dayKey}T12:00:00.000Z`);
}

/** Dia civil YYYY-MM-DD de um @db.Date (Prisma devolve meia-noite UTC). */
export function prismaDateToDayKey(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function dayKeysDiff(fromKey: string, toKey: string): number {
  const a = new Date(`${fromKey}T12:00:00.000Z`).getTime();
  const b = new Date(`${toKey}T12:00:00.000Z`).getTime();
  return Math.round((b - a) / 86400000);
}

function timeZoneOffsetMs(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) map[part.type] = part.value;
  const asUtc = Date.UTC(
    Number(map.year),
    Number(map.month) - 1,
    Number(map.day),
    Number(map.hour) % 24,
    Number(map.minute),
    Number(map.second),
  );
  return asUtc - date.getTime();
}

/** Meia-noite civil do fuso, em UTC. */
export function zonedDayStartUtc(dayKey: string, timeZone = DEFAULT_BUSINESS_TZ): Date {
  const guess = new Date(`${dayKey}T00:00:00.000Z`);
  return new Date(guess.getTime() - timeZoneOffsetMs(guess, timeZone));
}

/** Início do dia seguinte, exclusive, para filtrar um intervalo civil. */
export function zonedDayEndExclusiveUtc(dayKey: string, timeZone = DEFAULT_BUSINESS_TZ): Date {
  const [year, month, day] = dayKey.split('-').map(Number);
  const nextKey = new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
  return zonedDayStartUtc(nextKey, timeZone);
}

export function monthDayKeysInTz(date: Date, timeZone = DEFAULT_BUSINESS_TZ): { from: string; to: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')!.value;
  const month = parts.find((p) => p.type === 'month')!.value;
  const from = `${year}-${month}-01`;
  const y = Number(year);
  const mNum = Number(month);
  const lastDay = new Date(y, mNum, 0).getDate();
  const to = `${year}-${month}-${String(lastDay).padStart(2, '0')}`;
  return { from, to };
}
