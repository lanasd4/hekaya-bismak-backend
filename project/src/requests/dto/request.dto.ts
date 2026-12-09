import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { ToBoolean } from '../../common/utils/query.util';

// "Make my story" form (service 97-99): who, which story, which narrator / music / length
export class CreateRequestDto {
  // exactly one of these two (a child for parents, a classroom for schools)
  @IsOptional() @IsInt() childId?: number;
  @IsOptional() @IsInt() classroomId?: number;

  @IsInt() templateId: number;
  @IsInt() narratorId: number;
  @IsOptional() @IsInt() musicId?: number;
  @IsOptional() @IsInt() @Min(1) @Max(30) durationMinutes?: number;

  // Optional personalization; when omitted the values saved on the child profile are used
  @IsOptional() @IsString() @MaxLength(40) friendName?: string;
  @IsOptional() @IsString() @MaxLength(40) petName?: string;
  @IsOptional() @IsString() @MaxLength(30) petType?: string;
  @IsOptional() @IsString() @MaxLength(60) city?: string;
  @IsOptional() @IsString() @MaxLength(40) interest?: string;
  @IsOptional() @IsString() @MaxLength(300) dedication?: string; // "To Layla, with love from Grandma"

  // Step 2: the educational values to weave into the story (categories of kind "value": honesty, sharing, courage ...)
  @IsOptional() @IsArray() @ArrayMaxSize(6) @IsInt({ each: true }) valueIds?: number[];
  // A behaviour the parent typed themselves (not in the list), e.g. "brushing teeth"; the script writer weaves it in
  @IsOptional() @IsString() @MaxLength(60) customValue?: string;
  // the same, several at once (up to 3)
  @IsOptional() @IsArray() @ArrayMaxSize(3) @IsString({ each: true }) @MaxLength(60, { each: true }) customValues?: string[];

  // Step 4: drawing style (GET /art-styles), cover colour and whether the child's name is printed on the cover
  @IsOptional() @IsInt() artStyleId?: number;
  @IsOptional() @IsString() @Matches(/^#[0-9A-Fa-f]{6}$/, { message: 'coverColor must look like #3a2fd1' }) coverColor?: string;
  @IsOptional() @IsBoolean() nameOnCover?: boolean;

  // true (default) = spend a credit and send it to production now; false = save as a draft
  @IsOptional() @ToBoolean() @IsBoolean() submit?: boolean;
}

export class RequestsQueryDto extends PaginationDto {
  @IsOptional() @IsIn(['draft', 'pending', 'generating_script', 'script_review', 'generating_media', 'media_review', 'published', 'failed', 'cancelled']) status?: string;
  @IsOptional() @IsInt() childId?: number;
}

// Dashboard: an admin creates a story for a specific user
export class AdminCreateRequestDto extends CreateRequestDto {
  @IsInt() userId: number;
  // false (default): the admin gives the story, nothing is taken from the user's credits
  @IsOptional() @IsBoolean() spendCredit?: boolean;
}

// Dashboard: a general story for the home page (no child, no credit)
export class CreateSampleDto {
  @IsString() @MinLength(2) @MaxLength(40) heroName: string; // the made-up hero of the sample, e.g. "Layla"
  @IsOptional() @IsIn(['boy', 'girl']) gender?: 'boy' | 'girl';
  @IsInt() templateId: number;
  @IsInt() narratorId: number; // the voice
  @IsOptional() @IsInt() musicId?: number;
  @IsOptional() @IsInt() @Min(1) @Max(30) durationMinutes?: number;
  @IsOptional() @IsString() @MaxLength(40) friendName?: string;
  @IsOptional() @IsString() @MaxLength(40) petName?: string;
  @IsOptional() @IsString() @MaxLength(30) petType?: string;
  @IsOptional() @IsString() @MaxLength(60) city?: string;
  @IsOptional() @IsString() @MaxLength(40) interest?: string;
  @IsOptional() @IsString() @MaxLength(300) dedication?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(6) @IsInt({ each: true }) valueIds?: number[];
  @IsOptional() @IsInt() artStyleId?: number;
  @IsOptional() @IsString() @Matches(/^#[0-9A-Fa-f]{6}$/, { message: 'coverColor must look like #3a2fd1' }) coverColor?: string;
  @IsOptional() @IsBoolean() nameOnCover?: boolean;
}
