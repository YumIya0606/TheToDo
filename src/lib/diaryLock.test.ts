import { describe, expect, it } from 'vitest';
import { hashDiaryPassword, verifyDiaryPassword, isLegacyDiaryHash } from './diaryLock';

describe('the diary lock', () => {
  it('never stores the password itself', async () => {
    const stored = await hashDiaryPassword('probe-pass');
    expect(stored).not.toContain('probe-pass');
    expect(stored.startsWith('pbkdf2$')).toBe(true);
  });

  it('accepts the right password and refuses the wrong one', async () => {
    const stored = await hashDiaryPassword('correct horse');
    expect(await verifyDiaryPassword(stored, 'correct horse')).toBe(true);
    expect(await verifyDiaryPassword(stored, 'correct horsE')).toBe(false);
    expect(await verifyDiaryPassword(stored, '')).toBe(false);
  });

  it('salts, so the same password hashes differently twice', async () => {
    const a = await hashDiaryPassword('same');
    const b = await hashDiaryPassword('same');
    expect(a).not.toBe(b);
    expect(await verifyDiaryPassword(a, 'same')).toBe(true);
    expect(await verifyDiaryPassword(b, 'same')).toBe(true);
  });

  it('still opens an entry written before the hashing existed', async () => {
    // The bug this replaces: the field named passwordHash held the password.
    expect(isLegacyDiaryHash('probe-pass')).toBe(true);
    expect(await verifyDiaryPassword('probe-pass', 'probe-pass')).toBe(true);
    expect(await verifyDiaryPassword('probe-pass', 'nope')).toBe(false);
  });

  it('treats a missing or empty password as locked', async () => {
    expect(await verifyDiaryPassword(undefined, 'anything')).toBe(false);
    expect(await verifyDiaryPassword('', 'anything')).toBe(false);
  });
});
