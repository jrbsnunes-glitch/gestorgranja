import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { TenantPrismaService } from '../../prisma/tenant-prisma.service';
import { TenantService } from '../../tenant/tenant.service';
import { McpConfig } from '../mcp.config';
import { McpTokenClaims } from './mcp-token.service';

export type McpActor = {
  userId: string;
  userName: string;
  tenantSlug: string;
  tenantName: string;
  roles: string[];
  permissions: string[];
  /** Vazio = todos os galpões, o mesmo critério do painel. */
  barnIds: string[];
};

@Injectable()
export class McpActorService {
  constructor(
    private readonly config: McpConfig,
    private readonly tenants: TenantService,
    private readonly tenantPrisma: TenantPrismaService,
  ) {}

  async resolve(claims: McpTokenClaims): Promise<McpActor> {
    if (!this.config.tenantAllowed(claims.tenantSlug)) {
      throw new ForbiddenException('Este acesso não está habilitado para a granja.');
    }
    try {
      await this.tenants.assertLicenseActive(claims.tenantSlug);
    } catch {
      throw new ForbiddenException('Este acesso não está habilitado para a granja.');
    }

    const prisma = await this.tenantPrisma.getClient(claims.tenantSlug);
    const user = await prisma.user.findUnique({
      where: { id: claims.sub },
      include: {
        roleAssignments: {
          include: { role: { include: { permissions: { include: { permission: true } } } } },
        },
      },
    });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Usuário inválido');
    }
    if (user.mustChangePassword) {
      throw new ForbiddenException('Defina uma nova senha no painel para usar o Claude.');
    }

    const company = await prisma.company.findFirst({
      select: { tradeName: true, legalName: true, claudeConnectorEnabled: true },
    });
    if (!company?.claudeConnectorEnabled) {
      throw new ForbiddenException('O Claude está desativado nesta granja.');
    }
    const central = await this.tenants.getBySlug(claims.tenantSlug);
    const tenantName =
      company?.tradeName?.trim() || company?.legalName?.trim() || central.companyName;

    const permissions = new Set<string>();
    const roles = new Set<string>();
    const barnIds = new Set<string>();
    for (const assignment of user.roleAssignments) {
      roles.add(assignment.role.name);
      if (assignment.barnId) barnIds.add(assignment.barnId);
      for (const link of assignment.role.permissions) {
        permissions.add(link.permission.code);
      }
    }

    return {
      userId: user.id,
      userName: user.name,
      tenantSlug: claims.tenantSlug,
      tenantName,
      roles: [...roles],
      permissions: [...permissions],
      barnIds: [...barnIds],
    };
  }
}
