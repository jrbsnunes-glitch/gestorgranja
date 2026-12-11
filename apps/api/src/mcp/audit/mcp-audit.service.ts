import { createHash } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { CentralPrismaService } from '../../prisma/central-prisma.service';

export type McpAuditInput = {
  tenantSlug?: string;
  userId?: string;
  tool: string;
  args?: unknown;
  outcome: string;
  durationMs: number;
  ip?: string;
};

@Injectable()
export class McpAuditService {
  private readonly logger = new Logger(McpAuditService.name);

  constructor(private readonly central: CentralPrismaService) {}

  async record(input: McpAuditInput): Promise<void> {
    try {
      await this.central.mcpAuditLog.create({
        data: {
          tenantSlug: input.tenantSlug ?? null,
          userId: input.userId ?? null,
          tool: input.tool.slice(0, 80),
          argsHash: input.args === undefined ? null : hashArgs(input.args),
          outcome: input.outcome.slice(0, 40),
          durationMs: input.durationMs,
          ip: input.ip?.slice(0, 64) ?? null,
        },
      });
    } catch (error) {
      this.logger.warn(`Auditoria MCP não gravada: ${error instanceof Error ? error.message : 'erro'}`);
    }
  }
}

function hashArgs(args: unknown): string {
  return createHash('sha256').update(stable(args)).digest('hex');
}

function stable(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stable(item)).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stable(record[key])}`)
    .join(',')}}`;
}
