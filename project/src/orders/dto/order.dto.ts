import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { ToBoolean } from '../../common/utils/query.util';

export class GiftDto {
  @ApiProperty({ example: 'Layla’s mum' })
  @IsString() @MinLength(2) @MaxLength(60) recipientName: string;

  @ApiPropertyOptional({ example: 'mum@example.com', description: 'When given, the gift code is e-mailed to this address right after the payment succeeds' })
  @IsOptional() @IsEmail() recipientEmail?: string;

  @ApiPropertyOptional({ example: 'Happy birthday Layla, with love from Grandma' })
  @IsOptional() @IsString() @MaxLength(300) message?: string;
}

export class OrderItemDto {
  @IsInt() planId: number;
  @IsOptional() @IsInt() @Min(1) @Max(50) quantity?: number;

  // subscription (for yourself): which child gets the monthly story
  @IsOptional() @IsInt() childId?: number;

  // print_card: which story and where to send the card
  @IsOptional() @IsInt() storyId?: number;
  @IsOptional() @IsInt() addressId?: number;

  // gift: a single story or a subscription bought for somebody else (they redeem it with a code)
  @ApiPropertyOptional({ type: () => GiftDto })
  @IsOptional() @ValidateNested() @Type(() => GiftDto) gift?: GiftDto;
}

export class CreateOrderDto {
  @ApiProperty({ type: () => [OrderItemDto] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => OrderItemDto) items: OrderItemDto[];
}

export class PayOrderDto {
  // sandbox only: simulate a declined card
  @IsOptional() @ToBoolean() @IsBoolean() simulateFailure?: boolean;
}

export class OrdersQueryDto extends PaginationDto {
  @IsOptional() @IsIn(['pending', 'paid', 'failed', 'refunded', 'cancelled']) status?: string;
}

export class CreateAddressDto {
  @IsString() @MinLength(2) @MaxLength(80) recipientName: string;
  @IsString() @MinLength(6) @MaxLength(20) phone: string;
  @IsString() @MinLength(2) @MaxLength(60) country: string;
  @IsString() @MinLength(2) @MaxLength(60) city: string;
  @IsString() @MinLength(3) @MaxLength(200) line1: string;
  @IsOptional() @IsString() @MaxLength(20) postalCode?: string;
}
