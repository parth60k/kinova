import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useCircle } from '../contexts/CircleContext';
import { getRoleBadge } from './CircleSwitcher';
import { NAV_ITEMS } from './Header';

interface SidebarProps {
  onCloseMobile?: () => void;
  incomingCount?: number;
}

export default function Sidebar({ onCloseMobile, incomingCount = 0 }: SidebarProps) {
  const { user, signOut } = useAuth();
  const { currentCircle } = useCircle();
  const location = useLocation();

  const roleBadge = currentCircle ? getRoleBadge(currentCircle.myRole) : null;

  return (
    <aside className="w-64 bg-[#073B2C] text-[#FAF8F3] flex flex-col justify-between h-full border-r border-[#04251C] select-none">
      {/* Top Branding & Circle Card */}
      <div className="p-5">
        {/* Brand Header */}
        <div className="flex items-center justify-between mb-6">
          <Link
            to="/"
            onClick={onCloseMobile}
            className="flex items-center gap-3 group focus:outline-none focus:ring-2 focus:ring-[#DDF45B]/40 rounded-xl p-1 -m-1"
            aria-label="Kinova Home"
          >
            <div className="w-9 h-9 rounded-xl bg-[#DDF45B] text-[#073B2C] flex items-center justify-center font-bold text-lg shadow-sm transition-transform group-hover:scale-105">
              K
            </div>
            <div>
              <span className="font-serif text-2xl font-normal tracking-tight text-[#FAF8F3] block leading-none">
                Kinova
              </span>
              <span className="text-[9px] uppercase tracking-widest font-semibold text-[#DDE5D1]/60 block mt-1">
                Family Care
              </span>
            </div>
          </Link>

          {/* Close button for mobile */}
          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              className="lg:hidden text-[#DDE5D1]/60 hover:text-white p-1 rounded-lg"
              aria-label="Close sidebar"
            >
              ✕
            </button>
          )}
        </div>

        {/* Current Active Circle Context Pill */}
        {currentCircle ? (
          <div className="bg-[#0B4E3B]/80 border border-[#DDE5D1]/15 rounded-2xl p-3 mb-6">
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="text-[10px] uppercase font-bold tracking-wider text-[#DDF45B]">
                Active Circle
              </span>
              {roleBadge && (
                <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${roleBadge.className}`}>
                  {roleBadge.label}
                </span>
              )}
            </div>
            <div className="text-xs font-semibold text-[#FAF8F3] truncate">
              {currentCircle.name}
            </div>
            <div className="text-[11px] text-[#DDE5D1]/70 truncate mt-0.5">
              Care for {currentCircle.recipientName}
            </div>
          </div>
        ) : (
          <div className="bg-[#0B4E3B]/40 border border-[#DDE5D1]/10 rounded-2xl p-3 mb-6 text-xs text-[#DDE5D1]/60">
            No circle selected
          </div>
        )}

        {/* Navigation items */}
        <nav className="space-y-1" aria-label="Main Navigation">
          <div className="text-[10px] uppercase font-bold tracking-widest text-[#DDE5D1]/40 px-3 py-1 mb-1">
            Menu
          </div>
          {NAV_ITEMS.map((item) => {
            const isActive = item.to ? location.pathname === item.to : false;

            if (item.disabled || !item.to) {
              return (
                <div
                  key={item.name}
                  className="flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium text-[#DDE5D1]/30 cursor-not-allowed"
                >
                  <div className="flex items-center gap-2.5">
                    <NavIcon name={item.name} active={false} />
                    <span>{item.name}</span>
                  </div>
                  {item.badge && (
                    <span className="text-[9px] uppercase px-1.5 py-0.5 rounded bg-white/5 text-[#DDE5D1]/40 font-semibold">
                      {item.badge}
                    </span>
                  )}
                </div>
              );
            }

            return (
              <Link
                key={item.name}
                to={item.to}
                onClick={onCloseMobile}
                className={`flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium transition-all ${
                  isActive
                    ? 'bg-[#FAF8F3] text-[#073B2C] shadow-sm font-semibold'
                    : 'text-[#DDE5D1]/80 hover:text-white hover:bg-[#0B4E3B]/50'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <NavIcon name={item.name} active={isActive} />
                  <span>{item.name}</span>
                </div>
                {item.name === 'Invitations' && incomingCount > 0 && (
                  <span className="text-[10px] font-bold px-1.5 py-0.2 rounded-full bg-[#DDF45B] text-[#073B2C]">
                    {incomingCount}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Bottom Profile and Sign-out */}
      <div className="p-4 border-t border-[#04251C] bg-[#04251C]/40">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-full bg-[#DDE5D1] text-[#073B2C] font-bold text-xs flex items-center justify-center shrink-0 shadow-xs">
              {user?.email ? user.email[0].toUpperCase() : 'U'}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#FAF8F3] truncate">
                {user?.email?.split('@')[0]}
              </div>
              <div className="text-[10px] text-[#DDE5D1]/60 truncate">
                {user?.email}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={signOut}
            title="Sign out of Kinova"
            className="p-1.5 text-[#DDE5D1]/60 hover:text-[#DDF45B] hover:bg-[#0B4E3B]/50 rounded-lg transition cursor-pointer shrink-0"
            aria-label="Sign out"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
            </svg>
          </button>
        </div>
      </div>
    </aside>
  );
}

function NavIcon({ name, active }: { name: string; active: boolean }) {
  const strokeClass = active ? 'text-[#073B2C]' : 'text-[#DDE5D1]/80';

  switch (name) {
    case 'Overview':
      return (
        <svg className={`w-4 h-4 ${strokeClass}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
        </svg>
      );
    case 'Medicines':
      return (
        <svg className={`w-4 h-4 ${strokeClass}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z" />
        </svg>
      );
    case 'Tasks':
      return (
        <svg className={`w-4 h-4 ${strokeClass}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
        </svg>
      );
    case 'Members':
      return (
        <svg className={`w-4 h-4 ${strokeClass}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
        </svg>
      );
    case 'Invitations':
      return (
        <svg className={`w-4 h-4 ${strokeClass}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
        </svg>
      );
    default:
      return (
        <svg className={`w-4 h-4 ${strokeClass}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
        </svg>
      );
  }
}
