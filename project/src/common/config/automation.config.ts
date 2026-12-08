import { Role } from '../enums';

const int = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
};

/** How long an automation run may own a request before it is handed to another run (minutes). */
export const LEASE_MINUTES = () => int('AUTOMATION_LEASE_MINUTES', 15);
/** Claims allowed in one stage before the request is marked failed (a crashing workflow cannot loop forever). */
export const MAX_ATTEMPTS = () => int('AUTOMATION_MAX_ATTEMPTS', 5);
/** How many times a reviewer may ask for the script, and separately the media, to be regenerated. */
export const MAX_REGENERATIONS = () => int('MAX_REGENERATIONS', 3);
/** How many times a failed request may be retried from the dashboard before it must be cancelled. */
export const MAX_RETRIES = () => int('MAX_RETRIES', 3);

/** Accounts that review scripts and media (narrators have the same review rights as editors and admins). */
export const REVIEWER_ROLES = [Role.EDITOR, Role.ADMIN, Role.NARRATOR] as const;
