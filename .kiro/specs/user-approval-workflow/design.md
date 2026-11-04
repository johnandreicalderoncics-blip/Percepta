# Design Document: User Approval Workflow

## Overview

The user approval workflow introduces an administrator-gated registration system for Percepta. When users register, their accounts are created with `status='pending'` and cannot authenticate until an administrator explicitly approves them by setting `status='active'`. This prevents unauthorized access while maintaining seamless operation for existing users and administrators.

The design preserves the existing session-cookie authentication architecture, extends the admin panel with approval controls, and adds clear user feedback at registration and login. All changes are backward-compatible: existing active users continue working without interruption, and the database migration is safe and reversible.

### Key Design Decisions

1. **Status as a database column**: The account status is stored directly in the `user_account` table as a CHECK-constrained column with four values: `pending`, `active`, `disabled`, `rejected`. This ensures database-level validation and simplifies queries.

2. **Status enforcement in session resolution**: Rather than adding status checks to every endpoint, status enforcement happens once in `resolveSession()`, which already validates every authenticated request. This centralizes the logic and ensures consistency.

3. **Separate post-registration screen**: Pending users are directed to a dedicated `/approval-pending` screen instead of the dashboard, with clear messaging explaining the approval requirement. This avoids confusion and reduces support requests.

4. **Idempotent approval/rejection**: The PATCH endpoint for status updates succeeds idempotently when the target status matches the current status (e.g., approving an already-active user returns success). This simplifies retry logic and prevents spurious errors.

5. **Self-protection in admin operations**: The backend prevents administrators from disabling or deleting their own accounts by comparing `req.user.user_id` with the target `userId` in PATCH and DELETE handlers.

## Architecture

### System Context

```
┌─────────────────────────────────────────────────────────────────────┐
│                          Percepta System                            │
│                                                                     │
│  ┌─────────────────┐      ┌──────────────────────────────────┐   │
│  │  React Frontend │◄─────┤  Express.js Backend + Supabase  │   │
│  │                 │      │                                  │   │
│  │  - Registration │      │  - Session validation (cookies)  │   │
│  │  - Login        │      │  - User account CRUD             │   │
│  │  - Admin Panel  │      │  - Admin authorization           │   │
│  │  - Status badges│      │  - Status enforcement            │   │
│  └─────────────────┘      └──────────────────────────────────┘   │
│                                                                     │
└─────────────────────────────────────────────────────────────────────┘
```

### Component Interaction Flow

#### Registration Flow (New User)

```
User Registration Request
        │
        ▼
POST /api/auth/register
        │
        ├─► Validate input (name, email, password)
        ├─► Check for existing email
        ├─► Hash password
        └─► INSERT user_account (status='pending', role='user')
        │
        ├─► Issue email_verification OTP
        └─► Return user object with status='pending'
        │
        ▼
Frontend navigates to /approval-pending
        │
        └─► Display: "Your account is pending administrator approval"
```

#### Login Flow (Pending User)

```
User Login Request
        │
        ▼
POST /api/auth/login
        │
        ├─► Validate credentials
        ├─► Verify password
        └─► Check status
            │
            ├─► status='active' → Issue session cookie → Success
            │
            ├─► status='pending' → 403 "Your account is pending administrator approval"
            │
            ├─► status='disabled' → 403 "Account is disabled. Contact an administrator."
            │
            └─► status='rejected' → 403 "Account is rejected. Contact an administrator."
```

#### Approval Flow (Admin Action)

```
Admin clicks "Approve" on pending user
        │
        ▼
PATCH /api/admin/users/:userId {status: 'active'}
        │
        ├─► requireAuth middleware → resolve session
        ├─► requireAdmin middleware → check role='admin'
        ├─► Validate userId (UUID format)
        ├─► Validate status value (pending|active|disabled|rejected)
        └─► UPDATE user_account SET status='active' WHERE user_id=:userId
            │
            └─► Return updated user object
        │
        ▼
Frontend displays success message and refreshes user list
        │
        └─► User can now log in successfully
```

#### Session Validation with Status Check

```
Any protected request (e.g., GET /api/auth/me, GET /api/evaluations)
        │
        ▼
requireAuth middleware
        │
        └─► resolveSession(req)
            │
            ├─► Extract signed cookie
            ├─► Decode and verify payload
            ├─► Check expiry
            ├─► SELECT * FROM user_account WHERE user_id=:userId
            │   
            └─► Check status
                │
                ├─► status='active' → Continue (populate req.user)
                │
                └─► status='pending'|'disabled'|'rejected' 
                    → 403 "Account is {status}. Contact an administrator."
```

## Components and Interfaces

### Database Schema Changes

#### Current `user_account` Table

```sql
CREATE TABLE user_account (
  user_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  consent_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
```

#### Modified `user_account` Table (with status column)

```sql
CREATE TABLE user_account (
  user_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('pending', 'active', 'disabled', 'rejected')),
  consent_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
```

**Migration Strategy:**

1. **Add column with default**: `ALTER TABLE user_account ADD COLUMN status TEXT NOT NULL DEFAULT 'active';`
2. **Add constraint**: `ALTER TABLE user_account ADD CONSTRAINT user_account_status_check CHECK (status IN ('pending', 'active', 'disabled', 'rejected'));`
3. **Verify existing rows**: `SELECT COUNT(*) FROM user_account WHERE status = 'active';` (should match total row count)
4. **Update default for new rows**: The default remains `'active'` for admin-created users via POST /api/admin/users
5. **Registration override**: POST /api/auth/register explicitly sets `status='pending'` in the INSERT statement

**Rollback Strategy:**

```sql
-- Remove constraint
ALTER TABLE user_account DROP CONSTRAINT user_account_status_check;

-- Remove column
ALTER TABLE user_account DROP COLUMN status;
```

### Backend API Changes

#### Modified Endpoints

##### POST /api/auth/register

**Current Behavior:** Creates user account with role='user', returns user object

**New Behavior:** Creates user account with `status='pending'` and `role='user'`

```javascript
// In routes/auth.js
router.post('/register', asyncHandler(async (req, res) => {
  const name = validateName(req.body?.name);
  const email = validateEmail(req.body?.email);
  const password = validatePassword(req.body?.password);

  // Check for existing account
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
    .insert({ 
      name, 
      email, 
      password_hash, 
      role: DEFAULT_ROLE,
      status: 'pending',  // NEW: Set pending status for new registrations
      consent_at: new Date().toISOString() 
    })
    .select(PUBLIC_USER_COLUMNS)
    .single();
  if (error) throw new ApiError(500, `Failed to create account: ${error.message}`);

  const devCode = await issueOtp(user.user_id, 'email_verification');
  res.status(201).json({ user: safeUser(user), ...(getConfig().devExposeOtp ? { devCode } : {}) });
}));
```

**Response Example:**

```json
{
  "user": {
    "user_id": "550e8400-e29b-41d4-a716-446655440000",
    "name": "Jane Doe",
    "email": "jane@example.com",
    "role": "user",
    "status": "pending",
    "consent_at": "2024-01-15T10:30:00.000Z"
  },
  "devCode": "123456"
}
```

##### POST /api/auth/login

**Current Behavior:** Validates credentials, checks password, issues session cookie

**New Behavior:** Additionally checks status before issuing session

```javascript
// In routes/auth.js
router.post('/login', asyncHandler(async (req, res) => {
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

  // NEW: Check status before issuing session
  if (account.status === 'pending') {
    throw new ApiError(403, 'Your account is pending administrator approval.');
  }
  if (account.status === 'disabled') {
    throw new ApiError(403, 'Account is disabled. Contact an administrator.');
  }
  if (account.status === 'rejected') {
    throw new ApiError(403, 'Account is rejected. Contact an administrator.');
  }
  if (account.status !== 'active') {
    throw new ApiError(403, `Account is ${account.status}. Contact an administrator.`);
  }

  await issueSession(res, account.user_id);
  res.json({ user: safeUser(account) });
}));
```

##### POST /api/auth/verify (OTP verification)

**Current Behavior:** Consumes email_verification OTP and issues session

**New Behavior:** Additionally checks status before issuing session

```javascript
// In routes/auth.js
router.post('/verify', asyncHandler(async (req, res) => {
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

  // Validate OTP (existing logic)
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
  if (!otp) throw new ApiError(400, 'This code is invalid or expired. Register or request a new one.');
  if (otp.attempts >= OTP_MAX_ATTEMPTS) {
    throw new ApiError(429, 'Too many attempts. Register again to receive a new code.');
  }

  if (!safeEqual(otp.token_hash, hashToken(code))) {
    await getDb()
      .from('auth_token')
      .update({ attempts: otp.attempts + 1 })
      .eq('token_id', otp.token_id);
    throw new ApiError(400, 'Incorrect code.');
  }

  // NEW: Check status before issuing session
  if (account.status === 'pending') {
    throw new ApiError(403, 'Your account is pending administrator approval.');
  }
  if (account.status === 'disabled') {
    throw new ApiError(403, 'Account is disabled. Contact an administrator.');
  }
  if (account.status === 'rejected') {
    throw new ApiError(403, 'Account is rejected. Contact an administrator.');
  }
  if (account.status !== 'active') {
    throw new ApiError(403, `Account is ${account.status}. Contact an administrator.`);
  }

  await getDb().from('auth_token').update({ used_at: new Date().toISOString() }).eq('token_id', otp.token_id);
  await issueSession(res, account.user_id);
  res.json({ user: account });
}));
```

##### Modified: resolveSession() in auth/sessions.js

**Current Behavior:** Validates cookie, checks expiry, queries user_account, checks status='active'

**New Behavior:** Enhanced status check with specific error messages

```javascript
// In auth/sessions.js
export const resolveSession = async (req) => {
  const value = req.signedCookies?.[SESSION_COOKIE];
  if (!value) {
    throw new ApiError(401, 'Not signed in.');
  }

  const payload = decodePayload(value);
  if (!payload || payload.exp <= Date.now()) {
    throw new ApiError(401, 'Session invalid or expired. Please sign in again.');
  }

  const { data: rows, error } = await getDb()
    .from('user_account')
    .select('user_id, name, email, role, status, consent_at')
    .eq('user_id', payload.user_id)
    .limit(1);
  if (error) {
    throw new ApiError(500, `Session lookup failed: ${error.message}`);
  }

  const user = rows?.[0];
  if (!user) {
    throw new ApiError(401, 'Session invalid or expired. Please sign in again.');
  }

  // NEW: Enhanced status check with specific messages
  if (user.status === 'pending') {
    throw new ApiError(403, 'Your account is pending administrator approval.');
  }
  if (user.status === 'disabled') {
    throw new ApiError(403, 'Account is disabled. Contact an administrator.');
  }
  if (user.status === 'rejected') {
    throw new ApiError(403, 'Account is rejected. Contact an administrator.');
  }
  if (user.status !== 'active') {
    throw new ApiError(403, `Account is ${user.status}. Contact an administrator.`);
  }

  return user;
};
```

##### PATCH /api/admin/users/:userId

**Current Behavior:** Updates name and role for a user

**New Behavior:** Additionally allows updating status field

```javascript
// In routes/admin.js
router.patch(
  '/users/:userId',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const userId = requireUuidParam(req.params.userId, 'user');

    // NEW: Self-protection check for status changes
    if (req.body?.status !== undefined && userId === req.user.user_id) {
      throw new ApiError(400, 'Cannot modify your own account status.');
    }

    const updates = {};
    if (req.body?.name !== undefined) updates.name = validateName(req.body.name);
    if (req.body?.role !== undefined) {
      if (!USER_ROLES.includes(req.body.role)) throw new ApiError(400, 'Invalid role.');
      updates.role = req.body.role;
    }

    // NEW: Status update validation
    if (req.body?.status !== undefined) {
      const status = String(req.body.status).trim();
      const validStatuses = ['pending', 'active', 'disabled', 'rejected'];
      if (!validStatuses.includes(status)) {
        throw new ApiError(400, `Invalid status. Must be one of: ${validStatuses.join(', ')}`);
      }
      updates.status = status;
    }

    if (Object.keys(updates).length === 0) {
      throw new ApiError(400, 'Provide at least one of: name, role, status.');
    }

    const { data: user, error } = await getDb()
      .from('user_account')
      .update(updates)
      .eq('user_id', userId)
      .select(ADMIN_USER_COLUMNS)
      .single();
    if (error) {
      throw new ApiError(error.code === 'PGRST116' ? 404 : 500, `Failed to update user: ${error.message}`);
    }
    res.json({ user });
  })
);
```

**Request Example (Approve):**

```json
PATCH /api/admin/users/550e8400-e29b-41d4-a716-446655440000
{
  "status": "active"
}
```

**Request Example (Reject):**

```json
PATCH /api/admin/users/550e8400-e29b-41d4-a716-446655440000
{
  "status": "rejected"
}
```

**Response Example:**

```json
{
  "user": {
    "user_id": "550e8400-e29b-41d4-a716-446655440000",
    "name": "Jane Doe",
    "email": "jane@example.com",
    "role": "user",
    "status": "active",
    "consent_at": "2024-01-15T10:30:00.000Z"
  }
}
```

##### DELETE /api/admin/users/:userId

**Current Behavior:** Deletes user account and auth_tokens

**New Behavior:** Adds self-protection check

```javascript
// In routes/admin.js
router.delete(
  '/users/:userId',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const userId = requireUuidParam(req.params.userId, 'user');
    const db = getDb();

    // NEW: Self-protection check
    if (userId === req.user.user_id) {
      throw new ApiError(400, 'Cannot delete your own account.');
    }

    const { error: tokenError } = await db.from('auth_token').delete().eq('user_id', userId);
    if (tokenError) throw new ApiError(500, `Failed to remove user tokens: ${tokenError.message}`);

    const { data: user, error } = await db
      .from('user_account')
      .delete()
      .eq('user_id', userId)
      .select(ADMIN_USER_COLUMNS)
      .single();
    if (error) {
      const status = error.code === '23503' ? 409 : error.code === 'PGRST116' ? 404 : 500;
      throw new ApiError(
        status,
        status === 409
          ? 'Cannot delete this user: they still have videos or other records referencing them.'
          : `Failed to delete user: ${error.message}`
      );
    }
    res.json({ deleted: true, user });
  })
);
```

##### POST /api/admin/users (Create User)

**Current Behavior:** Creates user with default role='user'

**New Behavior:** Sets status='active' for admin-created users (no approval needed)

```javascript
// In routes/admin.js
router.post(
  '/users',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const name = validateName(req.body?.name ?? req.body?.full_name);
    const email = validateEmail(req.body?.email);
    const password = validatePassword(req.body?.password);
    const role = USER_ROLES.includes(req.body?.role) ? req.body.role : DEFAULT_ROLE;

    const { data: existing, error: existingError } = await getDb()
      .from('user_account')
      .select('user_id')
      .eq('email', email)
      .limit(1);
    if (existingError) throw new ApiError(500, `Failed to create user: ${existingError.message}`);
    if (existing?.length) throw new ApiError(409, 'An account with this email already exists.');

    const password_hash = await hashPassword(password);
    const { data: user, error } = await getDb()
      .from('user_account')
      .insert({ 
        name, 
        email, 
        password_hash, 
        role, 
        status: DEFAULT_STATUS,  // Always 'active' for admin-created users
        consent_at: new Date().toISOString() 
      })
      .select(ADMIN_USER_COLUMNS)
      .single();
    if (error) throw new ApiError(500, `Failed to create user: ${error.message}`);
    res.status(201).json({ user });
  })
);
```

#### New Constants in http.js

```javascript
// In http.js
export const USER_ROLES = ['admin', 'user'];
export const DEFAULT_ROLE = 'user';
export const DEFAULT_STATUS = 'active';  // NEW: Default status for admin-created users
export const VALID_STATUSES = ['pending', 'active', 'disabled', 'rejected'];  // NEW
```

### Frontend Changes

#### New Route: /approval-pending

**Purpose:** Dedicated screen for users who have successfully registered but are pending approval

**Location:** `percepta-react/src/pages/ApprovalPending/ApprovalPending.jsx`

**Implementation:**

```jsx
import { Link } from 'react-router-dom';
import '../../styles/auth.css';
import './ApprovalPending.css';

const ApprovalPending = () => {
  return (
    <div className="auth-page">
      <div className="auth-container approval-pending-container">
        <div className="auth-logo">
          <span className="logo-text">PERCE<span className="logo-accent">PTA</span></span>
        </div>

        <div className="auth-card approval-pending-card">
          <div className="approval-pending-icon">
            <svg width="64" height="64" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
              <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2"/>
              <path d="M12 8v4M12 16h.01" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
            </svg>
          </div>

          <h2 className="auth-title">Account Pending Approval</h2>
          
          <div className="approval-pending-message">
            <p>
              Your account has been created successfully and is now pending administrator approval.
            </p>
            <p>
              You will be able to log in once an administrator approves your account. 
              This typically takes 1-2 business days.
            </p>
          </div>

          <div className="approval-pending-actions">
            <Link to="/" className="btn-primary">
              Return to Login
            </Link>
          </div>

          <div className="approval-pending-help">
            <p>Questions? Contact your administrator for assistance.</p>
          </div>
        </div>

        <div className="auth-info">
          <div className="info-content">
            <h3>What happens next?</h3>
            <ul className="approval-steps">
              <li>✓ Your account has been created</li>
              <li>⏳ An administrator will review your request</li>
              <li>📧 You'll receive confirmation when approved</li>
              <li>🚀 Then you can log in and start using Percepta</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ApprovalPending;
```

**Styles:** `percepta-react/src/pages/ApprovalPending/ApprovalPending.css`

```css
.approval-pending-container {
  min-height: 100vh;
}

.approval-pending-card {
  text-align: center;
  padding: 3rem 2rem;
}

.approval-pending-icon {
  color: #f59e0b; /* amber-500 */
  margin: 0 auto 1.5rem;
  width: 64px;
  height: 64px;
}

.approval-pending-message {
  margin: 2rem 0;
  color: #6b7280; /* gray-600 */
  line-height: 1.6;
}

.approval-pending-message p {
  margin-bottom: 1rem;
}

.approval-pending-actions {
  margin: 2rem 0;
}

.approval-pending-help {
  margin-top: 2rem;
  padding-top: 2rem;
  border-top: 1px solid #e5e7eb; /* gray-200 */
  font-size: 0.875rem;
  color: #9ca3af; /* gray-400 */
}

.approval-steps {
  list-style: none;
  padding: 0;
  text-align: left;
}

.approval-steps li {
  padding: 0.75rem 0;
  border-bottom: 1px solid #e5e7eb;
}

.approval-steps li:last-child {
  border-bottom: none;
}
```

#### Modified: Register.jsx

**Change:** Navigate to `/approval-pending` instead of `/verify` after successful registration

```jsx
// In Register.jsx
const handleSubmit = async (e) => {
  e.preventDefault();
  setError('');

  // ... validation logic ...

  setLoading(true);

  try {
    const { data: authData, error: authError } = await signUp(
      formData.email,
      formData.password,
      formData.fullName
    );

    if (authError) {
      setError(authError);
    } else {
      // NEW: Navigate to approval-pending screen for pending users
      // Check if status is pending (all new registrations are pending)
      if (authData?.user?.status === 'pending') {
        navigate('/approval-pending');
      } else {
        // Fallback to verify page (shouldn't happen for new registrations)
        navigate('/verify', {
          state: { email: formData.email, devCode: authData?.devCode || null }
        });
      }
    }
  } catch (err) {
    setError('An unexpected error occurred. Please try again.');
  } finally {
    setLoading(false);
  }
};
```

#### Modified: Landing.jsx (Login Page)

**Change:** Display status-specific error messages from API

```jsx
// In Landing.jsx
const handleSubmit = async (e) => {
  e.preventDefault();
  setError('');
  setLoading(true);

  const { data, error: authError } = await signIn(formData.email, formData.password);

  if (authError) {
    // The API returns specific messages for different statuses:
    // - "Your account is pending administrator approval"
    // - "Account is disabled. Contact an administrator."
    // - "Account is rejected. Contact an administrator."
    setError(authError);
    setLoading(false);
  } else if (data?.user) {
    // Successful login - navigate to dashboard
    navigate('/dashboard');
  }
};
```

#### Modified: ProtectedRoute.jsx

**Change:** Handle 403 status errors and redirect to login

```jsx
import { Navigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';

const ProtectedRoute = ({ children }) => {
  const { user, loading } = useAuth();

  if (loading) {
    return <div className="route-loading">Loading...</div>;
  }

  // If no user, redirect to login
  // (This covers pending/disabled/rejected users who can't authenticate)
  if (!user) {
    return <Navigate to="/" replace />;
  }

  return children;
};

export default ProtectedRoute;
```

#### Modified: AuthContext.jsx

**Change:** Clear user state on 403 errors during session restoration

```jsx
// In AuthContext.jsx
useEffect(() => {
  const initSession = async () => {
    try {
      const data = await authFetch('/me', { method: 'GET' });
      setUser(data.user);
    } catch (error) {
      // Any error (401, 403, etc.) means no valid authenticated session
      setUser(null);
    } finally {
      setLoading(false);
    }
  };

  initSession();
}, []);
```

#### Modified: AdminOverview.jsx (User Management Section)

**Changes:**

1. Display status column with badges
2. Add filter buttons for status (All, Pending, Active, Disabled, Rejected)
3. Add Approve/Reject buttons for pending users
4. Disable Edit/Disable/Delete buttons for current admin user
5. Update action handlers for approval/rejection

**Status Badge Implementation:**

```jsx
// Status badge component (inline or separate component)
const StatusBadge = ({ status }) => {
  const statusConfig = {
    pending: { label: 'Pending', className: 'status-badge-pending' },
    active: { label: 'Active', className: 'status-badge-active' },
    disabled: { label: 'Disabled', className: 'status-badge-disabled' },
    rejected: { label: 'Rejected', className: 'status-badge-rejected' }
  };

  const config = statusConfig[status] || { label: status, className: 'status-badge-unknown' };

  return (
    <span className={`status-badge ${config.className}`}>
      {config.label}
    </span>
  );
};
```

**Filter Implementation:**

```jsx
const [statusFilter, setStatusFilter] = useState('all');

// In render section
<div className="status-filters">
  <button
    className={statusFilter === 'all' ? 'filter-btn active' : 'filter-btn'}
    onClick={() => setStatusFilter('all')}
  >
    All
  </button>
  <button
    className={statusFilter === 'pending' ? 'filter-btn active' : 'filter-btn'}
    onClick={() => setStatusFilter('pending')}
  >
    Pending
  </button>
  <button
    className={statusFilter === 'active' ? 'filter-btn active' : 'filter-btn'}
    onClick={() => setStatusFilter('active')}
  >
    Active
  </button>
  <button
    className={statusFilter === 'disabled' ? 'filter-btn active' : 'filter-btn'}
    onClick={() => setStatusFilter('disabled')}
  >
    Disabled
  </button>
  <button
    className={statusFilter === 'rejected' ? 'filter-btn active' : 'filter-btn'}
    onClick={() => setStatusFilter('rejected')}
  >
    Rejected
  </button>
</div>

// Filter users based on selected status
const filteredUsers = statusFilter === 'all' 
  ? users 
  : users.filter(u => u.status === statusFilter);
```

**Approval/Rejection Handlers:**

```jsx
// Handle approving a pending user
const handleApproveUser = async (userId) => {
  try {
    await adminRequest('PATCH', `/users/${userId}`, { status: 'active' });
    setNotice('User approved.');
    setMutationError(null);
    usersQuery.refetch();
  } catch (err) {
    setMutationError(err);
  }
};

// Handle rejecting a pending user
const handleRejectUser = async (userId) => {
  try {
    await adminRequest('PATCH', `/users/${userId}`, { status: 'rejected' });
    setNotice('User rejected.');
    setMutationError(null);
    usersQuery.refetch();
  } catch (err) {
    setMutationError(err);
  }
};
```

**Table Row Actions:**

```jsx
<td className="user-actions-cell">
  {account.status === 'pending' && (
    <>
      <button
        onClick={() => handleApproveUser(account.id)}
        className="btn-approve"
        aria-label={`Approve ${account.email}`}
      >
        Approve
      </button>
      <button
        onClick={() => handleRejectUser(account.id)}
        className="btn-reject"
        aria-label={`Reject ${account.email}`}
      >
        Reject
      </button>
    </>
  )}
  
  <button
    onClick={() => {
      setMutationError(null);
      setEditUserData(account);
      setShowEditUserModal(true);
    }}
    className="btn-edit"
    aria-label={`Edit ${account.email}`}
    disabled={account.id === user?.user_id}
  >
    Edit
  </button>
  
  {account.status === 'active' ? (
    <button
      onClick={() => handleDisableUser(account.id)}
      className="btn-edit"
      aria-label={`Disable ${account.email}`}
      disabled={account.id === user?.user_id}
    >
      Disable
    </button>
  ) : account.status === 'disabled' ? (
    <button
      onClick={() => handleEnableUser(account.id)}
      className="btn-edit"
      aria-label={`Enable ${account.email}`}
    >
      Enable
    </button>
  ) : null}
  
  <button
    onClick={() => setDeleteTarget(account)}
    className="btn-delete"
    aria-label={`Delete ${account.email}`}
    disabled={account.id === user?.user_id}
  >
    Delete
  </button>
</td>
```

**Styles for Status Badges:**

```css
/* In AdminOverview.css or global styles */

.status-badge {
  display: inline-block;
  padding: 0.25rem 0.75rem;
  border-radius: 9999px;
  font-size: 0.75rem;
  font-weight: 600;
  text-transform: capitalize;
}

.status-badge-pending {
  background-color: #fef3c7; /* amber-100 */
  color: #92400e; /* amber-800 */
}

.status-badge-active {
  background-color: #d1fae5; /* green-100 */
  color: #065f46; /* green-800 */
}

.status-badge-disabled {
  background-color: #e5e7eb; /* gray-200 */
  color: #374151; /* gray-700 */
}

.status-badge-rejected {
  background-color: #fee2e2; /* red-100 */
  color: #991b1b; /* red-800 */
}

.status-badge-unknown {
  background-color: #e5e7eb; /* gray-200 */
  color: #6b7280; /* gray-600 */
}

.status-filters {
  display: flex;
  gap: 0.5rem;
  margin-bottom: 1.5rem;
  flex-wrap: wrap;
}

.filter-btn {
  padding: 0.5rem 1rem;
  border: 1px solid #d1d5db; /* gray-300 */
  border-radius: 0.375rem;
  background-color: white;
  color: #374151; /* gray-700 */
  font-size: 0.875rem;
  cursor: pointer;
  transition: all 0.15s ease;
}

.filter-btn:hover {
  background-color: #f9fafb; /* gray-50 */
}

.filter-btn.active {
  background-color: #3b82f6; /* blue-500 */
  color: white;
  border-color: #3b82f6;
}

.btn-approve {
  background-color: #10b981; /* green-500 */
  color: white;
  padding: 0.375rem 0.75rem;
  border: none;
  border-radius: 0.375rem;
  font-size: 0.875rem;
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.btn-approve:hover {
  background-color: #059669; /* green-600 */
}

.btn-reject {
  background-color: #ef4444; /* red-500 */
  color: white;
  padding: 0.375rem 0.75rem;
  border: none;
  border-radius: 0.375rem;
  font-size: 0.875rem;
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.btn-reject:hover {
  background-color: #dc2626; /* red-600 */
}
```

#### Router Updates

**Add route for approval-pending page:**

```jsx
// In App.jsx or main router file
import ApprovalPending from './pages/ApprovalPending/ApprovalPending';

// Add route
<Route path="/approval-pending" element={<ApprovalPending />} />
```

## Data Models

### User Account Data Model

```typescript
interface UserAccount {
  user_id: string;           // UUID, primary key
  name: string;              // Full name, max 100 characters
  email: string;             // Unique, lowercase, validated format
  password_hash: string;     // bcrypt hash, never exposed via API
  role: 'admin' | 'user';    // Authorization level
  status: 'pending' | 'active' | 'disabled' | 'rejected';  // NEW: Account lifecycle state
  consent_at: string;        // ISO 8601 timestamp, user consent/creation time
}
```

### Safe User Object (API Response)

```typescript
interface SafeUser {
  user_id: string;
  name: string;
  email: string;
  role: 'admin' | 'user';
  status: 'pending' | 'active' | 'disabled' | 'rejected';  // NEW
  consent_at: string;
}
```

### Status Lifecycle State Machine

```
                     ┌──────────┐
                     │ PENDING  │◄─────── POST /api/auth/register (new user)
                     └────┬─────┘
                          │
                ┌─────────┴──────────┐
                │                    │
                │ Approve            │ Reject
                │ (admin action)     │ (admin action)
                ▼                    ▼
          ┌──────────┐         ┌──────────┐
          │  ACTIVE  │         │ REJECTED │
          └────┬─────┘         └──────────┘
               │                     │
               │ Disable             │
               │ (admin action)      │ (final state)
               ▼                     │
          ┌──────────┐               │
          │ DISABLED │               │
          └────┬─────┘               │
               │                     │
               │ Enable              │
               │ (admin action)      │
               │                     │
               └─────────────────────┘
                      │
                      ▼
                ┌──────────┐
                │  ACTIVE  │
                └──────────┘
```

**State Definitions:**

- **pending**: Account created but not yet approved by an administrator. Cannot authenticate.
- **active**: Account approved and operational. Can authenticate and access the application.
- **disabled**: Account temporarily suspended by an administrator. Cannot authenticate. Can be re-enabled.
- **rejected**: Account permanently denied by an administrator. Cannot authenticate. Terminal state.

**Valid Transitions:**

- `pending → active` (approve)
- `pending → rejected` (reject)
- `active → disabled` (disable)
- `disabled → active` (enable)

**Invalid Transitions** (prevented by UI and should be idempotent in API):

- `rejected → *` (rejected is terminal)
- `active → pending` (no use case)
- `disabled → pending` (no use case)

## Error Handling

### Status-Related Error Codes and Messages

| Scenario | HTTP Status | Error Message | Handling |
|----------|------------|---------------|----------|
| Pending user attempts login | 403 | "Your account is pending administrator approval." | Display prominently on login page; do not issue session |
| Disabled user attempts login | 403 | "Account is disabled. Contact an administrator." | Display prominently on login page; do not issue session |
| Rejected user attempts login | 403 | "Account is rejected. Contact an administrator." | Display prominently on login page; do not issue session |
| Pending user with existing session calls /api/auth/me | 403 | "Your account is pending administrator approval." | Frontend clears user state and redirects to login |
| Invalid status value in PATCH request | 400 | "Invalid status. Must be one of: pending, active, disabled, rejected" | Display error in modal or banner |
| Non-admin attempts PATCH /api/admin/users/:userId | 403 | "Administrator access required." | Redirect to login or show unauthorized message |
| Admin attempts to modify own status | 400 | "Cannot modify your own account status." | Display error message; disable button in UI |
| Admin attempts to delete own account | 400 | "Cannot delete your own account." | Display error message; disable button in UI |
| User ID not found in PATCH/DELETE | 404 | "Failed to update user: ..." or "Failed to delete user: ..." | Display error message |
| Database constraint violation | 400 | "Invalid status" (CHECK constraint) | Should not occur if frontend validates; log for debugging |

### Error Handling Strategy

1. **Backend Validation First**: All status values are validated in the backend before database operations. The CHECK constraint is a safety net.

2. **Graceful Degradation**: If the user list fails to load, the admin panel displays an error banner with a "Try Again" button, preserving the page layout.

3. **Inline Error Display**: Errors from approval/rejection actions appear as banners at the top of the admin panel, dismissible by the user or automatically cleared on success.

4. **Modal Error Display**: Errors from add/edit user modals appear inside the modal (not behind the backdrop) so they are visible and readable.

5. **Session Restoration Errors**: On 403 errors during session restoration (e.g., user disabled mid-session), the frontend clears local state and redirects to login without showing a confusing error.

6. **Idempotent Operations**: Approving an already-active user succeeds (no-op). Disabling an already-disabled user succeeds (no-op). This prevents spurious errors during retries or concurrent admin actions.

## Testing Strategy

The user approval workflow introduces critical access control logic that must be tested at multiple levels: unit tests for individual functions, integration tests for API endpoints, and end-to-end tests for complete user flows.

**Why Property-Based Testing Is Not Used:**

This feature is not suitable for property-based testing because it involves:

1. **Infrastructure as Code**: Database schema changes and migrations are declarative configurations, not pure functions with testable properties
2. **Stateful operations with side effects**: Authentication, session management, and database writes cannot be modeled as pure functions with universal properties
3. **Integration with external services**: The feature requires Supabase database, HTTP cookie management, and session state that cannot be isolated into property tests
4. **UI rendering and user flows**: The approval-pending screen, status badges, and navigation logic are better tested with example-based unit tests and end-to-end flows

**Testing Approach:**

Instead of property-based testing, this feature uses:
- **Unit tests** for validation logic (status values, UUID format checks)
- **Integration tests** for API endpoints with specific scenarios (pending login, approval action, session restoration)
- **End-to-end tests** for complete user journeys (registration → pending → approval → login)
- **Schema validation** for database constraints
- **Mock-based tests** for authentication middleware

This approach provides comprehensive coverage for access control, state transitions, and user experience.

### Unit Testing

**Database Schema Tests:**

- Verify CHECK constraint rejects invalid status values ('invalid', '', null)
- Verify default status='active' is applied to new rows (for admin-created users)
- Verify migration script runs successfully on existing data
- Verify rollback script removes status column cleanly

**Session Resolution Tests (`resolveSession()`):**

- Test that `status='pending'` throws 403 with "Your account is pending administrator approval"
- Test that `status='disabled'` throws 403 with "Account is disabled. Contact an administrator."
- Test that `status='rejected'` throws 403 with "Account is rejected. Contact an administrator."
- Test that `status='active'` allows session resolution
- Test that invalid status values throw 403
- Test that missing user_id throws 401

**Validation Function Tests:**

- Test `validateStatus()` accepts valid values: pending, active, disabled, rejected
- Test `validateStatus()` rejects invalid values: '', 'unknown', null, undefined

### Integration Testing (API Endpoints)

**POST /api/auth/register:**

- Test that new registrations create accounts with `status='pending'`
- Test that role is set to 'user' for new registrations
- Test that response includes status field in user object
- Test that duplicate email returns 409 regardless of status

**POST /api/auth/login:**

- Test pending user login returns 403 with pending message
- Test disabled user login returns 403 with disabled message
- Test rejected user login returns 403 with rejected message
- Test active user login succeeds and issues session cookie
- Test incorrect password returns 401 (before status check)
- Test non-existent email returns 401

**POST /api/auth/verify:**

- Test pending user OTP verification returns 403 after successful OTP validation
- Test active user OTP verification succeeds and issues session
- Test invalid OTP returns 400 (before status check)

**GET /api/auth/me:**

- Test pending user session restoration returns 403
- Test disabled user session restoration returns 403
- Test active user session restoration succeeds and returns user object
- Test expired session returns 401
- Test missing session returns 401

**PATCH /api/admin/users/:userId (Status Updates):**

- Test admin can approve pending user (pending → active)
- Test admin can reject pending user (pending → rejected)
- Test admin can disable active user (active → disabled)
- Test admin can enable disabled user (disabled → active)
- Test admin cannot modify own status (returns 400)
- Test non-admin cannot update status (returns 403)
- Test invalid status value returns 400
- Test non-existent userId returns 404
- Test idempotent approval (approving active user succeeds)
- Test idempotent rejection (rejecting rejected user succeeds)

**POST /api/admin/users (Create User):**

- Test admin-created users have status='active' by default
- Test admin-created admin accounts have status='active'
- Test admin-created regular accounts have status='active'

**DELETE /api/admin/users/:userId:**

- Test admin cannot delete own account (returns 400)
- Test admin can delete other users
- Test non-admin cannot delete users (returns 403)

### End-to-End Testing (User Flows)

**Registration and Approval Flow:**

1. User registers with valid credentials
2. Backend creates account with status='pending'
3. User is redirected to `/approval-pending` screen
4. User sees "pending approval" message
5. Admin logs in and navigates to User Management
6. Admin sees pending user in the list with "Pending" badge
7. Admin clicks "Approve" button
8. Backend updates status to 'active'
9. Admin sees success message and updated status badge
10. User logs in with credentials
11. Backend allows login and issues session cookie
12. User is redirected to dashboard

**Registration and Rejection Flow:**

1. User registers with valid credentials
2. Backend creates account with status='pending'
3. User is redirected to `/approval-pending` screen
4. Admin logs in and rejects the user
5. Backend updates status to 'rejected'
6. User attempts to log in
7. Backend returns 403 with "rejected" message
8. User sees rejection message on login page

**Mid-Session Disable Flow:**

1. Active user logs in successfully
2. User browses to dashboard
3. Admin disables user account
4. User attempts to navigate or make API call
5. Session resolution throws 403
6. Frontend clears user state and redirects to login
7. User sees login page (not error page)

**Admin Self-Protection Flow:**

1. Admin logs in
2. Admin navigates to User Management
3. Admin sees own account in list
4. Edit, Disable, and Delete buttons are disabled for own account
5. If admin attempts to PATCH own account status via API directly, backend returns 400
6. If admin attempts to DELETE own account via API directly, backend returns 400

**Filter and Status Badge Flow:**

1. Admin navigates to User Management
2. Admin sees status badges (Pending, Active, Disabled, Rejected) with appropriate colors
3. Admin clicks "Pending" filter
4. Only pending users are displayed
5. Admin clicks "All" filter
6. All users are displayed
7. Status badges update correctly with action state changes

### Accessibility Testing

- Verify status badges meet WCAG AA color contrast requirements
- Verify filter buttons are keyboard-navigable (Tab, Enter)
- Verify approval/rejection buttons are keyboard-accessible
- Verify approval-pending screen is screen-reader accessible
- Verify ARIA labels on action buttons (`aria-label="Approve jane@example.com"`)
- Verify modal focus management (focus moves into modal on open, Escape closes modal)

### Responsive Design Testing

- Test User Management page on mobile viewports (375px, 768px, 1024px)
- Test approval-pending screen on mobile and desktop
- Test filter buttons wrap correctly on narrow screens
- Test action buttons remain tappable (44x44px minimum) on mobile
- Test modal dialogs are usable on small screens

### Performance Testing

- Test user list load time with 100, 1000, 10000 users
- Test status filter performance with large datasets
- Verify status column index exists for efficient filtering
- Test concurrent admin actions (two admins approving users simultaneously)

### Security Testing

- Test non-admin cannot access /api/admin/users endpoints (returns 403)
- Test unauthenticated user cannot access admin endpoints (returns 401)
- Test status field cannot be set via POST /api/auth/register (only backend controls it)
- Test pending user cannot forge active status in session cookie (signature validation)
- Test SQL injection in status field (parameterized queries prevent injection)
- Test XSS in status field display (React escapes by default)

### Migration Testing

- Test migration runs successfully on empty database
- Test migration runs successfully on database with existing users
- Test all existing users have status='active' after migration
- Test rollback script removes status column successfully
- Test rollback then re-apply migration works correctly

## Deployment Strategy

### Pre-Deployment Checklist

1. **Database Backup**: Take full backup of production user_account table
2. **Migration Testing**: Run migration on staging environment with production data copy
3. **Rollback Preparation**: Verify rollback script works on staging
4. **Admin Account Verification**: Confirm at least one admin account exists and is active
5. **Feature Flag** (optional): Prepare feature flag to disable approval workflow if issues arise

### Deployment Steps

#### Step 1: Database Migration

```sql
-- Migration script: add_user_status_column.sql

BEGIN;

-- Add status column with default 'active' for existing users
ALTER TABLE user_account 
ADD COLUMN status TEXT NOT NULL DEFAULT 'active';

-- Add CHECK constraint for valid status values
ALTER TABLE user_account 
ADD CONSTRAINT user_account_status_check 
CHECK (status IN ('pending', 'active', 'disabled', 'rejected'));

-- Verify all existing users have status='active'
DO $$
DECLARE
  active_count INTEGER;
  total_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO total_count FROM user_account;
  SELECT COUNT(*) INTO active_count FROM user_account WHERE status = 'active';
  
  IF active_count != total_count THEN
    RAISE EXCEPTION 'Migration verification failed: expected % active users, found %', 
      total_count, active_count;
  END IF;
  
  RAISE NOTICE 'Migration successful: % users with status=active', active_count;
END $$;

COMMIT;
```

**Verification:**

```sql
-- Verify schema change
SELECT column_name, data_type, column_default, is_nullable
FROM information_schema.columns
WHERE table_name = 'user_account' AND column_name = 'status';

-- Verify constraint
SELECT constraint_name, check_clause
FROM information_schema.check_constraints
WHERE constraint_name = 'user_account_status_check';

-- Verify existing user statuses
SELECT status, COUNT(*) as count
FROM user_account
GROUP BY status;
```

#### Step 2: Backend Deployment

1. Deploy backend with new status-aware code
2. Backend is backward-compatible: existing active users continue working
3. New registrations immediately create pending users
4. Admin endpoints accept status updates

**Deployment Order:**

1. `auth/sessions.js` (status check in `resolveSession()`)
2. `routes/auth.js` (status check in login/verify, pending in register)
3. `routes/admin.js` (status updates, self-protection)
4. `http.js` (new constants)

**Health Check:**

```bash
# Verify backend is running
curl -I https://api.percepta.example.com/health

# Verify admin endpoints respond (with 401 for unauthenticated)
curl -I https://api.percepta.example.com/api/admin/users
```

#### Step 3: Frontend Deployment

1. Deploy frontend with new approval-pending page and admin UI updates
2. Frontend is backward-compatible: active users see no changes
3. New registrations see approval-pending screen
4. Admins see status column and approval buttons

**Deployment Order:**

1. `ApprovalPending.jsx` (new page)
2. `Register.jsx` (navigation change)
3. `Landing.jsx` (error message display)
4. `AdminOverview.jsx` (status badges, filters, approval buttons)
5. Router updates (add /approval-pending route)

**Health Check:**

```bash
# Verify frontend is serving
curl -I https://percepta.example.com

# Verify approval-pending route exists
curl -I https://percepta.example.com/approval-pending
```

#### Step 4: Post-Deployment Verification

1. **Admin Login**: Verify existing admin can log in
2. **Active User Login**: Verify existing active user can log in
3. **New Registration**: Create test account, verify it's pending
4. **Pending Login Block**: Attempt login with pending account, verify 403
5. **Approval Action**: Admin approves pending test account
6. **Approved Login**: Pending account can now log in
7. **Admin UI**: Verify status badges, filters, and buttons work

**Test Script:**

```bash
# Test admin login
curl -X POST https://api.percepta.example.com/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@example.com","password":"AdminPass123"}' \
  -c cookies.txt

# Test new registration (should create pending user)
curl -X POST https://api.percepta.example.com/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","password":"TestPass123","name":"Test User"}'

# Test pending user login (should return 403)
curl -X POST https://api.percepta.example.com/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","password":"TestPass123"}'

# Test admin approval
# (requires authenticated admin session from cookies.txt)
curl -X PATCH https://api.percepta.example.com/api/admin/users/{userId} \
  -H "Content-Type: application/json" \
  -b cookies.txt \
  -d '{"status":"active"}'

# Test approved user login (should succeed now)
curl -X POST https://api.percepta.example.com/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","password":"TestPass123"}'
```

### Rollback Plan

If critical issues arise, roll back in reverse order:

#### Rollback Step 1: Frontend Rollback

```bash
# Deploy previous frontend version
# This removes approval-pending page and admin UI changes
# Active users continue working
# New registrations may see broken UI (redirect to non-existent route)
```

#### Rollback Step 2: Backend Rollback

```bash
# Deploy previous backend version
# This removes status checks but column still exists
# All users can log in regardless of status (degraded security)
```

#### Rollback Step 3: Database Rollback (last resort)

```sql
-- Rollback script: rollback_user_status_column.sql

BEGIN;

-- Remove CHECK constraint
ALTER TABLE user_account 
DROP CONSTRAINT user_account_status_check;

-- Remove status column
ALTER TABLE user_account 
DROP COLUMN status;

-- Verify column is removed
DO $$
DECLARE
  column_exists BOOLEAN;
BEGIN
  SELECT EXISTS(
    SELECT 1 FROM information_schema.columns 
    WHERE table_name = 'user_account' AND column_name = 'status'
  ) INTO column_exists;
  
  IF column_exists THEN
    RAISE EXCEPTION 'Rollback failed: status column still exists';
  END IF;
  
  RAISE NOTICE 'Rollback successful: status column removed';
END $$;

COMMIT;
```

**Note:** Database rollback should be avoided if possible. If any users were created with `status='pending'` and the column is removed, they will be able to log in (security issue). Prefer keeping the column and deploying a backend hotfix that ignores status.

### Monitoring and Alerts

**Metrics to Monitor:**

- Pending user registration rate
- Approval/rejection action rate
- 403 errors on login (pending/disabled/rejected users)
- Admin panel load time
- User list query performance

**Alerts to Configure:**

- Alert if pending user count exceeds threshold (e.g., >50)
- Alert if 403 error rate spikes (may indicate mass account disabling)
- Alert if admin approval rate drops to zero for >24 hours
- Alert if new registrations fail (may indicate migration issue)

### Communication Plan

**Internal Communication:**

- Notify administrators of new approval workflow 1 week before deployment
- Provide admin training on approval/rejection actions
- Share expected pending user load and response time SLA

**External Communication:**

- Update registration page copy to mention approval requirement
- Send email to existing users (no action required for active users)
- Prepare support article: "Why is my account pending approval?"

## Summary

This design introduces a robust user approval workflow that gives administrators control over account activation while preserving existing user experience. The implementation follows these principles:

1. **Backward Compatibility**: Existing active users are unaffected. The migration sets all existing users to `status='active'`.

2. **Security-First**: Status enforcement happens at session resolution, ensuring no endpoint can bypass the check. Admins cannot disable their own accounts.

3. **Clear User Feedback**: Pending users see a dedicated screen explaining the approval process. Login errors provide specific status-based messages.

4. **Admin Control**: The admin panel provides status badges, filters, and approval/rejection buttons with real-time updates and error handling.

5. **Safe Deployment**: The migration is idempotent and reversible. The rollback plan minimizes risk. Comprehensive testing covers unit, integration, E2E, accessibility, and security scenarios.

The approval workflow transforms Percepta from an open-registration system to an administrator-gated system, suitable for enterprise environments where account provisioning requires manual review.
