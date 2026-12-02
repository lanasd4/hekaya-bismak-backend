import { IsString, MaxLength, MinLength } from 'class-validator';

export class DeleteAccountDto {
  @IsString() @MinLength(1) @MaxLength(100) password: string; // re-typed: deleting cannot be undone
}
