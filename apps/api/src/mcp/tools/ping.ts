import { DEFAULT_BUSINESS_TZ } from '../../common/calendar-date.util';
import { assertAllowedResponse } from './response-allowlist';

export type PingActor = {
  tenantName: string;
  userName: string;
  roles: string[];
};

export function manausTimestamp(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: DEFAULT_BUSINESS_TZ,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}-04:00`;
}

export function buildPing(actor: PingActor, date = new Date()): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    tenantName: actor.tenantName,
    userName: actor.userName,
    roles: [...actor.roles].sort(),
    time: manausTimestamp(date),
    timeZone: DEFAULT_BUSINESS_TZ,
  };
  assertAllowedResponse('ping', payload);
  return payload;
}
