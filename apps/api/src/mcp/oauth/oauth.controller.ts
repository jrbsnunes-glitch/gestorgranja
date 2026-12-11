import { Controller, Get, Header, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { McpConfig } from '../mcp.config';
import { applyConsentHeaders } from './consent-headers';
import { OAuthError, OAuthService } from './oauth.service';
import { renderAuthorizePage } from './oauth-page';
import { redirectHost } from './redirect-uri';

@Controller('oauth')
export class OAuthController {
  constructor(
    private readonly config: McpConfig,
    private readonly oauth: OAuthService,
  ) {}

  @Get('authorize')
  @Header('Content-Type', 'text/html; charset=utf-8')
  authorizeGet(
    @Query('client_id') clientId = '',
    @Query('redirect_uri') redirectUri = '',
    @Query('state') state = '',
    @Query('code_challenge') codeChallenge = '',
    @Query('code_challenge_method') codeChallengeMethod = '',
    @Res() res: Response,
  ): void {
    if (!this.config.enabled) {
      res.status(404).type('application/json').send({ message: 'Não encontrado' });
      return;
    }
    const query = { clientId, redirectUri, state, codeChallenge, codeChallengeMethod };
    const error = this.oauth.validateAuthorizeQuery(query);
    applyConsentHeaders(res);
    res.status(error ? 400 : 200).send(this.page(query, error ?? undefined));
  }

  @Post('authorize')
  async authorizePost(@Req() req: Request, @Res() res: Response): Promise<void> {
    if (!this.config.enabled) {
      res.status(404).json({ message: 'Não encontrado' });
      return;
    }
    const body = form(req.body);
    const query = {
      clientId: body.client_id ?? '',
      redirectUri: body.redirect_uri ?? '',
      state: body.state ?? '',
      codeChallenge: body.code_challenge ?? '',
      codeChallengeMethod: 'S256',
    };
    const result = await this.oauth.loginAndRedirect({
      ...query,
      tenantSlug: (body.tenantSlug ?? '').trim(),
      username: body.username ?? '',
      password: body.password ?? '',
      csrf: body.csrf ?? '',
      ip: req.ip || req.socket.remoteAddress || 'desconhecido',
    });
    if (!result.ok) {
      applyConsentHeaders(res);
      res.status(401).type('html').send(this.page(query, result.message));
      return;
    }
    res.redirect(result.location);
  }

  @Post('token')
  async token(@Req() req: Request, @Res() res: Response): Promise<void> {
    if (!this.config.enabled) {
      res.status(404).json({ message: 'Não encontrado' });
      return;
    }
    try {
      const payload = await this.oauth.exchange(form(req.body));
      res.status(200).json(payload);
    } catch (error) {
      const code = error instanceof OAuthError ? error.oauthError : 'invalid_grant';
      res.status(400).json({ error: code });
    }
  }

  @Post('revoke')
  async revoke(@Req() req: Request, @Res() res: Response): Promise<void> {
    if (!this.config.enabled) {
      res.status(404).json({ message: 'Não encontrado' });
      return;
    }
    const body = form(req.body);
    await this.oauth.revoke(body.token ?? '');
    res.status(200).send();
  }

  private page(
    query: { clientId: string; redirectUri: string; state: string; codeChallenge: string; codeChallengeMethod: string },
    error?: string,
  ): string {
    const loopback = this.config.allowLoopback && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/callback$/.test(query.redirectUri);
    return renderAuthorizePage({
      clientId: query.clientId,
      redirectUri: query.redirectUri,
      redirectHost: redirectHost(query.redirectUri),
      state: query.state,
      codeChallenge: query.codeChallenge,
      csrf: this.oauth.consentToken(query),
      lockedSlug: this.oauth.lockedSlug(),
      loopback,
      error,
    });
  }
}

function form(body: unknown): Record<string, string> {
  if (!body || typeof body !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
    if (typeof value === 'string') out[key] = value.trim();
  }
  return out;
}
