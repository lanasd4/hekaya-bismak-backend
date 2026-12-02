import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { PaginationDto } from '../../common/dto/pagination.dto';

export class QueueQueryDto extends PaginationDto {
  @IsOptional() @IsIn(['script_review', 'recording', 'audio_review']) status?: string;
}

export class EditScriptDto {
  @IsString() @MinLength(50) @MaxLength(20000) scriptText: string;
}

export class ReviewNoteDto {
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

// A rejection must explain what to fix
export class RejectDto {
  @IsString() @MinLength(3) @MaxLength(500) note: string;
}

export class UploadAudioDto {
  // Length of the recording in seconds (the editor re-checks it by listening)
  @IsInt() @Min(10) @Max(3600) durationSeconds: number;
}

export class CoverDto {
  @IsOptional() @IsString() @MaxLength(40) coverStyle?: string; // watercolor, cartoon, ...
}

// Scenes of the story for the "jump to a scene" list on the player page
export class ChapterDto {
  @IsString() @MinLength(2) @MaxLength(80) title: string;
  @IsInt() @Min(0) @Max(7200) startSeconds: number;
}
export class ChaptersDto {
  @ApiProperty({ type: () => [ChapterDto] })
  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => ChapterDto) chapters: ChapterDto[];
}
