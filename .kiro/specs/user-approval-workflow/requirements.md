# Requirements Document

## Introduction

This document specifies the user approval workflow feature for Percepta. The feature introduces an administrator approval gate for newly registered users, ensuring that only administrator-approved accounts can access the application. This workflow extends the existing user management system without disrupting active users or administrator access.

## Glossary

- **User_Account**: A record in the user_account table representing a registered user with credentials, role, and status
- **Admin**: A user with role='admin' who can access the admin panel and manage other users
- **Regular_User**: A user with role='user' who accesses the standard application features
- **Session_Service**: The authentication system that issues and verifies session cookies
- **Status**: The account state field that determines whether a user can authenticate (pending, active, disabled, rejected)
- **Auth_Middleware**: Server-side middleware that validates session cookies and enforces status checks
- **Admin_API**: Protected API endpoints under /api/admin/* that require admin role authorization
- **Registration_Flow**: The sequence from /register through email verification to account creation
- **User_Management_Page**: The admin interface at /admin/users for viewing and managing accounts
- **Approval_Action**: The administrator operation that transitions a pending account to active status
- **Rejection_Action**: The administrator operation that transitions a pending account to rejected status

## Requirements

### Requirement 1: Account Status Model

**User Story:** As a system administrator, I want every user account to have a status field, so that I can control which accounts are allowed to authenticate.

#### Acceptance Criteria

1. THE User_Account SHALL include a status field with valid values: pending, active, disabled, rejected
2. WHEN a new non-admin account is created, THE Registration_Flow SHALL set status to 'pending'
3. WHEN a new admin account is created by another admin, THE Admin_API SHALL set status to 'active'
4. THE Database_Schema SHALL enforce that status is one of the four valid values using a CHECK constraint or enum type
5. FOR ALL existing active users in the database, a migration SHALL preserve their status as 'active'

### Requirement 2: Registration Status Assignment

**User Story:** As a system administrator, I want newly registered users to start in pending status, so that I can review and approve them before they access the application.

#### Acceptance Criteria

1. WHEN a user completes registration via POST /api/auth/register, THE Registration_Flow SHALL create the account with status='pending' and role='user'
2. WHEN registration succeeds, THE Registration_Flow SHALL return the user object including the pending status
3. THE Registration_Flow SHALL NOT create admin accounts (role='admin') through public registration
4. WHEN an admin creates a user via POST /api/admin/users, THE Admin_API SHALL set status='active' by default
5. THE Frontend SHALL display a pending approval message after successful registration instead of redirecting to the dashboard

### Requirement 3: Authentication Blocking for Pending Users

**User Story:** As a system administrator, I want pending users to be blocked from logging in, so that unapproved accounts cannot access the application.

#### Acceptance Criteria

1. WHEN a pending user attempts login via POST /api/auth/login, THE Auth_Middleware SHALL reject the request with a 403 status and message "Your account is pending administrator approval"
2. WHEN a pending user attempts OTP verification via POST /api/auth/verify, THE Auth_Middleware SHALL reject the request with a 403 status after OTP validation succeeds
3. WHEN a pending user has an existing session cookie, THE Session_Service SHALL reject session restoration with a 403 status
4. WHEN GET /api/auth/me is called with a pending user's session, THE Auth_Middleware SHALL return a 403 status
5. THE Auth_Middleware SHALL allow login for users with status='active' only
6. WHEN a disabled user attempts login, THE Auth_Middleware SHALL reject with message "Account is disabled. Contact an administrator."
7. WHEN a rejected user attempts login, THE Auth_Middleware SHALL reject with message "Account is rejected. Contact an administrator."

### Requirement 4: Admin Access Preservation

**User Story:** As a system administrator, I want admin accounts to remain unaffected by the approval workflow, so that administrators can always access the admin panel.

#### Acceptance Criteria

1. THE Registration_Flow SHALL NOT apply pending status to accounts with role='admin'
2. WHEN an existing admin user logs in, THE Auth_Middleware SHALL allow authentication regardless of the approval workflow changes
3. THE Admin_API SHALL continue to function for all users with role='admin' and status='active'
4. WHEN an admin creates another admin account, THE Admin_API SHALL set status='active' immediately
5. THE Database_Migration SHALL preserve all existing admin accounts with status='active'

### Requirement 5: User Management Display

**User Story:** As a system administrator, I want to see pending users clearly in the User Management page, so that I can identify which accounts need approval.

#### Acceptance Criteria

1. THE User_Management_Page SHALL display a status badge for each user showing their current status
2. THE User_Management_Page SHALL use distinct visual styling for pending status (e.g., yellow/amber badge)
3. THE User_Management_Page SHALL use accessible color contrast for all status badges (WCAG AA minimum)
4. THE User_Management_Page SHALL include status in the user list table as a dedicated column
5. THE User_Management_Page SHALL display status text ("Pending", "Active", "Disabled", "Rejected") in the badge
6. THE User_Management_Page SHALL sort users to show pending accounts near the top of the list

### Requirement 6: Status Filtering

**User Story:** As a system administrator, I want to filter users by status, so that I can quickly find pending accounts to review.

#### Acceptance Criteria

1. THE User_Management_Page SHALL provide filter buttons or tabs for: All, Pending, Active, Disabled, Rejected
2. WHEN the Pending filter is selected, THE User_Management_Page SHALL display only accounts with status='pending'
3. WHEN the Active filter is selected, THE User_Management_Page SHALL display only accounts with status='active'
4. WHEN the All filter is selected, THE User_Management_Page SHALL display all accounts regardless of status
5. THE User_Management_Page SHALL indicate which filter is currently active with visual feedback
6. THE User_Management_Page SHALL preserve the current filter when the user list is refreshed after an action

### Requirement 7: Approval Action

**User Story:** As a system administrator, I want to approve pending users, so that they can log in and use the application.

#### Acceptance Criteria

1. WHEN an admin clicks Approve on a pending user, THE Frontend SHALL call PATCH /api/admin/users/:userId with {status: 'active'}
2. WHEN PATCH /api/admin/users/:userId receives status='active' for a pending user, THE Admin_API SHALL update the user_account status to 'active'
3. WHEN approval succeeds, THE Frontend SHALL display a success message "User approved" and refresh the user list
4. WHEN approval fails, THE Frontend SHALL display the error message returned by the API
5. THE User_Management_Page SHALL disable the Approve button for users who are not in pending status
6. WHEN an approved user attempts login, THE Auth_Middleware SHALL allow authentication and issue a session

### Requirement 8: Rejection Action

**User Story:** As a system administrator, I want to reject pending users, so that I can deny access to accounts that should not be approved.

#### Acceptance Criteria

1. WHEN an admin clicks Reject on a pending user, THE Frontend SHALL call PATCH /api/admin/users/:userId with {status: 'rejected'}
2. WHEN PATCH /api/admin/users/:userId receives status='rejected' for a pending user, THE Admin_API SHALL update the user_account status to 'rejected'
3. WHEN rejection succeeds, THE Frontend SHALL display a success message "User rejected" and refresh the user list
4. WHEN a rejected user attempts login, THE Auth_Middleware SHALL reject with a 403 status
5. THE User_Management_Page SHALL disable the Reject button for users who are not in pending status

### Requirement 9: Admin Authorization

**User Story:** As a security architect, I want approval and rejection actions to be restricted to administrators, so that regular users cannot approve themselves or others.

#### Acceptance Criteria

1. WHEN a non-admin user calls PATCH /api/admin/users/:userId with status updates, THE Admin_API SHALL return a 403 Forbidden status
2. WHEN PATCH /api/admin/users/:userId is called without a valid admin session, THE Admin_API SHALL return a 401 Unauthorized status
3. THE Admin_API SHALL verify both authentication (valid session) and authorization (admin role) before processing approval or rejection
4. THE Frontend SHALL NOT display approval or rejection controls to non-admin users
5. THE Session_Service SHALL include role information in the session payload for authorization checks

### Requirement 10: Invalid Transition Protection

**User Story:** As a security architect, I want the API to reject invalid status transitions, so that the account lifecycle is enforced consistently.

#### Acceptance Criteria

1. WHEN PATCH /api/admin/users/:userId receives an invalid status value, THE Admin_API SHALL return a 400 Bad Request with message "Invalid status"
2. WHEN an admin attempts to transition a non-existent user, THE Admin_API SHALL return a 404 Not Found status
3. WHEN an admin attempts to approve an already-active user, THE Admin_API SHALL succeed idempotently (no error, no change)
4. WHEN an admin attempts to reject an already-rejected user, THE Admin_API SHALL succeed idempotently
5. THE Admin_API SHALL validate that the status field is one of the four allowed values before updating the database

### Requirement 11: Self-Protection

**User Story:** As a system administrator, I want to be prevented from disabling or deleting my own account, so that I do not accidentally lock myself out.

#### Acceptance Criteria

1. WHEN an admin attempts to disable their own account via PATCH /api/admin/users/:userId, THE Admin_API SHALL return a 400 Bad Request with message "Cannot modify your own account status"
2. WHEN an admin attempts to delete their own account via DELETE /api/admin/users/:userId, THE Admin_API SHALL return a 400 Bad Request with message "Cannot delete your own account"
3. THE Frontend SHALL disable the Disable and Delete buttons for the currently logged-in admin user in the user list
4. THE Admin_API SHALL compare the session user_id with the target userId before processing status or delete requests

### Requirement 12: Post-Registration Experience

**User Story:** As a newly registered user, I want to see a clear message after registration, so that I understand that my account is pending approval.

#### Acceptance Criteria

1. WHEN registration completes successfully, THE Frontend SHALL navigate to a dedicated approval-pending screen instead of /dashboard
2. THE Approval_Pending_Screen SHALL display the message "Your account is pending administrator approval. You will be able to log in once an administrator approves your account."
3. THE Approval_Pending_Screen SHALL include a link to return to the login page
4. THE Approval_Pending_Screen SHALL NOT display navigation to protected routes (dashboard, settings, trends)
5. WHEN a pending user navigates directly to /dashboard via URL, THE ProtectedRoute SHALL redirect them to the login page

### Requirement 13: Login Experience for Pending Users

**User Story:** As a pending user, I want to receive a clear explanation when I attempt to log in, so that I understand why I cannot access the application.

#### Acceptance Criteria

1. WHEN a pending user submits valid credentials via POST /api/auth/login, THE Frontend SHALL display the error message "Your account is pending administrator approval"
2. THE Frontend SHALL NOT store a session or redirect to the dashboard for pending users
3. THE Login_Page SHALL display the error prominently in an error banner or alert
4. THE Login_Page SHALL remain on the login screen after displaying the pending message
5. THE Frontend SHALL NOT expose any authenticated session data (user object, role) for pending users

### Requirement 14: Data Migration Safety

**User Story:** As a database administrator, I want the status field migration to be safe and reversible, so that existing users are not disrupted.

#### Acceptance Criteria

1. THE Database_Migration SHALL add the status column with a default value of 'active' for existing rows
2. THE Database_Migration SHALL add a CHECK constraint or use an enum type to enforce valid status values
3. THE Database_Migration SHALL NOT delete or modify existing user_id, email, password_hash, or role columns
4. THE Database_Migration SHALL complete successfully on a database with existing user_account records
5. THE Database_Migration SHALL be idempotent (running it multiple times produces the same result)
6. THE Database_Migration SHALL provide a rollback script that removes the status column and constraint

### Requirement 15: API Error Messages

**User Story:** As a frontend developer, I want consistent API error messages for status-related failures, so that I can display helpful feedback to users.

#### Acceptance Criteria

1. WHEN POST /api/auth/login fails for a pending user, THE Auth_Middleware SHALL return {error: "Your account is pending administrator approval"}
2. WHEN POST /api/auth/login fails for a disabled user, THE Auth_Middleware SHALL return {error: "Account is disabled. Contact an administrator."}
3. WHEN POST /api/auth/login fails for a rejected user, THE Auth_Middleware SHALL return {error: "Account is rejected. Contact an administrator."}
4. WHEN PATCH /api/admin/users/:userId fails authorization, THE Admin_API SHALL return {error: "Admin access required"}
5. WHEN PATCH /api/admin/users/:userId receives invalid status, THE Admin_API SHALL return {error: "Invalid status. Must be one of: pending, active, disabled, rejected"}
6. THE API SHALL return error objects in JSON format with an "error" key containing the user-facing message

### Requirement 16: Frontend Loading and Error States

**User Story:** As a user interface designer, I want the User Management page to show loading and error states for approval actions, so that administrators receive feedback on their actions.

#### Acceptance Criteria

1. WHEN an admin clicks Approve or Reject, THE Frontend SHALL disable the action button and display a loading indicator
2. WHEN the approval or rejection API call completes successfully, THE Frontend SHALL re-enable the button and show a success message
3. WHEN the approval or rejection API call fails, THE Frontend SHALL re-enable the button and display the error message
4. THE Frontend SHALL display a loading spinner or skeleton UI while fetching the user list
5. WHEN the user list fetch fails, THE Frontend SHALL display an error banner with a "Try Again" button

### Requirement 17: Responsive Design

**User Story:** As a mobile user, I want the User Management page to work on mobile devices, so that administrators can approve users from any device.

#### Acceptance Criteria

1. THE User_Management_Page SHALL display the user list in a responsive table or card layout on mobile viewports
2. THE User_Management_Page SHALL make action buttons (Approve, Reject, Edit, Delete) accessible and tappable on mobile (minimum 44x44px touch target)
3. THE User_Management_Page SHALL stack table columns vertically or use horizontal scrolling on narrow viewports
4. THE Status_Filter_Controls SHALL remain visible and usable on mobile devices
5. THE User_Management_Page SHALL test successfully on viewport widths of 375px, 768px, and 1024px

### Requirement 18: Session Restoration Behavior

**User Story:** As a security architect, I want session restoration to check account status, so that disabled or rejected users cannot continue using old sessions.

#### Acceptance Criteria

1. WHEN GET /api/auth/me is called with a session cookie for a pending user, THE Session_Service SHALL return a 403 status
2. WHEN GET /api/auth/me is called with a session cookie for a disabled user, THE Session_Service SHALL return a 403 status
3. WHEN GET /api/auth/me is called with a session cookie for a rejected user, THE Session_Service SHALL return a 403 status
4. WHEN the session status check fails, THE Frontend SHALL clear the local user state and redirect to the login page
5. THE Session_Service SHALL query the user_account table on every /api/auth/me request to get the current status

### Requirement 19: Admin Action Audit Trail (Optional)

**User Story:** As a compliance officer, I want approval and rejection actions to be logged, so that I can review the history of account decisions.

**Note:** This requirement is marked optional. If an audit logging system exists in Percepta, approval and rejection actions should be logged. If no audit system exists, this requirement may be deferred to a future enhancement.

#### Acceptance Criteria

1. IF an audit logging system exists, WHEN an admin approves a user, THE Admin_API SHALL log the action with: admin_id, target_user_id, action='approve', timestamp
2. IF an audit logging system exists, WHEN an admin rejects a user, THE Admin_API SHALL log the action with: admin_id, target_user_id, action='reject', timestamp
3. IF an audit logging system exists, THE Admin_Panel SHALL provide a view of approval/rejection history
4. IF no audit logging system exists, THE Implementation SHALL document audit logging as a future enhancement

### Requirement 20: Existing User Preservation

**User Story:** As a product manager, I want existing active users to continue working without interruption, so that the approval workflow does not disrupt current customers.

#### Acceptance Criteria

1. FOR ALL users with status='active' before the migration, THE Auth_Middleware SHALL allow login after the migration
2. FOR ALL admin users before the migration, THE Auth_Middleware SHALL allow login and admin access after the migration
3. THE Database_Migration SHALL NOT modify role, password_hash, or email for any existing users
4. THE Frontend SHALL continue to render the dashboard, trends, upload, and settings pages for active users
5. THE System SHALL pass end-to-end tests for existing active user login, upload, and evaluation workflows after deployment
