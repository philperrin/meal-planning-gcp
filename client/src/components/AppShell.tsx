import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  BookOpen,
  CalendarDays,
  Home,
  LogOut,
  Menu,
  SlidersHorizontal,
  UserCircle,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { LocalhostPaletteEditor } from './LocalhostPaletteEditor';

const PROVIDER_SHORT: Record<string, string> = {
  gemini: 'Gemini',
  openai: 'OpenAI',
  anthropic: 'Claude',
};

export function AppShell({ children }: { children: React.ReactNode }) {
  const { auth, logout, devLogin, toast } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const authenticated = Boolean(auth?.authenticated && auth.user);
  const ai = auth?.aiConfig;
  const aiLabel = ai?.hasCustomApiKey
    ? `${PROVIDER_SHORT[ai.provider] || ai.provider} Key${ai.keyLast4 ? ` (••${ai.keyLast4})` : ''}`
    : ai?.starterKeyAvailable
      ? 'Using Starter Key'
      : 'AI Key Needed';
  const aiDotColor = ai?.hasCustomApiKey ? '#2ecc71' : ai?.starterKeyAvailable ? '#f59e0b' : '#ef4444';

  const navItems = [
    { to: '/', label: 'Home', icon: Home, show: true },
    { to: '/planner', label: 'Planner', icon: CalendarDays, badge: 'AI', show: true },
    { to: '/history', label: 'Recipes & History', icon: BookOpen, show: authenticated },
    { to: '/preferences', label: 'Preferences', icon: SlidersHorizontal, show: authenticated },
  ];

  const isActive = (to: string) =>
    to === '/' ? location.pathname === '/' : location.pathname.startsWith(to);

  return (
    <div className="flex min-h-screen flex-col" style={{ backgroundColor: 'var(--mhdv-bg)' }}>
      {/* DEV PORTAL Banner (strictly rendered when APP_ENV === 'dev') */}
      {auth?.appEnv === 'dev' && (
        <div
          className="sticky top-0 z-50 w-full px-4 py-1.5 text-center text-xs font-bold"
          style={{ backgroundColor: '#fbbf24', color: '#0d2533' }}
        >
          DEV PORTAL — Review Environment (Changes do not affect Production data)
        </div>
      )}

      {/* Mobile Header (< 1024px) */}
      <header
        className="sticky top-0 z-30 flex items-center justify-between px-4 py-2.5 lg:hidden"
        style={{
          backgroundColor: 'var(--mhdv-sidebar-bg)',
          color: 'var(--mhdv-sidebar-text)',
          borderBottom: '1px solid var(--mhdv-sidebar-border)',
        }}
      >
        <button
          type="button"
          onClick={() => setDrawerOpen((v) => !v)}
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg"
          style={{ backgroundColor: 'var(--mhdv-sidebar-surface)', border: '1px solid var(--mhdv-sidebar-border)' }}
          aria-label="Toggle navigation menu"
        >
          {drawerOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
        <Link to="/" className="flex items-center gap-2.5 text-white no-underline">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-white p-1">
            <img src="/mhdv-logo.png" alt="MHDV" className="h-full w-full object-contain" />
          </span>
          <span className="font-display text-base font-bold">Meal Planner</span>
        </Link>
        <div className="w-9" />
      </header>

      {/* Mobile Backdrop */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-30 lg:hidden"
          style={{ backgroundColor: 'rgba(13, 37, 51, 0.45)' }}
          onClick={() => setDrawerOpen(false)}
        />
      )}

      <div className="flex flex-1">
        {/* Left Sidebar (264px Desktop / Off-Canvas Drawer Mobile) */}
        <aside
          className={`fixed inset-y-0 left-0 z-40 flex w-[264px] shrink-0 flex-col transition-transform duration-200 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 ${
            drawerOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
          style={{
            backgroundColor: 'var(--mhdv-sidebar-bg)',
            color: 'var(--mhdv-sidebar-text)',
            borderRight: '1px solid var(--mhdv-sidebar-border)',
          }}
        >
          {/* Brand Lockup */}
          <div className="px-4 py-4" style={{ borderBottom: '1px solid var(--mhdv-sidebar-border)' }}>
            <Link
              to="/"
              onClick={() => setDrawerOpen(false)}
              className="flex items-center gap-3 text-white no-underline"
            >
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-white p-1 shadow-sm">
                <img src="/mhdv-logo.png" alt="Mile High Data Viz" className="h-full w-full object-contain" />
              </span>
              <span className="font-display text-base font-bold leading-tight">Meal Planner</span>
            </Link>
            <a
              href="https://www.milehighdataviz.com"
              target="_blank"
              rel="noopener noreferrer"
              className="ml-12 -mt-0.5 block text-[11.5px] hover:text-white hover:underline"
              style={{ color: 'var(--mhdv-sidebar-muted)' }}
            >
              milehighdataviz.com
            </a>
          </div>

          {/* Primary + Account Navigation */}
          <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-3.5">
            <div
              className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider"
              style={{ color: 'var(--mhdv-sidebar-muted)' }}
            >
              Workspace
            </div>
            {navItems
              .filter((i) => i.show)
              .map((item) => {
                const Icon = item.icon;
                const active = isActive(item.to);
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    onClick={() => setDrawerOpen(false)}
                    className="flex items-center gap-2.5 rounded-[10px] px-3 py-2 text-sm font-medium no-underline transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--mhdv-sidebar-active)' : 'transparent',
                      color: active ? '#ffffff' : 'var(--mhdv-sidebar-muted)',
                    }}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                    {item.badge && (
                      <span
                        className="ml-auto rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide"
                        style={{ backgroundColor: 'rgba(201, 123, 43, 0.22)', color: '#f5c27a' }}
                      >
                        {item.badge}
                      </span>
                    )}
                  </Link>
                );
              })}

            {authenticated && (
              <>
                <div className="my-2.5 h-px" style={{ backgroundColor: 'var(--mhdv-sidebar-border)' }} />
                <div
                  className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--mhdv-sidebar-muted)' }}
                >
                  Account
                </div>
                <Link
                  to="/profile"
                  onClick={() => setDrawerOpen(false)}
                  className="flex items-center gap-2.5 rounded-[10px] px-3 py-2 text-sm font-medium no-underline transition-colors"
                  style={{
                    backgroundColor: isActive('/profile') ? 'var(--mhdv-sidebar-active)' : 'transparent',
                    color: isActive('/profile') ? '#ffffff' : 'var(--mhdv-sidebar-muted)',
                  }}
                >
                  <UserCircle className="h-4 w-4 shrink-0" />
                  <span>Profile &amp; Settings</span>
                </Link>
              </>
            )}
          </nav>

          {/* Sidebar Status Strip */}
          <div className="space-y-1.5 px-3.5 py-2.5" style={{ borderTop: '1px solid var(--mhdv-sidebar-border)' }}>
            <div className="flex items-center gap-2 px-1.5 text-xs" style={{ color: 'var(--mhdv-sidebar-muted)' }}>
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: authenticated ? '#2ecc71' : '#f59e0b' }}
              />
              <span className="truncate">{authenticated ? 'Firestore & Calendar Ready' : 'Guest Mode (Read-Only)'}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setDrawerOpen(false);
                if (authenticated) navigate('/profile#ai-settings');
              }}
              className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs transition-colors hover:bg-white/5"
              style={{ color: 'var(--mhdv-sidebar-muted)' }}
            >
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: aiDotColor }} />
              <span className="truncate">{aiLabel}</span>
            </button>
          </div>

          {/* User Footer */}
          <div
            className="px-3.5 py-3"
            style={{
              borderTop: '1px solid var(--mhdv-sidebar-border)',
              backgroundColor: 'rgba(0, 0, 0, 0.14)',
            }}
          >
            {authenticated && auth?.user ? (
              <div className="flex items-center gap-2.5">
                {auth.user.picture ? (
                  <img
                    src={auth.user.picture}
                    alt={auth.user.name}
                    className="h-8 w-8 shrink-0 rounded-full object-cover"
                  />
                ) : (
                  <span
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                    style={{ backgroundColor: 'var(--mhdv-sidebar-active)' }}
                  >
                    {(auth.user.name || auth.user.email || 'U')[0].toUpperCase()}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-semibold text-white">{auth.user.name}</div>
                  <div className="truncate text-[11px]" style={{ color: 'var(--mhdv-sidebar-muted)' }}>
                    {auth.user.email}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void logout()}
                  title="Sign out"
                  aria-label="Sign out"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md hover:bg-white/10"
                  style={{ color: 'var(--mhdv-sidebar-muted)' }}
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <a
                  href="/auth/login"
                  className="flex w-full items-center justify-center gap-2 rounded-[10px] bg-white px-3 py-2 text-xs font-semibold no-underline hover:opacity-95"
                  style={{ color: 'var(--mhdv-text)' }}
                >
                  <span>Sign In with Google</span>
                </a>
                {auth?.devMockAuthEnabled && (
                  <button
                    type="button"
                    onClick={() => void devLogin()}
                    className="w-full rounded-md py-1.5 text-xs font-medium hover:bg-white/10"
                    style={{
                      color: 'var(--mhdv-sidebar-muted)',
                      border: '1px solid var(--mhdv-sidebar-border)',
                    }}
                  >
                    Local Dev Sign-In
                  </button>
                )}
              </div>
            )}
          </div>
        </aside>

        {/* Main Column */}
        <div className="flex min-w-0 flex-1 flex-col">
          <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            {children}
          </main>

          {/* Persistent MHDV Legal Footer */}
          <footer
            className="mt-auto flex flex-wrap items-center justify-between gap-3 px-6 py-4 text-xs"
            style={{
              backgroundColor: 'var(--mhdv-surface)',
              borderTop: '1px solid var(--mhdv-border)',
              color: 'var(--mhdv-text-muted)',
            }}
          >
            <a
              href="https://www.milehighdataviz.com"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium hover:underline"
              style={{ color: 'var(--mhdv-text-secondary)' }}
            >
              Meal Planner &middot; Mile High Data Viz
            </a>
            <div className="flex items-center gap-2.5">
              <a
                href={auth?.privacyPolicyUrl || 'https://www.milehighdataviz.com/privacy'}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium hover:underline"
                style={{ color: 'var(--mhdv-text-secondary)' }}
              >
                Privacy Policy
              </a>
              <span>&middot;</span>
              <a
                href={auth?.termsUrl || 'https://www.milehighdataviz.com/terms'}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium hover:underline"
                style={{ color: 'var(--mhdv-text-secondary)' }}
              >
                Terms of Service
              </a>
            </div>
          </footer>
        </div>
      </div>

      {/* Floating Toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full px-5 py-2.5 text-sm font-medium text-white shadow-xl"
          style={{
            backgroundColor: toast.isError ? '#7f1d1d' : 'var(--mhdv-sidebar-bg)',
            borderLeft: `4px solid ${toast.isError ? '#fca5a5' : '#2ecc71'}`,
          }}
        >
          {toast.message}
        </div>
      )}

      {/* Dev/Local-Only Palette Inspector */}
      <LocalhostPaletteEditor appEnv={auth?.appEnv} />
    </div>
  );
}
