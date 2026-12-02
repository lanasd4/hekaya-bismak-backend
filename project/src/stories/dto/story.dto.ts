import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { PaginationDto } from '../../common/dto/pagination.dto';

export class LibraryQueryDto extends PaginationDto {
  @IsOptional() @IsInt() childId?: number;
}

export class RateDto {
  @IsInt() @Min(1) @Max(5) rating: number;
  @IsOptional() @IsString() @MaxLength(500) comment?: string;
}

export class ShareDto {
  // link validity in days (default 30)
  @IsOptional() @IsInt() @Min(1) @Max(90) days?: number;
}

export class ListenDto {
  @IsIn(['app', 'qr', 'share']) via: 'app' | 'qr' | 'share';
  @IsOptional() @IsInt() childId?: number;
  @IsInt() @Min(0) @Max(7200) seconds: number;
}

export class LibraryFeedQueryDto extends PaginationDto {
  @IsOptional() @IsInt() childId?: number;
  // tabs of the page: all | completed | in_production | favorites | purchased | gifted
  @IsOptional() @IsIn(['all', 'completed', 'in_production', 'favorites', 'purchased', 'gifted']) status?: 'all' | 'completed' | 'in_production' | 'favorites' | 'purchased' | 'gifted';
  @IsOptional() @IsIn(['newest', 'oldest', 'title', 'duration']) sort?: 'newest' | 'oldest' | 'title' | 'duration';
}

export class FavoriteDto {
  @IsBoolean() favorite: boolean;
}

export class ProgressDto {
  // where the child stopped, in seconds (call it on pause / every ~15 s)
  @IsInt() @Min(0) @Max(7200) seconds: number;
}
