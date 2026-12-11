import { Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { CurrentUser } from '../../auth/tenant.decorator';
import { JwtPayload } from '../../auth/jwt.strategy';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RequirePermissions } from '../../auth/permissions.decorator';
import { PermissionsGuard } from '../../auth/permissions.guard';
import { McpConnectionService } from './mcp-connection.service';

@Controller('v1/mcp/connections')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermissions('cadastros.write', '*')
export class McpConnectionController {
  constructor(private readonly connections: McpConnectionService) {}

  @Get()
  list(@CurrentUser() user: JwtPayload) {
    return this.connections.list(user.tenantSlug);
  }

  @Post(':id/revoke')
  @HttpCode(200)
  async revoke(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    await this.connections.revoke(user.tenantSlug, id);
    return { ok: true };
  }
}
