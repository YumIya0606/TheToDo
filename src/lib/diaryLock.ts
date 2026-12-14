/**
 * The diary lock's password, hashed rather than stored.
 *
 * The entry text is not encrypted (see docs/ideas.md — that needs a passphrase and a
 * migration), but the password itself was written into storage verbatim, in a field
 * named `passwordHash`. Backups export the diary, so the password travelled with the
 * file, in the clear, ready to be reused on the student's email.
 *
 * PBKDF2-SHA256 with a per-entry salt makes the stored value useless as a password and
 * expensive to attack. It is available in the WebView without a dependency.
 *
 * A stored value that is not prefixed with `pbkdf2$` was written by the old code; it is
 * compared directly so old entries still open, and replaced on the next save.
 */
const ITERATIONS = 150_000;
const PREFIX = 'pbkdf2$';

const toB64 = (bytes: ArrayBuffer | Uint8Array): string => {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const b of view) s += String.fromCharCode(b);
  return btoa(s);
};

const fromB64 = (text: string): Uint8Array => {
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
};

async function derive(password: string, salt: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations: ITERATIONS, hash: 'SHA-256' },
    key,
    256
  );
  return toB64(bits);
}

/** The value to store for a new or changed password. */
export async function hashDiaryPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `${PREFIX}${ITERATIONS}$${toB64(salt)}$${await derive(password, salt)}`;
}

/** True when `password` opens `stored`. Accepts a legacy plain-text value. */
export async function verifyDiaryPassword(stored: string | undefined, password: string): Promise<boolean> {
  if (!stored) return false;
  if (!stored.startsWith(PREFIX)) {
    // Written before the hashing existed. Compared once, and upgraded on next save.
    return stored === password;
  }
  const [, iterations, saltB64, hash] = stored.split('$');
  if (Number(iterations) !== ITERATIONS || !saltB64 || !hash) return false;
  return (await derive(password, fromB64(saltB64))) === hash;
}

/** Whether a stored value predates hashing and should be replaced. */
export function isLegacyDiaryHash(stored: string | undefined): boolean {
  return Boolean(stored) && !stored!.startsWith(PREFIX);
}
