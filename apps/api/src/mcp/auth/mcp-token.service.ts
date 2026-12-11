import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { McpConfig } from '../mcp.config';

export type McpTokenClaims = {
  sub: string;
  tenantSlug: string;
};

@Injectable()
export class McpTokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: McpConfig,
  ) {}

  issueAccess(claims: McpTokenClaims): string {
    return this.jwt.sign(
      { sub: claims.sub, tenantSlug: claims.tenantSlug },
      {
        secret: this.config.tokenSecret,
        audience: this.config.audience,
        issuer: this.config.issuer,
        expiresIn: `${this.config.accessTtlMin}m` as `${number}m`,
      },
    );
  }

  async verify(header: string | undefined): Promise<McpTokenClaims> {
    const token = bearer(header);
    if (!token) throw new UnauthorizedException('Autenticação necessária');
    try {
      const payload = await this.jwt.verifyAsync<Partial<McpTokenClaims>>(token, {
        secret: this.config.tokenSecret,
        audience: this.config.audience,
        issuer: this.config.issuer,
      });
      if (!payload.sub || !payload.tenantSlug) {
        throw new UnauthorizedException('Token inválido');
      }
      return { sub: payload.sub, tenantSlug: payload.tenantSlug };
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      throw new UnauthorizedException('Token inválido');
    }
  }
}

function bearer(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}
