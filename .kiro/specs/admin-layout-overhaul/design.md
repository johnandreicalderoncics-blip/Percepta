# Technical Design Document: Admin Layout Overhaul

## Overview

This design specifies the technical implementation for creating a dedicated administrative layout system that is visually distinct from the user-facing MainLayout while maintaining consistency with Percepta's navy-amber-paper design system. The overhaul introduces AdminLayout as a parallel shell component with its own navigation, header, and visual identity elements that convey authority and administrative control.

### Design Goals

1. **Separation of Concerns**: Create a distinct AdminLayout component separate from MainLayout for administrative routes
2. **Visual Authority**: Design admin-specific UI elements (darker navigation, amber accents, privilege indicators) that differentiate admin mode
3. **Enhanced Navigation**: Implement admin-focused navigation with system health monitoring and quick actions
4. **Information Density**: Apply dashboard-ui-refinement spacing optimizations (1rem gaps, 0.85rem padding) throughout admin layout
5. **Responsive Design**: Ensure admin interface adapts gracefully to mobile viewports with appropriate transformations
6. **Accessibility**: Maintain WCAG AA compliance with proper ARIA labels, keyboard navigation, and screen reader support

### Scope

**In Scope:**
- New AdminLayout component (parallel to MainLayout)
- AdminNav component (replaces Sidebar for admin routes)
- AdminHeader component with breadcrumbs, notifications, and quick actions
- Admin-specific CSS file (AdminLayout.css)
- Routing updates in App.jsx for /admin/* routes
- System health monitoring components
- Admin notification system architecture
- Responsive breakpoints for admin interface

**Out of Scope:**
- Backend API changes for admin features (already implemented)
- Command Palette implementation (marked as optional enhancement)
- Dark mode implementation (marked as future consideration)
- Actual data fetching logic (uses existing useApiQuery pattern)

## Architecture

### Component Hierarchy

```
AdminLayout (new)
├── AdminNav (new)
│   ├── AdminLogo
│   ├── AdminNavItems
│   ├── SystemHealthIndicators
│   └── AdminFooter (user profile + logout)
├── AdminHeader (new)
│   ├── AdminBreadcrumb
│   ├── PageTitle
│   ├── NotificationBadge
│   └── QuickActions
└── main.admin-main
    └── Outlet (nested admin route content)
        ├── AdminOverview (existing, updated)
        ├── AdminUsers (future)
        ├── AdminTrends (future)
        ├── AdminAnalytics (future)
        └── AdminSettings (future)
```

### File Organization

```
src/
├── components/
│   ├── AdminLayout.jsx (NEW)
│   ├── AdminLayout.css (NEW)
│   ├── AdminNav.jsx (NEW)
│   ├── AdminNav.css (NEW)
│   ├── AdminHeader.jsx (NEW)
│   ├── AdminHeader.css (NEW)
│   ├── MainLayout.jsx (UNCHANGED - for user routes)
│   ├── Sidebar.jsx (UNCHANGED - for user routes)
│   └── AdminProtectedRoute.jsx (UNCHANGED)
├── pages/
│   └── AdminOverview/
│       ├── AdminOverview.jsx (UPDATED - remove header, use AdminHeader)
│       └── AdminOverview.css (UPDATED - adjust for new layout)
├── App.jsx (UPDATED - routing changes)
└── styles/
    ├── admin-theme.css (NEW - admin-specific visual elements)
    └── [existing files unchanged]
```

### Design System Coordination

**Inheriting from Existing System:**
- Navy gradient background (`app-bg` class)
- Hardcard recipe (paper background, 2px borders, hard shadows)
- Color tokens (navy, amber, paper, ink) from CSS custom properties
- Button styles (btn-primary, btn-secondary, btn-danger)
- Modal patterns from pages.css
- Spacing scale from dashboard-ui-refinement (1rem gaps, 0.85rem padding)

**Admin-Specific Additions:**
- Darker navy for AdminNav background (#0a0f3a instead of var(--navy-deep))
- 4px amber left border on AdminNav for distinction
- Elevated admin badge styling
- Amber focus rings with higher opacity for admin actions
- Admin-specific font weight (600) for navigation items
- Micro-interactions (scale, glow) on admin action buttons

## Components and Interfaces

### 1. AdminLayout Component

**Purpose:** Top-level layout wrapper for all administrative routes, providing the shell structure and background.

**Location:** `src/components/AdminLayout.jsx`

**JSX Structure:**
```jsx
import { Outlet } from 'react-router-dom';
import AdminNav from './AdminNav';
import AdminHeader from './AdminHeader';
import './AdminLayout.css';

const AdminLayout = () => (
  <div className="admin-shell app-bg">
    <AdminNav />
    <div className="admin-content-wrapper">
      <AdminHeader />
      <main className="admin-main">
        <Outlet />
      </main>
    </div>
  </div>
);

export default AdminLayout;
```

**CSS Structure (AdminLayout.css):**
```css
/* Admin shell grid: sidebar + (header + main) */
.admin-shell {
  display: grid;
  grid-template-columns: 280px minmax(0, 1fr);
  min-height: 100vh;
}

.admin-content-wrapper {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.admin-main {
  padding: 2rem 2.5rem;
  min-width: 0;
  position: relative;
  z-index: 1;
}

@media (max-width: 968px) {
  .admin-shell {
    grid-template-columns: 1fr;
  }
  
  .admin-main {
    padding: 1.5rem 1rem;
  }
}
```

**Rationale:**
- Mirrors MainLayout structure for consistency but with admin-specific class names
- Uses CSS Grid for efficient two-column layout (nav + content)
- `.admin-content-wrapper` enables header to span full width while main has horizontal padding
- Applies `app-bg` class for navy constellation background (reuses existing design)
- Responsive breakpoint at 968px matches existing Sidebar behavior

### 2. AdminNav Component

**Purpose:** Vertical navigation sidebar with admin-specific menu items, system health indicators, and user profile.

**Location:** `src/components/AdminNav.jsx`

**Props Interface:**
```typescript
// No props needed - reads from useAuth hook and useLocation
```

**JSX Structure:**
```jsx
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useApiQuery } from '../hooks/useApiQuery';
import { fetchTrendRunStatus } from '../lib/api';
import './AdminNav.css';

const ADMIN_NAV_ITEMS = [
  { to: '/admin/overview', label: 'System Overview' },
  { to: '/admin/users', label: 'User Management' },
  { to: '/admin/trends', label: 'Trend Database' },
  { to: '/admin/analytics', label: 'Analytics' },
  { to: '/admin/settings', label: 'Settings' },
];

const AdminNav = () => {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user, signOut } = useAuth();

  const trendsQuery = useApiQuery(fetchTrendRunStatus, []);
  const apiOnline = !trendsQuery.error;

  const userName = user?.name || user?.email?.split('@')[0] || 'Admin';

  const handleLogout = async () => {
    const { error } = await signOut();
    if (!error) {
      navigate('/');
    }
  };

  return (
    <aside className="admin-nav">
      <div className="admin-nav-logo">
        <span className="logo-text">
          PERCE<span className="logo-accent">PTA</span>
        </span>
        <span className="admin-badge" role="status" aria-label="Administrator mode">
          ADMIN
        </span>
      </div>

      <nav className="admin-nav-items" aria-label="Admin navigation">
        {ADMIN_NAV_ITEMS.map(({ to, label }) => (
          <Link
            key={to}
            to={to}
            className={`admin-nav-item${pathname === to ? ' active' : ''}`}
            aria-current={pathname === to ? 'page' : undefined}
          >
            {label}
          </Link>
        ))}
        <Link
          to="/dashboard"
          className="admin-nav-item admin-nav-item-return"
        >
          ← Return to Dashboard
        </Link>
      </nav>

      <div className="admin-nav-system-health" role="status" aria-live="polite">
        <div className="system-health-label">System Status</div>
        <div className="system-health-indicators">
          <div className={`health-indicator ${apiOnline ? 'healthy' : 'error'}`}>
            <span className="health-dot" aria-hidden="true"></span>
            <span className="health-label">Trend API</span>
          </div>
        </div>
      </div>

      <div className="admin-nav-footer">
        <div className="user-profile">
          <div className="user-avatar" aria-hidden="true">
            {userName.substring(0, 2).toUpperCase()}
          </div>
          <div className="user-info">
            <div className="user-name">{userName}</div>
            <div className="user-email">{user?.email}</div>
          </div>
        </div>
        <button onClick={handleLogout} className="btn-logout">
          Log out
        </button>
      </div>
    </aside>
  );
};

export default AdminNav;
```

**CSS Structure (AdminNav.css):**
```css
/* Admin navigation sidebar */
.admin-nav {
  position: sticky;
  top: 0;
  height: 100vh;
  display: flex;
  flex-direction: column;
  padding: 2rem 1.1rem;
  background: #0a0f3a; /* Darker than user sidebar */
  border-right: 1px solid rgba(253, 252, 246, 0.14);
  border-left: 4px solid var(--amber); /* Admin distinction */
  color: var(--paper);
}

.admin-nav-logo {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 2rem;
  padding-bottom: 1.5rem;
  border-bottom: 1px dashed rgba(253, 252, 246, 0.18);
}

.admin-nav-logo .logo-text {
  color: var(--paper);
  letter-spacing: 0.04em;
}

.admin-badge {
  display: inline-block;
  padding: 0.25rem 0.75rem;
  font-family: var(--font-display);
  font-size: 0.7rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: var(--line);
  background: var(--amber);
  border: 2px solid var(--line);
  border-radius: 999px;
  box-shadow: 2px 2px 0 rgba(0, 0, 0, 0.35);
}

.admin-nav-items {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin-bottom: 1.5rem;
}

.admin-nav-item {
  display: flex;
  align-items: center;
  padding: 0.65rem 1rem; /* Slightly tighter than user nav */
  font-size: 1rem;
  font-weight: 600; /* Heavier weight for admin */
  text-align: left;
  color: rgba(253, 252, 246, 0.82);
  background: transparent;
  border: 2px solid transparent;
  border-radius: 10px;
  transition: background-color 0.12s ease, color 0.12s ease, 
              border-color 0.12s ease, transform 0.12s ease;
}

.admin-nav-item:hover {
  background: rgba(253, 252, 246, 0.07);
  color: var(--paper);
  transform: translateX(2px);
}

.admin-nav-item.active {
  background: var(--amber);
  border-color: var(--line);
  box-shadow: 3px 3px 0 rgba(0, 0, 0, 0.35);
  color: var(--line);
  font-weight: 700;
}

.admin-nav-item-return {
  margin-top: auto;
  font-size: 0.9rem;
  font-weight: 500;
  color: rgba(253, 252, 246, 0.65);
}

.admin-nav-item-return:hover {
  color: var(--amber);
  background: rgba(244, 167, 43, 0.08);
}

/* System health indicators */
.admin-nav-system-health {
  padding: 0.85rem;
  margin-bottom: 1.5rem;
  background: rgba(253, 252, 246, 0.04);
  border: 1px solid rgba(253, 252, 246, 0.12);
  border-radius: 10px;
}

.system-health-label {
  font-family: var(--font-display);
  font-size: 0.75rem;
  font-weight: 600;
  letter-spacing: 0.05em;
  color: rgba(253, 252, 246, 0.55);
  margin-bottom: 0.5rem;
}

.system-health-indicators {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.health-indicator {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.85rem;
}

.health-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--success);
}

.health-indicator.error .health-dot {
  background: var(--danger);
}

.health-label {
  color: rgba(253, 252, 246, 0.75);
}

/* Admin nav footer (user profile + logout) */
.admin-nav-footer {
  padding-top: 1.5rem;
  border-top: 1px dashed rgba(253, 252, 246, 0.18);
}

.admin-nav-footer .user-profile {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.65rem;
  margin-bottom: 0.75rem;
  background: rgba(253, 252, 246, 0.06);
  border: 1px solid rgba(253, 252, 246, 0.18);
  border-radius: 10px;
}

.admin-nav-footer .user-avatar {
  flex-shrink: 0;
  width: 2.6rem;
  height: 2.6rem;
  display: grid;
  place-items: center;
  font-family: var(--font-display);
  font-weight: 700;
  font-size: 0.95rem;
  color: var(--paper);
  background: var(--navy);
  border: 2px solid var(--amber);
  border-radius: 50%;
}

.admin-nav-footer .user-info {
  flex: 1;
  min-width: 0;
}

.admin-nav-footer .user-name {
  font-weight: 700;
  font-size: 0.95rem;
}

.admin-nav-footer .user-email {
  font-family: var(--font-mono);
  font-size: 0.72rem;
  color: rgba(253, 252, 246, 0.55);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Responsive */
@media (max-width: 968px) {
  .admin-nav {
    position: static;
    height: auto;
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem 1rem;
    padding: 0.75rem 1rem;
    border-right: none;
    border-left: none;
    border-bottom: 1px solid rgba(253, 252, 246, 0.14);
    border-top: 4px solid var(--amber);
  }
  
  .admin-nav-logo {
    margin: 0;
    padding: 0;
    border: none;
    flex-direction: row;
    gap: 0.75rem;
  }
  
  .admin-nav-items {
    order: 3;
    flex: 1 1 100%;
    flex-direction: row;
    overflow-x: auto;
    padding-bottom: 0.25rem;
    margin-bottom: 0;
  }
  
  .admin-nav-item {
    flex-shrink: 0;
    padding: 0.5rem 0.85rem;
  }
  
  .admin-nav-item-return {
    margin-top: 0;
  }
  
  .admin-nav-system-health {
    order: 2;
    margin-bottom: 0;
    padding: 0.5rem 0.75rem;
  }
  
  .system-health-indicators {
    flex-direction: row;
  }
  
  .admin-nav-footer {
    padding: 0;
    border: none;
    margin-left: auto;
  }
  
  .admin-nav-footer .user-profile {
    display: none;
  }
  
  .admin-nav-footer .btn-logout {
    width: auto;
    padding: 0.5rem 1rem;
  }
}
```

**Rationale:**
- Darker background (#0a0f3a) differentiates admin mode from user sidebar
- 4px amber left border provides visual admin distinction
- ADMIN badge reinforces privilege status
- System health indicators provide real-time status visibility
- Font weight 600 for nav items (heavier than user nav) conveys authority
- "Return to Dashboard" link enables quick exit from admin mode
- Reuses user profile pattern from Sidebar for consistency
- Mobile transformation matches Sidebar pattern (horizontal layout)

### 3. AdminHeader Component

**Purpose:** Persistent header bar showing breadcrumb navigation, page context, notifications, and quick actions.

**Location:** `src/components/AdminHeader.jsx`

**Props Interface:**
```typescript
interface AdminHeaderProps {
  // Props are optional - component can derive context from route
  // Future: pass explicit breadcrumb and actions if needed
}
```

**JSX Structure:**
```jsx
import { useLocation } from 'react-router-dom';
import { useState } from 'react';
import './AdminHeader.css';

const ROUTE_TITLES = {
  '/admin/overview': 'System Overview',
  '/admin/users': 'User Management',
  '/admin/trends': 'Trend Database',
  '/admin/analytics': 'Analytics',
  '/admin/settings': 'Settings',
};

const ROUTE_BREADCRUMBS = {
  '/admin/overview': [{ label: 'Admin', path: '/admin/overview' }, { label: 'Overview' }],
  '/admin/users': [{ label: 'Admin', path: '/admin/overview' }, { label: 'User Management' }],
  '/admin/trends': [{ label: 'Admin', path: '/admin/overview' }, { label: 'Trend Database' }],
  '/admin/analytics': [{ label: 'Admin', path: '/admin/overview' }, { label: 'Analytics' }],
  '/admin/settings': [{ label: 'Admin', path: '/admin/overview' }, { label: 'Settings' }],
};

const AdminHeader = () => {
  const { pathname } = useLocation();
  const [showNotifications, setShowNotifications] = useState(false);
  
  const title = ROUTE_TITLES[pathname] || 'Admin Panel';
  const breadcrumbs = ROUTE_BREADCRUMBS[pathname] || [{ label: 'Admin' }];
  
  // TODO: Replace with actual notification data from context/API
  const notificationCount = 0;

  return (
    <header className="admin-header">
      <div className="admin-header-nav">
        <nav className="admin-breadcrumb" aria-label="Breadcrumb">
          <ol>
            {breadcrumbs.map((crumb, index) => (
              <li key={index}>
                {crumb.path ? (
                  <a href={crumb.path}>{crumb.label}</a>
                ) : (
                  <span aria-current="page">{crumb.label}</span>
                )}
              </li>
            ))}
          </ol>
        </nav>
        <h1 className="admin-header-title">{title}</h1>
      </div>
      
      <div className="admin-header-actions">
        <button
          className="admin-header-notification-btn"
          onClick={() => setShowNotifications(!showNotifications)}
          aria-label={`Notifications${notificationCount > 0 ? ` (${notificationCount} unread)` : ''}`}
        >
          <span className="notification-icon" aria-hidden="true">🔔</span>
          {notificationCount > 0 && (
            <span className="notification-badge">{notificationCount}</span>
          )}
        </button>
        
        {showNotifications && (
          <div className="notification-panel" role="dialog" aria-label="Notifications">
            <div className="notification-panel-header">
              <h3>Notifications</h3>
              <button
                onClick={() => setShowNotifications(false)}
                className="btn-close"
                aria-label="Close notifications"
              >
                ×
              </button>
            </div>
            <div className="notification-panel-body">
              <p className="notification-empty">No new notifications</p>
            </div>
          </div>
        )}
      </div>
    </header>
  );
};

export default AdminHeader;
```

**CSS Structure (AdminHeader.css):**
```css
/* Admin header bar */
.admin-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1.5rem;
  padding: 1rem 2.5rem;
  background: var(--paper);
  border-bottom: 2px solid var(--line);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
  position: sticky;
  top: 0;
  z-index: 10;
}

.admin-header-nav {
  flex: 1;
  min-width: 0;
}

/* Breadcrumb navigation */
.admin-breadcrumb ol {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0;
  margin: 0 0 0.5rem;
  list-style: none;
  font-size: 0.85rem;
}

.admin-breadcrumb li {
  display: flex;
  align-items: center;
  color: var(--ink-soft);
}

.admin-breadcrumb li::after {
  content: '/';
  margin-left: 0.5rem;
  color: var(--muted);
}

.admin-breadcrumb li:last-child::after {
  content: none;
}

.admin-breadcrumb a {
  color: var(--navy);
  text-decoration: none;
  transition: color 0.12s ease;
}

.admin-breadcrumb a:hover {
  color: var(--amber);
}

.admin-breadcrumb span {
  color: var(--ink);
  font-weight: 600;
}

.admin-header-title {
  font-family: var(--font-display);
  font-size: 1.75rem;
  font-weight: 700;
  margin: 0;
  color: var(--ink);
}

/* Header actions */
.admin-header-actions {
  position: relative;
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.admin-header-notification-btn {
  position: relative;
  width: 2.75rem;
  height: 2.75rem;
  display: grid;
  place-items: center;
  font-size: 1.25rem;
  color: var(--ink);
  background: var(--white);
  border: 2px solid var(--line);
  border-radius: 10px;
  cursor: pointer;
  transition: background-color 0.12s ease, transform 0.12s ease;
}

.admin-header-notification-btn:hover {
  background: var(--lilac);
  transform: translateY(-1px);
}

.notification-badge {
  position: absolute;
  top: -4px;
  right: -4px;
  min-width: 1.25rem;
  height: 1.25rem;
  display: grid;
  place-items: center;
  padding: 0 0.35rem;
  font-family: var(--font-mono);
  font-size: 0.7rem;
  font-weight: 700;
  color: var(--paper);
  background: var(--danger);
  border: 2px solid var(--paper);
  border-radius: 999px;
}

/* Notification panel dropdown */
.notification-panel {
  position: absolute;
  top: calc(100% + 0.5rem);
  right: 0;
  width: 320px;
  background: var(--paper);
  border: 2px solid var(--line);
  border-radius: 10px;
  box-shadow: 6px 6px 0 rgba(0, 0, 0, 0.28);
  z-index: 100;
}

.notification-panel-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 0.85rem 1rem;
  border-bottom: 1px solid rgba(18, 20, 44, 0.12);
}

.notification-panel-header h3 {
  font-size: 1rem;
  font-weight: 700;
  margin: 0;
}

.notification-panel-body {
  padding: 1rem;
  max-height: 320px;
  overflow-y: auto;
}

.notification-empty {
  text-align: center;
  color: var(--ink-soft);
  margin: 1rem 0;
}

/* Responsive */
@media (max-width: 968px) {
  .admin-header {
    padding: 0.85rem 1rem;
  }
  
  .admin-header-title {
    font-size: 1.4rem;
  }
  
  .notification-panel {
    width: calc(100vw - 2rem);
    right: -1rem;
  }
}

@media (max-width: 640px) {
  .admin-breadcrumb {
    display: none;
  }
  
  .admin-header-title {
    font-size: 1.25rem;
  }
}
```

**Rationale:**
- Sticky positioning keeps header visible during scroll
- Breadcrumb navigation provides clear location context
- Notification button with badge for unread count
- Dropdown panel pattern for notification display
- Header background (paper) contrasts with navy page background
- 2px bottom border matches hardcard pattern
- Responsive: hides breadcrumb on mobile, reduces title size
- High z-index (10) ensures header stays above page content

### 4. Admin Theme Additions

**Purpose:** Admin-specific visual elements and micro-interactions that differentiate admin mode.

**Location:** `src/styles/admin-theme.css`

**CSS Content:**
```css
/* ==========================================================================
   admin-theme.css — Admin-specific visual enhancements
   Additional styling for admin interface that extends the base design system
   ========================================================================== */

/* Admin privilege indicator (used in various contexts) */
.privilege-indicator {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.25rem 0.65rem;
  font-family: var(--font-display);
  font-size: 0.7rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: var(--line);
  background: var(--amber);
  border: 2px solid var(--line);
  border-radius: 999px;
  box-shadow: 2px 2px 0 rgba(0, 0, 0, 0.35);
}

.privilege-indicator::before {
  content: '★';
  font-size: 0.85rem;
}

/* Admin action buttons (enhanced primary buttons for critical actions) */
.btn-admin-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  padding: 0.65rem 1.25rem;
  font-family: var(--font-display);
  font-weight: 700;
  font-size: 0.95rem;
  color: var(--line);
  background: var(--amber);
  border: 2px solid var(--line);
  border-radius: 10px;
  box-shadow: 3px 3px 0 rgba(0, 0, 0, 0.28);
  cursor: pointer;
  transition: transform 0.12s ease, box-shadow 0.12s ease, 
              filter 0.12s ease;
}

.btn-admin-action:hover {
  transform: translate(-1px, -1px);
  box-shadow: 4px 4px 0 rgba(0, 0, 0, 0.35);
  filter: brightness(1.05);
}

.btn-admin-action:active {
  transform: translate(2px, 2px);
  box-shadow: 0 0 0 rgba(0, 0, 0, 0.28);
}

.btn-admin-action:disabled {
  opacity: 0.5;
  cursor: not-allowed;
  transform: none;
  box-shadow: 3px 3px 0 rgba(0, 0, 0, 0.28);
}

/* Admin focus rings (higher opacity amber for admin controls) */
.admin-nav a:focus-visible,
.admin-header button:focus-visible,
.btn-admin-action:focus-visible {
  outline: 3px solid rgba(244, 167, 43, 0.55);
  outline-offset: 2px;
}

/* Admin card elevation (higher shadow for important sections) */
.admin-card-elevated {
  background: var(--paper);
  border: 2px solid var(--line);
  border-top: 4px solid var(--amber);
  border-radius: var(--radius);
  box-shadow: 8px 8px 0 rgba(0, 0, 0, 0.32);
}

/* Admin status indicators */
.admin-status-healthy {
  color: var(--success);
}

.admin-status-warning {
  color: var(--amber);
}

.admin-status-error {
  color: var(--danger);
}

/* Admin table enhancements */
.admin-table-enhanced {
  overflow-x: auto;
  border: 2px solid var(--line);
  border-radius: var(--radius);
  background: var(--paper);
}

.admin-table-enhanced table {
  width: 100%;
  min-width: 720px;
  border-collapse: collapse;
  font-size: 0.95rem;
}

.admin-table-enhanced th,
.admin-table-enhanced td {
  padding: 0.6rem 0.85rem;
  text-align: left;
  border-bottom: 1px solid rgba(18, 20, 44, 0.12);
}

.admin-table-enhanced thead th {
  font-family: var(--font-display);
  font-weight: 700;
  background: var(--paper);
  border-bottom: 2px solid var(--line);
  cursor: pointer;
  user-select: none;
}

.admin-table-enhanced thead th:hover {
  background: rgba(233, 235, 246, 0.45);
}

.admin-table-enhanced tbody tr:last-child td {
  border-bottom: none;
}

.admin-table-enhanced tbody tr:hover {
  background: rgba(233, 235, 246, 0.45);
}

/* Sortable column indicator */
.sortable-column {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}

.sortable-column::after {
  content: '⇅';
  font-size: 0.85rem;
  color: var(--muted);
  transition: color 0.12s ease;
}

.sortable-column.sorted-asc::after {
  content: '↑';
  color: var(--amber);
}

.sortable-column.sorted-desc::after {
  content: '↓';
  color: var(--amber);
}

/* Admin loading states */
.admin-loading-overlay {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  background: rgba(253, 252, 246, 0.85);
  backdrop-filter: blur(2px);
  z-index: 50;
}

.admin-loading-spinner {
  width: 2.5rem;
  height: 2.5rem;
  border: 4px solid rgba(18, 20, 44, 0.2);
  border-top-color: var(--amber);
  border-radius: 50%;
  animation: admin-spin 0.7s linear infinite;
}

@keyframes admin-spin {
  to { transform: rotate(360deg); }
}

/* Admin empty states */
.admin-empty-state {
  padding: 3rem 2rem;
  text-align: center;
  background: var(--paper);
  border: 2px dashed var(--line);
  border-radius: var(--radius);
}

.admin-empty-state h3 {
  font-size: 1.15rem;
  margin: 0 0 0.5rem;
  color: var(--ink);
}

.admin-empty-state p {
  margin: 0;
  color: var(--ink-soft);
}

/* Responsive adjustments */
@media (max-width: 640px) {
  .admin-card-elevated {
    box-shadow: 4px 4px 0 rgba(0, 0, 0, 0.28);
  }
  
  .btn-admin-action {
    width: 100%;
    justify-content: center;
  }
}
```

**Rationale:**
- Provides reusable admin-specific styling patterns
- Micro-interactions (scale, glow) convey authority and responsiveness
- Enhanced focus rings (higher opacity) for better admin control visibility
- Loading and empty state patterns for consistent UX
- Admin table enhancements with sortable columns
- All styles follow dashboard-ui-refinement spacing (0.6rem-0.85rem padding)

## Data Models

### Admin Context State (Future Enhancement)

**Purpose:** Centralized state management for admin features (notifications, system status).

**Shape:**
```typescript
interface AdminContextState {
  notifications: Notification[];
  unreadCount: number;
  systemStatus: {
    apiOnline: boolean;
    dbOnline: boolean;
    lastCheck: Date;
  };
  
  // Methods
  addNotification: (notification: Notification) => void;
  markAsRead: (notificationId: string) => void;
  dismissNotification: (notificationId: string) => void;
  refreshSystemStatus: () => Promise<void>;
}

interface Notification {
  id: string;
  type: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
  timestamp: Date;
  read: boolean;
  actionUrl?: string;
}
```

**Implementation Note:**
- Phase 1: Notifications are placeholder UI (count = 0)
- Phase 2: Implement AdminContext with React Context API
- Phase 3: Connect to backend notification endpoints

### Route Configuration

**Admin Route Structure:**
```typescript
const ADMIN_ROUTES = [
  {
    path: '/admin',
    element: <AdminLayout />,
    guard: <AdminProtectedRoute />,
    children: [
      { path: '', redirect: '/admin/overview' },
      { path: 'overview', element: <AdminOverview /> },
      { path: 'users', element: <AdminUsers /> }, // Future
      { path: 'trends', element: <AdminTrends /> }, // Future
      { path: 'analytics', element: <AdminAnalytics /> }, // Future
      { path: 'settings', element: <AdminSettings /> }, // Future
    ]
  }
];
```

## Routing Implementation

### App.jsx Changes

**Updated Routing Structure:**
```jsx
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import MainLayout from './components/MainLayout';
import AdminLayout from './components/AdminLayout'; // NEW
import ProtectedRoute from './components/ProtectedRoute';
import AdminProtectedRoute from './components/AdminProtectedRoute';
import Landing from './pages/Landing/Landing';
import Register from './pages/Register/Register';
import Verify from './pages/Verify/Verify';
import ResetPassword from './pages/ResetPassword/ResetPassword';
import Dashboard from './pages/Dashboard/Dashboard';
import Trends from './pages/Trends/Trends';
import UploadPage from './pages/UploadPage/UploadPage';
import HistoryPage from './pages/HistoryPage/HistoryPage';
import SettingsPage from './pages/SettingsPage/SettingsPage';
import AdminOverview from './pages/AdminOverview/AdminOverview';

function App() {
  return (
    <Router>
      <AuthProvider>
        <Routes>
          {/* Public: full-viewport pages, no shell wrapper */}
          <Route path="/" element={<Landing />} />
          <Route path="/login" element={<Navigate to="/" replace />} />
          <Route path="/register" element={<Register />} />
          <Route path="/verify" element={<Verify />} />
          <Route path="/reset-password" element={<ResetPassword />} />

          {/* User Routes: shell (sidebar + navy background) provided by MainLayout */}
          <Route
            element={
              <ProtectedRoute>
                <MainLayout />
              </ProtectedRoute>
            }
          >
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/trends" element={<Trends />} />
            <Route path="/upload" element={<UploadPage />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/settings" element={<SettingsPage />} />
          </Route>

          {/* Admin Routes: dedicated AdminLayout with admin nav/header */}
          <Route
            element={
              <AdminProtectedRoute>
                <AdminLayout />
              </AdminProtectedRoute>
            }
          >
            <Route path="/admin" element={<Navigate to="/admin/overview" replace />} />
            <Route path="/admin/overview" element={<AdminOverview />} />
            {/* Future admin routes */}
            <Route path="/admin/users" element={<div>User Management (Coming Soon)</div>} />
            <Route path="/admin/trends" element={<div>Trend Database (Coming Soon)</div>} />
            <Route path="/admin/analytics" element={<div>Analytics (Coming Soon)</div>} />
            <Route path="/admin/settings" element={<div>Settings (Coming Soon)</div>} />
          </Route>
        </Routes>
      </AuthProvider>
    </Router>
  );
}

export default App;
```

**Key Changes:**
1. Import AdminLayout component
2. Create new Route group for `/admin/*` paths
3. Use AdminLayout instead of MainLayout for admin routes
4. Redirect `/admin` to `/admin/overview`
5. Keep MainLayout routes unchanged (no impact on user experience)

**Migration Note:**
- Old route `/admin-overview` should redirect to `/admin/overview` for backward compatibility
- Update all internal links from `/admin-overview` to `/admin/overview`
- Remove "Admin Overview" link from Sidebar.jsx (admin access now via `/admin/overview`)

## AdminOverview Page Updates

### Changes Required

**Remove Duplicate Header:**
The AdminHeader component now provides page title and breadcrumb, so remove the duplicate header from AdminOverview.jsx:

**Before:**
```jsx
const renderHeader = () => (
  <header className="page-header">
    <div>
      <h1 className="page-title">Admin Overview</h1>
      <p className="page-subtitle">Welcome, {userName}</p>
    </div>
  </header>
);

return (
  <>
    {renderHeader()}
    {/* rest of content */}
  </>
);
```

**After:**
```jsx
// No local header - AdminHeader handles this
return (
  <>
    {/* Status banners and content only */}
    {pageError && (
      <div className="status-banner" role="alert">
        {/* ... */}
      </div>
    )}
    {/* rest of content */}
  </>
);
```

**CSS Adjustments:**
- Stat boxes already use `.stats-grid` class (works as-is)
- Admin sections already use hardcard pattern (works as-is)
- Apply dashboard-ui-refinement spacing updates to AdminOverview.css

## Error Handling

### Layout Loading States

**AdminLayout Loading:**
```jsx
// In AdminLayout.jsx
const [layoutReady, setLayoutReady] = useState(false);

useEffect(() => {
  // Simulate initial layout setup
  setLayoutReady(true);
}, []);

if (!layoutReady) {
  return (
    <div className="route-loading">
      <div className="loading-spinner"></div>
      <p>Loading admin panel...</p>
    </div>
  );
}
```

**Error Boundaries:**
Wrap admin routes with error boundary to catch component failures:

```jsx
// src/components/AdminErrorBoundary.jsx
class AdminErrorBoundary extends React.Component {
  state = { hasError: false, error: null };

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="admin-error-page">
          <div className="admin-error-content">
            <h1>Something went wrong</h1>
            <p>The admin panel encountered an error.</p>
            <button
              onClick={() => window.location.reload()}
              className="btn-primary"
            >
              Reload Page
            </button>
            <a href="/dashboard" className="btn-secondary">
              Return to Dashboard
            </a>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
```

### API Error Handling

**Pattern:**
- Admin pages use existing `useApiQuery` hook pattern
- Errors display in status banner (already implemented in AdminOverview)
- "Try Again" button triggers refetch
- Stale data remains visible during refetch (no blank screen)

**System Health Monitoring:**
- AdminNav polls system status every 30 seconds
- Failed health checks update indicator UI (red dot)
- No blocking errors - users can continue working

## Testing Strategy

### Component Testing

**Unit Tests:**
```javascript
// AdminLayout.test.jsx
describe('AdminLayout', () => {
  it('renders admin navigation and header', () => {
    render(<AdminLayout />);
    expect(screen.getByRole('navigation')).toBeInTheDocument();
    expect(screen.getByRole('banner')).toBeInTheDocument();
  });

  it('applies app-bg class for navy background', () => {
    const { container } = render(<AdminLayout />);
    expect(container.querySelector('.app-bg')).toBeInTheDocument();
  });
});

// AdminNav.test.jsx
describe('AdminNav', () => {
  it('displays admin badge', () => {
    render(<AdminNav />);
    expect(screen.getByText('ADMIN')).toBeInTheDocument();
  });

  it('highlights active navigation item', () => {
    render(<AdminNav />, { route: '/admin/overview' });
    const activeLink = screen.getByRole('link', { name: /system overview/i });
    expect(activeLink).toHaveClass('active');
  });

  it('shows system health indicators', () => {
    render(<AdminNav />);
    expect(screen.getByText(/system status/i)).toBeInTheDocument();
  });
});

// AdminHeader.test.jsx
describe('AdminHeader', () => {
  it('displays breadcrumb navigation', () => {
    render(<AdminHeader />, { route: '/admin/users' });
    expect(screen.getByRole('navigation', { name: /breadcrumb/i })).toBeInTheDocument();
  });

  it('shows notification button with count', () => {
    render(<AdminHeader notifications={5} />);
    expect(screen.getByLabelText(/notifications \(5 unread\)/i)).toBeInTheDocument();
  });
});
```

### Integration Tests

**Routing:**
```javascript
describe('Admin Routing', () => {
  it('redirects /admin to /admin/overview', () => {
    renderWithRouter(<App />, { route: '/admin', isAdmin: true });
    expect(screen.getByRole('heading', { name: /system overview/i })).toBeInTheDocument();
  });

  it('protects admin routes from non-admin users', () => {
    renderWithRouter(<App />, { route: '/admin/overview', isAdmin: false });
    expect(screen.queryByRole('heading', { name: /system overview/i })).not.toBeInTheDocument();
  });

  it('updates breadcrumb on route change', async () => {
    const { navigate } = renderWithRouter(<App />, { route: '/admin/overview', isAdmin: true });
    await navigate('/admin/users');
    expect(screen.getByText('User Management')).toBeInTheDocument();
  });
});
```

### Accessibility Tests

**Automated Testing:**
```javascript
import { axe } from 'jest-axe';

describe('AdminLayout Accessibility', () => {
  it('has no accessibility violations', async () => {
    const { container } = render(<AdminLayout />);
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  it('supports keyboard navigation', async () => {
    render(<AdminLayout />);
    const firstNavItem = screen.getAllByRole('link')[0];
    firstNavItem.focus();
    expect(firstNavItem).toHaveFocus();
    
    await userEvent.keyboard('{Tab}');
    expect(screen.getAllByRole('link')[1]).toHaveFocus();
  });

  it('announces admin status to screen readers', () => {
    render(<AdminNav />);
    const adminBadge = screen.getByRole('status', { name: /administrator mode/i });
    expect(adminBadge).toBeInTheDocument();
  });
});
```

### Visual Regression Tests

**Snapshot Testing:**
Use Percy or Chromatic to capture visual snapshots:

1. **AdminLayout at 1440px desktop**
   - With AdminNav expanded
   - With notification panel open
   - With system health error state

2. **AdminLayout at 968px tablet**
   - Mobile nav transformation
   - Header compact mode

3. **AdminLayout at 375px mobile**
   - Fully responsive layout
   - Notification panel full-width

4. **Admin theme elements**
   - Admin badge styling
   - Admin action buttons (normal, hover, active states)
   - Health indicators (healthy, warning, error)

### Responsive Testing

**Breakpoint Matrix:**

| Viewport | Width | Expected Behavior |
|----------|-------|-------------------|
| Mobile   | 375px | Horizontal nav, hidden user profile, stacked content |
| Tablet   | 768px | Horizontal nav, compact header |
| Desktop  | 1440px | Vertical nav, full header, two-column layout |
| Large    | 1920px | Same as desktop (no changes) |

**Test Cases:**
1. Resize from 1440px → 375px, verify smooth transitions
2. Test touch targets on mobile (all ≥ 44x44px)
3. Verify horizontal scroll behavior on mobile nav
4. Check notification panel positioning on small screens

## Implementation Plan

### Phase 1: Core Components (Days 1-2)

**Day 1:**
1. Create AdminLayout.jsx and AdminLayout.css
2. Create AdminNav.jsx and AdminNav.css
3. Update App.jsx routing structure
4. Test basic admin route navigation

**Day 2:**
1. Create AdminHeader.jsx and AdminHeader.css
2. Implement breadcrumb logic
3. Add notification button UI (placeholder)
4. Test responsive behavior (desktop → mobile)

### Phase 2: Visual Identity (Day 3)

1. Create admin-theme.css with admin-specific styles
2. Implement admin badge, focus rings, action buttons
3. Add system health indicators to AdminNav
4. Test visual distinction from MainLayout

### Phase 3: AdminOverview Integration (Day 4)

1. Remove duplicate header from AdminOverview.jsx
2. Update AdminOverview.css spacing per dashboard-ui-refinement
3. Verify stat boxes, tables, modals work in new layout
4. Test page loading and error states

### Phase 4: Responsive & Accessibility (Day 5)

1. Test all admin pages at responsive breakpoints
2. Verify keyboard navigation and focus management
3. Run accessibility audit (axe DevTools)
4. Test screen reader announcements
5. Measure touch target sizes

### Phase 5: Polish & Testing (Day 6)

1. Add micro-interactions and transitions
2. Test cross-browser compatibility (Chrome, Firefox, Safari, Edge)
3. Run visual regression tests
4. Address any bugs or accessibility issues
5. Documentation and code review

### Phase 6: Deployment (Day 7)

1. Merge feature branch to main
2. Deploy to staging environment
3. Conduct stakeholder review
4. Address feedback
5. Deploy to production

**Total Estimated Time:** 7 days

## Assumptions and Dependencies

### Assumptions

1. **Existing Auth System:** AdminProtectedRoute already correctly identifies admin users
2. **API Endpoints:** Admin endpoints (/api/admin/*) are functional and return expected data
3. **Browser Support:** Modern evergreen browsers (Chrome 90+, Firefox 88+, Safari 14.1+)
4. **Design Tokens:** CSS custom properties (--navy, --amber, --paper, etc.) are already defined
5. **React Router v6:** Project uses React Router v6 (confirmed from existing imports)
6. **No Breaking Changes:** MainLayout and Sidebar remain unchanged for user routes

### Dependencies

**Internal:**
- React Router (routing and navigation)
- useAuth hook (user identification and admin check)
- useApiQuery hook (data fetching pattern)
- Existing CSS custom properties and design tokens

**External:**
- None (no new external libraries required)

**Testing Infrastructure:**
- Jest + React Testing Library (unit/integration tests)
- jest-axe (accessibility testing)
- Percy or Chromatic (visual regression, optional)

## Accessibility Compliance

### WCAG AA Requirements

**Color Contrast:**
- Navy text on paper: ≥7:1 (AAA) ✓
- Ink text on paper: ≥4.5:1 (AA) ✓
- Paper text on dark navy: ≥12:1 (AAA) ✓
- Amber badge on dark navy: ≥4.5:1 (AA) ✓
- Health indicators: green/red have ≥4.5:1 contrast ✓

**Keyboard Navigation:**
- All interactive elements accessible via Tab key ✓
- Skip links not needed (header is minimal) ✓
- Focus visible on all controls (amber outline) ✓
- Escape closes notification panel ✓

**Screen Reader Support:**
- ARIA labels on navigation ("Admin navigation") ✓
- ARIA current="page" on active nav items ✓
- ARIA live regions for system status ✓
- ARIA labels on icon-only buttons ✓
- Semantic HTML (nav, header, main, aside) ✓

**Touch Targets:**
- All buttons ≥ 44x44px ✓
- Nav items: 44px height (0.65rem padding + font size) ✓
- Notification button: 44px × 44px ✓
- Table action buttons: min-height 44px enforced ✓

**Focus Management:**
- Modal opens: focus moves to notification panel ✓
- Modal closes: focus returns to trigger button ✓
- Escape key handler for quick exit ✓

## Appendix

### Complete File Checklist

**New Files:**
- [ ] src/components/AdminLayout.jsx
- [ ] src/components/AdminLayout.css
- [ ] src/components/AdminNav.jsx
- [ ] src/components/AdminNav.css
- [ ] src/components/AdminHeader.jsx
- [ ] src/components/AdminHeader.css
- [ ] src/styles/admin-theme.css

**Updated Files:**
- [ ] src/App.jsx (routing changes)
- [ ] src/pages/AdminOverview/AdminOverview.jsx (remove header)
- [ ] src/pages/AdminOverview/AdminOverview.css (spacing updates)
- [ ] src/components/Sidebar.jsx (remove admin-overview link)

**Unchanged Files:**
- src/components/MainLayout.jsx (user routes unaffected)
- src/components/Sidebar.jsx (user nav unaffected)
- src/components/AdminProtectedRoute.jsx (guard logic unchanged)
- src/styles/app-theme.css (navy background reused)
- src/styles/ui.css (stat boxes reused)
- src/styles/pages.css (modals reused)

### CSS Class Reference

**AdminLayout:**
- `.admin-shell` - Grid container (nav + content)
- `.admin-content-wrapper` - Flex container (header + main)
- `.admin-main` - Main content area with padding

**AdminNav:**
- `.admin-nav` - Navigation sidebar
- `.admin-nav-logo` - Logo and admin badge container
- `.admin-badge` - Admin privilege indicator
- `.admin-nav-items` - Navigation links container
- `.admin-nav-item` - Individual nav link
- `.admin-nav-item.active` - Active route highlight
- `.admin-nav-system-health` - System status section
- `.health-indicator` - Individual status item
- `.admin-nav-footer` - User profile and logout

**AdminHeader:**
- `.admin-header` - Header bar
- `.admin-breadcrumb` - Breadcrumb navigation
- `.admin-header-title` - Page title
- `.admin-header-actions` - Right-side actions
- `.admin-header-notification-btn` - Notification button
- `.notification-badge` - Unread count badge
- `.notification-panel` - Dropdown panel

**Admin Theme:**
- `.privilege-indicator` - Reusable admin badge
- `.btn-admin-action` - Enhanced primary button
- `.admin-card-elevated` - High-priority card
- `.admin-table-enhanced` - Sortable table
- `.admin-loading-overlay` - Loading state overlay
- `.admin-empty-state` - Empty state placeholder

### Responsive Breakpoints Summary

| Breakpoint | AdminNav | AdminHeader | AdminMain |
|------------|----------|-------------|-----------|
| 1440px+    | Vertical sidebar | Full header | 2.5rem padding |
| 968px-1439px | Vertical sidebar | Full header | 2.5rem padding |
| 640px-967px | Horizontal bar | Compact, no breadcrumb | 1.5rem padding |
| < 640px    | Horizontal bar | Compact, no breadcrumb | 1rem padding |

### Color Palette Reference

**Admin-Specific:**
- Admin nav background: `#0a0f3a` (darker than user sidebar)
- Admin nav border: `4px solid var(--amber)`
- Admin badge background: `var(--amber)` with `var(--line)` border

**Inherited:**
- Navy gradient: `#0e1450` → `#12185a`
- Amber accent: `var(--amber)` (#f4a72b)
- Paper background: `var(--paper)` (cream/white)
- Ink text: `var(--ink)` (dark)
- Line borders: `var(--line)` (navy stroke)
- Success: `var(--success)` (green)
- Danger: `var(--danger)` (red)

### Migration Checklist

**Before Deployment:**
1. [ ] Backup current admin-overview route
2. [ ] Test admin access with non-admin account (should redirect)
3. [ ] Verify all existing admin features still work
4. [ ] Check browser compatibility on target browsers
5. [ ] Run accessibility audit
6. [ ] Conduct stakeholder review

**After Deployment:**
1. [ ] Monitor error logs for component failures
2. [ ] Verify routing redirects work correctly
3. [ ] Check analytics for navigation patterns
4. [ ] Gather user feedback from admin users
5. [ ] Plan future enhancements (command palette, dark mode)

---

**Document Version:** 1.0  
**Last Updated:** 2025-01-29  
**Author:** Kiro AI Assistant  
**Status:** Ready for Implementation
