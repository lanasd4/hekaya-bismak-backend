import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength } from 'class-validator';

export class RefreshDto {
  @ApiProperty({ example: '2f0c9c1e-....-uuid.randomsecret', description: 'The refreshToken from the last login/refresh. Single use.' })
  @IsString()
  @MaxLength(200)
  refreshToken: string;
}
