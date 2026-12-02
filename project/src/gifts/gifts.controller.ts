import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConflictResponse, ApiGoneResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiParam, ApiTags, ApiTooManyRequestsResponse } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { Role } from '../common/enums';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AuthUser } from '../common/types';
import { RedeemGiftDto, ResendGiftDto } from './dto/gift.dto';
import { GiftsService } from './gifts.service';

@ApiTags('Gift cards')
@ApiBearerAuth()
@Controller('gifts')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.PARENT)
export class GiftsController {
  constructor(private gifts: GiftsService) {}

  @ApiOperation({
    summary: 'Gift cards I bought (with their codes)',
    description:
      'A gift card is BOUGHT with `POST /orders` (order item with a `gift` object) and paid with `POST /orders/{id}/pay`. ' +
      'When `gift.recipientEmail` was given, the code is e-mailed to the recipient automatically after the payment. ' +
      'This list shows every card with its status: `active`, `redeemed`, `expired`, `cancelled`.',
  })
  @Get('sent')
  sent(@CurrentUser() user: AuthUser) {
    return this.gifts.sent(user.id);
  }

  @ApiOperation({
    summary: 'Re-send the gift e-mail',
    description:
      'Sends the code e-mail again (lost e-mail, wrong address, spam folder). Pass `recipientEmail` to send to a NEW address: the card is updated. ' +
      'Only the purchaser can do it, only while the card is `active` and not expired. Limited to 5 per hour.',
  })
  @ApiParam({ name: 'id', description: 'Gift card id (from GET /gifts/sent)', example: 1 })
  @ApiBody({ type: ResendGiftDto, examples: { sameAddress: { summary: 'Same address', value: {} }, newAddress: { summary: 'New address', value: { recipientEmail: 'grandma@example.com' } } } })
  @ApiOkResponse({ description: 'E-mail queued', schema: { example: { success: true, data: { message: 'The gift e-mail was queued', sentTo: 'gr****@example.com' } } } })
  @ApiNotFoundResponse({ description: 'Not your card' })
  @ApiConflictResponse({ description: 'The card was already redeemed' })
  @ApiGoneResponse({ description: 'The card expired or was cancelled' })
  @ApiTooManyRequestsResponse({ description: 'More than 5 re-sends in an hour' })
  @Throttle({ default: { limit: 5, ttl: 3_600_000 } })
  @HttpCode(200)
  @Post(':id/resend')
  resend(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: ResendGiftDto) {
    return this.gifts.resend(user, id, dto.recipientEmail);
  }

  @ApiOperation({
    summary: 'Redeem a gift code',
    description:
      'Turns the code into a story credit (single story) or into a subscription for `childId` (subscription gift). ' +
      'One transaction: two people typing the same code at the same instant cannot both win. Limited to 5 attempts per minute so codes cannot be guessed.',
  })
  @ApiOkResponse({ schema: { example: { success: true, data: { message: 'Gift redeemed', plan: 'قصة واحدة' } } } })
  @ApiNotFoundResponse({ description: 'Unknown code' })
  @ApiConflictResponse({ description: 'The code was already used' })
  @ApiGoneResponse({ description: 'The code expired or was cancelled' })
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(200)
  @Post('redeem')
  redeem(@CurrentUser() user: AuthUser, @Body() dto: RedeemGiftDto) {
    return this.gifts.redeem(user, dto.code, dto.childId);
  }
}
