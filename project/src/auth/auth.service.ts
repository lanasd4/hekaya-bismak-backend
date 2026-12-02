import { ConflictException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { BCRYPT_ROUNDS } from '../common/config/jwt.config';
import { ClientMeta } from '../common/decorators/client-meta.decorator';
import { AuthUser, safeUserSelect } from '../common/types';
import { PrismaService } from '../prisma/prisma.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { SessionsService } from './sessions.service';

// Compared against when the email does not exist, so response time does not reveal which emails are registered
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private sessions: SessionsService,
  ) {}

  async register(dto: RegisterDto, meta: ClientMeta) {
    const email = dto.email.toLowerCase().trim();
    const exists = await this.prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (exists) throw new ConflictException('Email is already registered');

    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS()); // never stored in clear text
    try {
      const user = await this.prisma.user.create({
        data: { email, passwordHash, name: dto.name.trim(), role: dto.role, locale: dto.locale ?? 'ar' },
        select: safeUserSelect,
      });
      return { user, ...(await this.sessions.start(user, meta, dto.deviceName)) };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Email is already registered');
      }
      throw e;
    }
  }

  async login(dto: LoginDto, meta: ClientMeta) {
    const record = await this.prisma.user.findUnique({ where: { email: dto.email.toLowerCase().trim() } });

    const valid = await bcrypt.compare(dto.password, record?.passwordHash ?? DUMMY_HASH);
    if (!record || !valid) throw new UnauthorizedException('Invalid email or password');
    if (record.isBanned) throw new ForbiddenException('Your account has been banned');

    const user = { id: record.id, email: record.email, name: record.name, role: record.role, phone: record.phone, locale: record.locale, isBanned: record.isBanned, createdAt: record.createdAt };
    return { user, ...(await this.sessions.start(user, meta, dto.deviceName)) };
  }

  refresh(refreshToken: string, meta: ClientMeta) {
    return this.sessions.refresh(refreshToken, meta);
  }

  async logout(user: AuthUser) {
    await this.prisma.session.updateMany({
      where: { id: user.sessionId, userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { message: 'Logged out' };
  }

  async logoutAll(user: AuthUser) {
    const count = await this.sessions.revokeAll(user.id);
    return { message: 'Logged out from all devices', sessions: count };
  }
}
