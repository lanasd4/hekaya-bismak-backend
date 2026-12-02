import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsInt, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class RedeemGiftDto {
  @ApiProperty({ example: 'HB-7KQ2-M9XA-4TDE', description: 'The code from the gift e-mail (case and spaces do not matter)' })
  @IsString() @MinLength(8) @MaxLength(30) code: string;

  @ApiPropertyOptional({ example: 1, description: 'Required only when the gift is a SUBSCRIPTION: which child gets the monthly stories' })
  @IsOptional() @IsInt() childId?: number;
}

export class ResendGiftDto {
  @ApiPropertyOptional({
    example: 'grandma@example.com',
    description: 'Send to a NEW address (the card is updated). Omit to re-send to the address given at purchase.',
  })
  @IsOptional() @IsEmail() @MaxLength(255) recipientEmail?: string;
}
