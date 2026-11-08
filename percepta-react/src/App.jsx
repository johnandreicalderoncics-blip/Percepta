import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import MainLayout from './components/MainLayout';
import AdminLayout from './components/AdminLayout';
import ProtectedRoute from './components/ProtectedRoute';
import AdminProtectedRoute from './components/AdminProtectedRoute';
import Landing from './pages/Landing/Landing';
import Register from './pages/Register/Register';
import Verify from './pages/Verify/Verify';
import ResetPassword from './pages/ResetPassword/ResetPassword';
import ApprovalPending from './pages/ApprovalPending/ApprovalPending';
import Dashboard from './pages/Dashboard/Dashboard';
import Trends from './pages/Trends/Trends';
import UploadPage from './pages/UploadPage/UploadPage';
import HistoryPage from './pages/HistoryPage/HistoryPage';
import SettingsPage from './pages/SettingsPage/SettingsPage';
import AdminOverview from './pages/AdminOverview/AdminOverview';
import AdminUsers from './pages/AdminUsers/AdminUsers';
import AdminTrends from './pages/AdminTrends/AdminTrends';
import AdminSection from './pages/AdminSection/AdminSection';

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
          <Route path="/approval-pending" element={<ApprovalPending />} />

          {/* Authenticated: shell (sidebar + navy background) provided by MainLayout */}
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

          {/* Admin routes use a dedicated shell so admin controls are not mixed
              into the user-facing navigation. */}
          <Route
            element={
              <AdminProtectedRoute>
                <AdminLayout />
              </AdminProtectedRoute>
            }
          >
            <Route path="/admin" element={<Navigate to="/admin/overview" replace />} />
            <Route path="/admin/overview" element={<AdminOverview />} />
            <Route path="/admin/users" element={<AdminUsers />} />
            <Route path="/admin/trends" element={<AdminTrends />} />
            <Route path="/admin/analytics" element={<AdminSection section="analytics" />} />
            <Route path="/admin/settings" element={<AdminSection section="settings" />} />
          </Route>
          <Route path="/admin-overview" element={<Navigate to="/admin/overview" replace />} />
        </Routes>
      </AuthProvider>
    </Router>
  );
}

export default App;
