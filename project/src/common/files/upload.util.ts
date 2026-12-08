import { BadRequestException } from '@nestjs/common';
import { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import { randomUUID } from 'crypto';
import { closeSync, mkdirSync, openSync, readSync } from 'fs';
import { promises as fs } from 'fs';
import { diskStorage } from 'multer';
import { extname, join, resolve } from 'path';

interface UploadConfig {
  dir: string;
  maxSize: number;
  maxFiles?: number;
  mimeRegex: RegExp;
  extensions: string[];
  errorMessage: string;
}

function createUploadOptions(cfg: UploadConfig): MulterOptions {
  return {
    storage: diskStorage({
      destination: `./uploads/${cfg.dir}`,
      // Random name: never trust originalname (collisions / path traversal)
      filename: (_req, file, cb) => cb(null, randomUUID() + extname(file.originalname).toLowerCase()),
    }),
    limits: { fileSize: cfg.maxSize, files: cfg.maxFiles ?? 1 },
    fileFilter: (_req, file, cb) => {
      const ext = extname(file.originalname).toLowerCase();
      if (!cfg.mimeRegex.test(file.mimetype) || !cfg.extensions.includes(ext)) {
        return cb(new BadRequestException(cfg.errorMessage), false);
      }
      cb(null, true);
    },
  };
}

const MB = 1024 * 1024;
const IMAGE_MIME = /^image\/(jpeg|png|webp)$/;
// Browsers report audio types inconsistently (audio/mpeg, audio/mp4, audio/x-m4a, audio/wav, audio/x-wav ...)
const AUDIO_MIME = /^audio\/(mpeg|mp3|mp4|x-m4a|m4a|aac|wav|x-wav|wave)$/;
const IMAGE_EXT = ['.jpg', '.jpeg', '.png', '.webp'];
const AUDIO_EXT = ['.mp3', '.m4a', '.wav'];

// Finished story audio: ./uploads/audio (private), mp3 / m4a / wav, max 60MB
export const audioUpload = createUploadOptions({
  dir: 'audio',
  maxSize: 60 * MB,
  mimeRegex: AUDIO_MIME,
  extensions: AUDIO_EXT,
  errorMessage: 'Audio must be mp3, m4a or wav (max 60MB)',
});

// Story cover illustration: ./uploads/covers (private, served with the story), image only, max 3MB
export const coverUpload = createUploadOptions({
  dir: 'covers',
  maxSize: 3 * MB,
  mimeRegex: IMAGE_MIME,
  extensions: IMAGE_EXT,
  errorMessage: 'Cover must be a jpg, png or webp image (max 3MB)',
});

// Narrator voice sample: ./uploads/samples (PUBLIC so parents can listen before choosing), max 5MB
export const sampleUpload = createUploadOptions({
  dir: 'samples',
  maxSize: 5 * MB,
  mimeRegex: AUDIO_MIME,
  extensions: AUDIO_EXT,
  errorMessage: 'Voice sample must be mp3, m4a or wav (max 5MB)',
});

// Background music: ./uploads/music (PUBLIC preview), max 8MB
export const musicUpload = createUploadOptions({
  dir: 'music',
  maxSize: 8 * MB,
  mimeRegex: AUDIO_MIME,
  extensions: AUDIO_EXT,
  errorMessage: 'Music must be mp3, m4a or wav (max 8MB)',
});

// Public pictures (theme cards, art-style previews): ./uploads/showcase, image only, max 3MB
export const showcaseImageUpload = createUploadOptions({
  dir: 'showcase',
  maxSize: 3 * MB,
  mimeRegex: IMAGE_MIME,
  extensions: IMAGE_EXT,
  errorMessage: 'Image must be jpg, png or webp (max 3MB)',
});

// Landing-page sample story = one audio + one cover, both PUBLIC (made-up demo story, never a child's story)
export const showcaseUpload = createUploadOptions({
  dir: 'showcase',
  maxSize: 10 * MB,
  maxFiles: 2,
  mimeRegex: /^(image\/(jpeg|png|webp)|audio\/(mpeg|mp3|mp4|x-m4a|m4a|aac|wav|x-wav|wave))$/,
  extensions: [...IMAGE_EXT, ...AUDIO_EXT],
  errorMessage: 'Upload an mp3/m4a/wav audio and/or a jpg/png/webp cover (max 10MB each)',
});

// Generated media (audio + cover in ONE request, from the automation): each file goes to its private folder
export const mediaUpload: MulterOptions = {
  storage: diskStorage({
    destination: (_req, file, cb) => {
      const dir = file.fieldname === 'cover' ? './uploads/covers' : './uploads/audio';
      mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (_req, file, cb) => cb(null, randomUUID() + extname(file.originalname).toLowerCase()),
  }),
  limits: { fileSize: 60 * MB, files: 2 },
  fileFilter: (_req, file, cb) => {
    const ext = extname(file.originalname).toLowerCase();
    const isCover = file.fieldname === 'cover';
    const okType = isCover ? IMAGE_MIME.test(file.mimetype) && IMAGE_EXT.includes(ext) : AUDIO_MIME.test(file.mimetype) && AUDIO_EXT.includes(ext);
    if (file.fieldname !== 'audio' && !isCover) return cb(new BadRequestException('Unexpected file field: use "audio" and "cover"'), false);
    if (!okType) return cb(new BadRequestException(isCover ? 'Cover must be a jpg, png or webp image' : 'Audio must be mp3, m4a or wav (max 60MB)'), false);
    cb(null, true);
  },
};

// Account picture: ./uploads/avatars (private), image only, max 2MB
export const avatarUpload = createUploadOptions({
  dir: 'avatars',
  maxSize: 2 * MB,
  mimeRegex: IMAGE_MIME,
  extensions: IMAGE_EXT,
  errorMessage: 'Picture must be jpg, png or webp (max 2MB)',
});

// ---------------------------------------------------------------------------
// Magic-byte verification: the extension and mimetype come from the client and can be faked.
// After multer stored the file we read its first bytes and make sure it really is that format.
// ---------------------------------------------------------------------------
const SIGNATURES: Record<string, (b: Buffer) => boolean> = {
  '.jpg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  '.jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  '.png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  '.webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  // MP3: "ID3" tag, or an MPEG frame sync (0xFF 0xE0+)
  '.mp3': (b) => b.subarray(0, 3).toString('latin1') === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0),
  // M4A/MP4: "ftyp" box at offset 4
  '.m4a': (b) => b.subarray(4, 8).toString('latin1') === 'ftyp',
  '.wav': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WAVE',
};

function readHead(path: string): Buffer {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(12);
    readSync(fd, buf, 0, 12, 0);
    return buf;
  } finally {
    closeSync(fd);
  }
}

/** Throws (and deletes all given files from disk) if any file's content does not match its extension. */
export async function verifyUploads(files: Express.Multer.File[]): Promise<void> {
  for (const f of files) {
    const check = SIGNATURES[extname(f.originalname).toLowerCase()];
    let ok = false;
    try {
      ok = !!check && check(readHead(f.path));
    } catch {
      ok = false;
    }
    if (!ok) {
      await deleteUploaded(files);
      throw new BadRequestException(`File "${f.originalname}" content does not match its type`);
    }
  }
}

export async function deleteUploaded(files?: Express.Multer.File[]): Promise<void> {
  await Promise.all((files ?? []).map((f) => fs.unlink(f.path).catch(() => undefined)));
}

/** Converts a stored URL path (/uploads/x/y.mp3) to an absolute disk path, safely. */
export function toDiskPath(urlPath: string): string | null {
  const root = resolve(process.cwd(), 'uploads');
  const full = resolve(join(process.cwd(), urlPath.replace(/^[/\\]+/, '')));
  return full.startsWith(root) ? full : null;
}

/** Deletes a stored file; silently ignores missing files. */
export async function deleteStoredFile(urlPath?: string | null): Promise<void> {
  if (!urlPath) return;
  const full = toDiskPath(urlPath);
  if (!full) return;
  try {
    await fs.unlink(full);
  } catch {
    /* file already gone */
  }
}
