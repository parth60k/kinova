import { useState, useRef, useEffect } from 'react';
import type { CircleRole, CircleStatus } from '@kinova/shared';
import { useCircle } from '../contexts/CircleContext';
import CreateCircleModal from './CreateCircleModal';

export function getRoleBadge(role: CircleRole) {
  switch (role) {
    case 'OWNER':
      return {
        label: 'Owner',
        className: 'bg-purple-50 text-purple-700 border-purple-200',
      };
    case 'FAMILY_MEMBER':
      return {
        label: 'Family',
        className: 'bg-blue-50 text-blue-700 border-blue-200',
      };
    case 'HELPER':
      return {
        label: 'Helper',
        className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      };
    case 'RECIPIENT':
      return {
        label: 'Recipient',
        className: 'bg-amber-50 text-amber-700 border-amber-200',
      };
    default:
      return {
        label: role,
        className: 'bg-slate-50 text-slate-700 border-slate-200',
      };
  }
}

export default function CircleSwitcher() {
  const {
    circles,
    currentCircleId,
    currentCircle,
    loading,
    detailsLoading,
    selectCircle,
  } = useCircle();

  const [isOpen, setIsOpen] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Close dropdown on click outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  // Close dropdown on Escape key
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && isOpen) {
        setIsOpen(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  const activeCircles = circles.filter((c) => c.status === 'ACTIVE');
  const closedCircles = circles.filter((c) => c.status === 'CLOSED');

  async function handleSelect(circleId: string) {
    if (circleId === currentCircleId) {
      setIsOpen(false);
      return;
    }
    setSwitchError(null);
    try {
      await selectCircle(circleId);
      setIsOpen(false);
    } catch (err: any) {
      setSwitchError(err?.message || 'Failed to switch circle');
    }
  }

  // Loading skeleton state
  if (loading && circles.length === 0) {
    return (
      <div className="flex items-center gap-2 px-3 py-1.5 bg-slate-100 rounded-xl animate-pulse text-xs text-slate-500 font-medium">
        <svg className="animate-spin h-3.5 w-3.5 text-slate-400" viewBox="0 0 24 24">
          <circle
            className="opacity-25"
            cx="12"
            cy="12"
            r="10"
            stroke="currentColor"
            strokeWidth="4"
            fill="none"
          />
          <path
            className="opacity-75"
            fill="currentColor"
            d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
          />
        </svg>
        <span>Loading circles...</span>
      </div>
    );
  }

  return (
    <div className="relative inline-block text-left" ref={dropdownRef}>
      {/* Trigger Button */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="flex items-center gap-2.5 px-3 py-1.5 bg-white hover:bg-[#FAF8F3] border border-[#DDE5D1] rounded-xl transition text-left cursor-pointer focus:ring-2 focus:ring-[#073B2C]/20 outline-none max-w-xs sm:max-w-sm shadow-xs"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label="Circle switcher"
      >
        <span className="w-2.5 h-2.5 rounded-full bg-[#073B2C] shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-semibold text-[#202521] truncate">
              {currentCircle ? currentCircle.name : 'No circle selected'}
            </span>
            {currentCircle?.status === 'CLOSED' && (
              <span className="text-[10px] uppercase font-bold px-1.5 py-0.2 bg-[#F5F1E5] text-[#57635A] rounded">
                Closed
              </span>
            )}
          </div>
          {currentCircle && (
            <p className="text-[11px] text-[#57635A] truncate">
              For {currentCircle.recipientName}
            </p>
          )}
        </div>
        <svg
          className={`w-3.5 h-3.5 text-[#57635A] transition-transform shrink-0 ml-1 ${
            isOpen ? 'rotate-180' : ''
          }`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth="2.5"
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {/* Dropdown Menu */}
      {isOpen && (
        <div
          className="absolute right-0 mt-2 w-[calc(100vw-2rem)] sm:w-80 max-w-sm bg-white rounded-2xl shadow-xl border border-[#DDE5D1] py-2 z-50 overflow-hidden"
          role="listbox"
          aria-label="Available Care Circles"
        >
          {/* Header */}
          <div className="px-3.5 py-1.5 border-b border-[#DDE5D1]/60 flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#8A968D]">
              Care Circles
            </span>
            {detailsLoading && (
              <span className="flex items-center gap-1 text-[11px] text-[#073B2C] font-medium">
                <svg className="animate-spin h-3 w-3" viewBox="0 0 24 24">
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="4"
                    fill="none"
                  />
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                  />
                </svg>
                Syncing...
              </span>
            )}
          </div>

          {/* Switch Error Alert */}
          {switchError && (
            <div className="mx-3 mt-2 p-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-600">
              {switchError}
            </div>
          )}

          {/* Circle List or Empty State */}
          <div className="max-h-72 overflow-y-auto py-1">
            {circles.length === 0 ? (
              <div className="px-4 py-5 text-center">
                <div className="w-9 h-9 rounded-full bg-[#FAF8F3] text-[#8A968D] flex items-center justify-center mx-auto mb-2 text-sm font-semibold">
                  ⭕
                </div>
                <p className="text-xs font-semibold text-[#202521]">No care circles yet</p>
                <p className="text-[11px] text-[#57635A] mt-1 max-w-[200px] mx-auto">
                  Create your first circle to start coordinating care with family and helpers.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setIsOpen(false);
                    setIsModalOpen(true);
                  }}
                  className="mt-3 px-3.5 py-1.5 text-xs font-semibold text-[#FAF8F3] bg-[#073B2C] hover:bg-[#0B4E3B] rounded-xl transition inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <span>+</span> Create First Circle
                </button>
              </div>
            ) : (
              <>
                {/* Active Circles */}
                {activeCircles.map((circle) => {
                  const isSelected = circle.id === currentCircleId;
                  const roleBadge = getRoleBadge(circle.myRole);
                  return (
                    <button
                      key={circle.id}
                      type="button"
                      onClick={() => handleSelect(circle.id)}
                      className={`w-full px-3.5 py-2.5 flex items-center justify-between text-left transition hover:bg-[#FAF8F3] cursor-pointer ${
                        isSelected ? 'bg-[#EEF3E7] font-medium' : ''
                      }`}
                      role="option"
                      aria-selected={isSelected}
                    >
                      <div className="min-w-0 pr-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              isSelected ? 'bg-[#073B2C]' : 'bg-[#DDE5D1]'
                            }`}
                          />
                          <span className="text-xs font-semibold text-[#202521] truncate">
                            {circle.name}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#57635A] pl-4 truncate">
                          For {circle.recipientName} • {circle.memberCount}{' '}
                          {circle.memberCount === 1 ? 'member' : 'members'}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${roleBadge.className}`}
                        >
                          {roleBadge.label}
                        </span>
                        {isSelected && (
                          <svg
                            className="w-4 h-4 text-[#073B2C] shrink-0 ml-1"
                            viewBox="0 0 20 20"
                            fill="currentColor"
                          >
                            <path
                              fillRule="evenodd"
                              d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                              clipRule="evenodd"
                            />
                          </svg>
                        )}
                      </div>
                    </button>
                  );
                })}

                {/* Closed Circles */}
                {closedCircles.length > 0 && (
                  <div className="mt-1 pt-1 border-t border-[#DDE5D1]/60">
                    <div className="px-3.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[#8A968D]">
                      Closed Circles
                    </div>
                    {closedCircles.map((circle) => {
                      const isSelected = circle.id === currentCircleId;
                      const roleBadge = getRoleBadge(circle.myRole);
                      return (
                        <button
                          key={circle.id}
                          type="button"
                          onClick={() => handleSelect(circle.id)}
                          className={`w-full px-3.5 py-2 flex items-center justify-between text-left transition hover:bg-[#FAF8F3] opacity-75 hover:opacity-100 ${
                            isSelected ? 'bg-[#FAF8F3] font-medium' : ''
                          }`}
                          role="option"
                          aria-selected={isSelected}
                        >
                          <div className="min-w-0 pr-2">
                            <div className="flex items-center gap-2">
                              <span className="w-2 h-2 rounded-full bg-[#8A968D] shrink-0" />
                              <span className="text-xs text-[#57635A] truncate">
                                {circle.name}
                              </span>
                              <span className="text-[9px] uppercase font-bold px-1.5 py-0.2 bg-[#F5F1E5] text-[#57635A] rounded">
                                Closed
                              </span>
                            </div>
                            <p className="text-[11px] text-[#8A968D] pl-4 truncate">
                              For {circle.recipientName}
                            </p>
                          </div>
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${roleBadge.className}`}
                          >
                            {roleBadge.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Action Footer */}
          <div className="p-2 border-t border-[#DDE5D1]/60 bg-[#FAF8F3]">
            <button
              type="button"
              onClick={() => {
                setIsOpen(false);
                setIsModalOpen(true);
              }}
              className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#073B2C] hover:bg-[#EEF3E7] rounded-xl transition cursor-pointer"
            >
              <span className="text-sm leading-none font-bold">+</span>
              <span>Create New Circle</span>
            </button>
          </div>
        </div>
      )}

      {/* Create Circle Dialog Modal */}
      <CreateCircleModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
      />
    </div>
  );
}
