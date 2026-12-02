export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is not set. Copy .env.example to .env and set it.');
  }
  return secret;
}

export const ACCESS_TOKEN_TTL_SECONDS = () => Number(process.env.ACCESS_TOKEN_TTL_SECONDS ?? 900);
export const REFRESH_TOKEN_TTL_DAYS = () => Number(process.env.REFRESH_TOKEN_TTL_DAYS ?? 7);
export const BCRYPT_ROUNDS = () => Number(process.env.BCRYPT_ROUNDS ?? 10);
