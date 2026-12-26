import {
  CanActivate,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

@Injectable()
export class IntegrationQcVerdictEnabledGuard implements CanActivate {
  canActivate(): boolean {
    if (process.env.INTEGRATION_QC_VERDICT_ENABLED !== 'true') {
      throw new NotFoundException({
        code: 'FEATURE_DISABLED',
        message: 'Vendor DC QC verdict integration is disabled',
      });
    }
    return true;
  }
}
