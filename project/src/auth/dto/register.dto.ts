import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Role } from '../../common/enums';
import { IsEmail, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).+$/;
export const PASSWORD_MESSAGE = 'password must contain at least one letter and one number';

export class RegisterDto {
  @ApiProperty({ example: 'sara@example.com' })
  @IsEmail()
  @MaxLength(255)
  email: string;

  @ApiProperty({ example: 'Sara12345', description: 'min 8 chars, at least one letter and one digit' })
  @IsString()
  @MinLength(8)
  @MaxLength(72) // bcrypt only uses the first 72 bytes
  @Matches(PASSWORD_RULE, { message: PASSWORD_MESSAGE })
  password: string;

  @ApiProperty({ example: 'Sara' })
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name: string;

  // The account type is chosen at sign-up. NARRATOR / EDITOR / ADMIN can never be created from public registration
  // (staff accounts are created by an admin: POST /admin/staff).
  @ApiProperty({ enum: ['parent', 'school_admin'], example: 'parent' })
  @IsIn([Role.PARENT, Role.SCHOOL_ADMIN])
  role: 'parent' | 'school_admin';

  // Interface language (also the language of notification e-mails)
  @ApiPropertyOptional({ enum: ['ar', 'en'], example: 'ar' })
  @IsOptional()
  @IsIn(['ar', 'en'])
  locale?: 'ar' | 'en';

  // Optional label for the device list (e.g. "Sara's iPhone"); defaults to the parsed User-Agent
  @IsOptional()
  @IsString()
  @MaxLength(100)
  deviceName?: string;
}
