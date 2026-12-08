import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { ToBoolean } from '../../common/utils/query.util';

export class OverviewQueryDto {
  @IsOptional() @IsIn(['week', 'month', 'year']) period?: 'week' | 'month' | 'year';
}

// "family" / "school" tabs of the dashboard tables
export class AudienceQueryDto extends PaginationDto {
  @IsOptional() @IsIn(['family', 'school']) type?: 'family' | 'school';
}

export class AdminRequestsQueryDto extends AudienceQueryDto {
  @IsOptional() @IsIn(['draft', 'pending', 'generating_script', 'script_review', 'generating_media', 'media_review', 'published', 'failed', 'cancelled']) status?: string;
}

export class AdminStoriesQueryDto extends AudienceQueryDto {
  @IsOptional() @IsIn(['active', 'disabled']) linkStatus?: 'active' | 'disabled';
}

export class AdminAccountsQueryDto extends AudienceQueryDto {
  @IsOptional() @ToBoolean() @IsBoolean() banned?: boolean;
}

export class AnnouncementDto {
  @IsString() @MinLength(3) @MaxLength(120) title: string;
  @IsString() @MinLength(3) @MaxLength(1000) body: string;
  @IsIn(['all', 'parents', 'schools']) audience: 'all' | 'parents' | 'schools';
}

export class UpdateSettingsDto {
  @IsOptional() @IsBoolean() autoActivateQr?: boolean;
  @IsOptional() @IsBoolean() allowStoryGifting?: boolean;
  @IsOptional() @IsBoolean() adminAlerts?: boolean;
  @IsOptional() @IsBoolean() hideChildNames?: boolean;
  @IsOptional() @IsInt() @Min(7) @Max(365) childDataRetentionDays?: number;
}
