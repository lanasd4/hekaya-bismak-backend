import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator';
import { SettingsService } from '../common/settings/settings.service';

/** Data retention policy shown on the "Account & privacy" screen. Every line states what the code does. */
@ApiTags('Users')
@Controller('privacy')
export class PrivacyController {
  constructor(private settings: SettingsService) {}

  @Public()
  @Get()
  async policy() {
    return {
      childData: 'Only the birth year is stored (not the birth date). A child profile needs parental consent.',
      deletedChildPurgeDays: (await this.settings.get()).childDataRetentionDays,
      deadSessionPurgeDays: 30,
      accountDeletion: 'The account is anonymised at once; child profiles are erased after the retention period. Order records are kept for accounting.',
      sharing: 'Stories are private. They are reachable only by the owner or through links the owner can revoke.',
    };
  }
}
