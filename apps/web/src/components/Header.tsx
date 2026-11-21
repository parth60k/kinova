import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useCircle } from '../contexts/CircleContext';
import CircleSwitcher, { getRoleBadge } from './CircleSwitcher';

export interface NavItem {
  name: string;
  to?: string;
  badge?: string;
  disabled?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { name: 'Overview', to: '/' },
  { name: 'Medicines', to: '/medicines' },
  { name: 'Tasks', to: '/tasks' },
  { name: 'Members', to: '/members' },
  { name: 'Invitations', to: '/invitations' },
  { name: 'Settings', badge: 'Soon', disabled: true },
];

export default function Header() {
  const { user, signOut } = useAuth();
  const { currentCircle } = useCircle();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const roleBadge = currentCircle ? getRoleBadge(currentCircle.myRole) : null;

  return (
    <header className="bg-[#FAF8F3]/95 backdrop-blur-md border-b border-[#DDE5D1] sticky top-0 z-40 transition-colors">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Main top bar */}
        <div className="flex items-center justify-between h-16 gap-3">
          {/* Left: Branding & Circle Switcher */}
          <div className="flex items-center gap-3 sm:gap-4 min-w-0">
            {/* Kinova Logo Link */}
            <Link
              to="/"
              className="flex items-center gap-2.5 shrink-0 focus:outline-none focus:ring-2 focus:ring-[#DDF45B]/40 rounded-lg pr-1"
              aria-label="Kinova Home"
            >
              <div className="w-8 h-8 rounded-xl bg-[#DDF45B] text-[#073B2C] flex items-center justify-center font-bold text-sm shadow-xs">
                K
              </div>
              <span className="font-serif text-lg font-normal text-[#073B2C] tracking-tight hidden sm:inline">
                Kinova
              </span>
            </Link>

            <span className="h-5 w-px bg-[#DDE5D1] shrink-0 hidden sm:block" aria-hidden="true" />

            {/* Circle Switcher */}
            <div className="min-w-0">
              <CircleSwitcher />
            </div>
          </div>

          {/* Right: User Profile & Actions (Desktop) */}
          <div className="hidden md:flex items-center gap-3">
            {/* User identity & Role badge */}
            <div className="flex items-center gap-2 px-2.5 py-1 bg-white border border-[#DDE5D1] rounded-xl text-xs shadow-xs">
              <div className="w-5 h-5 rounded-full bg-[#DDE5D1] text-[#073B2C] font-semibold flex items-center justify-center text-[10px] shrink-0">
                {user?.email ? user.email[0].toUpperCase() : 'U'}
              </div>
              <span className="text-[#202521] font-medium max-w-[140px] truncate">
                {user?.email}
              </span>
              {roleBadge && (
                <span
                  className={`text-[10px] font-semibold px-1.5 py-0.2 rounded-full border ${roleBadge.className}`}
                  title={`Your role in ${currentCircle?.name}`}
                >
                  {roleBadge.label}
                </span>
              )}
            </div>

            {/* Sign Out Button */}
            <button
              type="button"
              onClick={signOut}
              className="px-3 py-1.5 text-xs font-semibold text-[#57635A] hover:text-[#073B2C] hover:bg-[#DDE5D1]/30 rounded-xl transition cursor-pointer"
            >
              Sign out
            </button>
          </div>

          {/* Mobile Menu Hamburger */}
          <div className="flex md:hidden items-center">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              className="p-2 text-[#073B2C] hover:bg-[#DDE5D1]/40 rounded-lg transition"
              aria-label="Toggle navigation menu"
              aria-expanded={mobileMenuOpen}
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                {mobileMenuOpen ? (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                ) : (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 6h16M4 12h16M4 18h16" />
                )}
              </svg>
            </button>
          </div>
        </div>

        {/* Desktop Navigation Tabs */}
        <nav className="hidden sm:flex items-center gap-1 -mb-px pt-0.5" aria-label="Care Circle Sections">
          {NAV_ITEMS.map((item) => {
            const isActive = item.to ? location.pathname === item.to : false;

            if (item.disabled || !item.to) {
              return (
                <span
                  key={item.name}
                  className="px-3.5 py-2 text-xs font-medium text-[#8A968D] cursor-not-allowed flex items-center gap-1.5 select-none"
                  title={`${item.name} management coming in future updates`}
                >
                  {item.name}
                  {item.badge && (
                    <span className="text-[9px] uppercase tracking-wider bg-[#F5F1E5] text-[#8A968D] font-semibold px-1 py-0.2 rounded">
                      {item.badge}
                    </span>
                  )}
                </span>
              );
            }

            return (
              <Link
                key={item.name}
                to={item.to}
                className={`px-3.5 py-2 text-xs font-semibold border-b-2 transition flex items-center gap-1.5 ${
                  isActive
                    ? 'border-[#073B2C] text-[#073B2C]'
                    : 'border-transparent text-[#57635A] hover:text-[#073B2C] hover:border-[#DDE5D1]'
                }`}
              >
                {item.name}
              </Link>
            );
          })}
        </nav>

        {/* Mobile Navigation Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden py-3 border-t border-[#DDE5D1] space-y-3">
            {/* Mobile User Profile */}
            <div className="flex items-center justify-between px-2 py-2 bg-white rounded-xl border border-[#DDE5D1] text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-6 h-6 rounded-full bg-[#DDE5D1] text-[#073B2C] font-semibold flex items-center justify-center text-xs shrink-0">
                  {user?.email ? user.email[0].toUpperCase() : 'U'}
                </div>
                <div className="min-w-0">
                  <p className="text-[#202521] font-medium truncate">{user?.email}</p>
                  {roleBadge && (
                    <span className="text-[10px] text-[#57635A]">
                      Role: {roleBadge.label}
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={signOut}
                className="text-xs font-semibold text-[#57635A] hover:text-[#073B2C] px-2 py-1"
              >
                Sign out
              </button>
            </div>

            {/* Mobile Nav Links */}
            <nav className="space-y-1" aria-label="Mobile Navigation">
              {NAV_ITEMS.map((item) => {
                const isActive = item.to ? location.pathname === item.to : false;

                if (item.disabled || !item.to) {
                  return (
                    <div
                      key={item.name}
                      className="px-3 py-2 text-xs font-medium text-[#8A968D] flex items-center justify-between"
                    >
                      <span>{item.name}</span>
                      {item.badge && (
                        <span className="text-[9px] uppercase tracking-wider bg-[#F5F1E5] text-[#8A968D] font-semibold px-1 py-0.2 rounded">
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
                    onClick={() => setMobileMenuOpen(false)}
                    className={`block px-3 py-2 text-xs font-semibold rounded-lg transition ${
                      isActive
                        ? 'bg-[#073B2C] text-[#FAF8F3] font-bold'
                        : 'text-[#57635A] hover:bg-[#DDE5D1]/30'
                    }`}
                  >
                    {item.name}
                  </Link>
                );
              })}
            </nav>
          </div>
        )}
      </div>
    </header>
  );
}
