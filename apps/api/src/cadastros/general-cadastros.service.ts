import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { loadCompanyBranding } from './company-branding.util';
import {
  allowedLogoMime,
  COMPANY_LOGO_API_PATH,
  COMPANY_LOGO_MAX_BYTES,
  resolveCompanyLogoPath,
  writeCompanyLogoFile,
} from './company-logo.util';
import { AuditService } from '../audit/audit.service';
import { JwtPayload } from '../auth/jwt.strategy';
import {
  chartAccountAllowedForPayable,
  chartAccountAllowedForReceivable,
  chartAccountAllowedForStock,
} from '../finance/chart-account-flow';
import { ChartAccountType } from '../generated/tenant-client';
import { McpConnectionService } from '../mcp/connections/mcp-connection.service';
import { McpConfig } from '../mcp/mcp.config';
import { TenantPrismaService } from '../prisma/tenant-prisma.service';

@Injectable()
export class GeneralCadastrosService {
  constructor(
    private readonly tenantPrisma: TenantPrismaService,
    private readonly mcp: McpConfig,
    private readonly audit: AuditService,
    private readonly connections: McpConnectionService,
  ) {}

  private db(user: JwtPayload) {
    return this.tenantPrisma.getClient(user.tenantSlug);
  }

  listCities(user: JwtPayload) {
    return this.db(user).then((p) => p.city.findMany({ orderBy: [{ state: 'asc' }, { name: 'asc' }] }));
  }

  createCity(user: JwtPayload, data: { name: string; state: string; ibgeCode?: string }) {
    return this.db(user).then((p) =>
      p.city.create({ data: { name: data.name.trim(), state: data.state.trim().toUpperCase(), ibgeCode: data.ibgeCode } }),
    );
  }

  listDistricts(user: JwtPayload, cityId?: string) {
    return this.db(user).then((p) =>
      p.district.findMany({
        where: cityId ? { cityId } : undefined,
        include: { city: true },
        orderBy: { name: 'asc' },
      }),
    );
  }

  createDistrict(user: JwtPayload, data: { name: string; cityId: string }) {
    return this.db(user).then((p) => p.district.create({ data: { name: data.name.trim(), cityId: data.cityId } }));
  }

  listBanks(user: JwtPayload) {
    return this.db(user).then((p) => p.bank.findMany({ orderBy: { name: 'asc' } }));
  }

  createBank(user: JwtPayload, data: { compeCode: string; name: string }) {
    return this.db(user).then((p) =>
      p.bank.create({ data: { compeCode: data.compeCode.trim(), name: data.name.trim() } }),
    );
  }

  updateBank(user: JwtPayload, id: string, data: { name?: string; isActive?: boolean }) {
    return this.db(user).then((p) => p.bank.update({ where: { id }, data }));
  }

  listFiscalSituations(user: JwtPayload, activeOnly?: boolean) {
    return this.db(user).then((p) =>
      p.productFiscalSituation.findMany({
        where: activeOnly ? { isActive: true } : undefined,
        orderBy: { code: 'asc' },
      }),
    );
  }

  createFiscalSituation(
    user: JwtPayload,
    data: {
      code: string;
      description: string;
      ncm?: string;
      cest?: string;
      fiscalCst?: string;
      ibsCst?: string;
      ibsClassTrib?: string;
    },
  ) {
    return this.db(user).then((p) =>
      p.productFiscalSituation.create({
        data: {
          code: data.code.trim(),
          description: data.description.trim(),
          ncm: data.ncm?.trim() || null,
          cest: data.cest?.trim() || null,
          fiscalCst: data.fiscalCst?.trim() || null,
          ibsCst: data.ibsCst?.trim() || null,
          ibsClassTrib: data.ibsClassTrib?.trim() || null,
        },
      }),
    );
  }

  updateFiscalSituation(user: JwtPayload, id: string, data: Record<string, unknown>) {
    return this.db(user).then((p) => p.productFiscalSituation.update({ where: { id }, data: data as never }));
  }

  listOperationNatures(user: JwtPayload, activeOnly?: boolean) {
    return this.db(user).then((p) =>
      p.operationNature.findMany({
        where: activeOnly ? { isActive: true } : undefined,
        orderBy: { code: 'asc' },
      }),
    );
  }

  createOperationNature(
    user: JwtPayload,
    data: {
      code: string;
      description: string;
      cfopInternal: string;
      cfopExternal: string;
    },
  ) {
    const cfopInternal = data.cfopInternal.replace(/\D/g, '').slice(0, 4);
    const cfopExternal = data.cfopExternal.replace(/\D/g, '').slice(0, 4);
    if (cfopInternal.length !== 4 || cfopExternal.length !== 4) {
      throw new BadRequestException('CFOP interno e externo devem ter 4 dígitos');
    }
    return this.db(user).then((p) =>
      p.operationNature.create({
        data: {
          code: data.code.trim(),
          description: data.description.trim(),
          cfopInternal,
          cfopExternal,
        },
      }),
    );
  }

  updateOperationNature(user: JwtPayload, id: string, data: Record<string, unknown>) {
    return this.db(user).then((p) => p.operationNature.update({ where: { id }, data: data as never }));
  }

  listStockLocations(user: JwtPayload) {
    return this.db(user).then((p) => p.stockLocation.findMany({ orderBy: { code: 'asc' } }));
  }

  createStockLocation(user: JwtPayload, data: { code: string; name: string; barnId?: string }) {
    return this.db(user).then((p) =>
      p.stockLocation.create({ data: { code: data.code.trim(), name: data.name.trim(), barnId: data.barnId } }),
    );
  }

  async getCompany(user: JwtPayload) {
    const p = await this.db(user);
    let c = await p.company.findFirst();
    if (!c) {
      c = await p.company.create({
        data: { legalName: 'Granja', cnpj: '00000000000000', tradeName: 'Granja' },
      });
    }
    const hasFile = resolveCompanyLogoPath(user.tenantSlug) != null;
    if (hasFile && !c.logoUrl) {
      c = await p.company.update({
        where: { id: c.id },
        data: { logoUrl: COMPANY_LOGO_API_PATH },
      });
    }
    if (!hasFile && c.logoUrl) {
      c = await p.company.update({
        where: { id: c.id },
        data: { logoUrl: null },
      });
    }
    return { ...c, claudeConnectorAvailable: this.mcp.offeredTo(user.tenantSlug) };
  }

  async getCompanyBranding(user: JwtPayload) {
    const p = await this.db(user);
    return loadCompanyBranding(p, user.tenantSlug);
  }

  async updateCompany(user: JwtPayload, data: Record<string, unknown>, ip?: string) {
    const { logoUrl: _drop, claudeConnectorAvailable: _offer, ...rest } = data;
    if ('salesDeskMode' in rest && rest.salesDeskMode !== 'DAILY_CASH' && rest.salesDeskMode !== 'DAY_SALES') {
      throw new BadRequestException('Escolha Usar Caixas Diários ou Usar Vendas do Dia.');
    }
    if ('claudeConnectorEnabled' in rest) {
      const on = rest.claudeConnectorEnabled === true || rest.claudeConnectorEnabled === 'true';
      if (on && !this.mcp.offeredTo(user.tenantSlug)) {
        throw new BadRequestException('O conector do Claude não está disponível para esta granja.');
      }
      rest.claudeConnectorEnabled = on;
    }
    const p = await this.db(user);
    const c = await this.getCompany(user);
    const before = c.claudeConnectorEnabled === true;
    if ('claudeConnectorEnabled' in rest && before !== rest.claudeConnectorEnabled && !user.permissions.includes('*')) {
      throw new ForbiddenException('Só um administrador pode ligar ou desligar o Claude.');
    }
    const updated = await p.company.update({ where: { id: c.id }, data: rest as never });
    if ('claudeConnectorEnabled' in rest && before !== rest.claudeConnectorEnabled) {
      const next = rest.claudeConnectorEnabled === true;
      await this.audit.log({
        tenantSlug: user.tenantSlug,
        userId: user.sub,
        action: next ? 'enable' : 'disable',
        entity: 'ClaudeConnector',
        entityId: c.id,
        before: { claudeConnectorEnabled: before },
        after: { claudeConnectorEnabled: next },
        ip,
      });
      if (before && !next) await this.connections.revokeTenant(user.tenantSlug);
    }
    if ('veterinarianName' in data || 'veterinarianCrmv' in data) {
      await this.mirrorCompanyVeterinarian(p, updated);
    }
    return { ...updated, claudeConnectorAvailable: this.mcp.offeredTo(user.tenantSlug) };
  }

  private async mirrorCompanyVeterinarian(
    p: Awaited<ReturnType<GeneralCadastrosService['db']>>,
    company: { veterinarianName: string | null; veterinarianCrmv: string | null },
  ) {
    const name = company.veterinarianName?.trim() || '';
    const crmv = company.veterinarianCrmv?.trim() || '';
    if (!name && !crmv) return;
    const current = await p.veterinarian.findFirst({ where: { isResponsible: true } });
    if (current) {
      await p.veterinarian.update({
        where: { id: current.id },
        data: { name: name || current.name, crmv: crmv || current.crmv },
      });
      return;
    }
    if (!name || !crmv) return;
    await p.veterinarian.create({ data: { name, crmv, isResponsible: true, isActive: true } });
  }

  private async syncCompanyVeterinarian(p: Awaited<ReturnType<GeneralCadastrosService['db']>>) {
    const vet = await p.veterinarian.findFirst({
      where: { isResponsible: true, isActive: true },
      orderBy: { updatedAt: 'desc' },
    });
    const company = await p.company.findFirst();
    if (!company) return;
    await p.company.update({
      where: { id: company.id },
      data: {
        veterinarianName: vet?.name ?? null,
        veterinarianCrmv: vet?.crmv ?? null,
      },
    });
  }

  async listVeterinarians(user: JwtPayload) {
    const p = await this.db(user);
    const rows = await p.veterinarian.findMany({
      orderBy: [{ isResponsible: 'desc' }, { name: 'asc' }],
    });
    if (rows.length > 0) return rows;
    const company = await p.company.findFirst();
    const name = company?.veterinarianName?.trim();
    const crmv = company?.veterinarianCrmv?.trim();
    if (!name || !crmv) return rows;
    const created = await p.veterinarian.create({
      data: { name, crmv, isResponsible: true, isActive: true },
    });
    return [created];
  }

  async createVeterinarian(
    user: JwtPayload,
    data: { name?: string; crmv?: string; phone?: string; email?: string; isResponsible?: boolean },
  ) {
    const name = data.name?.trim() ?? '';
    const crmv = data.crmv?.trim() ?? '';
    if (!name) throw new BadRequestException('Informe o nome do veterinário.');
    if (!crmv) throw new BadRequestException('Informe o CRMV.');
    const p = await this.db(user);
    const count = await p.veterinarian.count();
    const responsible = data.isResponsible === true || count === 0;
    const row = await p.$transaction(async (tx) => {
      if (responsible) await tx.veterinarian.updateMany({ data: { isResponsible: false } });
      return tx.veterinarian.create({
        data: {
          name,
          crmv,
          phone: data.phone?.trim() || null,
          email: data.email?.trim() || null,
          isResponsible: responsible,
        },
      });
    });
    if (responsible) await this.syncCompanyVeterinarian(p);
    return row;
  }

  async updateVeterinarian(user: JwtPayload, id: string, data: Record<string, unknown>) {
    const p = await this.db(user);
    const current = await p.veterinarian.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Veterinário não encontrado.');
    const name = data.name != null ? String(data.name).trim() : current.name;
    const crmv = data.crmv != null ? String(data.crmv).trim() : current.crmv;
    if (!name) throw new BadRequestException('Informe o nome do veterinário.');
    if (!crmv) throw new BadRequestException('Informe o CRMV.');
    const responsible = data.isResponsible === true || (data.isResponsible == null && current.isResponsible);
    const active = data.isActive == null ? current.isActive : Boolean(data.isActive);
    const row = await p.$transaction(async (tx) => {
      if (responsible) {
        await tx.veterinarian.updateMany({ where: { id: { not: id } }, data: { isResponsible: false } });
      }
      return tx.veterinarian.update({
        where: { id },
        data: {
          name,
          crmv,
          phone: data.phone != null ? String(data.phone).trim() || null : current.phone,
          email: data.email != null ? String(data.email).trim() || null : current.email,
          isResponsible: responsible && active,
          isActive: active,
        },
      });
    });
    await this.syncCompanyVeterinarian(p);
    return row;
  }

  async deleteVeterinarian(user: JwtPayload, id: string) {
    const p = await this.db(user);
    const current = await p.veterinarian.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Veterinário não encontrado.');
    await p.veterinarian.delete({ where: { id } });
    await this.syncCompanyVeterinarian(p);
    return { ok: true };
  }

  async uploadCompanyLogo(user: JwtPayload, file: Express.Multer.File | undefined) {
    if (!file?.buffer?.length) throw new BadRequestException('Selecione um arquivo de imagem.');
    if (file.size > COMPANY_LOGO_MAX_BYTES) {
      throw new BadRequestException('Logo acima de 2 MB. Use uma imagem menor.');
    }
    if (!allowedLogoMime(file.mimetype)) {
      throw new BadRequestException('Formato inválido. Use PNG, JPG, WebP ou SVG.');
    }
    await writeCompanyLogoFile(user.tenantSlug, file.buffer, file.mimetype);
    return this.getCompany(user).then((c) =>
      this.db(user).then((p) =>
        p.company.update({
          where: { id: c.id },
          data: { logoUrl: COMPANY_LOGO_API_PATH },
        }),
      ),
    );
  }

  getCompanyLogoFilePath(user: JwtPayload): string | null {
    return resolveCompanyLogoPath(user.tenantSlug);
  }

  listWorkShifts(user: JwtPayload) {
    return this.db(user).then((p) => p.workShift.findMany({ orderBy: { code: 'asc' } }));
  }

  createWorkShift(
    user: JwtPayload,
    data: { code: string; name: string; startTime: string; endTime: string; breakMinutes?: number },
  ) {
    return this.db(user).then((p) =>
      p.workShift.create({
        data: {
          code: data.code.trim(),
          name: data.name.trim(),
          startTime: data.startTime,
          endTime: data.endTime,
          breakMinutes: data.breakMinutes ?? 60,
        },
      }),
    );
  }

  updateWorkShift(user: JwtPayload, id: string, data: Record<string, unknown>) {
    return this.db(user).then((p) => p.workShift.update({ where: { id }, data: data as never }));
  }

  private static defaultPaymentForms() {
    return [
      { name: 'Dinheiro', kind: 'CASH', colorHex: '#059669', sortOrder: 10 },
      { name: 'PIX', kind: 'PIX', colorHex: '#0284c7', sortOrder: 20 },
      { name: 'Cartão', kind: 'CARD', colorHex: '#7c3aed', sortOrder: 30 },
      { name: 'Transferência', kind: 'TRANSFER', colorHex: '#475569', sortOrder: 40 },
      { name: 'Boleto', kind: 'BOLETO', colorHex: '#b45309', sortOrder: 50 },
    ];
  }

  async ensureDefaultPaymentForms(user: JwtPayload) {
    const p = await this.db(user);
    const count = await p.paymentForm.count();
    if (count === 0) {
      for (const row of GeneralCadastrosService.defaultPaymentForms()) {
        await p.paymentForm.create({ data: row });
      }
      return;
    }
    const boleto = await p.paymentForm.findFirst({ where: { kind: 'BOLETO' } });
    if (!boleto) {
      await p.paymentForm.create({
        data: { name: 'Boleto', kind: 'BOLETO', colorHex: '#b45309', sortOrder: 50 },
      });
    }
  }

  async listPaymentForms(user: JwtPayload, activeOnly?: boolean) {
    const p = await this.db(user);
    await this.ensureDefaultPaymentForms(user);
    return p.paymentForm.findMany({
      where: activeOnly ? { isActive: true } : undefined,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  createPaymentForm(
    user: JwtPayload,
    data: { name: string; kind: string; colorHex?: string; sortOrder?: number },
  ) {
    return this.db(user).then((p) =>
      p.paymentForm.create({
        data: {
          name: data.name.trim(),
          kind: data.kind.trim().toUpperCase(),
          colorHex: data.colorHex?.trim() || '#0f766e',
          sortOrder: data.sortOrder ?? 50,
        },
      }),
    );
  }

  updatePaymentForm(user: JwtPayload, id: string, data: Record<string, unknown>) {
    return this.db(user).then((p) => p.paymentForm.update({ where: { id }, data: data as never }));
  }

  deleteWorkShift(user: JwtPayload, id: string) {
    return this.db(user).then(async (p) => {
      const linked = await p.employee.count({ where: { workShiftId: id } });
      if (linked > 0) throw new BadRequestException('Turno em uso por funcionários');
      await p.workShift.delete({ where: { id } });
      return { ok: true };
    });
  }

  async listChartAccounts(
    user: JwtPayload,
    opts?: { flow?: 'payable' | 'receivable' | 'stock'; postingOnly?: boolean },
  ) {
    const p = await this.db(user);
    const rows = await p.chartAccount.findMany({
      where: { isActive: true },
      orderBy: { code: 'asc' },
    });
    let filtered = rows;
    if (opts?.postingOnly) filtered = filtered.filter((r) => r.isPosting);
    if (opts?.flow === 'payable') {
      filtered = filtered.filter((r) =>
        chartAccountAllowedForPayable(r.code, r.type as ChartAccountType),
      );
    } else if (opts?.flow === 'receivable') {
      filtered = filtered.filter((r) =>
        chartAccountAllowedForReceivable(r.code, r.type as ChartAccountType),
      );
    } else if (opts?.flow === 'stock') {
      filtered = filtered.filter((r) =>
        chartAccountAllowedForStock(r.code, r.type as ChartAccountType),
      );
    }
    return filtered;
  }

  createChartAccount(
    user: JwtPayload,
    data: { code: string; name: string; type: string; parentId?: string; isPosting?: boolean },
  ) {
    return this.db(user).then((p) =>
      p.chartAccount.create({
        data: {
          code: data.code.trim(),
          name: data.name.trim(),
          type: data.type as 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE',
          parentId: data.parentId,
          isPosting: data.isPosting ?? true,
        },
      }),
    );
  }

  updateChartAccount(user: JwtPayload, id: string, data: Record<string, unknown>) {
    return this.db(user).then((p) => p.chartAccount.update({ where: { id }, data: data as never }));
  }

  deleteChartAccount(user: JwtPayload, id: string) {
    return this.db(user).then(async (p) => {
      const children = await p.chartAccount.count({ where: { parentId: id } });
      if (children > 0) throw new BadRequestException('Conta possui subcontas');
      await p.chartAccount.delete({ where: { id } });
      return { ok: true };
    });
  }
}
