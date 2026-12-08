import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, UploadedFiles, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../common/decorators/public.decorator';
import { deleteUploaded, mediaUpload, verifyUploads } from '../common/files/upload.util';
import { AutomationKeyGuard } from './automation-key.guard';
import { AutomationService } from './automation.service';
import { ClaimDto, FailDto, SaveMediaDto, SaveScriptDto } from './dto/automation.dto';

const MAX_COVER_BYTES = 8 * 1024 * 1024; // a generated picture is bigger than a hand-made one

/**
 * The automation (n8n) side of the production line. Authenticated with the `x-automation-key` header, never with a user login.
 *   claim -> (write the script) -> POST script -> [a reviewer approves] -> claim media -> (make audio + cover) -> POST media
 * and POST fail when it cannot finish.
 */
@ApiTags('Automation (n8n)')
@ApiSecurity('automation')
@Controller('automation')
@Public() // skips the user login: the key guard below is the authentication
@UseGuards(AutomationKeyGuard)
@Throttle({ default: { limit: 600, ttl: 60_000 } }) // a workflow polls often
export class AutomationController {
  constructor(private automation: AutomationService) {}

  // Takes the next request(s) of a stage and marks them as yours (a lease). Nobody else receives them.
  @HttpCode(200)
  @Post('claim')
  claim(@Body() dto: ClaimDto) {
    return this.automation.claim(dto.stage, dto.limit);
  }

  // Read one request (status, script, personalization) without claiming it
  @Get('requests/:id')
  get(@Param('id', ParseIntPipe) id: number) {
    return this.automation.get(id);
  }

  // Hand in the generated script: generating_script -> script_review
  @HttpCode(200)
  @Post('requests/:id/script')
  script(@Param('id', ParseIntPipe) id: number, @Body() dto: SaveScriptDto) {
    return this.automation.saveScript(id, dto.text);
  }

  // Hand in the generated audio (mp3 / m4a / wav) and cover (jpg / png / webp) with the audio length: generating_media -> media_review
  @HttpCode(200)
  @Post('requests/:id/media')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileFieldsInterceptor([{ name: 'audio', maxCount: 1 }, { name: 'cover', maxCount: 1 }], mediaUpload))
  async media(@Param('id', ParseIntPipe) id: number, @Body() dto: SaveMediaDto, @UploadedFiles() files: { audio?: Express.Multer.File[]; cover?: Express.Multer.File[] }) {
    const audio = files?.audio?.[0];
    const cover = files?.cover?.[0];
    const all = [audio, cover].filter(Boolean) as Express.Multer.File[];
    try {
      if (!audio || !cover) throw new BadRequestException('Both files are required: "audio" and "cover"');
      if (cover.size > MAX_COVER_BYTES) throw new BadRequestException('The cover is too big (max 8MB)');
      await verifyUploads(all);
      return await this.automation.saveMedia(id, audio, cover, dto.durationSeconds);
    } catch (e) {
      await deleteUploaded(all);
      throw e;
    }
  }

  // Report that this run cannot finish: generating_* -> failed (with the stage and the reason)
  @HttpCode(200)
  @Post('requests/:id/fail')
  fail(@Param('id', ParseIntPipe) id: number, @Body() dto: FailDto) {
    return this.automation.fail(id, dto.reason);
  }
}
