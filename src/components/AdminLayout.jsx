import { Component, useEffect, useState } from 'react';
import { Outlet } from 'react-router-dom';
import AdminNav from './AdminNav';
import AdminHeader from './AdminHeader';
import './AdminLayout.css';
import '../styles/admin-theme.css';

class AdminErrorBoundary extends Component {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div className="admin-error-page" role="alert">
        <div className="admin-error-content hardcard">
          <h1>Something went wrong</h1>
          <p>The admin panel encountered an error.</p>
          <button type="button" className="btn-primary" onClick={() => window.location.reload()}>
            Reload Page
          </button>
          <a className="btn-secondary" href="/dashboard">Return to Dashboard</a>
        </div>
      </div>
    );
  }
}

const AdminLayout = () => {
  const [layoutReady, setLayoutReady] = useState(false);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setLayoutReady(true));
    return () => window.cancelAnimationFrame(frame);
  }, []);

  if (!layoutReady) {
    return (
      <div className="route-loading" role="status" aria-live="polite">
        <p>Loading admin panel...</p>
      </div>
    );
  }

  return (
    <AdminErrorBoundary>
      <div className="admin-shell app-bg">
        <AdminNav />
        <div className="admin-content-wrapper">
          <AdminHeader />
          <main className="admin-main" id="admin-main">
            <Outlet />
          </main>
        </div>
      </div>
    </AdminErrorBoundary>
  );
};

export default AdminLayout;
