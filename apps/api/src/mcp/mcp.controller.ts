import { All, Controller, Req, Res, UnauthorizedException } from '@nestjs/common';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { McpActor, McpActorService } from './auth/mcp-actor.service';
import { McpTokenService } from './auth/mcp-token.service';
import { McpAuditService } from './audit/mcp-audit.service';
import { clientIp } from './client-ip';
import { mcpCallAllowed, McpConnectionService } from './connections/mcp-connection.service';
import { McpConfig } from './mcp.config';
import { TenantPrismaService } from '../prisma/tenant-prisma.service';
import { McpRateLimit } from './mcp-rate-limit';
import { createMcpServer } from './tools/create-mcp-server';

@Controller()
export class McpController {
  constructor(
    private readonly config: McpConfig,
    private readonly tokens: McpTokenService,
    private readonly actors: McpActorService,
    private readonly audit: McpAuditService,
    private readonly rate: McpRateLimit,
    private readonly connections: McpConnectionService,
    private readonly tenants: TenantPrismaService,
  ) {}

  @All('mcp')
  async handle(@Req() req: Request, @Res() res: Response): Promise<void> {
    if (!this.config.enabled) {
      res.status(404).json({ message: 'Não encontrado' });
      return;
    }

    const started = Date.now();
    const ip = clientIp(req);
    let actor: McpActor | undefined;
    const tool = toolName(req.body);
    const args = toolArgs(req.body);
    res.on('finish', () => {
      void this.audit.record({
        tenantSlug: actor?.tenantSlug,
        userId: actor?.userId,
        tool,
        args,
        outcome: String(res.statusCode),
        durationMs: Date.now() - started,
        ip,
      });
    });

    const timer = setTimeout(() => {
      if (!res.headersSent) {
        res.status(504).json({ message: 'A chamada demorou demais.' });
      }
    }, this.config.requestTimeoutMs);

    try {
      if (!this.config.originAllowed(req.headers.origin)) {
        res.status(403).json({ message: 'Origem não permitida' });
        return;
      }
      const length = Number(req.headers['content-length'] ?? 0);
      if (length > this.config.maxBodyBytes) {
        res.status(413).json({ message: 'Corpo da requisição grande demais' });
        return;
      }
      this.rate.consumeIp(ip);

      const claims = await this.tokens.verify(req.header('authorization'));
      actor = await this.actors.resolve(claims);
      const active = await this.connections.hasActive(actor.tenantSlug, actor.userId);
      if (!mcpCallAllowed(true, active)) {
        throw new UnauthorizedException('Esta conexão foi revogada.');
      }
      void this.connections.touch(actor.tenantSlug, actor.userId).catch(() => undefined);
      this.rate.consumeUser(claims.sub);

      const db = await this.tenants.getClient(actor.tenantSlug);
      const server = createMcpServer(actor, db, this.config);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
        maxRequestBodySize: this.config.maxBodyBytes,
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
      res.on('close', () => {
        void transport.close().catch(() => undefined);
        void server.close().catch(() => undefined);
      });
    } catch (error) {
      const status = httpStatus(error);
      if (status === 401) {
        res.setHeader(
          'WWW-Authenticate',
          `Bearer realm="mcp", resource_metadata="${this.config.metadataUrl()}"`,
        );
      }
      if (status === 429) res.setHeader('Retry-After', '60');
      if (!res.headersSent) {
        res.status(status).json({ message: error instanceof Error ? error.message : 'Erro' });
      }
    } finally {
      clearTimeout(timer);
    }
  }
}

function toolName(body: unknown): string {
  if (!body || typeof body !== 'object') return 'http';
  const message = body as { method?: unknown; params?: { name?: unknown } };
  if (message.method === 'tools/call' && typeof message.params?.name === 'string') {
    return message.params.name;
  }
  return typeof message.method === 'string' ? message.method : 'http';
}

function toolArgs(body: unknown): unknown {
  if (!body || typeof body !== 'object') return undefined;
  const message = body as { method?: unknown; params?: { arguments?: unknown } };
  if (message.method !== 'tools/call') return undefined;
  return message.params?.arguments ?? {};
}

function httpStatus(error: unknown): number {
  if (error && typeof error === 'object' && 'getStatus' in error && typeof error.getStatus === 'function') {
    return error.getStatus();
  }
  return 500;
}
