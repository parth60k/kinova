import { useState, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { api } from '../lib/api';

interface ApiStatus {
  health: 'loading' | 'ok' | 'error';
  database: string;
  auth: string;
  user: { id: string; email: string } | null;
}

export default function Dashboard() {
  const { user, signOut } = useAuth();
  const [status, setStatus] = useState<ApiStatus>({
    health: 'loading',
    database: '...',
    auth: '...',
    user: null,
  });

  useEffect(() => {
    async function checkStatus() {
      try {
        // Check health
        const health = await api.health();
        // Check /api/me
        const me = await api.me();
        setStatus({
          health: health.status === 'ok' ? 'ok' : 'error',
          database: health.services.database,
          auth: health.services.auth,
          user: me.data ? { id: me.data.id, email: me.data.email } : null,
        });
      } catch (err) {
        console.error('Status check failed:', err);
        setStatus(prev => ({ ...prev, health: 'error' }));
      }
    }
    checkStatus();
  }, []);

  return (
    <div className="min-h-screen bg-gradient-to-br from-teal-50 to-blue-50">
      {/* Header */}
      <header className="bg-white/80 backdrop-blur-sm border-b border-slate-200">
        <div className="max-w-4xl mx-auto px-4 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-teal-600 text-white flex items-center justify-center font-bold text-sm">
              K
            </div>
            <h1 className="text-lg font-semibold text-slate-800">Kinova</h1>
          </div>
          <div className="flex items-center gap-4">
            <span className="text-sm text-slate-500 hidden sm:block">
              {user?.email}
            </span>
            <button
              onClick={signOut}
              className="text-sm text-slate-500 hover:text-red-600 transition font-medium"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      {/* Main */}
      <main className="max-w-4xl mx-auto px-4 py-8">
        {/* Welcome */}
        <div className="mb-8">
          <h2 className="text-2xl font-bold text-slate-800">
            Welcome{user?.email ? `, ${user.email.split('@')[0]}` : ''}
          </h2>
          <p className="text-slate-500 mt-1">Phase 1 — Foundation verified</p>
        </div>

        {/* Status cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
          <StatusCard
            title="API Health"
            value={status.health === 'loading' ? 'Checking...' : status.health === 'ok' ? 'Healthy' : 'Error'}
            icon={status.health === 'ok' ? '✅' : status.health === 'loading' ? '⏳' : '❌'}
          />
          <StatusCard
            title="Database"
            value={status.database === 'connected' ? 'Connected' : status.database}
            icon={status.database === 'connected' ? '✅' : '⏳'}
          />
          <StatusCard
            title="Auth"
            value={status.auth === 'configured' ? 'Configured' : status.auth}
            icon={status.auth === 'configured' ? '✅' : '⏳'}
          />
        </div>

        {/* User info */}
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6">
          <h3 className="font-semibold text-slate-800 mb-4">Authenticated User</h3>
          <div className="space-y-3">
            <InfoRow label="Supabase ID" value={user?.id || '—'} />
            <InfoRow label="Email" value={user?.email || '—'} />
            <InfoRow label="API User ID" value={status.user?.id || 'Loading...'} />
          </div>
        </div>

        {/* Phase info */}
        <div className="mt-8 bg-teal-50 border border-teal-200 rounded-2xl p-6">
          <h3 className="font-semibold text-teal-800 mb-2">Phase 1 Complete</h3>
          <ul className="text-sm text-teal-700 space-y-1.5">
            <li>✓ React + Vite + TypeScript frontend deployed</li>
            <li>✓ Express API with /health endpoint deployed</li>
            <li>✓ Supabase Auth — sign-up, sign-in, session management</li>
            <li>✓ JWT verification in Express middleware</li>
            <li>✓ PostgreSQL connected with initial migration</li>
            <li>✓ CORS configured for production</li>
          </ul>
          <p className="text-sm text-teal-600 mt-3 font-medium">
            Next: Phase 2 — Circles, roles, and owner controls
          </p>
        </div>
      </main>
    </div>
  );
}

function StatusCard({ title, value, icon }: { title: string; value: string; icon: string }) {
  return (
    <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5">
      <div className="flex items-center gap-2 mb-2">
        <span className="text-lg">{icon}</span>
        <span className="text-sm font-medium text-slate-500">{title}</span>
      </div>
      <span className="text-lg font-semibold text-slate-800">{value}</span>
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
      <span className="text-sm font-medium text-slate-500 sm:w-32">{label}</span>
      <code className="text-sm bg-slate-100 px-3 py-1.5 rounded-lg text-slate-700 break-all">
        {value}
      </code>
    </div>
  );
}
