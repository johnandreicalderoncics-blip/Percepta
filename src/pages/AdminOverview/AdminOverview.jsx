import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useApiQuery } from '../../hooks/useApiQuery';
import { fetchTrendRunStatus, toFriendlyError } from '../../lib/api';
import '../../styles/pages.css';
import './AdminOverview.css';

const formatDate = (value) =>
  value
    ? new Date(value).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : '—';

const formatStatus = (status) =>
  status.charAt(0).toUpperCase() + status.slice(1).replace('_', ' ');

const AdminOverview = ({ mode = 'overview' }) => {
  const { user } = useAuth();
  const [notice, setNotice] = useState('');
  const [mutationError, setMutationError] = useState(null);
  const [showAddUserModal, setShowAddUserModal] = useState(false);
  const [showEditUserModal, setShowEditUserModal] = useState(false);
  const [editUserData, setEditUserData] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [statusActionUserId, setStatusActionUserId] = useState(null);
  const [trendRefreshState, setTrendRefreshState] = useState('idle');

  const addDialogRef = useRef(null);
  const editDialogRef = useRef(null);
  const deleteDialogRef = useRef(null);
  const refreshTrendsRef = useRef(null);

  // User management goes through the backend's admin endpoints, authorized
  // by the session cookie (the backend rejects non-admins with 403).
  const adminRequest = async (method = 'GET', path = '/users', body) => {
    const response = await fetch(`/api/admin${path}`, {
      method,
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || 'The admin user service is unavailable.');
    }
    return data;
  };

  // Reads go through the shared loader hook, the same pattern as Dashboard:
  // stale data stays visible while a refetch runs, so mutations never blank
  // the page and a failed fetch shows a banner over the real sections
  // instead of fabricated fallback rows.
  const usersQuery = useApiQuery(async () => {
    const data = await adminRequest();
    return (data.users || []).map((account) => ({
      id: account.user_id,
      email: account.email,
      full_name: account.name || '',
      role: account.role || 'user',
      status: account.status || 'unknown',
      created_at: account.consent_at || 'Unknown'
    }));
  }, [user?.user_id]);

  const trendsQuery = useApiQuery(fetchTrendRunStatus, []);

  const users = usersQuery.data || [];
  const filteredUsers = users
    .filter((account) => statusFilter === 'all' || account.status === statusFilter)
    .sort((a, b) => {
      if (a.status === 'pending' && b.status !== 'pending') return -1;
      if (a.status !== 'pending' && b.status === 'pending') return 1;
      return a.email.localeCompare(b.email);
    });
  const run = trendsQuery.data?.run || null;
  const trendTotal = trendsQuery.data
    ? trendsQuery.data.counts.audio +
      trendsQuery.data.counts.hashtag +
      trendsQuery.data.counts.keyword
    : null;

  // Honest system status: every value comes from a real API response. Where
  // no data source exists (dataset size, partner integration, collection
  // schedule) the UI says so instead of showing an invented number.
  const trendApiOnline = !trendsQuery.error;
  const showOverview = mode === 'overview';
  const showUsers = mode === 'users';
  const showTrends = mode === 'trends';

  const pageError = mutationError
    ? toFriendlyError(mutationError)
    : usersQuery.error
      ? toFriendlyError(usersQuery.error)
      : null;

  const handleTryAgain = () => {
    setMutationError(null);
    usersQuery.refetch();
    if (!trendsQuery.data && trendsQuery.error) trendsQuery.refetch();
  };

  // Handle adding a new user (the backend hashes the password)
  const handleAddUser = async (userData) => {
    try {
      await adminRequest('POST', '/users', {
        email: userData.email,
        password: userData.password,
        name: userData.full_name,
        role: userData.role
      });
      setNotice('User created.');
      setMutationError(null);
      setShowAddUserModal(false);
      usersQuery.refetch(); // Refresh list
    } catch (err) {
      setMutationError(err);
    }
  };

  // Handle updating a user (name and role; email/password are not editable)
  const handleUpdateUser = async (userId, updates) => {
    try {
      await adminRequest('PATCH', `/users/${userId}`, {
        name: updates.full_name,
        role: updates.role
      });
      setNotice('User updated.');
      setMutationError(null);
      setShowEditUserModal(false);
      usersQuery.refetch(); // Refresh list
    } catch (err) {
      setMutationError(err);
    }
  };

  // Handle disabling a user
  const handleDisableUser = async (userId) => {
    try {
      await adminRequest('PATCH', `/users/${userId}`, { status: 'disabled' });
      setNotice('User disabled.');
      setMutationError(null);
      usersQuery.refetch(); // Refresh list
    } catch (err) {
      setMutationError(err);
    }
  };

  // Handle deleting a user (confirmed via the delete modal; the server
  // refuses with 409 when the user still owns videos or evaluations)
  const handleDeleteUser = async (userId) => {
    try {
      await adminRequest('DELETE', `/users/${userId}`);
      setNotice('User deleted.');
      setMutationError(null);
      usersQuery.refetch(); // Refresh list
    } catch (err) {
      setMutationError(err);
    }
  };

  // Handle enabling a user
  const handleEnableUser = async (userId) => {
    try {
      await adminRequest('PATCH', `/users/${userId}`, { status: 'active' });
      setNotice('User enabled.');
      setMutationError(null);
      usersQuery.refetch(); // Refresh list
    } catch (err) {
      setMutationError(err);
    }
  };

  const handleStatusChange = async (userId, status) => {
    setStatusActionUserId(userId);
    try {
      await adminRequest('PATCH', `/users/${userId}`, { status });
      setNotice(status === 'active' ? 'User approved' : 'User rejected');
      setMutationError(null);
      usersQuery.refetch();
    } catch (err) {
      setMutationError(err);
    } finally {
      setStatusActionUserId(null);
    }
  };

  // The collection pipeline (Apify/Firecrawl) is not implemented in the API
  // yet; the button surfaces the server's honest response either way.
  const handleRefreshTrends = async () => {
    setTrendRefreshState('loading');
    try {
      await adminRequest('POST', '/trends/refresh');
      setTrendRefreshState('idle');
      setNotice('Trend collection refresh started.');
      setMutationError(null);
      trendsQuery.refetch();
    } catch (err) {
      setTrendRefreshState('idle');
      setMutationError(err);
    }
  };

  useEffect(() => {
    refreshTrendsRef.current = handleRefreshTrends;
  });

  // AdminHeader actions remain available from every admin route and use
  // browser events to invoke the existing page-level handlers.
  useEffect(() => {
    const handleAddUserAction = () => {
      setMutationError(null);
      setShowAddUserModal(true);
    };
    const handleRefreshAction = () => {
      refreshTrendsRef.current?.();
    };
    window.addEventListener('admin:add-user', handleAddUserAction);
    window.addEventListener('admin:refresh-trends', handleRefreshAction);
    return () => {
      window.removeEventListener('admin:add-user', handleAddUserAction);
      window.removeEventListener('admin:refresh-trends', handleRefreshAction);
    };
  }, []);

  // Focus moves into an opened dialog so keyboard users are not left behind.
  useEffect(() => {
    if (showAddUserModal) addDialogRef.current?.focus();
    else if (showEditUserModal) editDialogRef.current?.focus();
    else if (deleteTarget) deleteDialogRef.current?.focus();
  }, [showAddUserModal, showEditUserModal, deleteTarget]);

  // Escape closes whichever dialog is open.
  useEffect(() => {
    if (!showAddUserModal && !showEditUserModal && !deleteTarget) return undefined;
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      setShowAddUserModal(false);
      setShowEditUserModal(false);
      setDeleteTarget(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showAddUserModal, showEditUserModal, deleteTarget]);

  // Full-page spinner only before the first data arrives; later refetches
  // keep the page rendered because useApiQuery preserves stale data.
  if (
    (showUsers && usersQuery.loading && !usersQuery.data) ||
    (showTrends && trendsQuery.loading && !trendsQuery.data) ||
    (showOverview && (usersQuery.loading || trendsQuery.loading) && (!usersQuery.data || !trendsQuery.data))
  ) {
    return (
      <div className="page-loading" role="status" aria-live="polite">
        <div className="loading-spinner"></div>
        <p>Loading admin overview...</p>
      </div>
    );
  }

  return (
    <>
      {pageError && (
        <div className="status-banner" role="alert">
          <span>{pageError}</span>
          <button onClick={handleTryAgain} className="btn-secondary">
            Try Again
          </button>
        </div>
      )}

      {notice && (
        <div className="status-banner success" role="status">
          <span>{notice}</span>
          <button
            onClick={() => setNotice('')}
            className="btn-error-close"
            aria-label="Dismiss"
          >
            ×
          </button>
        </div>
      )}

      {showOverview && (
        <div className="stats-grid">
        <div className="stat-box">
          <div className="stat-label">Active Accounts</div>
          <div className="stat-value">{users.length}</div>
          <div className="stat-change neutral">Registered accounts</div>
        </div>
        <div className="stat-box">
          <div className="stat-label">Trend Records</div>
          <div className="stat-value stat-value-sm">
            {trendTotal === null ? '—' : trendTotal}
          </div>
          <div className="stat-change neutral">In latest collection run</div>
        </div>
        <div className="stat-box">
          <div className="stat-label">Last Collection</div>
          <div className="stat-value stat-value-sm">{run ? formatDate(run.run_date) : '—'}</div>
          <div className="stat-change neutral">
            {run ? 'Data pipeline run' : 'No runs recorded'}
          </div>
        </div>
        <div className="stat-box">
          <div className="stat-label">Trend API Status</div>
          <div className="stat-value stat-value-sm">
            {trendApiOnline ? 'Online' : 'Unavailable'}
          </div>
          <div className={`stat-change ${trendApiOnline ? 'positive' : 'negative'}`}>
            Trend database reachability
          </div>
        </div>
        </div>
      )}

      {showOverview && (
        <section className="admin-section admin-overview-links">
          <h2 className="section-title">Administration</h2>
          <p className="section-description">
            Select a section to manage users or inspect the trend database.
          </p>
          <div className="admin-link-grid">
            <Link to="/admin/users" className="admin-link-card">
              <strong>User Management</strong>
              <span>Review, add, update, disable, or delete accounts.</span>
            </Link>
            <Link to="/admin/trends" className="admin-link-card">
              <strong>Trend Database</strong>
              <span>Review collection status and refresh controls.</span>
            </Link>
          </div>
        </section>
      )}

      <div className="admin-content">
        {showTrends && (
          <section className="admin-section trend-management" id="trend-database">
          <div className="admin-section-heading">
            <div>
              <h2 className="section-title">Trend Database Management</h2>
              <p className="section-description">
                Maintain the daily top ten audio, hashtag, and keyword trends for each platform.
              </p>
            </div>
            <button
              onClick={handleRefreshTrends}
              className="btn-primary btn-arrow"
              disabled={trendRefreshState === 'loading'}
            >
              {trendRefreshState === 'loading' ? 'Refreshing...' : 'Run manual refresh'}
            </button>
          </div>
          <div className="trend-status-grid">
            <div>
              <span>Collection schedule</span>
              {/* No schedule data source exists yet; say so honestly. */}
              <strong>Unavailable</strong>
            </div>
            <div>
              <span>Active records</span>
              <strong>{trendTotal === null ? '—' : String(trendTotal)}</strong>
            </div>
            <div>
              <span>Last refresh</span>
              <strong>
                {run
                  ? new Date(run.run_date).toLocaleString()
                  : trendsQuery.error
                    ? 'Unavailable'
                    : 'No runs recorded'}
              </strong>
            </div>
          </div>
          </section>
        )}

        {showUsers && (
          <section className="admin-section">
          <h2 className="section-title">User Management</h2>
          <div className="user-actions">
            <button
              onClick={() => {
                setMutationError(null);
                setShowAddUserModal(true);
              }}
              className="btn-primary"
            >
              Add New User
            </button>
          </div>
          <div className="status-filters" aria-label="Filter users by status">
            {['all', 'pending', 'active', 'disabled', 'rejected'].map((filter) => (
              <button
                key={filter}
                type="button"
                className={`filter-btn ${statusFilter === filter ? 'active' : ''}`}
                onClick={() => setStatusFilter(filter)}
              >
                {filter.charAt(0).toUpperCase() + filter.slice(1)}
              </button>
            ))}
          </div>

          <div className="users-table">
            <table>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Email</th>
                  <th scope="col">Role</th>
                  <th scope="col">Status</th>
                  <th scope="col">Joined</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.length > 0 ? (
                  filteredUsers.map((account) => (
                    <tr key={account.id}>
                      <td>{account.full_name || 'No Name Provided'}</td>
                      <td>{account.email}</td>
                      <td>
                        <span className={`role-badge ${account.role}`}>
                          {account.role.replace('_', ' ')}
                        </span>
                      </td>
                      <td>
                        <span className={`status-badge ${account.status}`}>
                          {formatStatus(account.status)}
                        </span>
                      </td>
                      <td className="mono">
                        {account.created_at === 'Unknown'
                          ? 'Unknown'
                          : new Date(account.created_at).toLocaleDateString()}
                      </td>
                      <td className="user-actions-cell">
                        <button
                          onClick={() => {
                            setMutationError(null);
                            setEditUserData(account);
                            setShowEditUserModal(true);
                          }}
                          className="btn-edit"
                          disabled={account.id === user?.user_id}
                          aria-label={`Edit ${account.email}`}
                        >
                          Edit
                        </button>
                        {account.status === 'pending' ? (
                          <>
                            <button
                              onClick={() => handleStatusChange(account.id, 'active')}
                              className="btn-approve"
                              disabled={statusActionUserId === account.id}
                              aria-label={`Approve ${account.email}`}
                            >
                              {statusActionUserId === account.id ? 'Approving...' : 'Approve'}
                            </button>
                            <button
                              onClick={() => handleStatusChange(account.id, 'rejected')}
                              className="btn-reject"
                              disabled={statusActionUserId === account.id}
                              aria-label={`Reject ${account.email}`}
                            >
                              Reject
                            </button>
                          </>
                        ) : account.status === 'active' ? (
                          <button
                            onClick={() => handleDisableUser(account.id)}
                            className="btn-edit"
                            disabled={account.id === user?.user_id}
                            aria-label={`Disable ${account.email}`}
                          >
                            Disable
                          </button>
                        ) : (
                          <button
                            onClick={() => handleEnableUser(account.id)}
                            className="btn-edit"
                            aria-label={`Enable ${account.email}`}
                          >
                            Enable
                          </button>
                        )}
                        <button
                          onClick={() => setDeleteTarget(account)}
                          className="btn-delete"
                          disabled={account.id === user?.user_id}
                          aria-label={`Delete ${account.email}`}
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan="6" className="no-users">
                      No user accounts found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          </section>
        )}
        {showOverview && <section className="admin-section" id="system-logs">
          <h2 className="section-title">System Logs</h2>
          <p className="section-description">
            No system log feed is available from the current admin API.
          </p>
        </section>}
      </div>

      {/* Add User Modal */}
      {showAddUserModal && (
        <div className="modal-backdrop" onClick={() => setShowAddUserModal(false)}>
          <div
            className="modal-content"
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-user-title"
            tabIndex={-1}
            ref={addDialogRef}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3 id="add-user-title">Add New User</h3>
              <button
                onClick={() => setShowAddUserModal(false)}
                className="btn-close"
                aria-label="Close dialog"
              >
                ×
              </button>
            </div>
            <div className="modal-body">
              <form onSubmit={(e) => {
                e.preventDefault();
                const formData = new FormData(e.target);
                const userData = {
                  email: formData.get('email'),
                  password: formData.get('password'),
                  full_name: formData.get('full_name'),
                  role: formData.get('role')
                };
                handleAddUser(userData);
              }}>
                <div className="form-group">
                  <label htmlFor="add-email">Email</label>
                  <input
                    type="email"
                    id="add-email"
                    name="email"
                    required
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="add-password">Password</label>
                  <input
                    type="password"
                    id="add-password"
                    name="password"
                    placeholder="Min. 8 letters, uppercase, 1 number"
                    required
                    minLength="8"
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="add-name">Full Name</label>
                  <input
                    type="text"
                    id="add-name"
                    name="full_name"
                    required
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="add-role">Role</label>
                  <select id="add-role" name="role" required>
                    <option value="admin">Admin</option>
                    <option value="user">User</option>
                  </select>
                </div>
                {/* Submission failures (e.g. a duplicate email 409) must be
                    readable inside the dialog — the page banner sits behind
                    the modal backdrop. */}
                {mutationError && (
                  <div className="modal-error" role="alert">
                    {toFriendlyError(mutationError)}
                  </div>
                )}
                <div className="modal-form-actions">
                  <button type="button" onClick={() => setShowAddUserModal(false)} className="btn-secondary">
                    Cancel
                  </button>
                  <button type="submit" className="btn-primary">
                    Add User
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Edit User Modal */}
      {showEditUserModal && editUserData && (
        <div className="modal-backdrop" onClick={() => setShowEditUserModal(false)}>
          <div
            className="modal-content"
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-user-title"
            tabIndex={-1}
            ref={editDialogRef}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3 id="edit-user-title">Edit User</h3>
              <button
                onClick={() => setShowEditUserModal(false)}
                className="btn-close"
                aria-label="Close dialog"
              >
                ×
              </button>
            </div>
            <div className="modal-body">
              <form onSubmit={(e) => {
                e.preventDefault();
                const formData = new FormData(e.target);
                const updates = {
                  full_name: formData.get('full_name'),
                  role: formData.get('role')
                };
                handleUpdateUser(editUserData.id, updates);
              }}>
                <div className="form-group">
                  <label htmlFor="edit-email">Email</label>
                  <input
                    type="email"
                    id="edit-email"
                    value={editUserData.email}
                    readOnly
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="edit-name">Full Name</label>
                  <input
                    type="text"
                    id="edit-name"
                    name="full_name"
                    defaultValue={editUserData.full_name || ''}
                    required
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="edit-role">Role</label>
                  <select id="edit-role" name="role" defaultValue={editUserData.role} required>
                    <option value="admin">Admin</option>
                    <option value="user">User</option>
                  </select>
                </div>
                {/* Submission failures must be readable inside the dialog —
                    the page banner sits behind the modal backdrop. */}
                {mutationError && (
                  <div className="modal-error" role="alert">
                    {toFriendlyError(mutationError)}
                  </div>
                )}
                <div className="modal-form-actions">
                  <button type="button" onClick={() => setShowEditUserModal(false)} className="btn-secondary">
                    Cancel
                  </button>
                  <button type="submit" className="btn-primary">
                    Update User
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Delete User Confirmation Modal */}
      {deleteTarget && (
        <div className="modal-backdrop" onClick={() => setDeleteTarget(null)}>
          <div
            className="modal-content"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-user-title"
            tabIndex={-1}
            ref={deleteDialogRef}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3 id="delete-user-title">Delete User</h3>
              <button
                onClick={() => setDeleteTarget(null)}
                className="btn-close"
                aria-label="Close dialog"
              >
                ×
              </button>
            </div>
            <div className="modal-body">
              <p>
                Permanently delete <strong>{deleteTarget.full_name || deleteTarget.email}</strong>{' '}
                ({deleteTarget.email})? This also removes their sessions and cannot be undone.
                Users who still own videos or evaluations cannot be deleted — the server will
                refuse.
              </p>
              <div className="modal-form-actions">
                <button type="button" onClick={() => setDeleteTarget(null)} className="btn-secondary">
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const userId = deleteTarget.id;
                    setDeleteTarget(null);
                    handleDeleteUser(userId);
                  }}
                  className="btn-danger"
                >
                  Delete User
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default AdminOverview;
