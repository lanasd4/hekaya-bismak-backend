import { NotFoundException } from '@nestjs/common';
import { existsSync } from 'fs';
import { Response } from 'express';
import { basename } from 'path';
import { toDiskPath } from './upload.util';

/**
 * Sends a PRIVATE stored file (audio, cover). `res.sendFile` implements HTTP Range requests, which audio players
 * need for seeking, so the child can jump around in a story. Never cached by shared caches (private).
 */
export function sendPrivateFile(res: Response, urlPath: string, downloadName?: string): void {
  const diskPath = toDiskPath(urlPath);
  if (!diskPath || !existsSync(diskPath)) throw new NotFoundException('File not found');
  res.setHeader('Cache-Control', 'private, max-age=0, must-revalidate');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (downloadName) res.setHeader('Content-Disposition', `inline; filename="${basename(downloadName).replace(/[^\w.\-]/g, '_')}"`);
  res.sendFile(diskPath);
}
