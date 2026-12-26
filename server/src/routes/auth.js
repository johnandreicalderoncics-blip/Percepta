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
const RESEND_COOLDOWN_SECONDS = 60;
const PENDING_REGISTRATION_TTL_HOURS = 24;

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

const removePendingRegistration = async (email) => {
  const { error } = await getDb()
    .from('pending_registration')
    .delete()
    .eq('email', email);
  if (error) {
    throw new ApiError(500, `Failed to remove pending registration: ${error.message}`);
  }
};

const clearExpiredPendingRegistrations = async () => {
  const { error } = await getDb()
    .from('pending_registration')
    .delete()
    .lt('expires_at', new Date().toISOString());
  if (error) {
    throw new ApiError(500, `Failed to clean up expired registrations: ${error.message}`);
  }
};

const enforceResendCooldown = (registration, res) => {
  const availableAt = registration.resend_available_at;
  const secondsRemaining = Math.ceil((Date.parse(availableAt) - Date.now()) / 1000);
  if (!Number.isFinite(secondsRemaining) || secondsRemaining <= 0) return;

  res.set('Retry-After', String(secondsRemaining));
  throw new ApiError(
    429,
    `Please wait ${secondsRemaining} seconds before requesting another code.`,
    { resendAvailableAt: availableAt }
  );
};

const deliverPendingRegistrationOtp = async (email, code, resendAvailableAt) => {
  const sent = await sendOtpEmail({
    to: email,
    code,
    purpose: 'email_verification',
    ttlMinutes: OTP_TTL_MINUTES,
  });
  const devCode = getConfig().devExposeOtp ? code : null;
  if (!sent && !devCode) {
    throw new ApiError(
      502,
      'Could not send a verification email. Check the address and try again.',
      { resendAvailableAt }
    );
  }
  return devCode;
};

const savePendingRegistration = async ({ name, email, password_hash, res }) => {
  const db = getDb();
  const { data: existing, error: lookupError } = await db
    .from('pending_registration')
    .select('email, resend_available_at')
    .eq('email', email)
    .limit(1);
  if (lookupError) {
    throw new ApiError(500, `Registration failed: ${lookupError.message}`);
  }
  if (existing?.[0]) enforceResendCooldown(existing[0], res);

  const code = generateOtp();
  const now = Date.now();
  const codeExpiresAt = new Date(now + OTP_TTL_MINUTES * 60_000).toISOString();
  const resendAvailableAt = new Date(now + RESEND_COOLDOWN_SECONDS * 1000).toISOString();
  const registrationExpiresAt = new Date(
    now + PENDING_REGISTRATION_TTL_HOURS * 60 * 60_000
  ).toISOString();
  const registration = {
    email,
    name,
    password_hash,
    token_hash: hashToken(code),
    attempts: 0,
    token_expires_at: codeExpiresAt,
    resend_available_at: resendAvailableAt,
    expires_at: registrationExpiresAt,
  };

  const writeResult = existing?.length
    ? await db.from('pending_registration').update(registration).eq('email', email)
    : await db.from('pending_registration').insert(registration);
  if (writeResult.error) {
    throw new ApiError(500, `Registration failed: ${writeResult.error.message}`);
  }

  let devCode;
  try {
    devCode = await deliverPendingRegistrationOtp(email, code, resendAvailableAt);
  } catch (error) {
    if (error instanceof ApiError && error.status === 502) {
      await removePendingRegistration(email);
    }
    throw error;
  }

  return { devCode, codeExpiresAt, resendAvailableAt, registrationExpiresAt };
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

    await clearExpiredPendingRegistrations();
    const { data: existing, error: existingError } = await getDb()
      .from('user_account')
      .select('user_id')
      .eq('email', email)
      .limit(1);
    if (existingError) throw new ApiError(500, `Registration failed: ${existingError.message}`);
    if (existing?.length) throw new ApiError(409, 'An account with this email already exists.');

    const password_hash = await hashPassword(password);
    const registration = await savePendingRegistration({ name, email, password_hash, res });
    res.status(201).json({ email, ...registration });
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

    const { data: pendingRegistrations, error: pendingError } = await getDb()
      .from('pending_registration')
      .select('email, name, password_hash, token_hash, attempts, token_expires_at, expires_at')
      .eq('email', email)
      .limit(1);
    if (pendingError) {
      throw new ApiError(500, `Verification failed: ${pendingError.message}`);
    }

    const pendingRegistration = pendingRegistrations?.[0];
    if (pendingRegistration) {
      const now = Date.now();
      if (new Date(pendingRegistration.expires_at).getTime() <= now) {
        await removePendingRegistration(email);
        throw new ApiError(400, 'This registration expired. Please register again.');
      }
      if (new Date(pendingRegistration.token_expires_at).getTime() <= now) {
        throw new ApiError(400, 'This code expired. Request a new one.');
      }
      if (pendingRegistration.attempts >= OTP_MAX_ATTEMPTS) {
        throw new ApiError(429, 'Too many attempts. Request a new code.');
      }

      if (!safeEqual(pendingRegistration.token_hash, hashToken(code))) {
        const { error: attemptError } = await getDb()
          .from('pending_registration')
          .update({ attempts: pendingRegistration.attempts + 1 })
          .eq('email', email);
        if (attemptError) {
          throw new ApiError(500, `Verification failed: ${attemptError.message}`);
        }
        throw new ApiError(400, 'Incorrect code.');
      }

      const { data: existing, error: existingError } = await getDb()
        .from('user_account')
        .select('user_id')
        .eq('email', email)
        .limit(1);
      if (existingError) {
        throw new ApiError(500, `Verification failed: ${existingError.message}`);
      }
      if (existing?.length) {
        await removePendingRegistration(email);
        throw new ApiError(409, 'An account with this email already exists.');
      }

      const { data: user, error: createError } = await getDb()
        .from('user_account')
        .insert({
          name: pendingRegistration.name,
          email,
          password_hash: pendingRegistration.password_hash,
          role: DEFAULT_ROLE,
          status: 'pending',
          consent_at: new Date().toISOString(),
        })
        .select(PUBLIC_USER_COLUMNS)
        .single();
      if (createError) {
        if (createError.code === '23505') {
          await removePendingRegistration(email);
          throw new ApiError(409, 'An account with this email already exists.');
        }
        throw new ApiError(500, `Failed to create account: ${createError.message}`);
      }

      try {
        await removePendingRegistration(email);
      } catch (error) {
        throw new ApiError(
          500,
          `Account created and awaiting administrator approval, but verification cleanup failed: ${error.message}`
        );
      }
      throw new ApiError(403, statusErrorMessage(user.status));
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
    await clearExpiredPendingRegistrations();
    const { data: pendingRegistrations, error: pendingError } = await getDb()
      .from('pending_registration')
      .select('email, expires_at, resend_available_at')
      .eq('email', email)
      .limit(1);
    if (pendingError) {
      throw new ApiError(500, `Resend failed: ${pendingError.message}`);
    }

    const pendingRegistration = pendingRegistrations?.[0];
    if (pendingRegistration) {
      enforceResendCooldown(pendingRegistration, res);
      const code = generateOtp();
      const now = Date.now();
      const codeExpiresAt = new Date(now + OTP_TTL_MINUTES * 60_000).toISOString();
      const resendAvailableAt = new Date(now + RESEND_COOLDOWN_SECONDS * 1000).toISOString();
      const { error: updateError } = await getDb()
        .from('pending_registration')
        .update({
          token_hash: hashToken(code),
          attempts: 0,
          token_expires_at: codeExpiresAt,
          resend_available_at: resendAvailableAt,
        })
        .eq('email', email);
      if (updateError) {
        throw new ApiError(500, `Resend failed: ${updateError.message}`);
      }

      const devCode = await deliverPendingRegistrationOtp(email, code, resendAvailableAt);
      return res.json({
        message: 'If an account exists for this email, a new code has been sent.',
        codeExpiresAt,
        resendAvailableAt,
        registrationExpiresAt: pendingRegistration.expires_at,
        ...(devCode ? { devCode } : {}),
      });
    }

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
