export const PING_FIELDS = ['tenantName', 'userName', 'roles', 'time', 'timeZone'] as const;

const ALLOWLIST: Record<string, readonly string[]> = {
  ping: PING_FIELDS,
};

export function assertAllowedResponse(tool: string, value: Record<string, unknown>): void {
  const allowed = ALLOWLIST[tool];
  if (!allowed) {
    throw new Error(`Ferramenta sem lista de campos: ${tool}`);
  }
  const keys = Object.keys(value);
  const extra = keys.filter((key) => !allowed.includes(key));
  const missing = allowed.filter((key) => !Object.prototype.hasOwnProperty.call(value, key));
  if (extra.length || missing.length) {
    throw new Error(`Resposta de ${tool} fora da lista permitida`);
  }
}
