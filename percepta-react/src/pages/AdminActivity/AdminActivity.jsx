import { useState } from 'react';
import { Link } from 'react-router-dom';
import AdminActivityList from '../../components/AdminActivityList';
import { useApiQuery } from '../../hooks/useApiQuery';
import { fetchAdminActivity, toFriendlyError } from '../../lib/api';

const AdminActivity = () => {
  const [page, setPage] = useState(1);
  const query = useApiQuery(() => fetchAdminActivity({ page }), [page]);

  return (
    <section className="admin-section-page admin-activity-page">
      <div className="admin-activity-page-heading">
        <div>
          <h2 className="section-title">Admin activity log</h2>
          <p className="section-description">Successful account-management and trend-collection actions.</p>
        </div>
        <Link to="/admin/overview" className="btn-secondary">Back to overview</Link>
      </div>

      {query.loading && !query.data ? (
        <p className="empty-state" role="status">Loading activity…</p>
      ) : query.error ? (
        <div className="status-banner is-bad" role="alert">
          <span>{toFriendlyError(query.error)}</span>
          <button type="button" className="btn-secondary" onClick={query.refetch}>Retry</button>
        </div>
      ) : query.data?.activities?.length ? (
        <>
          <AdminActivityList activities={query.data.activities} />
          <div className="admin-activity-pagination">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              disabled={page === 1}
            >
              Previous
            </button>
            <span>Page {page}</span>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setPage((current) => current + 1)}
              disabled={!query.data.hasMore}
            >
              Next
            </button>
          </div>
        </>
      ) : (
        <p className="empty-state">No admin actions recorded yet.</p>
      )}
    </section>
  );
};

export default AdminActivity;
