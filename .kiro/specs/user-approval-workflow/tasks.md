# Implementation Plan: User Approval Workflow

## Overview

This plan implements an administrator-gated registration system where new users start in pending status and require explicit admin approval before they can authenticate. The implementation preserves backward compatibility for existing active users and administrators.

## Tasks

- [ ] 1. Create database migration for status column
  - Create SQL migration file that adds status column with CHECK constraint
  - Set default value to 'active' for existing users
  - Add rollback script for safe reversal
  - Test migration on development database
  - _Requirements: 1.1, 1.4, 1.5, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6_

- [ ] 2. Update backend constants and validation
  - [ ] 2.1 Add status constants to http.js
    - Add DEFAULT_STATUS constant ('active')
    - Add VALID_STATUSES array (['pending', 'active', 'disabled', 'rejected'])
    - Export new constants
    - _Requirements: 1.1_
  
  - [ ] 2.2 Create status validation helper
    - Add validateStatus() function in http.js
    - Validate status is one of the four allowed values
    - Return validated status or throw ApiError(400)
    - _Requirements: 10.1, 10.5_

- [ ] 3. Update authentication endpoints for status handling
  - [ ] 3.1 Modify POST /api/auth/register
    - Set status='pending' in INSERT statement for new registrations
    - Include status field in response user object
    - Ensure PUBLIC_USER_COLUMNS includes 'status'
    - _Requirements: 2.1, 2.2_
  
  - [ ] 3.2 Modify POST /api/auth/login
    - Add status check after password verification
    - Return 403 with "Your account is pending administrator approval" for pending users
    - Return 403 with "Account is disabled. Contact an administrator." for disabled users
    - Return 403 with "Account is rejected. Contact an administrator." for rejected users
    - Only allow login for status='active' users
    - _Requirements: 3.1, 3.5, 3.6, 3.7, 15.1, 15.2, 15.3_
  
  - [ ] 3.3 Modify POST /api/auth/verify
    - Add status check after OTP validation succeeds
    - Return 403 for pending/disabled/rejected users before issuing session
    - Use same error messages as login endpoint
    - _Requirements: 3.2_
  
  - [ ]* 3.4 Write unit tests for authentication status checks
    - Test pending user login returns 403
    - Test disabled user login returns 403
    - Test rejected user login returns 403
    - Test active user login succeeds
    - Test pending user OTP verify returns 403
    - Test active user OTP verify succeeds

- [ ] 4. Update session resolution for status enforcement
  - [ ] 4.1 Modify resolveSession() in auth/sessions.js
    - Update SELECT query to include status column
    - Add status checks: pending, disabled, rejected
    - Return 403 with specific message for each non-active status
    - Return 403 with generic message for unknown status values
    - _Requirements: 3.3, 3.4, 18.1, 18.2, 18.3, 18.5_
  
  - [ ]* 4.2 Write unit tests for session resolution
    - Test resolveSession throws 403 for pending user
    - Test resolveSession throws 403 for disabled user
    - Test resolveSession throws 403 for rejected user
    - Test resolveSession succeeds for active user
    - Test resolveSession throws 401 for missing cookie
    - Test resolveSession throws 401 for expired session

- [ ] 5. Update admin user management endpoints
  - [ ] 5.1 Modify POST /api/admin/users
    - Set status=DEFAULT_STATUS ('active') for admin-created users
    - Include status in ADMIN_USER_COLUMNS
    - Ensure response includes status field
    - _Requirements: 2.4, 4.4_
  
  - [ ] 5.2 Modify PATCH /api/admin/users/:userId
    - Add status field to update validation
    - Use validateStatus() helper for status updates
    - Add self-protection check: reject if userId matches req.user.user_id
    - Return 400 "Cannot modify your own account status" for self-modification attempts
    - Handle idempotent updates (approving active user succeeds)
    - _Requirements: 7.2, 8.2, 10.3, 10.4, 10.5, 11.1_
  
  - [ ] 5.3 Modify DELETE /api/admin/users/:userId
    - Add self-protection check: reject if userId matches req.user.user_id
    - Return 400 "Cannot delete your own account" for self-deletion attempts
    - _Requirements: 11.2_
  
  - [ ]* 5.4 Write integration tests for admin endpoints
    - Test POST /api/admin/users creates user with status='active'
    - Test PATCH can approve pending user (pending → active)
    - Test PATCH can reject pending user (pending → rejected)
    - Test PATCH can disable active user (active → disabled)
    - Test PATCH can enable disabled user (disabled → active)
    - Test PATCH blocks admin self-modification (returns 400)
    - Test DELETE blocks admin self-deletion (returns 400)
    - Test non-admin cannot update status (returns 403)

- [ ] 6. Checkpoint - Backend status enforcement complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 7. Create ApprovalPending page component
  - [ ] 7.1 Create ApprovalPending.jsx component
    - Create page component at src/pages/ApprovalPending/ApprovalPending.jsx
    - Display icon (clock/info icon from SVG)
    - Display heading "Account Pending Approval"
    - Display message explaining approval process
    - Include "Return to Login" button linking to "/"
    - Add help text: "Questions? Contact your administrator for assistance."
    - Display step-by-step status list (account created, review pending, etc.)
    - _Requirements: 12.2, 12.3_
  
  - [ ] 7.2 Create ApprovalPending.css styles
    - Style approval-pending-container, approval-pending-card
    - Style approval-pending-icon with amber color (#f59e0b)
    - Style approval-pending-message with proper spacing
    - Style approval-steps list
    - Match auth page styles for consistency
    - _Requirements: 12.2_

- [ ] 8. Update registration flow to redirect to approval pending
  - [ ] 8.1 Modify Register.jsx navigation logic
    - Check if authData.user.status === 'pending' after registration
    - Navigate to '/approval-pending' for pending users
    - Keep existing verify navigation as fallback
    - _Requirements: 2.5, 12.1_
  
  - [ ] 8.2 Add /approval-pending route to App.jsx
    - Import ApprovalPending component
    - Add Route for /approval-pending path
    - Place route in public routes section (no ProtectedRoute)
    - _Requirements: 12.1_

- [ ] 9. Update login page for status-specific error messages
  - [ ] 9.1 Modify Landing.jsx error display
    - Display API error message directly (already status-specific)
    - Ensure error banner is visible above login form
    - Style error messages for readability
    - _Requirements: 13.1, 13.2, 13.3, 13.4_

- [ ] 10. Update AuthContext for 403 session errors
  - [ ] 10.1 Modify AuthContext.jsx initSession error handling
    - Catch any error (401 or 403) during /me call
    - Set user to null for all error types
    - Remove user state on 403 errors (status-based rejection)
    - _Requirements: 18.4_

- [ ] 11. Update ProtectedRoute for pending user redirect
  - [ ] 11.1 Verify ProtectedRoute.jsx behavior
    - Confirm that null user redirects to login page
    - Ensure pending/disabled/rejected users (who cannot authenticate) see login
    - _Requirements: 12.5_

- [ ] 12. Add status display to User Management page
  - [ ] 12.1 Create StatusBadge component in AdminOverview.jsx
    - Create inline StatusBadge component or separate file
    - Define status configurations (pending, active, disabled, rejected)
    - Map status to label and CSS class
    - Apply appropriate badge styling
    - _Requirements: 5.1, 5.2, 5.5_
  
  - [ ] 12.2 Add status column to user table
    - Add Status column header in table
    - Render StatusBadge component for each user
    - Ensure status is included in user data from API
    - _Requirements: 5.4_
  
  - [ ] 12.3 Add status badge styles to AdminOverview.css
    - Style .status-badge base class
    - Style .status-badge-pending (amber background)
    - Style .status-badge-active (green background)
    - Style .status-badge-disabled (gray background)
    - Style .status-badge-rejected (red background)
    - Ensure WCAG AA color contrast compliance
    - _Requirements: 5.3_

- [ ] 13. Implement status filtering in User Management
  - [ ] 13.1 Add status filter state and UI
    - Add statusFilter state (default 'all')
    - Create filter buttons: All, Pending, Active, Disabled, Rejected
    - Apply active class to selected filter button
    - _Requirements: 6.1, 6.5_
  
  - [ ] 13.2 Implement filter logic
    - Filter users array based on statusFilter state
    - Display only matching users when filter is active
    - Display all users when 'all' filter is selected
    - _Requirements: 6.2, 6.3, 6.4_
  
  - [ ] 13.3 Add filter button styles
    - Style .status-filters container
    - Style .filter-btn base class
    - Style .filter-btn.active for selected filter
    - Add hover states
    - _Requirements: 6.5_
  
  - [ ] 13.4 Preserve filter on refetch
    - Ensure filter state persists after approval/rejection actions
    - Maintain selected filter when user list refreshes
    - _Requirements: 6.6_

- [ ] 14. Implement approval and rejection actions
  - [ ] 14.1 Add approval handler to AdminOverview.jsx
    - Create handleApproveUser(userId) function
    - Call PATCH /api/admin/users/:userId with {status: 'active'}
    - Display success message "User approved" on success
    - Display error message on failure
    - Refetch user list after successful approval
    - _Requirements: 7.1, 7.2, 7.3, 7.4_
  
  - [ ] 14.2 Add rejection handler to AdminOverview.jsx
    - Create handleRejectUser(userId) function
    - Call PATCH /api/admin/users/:userId with {status: 'rejected'}
    - Display success message "User rejected" on success
    - Display error message on failure
    - Refetch user list after successful rejection
    - _Requirements: 8.1, 8.2, 8.3_
  
  - [ ] 14.3 Add Approve and Reject buttons to table
    - Show Approve and Reject buttons only for pending users
    - Add aria-label for accessibility
    - Style buttons with appropriate colors (green for approve, red for reject)
    - _Requirements: 7.5, 8.5_
  
  - [ ] 14.4 Add approval button styles
    - Style .btn-approve (green background)
    - Style .btn-reject (red background)
    - Add hover states
    - Ensure touch targets are 44x44px minimum
    - _Requirements: 17.2_

- [ ] 15. Implement admin self-protection in UI
  - [ ] 15.1 Disable self-modification controls
    - Compare account.id with user.user_id from useAuth
    - Disable Edit button for current admin user
    - Disable Disable button for current admin user
    - Disable Delete button for current admin user
    - Add disabled styling to buttons
    - _Requirements: 11.3_

- [ ] 16. Implement loading and error states
  - [ ] 16.1 Add loading states for approval actions
    - Disable action buttons during API call
    - Show loading indicator or text ("Approving...")
    - Re-enable buttons after completion
    - _Requirements: 16.1, 16.2, 16.3_
  
  - [ ] 16.2 Verify error banner display
    - Ensure mutation errors appear in page banner
    - Ensure modal errors appear inside modal (not behind backdrop)
    - Test error display with "Try Again" button
    - _Requirements: 16.3, 16.5_

- [ ] 17. Implement responsive design for mobile
  - [ ] 17.1 Test User Management on mobile viewports
    - Test at 375px, 768px, 1024px widths
    - Verify table is horizontally scrollable or stacks on mobile
    - Verify filter buttons wrap and remain usable
    - Verify action buttons are tappable (44x44px)
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5_
  
  - [ ] 17.2 Test ApprovalPending page on mobile
    - Verify layout is responsive on mobile viewports
    - Verify text is readable without horizontal scroll
    - Verify button is tappable

- [ ] 18. Checkpoint - Frontend implementation complete
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 19. Run database migration
  - [ ] 19.1 Execute migration on development database
    - Run add_user_status_column.sql migration script
    - Verify status column exists with CHECK constraint
    - Verify all existing users have status='active'
    - _Requirements: 14.1, 14.2, 14.4_
  
  - [ ] 19.2 Test rollback script
    - Execute rollback_user_status_column.sql on test database
    - Verify status column is removed cleanly
    - Re-run migration to verify idempotency
    - _Requirements: 14.6_

- [ ] 20. End-to-end testing
  - [ ]* 20.1 Test registration and approval flow
    - Register new user account
    - Verify redirect to /approval-pending screen
    - Verify pending user cannot log in (403 error)
    - Admin approves pending user
    - Verify approved user can log in successfully
    - _Requirements: 2.1, 2.5, 3.1, 7.2, 7.3, 12.1, 12.2, 13.1_
  
  - [ ]* 20.2 Test registration and rejection flow
    - Register new user account
    - Admin rejects pending user
    - Verify rejected user cannot log in (403 with rejection message)
    - _Requirements: 8.2, 8.3_
  
  - [ ]* 20.3 Test mid-session disable flow
    - Active user logs in successfully
    - Admin disables user account
    - User attempts authenticated request
    - Verify 403 error and redirect to login
    - _Requirements: 18.1, 18.2, 18.4_
  
  - [ ]* 20.4 Test admin self-protection
    - Admin attempts to disable own account via UI
    - Verify Edit/Disable/Delete buttons are disabled
    - Admin attempts PATCH on own account via API directly
    - Verify 400 error "Cannot modify your own account status"
    - _Requirements: 11.1, 11.2, 11.3_
  
  - [ ]* 20.5 Test status filtering
    - Navigate to User Management page
    - Click each filter (All, Pending, Active, Disabled, Rejected)
    - Verify correct users displayed for each filter
    - Perform approval action and verify filter persists
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.6_
  
  - [ ]* 20.6 Test existing user preservation
    - Verify existing active users can log in after deployment
    - Verify existing admin users can access admin panel
    - Verify dashboard, upload, and evaluation workflows work
    - _Requirements: 20.1, 20.2, 20.4_

- [ ] 21. Final verification and documentation
  - [ ] 21.1 Verify all acceptance criteria are met
    - Review requirements document
    - Confirm all 20 requirements are implemented
    - Document any deferred optional requirements (audit logging)
  
  - [ ] 21.2 Update API documentation
    - Document status field in user object schema
    - Document PATCH /api/admin/users/:userId status parameter
    - Document new 403 error responses for authentication endpoints
  
  - [ ] 21.3 Create deployment checklist
    - Document migration steps
    - Document verification queries
    - Document rollback procedure
    - Prepare admin communication (training on approval workflow)

## Notes

- Tasks marked with `*` are optional test tasks that validate correctness but can be skipped for faster MVP delivery
- Each task references specific requirements for traceability
- Database migration (task 1) should be executed first in a separate deployment step
- Backend tasks (2-6) can proceed in parallel with frontend tasks (7-18) after migration is complete
- Admin self-protection (task 15) depends on status display being implemented (task 12)
- End-to-end testing (task 20) validates the complete user journey and should be performed before production deployment

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "2.1"] },
    { "id": 1, "tasks": ["2.2", "3.1", "5.1", "7.1"] },
    { "id": 2, "tasks": ["3.2", "3.3", "4.1", "5.2", "5.3", "7.2", "8.1"] },
    { "id": 3, "tasks": ["3.4", "4.2", "5.4", "8.2", "9.1", "10.1"] },
    { "id": 4, "tasks": ["11.1", "12.1", "13.1"] },
    { "id": 5, "tasks": ["12.2", "13.2", "14.1", "14.2"] },
    { "id": 6, "tasks": ["12.3", "13.3", "13.4", "14.3", "14.4", "15.1"] },
    { "id": 7, "tasks": ["16.1", "16.2", "17.1", "17.2"] },
    { "id": 8, "tasks": ["19.1"] },
    { "id": 9, "tasks": ["19.2", "20.1", "20.2", "20.3", "20.4", "20.5", "20.6"] },
    { "id": 10, "tasks": ["21.1", "21.2", "21.3"] }
  ]
}
```
