import {
  CanActivate,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

@Injectable()
export class IntegrationVendorDcEnabledGuard implements CanActivate {
  canActivate(): boolean {
    if (process.env.INTEGRATION_VENDOR_DC_ENABLED !== 'true') {
      throw new NotFoundException('Not Found');
    }
    return true;
  }
}
