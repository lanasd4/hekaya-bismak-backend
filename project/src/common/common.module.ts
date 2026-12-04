import { Global, Module } from '@nestjs/common';
import { AppCache } from './cache/app-cache.service';
import { SettingsService } from './settings/settings.service';

@Global()
@Module({
  providers: [AppCache, SettingsService],
  exports: [AppCache, SettingsService],
})
export class CommonModule {}
