import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export class ClaimDto {
  // script: requests waiting for a script | media: approved scripts waiting for the audio + cover
  @IsIn(['script', 'media']) stage: 'script' | 'media';
  // how many requests this run takes (default 1)
  @IsOptional() @IsInt() @Min(1) @Max(5) limit?: number;
}

export class SaveScriptDto {
  @IsString() @MinLength(50) @MaxLength(20000) text: string;
}

export class SaveMediaDto {
  // length of the generated audio in seconds (the server cannot measure it from the file)
  @IsInt() @Min(10) @Max(3600) durationSeconds: number;
}

export class FailDto {
  @IsString() @MinLength(3) @MaxLength(500) reason: string;
}
