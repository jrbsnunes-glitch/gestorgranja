import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import { McpConfig } from '../mcp.config';

@Controller('.well-known')
export class WellKnownController {
  constructor(private readonly config: McpConfig) {}

  @Get('oauth-protected-resource')
  protectedResource(@Res() res: Response): void {
    if (!this.config.enabled) {
      res.status(404).json({ message: 'Não encontrado' });
      return;
    }
    res.json({
      resource: this.config.audience,
      authorization_servers: [this.config.issuer],
      scopes_supported: ['mcp', 'offline_access'],
      bearer_methods_supported: ['header'],
    });
  }

  @Get('oauth-authorization-server')
  authorizationServer(@Res() res: Response): void {
    if (!this.config.enabled) {
      res.status(404).json({ message: 'Não encontrado' });
      return;
    }
    const methods = this.config.oauthClientSecret ? ['client_secret_post', 'none'] : ['none'];
    res.json({
      issuer: this.config.issuer,
      authorization_endpoint: `${this.config.publicUrl}/oauth/authorize`,
      token_endpoint: `${this.config.publicUrl}/oauth/token`,
      revocation_endpoint: `${this.config.publicUrl}/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      authorization_response_iss_parameter_supported: true,
      token_endpoint_auth_methods_supported: methods,
      scopes_supported: ['mcp', 'offline_access'],
    });
  }
}
