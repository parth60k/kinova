import { useState, useEffect, type ReactNode } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useCircle } from '../contexts/CircleContext';
import { api } from '../lib/api';
import Sidebar from './Sidebar';
import CircleSwitcher, { getRoleBadge } from './CircleSwitcher';

interface AppLayoutProps {
  children: ReactNode;
  activeNav?: string;
  actionButton?: ReactNode;
}

export function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export default function AppLayout({ children, activeNav, actionButton }: AppLayoutProps) {
  const { user } = useAuth();
  const { currentCircle } = useCircle();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [incomingCount, setIncomingCount] = useState(0);

  // Load incoming invitation count for navigation badge
  useEffect(() => {
    let mounted = true;
    async function checkIncoming() {
      if (!user) return;
      try {
        const res = await api.invitations.listIncoming();
        if (mounted && res?.data) {
          setIncomingCount(res.data.length);
        }
      } catch {
        // Silently handle if unauthenticated or network failure
      }
    }
    checkIncoming();
    return () => {
      mounted = false;
    };
  }, [user]);

  const greeting = getGreeting();
  const userName = user?.email ? user.email.split('@')[0] : 'there';
  const roleBadge = currentCircle ? getRoleBadge(currentCircle.myRole) : null;

  return (
    <div className="min-h-screen bg-[#FAF8F3] text-[#202521] flex flex-col lg:flex-row antialiased overflow-x-hidden">
      {/* Desktop Fixed Sidebar */}
      <div className="hidden lg:block shrink-0 h-screen sticky top-0 z-30">
        <Sidebar incomingCount={incomingCount} />
      </div>

      {/* Mobile Drawer Backdrop & Sidebar */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs transition-opacity"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <div className="relative flex-1 flex flex-col max-w-xs w-full bg-[#073B2C] z-10 shadow-2xl">
            <Sidebar
              onCloseMobile={() => setMobileMenuOpen(false)}
              incomingCount={incomingCount}
            />
          </div>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Header Bar */}
        <header className="sticky top-0 z-20 bg-[#FAF8F3]/90 backdrop-blur-md border-b border-[#DDE5D1] px-4 sm:px-6 lg:px-8 py-3.5 transition-colors">
          <div className="flex items-center justify-between gap-4">
            {/* Mobile Hamburger + Title */}
            <div className="flex items-center gap-3 lg:gap-4 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-2 -ml-2 text-[#073B2C] hover:bg-[#DDE5D1]/40 rounded-xl transition"
                aria-label="Open navigation menu"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>

              {/* Contextual Greeting & Active Circle indicator */}
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-xs sm:text-sm font-serif font-medium text-[#073B2C] truncate">
                    {greeting}, <span className="font-semibold capitalize">{userName}</span>
                  </h2>
                  {roleBadge && (
                    <span className={`hidden sm:inline-flex text-[10px] font-semibold px-2 py-0.5 rounded-full border ${roleBadge.className}`}>
                      {roleBadge.label}
                    </span>
                  )}
                </div>
                {currentCircle && (
                  <p className="text-[11px] text-[#57635A] truncate">
                    Care Circle: <span className="font-semibold text-[#202521]">{currentCircle.name}</span> (Recipient: {currentCircle.recipientName})
                  </p>
                )}
              </div>
            </div>

            {/* Right: Circle Switcher & Action Button */}
            <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
              {/* Prominent Action Button (if provided) */}
              {actionButton && (
                <div className="shrink-0">{actionButton}</div>
              )}

              {/* Circle Switcher Component */}
              <div className="shrink-0">
                <CircleSwitcher />
              </div>
            </div>
          </div>
        </header>

        {/* Page Content Viewport */}
        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}
