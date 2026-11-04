// Shared HTTP helpers: typed errors, async wrapper, the safe user field
// mapping, and request validation used across routes.

// The database only accepts these role values (CHECK constraint).
export const USER_ROLES = ['admin', 'user'];
export const DEFAULT_ROLE = 'user';
export const DEFAULT_STATUS = 'active';
export const VALID_STATUSES = ['pending', 'active', 'disabled', 'rejected'];

export class ApiError extends Error {
  constructor(status, message, details = undefined) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

// Wraps async route handlers so rejected promises reach the error handler.
export const asyncHandler = (handler) => (req, res, next) =>
  Promise.resolve(handler(req, res, next)).catch(next);

// The only shape of user data ever returned to the client — password_hash
// and token_hash can never leak through it.
export const safeUser = (row) =>
  row
    ? {
        user_id: row.user_id,
        name: row.name,
        email: row.email,
        role: row.role,
        status: row.status,
        consent_at: row.consent_at,
      }
    : null;

export const validateEmail = (value) => {
  const email = String(value ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new ApiError(400, 'Enter a valid email address.');
  }
  return email;
};

export const validateName = (value) => {
  const name = String(value ?? '').trim();
  if (!name || name.length > 100) {
    throw new ApiError(400, 'Name is required (max 100 characters).');
  }
  return name;
};

export const validatePassword = (value) => {
  const password = String(value ?? '');
  if (
    password.length < 8 ||
    !/[a-z]/.test(password) ||
    !/[A-Z]/.test(password) ||
    !/\d/.test(password)
  ) {
    throw new ApiError(
      400,
      'Password must be at least 8 characters and include an uppercase letter, a lowercase letter, and a digit.'
    );
  }
  return password;
};

export const validateStatus = (value) => {
  const status = String(value ?? '').trim().toLowerCase();
  if (!VALID_STATUSES.includes(status)) {
    throw new ApiError(400, 'Invalid status.');
  }
  return status;
};

export const statusErrorMessage = (status) =>
  status === 'pending'
    ? 'Your account is pending administrator approval'
    : `Account is ${status}. Contact an administrator.`;

export const validateFilename = (value) => {
  const filename = String(value ?? '').trim();
  if (!filename || filename.length > 255 || /[\\/]/.test(filename)) {
    throw new ApiError(400, 'A plain filename (no path separators) is required.');
  }
  return filename;
};

export const optionalText = (value, maxLength, label) => {
  const text = String(value ?? '').trim();
  if (!text) return null;
  if (text.length > maxLength) {
    throw new ApiError(400, `${label} must be ${maxLength} characters or fewer.`);
  }
  return text;
};

export const isUuid = (value) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value ?? ''));
