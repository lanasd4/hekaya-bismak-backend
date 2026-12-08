import { Delete, Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, UploadedFile, UploadedFiles, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileFieldsInterceptor, FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums';
import { deleteUploaded, musicUpload, sampleUpload, showcaseImageUpload, showcaseUpload, verifyUploads } from '../common/files/upload.util';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AuthUser } from '../common/types';
import { BadRequestException } from '@nestjs/common';
import { CatalogService } from './catalog.service';
import { CreateArtStyleDto, CreateSampleDto, UpdateArtStyleDto, UpdateSampleDto, CreateCategoryDto, CreateInterestDto, CreateMusicDto, CreatePlanDto, CreateTemplateDto, TemplatesQueryDto, UpdateCategoryDto, UpdatePlanDto, UpdateTemplateDto, UpdateNarratorDto } from './dto/catalog.dto';

// ---------------------------------------------------------------- public catalogue (the "make my story" form)
@ApiTags('Catalog')
@Controller()
export class CatalogController {
  constructor(private catalog: CatalogService) {}

  @Public() @Get('categories') categories() { return this.catalog.listCategories(); }
  @Public() @Get('interests') interests() { return this.catalog.listInterests(); }
  @Public() @Get('narrators') narrators() { return this.catalog.listNarrators(); }
  @Public() @Get('music') music() { return this.catalog.listMusic(); }
  // Step 4 of the form: drawing styles with a preview picture
  @Public() @Get('art-styles') artStyles() { return this.catalog.listArtStyles(); }
  // Landing page: demo stories with public audio + cover
  @Public() @Get('samples') samples() { return this.catalog.listSamples(); }
  @Public() @Get('plans') plans() { return this.catalog.listPlans(); }

  // ?categoryId=&age=&locale=&search=&page=&limit=   (the script body is never returned)
  @Public() @Get('templates') templates(@Query() q: TemplatesQueryDto) { return this.catalog.listTemplates(q); }
  @Public() @Get('templates/:id') template(@Param('id', ParseIntPipe) id: number) { return this.catalog.getTemplate(id); }
}

// ---------------------------------------------------------------- staff management of the catalogue
@ApiTags('Catalog (staff)')
@ApiBearerAuth()
@Controller('manage')
@UseGuards(JwtAuthGuard, RolesGuard)
export class CatalogAdminController {
  constructor(private catalog: CatalogService) {}

  @Roles(Role.ADMIN) @Post('categories') createCategory(@Body() dto: CreateCategoryDto) { return this.catalog.createCategory(dto); }
  @Roles(Role.ADMIN) @Patch('categories/:id') updateCategory(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateCategoryDto) { return this.catalog.updateCategory(id, dto); }
  @Roles(Role.ADMIN) @Post('interests') createInterest(@Body() dto: CreateInterestDto) { return this.catalog.createInterest(dto); }
  @Roles(Role.ADMIN) @Post('plans') createPlan(@Body() dto: CreatePlanDto) { return this.catalog.createPlan(dto); }
  @Roles(Role.ADMIN) @Patch('plans/:id') updatePlan(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdatePlanDto) { return this.catalog.updatePlan(id, dto); }

  // Editors write the story templates (scripts); admins too
  @Roles(Role.ADMIN, Role.EDITOR) @Post('templates') createTemplate(@CurrentUser() u: AuthUser, @Body() dto: CreateTemplateDto) { return this.catalog.createTemplate(u.id, dto); }
  @Roles(Role.ADMIN, Role.EDITOR) @Get('templates/:id') template(@Param('id', ParseIntPipe) id: number) { return this.catalog.getTemplateForStaff(id); }
  @Roles(Role.ADMIN, Role.EDITOR) @Patch('templates/:id') updateTemplate(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateTemplateDto) { return this.catalog.updateTemplate(id, dto); }

  @Roles(Role.ADMIN) @Post('art-styles') createArtStyle(@Body() dto: CreateArtStyleDto) { return this.catalog.createArtStyle(dto); }
  @Roles(Role.ADMIN) @Patch('art-styles/:id') updateArtStyle(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateArtStyleDto) { return this.catalog.updateArtStyle(id, dto); }
  @Roles(Role.ADMIN) @Patch('samples/:id') updateSample(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateSampleDto) { return this.catalog.updateSample(id, dto); }
  @Roles(Role.ADMIN) @Delete('samples/:id') deleteSample(@Param('id', ParseIntPipe) id: number) { return this.catalog.deleteSample(id); }

  // Upload a public picture (theme card, art-style preview ...). Returns { url } to put in imageUrl / previewUrl.
  @Roles(Role.ADMIN, Role.EDITOR)
  @Post('upload/image')
  @UseInterceptors(FileInterceptor('file', showcaseImageUpload))
  async uploadImage(@UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('Image file is required (field "file")');
    await verifyUploads([file]);
    return { url: `/uploads/showcase/${file.filename}` };
  }

  // multipart: title, description, durationSeconds + files "audio" (required) and "cover"
  @Roles(Role.ADMIN)
  @Post('samples')
  @UseInterceptors(FileFieldsInterceptor([{ name: 'audio', maxCount: 1 }, { name: 'cover', maxCount: 1 }], showcaseUpload))
  async createSample(@Body() dto: CreateSampleDto, @UploadedFiles() files: { audio?: Express.Multer.File[]; cover?: Express.Multer.File[] }) {
    const all = [...(files?.audio ?? []), ...(files?.cover ?? [])];
    await verifyUploads(all);
    try {
      return await this.catalog.createSample(dto, files ?? {});
    } catch (e) {
      await deleteUploaded(all);
      throw e;
    }
  }

  // multipart: name, mood + file
  @Roles(Role.ADMIN)
  @Post('music')
  @UseInterceptors(FileInterceptor('file', musicUpload))
  async createMusic(@Body() dto: CreateMusicDto, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('Audio file is required (field "file")');
    await verifyUploads([file]);
    try {
      return await this.catalog.createMusic(dto, file);
    } catch (e) {
      await deleteUploaded([file]);
      throw e;
    }
  }

  // A narrator's public voice sample (parents listen before choosing)
  @Roles(Role.ADMIN) @Patch('narrators/:id') updateNarrator(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateNarratorDto) { return this.catalog.updateNarrator(id, dto); }

  @Roles(Role.ADMIN)
  @Post('narrators/:id/sample')
  @UseInterceptors(FileInterceptor('file', sampleUpload))
  async sample(@Param('id', ParseIntPipe) id: number, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new BadRequestException('Audio file is required (field "file")');
    await verifyUploads([file]);
    try {
      return await this.catalog.setNarratorSample(id, file);
    } catch (e) {
      await deleteUploaded([file]);
      throw e;
    }
  }
}
