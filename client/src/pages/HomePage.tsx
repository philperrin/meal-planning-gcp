import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function HomePage() {
  const { auth, appData, devLogin } = useAuth();
  const navigate = useNavigate();

  const authenticated = Boolean(auth?.authenticated && auth.user);

  useEffect(() => {
    if (authenticated && appData?.db.preferences.skipWelcomePage) {
      navigate('/planner', { replace: true });
    }
  }, [authenticated, appData?.db.preferences.skipWelcomePage, navigate]);

  if (!authenticated) {
    return (
      <div className="flex justify-center py-6">
        <div className="mhdv-card w-full max-w-md overflow-hidden">
          <div className="h-1 w-full" style={{ backgroundColor: 'var(--mhdv-brand)' }} />
          <div className="p-7">
            <div className="mb-4 flex items-center gap-3.5">
              <span
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-white p-1.5"
                style={{ border: '1px solid var(--mhdv-border)' }}
              >
                <img src="/mhdv-logo.png" alt="Mile High Data Viz" className="h-full w-full object-contain" />
              </span>
              <div>
                <h1 className="font-display text-2xl font-bold" style={{ color: 'var(--mhdv-text)' }}>
                  Meal Planner
                </h1>
                <p className="text-xs" style={{ color: 'var(--mhdv-text-muted)' }}>
                  by{' '}
                  <a
                    href="https://www.milehighdataviz.com"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:underline"
                    style={{ color: 'var(--mhdv-brand)' }}
                  >
                    Mile High Data Viz
                  </a>
                </p>
              </div>
            </div>

            <p className="mb-4 text-sm leading-relaxed" style={{ color: 'var(--mhdv-text-secondary)' }}>
              AI-powered dinner planning, 5-aisle consolidated grocery checklists, and automated Google Calendar
              scheduling tailored to your household.
            </p>

            <ul
              className="mb-5 space-y-2.5 rounded-xl p-4 text-xs leading-relaxed"
              style={{
                backgroundColor: 'var(--mhdv-bg)',
                border: '1px solid var(--mhdv-border)',
                color: 'var(--mhdv-text-secondary)',
              }}
            >
              <li>
                <strong style={{ color: 'var(--mhdv-text)' }}>Tailored Meal Plans:</strong> Scaled to your diners,
                allergies, and preferred cuisines via Google Gemini, OpenAI, or Anthropic.
              </li>
              <li>
                <strong style={{ color: 'var(--mhdv-text)' }}>Send Recipes to Your Calendar:</strong> Schedule dinner
                events and a morning grocery checklist straight to Google Calendar.
              </li>
              <li>
                <strong style={{ color: 'var(--mhdv-text)' }}>Recipe Library &amp; Docs:</strong> Save favorites,
                import custom recipes, and generate on-demand Google Docs.
              </li>
            </ul>

            <div className="space-y-2.5">
              <a
                href="/auth/login"
                className="mhdv-btn-secondary flex w-full items-center justify-center gap-2.5 py-2.5 text-sm font-semibold no-underline shadow-xs"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z" />
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.33 24 12 24z" />
                  <path fill="#FBBC05" d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.18 0 9.99 0 12s.45 3.82 1.25 5.42l4.03-3.15z" />
                  <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z" />
                </svg>
                <span>Continue with Google</span>
              </a>

              <Link
                to="/planner"
                className="mhdv-btn-primary flex w-full items-center justify-center gap-2 py-2.5 text-sm font-semibold no-underline"
              >
                <span>Try Planner in Guest Mode</span>
                <ArrowRight className="h-4 w-4" />
              </Link>

              {auth?.devMockAuthEnabled && (
                <button
                  type="button"
                  onClick={() => void devLogin()}
                  className="mt-1 w-full rounded-lg py-2 text-xs font-medium hover:bg-slate-100"
                  style={{ color: 'var(--mhdv-text-muted)' }}
                >
                  Local Dev Sign-In (Offline Mock)
                </button>
              )}
            </div>

            <p className="mt-4 text-center text-xs" style={{ color: 'var(--mhdv-text-muted)' }}>
              Guest Mode lets you generate sample plans, but won&apos;t save plans or sync to Google Calendar until you
              sign in.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const firstName = (auth?.user?.name || 'Chef').split(' ')[0];
  const steps = [
    {
      num: 'Step 1',
      title: 'Configure Profile & AI',
      desc: 'Use the built-in Gemini starter key or connect your own Google Gemini, OpenAI, or Anthropic key.',
      to: '/profile',
      cta: 'Profile & Settings',
    },
    {
      num: 'Step 2',
      title: 'Set Dietary Preferences',
      desc: 'Configure allergies, dietary goals, preferred cuisines, household diner count, and calendar times.',
      to: '/preferences',
      cta: 'Edit Preferences',
    },
    {
      num: 'Step 3',
      title: 'Generate Meal Plans',
      desc: 'Build customized weekly dinners, lock or reroll individual dishes, and schedule to Google Calendar.',
      to: '/planner',
      cta: 'Open Planner',
    },
    {
      num: 'Step 4',
      title: 'Review Past Meals',
      desc: 'Browse your recipe library, star family favorites, import custom recipes, and create Google Docs.',
      to: '/history',
      cta: 'Explore History',
    },
  ];

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Welcome back, {firstName}</h1>
          <p className="mt-1 text-sm" style={{ color: 'var(--mhdv-text-secondary)' }}>
            Plan customized dinners, organize 5-aisle grocery checklists, and sync directly to Google Calendar.
          </p>
        </div>
        <Link
          to="/planner"
          className="mhdv-btn-primary inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold no-underline"
        >
          <span>Open Planner</span>
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {steps.map((s) => (
          <Link
            key={s.num}
            to={s.to}
            className="mhdv-card group flex flex-col justify-between p-5 no-underline transition-all hover:-translate-y-0.5 hover:shadow-md"
          >
            <div>
              <span
                className="inline-block rounded px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider"
                style={{ backgroundColor: 'var(--mhdv-accent-soft)', color: 'var(--mhdv-accent-hover)' }}
              >
                {s.num}
              </span>
              <h2 className="mt-3 font-display text-base font-semibold" style={{ color: 'var(--mhdv-text)' }}>
                {s.title}
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed" style={{ color: 'var(--mhdv-text-secondary)' }}>
                {s.desc}
              </p>
            </div>
            <div
              className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold"
              style={{ color: 'var(--mhdv-brand)' }}
            >
              <span>{s.cta}</span>
              <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
