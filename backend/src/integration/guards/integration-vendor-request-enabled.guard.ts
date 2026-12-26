import {
  CanActivate,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

@Injectable()
export class IntegrationVendorRequestEnabledGuard implements CanActivate {
  canActivate(): boolean {
    if (process.env.INTEGRATION_VENDOR_REQUEST_ENABLED !== 'true') {
      throw new NotFoundException({
        code: 'FEATURE_DISABLED',
        message: 'Vendor DC request integration is disabled',
      });
    }
    return true;
  }
}
