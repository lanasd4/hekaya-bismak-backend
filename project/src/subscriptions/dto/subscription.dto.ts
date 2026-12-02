import { IsInt, IsOptional } from 'class-validator';

export class UpdateSubscriptionDto {
  @IsOptional() @IsInt() narratorId?: number;
  @IsOptional() @IsInt() categoryId?: number; // favourite theme for the monthly story
  @IsOptional() @IsInt() musicId?: number;
}
