import bcrypt from 'bcryptjs';
import { bcryptRounds } from '../env.js';

export const hashPassword = (plain) => bcrypt.hash(plain, bcryptRounds);

export const verifyPassword = (plain, hash) => bcrypt.compare(plain, hash);
