import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { getJwtSecret } from '../config/jwt.config';

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

/** 256-bit random opaque token (URL-safe). */
export const randomToken = () => randomBytes(32).toString('base64url');

// ---- Password-reset tokens: "<tokenId>.<HMAC(tokenId)>" ----
// The DB stores only the id. The signature can only be produced by someone who knows the server
// secret, so a leaked database cannot be used to reset anybody's password. The queue job also
// carries just the id (IDs only, like every other job in the project).
const resetSecret = () => process.env.RESET_TOKEN_SECRET ?? getJwtSecret();

const sign = (id: string) => createHmac('sha256', resetSecret()).update(`pwd-reset:${id}`).digest('hex');

export const buildResetToken = (id: string) => `${id}.${sign(id)}`;

/** Returns the token id when the signature is valid, otherwise null. Constant-time comparison. */
export function parseResetToken(token: string): string | null {
  const [id, sig, extra] = token.split('.');
  if (!id || !sig || extra !== undefined) return null;
  const expected = Buffer.from(sign(id));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return id;
}

/** 128-bit random token (22 URL-safe chars): short enough for a QR code, impossible to guess. */
export const shortToken = () => randomBytes(16).toString('base64url');

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L: easy to read aloud and type from a card

/** Gift card code like "HB-7KQ2-M9XA-4TDE" (3 groups x 4 chars, ~58 bits of randomness). */
export function giftCode(): string {
  const bytes = randomBytes(12);
  const chars = Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]);
  return `HB-${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8, 12).join('')}`;
}

const LINK_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // lower-case, no look-alike characters

/** Short public code for a story link: "k7m2qxp4" (8 chars, ~40 bits; the endpoint is rate-limited). */
export function linkCode(): string {
  return Array.from(randomBytes(8), (b) => LINK_ALPHABET[b % LINK_ALPHABET.length]).join('');
}
