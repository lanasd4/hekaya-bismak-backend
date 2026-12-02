import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Put, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums';
import { audioUpload, coverUpload, deleteUploaded, verifyUploads } from '../common/files/upload.util';
import { sendPrivateFile } from '../common/files/stream.util';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AuthUser } from '../common/types';
import { ChaptersDto, CoverDto, EditScriptDto, QueueQueryDto, RejectDto, ReviewNoteDto, UploadAudioDto } from './dto/production.dto';
import { ProductionService } from './production.service';

@ApiTags('Production')
@ApiBearerAuth()
@Controller('production')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ProductionController {
  constructor(private production: ProductionService) {}

  // Editors: scripts and audio waiting for review. Narrators: only their own recording jobs.
  @Roles(Role.EDITOR, Role.ADMIN, Role.NARRATOR)
  @Get('queue')
  queue(@CurrentUser() user: AuthUser, @Query() q: QueueQueryDto) {
    return this.production.queue(user, q);
  }

  @Roles(Role.EDITOR, Role.ADMIN, Role.NARRATOR)
  @Get('requests/:id')
  job(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.production.job(user, id);
  }

  // ---- script ----
  @Roles(Role.EDITOR, Role.ADMIN)
  @Patch('requests/:id/script')
  editScript(@Param('id', ParseIntPipe) id: number, @Body() dto: EditScriptDto) {
    return this.production.editScript(id, dto.scriptText);
  }

  @Roles(Role.EDITOR, Role.ADMIN)
  @HttpCode(200)
  @Post('requests/:id/script/approve')
  approveScript(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: ReviewNoteDto) {
    return this.production.approveScript(user, id, dto.note);
  }

  // ---- audio ----
  // multipart: file (mp3/m4a/wav) + durationSeconds
  @Roles(Role.NARRATOR)
  @Post('requests/:id/audio')
  @UseInterceptors(FileInterceptor('file', audioUpload))
  async uploadAudio(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: UploadAudioDto, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('Audio file is required (field "file")');
    await verifyUploads([file]);
    try {
      return await this.production.uploadAudio(user, id, file, dto.durationSeconds);
    } catch (e) {
      await deleteUploaded([file]);
      throw e;
    }
  }

  // Review listening (editor / admin / the narrator who recorded it)
  @Roles(Role.EDITOR, Role.ADMIN, Role.NARRATOR)
  @Get('requests/:id/audio')
  async listen(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Res() res: Response) {
    return sendPrivateFile(res, await this.production.audioPathForStaff(user, id));
  }

  @Roles(Role.EDITOR, Role.ADMIN)
  @HttpCode(200)
  @Post('requests/:id/audio/approve')
  approveAudio(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: ReviewNoteDto) {
    return this.production.approveAudio(user, id, dto.note);
  }

  @Roles(Role.EDITOR, Role.ADMIN)
  @HttpCode(200)
  @Post('requests/:id/audio/reject')
  rejectAudio(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: RejectDto) {
    return this.production.rejectAudio(user, id, dto.note);
  }

  // ---- scenes of the story ("jump to a scene" list): [{ title, startSeconds }] ----
  @Roles(Role.EDITOR, Role.ADMIN)
  @Put('stories/:id/chapters')
  chapters(@Param('id', ParseIntPipe) id: number, @Body() dto: ChaptersDto) {
    return this.production.setChapters(id, dto.chapters);
  }

  // ---- cover (service 100): multipart file + coverStyle ----
  @Roles(Role.EDITOR, Role.ADMIN)
  @Post('stories/:id/cover')
  @UseInterceptors(FileInterceptor('file', coverUpload))
  async cover(@Param('id', ParseIntPipe) id: number, @Body() dto: CoverDto, @UploadedFile() file?: Express.Multer.File) {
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
