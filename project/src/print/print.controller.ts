import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums';
import { sendPrivateFile } from '../common/files/stream.util';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AuthUser } from '../common/types';
import { PrintQueryDto, UpdatePrintDto } from './dto/print.dto';
import { PrintService } from './print.service';
import { NotFoundException } from '@nestjs/common';

@ApiTags('Printed cards (QR)')
@ApiBearerAuth()
@Controller('print-cards')
@UseGuards(JwtAuthGuard, RolesGuard)
export class PrintController {
  constructor(private print: PrintService) {}

  @Roles(Role.PARENT, Role.SCHOOL_ADMIN)
  @Get('mine')
  mine(@CurrentUser() user: AuthUser, @Query() q: PrintQueryDto) {
    return this.print.mine(user.id, q);
  }

  // image/svg+xml of the QR code
  @Roles(Role.PARENT, Role.SCHOOL_ADMIN)
  @Get(':id/qr.svg')
  async qr(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Res() res: Response) {
    res.type('image/svg+xml').send(await this.print.qrSvg(user.id, id));
  }

  @Roles(Role.PARENT, Role.SCHOOL_ADMIN)
  @HttpCode(200)
  @Post(':id/revoke')
  revoke(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.print.revoke(user.id, id);
  }

  // ---- admin: the printing queue ----
  @Roles(Role.ADMIN)
  @Get()
  list(@Query() q: PrintQueryDto) {
    return this.print.list(q);
  }

  @Roles(Role.ADMIN)
  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdatePrintDto) {
    return this.print.update(id, dto);
  }
}

// ------------------------------------------------------------------ the QR printed on the card (no login)
@ApiTags('Public links')
@Controller('q')
export class QrController {
  constructor(private print: PrintService) {}

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get(':token')
  scan(@Param('token') token: string) {
    return this.print.scan(token);
  }

  @Public()
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Get(':token/audio')
  async audio(@Param('token') token: string, @Res() res: Response) {
    const card = await this.print.resolve(token);
    return sendPrivateFile(res, card.story.audioPath);
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get(':token/cover')
  async cover(@Param('token') token: string, @Res() res: Response) {
    const card = await this.print.resolve(token);
    if (!card.story.coverPath) throw new NotFoundException('No cover');
    return sendPrivateFile(res, card.story.coverPath);
  }
}
