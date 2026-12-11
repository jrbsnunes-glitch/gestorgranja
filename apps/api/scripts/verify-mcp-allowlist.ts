import { buildPing } from '../src/mcp/tools/ping';
import { assertAllowedResponse, PING_FIELDS } from '../src/mcp/tools/response-allowlist';

const payload = buildPing(
  { tenantName: 'Granja Aurora', userName: 'Ana', roles: ['financeiro', 'admin'] },
  new Date('2026-12-11T02:30:00.000Z'),
);

const keys = Object.keys(payload);
if (keys.length !== PING_FIELDS.length || PING_FIELDS.some((field) => !keys.includes(field))) {
  throw new Error(`ping devolveu ${keys.join(', ')}`);
}
if (payload.timeZone !== 'America/Manaus') throw new Error('fuso errado');
if (payload.time !== '2026-12-10T22:30:00-04:00') throw new Error(`hora errada: ${payload.time}`);
if (JSON.stringify(payload.roles) !== JSON.stringify(['admin', 'financeiro'])) {
  throw new Error('perfis fora de ordem');
}

let rejected = false;
try {
  assertAllowedResponse('ping', { ...payload, cpf: '000' });
} catch {
  rejected = true;
}
if (!rejected) throw new Error('campo extra foi aceito');

console.log('allowlist do ping ok');
