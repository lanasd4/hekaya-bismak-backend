import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { SchoolsController } from './schools.controller';
import { SchoolsService } from './schools.service';
import { StoriesModule } from '../stories/stories.module';

@Module({
  imports: [NotificationsModule, StoriesModule],
  controllers: [SchoolsController],
  providers: [SchoolsService],
})
export class SchoolsModule {}
