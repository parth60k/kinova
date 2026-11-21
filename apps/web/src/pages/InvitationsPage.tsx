import { useState, useEffect, useCallback } from 'react';
import type { CircleInvitation, IncomingInvitation, InvitableRole } from '@kinova/shared';
import { useAuth } from '../contexts/AuthContext';
import { useCircle } from '../contexts/CircleContext';
import { api, ApiError } from '../lib/api';
import AppLayout from '../components/AppLayout';
import Header from '../components/Header';
import { getRoleBadge } from '../components/CircleSwitcher';
import { formatCircleDate } from '../components/CircleOverview';
import CreateInvitationModal from '../components/CreateInvitationModal';
import RevokeInvitationModal from '../components/RevokeInvitationModal';
import IncomingInvitationsList from '../components/IncomingInvitationsList';

export function getInvitationStatusBadge(status: string, expiresAt: string) {
  const isExpired = new Date(expiresAt).getTime() < Date.now();

  if (status === 'PENDING' && isExpired) {
    return {
      label: 'Expired',
      className: 'bg-amber-50 text-amber-700 border-amber-200',
    };
  }

  switch (status) {
    case 'PENDING':
      return {
        label: 'Pending',
        className: 'bg-blue-50 text-blue-700 border-blue-200',
      };
    case 'ACCEPTED':
      return {
        label: 'Accepted',
        className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      };
    case 'REVOKED':
      return {
        label: 'Revoked',
        className: 'bg-red-50 text-red-700 border-red-200',
      };
    case 'REJECTED':
      return {
        label: 'Declined',
        className: 'bg-slate-100 text-slate-600 border-slate-200',
      };
    case 'EXPIRED':
      return {
        label: 'Expired',
        className: 'bg-amber-50 text-amber-700 border-amber-200',
      };
    default:
      return {
        label: status,
        className: 'bg-slate-50 text-slate-700 border-slate-200',
      };
  }
}

export default function InvitationsPage() {
  const { user } = useAuth();
  const {
    currentCircle,
    currentCircleId,
    currentCircleDetails,
    loading: circleContextLoading,
    refreshCircleDetails,
    refreshCircles,
  } = useCircle();

  const [activeTab, setActiveTab] = useState<'received' | 'sent'>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('tab') === 'sent') return 'sent';
      if (params.get('tab') === 'received') return 'received';
    }
    return 'received';
  });

  // Incoming (Received) Invitations state
  const [incomingInvitations, setIncomingInvitations] = useState<IncomingInvitation[]>([]);
  const [incomingLoading, setIncomingLoading] = useState(true);
  const [incomingError, setIncomingError] = useState<string | null>(null);

  // Outgoing (Sent) Invitations state
  const [invitations, setInvitations] = useState<CircleInvitation[]>([]);
  const [sentLoading, setSentLoading] = useState(true);
  const [sentError, setSentError] = useState<string | null>(null);
  const [isForbidden, setIsForbidden] = useState(false);

  // Shared UI state
  const [refreshing, setRefreshing] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<CircleInvitation | null>(null);

  const capabilities = currentCircleDetails?.capabilities;
  const isClosed = currentCircle?.status === 'CLOSED';

  // Load Incoming Invitations
  const loadIncomingInvitations = useCallback(async () => {
    if (!user) return;
    setIncomingError(null);
    try {
      const res = await api.invitations.listIncoming();
      setIncomingInvitations(res.data || []);
    } catch (err: any) {
      setIncomingError(err?.message || 'Failed to load received invitations');
    } finally {
      setIncomingLoading(false);
    }
  }, [user]);

  // Load Outgoing Invitations
  const loadSentInvitations = useCallback(async () => {
    if (!currentCircleId) {
      setInvitations([]);
      setSentLoading(false);
      return;
    }

    setSentError(null);
    setIsForbidden(false);

    try {
      const res = await api.invitations.list(currentCircleId);
      setInvitations(res.data || []);
    } catch (err: any) {
      if (err instanceof ApiError && err.status === 403) {
        setIsForbidden(true);
      } else {
        setSentError(err?.message || 'Failed to load invitations');
      }
    } finally {
      setSentLoading(false);
    }
  }, [currentCircleId]);

  useEffect(() => {
    loadIncomingInvitations();
  }, [loadIncomingInvitations]);

  useEffect(() => {
    setSentLoading(true);
    loadSentInvitations();
  }, [loadSentInvitations]);

  async function handleRefresh() {
    setRefreshing(true);
    try {
      if (activeTab === 'received') {
        await loadIncomingInvitations();
      } else {
        await Promise.all([loadSentInvitations(), refreshCircleDetails()]);
      }
    } finally {
      setRefreshing(false);
    }
  }

  async function handleCreateInvitation(input: { email: string; role: InvitableRole }) {
    if (!currentCircleId) {
      throw new Error('No circle selected');
    }
    const res = await api.invitations.create(currentCircleId, input);
    await loadSentInvitations();
    await refreshCircleDetails();
    return res.data;
  }

  async function handleRevokeInvitation(invitationId: string) {
    if (!currentCircleId) return;
    await api.invitations.revoke(currentCircleId, invitationId);
    await loadSentInvitations();
    await refreshCircleDetails();
  }

  return (
    <AppLayout
      activeNav="Invitations"
      actionButton={
        capabilities?.canInviteMembers && !isClosed ? (
          <button
            type="button"
            onClick={() => setCreateModalOpen(true)}
            className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-[#073B2C] bg-[#DDF45B] hover:bg-[#CEE64C] rounded-xl transition cursor-pointer shadow-xs"
          >
            <span className="text-sm font-extrabold leading-none">+</span>
            <span>Invite Member</span>
          </button>
        ) : undefined
      }
    >
      <div>
        {/* Navigation Tabs: Received vs Sent */}
        <div className="flex items-center gap-6 border-b border-[#DDE5D1] mb-6">
          <button
            type="button"
            onClick={() => setActiveTab('received')}
            className={`pb-3 px-1 text-xs font-bold border-b-2 transition flex items-center gap-2 cursor-pointer ${
              activeTab === 'received'
                ? 'border-[#073B2C] text-[#073B2C]'
                : 'border-transparent text-[#57635A] hover:text-[#073B2C]'
            }`}
          >
            <span>📥 Received Invitations</span>
            {incomingInvitations.length > 0 && (
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#DDF45B] text-[#073B2C] font-bold">
                {incomingInvitations.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('sent')}
            className={`pb-3 px-1 text-xs font-bold border-b-2 transition flex items-center gap-2 cursor-pointer ${
              activeTab === 'sent'
                ? 'border-[#073B2C] text-[#073B2C]'
                : 'border-transparent text-[#57635A] hover:text-[#073B2C]'
            }`}
          >
            <span>📤 Sent Invitations</span>
            {currentCircle && invitations.length > 0 && (
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#FAF8F3] border border-[#DDE5D1] text-[#073B2C] font-bold">
                {invitations.length}
              </span>
            )}
          </button>
        </div>

        {/* ========================================================= */}
        {/* TAB 1: RECEIVED INVITATIONS                               */}
        {/* ========================================================= */}
        {activeTab === 'received' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold text-slate-800">Received Invitations</h1>
                <p className="text-sm text-slate-500 mt-1">
                  Care circle invitations sent to your verified email address ({user?.email || 'authenticated user'}).
                </p>
              </div>

              <button
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 bg-white border border-slate-200 rounded-xl transition flex items-center gap-1.5 shadow-xs disabled:opacity-50 cursor-pointer self-start sm:self-auto"
              >
                <span className={refreshing ? 'animate-spin' : ''}>🔄</span>
                <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
              </button>
            </div>

            {incomingError && (
              <div className="p-4 bg-red-50 border border-red-200 rounded-2xl flex items-center justify-between gap-4 text-xs text-red-800">
                <div className="flex items-center gap-2">
                  <span className="text-base">⚠️</span>
                  <span>{incomingError}</span>
                </div>
                <button
                  type="button"
                  onClick={handleRefresh}
                  className="px-3 py-1 bg-white border border-red-200 text-red-700 font-semibold rounded-lg hover:bg-red-100/50 transition cursor-pointer shrink-0"
                >
                  Retry
                </button>
              </div>
            )}

            <IncomingInvitationsList
              invitations={incomingInvitations}
              loading={incomingLoading}
              onUpdated={async () => {
                await loadIncomingInvitations();
                await refreshCircles();
              }}
            />
          </div>
        )}

        {/* ========================================================= */}
        {/* TAB 2: SENT INVITATIONS (CIRCLE-SCOPED)                   */}
        {/* ========================================================= */}
        {activeTab === 'sent' && (
          <div className="space-y-6">
            {/* Header Title & Actions */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-2xl font-bold text-slate-800">Sent Invitations</h1>
                  {invitations.length > 0 && (
                    <span className="text-xs font-bold px-2 py-0.5 bg-teal-100 text-teal-800 rounded-full">
                      {invitations.length}
                    </span>
                  )}
                </div>
                {currentCircle ? (
                  <p className="text-sm text-slate-500 mt-1">
                    Manage pending invites for{' '}
                    <span className="font-semibold text-slate-700">{currentCircle.name}</span>{' '}
                    (Care recipient: {currentCircle.recipientName})
                  </p>
                ) : (
                  <p className="text-sm text-slate-500 mt-1">No circle selected</p>
                )}
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleRefresh}
                  disabled={refreshing || !currentCircleId}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 bg-white border border-slate-200 rounded-xl transition flex items-center gap-1.5 shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  <span className={refreshing ? 'animate-spin' : ''}>🔄</span>
                  <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
                </button>

                {capabilities?.canInviteMembers && !isClosed && (
                  <button
                    type="button"
                    onClick={() => setCreateModalOpen(true)}
                    className="px-4 py-2 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-xl transition flex items-center gap-1.5 shadow-xs cursor-pointer"
                  >
                    <span className="text-base font-bold leading-none">+</span>
                    <span>Invite Someone</span>
                  </button>
                )}
              </div>
            </div>

            {/* Closed Circle Notice */}
            {isClosed && (
              <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl flex items-center gap-3 text-xs text-amber-900">
                <span className="text-lg">📁</span>
                <div>
                  <span className="font-bold">Archived Circle:</span> This care circle is closed. Creating new
                  invitations and revoking existing invitations are disabled.
                </div>
              </div>
            )}

            {/* Error Notice */}
            {sentError && (
              <div className="p-4 bg-red-50 border border-red-200 rounded-2xl flex items-center justify-between gap-4 text-xs text-red-800">
                <div className="flex items-center gap-2">
                  <span className="text-base">⚠️</span>
                  <span>{sentError}</span>
                </div>
                <button
                  type="button"
                  onClick={handleRefresh}
                  className="px-3 py-1 bg-white border border-red-200 text-red-700 font-semibold rounded-lg hover:bg-red-100/50 transition cursor-pointer shrink-0"
                >
                  Retry
                </button>
              </div>
            )}

            {/* Content based on state */}
            {!currentCircleId && !circleContextLoading ? (
              <div className="bg-white rounded-3xl shadow-xs border border-slate-200 p-8 text-center max-w-md mx-auto my-12">
                <span className="text-3xl block mb-2">⭕</span>
                <h3 className="text-base font-bold text-slate-800">No Circle Selected</h3>
                <p className="text-xs text-slate-500 mt-1">
                  Select an existing care circle from the header to view its outgoing invitation management.
                </p>
              </div>
            ) : isForbidden ? (
              /* Privacy notice for non-Owner roles */
              <div className="bg-white rounded-3xl shadow-xs border border-slate-200 p-8 sm:p-10 text-center max-w-xl mx-auto my-8">
                <div className="w-14 h-14 rounded-2xl bg-teal-50 border border-teal-100 text-teal-600 flex items-center justify-center text-2xl mx-auto mb-3 shadow-xs">
                  🔒
                </div>
                <h3 className="text-lg font-bold text-slate-800">
                  Invitation Management Restricted
                </h3>
                <p className="text-xs text-slate-500 mt-2 leading-relaxed">
                  In accordance with Kinova family privacy protections, creating, viewing, and revoking pending invitations
                  is restricted to Circle Owners. If you need a family caregiver or helper added to this circle, please
                  contact the circle owner.
                </p>
              </div>
            ) : sentLoading ? (
              /* Loading Skeleton */
              <div className="bg-white rounded-3xl shadow-xs border border-slate-200 p-6 space-y-4 animate-pulse">
                <div className="h-6 bg-slate-200 rounded w-1/4 mb-4" />
                <div className="h-12 bg-slate-100 rounded-xl" />
                <div className="h-12 bg-slate-100 rounded-xl" />
              </div>
            ) : invitations.length === 0 ? (
              /* Empty State */
              <div className="bg-white rounded-3xl shadow-xs border border-slate-200 p-8 sm:p-12 text-center max-w-lg mx-auto my-8">
                <div className="w-14 h-14 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center text-2xl mx-auto mb-3">
                  ✉️
                </div>
                <h3 className="text-base font-bold text-slate-800">No Pending Invitations</h3>
                <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto leading-relaxed">
                  There are currently no outstanding invitations for this care circle. All invited members have either
                  joined or invitations have expired.
                </p>
                {capabilities?.canInviteMembers && !isClosed && (
                  <button
                    type="button"
                    onClick={() => setCreateModalOpen(true)}
                    className="mt-6 px-4 py-2 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-xl transition inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
                  >
                    <span>+</span>
                    <span>Invite New Member</span>
                  </button>
                )}
              </div>
            ) : (
              /* Invitations List */
              <div className="bg-white rounded-3xl shadow-xs border border-slate-200 overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-bold text-slate-800">Pending & Active Invitations</h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Single-use invitations sent to family members and caregivers.
                    </p>
                  </div>
                </div>

                <div className="divide-y divide-slate-100">
                  {invitations.map((inv) => {
                    const roleBadge = getRoleBadge(inv.role);
                    const statusBadge = getInvitationStatusBadge(inv.status, inv.expiresAt);
                    const isExpired = new Date(inv.expiresAt).getTime() < Date.now();
                    const canRevoke = inv.status === 'PENDING' && !isExpired && capabilities?.canInviteMembers && !isClosed;

                    return (
                      <div
                        key={inv.id}
                        className="p-4 sm:px-6 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition hover:bg-slate-50/50"
                      >
                        {/* Invitee Info */}
                        <div className="flex items-center gap-3.5 min-w-0">
                          <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center font-bold text-sm shrink-0">
                            {inv.email[0]?.toUpperCase() || '@'}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-bold text-slate-800 truncate">
                                {inv.email}
                              </span>
                              <span
                                className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${roleBadge.className}`}
                              >
                                Invited as {roleBadge.label}
                              </span>
                              <span
                                className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${statusBadge.className}`}
                              >
                                {statusBadge.label}
                              </span>
                            </div>

                            <p className="text-xs text-slate-400 mt-0.5">
                              Sent {formatCircleDate(inv.createdAt)} •{' '}
                              {isExpired
                                ? `Expired on ${formatCircleDate(inv.expiresAt)}`
                                : `Expires on ${formatCircleDate(inv.expiresAt)}`}
                            </p>
                          </div>
                        </div>

                        {/* Actions */}
                        {canRevoke && (
                          <div className="self-end sm:self-center shrink-0">
                            <button
                              type="button"
                              onClick={() => setRevokeTarget(inv)}
                              className="px-3 py-1.5 text-xs font-semibold text-red-600 hover:text-red-700 hover:bg-red-50 border border-red-200 rounded-xl transition cursor-pointer"
                            >
                              Revoke
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Create Invitation Modal */}
      <CreateInvitationModal
        isOpen={createModalOpen}
        circleName={currentCircle?.name || 'this circle'}
        onClose={() => setCreateModalOpen(false)}
        onConfirm={handleCreateInvitation}
      />

      {/* Revoke Invitation Modal */}
      <RevokeInvitationModal
        isOpen={!!revokeTarget}
        invitation={revokeTarget}
        circleName={currentCircle?.name || 'this circle'}
        onClose={() => setRevokeTarget(null)}
        onConfirm={handleRevokeInvitation}
      />
    </AppLayout>
  );
}
