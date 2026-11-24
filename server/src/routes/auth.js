import { Router } from 'express';
import { getDb } from '../db.js';
import { sendOtpEmail } from '../mailer.js';
import { deleteOwnedVideo } from './videos.js';
import { getConfig } from '../env.js';
import {
  ApiError,
  DEFAULT_ROLE,
  asyncHandler,
  safeUser,
  validateEmail,
  validateName,
  validatePassword,
  statusErrorMessage,
} from '../http.js';
import { hashPassword, verifyPassword } from '../auth/passwords.js';
import { generateOtp, hashToken, safeEqual } from '../auth/tokens.js';
import { destroySession, issueSession } from '../auth/sessions.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();

const PUBLIC_USER_COLUMNS = 'user_id, name, email, role, status, consent_at';

const OTP_TTL_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 5;

const issueOtp = async (userId, purpose, email) => {
  const code = generateOtp();
  const { error } = await getDb()
    .from('auth_token')
    .insert({
      user_id: userId,
      purpose,
      token_hash: hashToken(code),
      expires_at: new Date(Date.now() + OTP_TTL_MINUTES * 60_000).toISOString(),
    });
  if (error) {
    throw new ApiError(500, `Failed to create ${purpose} token: ${error.message}`);
  }
  if (email) await sendOtpEmail({ to: email, code, purpose, ttlMinutes: OTP_TTL_MINUTES });
  return code;
};

router.post(
  '/register',
  asyncHandler(async (req, res) => {
    const name = validateName(req.body?.name);
    const email = validateEmail(req.body?.email);
    const password = validatePassword(req.body?.password);

    if (req.body?.consent !== true) {
      throw new ApiError(400, 'Please read and accept the privacy notice to create an account.');
    }

    const { data: existing, error: existingError } = await getDb()
      .from('user_account')
      .select('user_id')
      .eq('email', email)
      .limit(1);
    if (existingError) throw new ApiError(500, `Registration failed: ${existingError.message}`);
    if (existing?.length) throw new ApiError(409, 'An account with this email already exists.');

    const password_hash = await hashPassword(password);
    const { data: user, error } = await getDb()
      .from('user_account')
      .insert({ name, email, password_hash, role: DEFAULT_ROLE, status: 'pending', consent_at: new Date().toISOString() })
      .select(PUBLIC_USER_COLUMNS)
      .single();
    if (error) throw new ApiError(500, `Failed to create account: ${error.message}`);

    const devCode = await issueOtp(user.user_id, 'email_verification', email);
    res.status(201).json({ user: safeUser(user), ...(getConfig().devExposeOtp ? { devCode } : {}) });
  })
);

router.post(
  '/verify',
  asyncHandler(async (req, res) => {
    const email = validateEmail(req.body?.email);
    const code = String(req.body?.token ?? '').trim();
    if (!/^\d{6}$/.test(code)) {
      throw new ApiError(400, 'Enter the 6-digit verification code.');
    }

    const { data: users, error: userError } = await getDb()
      .from('user_account')
      .select(PUBLIC_USER_COLUMNS)
      .eq('email', email)
      .limit(1);
    if (userError) throw new ApiError(500, `Verification failed: ${userError.message}`);
    if (!users?.length) throw new ApiError(400, 'Invalid email or code.');
    const account = users[0];

    const { data: tokens, error } = await getDb()
      .from('auth_token')
      .select('token_id, token_hash, expires_at, attempts')
      .eq('user_id', account.user_id)
      .eq('purpose', 'email_verification')
      .is('used_at', null)
      .gte('expires_at', new Date().toISOString())
      .order('expires_at', { ascending: false })
      .limit(1);
    if (error) throw new ApiError(500, `Verification failed: ${error.message}`);

    const otp = tokens?.[0];
    if (!otp) throw new ApiError(400, 'This code is invalid or expired. Request a new one.');
    if (otp.attempts >= OTP_MAX_ATTEMPTS) {
      throw new ApiError(429, 'Too many attempts. Request a new code.');
    }

    if (!safeEqual(otp.token_hash, hashToken(code))) {
      await getDb()
        .from('auth_token')
        .update({ attempts: otp.attempts + 1 })
        .eq('token_id', otp.token_id);
      throw new ApiError(400, 'Incorrect code.');
    }

    await getDb().from('auth_token').update({ used_at: new Date().toISOString() }).eq('token_id', otp.token_id);
    if (account.status !== 'active') {
      throw new ApiError(403, statusErrorMessage(account.status));
    }
    await issueSession(res, account.user_id);
    res.json({ user: account });
  })
);

router.post(
  '/login',
  asyncHandler(async (req, res) => {
    const email = validateEmail(req.body?.email);
    const password = String(req.body?.password ?? '');

    const { data: rows, error } = await getDb()
      .from('user_account')
      .select(`user_id, name, email, password_hash, role, status, consent_at`)
      .eq('email', email)
      .limit(1);
    if (error) throw new ApiError(500, `Login failed: ${error.message}`);

    const account = rows?.[0];
    const passwordOk = account ? await verifyPassword(password, account.password_hash) : false;
    if (!passwordOk) throw new ApiError(401, 'Incorrect email or password.');
    if (account.status !== 'active') {
      throw new ApiError(403, statusErrorMessage(account.status));
    }

    await issueSession(res, account.user_id);
    res.json({ user: safeUser(account) });
  })
);

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

router.post(
  '/logout',
  asyncHandler(async (req, res) => {
    await destroySession(req, res);
    res.json({ ok: true });
  })
);

router.post(
  '/reset-request',
  asyncHandler(async (req, res) => {
    const email = validateEmail(req.body?.email);
    const { data: users, error } = await getDb()
      .from('user_account')
      .select('user_id')
      .eq('email', email)
      .limit(1);
    if (error) throw new ApiError(500, `Reset request failed: ${error.message}`);

    let devCode;
    const account = users?.[0];
    if (account) {
      devCode = await issueOtp(account.user_id, 'password_reset', email);
    }
    res.json({
      message: 'If an account exists for this email, a reset code has been issued.',
      ...(getConfig().devExposeOtp && devCode ? { devCode } : {}),
    });
  })
);

router.delete(
  '/account',
  requireAuth,
  asyncHandler(async (req, res) => {
    if (req.user.role === 'admin') {
      throw new ApiError(400, 'Administrators cannot delete their own account. Ask another admin.');
    }
    const db = getDb();
    const userId = req.user.user_id;
    const { data: videos, error: listError } = await db.from('video').select('video_id').eq('user_id', userId);
    if (listError) throw new ApiError(500, `Failed to list videos: ${listError.message}`);
    for (const video of videos) {
      const err = await deleteOwnedVideo(db, video.video_id, userId);
      if (err) throw new ApiError(500, `Could not delete your analyses: ${err.message}`);
    }
    const { error: tokenError } = await db.from('auth_token').delete().eq('user_id', userId);
    if (tokenError) throw new ApiError(500, `Failed to remove tokens: ${tokenError.message}`);
    const { error } = await db.from('user_account').delete().eq('user_id', userId);
    if (error) throw new ApiError(500, `Failed to delete account: ${error.message}`);
    destroySession(req, res);
    res.json({ deleted: true });
  })
);

router.post(
  '/resend-verification',
  asyncHandler(async (req, res) => {
    const email = validateEmail(req.body?.email);
    const { data: users, error } = await getDb()
      .from('user_account')
      .select('user_id')
      .eq('email', email)
      .limit(1);
    if (error) throw new ApiError(500, `Resend failed: ${error.message}`);

    let devCode;
    const account = users?.[0];
    if (account) {
      await getDb()
        .from('auth_token')
        .update({ used_at: new Date().toISOString() })
        .eq('user_id', account.user_id)
        .eq('purpose', 'email_verification')
        .is('used_at', null);
      devCode = await issueOtp(account.user_id, 'email_verification', email);
    }
    res.json({
      message: 'If an account exists for this email, a new code has been sent.',
      ...(getConfig().devExposeOtp && devCode ? { devCode } : {}),
    });
  })
);

export default router;
