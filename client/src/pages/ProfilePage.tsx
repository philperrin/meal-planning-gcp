import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Download, ExternalLink, KeyRound, ShieldAlert, Trash2 } from 'lucide-react';
import type { AiModelTier, AiProvider, PublicAiConfig, UserProfile } from '@meal-planner/shared';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';

const PROVIDER_META: Record<AiProvider, { name: string; url: string; placeholder: string }> = {
  gemini: {
    name: 'Google Gemini',
    url: 'https://aistudio.google.com/app/api-keys',
    placeholder: 'AIzaSy...',
  },
  openai: {
    name: 'OpenAI',
    url: 'https://platform.openai.com/api-keys',
    placeholder: 'sk-proj-...',
  },
  anthropic: {
    name: 'Anthropic',
    url: 'https://console.anthropic.com/settings/keys',
    placeholder: 'sk-ant-...',
  },
};

export function ProfilePage() {
  const { auth, appData, refreshAll, showToast } = useAuth();
  const navigate = useNavigate();

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [skipWelcome, setSkipWelcome] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);

  // Section B — Multi-Provider BYOK AI
  const [aiConfig, setAiConfig] = useState<PublicAiConfig | null>(null);
  const [provider, setProvider] = useState<AiProvider>('gemini');
  const [modelTier, setModelTier] = useState<AiModelTier>('fast');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const [testingKey, setTestingKey] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);

  // Section D — Danger Zone
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleteDriveDocs, setDeleteDriveDocs] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);

  useEffect(() => {
    if (!auth?.authenticated) {
      navigate('/planner', { replace: true });
      return;
    }
    setSkipWelcome(Boolean(appData?.db.preferences.skipWelcomePage));
    void (async () => {
      try {
        const res = await api.getProfile();
        setProfile(res.profile);
        setDisplayName(res.profile.displayName || '');
        setAiConfig(res.aiConfig);
        setProvider(res.aiConfig.provider);
        setModelTier(res.aiConfig.modelTier);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to load profile.', true);
      }
    })();
  }, [auth?.authenticated, appData?.db.preferences.skipWelcomePage, navigate, showToast]);

  const handleSaveProfile = async () => {
    if (!displayName.trim()) {
      showToast('Display name cannot be empty.', true);
      return;
    }
    setSavingProfile(true);
    try {
      await api.updateProfile(displayName.trim());
      await api.setSkipWelcome(skipWelcome);
      await refreshAll();
      showToast('Profile saved successfully.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save profile.', true);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveAiKey = async () => {
    setSavingKey(true);
    setTestResult(null);
    try {
      const res = await api.saveAiKey(provider, modelTier, apiKeyInput.trim());
      setAiConfig(res.aiConfig);
      setApiKeyInput('');
      await refreshAll();
      showToast('AI provider configuration encrypted and saved.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save AI key.', true);
    } finally {
      setSavingKey(false);
    }
  };

  const handleTestAiKey = async () => {
    setTestingKey(true);
    setTestResult(null);
    try {
      const res = await api.testAiKey(provider, modelTier, apiKeyInput.trim());
      setTestResult({
        ok: true,
        msg: `Connection verified with ${PROVIDER_META[res.provider].name} (${res.modelUsed}).`,
      });
      showToast('API key verified!');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Key test failed.';
      setTestResult({ ok: false, msg });
      showToast(msg, true);
    } finally {
      setTestingKey(false);
    }
  };

  const handleRemoveAiKey = async () => {
    setTestResult(null);
    try {
      const res = await api.deleteAiKey();
      setAiConfig(res.aiConfig);
      setProvider(res.aiConfig.provider);
      setApiKeyInput('');
      await refreshAll();
      showToast('Personal key removed. Reverted to starter key.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to remove key.', true);
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirm.trim() !== 'DELETE') return;
    setDeletingAccount(true);
    try {
      await api.deleteAccount('DELETE', deleteDriveDocs);
      window.location.href = '/?account_deleted=true';
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete account.', true);
      setDeletingAccount(false);
    }
  };

  const activeMeta = PROVIDER_META[provider];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight">Profile &amp; Settings</h1>
        <p className="mt-1 text-sm" style={{ color: 'var(--mhdv-text-secondary)' }}>
          Manage your personal details, Multi-Provider BYOK AI keys, connected services, and account data.
        </p>
      </div>

      {/* SECTION A — Personal Profile */}
      <section className="mhdv-card space-y-4 p-6">
        <div>
          <h2 className="font-display text-lg font-semibold">Personal Profile</h2>
          <p className="text-xs" style={{ color: 'var(--mhdv-text-secondary)' }}>
            Your display identity and startup behavior.
          </p>
        </div>

        <div className="flex flex-wrap items-start gap-5">
          {profile?.photoUrl ? (
            <img src={profile.photoUrl} alt={displayName} className="h-14 w-14 rounded-full object-cover" />
          ) : (
            <div
              className="flex h-14 w-14 items-center justify-center rounded-full font-display text-xl font-bold text-white"
              style={{ backgroundColor: 'var(--mhdv-brand)' }}
            >
              {(displayName || profile?.email || 'U')[0].toUpperCase()}
            </div>
          )}

          <div className="grid flex-1 grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="profile-name" className="mb-1 block text-xs font-semibold">
                Display Name
              </label>
              <input
                id="profile-name"
                type="text"
                maxLength={120}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="mhdv-input w-full px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="profile-email" className="mb-1 block text-xs font-semibold">
                Google Account Email
              </label>
              <input
                id="profile-email"
                type="email"
                value={profile?.email || auth?.user?.email || ''}
                readOnly
                disabled
                className="mhdv-input w-full cursor-not-allowed px-3 py-2 text-sm opacity-75"
              />
            </div>
          </div>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={skipWelcome}
            onChange={(e) => setSkipWelcome(e.target.checked)}
          />
          <span>Skip Home screen on startup (open Planner directly)</span>
        </label>

        <div>
          <button
            type="button"
            disabled={savingProfile}
            onClick={() => void handleSaveProfile()}
            className="mhdv-btn-primary px-5 py-2 text-sm font-semibold disabled:opacity-60"
          >
            {savingProfile ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </section>

      {/* SECTION B — Multi-Provider BYOK AI */}
      <section id="ai-settings" className="mhdv-card space-y-5 p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold">AI Provider &amp; API Keys</h2>
            <p className="text-xs" style={{ color: 'var(--mhdv-text-secondary)' }}>
              Bring Your Own Key (Google Gemini, OpenAI, or Anthropic) or use the built-in starter key.
            </p>
          </div>
          <span
            className="rounded-full px-3 py-1 text-xs font-semibold"
            style={{
              backgroundColor: aiConfig?.hasCustomApiKey ? 'var(--mhdv-success-soft)' : 'var(--mhdv-accent-soft)',
              color: aiConfig?.hasCustomApiKey ? 'var(--mhdv-success)' : 'var(--mhdv-accent-hover)',
            }}
          >
            {aiConfig?.hasCustomApiKey
              ? `Active: ${PROVIDER_META[aiConfig.provider].name}${aiConfig.keyLast4 ? ` (••${aiConfig.keyLast4})` : ''}`
              : 'Using Starter Key (Gemini)'}
          </span>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold">AI Provider</label>
          <div
            className="inline-grid grid-cols-3 gap-1 rounded-xl p-1"
            style={{ backgroundColor: 'var(--mhdv-surface-muted)', border: '1px solid var(--mhdv-border)' }}
          >
            {(['gemini', 'openai', 'anthropic'] as AiProvider[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setProvider(p)}
                className="rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: provider === p ? 'var(--mhdv-surface)' : 'transparent',
                  color: provider === p ? 'var(--mhdv-brand)' : 'var(--mhdv-text-secondary)',
                }}
              >
                {PROVIDER_META[p].name}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-semibold">Model Tier</label>
          <div
            className="inline-grid grid-cols-2 gap-1 rounded-xl p-1"
            style={{ backgroundColor: 'var(--mhdv-surface-muted)', border: '1px solid var(--mhdv-border)' }}
          >
            {([
              { id: 'fast', label: 'Fast / Economical' },
              { id: 'quality', label: 'High Quality' },
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setModelTier(t.id)}
                className="rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: modelTier === t.id ? 'var(--mhdv-surface)' : 'transparent',
                  color: modelTier === t.id ? 'var(--mhdv-brand)' : 'var(--mhdv-text-secondary)',
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="byok-key" className="text-xs font-semibold">
              API Key (Encrypted with AES-256-GCM)
            </label>
            <a
              href={activeMeta.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-semibold hover:underline"
              style={{ color: 'var(--mhdv-brand)' }}
            >
              <span>Get a {activeMeta.name} API key</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <input
            id="byok-key"
            type="password"
            value={apiKeyInput}
            onChange={(e) => setApiKeyInput(e.target.value)}
            placeholder={
              aiConfig?.hasCustomApiKey && aiConfig.provider === provider && aiConfig.keyLast4
                ? `Saved key (••${aiConfig.keyLast4}) — paste a new key to replace`
                : `Paste ${activeMeta.name} key (${activeMeta.placeholder})`
            }
            autoComplete="off"
            className="mhdv-input w-full px-3 py-2 font-mono text-xs"
          />

          {testResult && (
            <div
              className="mt-2.5 rounded-lg px-3 py-2 text-xs font-medium"
              style={{
                backgroundColor: testResult.ok ? 'var(--mhdv-success-soft)' : 'var(--mhdv-danger-soft)',
                color: testResult.ok ? 'var(--mhdv-success)' : 'var(--mhdv-danger)',
              }}
            >
              {testResult.msg}
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            disabled={savingKey}
            onClick={() => void handleSaveAiKey()}
            className="mhdv-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold disabled:opacity-60"
          >
            <KeyRound className="h-4 w-4" />
            <span>{savingKey ? 'Saving...' : 'Save Key'}</span>
          </button>
          <button
            type="button"
            disabled={testingKey}
            onClick={() => void handleTestAiKey()}
            className="mhdv-btn-secondary px-4 py-2 text-sm font-semibold disabled:opacity-60"
          >
            {testingKey ? 'Testing...' : 'Test Key'}
          </button>
          <button
            type="button"
            disabled={!aiConfig?.hasCustomApiKey}
            onClick={() => void handleRemoveAiKey()}
            className="mhdv-btn-danger-outline px-4 py-2 text-sm font-semibold disabled:opacity-40"
          >
            Remove Key
          </button>
        </div>
      </section>

      {/* SECTION C — Connected Integrations & App Info */}
      <section className="mhdv-card space-y-4 p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-semibold">Connected Integrations &amp; App Info</h2>
            <p className="text-xs" style={{ color: 'var(--mhdv-text-secondary)' }}>
              Cloud Firestore storage, Google Calendar scheduling, and on-demand Google Docs.
            </p>
          </div>
          <span
            className="rounded-full px-3 py-1 font-mono text-xs font-medium"
            style={{ backgroundColor: 'var(--mhdv-brand-soft)', color: 'var(--mhdv-brand)' }}
          >
            App v{auth?.version || '2.0.0'} &middot; Schema v{auth?.schemaVersion || 2}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-xl p-4" style={{ backgroundColor: 'var(--mhdv-bg)', border: '1px solid var(--mhdv-border)' }}>
            <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--mhdv-text-muted)' }}>
              Primary Database
            </div>
            <div className="mt-1 text-sm font-semibold">Cloud Firestore (Isolated Per User)</div>
            <div className="mt-1 text-xs" style={{ color: 'var(--mhdv-text-secondary)' }}>
              {profile?.driveMigratedAt
                ? `Legacy Drive recipes synced (${profile.driveMigratedAt.slice(0, 10)}; Drive backup retained).`
                : 'Recipes, meal plans, and encrypted keys stored cleanly under users/{uid}.'}
            </div>
          </div>
          <div className="rounded-xl p-4" style={{ backgroundColor: 'var(--mhdv-bg)', border: '1px solid var(--mhdv-border)' }}>
            <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--mhdv-text-muted)' }}>
              Google Workspace
            </div>
            <div className="mt-1 text-sm font-semibold">Calendar &amp; On-Demand Recipe Docs</div>
            <div className="mt-1 text-xs" style={{ color: 'var(--mhdv-text-secondary)' }}>
              Dinner schedules and morning 🛒 Groceries checklists publish to your primary calendar.
            </div>
          </div>
        </div>
      </section>

      {/* SECTION D — Data Portability & Danger Zone */}
      <section className="mhdv-card space-y-3 p-6">
        <h2 className="font-display text-lg font-semibold">Data Portability</h2>
        <p className="text-xs leading-relaxed" style={{ color: 'var(--mhdv-text-secondary)' }}>
          Download a complete, human-readable JSON archive of your profile, preferences, active plan, recipes, and
          ratings. API keys are never included.
        </p>
        <div>
          <a
            href="/api/account/export"
            className="mhdv-btn-secondary inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold no-underline"
          >
            <Download className="h-4 w-4" />
            <span>Export My Data (JSON)</span>
          </a>
        </div>
      </section>

      <section
        className="mhdv-card space-y-4 p-6"
        style={{ borderColor: 'rgba(192, 57, 43, 0.35)', backgroundColor: '#fffafa' }}
      >
        <div className="flex items-center gap-2" style={{ color: 'var(--mhdv-danger)' }}>
          <ShieldAlert className="h-5 w-5" />
          <h2 className="font-display text-lg font-semibold">Danger Zone — Delete My Account</h2>
        </div>
        <p className="text-xs leading-relaxed" style={{ color: 'var(--mhdv-text-secondary)' }}>
          Permanently deletes your Meal Planner profile, encrypted AI key, meal plans, and recipe library from Cloud
          Firestore and signs you out. This action cannot be undone.
        </p>

        <label className="inline-flex cursor-pointer items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={deleteDriveDocs}
            onChange={(e) => setDeleteDriveDocs(e.target.checked)}
          />
          <span>Also move generated recipe Google Docs in Google Drive to Trash</span>
        </label>

        <div className="max-w-xs">
          <label htmlFor="delete-confirm" className="mb-1 block text-xs font-semibold">
            Type <code>DELETE</code> to confirm
          </label>
          <input
            id="delete-confirm"
            type="text"
            value={deleteConfirm}
            onChange={(e) => setDeleteConfirm(e.target.value)}
            placeholder="DELETE"
            autoComplete="off"
            className="mhdv-input w-full px-3 py-2 font-mono text-sm"
          />
        </div>

        <button
          type="button"
          disabled={deleteConfirm.trim() !== 'DELETE' || deletingAccount}
          onClick={() => void handleDeleteAccount()}
          className="mhdv-btn-danger inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold disabled:opacity-40"
        >
          <Trash2 className="h-4 w-4" />
          <span>{deletingAccount ? 'Deleting Account...' : 'Permanently Delete My Account'}</span>
        </button>
      </section>
    </div>
  );
}
