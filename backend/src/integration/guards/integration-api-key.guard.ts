import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';

@Injectable()
export class IntegrationApiKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const expectedKey = process.env.INTEGRATION_API_KEY;
    if (!expectedKey || expectedKey.length === 0) {
      throw new UnauthorizedException('Integration API key is not configured');
    }

    const request = context.switchToHttp().getRequest<Request>();
    const headerValue = request.headers['x-integration-key'];
    const providedKey = Array.isArray(headerValue)
      ? headerValue[0]
      : headerValue;

    if (!providedKey || providedKey.length === 0) {
      throw new UnauthorizedException('Missing x-integration-key header');
    }

    const expectedBuf = Buffer.from(expectedKey, 'utf8');
    const providedBuf = Buffer.from(providedKey, 'utf8');

    if (
      expectedBuf.length !== providedBuf.length ||
      !timingSafeEqual(expectedBuf, providedBuf)
    ) {
      throw new UnauthorizedException('Invalid x-integration-key header');
    }

    return true;
  }
}
