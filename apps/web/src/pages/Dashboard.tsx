import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import type { CareTask, DoseInstance, MedicationSchedule, IncomingInvitation } from '@kinova/shared';
import { useAuth } from '../contexts/AuthContext';
import { useCircle } from '../contexts/CircleContext';
import { api } from '../lib/api';
import AppLayout from '../components/AppLayout';
import { getRoleBadge } from '../components/CircleSwitcher';
import { getRoleDescription, formatCircleDate } from '../components/CircleOverview';
import { getTaskPriorityBadge, getTaskStatusBadge, AddEditTaskModal, CompleteTaskModal } from './TasksPage';
import { getDoseStatusBadge, formatTime, ConfirmDoseModal } from './MedicinesPage';
import TransferBanner from '../components/TransferBanner';
import IncomingInvitationsList from '../components/IncomingInvitationsList';
import CreateCircleModal from '../components/CreateCircleModal';

interface ApiStatus {
  health: 'loading' | 'ok' | 'error';
  database: string;
  auth: string;
  user: { id: string; email: string } | null;
}

export default function Dashboard() {
  const { user } = useAuth();
  const {
    currentCircle,
    currentCircleId,
    currentCircleDetails,
    loading: circleLoading,
    detailsLoading,
    refreshCircleDetails,
    refreshCircles,
  } = useCircle();

  // Diagnostics state
  const [status, setStatus] = useState<ApiStatus>({
    health: 'loading',
    database: '...',
    auth: '...',
    user: null,
  });
  const [showSystemStatus, setShowSystemStatus] = useState(false);

  // Care coordination streams
  const [tasks, setTasks] = useState<CareTask[]>([]);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [doses, setDoses] = useState<DoseInstance[]>([]);
  const [dosesLoading, setDosesLoading] = useState(false);
  const [medAccessRestricted, setMedAccessRestricted] = useState(false);
  const [incomingInvitations, setIncomingInvitations] = useState<IncomingInvitation[]>([]);

  // Modals
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [completeTaskTarget, setCompleteTaskTarget] = useState<CareTask | null>(null);
  const [confirmDoseTarget, setConfirmDoseTarget] = useState<DoseInstance | null>(null);
  const [createCircleModalOpen, setCreateCircleModalOpen] = useState(false);

  // System Diagnostics check
  useEffect(() => {
    async function checkStatus() {
      try {
        const health = await api.health();
        const me = await api.me();
        setStatus({
          health: health.status === 'ok' ? 'ok' : 'error',
          database: health.services.database,
          auth: health.services.auth,
          user: me.data ? { id: me.data.id, email: me.data.email } : null,
        });
      } catch (err) {
        console.error('Status check failed:', err);
        setStatus((prev) => ({ ...prev, health: 'error' }));
      }
    }
    checkStatus();
  }, []);

  // Load stream data for active circle
  const loadStreamData = useCallback(async () => {
    if (!currentCircleId) {
      setTasks([]);
      setDoses([]);
      return;
    }

    setTasksLoading(true);
    setDosesLoading(true);

    // 1. Tasks
    try {
      const taskRes = await api.tasks.list(currentCircleId);
      setTasks(taskRes.data || []);
    } catch {
      setTasks([]);
    } finally {
      setTasksLoading(false);
    }

    // 2. Medication Doses (Privacy-aware)
    try {
      const doseRes = await api.medications.listDoses(currentCircleId);
      setDoses(doseRes.data || []);
      setMedAccessRestricted(false);
    } catch (err: any) {
      if (err?.code === 'FORBIDDEN' || err?.statusCode === 403) {
        setMedAccessRestricted(true);
      }
      setDoses([]);
    } finally {
      setDosesLoading(false);
    }
  }, [currentCircleId]);

  // Load incoming invitations for alert banner
  const loadIncoming = useCallback(async () => {
    if (!user) return;
    try {
      const res = await api.invitations.listIncoming();
      setIncomingInvitations(res.data || []);
    } catch {
      setIncomingInvitations([]);
    }
  }, [user]);

  useEffect(() => {
    loadStreamData();
  }, [loadStreamData]);

  useEffect(() => {
    loadIncoming();
  }, [loadIncoming]);

  const capabilities = currentCircleDetails?.capabilities;
  const isClosed = currentCircle?.status === 'CLOSED';
  const role = currentCircleDetails?.myRole || currentCircle?.myRole || 'HELPER';
  const roleBadge = getRoleBadge(role);
  const members = currentCircleDetails?.members || [];
  const pendingTransfer = currentCircleDetails?.pendingTransfer;

  const pendingTasks = tasks.filter((t) => t.status === 'PENDING');
  const upcomingDoses = doses.slice(0, 4);

  const canManageTasks = Boolean(capabilities?.canManageTasks) && !isClosed;
  const canCompleteTask = Boolean(capabilities?.canCompleteTask) && !isClosed;
  const canConfirmDose = Boolean(capabilities?.canConfirmDose) && !isClosed;

  return (
    <AppLayout
      activeNav="Overview"
      actionButton={
        canManageTasks ? (
          <button
            type="button"
            onClick={() => setTaskModalOpen(true)}
            className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-[#073B2C] bg-[#DDF45B] hover:bg-[#CEE64C] rounded-xl transition cursor-pointer shadow-xs"
          >
            <span className="text-sm font-extrabold leading-none">+</span>
            <span>New Task</span>
          </button>
        ) : undefined
      }
    >
      {/* 1. Empty State if No Circle Selected */}
      {!currentCircleId && !circleLoading && (
        <div className="bg-white rounded-3xl border border-[#DDE5D1] p-8 sm:p-12 text-center max-w-lg mx-auto my-8 shadow-xs">
          <div className="w-14 h-14 rounded-2xl bg-[#F5F1E5] text-[#073B2C] flex items-center justify-center mx-auto mb-4 text-2xl font-serif">
            K
          </div>
          <h2 className="font-serif text-2xl font-normal text-[#073B2C] mb-2">
            Welcome to Kinova
          </h2>
          <p className="text-xs text-[#57635A] max-w-sm mx-auto mb-6 leading-relaxed">
            Kinova keeps family caregivers, recipients, and helpers synchronized with recipient privacy, medication tracking, and WhatsApp coordination.
          </p>
          <button
            type="button"
            onClick={() => setCreateCircleModalOpen(true)}
            className="px-5 py-2.5 text-xs font-bold text-[#FAF8F3] bg-[#073B2C] hover:bg-[#0B4E3B] rounded-xl transition shadow-xs inline-flex items-center gap-2 cursor-pointer"
          >
            <span>+</span> Create Your First Care Circle
          </button>
        </div>
      )}

      {/* 2. Main Executive Dashboard Content */}
      {currentCircle && (
        <div className="space-y-6 sm:space-y-8">
          {/* Incoming Care Circle Invitations Notice Banner */}
          {incomingInvitations.length > 0 && (
            <div className="bg-white border border-[#DDE5D1] rounded-3xl p-5 shadow-xs">
              <div className="flex items-center justify-between pb-3 mb-3 border-b border-[#DDE5D1]/60">
                <div className="flex items-center gap-2.5">
                  <span className="text-xl">📬</span>
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#073B2C]">
                      Incoming Care Circle Invitations ({incomingInvitations.length})
                    </h3>
                    <p className="text-[11px] text-[#57635A]">
                      You have pending invitations to join family care circles.
                    </p>
                  </div>
                </div>
                <Link
                  to="/invitations"
                  className="text-xs font-bold text-[#073B2C] hover:underline"
                >
                  View Inbox &rarr;
                </Link>
              </div>
              <IncomingInvitationsList
                invitations={incomingInvitations}
                compact
                onUpdated={async () => {
                  await loadIncoming();
                  await refreshCircles();
                }}
              />
            </div>
          )}

          {/* Pending Ownership Transfer Banner */}
          <TransferBanner
            pendingTransfer={pendingTransfer}
            currentUserId={currentCircleDetails?.myUserId || user?.id || null}
            circleId={currentCircle.id}
            circleName={currentCircle.name}
            canInitiateTransfer={capabilities?.canInitiateTransfer}
            canAcceptTransfer={capabilities?.canAcceptTransfer}
            isClosed={isClosed}
            onSuccess={loadStreamData}
          />

          {/* Executive Hero Summary Card */}
          <section
            aria-label="Care Circle Overview"
            className="bg-white rounded-3xl border border-[#DDE5D1] p-6 sm:p-8 shadow-xs relative overflow-hidden"
          >
            {detailsLoading && (
              <div className="absolute top-4 right-4 flex items-center gap-1.5 text-[10px] text-[#073B2C] bg-[#EEF3E7] px-2.5 py-1 rounded-full border border-[#DDE5D1] animate-pulse font-medium">
                <svg className="animate-spin h-3 w-3" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
                <span>Updating circle...</span>
              </div>
            )}

            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              <div className="min-w-0">
                <div className="flex items-center gap-2.5 flex-wrap mb-2">
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      isClosed ? 'bg-slate-400' : 'bg-[#073B2C]'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="text-[11px] uppercase tracking-wider font-bold text-[#57635A]">
                    Care Circle
                  </span>
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${roleBadge.className}`}>
                    {roleBadge.label}
                  </span>
                  {isClosed && (
                    <span className="text-[10px] uppercase font-bold px-2 py-0.5 bg-[#F5F1E5] text-[#57635A] rounded-full">
                      Archived
                    </span>
                  )}
                </div>

                <h1 className="font-serif text-2xl sm:text-3xl font-normal text-[#073B2C] tracking-tight truncate">
                  Care for {currentCircle.recipientName}
                </h1>

                <p className="text-xs text-[#57635A] mt-1 max-w-xl leading-relaxed">
                  {getRoleDescription(role)}
                </p>
              </div>

              {/* Quick Actions */}
              <div className="flex items-center gap-2 flex-wrap shrink-0">
                {canManageTasks && (
                  <button
                    type="button"
                    onClick={() => setTaskModalOpen(true)}
                    className="px-4 py-2 text-xs font-bold text-[#073B2C] bg-[#DDF45B] hover:bg-[#CEE64C] rounded-xl transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>+</span>
                    <span>Add Task</span>
                  </button>
                )}

                {capabilities?.canManageMedications && !isClosed && (
                  <Link
                    to="/medicines"
                    className="px-4 py-2 text-xs font-semibold text-[#FAF8F3] bg-[#073B2C] hover:bg-[#0B4E3B] rounded-xl transition shadow-xs flex items-center gap-1.5"
                  >
                    <span>💊</span>
                    <span>Manage Medicines</span>
                  </Link>
                )}

                <button
                  type="button"
                  onClick={async () => {
                    await refreshCircleDetails();
                    await loadStreamData();
                  }}
                  className="px-3.5 py-2 text-xs font-semibold text-[#57635A] hover:text-[#073B2C] bg-[#FAF8F3] hover:bg-[#EEF3E7] border border-[#DDE5D1] rounded-xl transition flex items-center gap-1.5 cursor-pointer"
                  title="Refresh circle details"
                >
                  🔄
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            {/* Structured Metric Pills */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-6 pt-6 border-t border-[#DDE5D1]/60">
              <div className="bg-[#FAF8F3] border border-[#DDE5D1]/80 rounded-2xl p-3">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#8A968D] block">
                  Care Team
                </span>
                <span className="text-lg font-serif font-medium text-[#073B2C]">
                  {members.length || currentCircle.memberCount} {members.length === 1 ? 'Member' : 'Members'}
                </span>
              </div>

              <div className="bg-[#FAF8F3] border border-[#DDE5D1]/80 rounded-2xl p-3">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#8A968D] block">
                  Pending Tasks
                </span>
                <span className="text-lg font-serif font-medium text-[#073B2C]">
                  {pendingTasks.length} {pendingTasks.length === 1 ? 'Duty' : 'Duties'}
                </span>
              </div>

              <div className="bg-[#FAF8F3] border border-[#DDE5D1]/80 rounded-2xl p-3">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#8A968D] block">
                  Doses in Window
                </span>
                <span className="text-lg font-serif font-medium text-[#073B2C]">
                  {medAccessRestricted ? 'Private' : `${doses.length} Scheduled`}
                </span>
              </div>

              <div className="bg-[#FAF8F3] border border-[#DDE5D1]/80 rounded-2xl p-3">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#8A968D] block">
                  Circle Status
                </span>
                <span className="text-lg font-serif font-medium text-[#073B2C]">
                  {isClosed ? 'Archived' : 'Active'}
                </span>
              </div>
            </div>
          </section>

          {/* Main 2-Column Coordination Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8">
            {/* Left Column: Today's Tasks & Medications (8 cols) */}
            <div className="lg:col-span-8 space-y-6">
              {/* Today's Care Tasks */}
              <section
                aria-label="Active Care Tasks"
                className="bg-white rounded-3xl border border-[#DDE5D1] p-6 shadow-xs"
              >
                <div className="flex items-center justify-between pb-4 mb-4 border-b border-[#DDE5D1]/60">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-[#EEF3E7] text-[#073B2C] flex items-center justify-center font-bold text-sm">
                      ✓
                    </div>
                    <div>
                      <h2 className="font-serif text-lg font-normal text-[#073B2C]">
                        Today's Care Tasks
                      </h2>
                      <p className="text-[11px] text-[#57635A]">
                        Care duties and household responsibilities
                      </p>
                    </div>
                  </div>
                  <Link
                    to="/tasks"
                    className="text-xs font-bold text-[#073B2C] hover:underline"
                  >
                    View All ({tasks.length}) &rarr;
                  </Link>
                </div>

                {tasksLoading ? (
                  <div className="py-6 text-center text-xs text-[#57635A] animate-pulse">
                    Loading care tasks...
                  </div>
                ) : pendingTasks.length === 0 ? (
                  <div className="py-8 text-center bg-[#FAF8F3] rounded-2xl border border-dashed border-[#DDE5D1]">
                    <span className="text-2xl block mb-1">📋</span>
                    <p className="text-xs font-semibold text-[#073B2C]">All tasks completed</p>
                    <p className="text-[11px] text-[#57635A] mt-0.5">
                      No pending care responsibilities for this circle.
                    </p>
                    {canManageTasks && (
                      <button
                        type="button"
                        onClick={() => setTaskModalOpen(true)}
                        className="mt-3 text-xs font-bold text-[#073B2C] hover:underline cursor-pointer"
                      >
                        + Create a new task
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {pendingTasks.slice(0, 4).map((task) => {
                      const priorityBadge = getTaskPriorityBadge(task.priority);
                      return (
                        <div
                          key={task.id}
                          className="flex items-center justify-between p-3.5 bg-[#FAF8F3] hover:bg-[#EEF3E7]/60 border border-[#DDE5D1] rounded-2xl transition gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 mb-1 flex-wrap">
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${priorityBadge.className}`}>
                                {priorityBadge.label}
                              </span>
                              <h4 className="text-xs font-bold text-[#202521] truncate">
                                {task.title}
                              </h4>
                            </div>
                            <div className="flex items-center gap-3 text-[11px] text-[#57635A]">
                              <span>📅 Due: {task.dueDate}{task.dueTime ? ` at ${task.dueTime}` : ''}</span>
                              <span>•</span>
                              <span>👤 {task.assignedMemberName ? `Assigned to ${task.assignedMemberName}` : 'Unassigned'}</span>
                            </div>
                          </div>

                          {canCompleteTask && (
                            <button
                              type="button"
                              onClick={() => setCompleteTaskTarget(task)}
                              className="px-3 py-1.5 text-xs font-bold text-[#073B2C] bg-white hover:bg-[#EEF3E7] border border-[#DDE5D1] rounded-xl transition cursor-pointer shrink-0 shadow-xs"
                            >
                              Complete
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Medication Stream (Privacy-Enforced) */}
              <section
                aria-label="Medication Doses"
                className="bg-white rounded-3xl border border-[#DDE5D1] p-6 shadow-xs"
              >
                <div className="flex items-center justify-between pb-4 mb-4 border-b border-[#DDE5D1]/60">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-[#EEF3E7] text-[#073B2C] flex items-center justify-center font-bold text-sm">
                      💊
                    </div>
                    <div>
                      <h2 className="font-serif text-lg font-normal text-[#073B2C]">
                        Upcoming Medication Doses
                      </h2>
                      <p className="text-[11px] text-[#57635A]">
                        Active 24-hour dose operational window
                      </p>
                    </div>
                  </div>
                  <Link
                    to="/medicines"
                    className="text-xs font-bold text-[#073B2C] hover:underline"
                  >
                    View Medicines &rarr;
                  </Link>
                </div>

                {dosesLoading ? (
                  <div className="py-6 text-center text-xs text-[#57635A] animate-pulse">
                    Loading doses...
                  </div>
                ) : medAccessRestricted ? (
                  <div className="p-4 bg-[#FAF8F3] border border-[#DDE5D1] rounded-2xl flex items-center gap-3 text-xs text-[#57635A]">
                    <span className="text-xl">🔒</span>
                    <div>
                      <span className="font-bold text-[#073B2C]">Confidential Clinical Information:</span> Medication schedules and dose confirmations are strictly restricted to the care recipient and assigned caregivers.
                    </div>
                  </div>
                ) : upcomingDoses.length === 0 ? (
                  <div className="py-8 text-center bg-[#FAF8F3] rounded-2xl border border-dashed border-[#DDE5D1]">
                    <span className="text-2xl block mb-1">🌿</span>
                    <p className="text-xs font-semibold text-[#073B2C]">No doses due right now</p>
                    <p className="text-[11px] text-[#57635A] mt-0.5">
                      No medication doses scheduled within the ±24h active window.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {upcomingDoses.map((dose) => {
                      const statusBadge = getDoseStatusBadge(dose.status);
                      const isUnconfirmed = dose.status === 'SCHEDULED' || dose.status === 'REMINDED';
                      return (
                        <div
                          key={dose.id}
                          className="flex items-center justify-between p-3.5 bg-[#FAF8F3] hover:bg-[#EEF3E7]/60 border border-[#DDE5D1] rounded-2xl transition gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 mb-1 flex-wrap">
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${statusBadge.className}`}>
                                {statusBadge.label}
                              </span>
                              <span className="text-xs font-bold text-[#202521]">
                                Scheduled at {formatTime(dose.scheduledTime)}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#57635A]">
                              Date: {formatCircleDate(dose.scheduledTime)}
                              {dose.confirmedBy && ` • Confirmed by caregiver`}
                            </p>
                          </div>

                          {canConfirmDose && isUnconfirmed && (
                            <button
                              type="button"
                              onClick={() => setConfirmDoseTarget(dose)}
                              className="px-3 py-1.5 text-xs font-bold text-[#FAF8F3] bg-[#073B2C] hover:bg-[#0B4E3B] rounded-xl transition cursor-pointer shrink-0 shadow-xs"
                            >
                              Confirm
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>

            {/* Right Column: Supporting Panels (4 cols) */}
            <div className="lg:col-span-4 space-y-6">
              {/* Care Team Roster Snapshot */}
              <section
                aria-label="Care Team Roster"
                className="bg-white rounded-3xl border border-[#DDE5D1] p-6 shadow-xs"
              >
                <div className="flex items-center justify-between pb-3 mb-4 border-b border-[#DDE5D1]/60">
                  <h3 className="font-serif text-base font-normal text-[#073B2C]">
                    Care Team ({members.length})
                  </h3>
                  <Link
                    to="/members"
                    className="text-xs font-bold text-[#073B2C] hover:underline"
                  >
                    Manage &rarr;
                  </Link>
                </div>

                <div className="space-y-3">
                  {members.slice(0, 5).map((m) => {
                    const badge = getRoleBadge(m.role);
                    return (
                      <div
                        key={m.id}
                        className="flex items-center justify-between gap-2.5 p-2 rounded-xl hover:bg-[#FAF8F3] transition"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-full bg-[#DDE5D1] text-[#073B2C] font-bold text-xs flex items-center justify-center shrink-0">
                            {m.displayName ? m.displayName[0].toUpperCase() : 'M'}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#202521] truncate">
                              {m.displayName || 'Member'}
                            </p>
                            <p className="text-[10px] text-[#57635A]">
                              Joined {formatCircleDate(m.joinedAt)}
                            </p>
                          </div>
                        </div>
                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${badge.className}`}>
                          {badge.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Circle Privacy & Invariants Notice */}
              <section
                aria-label="Privacy Guarantees"
                className="bg-[#073B2C] text-[#FAF8F3] rounded-3xl p-6 shadow-xs"
              >
                <div className="flex items-center gap-2 mb-2">
                  <span className="w-2 h-2 rounded-full bg-[#DDF45B]" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#DDF45B]">
                    Care Invariants
                  </h3>
                </div>
                <h4 className="font-serif text-lg font-normal mb-2 leading-snug">
                  Grounded in Family Privacy
                </h4>
                <p className="text-xs text-[#DDE5D1]/80 leading-relaxed mb-4">
                  Kinova enforces strict least-privilege scoping: medical information remains between the care recipient and designated helpers.
                </p>
                <div className="space-y-1.5 text-[11px] text-[#DDE5D1]/70 border-t border-[#DDE5D1]/20 pt-3">
                  <div className="flex items-center gap-1.5">
                    <span>✓</span> Zero cross-circle data leaks (IDOR-safe)
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span>✓</span> ±24h operational dose window
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span>✓</span> WhatsApp-ready participant identities
                  </div>
                </div>
              </section>
            </div>
          </div>

          {/* Preserved Secondary Section: API Health, Database & Auth Status */}
          <section
            aria-label="System Health and Diagnostics"
            className="pt-6 border-t border-[#DDE5D1]"
          >
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#8A968D]">
                  Platform Diagnostics & Environment Health
                </h3>
                <span className="text-[11px] text-[#57635A]">Verified Step 4 Active</span>
              </div>
              <button
                type="button"
                onClick={() => setShowSystemStatus((prev) => !prev)}
                className="text-xs font-semibold text-[#073B2C] hover:bg-[#EEF3E7] py-1 px-2.5 rounded-lg border border-[#DDE5D1] bg-white transition flex items-center gap-1.5 cursor-pointer shadow-xs"
                aria-expanded={showSystemStatus}
              >
                <span>{showSystemStatus ? 'Hide' : 'View'} Platform Diagnostics</span>
                <span className="text-[10px]">{showSystemStatus ? '▲' : '▼'}</span>
              </button>
            </div>

            {showSystemStatus && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <StatusCard
                    title="API Health"
                    value={
                      status.health === 'loading'
                        ? 'Checking...'
                        : status.health === 'ok'
                        ? 'Healthy'
                        : 'Error'
                    }
                    icon={status.health === 'ok' ? '✅' : status.health === 'loading' ? '⏳' : '❌'}
                  />
                  <StatusCard
                    title="PostgreSQL Database"
                    value={status.database === 'connected' ? 'Connected' : status.database}
                    icon={status.database === 'connected' ? '✅' : '⏳'}
                  />
                  <StatusCard
                    title="Supabase Auth"
                    value={status.auth === 'configured' ? 'Configured' : status.auth}
                    icon={status.auth === 'configured' ? '✅' : '⏳'}
                  />
                </div>

                <div className="bg-white rounded-2xl shadow-xs border border-[#DDE5D1] p-5">
                  <h4 className="text-xs font-bold text-[#073B2C] uppercase tracking-wider mb-3">
                    Session & User Identity
                  </h4>
                  <div className="space-y-2 text-xs">
                    <InfoRow label="Supabase UUID" value={user?.id || '—'} />
                    <InfoRow label="Session Email" value={user?.email || '—'} />
                    <InfoRow label="Postgres User ID" value={status.user?.id || 'Loading...'} />
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Modals */}
      {currentCircleId && (
        <>
          {taskModalOpen && (
            <AddEditTaskModal
              isOpen={taskModalOpen}
              editingTask={null}
              members={members}
              circleId={currentCircleId}
              onClose={() => setTaskModalOpen(false)}
              onSuccess={async () => {
                setTaskModalOpen(false);
                await loadStreamData();
              }}
            />
          )}

          {completeTaskTarget && (
            <CompleteTaskModal
              isOpen={Boolean(completeTaskTarget)}
              task={completeTaskTarget}
              circleId={currentCircleId}
              onClose={() => setCompleteTaskTarget(null)}
              onSuccess={async () => {
                setCompleteTaskTarget(null);
                await loadStreamData();
              }}
            />
          )}

          {confirmDoseTarget && (
            <ConfirmDoseModal
              isOpen={Boolean(confirmDoseTarget)}
              dose={confirmDoseTarget}
              isOwner={role === 'OWNER'}
              circleId={currentCircleId}
              onClose={() => setConfirmDoseTarget(null)}
              onSuccess={async () => {
                setConfirmDoseTarget(null);
                await loadStreamData();
              }}
            />
          )}
        </>
      )}

      <CreateCircleModal
        isOpen={createCircleModalOpen}
        onClose={() => setCreateCircleModalOpen(false)}
      />
    </AppLayout>
  );
}

function StatusCard({ title, value, icon }: { title: string; value: string; icon: string }) {
  return (
    <div className="bg-white rounded-2xl shadow-xs border border-[#DDE5D1] p-4">
      <div className="flex items-center gap-2 mb-1.5">
        <span className="text-base">{icon}</span>
        <span className="text-xs font-medium text-[#57635A]">{title}</span>
      </div>
      <span className="text-sm font-semibold text-[#202521]">{value}</span>
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-4">
      <span className="text-xs font-medium text-[#57635A] sm:w-36 shrink-0">{label}</span>
      <code className="text-xs bg-[#FAF8F3] px-2.5 py-1 rounded-md text-[#202521] font-mono break-all border border-[#DDE5D1]">
        {value}
      </code>
    </div>
  );
}
