import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Put, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { REVIEWER_ROLES } from '../common/config/automation.config';
import { coverUpload, deleteUploaded, verifyUploads } from '../common/files/upload.util';
import { sendPrivateFile } from '../common/files/stream.util';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AuthUser } from '../common/types';
import { CancelDto, ChaptersDto, CoverDto, EditScriptDto, QueueQueryDto, RejectDto, ReviewNoteDto } from './dto/production.dto';
import { ProductionService } from './production.service';

/**
 * The review side of the production line. Editors, admins and narrators have the same rights here.
 * The generating side (script, audio, cover) belongs to the automation: see /automation.
 */
@ApiTags('Production')
@ApiBearerAuth()
@Controller('production')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...REVIEWER_ROLES)
export class ProductionController {
  constructor(private production: ProductionService) {}

  // What waits for a human (default) or any status: ?status=&kind=&page=&limit=
  @Get('queue')
  queue(@Query() q: QueueQueryDto) {
    return this.production.queue(q);
  }

  @Get('requests/:id')
  job(@Param('id', ParseIntPipe) id: number) {
    return this.production.job(id);
  }

  // ---- script review ----
  @Patch('requests/:id/script')
  editScript(@Param('id', ParseIntPipe) id: number, @Body() dto: EditScriptDto) {
    return this.production.editScript(id, dto.scriptText);
  }

  @HttpCode(200)
  @Post('requests/:id/script/approve')
  approveScript(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: ReviewNoteDto) {
    return this.production.approveScript(user, id, dto.note);
  }

  // "write it again": the note goes to the automation (limited number of times)
  @HttpCode(200)
  @Post('requests/:id/script/regenerate')
  regenerateScript(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: RejectDto) {
    return this.production.regenerateScript(user, id, dto.note);
  }

  // ---- media review (the generated audio and cover) ----
  @Get('requests/:id/audio')
  async audio(@Param('id', ParseIntPipe) id: number, @Res() res: Response) {
    return sendPrivateFile(res, await this.production.audioPathForStaff(id));
  }

  @Get('requests/:id/cover')
  async cover(@Param('id', ParseIntPipe) id: number, @Res() res: Response) {
    return sendPrivateFile(res, await this.production.coverPathForStaff(id));
  }

  // approve = publish (to the owner's library, or as a home page sample)
  @HttpCode(200)
  @Post('requests/:id/media/approve')
  approveMedia(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: ReviewNoteDto) {
    return this.production.approveMedia(user, id, dto.note);
  }

  @HttpCode(200)
  @Post('requests/:id/media/reject')
  rejectMedia(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: RejectDto) {
    return this.production.rejectMedia(user, id, dto.note);
  }

  // ---- failed requests ----
  @HttpCode(200)
  @Post('requests/:id/retry')
  retry(@Param('id', ParseIntPipe) id: number) {
    return this.production.retry(id);
  }

  // cancel (pending, script review, media review or failed): the credit goes back to the owner
  @HttpCode(200)
  @Post('requests/:id/cancel')
  cancel(@Param('id', ParseIntPipe) id: number, @Body() dto: CancelDto) {
    return this.production.cancel(id, dto.reason);
  }

  // ---- after publishing: scenes of the story ("jump to a scene" list): [{ title, startSeconds }] ----
  @Put('stories/:id/chapters')
  chapters(@Param('id', ParseIntPipe) id: number, @Body() dto: ChaptersDto) {
    return this.production.setChapters(id, dto.chapters);
  }

  // ---- after publishing: replace the cover (multipart file + coverStyle) ----
  @Post('stories/:id/cover')
  @UseInterceptors(FileInterceptor('file', coverUpload))
  async setCover(@Param('id', ParseIntPipe) id: number, @Body() dto: CoverDto, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('Image file is required (field "file")');
    await verifyUploads([file]);
    try {
      return await this.production.setCover(id, file, dto.coverStyle);
    } catch (e) {
      await deleteUploaded([file]);
      throw e;
    }
  }
}
