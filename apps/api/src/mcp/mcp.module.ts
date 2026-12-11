import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { AuthModule } from '../auth/auth.module';
import { TenantModule } from '../tenant/tenant.module';
import { McpActorService } from './auth/mcp-actor.service';
import { McpTokenService } from './auth/mcp-token.service';
import { McpAuditService } from './audit/mcp-audit.service';
import { McpController } from './mcp.controller';
import { McpConfig } from './mcp.config';
import { McpRateLimit } from './mcp-rate-limit';
import { McpConnectionController } from './connections/mcp-connection.controller';
import { McpConnectionService } from './connections/mcp-connection.service';
import { OAuthController } from './oauth/oauth.controller';
import { OAuthService } from './oauth/oauth.service';
import { WellKnownController } from './oauth/well-known.controller';

@Module({
  imports: [
    TenantModule,
    AuthModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('MCP_TOKEN_SECRET') || 'mcp-desligado',
      }),
    }),
  ],
  controllers: [McpController, OAuthController, WellKnownController, McpConnectionController],
  providers: [McpConfig, McpTokenService, McpActorService, McpAuditService, McpRateLimit, OAuthService, McpConnectionService],
  exports: [McpConfig, McpConnectionService],
})
export class McpModule {}
