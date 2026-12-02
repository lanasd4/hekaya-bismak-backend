import { IsBoolean, IsOptional } from 'class-validator';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { ToBoolean } from '../../common/utils/query.util';

export class NotificationsQueryDto extends PaginationDto {
  @IsOptional()
  @ToBoolean()
  @IsBoolean()
  unread?: boolean;
}
