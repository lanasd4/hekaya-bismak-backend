import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

/** Platform switches of the admin "Settings & privacy" screen. Every one of them changes behaviour. */
export interface SystemSettings {
  autoActivateQr: boolean; // false: the public link / QR of a new story starts disabled until an admin enables it
  allowStoryGifting: boolean; // false: gift orders are refused
  adminAlerts: boolean; // true: admins are notified of every new story request
  hideChildNames: boolean; // true: child names are masked in the admin tables
  childDataRetentionDays: number; // how long a deleted child profile is kept before it is erased
}

export const DEFAULT_SETTINGS: SystemSettings = {
  autoActivateQr: true,
  allowStoryGifting: true,
  adminAlerts: true,
  hideChildNames: true,
  childDataRetentionDays: 30,
};

@Injectable()
export class SettingsService {
  constructor(private prisma: PrismaService) {}

  async get(): Promise<SystemSettings> {
    const rows = await this.prisma.systemSetting.findMany();
    const stored = Object.fromEntries(rows.filter((r) => r.key in DEFAULT_SETTINGS).map((r) => [r.key, r.value]));
    return { ...DEFAULT_SETTINGS, ...stored } as SystemSettings;
  }

  async update(changes: Partial<SystemSettings>): Promise<SystemSettings> {
    const entries = Object.entries(changes).filter(([k, v]) => k in DEFAULT_SETTINGS && v !== undefined);
    await this.prisma.$transaction(
      entries.map(([key, value]) => this.prisma.systemSetting.upsert({ where: { key }, update: { value: value as never }, create: { key, value: value as never } })),
    );
    return this.get();
  }
}
