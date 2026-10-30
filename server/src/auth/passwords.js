import bcrypt from 'bcryptjs';
import { bcryptRounds } from '../env.js';

// Passwords are hashed server-side with bcrypt and compared with a constant
//-time check inside bcryptjs. password_hash never leaves this module's caller
// except to be written to user_account.
export const hashPassword = (plain) => bcrypt.hash(plain, bcryptRounds);

export const verifyPassword = (plain, hash) => bcrypt.compare(plain, hash);
