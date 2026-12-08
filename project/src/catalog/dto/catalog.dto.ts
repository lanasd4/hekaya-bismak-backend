import { Matches, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsPositive, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { ToBoolean } from '../../common/utils/query.util';

export class CreateCategoryDto {
  @IsString() @MinLength(2) @MaxLength(60) name: string;
  @IsOptional() @IsString() @MaxLength(60) nameEn?: string;
  @IsOptional() @IsIn(['theme', 'value']) kind?: 'theme' | 'value';
  @IsOptional() @IsString() @Matches(/^\/uploads\/showcase\/[\w.-]+$/, { message: 'imageUrl must be a path returned by POST /manage/upload/image' }) imageUrl?: string;
}
export class UpdateCategoryDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(60) name?: string;
  @IsOptional() @IsString() @MaxLength(60) nameEn?: string;
  @IsOptional() @IsString() @Matches(/^\/uploads\/showcase\/[\w.-]+$/, { message: 'imageUrl must be a path returned by POST /manage/upload/image' }) imageUrl?: string;
}

export class CreateInterestDto {
  @IsString() @MinLength(2) @MaxLength(40) name: string;
  @IsOptional() @IsString() @MaxLength(40) nameEn?: string;
}

export class TemplatesQueryDto extends PaginationDto {
  @IsOptional() @IsInt() categoryId?: number;
  // the child's age: returns templates whose age range contains it
  @IsOptional() @IsInt() @Min(0) @Max(14) age?: number;
  @IsOptional() @IsIn(['ar', 'en']) locale?: 'ar' | 'en';
}

export class CreateTemplateDto {
  @IsInt() categoryId: number;
  @IsString() @MinLength(3) @MaxLength(120) title: string;
  @IsString() @MinLength(3) @MaxLength(300) summary: string;
  // The script with {{placeholders}} (see common/utils/template.util.ts)
  @IsString() @MinLength(50) @MaxLength(20000) body: string;
  @IsOptional() @IsIn(['ar', 'en']) locale?: 'ar' | 'en';
  @IsOptional() @IsInt() @Min(0) @Max(14) ageMin?: number;
  @IsOptional() @IsInt() @Min(0) @Max(14) ageMax?: number;
  @IsOptional() @IsInt() @Min(1) @Max(30) durationMin?: number;
  @IsOptional() @ToBoolean() @IsBoolean() isPublished?: boolean;
  @IsOptional() @IsString() @Matches(/^\/uploads\/showcase\/[\w.-]+$/, { message: 'imageUrl must be a path returned by POST /manage/upload/image' }) imageUrl?: string;
}
export class UpdateTemplateDto {
  @IsOptional() @IsInt() categoryId?: number;
  @IsOptional() @IsString() @MinLength(3) @MaxLength(120) title?: string;
  @IsOptional() @IsString() @MinLength(3) @MaxLength(300) summary?: string;
  @IsOptional() @IsString() @MinLength(50) @MaxLength(20000) body?: string;
  @IsOptional() @IsInt() @Min(0) @Max(14) ageMin?: number;
  @IsOptional() @IsInt() @Min(0) @Max(14) ageMax?: number;
  @IsOptional() @IsInt() @Min(1) @Max(30) durationMin?: number;
  @IsOptional() @IsBoolean() isPublished?: boolean;
  @IsOptional() @IsString() @Matches(/^\/uploads\/showcase\/[\w.-]+$/, { message: 'imageUrl must be a path returned by POST /manage/upload/image' }) imageUrl?: string;
}

export class CreatePlanDto {
  @IsString() @MinLength(2) @MaxLength(40) code: string;
  @IsIn(['single_story', 'subscription', 'school_package', 'print_card']) kind: string;
  @IsString() @MinLength(2) @MaxLength(80) name: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(100000) price: number;
  @IsOptional() @IsInt() @Min(0) @Max(1000) storiesIncluded?: number;
  @IsOptional() @IsInt() @Min(1) @Max(366) periodDays?: number;
  @IsOptional() @IsBoolean() isFamily?: boolean; // subscription with a monthly quota shared by all children
  @IsOptional() @IsInt() @Min(0) @Max(90) giftDiscountPercent?: number; // % off when bought as a gift
}
export class UpdatePlanDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() @Max(100000) price?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(90) giftDiscountPercent?: number; // % off when bought as a gift
}

export class CreateMusicDto {
  @IsString() @MinLength(2) @MaxLength(60) name: string;
  @IsString() @MinLength(2) @MaxLength(30) mood: string;
}

export class CreateArtStyleDto {
  @IsString() @MinLength(2) @MaxLength(40) code: string; // pixar-3d, watercolor ...
  @IsString() @MinLength(2) @MaxLength(60) name: string;
  @IsOptional() @IsString() @MaxLength(60) nameEn?: string;
  @IsOptional() @IsString() @MaxLength(200) description?: string;
  @IsOptional() @IsString() @Matches(/^\/uploads\/showcase\/[\w.-]+$/) previewUrl?: string;
  @IsOptional() @IsInt() @Min(0) @Max(99) sortOrder?: number;
}
export class UpdateArtStyleDto {
  @IsOptional() @IsString() @MaxLength(60) name?: string;
  @IsOptional() @IsString() @MaxLength(60) nameEn?: string;
  @IsOptional() @IsString() @MaxLength(200) description?: string;
  @IsOptional() @IsString() @Matches(/^\/uploads\/showcase\/[\w.-]+$/) previewUrl?: string;
  @IsOptional() @IsInt() @Min(0) @Max(99) sortOrder?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

// multipart: text fields + files "audio" and "cover"
export class CreateSampleDto {
  @IsString() @MinLength(2) @MaxLength(120) title: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsInt() @Min(5) @Max(3600) durationSeconds: number;
  @IsOptional() @IsInt() @Min(0) @Max(99) sortOrder?: number;
}
export class UpdateSampleDto {
  @IsOptional() @IsString() @MaxLength(120) title?: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsOptional() @IsInt() @Min(0) @Max(99) sortOrder?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

// A narrator persona is also a "voice": voiceId is what the automation passes to the text-to-speech service
export class UpdateNarratorDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(80) displayName?: string;
  @IsOptional() @IsString() @MaxLength(300) bio?: string;
  @IsOptional() @IsString() @MaxLength(40) dialect?: string;
  @IsOptional() @IsString() @MaxLength(100) voiceId?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
