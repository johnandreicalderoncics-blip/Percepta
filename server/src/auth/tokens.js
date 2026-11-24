import { createHash, randomInt, timingSafeEqual } from 'node:crypto';

export const hashToken = (token) => createHash('sha256').update(token).digest('hex');

export const generateOtp = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

export const safeEqual = (a, b) => {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
};
