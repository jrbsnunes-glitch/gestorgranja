import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { assertPanelToken } from './panel-token';

export type JwtPayload = {
  sub: string;
  username: string;
  name: string;
  email: string;
  tenantSlug: string;
  permissions: string[];
  roles: string[];
  barnIds: string[];
  mustChangePassword?: boolean;
};

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(config: ConfigService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: config.get<string>('JWT_SECRET') ?? 'dev-secret-change-me',
    });
  }

  validate(payload: JwtPayload & { aud?: unknown }): JwtPayload {
    assertPanelToken(payload);
    return {
      ...payload,
      roles: payload.roles ?? [],
      barnIds: payload.barnIds ?? [],
    };
  }
}
