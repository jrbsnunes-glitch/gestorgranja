import { Injectable, NotFoundException } from '@nestjs/common';
import { CentralPrismaService } from '../../prisma/central-prisma.service';
import { TenantPrismaService } from '../../prisma/tenant-prisma.service';

export type McpConnectionView = {
  id: string;
  userName: string;
  username: string;
  connectedAt: string;
  lastUsedAt: string | null;
};

/** A chamada só segue se a granja ligou o Claude e ainda existe refresh ativo. */
export function mcpCallAllowed(companyOn: boolean, activeConnection: boolean): boolean {
  return companyOn && activeConnection;
}

@Injectable()
export class McpConnectionService {
  constructor(
    private readonly central: CentralPrismaService,
    private readonly tenantPrisma: TenantPrismaService,
  ) {}

  async list(tenantSlug: string): Promise<McpConnectionView[]> {
    const rows = await this.central.mcpRefreshToken.findMany({
      where: { tenantSlug, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { connectedAt: 'desc' },
    });
    const prisma = await this.tenantPrisma.getClient(tenantSlug);
    const users = await prisma.user.findMany({
      where: { id: { in: rows.map((row) => row.userId) } },
      select: { id: true, name: true, username: true },
    });
    const byId = new Map(users.map((user) => [user.id, user]));
    return rows.map((row) => {
      const user = byId.get(row.userId);
      return {
        id: row.id,
        userName: user?.name || user?.username || 'Usuário removido',
        username: user?.username || '',
        connectedAt: row.connectedAt.toISOString(),
        lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
      };
    });
  }

  async revoke(tenantSlug: string, id: string): Promise<void> {
    const row = await this.central.mcpRefreshToken.findFirst({
      where: { id, tenantSlug, revokedAt: null },
    });
    if (!row) throw new NotFoundException('Conexão não encontrada');
    await this.revokeFamily(row.userId, row.tenantSlug, row.clientId);
  }

  async revokeTenant(tenantSlug: string): Promise<void> {
    await this.central.mcpRefreshToken.updateMany({
      where: { tenantSlug, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async hasActive(tenantSlug: string, userId: string): Promise<boolean> {
    const count = await this.central.mcpRefreshToken.count({
      where: { tenantSlug, userId, revokedAt: null, expiresAt: { gt: new Date() } },
    });
    return count > 0;
  }

  async touch(tenantSlug: string, userId: string): Promise<void> {
    await this.central.mcpRefreshToken.updateMany({
      where: { tenantSlug, userId, revokedAt: null },
      data: { lastUsedAt: new Date() },
    });
  }

  private async revokeFamily(userId: string, tenantSlug: string, clientId: string): Promise<void> {
    await this.central.mcpRefreshToken.updateMany({
      where: { userId, tenantSlug, clientId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
