import { IsIn, IsInt, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { PaginationDto } from '../../common/dto/pagination.dto';

export class CreateSchoolDto {
  @IsString() @MinLength(2) @MaxLength(120) name: string;
  @IsIn(['school', 'nursery']) type: 'school' | 'nursery';
  @IsOptional() @IsString() @MaxLength(60) city?: string;
  @IsOptional() @IsString() @MaxLength(60) country?: string;
}

export class CreateClassroomDto {
  @IsString() @MinLength(1) @MaxLength(80) name: string; // "Grade 3 - A"
  @IsOptional() @IsString() @MaxLength(40) grade?: string;
}

export class AssignStoryDto {
  @IsInt() storyId: number;
}

export class SchoolsQueryDto extends PaginationDto {
  @IsOptional() @IsIn(['pending', 'active', 'suspended']) status?: string;
}
