import { Injectable, NotFoundException } from '@nestjs/common';
import { safeUserSelect } from '../common/types';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateMeDto } from './dto/update-me.dto';

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService) {}

  async me(id: number) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: safeUserSelect,
    });
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  async updateMe(id: number, dto: UpdateMeDto) {
    await this.prisma.user.update({
      where: { id },
      data: { name: dto.name?.trim(), phone: dto.phone?.trim() || undefined, locale: dto.locale },
    });
    return this.me(id);
  }
}
