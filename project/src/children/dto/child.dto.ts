import { ToBoolean } from '../../common/utils/query.util';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export const CONSENT_VERSION = '2026-11';

export class CreateChildDto {
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  name: string;

  // Birth YEAR only (not a full date): enough to pick age-appropriate stories, less sensitive data
  @IsInt()
  @Min(new Date().getUTCFullYear() - 14)
  @Max(new Date().getUTCFullYear())
  birthYear: number;

  @IsOptional()
  @IsIn(['boy', 'girl'])
  gender?: 'boy' | 'girl';

  @IsOptional() @IsString() @MaxLength(60) city?: string;
  @IsOptional() @IsString() @MaxLength(40) bestFriendName?: string;
  @IsOptional() @IsString() @MaxLength(40) petName?: string;
  @IsOptional() @IsString() @MaxLength(30) petType?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @IsInt({ each: true })
  interestIds?: number[];

  // The parent must explicitly confirm consent: no consent => no child profile
  @IsBoolean()
  parentalConsent: boolean;
}

export class UpdateChildDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(40) name?: string;
  @IsOptional() @IsIn(['boy', 'girl']) gender?: 'boy' | 'girl';
  @IsOptional() @IsString() @MaxLength(60) city?: string;
  @IsOptional() @IsString() @MaxLength(40) bestFriendName?: string;
  @IsOptional() @IsString() @MaxLength(30) petName?: string;
  @IsOptional() @IsString() @MaxLength(30) petType?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(8) @IsInt({ each: true }) interestIds?: number[];
}

export class DeleteChildQueryDto {
  // true => when the profile is purged (30 days later) the child's stories and audio are erased as well
  @IsOptional()
  @ToBoolean()
  @IsBoolean()
  eraseContent?: boolean;
}
