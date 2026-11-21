import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import type {
  MedicationSchedule,
  DoseInstance,
  DoseState,
  CircleMemberSummary,
} from '@kinova/shared';
import { useAuth } from '../contexts/AuthContext';
import { useCircle } from '../contexts/CircleContext';
import { api, ApiError } from '../lib/api';
import AppLayout from '../components/AppLayout';
import Header from '../components/Header';
import { formatCircleDate, getRoleDescription } from '../components/CircleOverview';
import { getRoleBadge } from '../components/CircleSwitcher';
import TransferBanner from '../components/TransferBanner';

export function getDoseStatusBadge(status: DoseState): { label: string; className: string } {
  switch (status) {
    case 'TAKEN':
      return { label: 'Taken', className: 'bg-[#EEF3E7] text-[#073B2C] border-emerald-300 text-emerald-800' };
    case 'SKIPPED':
      return { label: 'Skipped', className: 'bg-[#F5F1E5] text-slate-700 border-slate-300' };
    case 'NEEDS_ASSISTANCE':
      return { label: 'Needs Assistance', className: 'bg-orange-50 text-orange-700 border-orange-200' };
    case 'SCHEDULED':
      return { label: 'Scheduled', className: 'bg-[#FAF8F3] text-blue-800 border-blue-200' };
    case 'REMINDED':
      return { label: 'Reminded', className: 'bg-amber-50 text-amber-700 border-amber-200' };
    case 'UNCONFIRMED':
      return { label: 'Unconfirmed', className: 'bg-red-50 text-red-700 border-red-200' };
    case 'CANCELLED':
      return { label: 'Cancelled', className: 'bg-slate-50 text-slate-400 border-slate-200 line-through' };
    default:
      return { label: status, className: 'bg-[#FAF8F3] text-slate-600 border-slate-200' };
  }
}

export function formatTime(timeStr?: string | null): string {
  if (!timeStr) return '';
  return timeStr.slice(0, 5);
}

export function formatDateTime(isoString?: string | null): string {
  if (!isoString) return '—';
  try {
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

export function parseTimesOfDay(times: any): string[] {
  if (Array.isArray(times)) {
    return times.map(String).map((t) => t.trim()).filter(Boolean);
  }
  if (typeof times === 'string') {
    return times
      .replace(/[{}]/g, '')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
  }
  return [];
}

export default function MedicinesPage() {
  const { user } = useAuth();
  const {
    currentCircle,
    currentCircleId,
    currentCircleDetails,
    refreshCircleDetails,
    loading: circleContextLoading,
  } = useCircle();

  const [activeTab, setActiveTab] = useState<'schedules' | 'doses'>('schedules');
  const [schedules, setSchedules] = useState<MedicationSchedule[]>([]);
  const [doses, setDoses] = useState<DoseInstance[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [scheduleStatusFilter, setScheduleStatusFilter] = useState<'ALL' | 'ACTIVE' | 'ARCHIVED'>('ALL');
  const [doseStatusFilter, setDoseStatusFilter] = useState<'ALL' | 'PENDING' | 'TAKEN' | 'SKIPPED' | 'NEEDS_ASSISTANCE'>('ALL');

  // Modal states
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [editingSchedule, setEditingSchedule] = useState<MedicationSchedule | null>(null);
  const [confirmModalDose, setConfirmModalDose] = useState<DoseInstance | null>(null);
  const [archiveConfirmSchedule, setArchiveConfirmSchedule] = useState<MedicationSchedule | null>(null);

  const capabilities = currentCircleDetails?.capabilities;
  const isClosed = currentCircle?.status === 'CLOSED';
  const members = currentCircleDetails?.members || [];
  const pendingTransfer = currentCircleDetails?.pendingTransfer;
  const role = currentCircleDetails?.myRole || (currentCircle as any)?.role || 'HELPER';
  const roleBadge = getRoleBadge(role);

  const canManage = Boolean(capabilities?.canManageMedications) && !isClosed;
  const canConfirm = Boolean(capabilities?.canConfirmDose) && !isClosed;

  // Auto-dismiss success message after 5 seconds
  useEffect(() => {
    if (successMessage) {
      const timer = setTimeout(() => {
        setSuccessMessage(null);
      }, 5000);
      return () => clearTimeout(timer);
    }
  }, [successMessage]);

  const loadData = useCallback(async () => {
    if (!currentCircleId) {
      setSchedules([]);
      setDoses([]);
      setLoading(false);
      return;
    }

    setError(null);
    try {
      const [schedRes, doseRes] = await Promise.allSettled([
        api.medications.list(currentCircleId),
        api.medications.listDoses(currentCircleId),
      ]);

      let schedError: any = null;
      let doseError: any = null;

      if (schedRes.status === 'fulfilled') {
        setSchedules(schedRes.value.data || []);
      } else {
        setSchedules([]);
        schedError = schedRes.reason;
      }

      if (doseRes.status === 'fulfilled') {
        setDoses(doseRes.value.data || []);
      } else {
        setDoses([]);
        doseError = doseRes.reason;
      }

      // If both failed, display appropriate error feedback
      if (schedRes.status === 'rejected' && doseRes.status === 'rejected') {
        const isForbidden =
          schedError?.code === 'FORBIDDEN' ||
          schedError?.statusCode === 403 ||
          doseError?.code === 'FORBIDDEN' ||
          doseError?.statusCode === 403;
        if (isForbidden) {
          setError('You do not have permission to view medication details in this circle.');
        } else {
          setError(schedError?.message || doseError?.message || 'Failed to load medication information');
        }
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load medication information');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [currentCircleId]);

  useEffect(() => {
    setLoading(true);
    loadData();
  }, [loadData]);

  async function handleRefresh() {
    setRefreshing(true);
    await Promise.all([loadData(), refreshCircleDetails()]);
  }

  async function handleArchiveSchedule(scheduleId: string) {
    if (!currentCircleId) return;
    try {
      await api.medications.archive(currentCircleId, scheduleId);
      setArchiveConfirmSchedule(null);
      setSuccessMessage('Medication schedule archived successfully.');
      await loadData();
    } catch (err: any) {
      const msg =
        err?.code === 'FORBIDDEN' || err?.statusCode === 403
          ? 'You do not have permission to archive this medication schedule.'
          : err?.message || 'Failed to archive medication schedule';
      alert(msg);
    }
  }

  // Filtered schedules
  const filteredSchedules = useMemo(() => {
    return schedules.filter((s) => {
      // Status filter
      if (scheduleStatusFilter === 'ACTIVE' && s.status !== 'ACTIVE') return false;
      if (scheduleStatusFilter === 'ARCHIVED' && s.status !== 'ARCHIVED') return false;

      // Search query
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        const matchesName = s.name.toLowerCase().includes(query);
        const matchesDosage = s.dosage.toLowerCase().includes(query);
        const matchesInstructions = s.instructions?.toLowerCase().includes(query);
        const matchesAssignee = s.assignedMemberName?.toLowerCase().includes(query);
        if (!matchesName && !matchesDosage && !matchesInstructions && !matchesAssignee) {
          return false;
        }
      }
      return true;
    });
  }, [schedules, scheduleStatusFilter, searchQuery]);

  // Filtered doses
  const filteredDoses = useMemo(() => {
    return doses.filter((d) => {
      // Status filter
      if (doseStatusFilter === 'PENDING') {
        if (!['SCHEDULED', 'REMINDED', 'UNCONFIRMED'].includes(d.status)) return false;
      } else if (doseStatusFilter !== 'ALL') {
        if (d.status !== doseStatusFilter) return false;
      }

      // Search query
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        const schedule = schedules.find((s) => s.id === d.scheduleId);
        const matchesMedName = schedule?.name.toLowerCase().includes(query);
        const matchesNotes = d.confirmationNotes?.toLowerCase().includes(query);
        if (!matchesMedName && !matchesNotes) return false;
      }
      return true;
    });
  }, [doses, doseStatusFilter, searchQuery, schedules]);

  // Metrics
  const activeSchedulesCount = schedules.filter((s) => s.status === 'ACTIVE').length;
  const takenDosesCount = doses.filter((d) => d.status === 'TAKEN').length;
  const pendingDosesCount = doses.filter((d) => ['SCHEDULED', 'REMINDED', 'NEEDS_ASSISTANCE'].includes(d.status)).length;

  const isPageLoading = circleContextLoading || (loading && schedules.length === 0 && doses.length === 0);

  return (
    <AppLayout
      activeNav="Medicines"
      actionButton={
        canManage ? (
          <button
            type="button"
            onClick={() => {
              setEditingSchedule(null);
              setScheduleModalOpen(true);
            }}
            className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-[#073B2C] bg-[#DDF45B] hover:bg-[#CEE64C] rounded-xl transition cursor-pointer shadow-xs"
          >
            <span className="text-sm font-extrabold leading-none">+</span>
            <span>Add Medicine</span>
          </button>
        ) : undefined
      }
    >
      <div className="space-y-6 max-w-7xl mx-auto">
        {/* Pending Transfer Alert Banner */}
        {pendingTransfer && currentCircle && (
          <TransferBanner
            pendingTransfer={pendingTransfer}
            currentUserId={currentCircleDetails?.myUserId || user?.id || null}
            circleId={currentCircle.id}
            circleName={currentCircle.name}
            canInitiateTransfer={capabilities?.canInitiateTransfer}
            canAcceptTransfer={capabilities?.canAcceptTransfer}
            isClosed={isClosed}
            onSuccess={loadData}
          />
        )}

        {/* Executive Hero Summary Card */}
        <section
          aria-label="Care Circle Medicines Overview"
          className="bg-white rounded-3xl border border-[#DDE5D1] p-6 sm:p-8 shadow-xs relative overflow-hidden"
        >
          {refreshing && (
            <div className="absolute top-4 right-4 flex items-center gap-1.5 text-[10px] text-[#073B2C] bg-[#EEF3E7] px-2.5 py-1 rounded-full border border-[#DDE5D1] animate-pulse font-medium">
              <svg className="animate-spin h-3 w-3" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
              <span>Updating medicines...</span>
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
                  Care Medications
                </span>
                <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${roleBadge.className}`}>
                  {roleBadge.label}
                </span>
                {isClosed && (
                  <span className="text-[10px] uppercase font-bold px-2 py-0.5 bg-[#F5F1E5] text-[#57635A] rounded-full">
                    Archived Circle
                  </span>
                )}
              </div>

              <h1 className="font-serif text-2xl sm:text-3xl font-normal text-[#073B2C] tracking-tight truncate">
                {currentCircle ? `Medicines for ${currentCircle.recipientName || currentCircle.name}` : 'Medication Management'}
              </h1>

              <p className="text-xs text-[#57635A] mt-1 max-w-xl leading-relaxed">
                Active prescription schedules, daily dosage tracking, and verified caregiver administration logs.
              </p>
            </div>

            {/* Quick Actions */}
            <div className="flex items-center gap-2 flex-wrap shrink-0">
              {canManage && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingSchedule(null);
                    setScheduleModalOpen(true);
                  }}
                  className="px-4 py-2 text-xs font-bold text-[#073B2C] bg-[#DDF45B] hover:bg-[#CEE64C] rounded-xl transition shadow-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <span className="text-sm font-extrabold">+</span>
                  <span>Add Medicine</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleRefresh}
                disabled={refreshing || loading}
                className="px-3.5 py-2 text-xs font-semibold text-[#57635A] hover:text-[#073B2C] bg-[#FAF8F3] hover:bg-[#EEF3E7] border border-[#DDE5D1] rounded-xl transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                title="Refresh medicines"
              >
                <svg
                  className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
                <span>Refresh</span>
              </button>
            </div>
          </div>

          {/* Structured Metric Pills */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-6 pt-6 border-t border-[#DDE5D1]/60">
            <div className="bg-[#FAF8F3] border border-[#DDE5D1]/80 rounded-2xl p-3">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#8A968D] block">
                Active Regimens
              </span>
              <span className="text-lg font-serif font-medium text-[#073B2C]">
                {activeSchedulesCount} {activeSchedulesCount === 1 ? 'Medication' : 'Medications'}
              </span>
            </div>

            <div className="bg-[#FAF8F3] border border-[#DDE5D1]/80 rounded-2xl p-3">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#8A968D] block">
                Total Schedules
              </span>
              <span className="text-lg font-serif font-medium text-[#073B2C]">
                {schedules.length} {schedules.length === 1 ? 'Schedule' : 'Schedules'}
              </span>
            </div>

            <div className="bg-[#FAF8F3] border border-[#DDE5D1]/80 rounded-2xl p-3">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#8A968D] block">
                Doses Taken
              </span>
              <span className="text-lg font-serif font-medium text-[#073B2C]">
                {takenDosesCount} Recorded
              </span>
            </div>

            <div className="bg-[#FAF8F3] border border-[#DDE5D1]/80 rounded-2xl p-3">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#8A968D] block">
                Pending / Attention
              </span>
              <span className="text-lg font-serif font-medium text-[#073B2C]">
                {pendingDosesCount} Doses
              </span>
            </div>
          </div>
        </section>

        {/* Closed Circle Notice */}
        {isClosed && (
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl flex items-center gap-3 text-amber-800 text-xs">
            <span className="text-lg">🔒</span>
            <div>
              <p className="font-semibold">This care circle is closed</p>
              <p className="text-amber-700 mt-0.5">
                Medication schedules and dose records are preserved in read-only mode.
              </p>
            </div>
          </div>
        )}

        {/* Success Feedback Banner */}
        {successMessage && (
          <div className="p-4 bg-[#EEF3E7] border border-[#073B2C]/20 rounded-2xl flex items-center justify-between text-[#073B2C] text-xs shadow-xs animate-in fade-in slide-in-from-top-2 duration-200">
            <div className="flex items-center gap-2.5">
              <span className="w-5 h-5 rounded-full bg-[#073B2C] text-[#FAF8F3] flex items-center justify-center text-xs font-bold shrink-0">
                ✓
              </span>
              <span className="font-medium">{successMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setSuccessMessage(null)}
              className="text-[#57635A] hover:text-[#073B2C] p-1 cursor-pointer font-bold ml-4"
              title="Dismiss"
            >
              ✕
            </button>
          </div>
        )}

        {/* Error Banner */}
        {error && (
          <div className="p-4 bg-red-50 border border-red-200 rounded-2xl flex items-center justify-between text-red-800 text-xs shadow-xs">
            <div className="flex items-center gap-2">
              <span>⚠️</span>
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={handleRefresh}
              className="text-xs font-semibold underline hover:no-underline ml-4 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {/* Navigation Tabs and Search/Filter Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#DDE5D1] pb-4">
          {/* View Switcher Tabs */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('schedules')}
              className={`px-4 py-2 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-2 ${
                activeTab === 'schedules'
                  ? 'bg-[#073B2C] text-[#FAF8F3] shadow-xs'
                  : 'bg-white border border-[#DDE5D1] text-[#57635A] hover:text-[#073B2C] hover:bg-[#FAF8F3]'
              }`}
            >
              <span>Medication Schedules</span>
              <span
                className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                  activeTab === 'schedules'
                    ? 'bg-[#0B4E3B] text-[#DDF45B]'
                    : 'bg-[#FAF8F3] text-[#073B2C] border border-[#DDE5D1]'
                }`}
              >
                {schedules.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('doses')}
              className={`px-4 py-2 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-2 ${
                activeTab === 'doses'
                  ? 'bg-[#073B2C] text-[#FAF8F3] shadow-xs'
                  : 'bg-white border border-[#DDE5D1] text-[#57635A] hover:text-[#073B2C] hover:bg-[#FAF8F3]'
              }`}
            >
              <span>Dose Tracking</span>
              <span
                className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                  activeTab === 'doses'
                    ? 'bg-[#0B4E3B] text-[#DDF45B]'
                    : 'bg-[#FAF8F3] text-[#073B2C] border border-[#DDE5D1]'
                }`}
              >
                {doses.length}
              </span>
            </button>
          </div>

          {/* Search & Filter Controls */}
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Search Input */}
            <div className="relative min-w-[200px]">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={activeTab === 'schedules' ? 'Search medicines or caregivers...' : 'Search dose records...'}
                className="w-full text-xs pl-8 pr-3 py-1.5 bg-white border border-[#DDE5D1] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#073B2C] text-[#202521] placeholder-[#8A968D]"
              />
              <span className="absolute left-2.5 top-2 text-[#8A968D] text-xs pointer-events-none">
                🔍
              </span>
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1.5 text-xs text-[#8A968D] hover:text-[#202521]"
                >
                  ✕
                </button>
              )}
            </div>

            {/* Filter Pills for Schedules */}
            {activeTab === 'schedules' && (
              <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-[#DDE5D1] text-xs shadow-xs">
                {(['ALL', 'ACTIVE', 'ARCHIVED'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setScheduleStatusFilter(st)}
                    className={`px-2.5 py-1 rounded-lg font-medium transition cursor-pointer text-xs ${
                      scheduleStatusFilter === st
                        ? 'bg-[#073B2C] text-[#FAF8F3] font-semibold'
                        : 'text-[#57635A] hover:text-[#073B2C] hover:bg-[#FAF8F3]'
                    }`}
                  >
                    {st === 'ALL' ? 'All' : st.charAt(0) + st.slice(1).toLowerCase()}
                  </button>
                ))}
              </div>
            )}

            {/* Filter Pills for Doses */}
            {activeTab === 'doses' && (
              <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-[#DDE5D1] text-xs shadow-xs">
                {(['ALL', 'PENDING', 'TAKEN', 'SKIPPED', 'NEEDS_ASSISTANCE'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setDoseStatusFilter(st)}
                    className={`px-2.5 py-1 rounded-lg font-medium transition cursor-pointer text-xs ${
                      doseStatusFilter === st
                        ? 'bg-[#073B2C] text-[#FAF8F3] font-semibold'
                        : 'text-[#57635A] hover:text-[#073B2C] hover:bg-[#FAF8F3]'
                    }`}
                  >
                    {st === 'ALL'
                      ? 'All'
                      : st === 'NEEDS_ASSISTANCE'
                      ? 'Assistance'
                      : st.charAt(0) + st.slice(1).toLowerCase()}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Main Content Area */}
        {isPageLoading ? (
          <div className="py-20 text-center text-[#57635A]">
            <svg className="animate-spin h-7 w-7 mx-auto mb-3 text-[#073B2C]" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
            <p className="text-xs font-medium text-[#073B2C]">Loading care medication regimens...</p>
          </div>
        ) : !currentCircleId ? (
          <div className="bg-[#FAF8F3] rounded-3xl p-12 text-center border border-[#DDE5D1] shadow-xs">
            <span className="text-4xl block mb-3">⭕</span>
            <h3 className="font-serif text-xl font-normal text-[#073B2C] mb-1">No care circle selected</h3>
            <p className="text-xs text-[#57635A] max-w-sm mx-auto">
              Please select or create a care circle from the header to view and manage medicines.
            </p>
          </div>
        ) : activeTab === 'schedules' ? (
          /* =========================================================================
             Schedules List
             ========================================================================= */
          filteredSchedules.length === 0 ? (
            <div className="bg-[#FAF8F3] rounded-3xl p-12 text-center border border-[#DDE5D1] shadow-xs">
              <div className="w-14 h-14 rounded-2xl bg-[#EEF3E7] border border-[#DDE5D1] mx-auto mb-4 flex items-center justify-center text-2xl">
                💊
              </div>
              <h3 className="font-serif text-xl font-normal text-[#073B2C] mb-1.5">
                {searchQuery || scheduleStatusFilter !== 'ALL'
                  ? 'No matching medicines found'
                  : 'No medicines configured yet'}
              </h3>
              <p className="text-xs text-[#57635A] max-w-md mx-auto mb-6 leading-relaxed">
                {searchQuery || scheduleStatusFilter !== 'ALL'
                  ? 'Try adjusting your search terms or filter criteria to see existing medication schedules.'
                  : 'Add prescription medicines, dosages, daily administration schedules, and caregiver assignments to streamline care coordination.'}
              </p>
              {canManage && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingSchedule(null);
                    setScheduleModalOpen(true);
                  }}
                  className="px-5 py-2.5 bg-[#DDF45B] hover:bg-[#CEE64C] text-[#073B2C] font-bold text-xs rounded-xl shadow-xs transition cursor-pointer"
                >
                  + Add First Medicine
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {filteredSchedules.map((schedule) => {
                const isArchived = schedule.status === 'ARCHIVED';
                const times = parseTimesOfDay(schedule.timesOfDay);

                return (
                  <div
                    key={schedule.id}
                    className={`bg-white rounded-3xl p-6 border shadow-xs transition flex flex-col justify-between ${
                      isArchived
                        ? 'border-[#DDE5D1] bg-[#FAF8F3]/70 opacity-80'
                        : 'border-[#DDE5D1] hover:border-[#073B2C]/40 hover:shadow-sm'
                    }`}
                  >
                    <div>
                      {/* Card Header: Name, Dosage, Status */}
                      <div className="flex items-start justify-between gap-3 mb-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="font-serif text-lg font-bold text-[#073B2C] tracking-tight truncate">
                              {schedule.name}
                            </h3>
                            <span className="text-xs font-bold px-2.5 py-0.5 bg-[#EEF3E7] text-[#073B2C] border border-[#073B2C]/20 rounded-lg">
                              {schedule.dosage}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 mt-1">
                            <span className="text-xs text-[#57635A]">
                              Frequency:{' '}
                              <strong className="text-[#202521] font-semibold">{schedule.frequency}</strong>
                            </span>
                          </div>
                        </div>

                        <span
                          className={`text-[10px] font-bold px-2.5 py-1 rounded-full border shrink-0 ${
                            isArchived
                              ? 'bg-slate-100 text-slate-600 border-slate-200'
                              : 'bg-[#EEF3E7] text-[#073B2C] border-[#073B2C]/20'
                          }`}
                        >
                          {isArchived ? 'Archived' : 'Active'}
                        </span>
                      </div>

                      {/* Daily Administration Times */}
                      <div className="mt-3.5">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-[#8A968D] block mb-1.5">
                          Daily Administration Times
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {times.length > 0 ? (
                            times.map((t) => (
                              <span
                                key={t}
                                className="text-xs font-mono font-medium px-2.5 py-1 bg-[#FAF8F3] text-[#073B2C] border border-[#DDE5D1] rounded-lg flex items-center gap-1 shadow-2xs"
                              >
                                <span>🕒</span>
                                <span>{formatTime(t)}</span>
                              </span>
                            ))
                          ) : (
                            <span className="text-xs text-[#8A968D] italic">No times configured</span>
                          )}
                        </div>
                      </div>

                      {/* Instructions Callout */}
                      {schedule.instructions && (
                        <div className="mt-3.5 p-3 rounded-2xl bg-[#FAF8F3] border-l-4 border-[#073B2C] border border-t-[#DDE5D1] border-r-[#DDE5D1] border-b-[#DDE5D1] text-xs text-[#202521] leading-relaxed">
                          <span className="font-bold text-[#073B2C] block text-[10px] uppercase tracking-wider mb-0.5">
                            Instructions
                          </span>
                          {schedule.instructions}
                        </div>
                      )}

                      {/* Caregiver Assignment & Dates Info */}
                      <div className="mt-4 pt-3.5 border-t border-[#DDE5D1]/80 flex flex-wrap items-center justify-between gap-2 text-xs text-[#57635A]">
                        <div className="flex items-center gap-1.5">
                          {schedule.assignedMemberName ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EEF3E7] text-[#073B2C] border border-[#073B2C]/15 font-medium">
                              <span>👤</span>
                              <span>Assigned: <strong>{schedule.assignedMemberName}</strong></span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FAF8F3] text-[#8A968D] border border-[#DDE5D1]">
                              <span>👤</span>
                              <span>Unassigned (Circle Caregivers)</span>
                            </span>
                          )}
                        </div>

                        <div className="text-[11px] text-[#8A968D]">
                          {schedule.startDate && `Started ${schedule.startDate}`}
                          {schedule.endDate ? ` · Ends ${schedule.endDate}` : ' · Ongoing'}
                        </div>
                      </div>
                    </div>

                    {/* Actions for Manager (Owner) */}
                    {canManage && (
                      <div className="mt-4 pt-3 border-t border-[#DDE5D1]/60 flex items-center justify-end gap-2">
                        {!isArchived && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSchedule(schedule);
                              setScheduleModalOpen(true);
                            }}
                            className="px-3.5 py-1.5 text-xs font-semibold text-[#073B2C] hover:bg-[#EEF3E7] border border-[#DDE5D1] rounded-xl transition cursor-pointer shadow-2xs"
                          >
                            Edit Schedule
                          </button>
                        )}
                        {!isArchived ? (
                          <button
                            type="button"
                            onClick={() => setArchiveConfirmSchedule(schedule)}
                            className="px-3.5 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 border border-red-200 rounded-xl transition cursor-pointer shadow-2xs"
                          >
                            Archive
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400 italic">Archived Record</span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : (
          /* =========================================================================
             Dose Tracking List
             ========================================================================= */
          filteredDoses.length === 0 ? (
            <div className="bg-[#FAF8F3] rounded-3xl p-12 text-center border border-[#DDE5D1] shadow-xs">
              <div className="w-14 h-14 rounded-2xl bg-[#EEF3E7] border border-[#DDE5D1] mx-auto mb-4 flex items-center justify-center text-2xl">
                🕒
              </div>
              <h3 className="font-serif text-xl font-normal text-[#073B2C] mb-1.5">
                {searchQuery || doseStatusFilter !== 'ALL'
                  ? 'No matching doses found'
                  : 'No doses recorded yet'}
              </h3>
              <p className="text-xs text-[#57635A] max-w-sm mx-auto">
                Dose instances are automatically generated from active medication schedules and recorded here.
              </p>
            </div>
          ) : (
            <div className="bg-white rounded-3xl border border-[#DDE5D1] shadow-xs overflow-hidden">
              <div className="divide-y divide-[#DDE5D1]/60">
                {filteredDoses.map((dose) => {
                  const statusBadge = getDoseStatusBadge(dose.status);
                  const isTerminal = ['TAKEN', 'SKIPPED', 'CANCELLED'].includes(dose.status);
                  const schedule = schedules.find((s) => s.id === dose.scheduleId);

                  return (
                    <div
                      key={dose.id}
                      className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[#FAF8F3]/60 transition"
                    >
                      <div className="flex items-start gap-3.5 min-w-0">
                        <div className="w-10 h-10 rounded-2xl bg-[#EEF3E7] border border-[#073B2C]/20 flex items-center justify-center text-[#073B2C] text-sm shrink-0">
                          💊
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-bold text-[#202521]">
                              {schedule?.name || 'Medication Regimen'}
                            </span>
                            {schedule?.dosage && (
                              <span className="text-xs font-semibold px-2 py-0.5 bg-[#EEF3E7] text-[#073B2C] border border-[#073B2C]/15 rounded-md">
                                {schedule.dosage}
                              </span>
                            )}
                            <span
                              className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${statusBadge.className}`}
                            >
                              {statusBadge.label}
                            </span>
                            {dose.isOnBehalf && (
                              <span className="text-[10px] font-semibold px-2 py-0.5 bg-[#FAF8F3] text-[#0D6255] border border-[#DDE5D1] rounded-full">
                                On Behalf
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-2 mt-1 text-xs text-[#57635A] flex-wrap">
                            <span>
                              Scheduled: <strong className="text-[#202521] font-mono">{formatDateTime(dose.scheduledTime)}</strong>
                            </span>
                            {dose.confirmedAt && (
                              <span className="text-emerald-700 font-medium">
                                · Confirmed: {formatDateTime(dose.confirmedAt)}
                              </span>
                            )}
                          </div>

                          {dose.confirmationNotes && (
                            <p className="text-xs text-[#57635A] bg-[#FAF8F3] p-2 rounded-xl mt-2 max-w-md border border-[#DDE5D1]">
                              📝 <strong className="text-[#202521]">Notes:</strong> {dose.confirmationNotes}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                        {!isTerminal && canConfirm ? (
                          <button
                            type="button"
                            onClick={() => setConfirmModalDose(dose)}
                            className="px-4 py-2 bg-[#073B2C] hover:bg-[#0B4E3B] text-[#FAF8F3] font-bold text-xs rounded-xl shadow-xs transition cursor-pointer"
                          >
                            Confirm Dose
                          </button>
                        ) : dose.confirmedAt ? (
                          <span className="text-xs text-[#8A968D] flex items-center gap-1 font-medium">
                            <span className="text-emerald-600">✓</span> Logged
                          </span>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )
        )}
      </div>

      {/* Add / Edit Medicine Modal */}
      {scheduleModalOpen && (
        <AddEditMedicineModal
          isOpen={scheduleModalOpen}
          editingSchedule={editingSchedule}
          members={members}
          circleId={currentCircleId!}
          onClose={() => setScheduleModalOpen(false)}
          onSuccess={async () => {
            setScheduleModalOpen(false);
            setSuccessMessage(
              editingSchedule
                ? `Medication '${editingSchedule.name}' updated successfully.`
                : 'New medicine schedule added successfully.'
            );
            await loadData();
          }}
        />
      )}

      {/* Confirm Dose Modal */}
      {confirmModalDose && (
        <ConfirmDoseModal
          isOpen={Boolean(confirmModalDose)}
          dose={confirmModalDose}
          isOwner={Boolean(capabilities?.canManageMedications)}
          circleId={currentCircleId!}
          onClose={() => setConfirmModalDose(null)}
          onSuccess={async () => {
            setConfirmModalDose(null);
            setSuccessMessage('Dose administration confirmed successfully.');
            await loadData();
          }}
        />
      )}

      {/* Archive Schedule Confirmation Modal */}
      {archiveConfirmSchedule && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#202521]/60 backdrop-blur-xs">
          <div className="bg-[#FAF8F3] rounded-3xl p-6 sm:p-8 max-w-sm w-full border border-[#DDE5D1] shadow-2xl">
            <h3 className="font-serif text-xl font-normal text-[#073B2C] mb-2">Archive Medicine?</h3>
            <p className="text-xs text-[#57635A] leading-relaxed mb-6">
              Are you sure you want to archive <strong>{archiveConfirmSchedule.name}</strong>?
              Future scheduled doses will be automatically cancelled. Past administration history will remain safely preserved.
            </p>
            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setArchiveConfirmSchedule(null)}
                className="px-4 py-2 text-xs font-semibold text-[#57635A] hover:bg-[#EEF3E7] border border-[#DDE5D1] rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleArchiveSchedule(archiveConfirmSchedule.id)}
                className="px-4 py-2 text-xs font-bold bg-red-600 hover:bg-red-700 text-white rounded-xl shadow-xs transition cursor-pointer"
              >
                Yes, Archive
              </button>
            </div>
          </div>
        </div>
      )}
    </AppLayout>
  );
}

// ---------------------------------------------------------------------------
// Add / Edit Medicine Modal Component
// ---------------------------------------------------------------------------
export interface AddEditMedicineModalProps {
  isOpen: boolean;
  editingSchedule: MedicationSchedule | null;
  members: CircleMemberSummary[];
  circleId: string;
  onClose: () => void;
  onSuccess: () => Promise<void>;
}

export function AddEditMedicineModal({
  isOpen,
  editingSchedule,
  members,
  circleId,
  onClose,
  onSuccess,
}: AddEditMedicineModalProps) {
  const [name, setName] = useState(editingSchedule?.name || '');
  const [dosage, setDosage] = useState(editingSchedule?.dosage || '');
  const [frequency, setFrequency] = useState(editingSchedule?.frequency || 'DAILY');
  const [timesString, setTimesString] = useState(
    parseTimesOfDay(editingSchedule?.timesOfDay).join(', ') || '08:00'
  );
  const [instructions, setInstructions] = useState(editingSchedule?.instructions || '');
  const [assignedMemberId, setAssignedMemberId] = useState(editingSchedule?.assignedMemberId || '');
  const [startDate, setStartDate] = useState(editingSchedule?.startDate || new Date().toISOString().split('T')[0]);
  const [endDate, setEndDate] = useState(editingSchedule?.endDate || '');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setName(editingSchedule?.name || '');
      setDosage(editingSchedule?.dosage || '');
      setFrequency(editingSchedule?.frequency || 'DAILY');
      setTimesString(parseTimesOfDay(editingSchedule?.timesOfDay).join(', ') || '08:00');
      setInstructions(editingSchedule?.instructions || '');
      setAssignedMemberId(editingSchedule?.assignedMemberId || '');
      setStartDate(editingSchedule?.startDate || new Date().toISOString().split('T')[0]);
      setEndDate(editingSchedule?.endDate || '');
      setFormError(null);
      setSubmitting(false);
    }
  }, [isOpen, editingSchedule]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && isOpen && !submitting) {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    // Parse times
    const times = timesString
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0);

    const timeRegex = /^([01]\d|2[0-3]):[0-5]\d$/;
    for (const t of times) {
      if (!timeRegex.test(t)) {
        setFormError(`Invalid time format '${t}'. Must be in 24-hour HH:MM format (e.g. 08:00, 20:00).`);
        return;
      }
    }

    if (times.length === 0) {
      setFormError('At least one daily dose time is required (e.g. 08:00).');
      return;
    }

    if (new Set(times).size !== times.length) {
      setFormError('Duplicate dose times are not permitted.');
      return;
    }

    if (endDate && startDate && endDate < startDate) {
      setFormError('End date cannot be earlier than start date.');
      return;
    }

    setSubmitting(true);
    try {
      if (editingSchedule) {
        await api.medications.update(circleId, editingSchedule.id, {
          name: name.trim(),
          dosage: dosage.trim(),
          frequency: frequency.trim(),
          timesOfDay: times,
          instructions: instructions.trim() || null,
          assignedMemberId: assignedMemberId || null,
          startDate,
          endDate: endDate || null,
        });
      } else {
        await api.medications.create(circleId, {
          name: name.trim(),
          dosage: dosage.trim(),
          frequency: frequency.trim(),
          timesOfDay: times,
          instructions: instructions.trim() || null,
          assignedMemberId: assignedMemberId || null,
          startDate,
          endDate: endDate || null,
        });
      }
      await onSuccess();
    } catch (err: any) {
      const msg =
        err?.code === 'FORBIDDEN' || err?.statusCode === 403
          ? 'You do not have permission to modify this medication schedule.'
          : err?.message || 'Failed to save medication schedule';
      setFormError(msg);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#202521]/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-[#FAF8F3] rounded-3xl p-6 sm:p-8 max-w-lg w-full border border-[#DDE5D1] shadow-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-5">
          <div>
            <h3 className="font-serif text-xl font-normal text-[#073B2C]">
              {editingSchedule ? 'Edit Medicine Schedule' : 'Add New Medicine'}
            </h3>
            <p className="text-xs text-[#57635A] mt-0.5">
              Configure medication details, administration schedule, and caregiver coverage.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[#57635A] hover:text-[#073B2C] p-1.5 rounded-xl hover:bg-[#EEF3E7] transition cursor-pointer text-sm font-bold"
          >
            ✕
          </button>
        </div>

        {formError && (
          <div className="mb-4 p-3.5 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-700 flex items-center gap-2">
            <span>⚠️</span>
            <span>{formError}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-[#073B2C] mb-1">
                Medicine Name *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Lisinopril, Metformin"
                className="w-full text-xs px-3.5 py-2.5 bg-white border border-[#DDE5D1] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#073B2C] text-[#202521]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#073B2C] mb-1">
                Dosage *
              </label>
              <input
                type="text"
                required
                value={dosage}
                onChange={(e) => setDosage(e.target.value)}
                placeholder="e.g. 10mg, 1 tablet"
                className="w-full text-xs px-3.5 py-2.5 bg-white border border-[#DDE5D1] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#073B2C] text-[#202521]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-[#073B2C] mb-1">
                Frequency *
              </label>
              <select
                value={frequency}
                onChange={(e) => setFrequency(e.target.value)}
                className="w-full text-xs px-3.5 py-2.5 bg-white border border-[#DDE5D1] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#073B2C] text-[#202521]"
              >
                <option value="DAILY">Daily</option>
                <option value="TWICE_DAILY">Twice Daily</option>
                <option value="THREE_TIMES_DAILY">Three Times Daily</option>
                <option value="EVERY_OTHER_DAY">Every Other Day</option>
                <option value="WEEKLY">Weekly</option>
                <option value="AS_NEEDED">As Needed (PRN)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#073B2C] mb-1">
                Times of Day (24h HH:MM) *
              </label>
              <input
                type="text"
                required
                value={timesString}
                onChange={(e) => setTimesString(e.target.value)}
                placeholder="08:00, 20:00"
                className="w-full text-xs px-3.5 py-2.5 bg-white border border-[#DDE5D1] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#073B2C] font-mono text-[#202521]"
              />
              <span className="text-[10px] text-[#8A968D] block mt-0.5">Comma-separated (e.g. 08:00, 20:00)</span>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#073B2C] mb-1">
              Caregiver Assignment (Optional)
            </label>
            <select
              value={assignedMemberId}
              onChange={(e) => setAssignedMemberId(e.target.value)}
              className="w-full text-xs px-3.5 py-2.5 bg-white border border-[#DDE5D1] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#073B2C] text-[#202521]"
            >
              <option value="">Unassigned (Open to All Circle Caregivers)</option>
              {members.map((m) => {
                const uId = (m as any).userId || (m as any).user_id || (m as any).user?.id || m.id;
                return (
                  <option key={m.id} value={uId}>
                    {m.displayName || 'Member'} ({m.role})
                  </option>
                );
              })}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-[#073B2C] mb-1">
                Start Date *
              </label>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full text-xs px-3.5 py-2.5 bg-white border border-[#DDE5D1] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#073B2C] text-[#202521]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#073B2C] mb-1">
                End Date (Optional)
              </label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full text-xs px-3.5 py-2.5 bg-white border border-[#DDE5D1] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#073B2C] text-[#202521]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#073B2C] mb-1">
              Care Instructions (Optional)
            </label>
            <textarea
              rows={2}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="e.g. Take with a glass of water after meals. Do not crush."
              className="w-full text-xs px-3.5 py-2.5 bg-white border border-[#DDE5D1] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#073B2C] text-[#202521] leading-relaxed"
            />
          </div>

          <div className="pt-3 border-t border-[#DDE5D1]/80 flex justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2.5 text-xs font-semibold text-[#57635A] hover:bg-[#EEF3E7] border border-[#DDE5D1] rounded-xl transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 text-xs font-bold bg-[#073B2C] hover:bg-[#0B4E3B] text-[#FAF8F3] rounded-xl shadow-xs transition cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Saving...' : editingSchedule ? 'Save Changes' : 'Create Medicine'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Confirm Dose Modal Component
// ---------------------------------------------------------------------------
export interface ConfirmDoseModalProps {
  isOpen: boolean;
  dose: DoseInstance;
  isOwner: boolean;
  circleId: string;
  onClose: () => void;
  onSuccess: () => Promise<void>;
}

export function ConfirmDoseModal({
  isOpen,
  dose,
  isOwner,
  circleId,
  onClose,
  onSuccess,
}: ConfirmDoseModalProps) {
  const [status, setStatus] = useState<'TAKEN' | 'SKIPPED' | 'NEEDS_ASSISTANCE'>('TAKEN');
  const [notes, setNotes] = useState('');
  const [isOnBehalf, setIsOnBehalf] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setStatus('TAKEN');
      setNotes('');
      setIsOnBehalf(false);
      setModalError(null);
      setSubmitting(false);
    }
  }, [isOpen]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && isOpen && !submitting) {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setModalError(null);
    setSubmitting(true);

    try {
      await api.medications.confirmDose(circleId, dose.id, {
        status,
        notes: notes.trim() || null,
        isOnBehalf: isOwner ? isOnBehalf : false,
      });
      await onSuccess();
    } catch (err: any) {
      const msg =
        err?.code === 'FORBIDDEN' || err?.statusCode === 403
          ? 'You do not have permission to confirm this dose.'
          : err?.message || 'Failed to record dose confirmation';
      setModalError(msg);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#202521]/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-[#FAF8F3] rounded-3xl p-6 sm:p-8 max-w-md w-full border border-[#DDE5D1] shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="font-serif text-xl font-normal text-[#073B2C]">Confirm Dose</h3>
            <p className="text-xs text-[#57635A] mt-0.5">
              Scheduled for: <strong className="text-[#202521] font-mono">{formatDateTime(dose.scheduledTime)}</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-[#57635A] hover:text-[#073B2C] p-1.5 rounded-xl hover:bg-[#EEF3E7] transition cursor-pointer text-sm font-bold"
          >
            ✕
          </button>
        </div>

        {modalError && (
          <div className="mb-4 p-3.5 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-700 flex items-center gap-2">
            <span>⚠️</span>
            <span>{modalError}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#073B2C] mb-2">
              Dose Status *
            </label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setStatus('TAKEN')}
                className={`py-2 px-3 text-xs font-semibold rounded-xl border transition cursor-pointer text-center ${
                  status === 'TAKEN'
                    ? 'bg-[#073B2C] text-[#FAF8F3] border-[#073B2C] shadow-xs'
                    : 'bg-white text-[#57635A] border-[#DDE5D1] hover:border-[#073B2C]/40'
                }`}
              >
                ✅ Taken
              </button>

              <button
                type="button"
                onClick={() => setStatus('SKIPPED')}
                className={`py-2 px-3 text-xs font-semibold rounded-xl border transition cursor-pointer text-center ${
                  status === 'SKIPPED'
                    ? 'bg-[#57635A] text-white border-[#57635A] shadow-xs'
                    : 'bg-white text-[#57635A] border-[#DDE5D1] hover:border-[#073B2C]/40'
                }`}
              >
                ⏭ Skipped
              </button>

              <button
                type="button"
                onClick={() => setStatus('NEEDS_ASSISTANCE')}
                className={`py-2 px-3 text-xs font-semibold rounded-xl border transition cursor-pointer text-center ${
                  status === 'NEEDS_ASSISTANCE'
                    ? 'bg-amber-700 text-white border-amber-700 shadow-xs'
                    : 'bg-white text-[#57635A] border-[#DDE5D1] hover:border-amber-300'
                }`}
              >
                ⚠️ Assistance
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#073B2C] mb-1">
              Notes / Observations (Optional)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Taken with breakfast. No adverse effects observed."
              className="w-full text-xs px-3.5 py-2.5 bg-white border border-[#DDE5D1] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#073B2C] text-[#202521] leading-relaxed"
            />
          </div>

          {isOwner && (
            <div className="flex items-center gap-2 pt-1">
              <input
                type="checkbox"
                id="isOnBehalf"
                checked={isOnBehalf}
                onChange={(e) => setIsOnBehalf(e.target.checked)}
                className="rounded border-[#DDE5D1] text-[#073B2C] focus:ring-[#073B2C] h-4 w-4 cursor-pointer"
              />
              <label htmlFor="isOnBehalf" className="text-xs text-[#57635A] select-none cursor-pointer font-medium">
                Record on behalf of recipient/caregiver
              </label>
            </div>
          )}

          <div className="pt-3 border-t border-[#DDE5D1]/80 flex justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2.5 text-xs font-semibold text-[#57635A] hover:bg-[#EEF3E7] border border-[#DDE5D1] rounded-xl transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 text-xs font-bold bg-[#073B2C] hover:bg-[#0B4E3B] text-[#FAF8F3] rounded-xl shadow-xs transition cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Confirming...' : 'Save Confirmation'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
