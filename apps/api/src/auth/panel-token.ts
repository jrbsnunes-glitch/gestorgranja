import { UnauthorizedException } from '@nestjs/common';

/** O token do conector traz audiência terminada em /mcp e não serve no painel. */
export function assertPanelToken(payload: { aud?: unknown }): void {
  const aud = payload.aud;
  const values = Array.isArray(aud) ? aud : aud == null ? [] : [aud];
  if (values.some((item) => typeof item === 'string' && item.endsWith('/mcp'))) {
    throw new UnauthorizedException('Token inválido');
  }
}
