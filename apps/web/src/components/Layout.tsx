import { Link, Outlet } from '@tanstack/react-router';
import { useState } from 'react';
import { signOut, useAuth } from '../lib/auth.tsx';
import { LoginPage } from '../pages/LoginPage.tsx';
import { Spinner } from './ui.tsx';

const NAV = [
  { to: '/', label: 'Invoices' },
  { to: '/schedules', label: 'Schedules' },
  { to: '/clients', label: 'Clients' },
  { to: '/settings', label: 'Settings' },
] as const;

function ThemeToggle() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  const toggle = () => {
    const next = !dark;
    document.documentElement.classList.toggle('dark', next);
    try {
      localStorage.setItem('theme', next ? 'dark' : 'light');
    } catch {}
    setDark(next);
  };
  return (
    <button
      type="button"
      onClick={toggle}
      className="rounded-lg p-2 text-muted hover:bg-canvas hover:text-ink"
      title={dark ? 'Light mode' : 'Dark mode'}
      aria-label="Toggle dark mode"
    >
      {dark ? (
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      ) : (
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
        </svg>
      )}
    </button>
  );
}

export function Layout() {
  const { session, loading } = useAuth();
  if (loading) return <Spinner />;
  if (!session) return <LoginPage />;
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/85 backdrop-blur">
        {/* phones: logo + actions on the first row, the four sections as equal tabs on the second */}
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2 sm:h-14 sm:flex-nowrap sm:px-6 sm:py-0">
          <Link to="/" className="flex items-center gap-2 font-semibold tracking-tight">
            <span className="grid size-7 place-items-center rounded-md bg-ink text-surface">
              <svg
                aria-hidden="true"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.6"
                strokeLinecap="round"
              >
                <path d="M6 6h12M6 12h12M6 18h7" />
              </svg>
            </span>
            <span className="hidden sm:inline">Solvo</span>
          </Link>
          <nav className="order-last grid w-full grid-cols-4 gap-1 text-sm sm:order-none sm:flex sm:w-auto">
            {NAV.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                activeOptions={{ exact: n.to === '/' }}
                className="rounded-md px-1 py-1.5 text-center text-muted hover:text-ink sm:px-2.5 [&.active]:bg-canvas [&.active]:font-medium [&.active]:text-ink"
              >
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1">
            <ThemeToggle />
            <button
              type="button"
              onClick={() => signOut()}
              className="rounded-lg px-2.5 py-1.5 text-sm text-muted hover:bg-canvas hover:text-ink"
              title={session.user.email}
            >
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <Outlet />
      </main>
    </div>
  );
}
