import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { CircleProvider } from './contexts/CircleContext';
import AuthPage from './pages/AuthPage';
import Dashboard from './pages/Dashboard';
import MembersPage from './pages/MembersPage';
import InvitationsPage from './pages/InvitationsPage';
import InvitePage from './pages/InvitePage';
import MedicinesPage from './pages/MedicinesPage';
import TasksPage from './pages/TasksPage';
import './index.css';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAF8F3]">
        <div className="flex items-center gap-3 text-[#57635A]">
          <svg className="animate-spin h-5 w-5 text-[#073B2C]" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
          <span className="text-xs font-medium">Loading Kinova...</span>
        </div>
      </div>
    );
  }

  return user ? <>{children}</> : <Navigate to="/auth" replace />;
}

function PublicRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) return null;
  const returnTo = (location.state as { returnTo?: string } | undefined)?.returnTo || '/';
  return user ? <Navigate to={returnTo} replace /> : <>{children}</>;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/auth" element={<PublicRoute><AuthPage /></PublicRoute>} />
      <Route path="/invite/:token" element={<InvitePage />} />
      <Route path="/invitation/:token" element={<InvitePage />} />
      <Route path="/" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
      <Route path="/medicines" element={<ProtectedRoute><MedicinesPage /></ProtectedRoute>} />
      <Route path="/tasks" element={<ProtectedRoute><TasksPage /></ProtectedRoute>} />
      <Route path="/members" element={<ProtectedRoute><MembersPage /></ProtectedRoute>} />
      <Route path="/invitations" element={<ProtectedRoute><InvitationsPage /></ProtectedRoute>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <CircleProvider>
          <AppRoutes />
        </CircleProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
