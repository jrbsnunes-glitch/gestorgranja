export const PING_FIELDS = ['tenantName', 'userName', 'roles', 'time', 'timeZone'] as const;

const ALLOWLIST: Record<string, readonly string[]> = {
  ping: PING_FIELDS,
  painel_financeiro: ['periodo', 'fuso', 'moeda', 'pagar_hoje', 'pagar_proximos_7_dias', 'pagar_atrasadas', 'receber_hoje', 'receber_atrasadas', 'truncated', 'aviso'],
  titulos_listar: ['tipo', 'periodo', 'fuso', 'moeda', 'truncated', 'aviso', 'cursor_proximo', 'linhas'],
  caixa_situacao: ['fuso', 'dia', 'moeda', 'caixa_aberto', 'truncated', 'aviso', 'caixas'],
  producao_resumo: ['periodo', 'fuso', 'unidade', 'truncated', 'aviso', 'linhas'],
  lotes_listar: ['fuso', 'hoje', 'truncated', 'aviso', 'linhas'],
  estoque_consultar: ['truncated', 'aviso', 'linhas'],
  vendas_listar: ['periodo', 'moeda', 'truncated', 'aviso', 'cursor_proximo', 'linhas'],
  venda_detalhe: ['id', 'numero', 'data', 'parceiro', 'situacao', 'moeda', 'total', 'truncated', 'aviso', 'itens'],
  alertas_pendencias: ['truncated', 'aviso', 'alertas', 'pendencias', 'ocorrencias'],
  parceiros_buscar: ['tipo', 'truncated', 'aviso', 'linhas'],
  contas_contabeis_listar: ['truncated', 'aviso', 'linhas'],
};

export function assertRows(rows: readonly object[], fields: readonly string[]): void {
  for (const row of rows) {
    const extra = Object.keys(row).filter((key) => !fields.includes(key));
    const missing = fields.filter((key) => !Object.prototype.hasOwnProperty.call(row, key));
    if (extra.length || missing.length) {
      throw new Error('Linha fora da lista de campos permitida');
    }
  }
}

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
