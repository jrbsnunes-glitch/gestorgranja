import { createHmac, timingSafeEqual } from 'crypto';

type ConsentFields = {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  exp: number;
};

const TTL_MS = 10 * 60 * 1000;

export function signConsent(
  secret: string,
  fields: Omit<ConsentFields, 'exp'> & { exp?: number },
): string {
  const payload: ConsentFields = {
    clientId: fields.clientId,
    redirectUri: fields.redirectUri,
    state: fields.state,
    codeChallenge: fields.codeChallenge,
    exp: fields.exp ?? Date.now() + TTL_MS,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${mac}`;
}

export function consentMatches(
  secret: string,
  token: string,
  fields: Omit<ConsentFields, 'exp'>,
  now = Date.now(),
): boolean {
  const dot = token.indexOf('.');
  if (dot <= 0) return false;
  const body = token.slice(0, dot);
  const mac = token.slice(dot + 1);
  const expected = createHmac('sha256', secret).update(body).digest('base64url');
  const left = Buffer.from(mac);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return false;
  let payload: ConsentFields;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as ConsentFields;
  } catch {
    return false;
  }
  return (
    payload.exp > now &&
    payload.clientId === fields.clientId &&
    payload.redirectUri === fields.redirectUri &&
    payload.state === fields.state &&
    payload.codeChallenge === fields.codeChallenge
  );
}
