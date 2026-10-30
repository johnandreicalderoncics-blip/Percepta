import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

export const hashToken = (token) => createHash('sha256').update(token).digest('hex');

// 6-digit numeric OTP for email_verification / password_reset purposes.
export const generateOtp = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

// Constant-time comparison for hash values of expected equal length.
export const safeEqual = (a, b) => {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
};
