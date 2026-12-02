import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { LibraryController, SharedController, StoriesController, StoryLinkController } from './stories.controller';
import { LibraryService } from './library.service';
import { StoryExtrasService } from './story-extras.service';
import { StoriesService } from './stories.service';

@Module({
  imports: [NotificationsModule],
  controllers: [StoriesController, SharedController, LibraryController, StoryLinkController],
  providers: [StoriesService, StoryExtrasService, LibraryService],
  exports: [StoriesService],
})
export class StoriesModule {}
