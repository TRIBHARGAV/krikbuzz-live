import bcrypt from 'bcryptjs';

const BCRYPT_SALT_ROUNDS = process.env.NODE_ENV === 'test' ? 8 : 12;

export async function hashPassword(plainPassword: string): Promise<string> {
  return bcrypt.hash(plainPassword, BCRYPT_SALT_ROUNDS);
}

export async function verifyPassword(
  plainPassword: string,
  passwordHash: string,
): Promise<boolean> {
  return bcrypt.compare(plainPassword, passwordHash);
}
