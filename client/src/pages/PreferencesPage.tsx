import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Save } from 'lucide-react';
import { defaultPreferences, type UserPreferences } from '@meal-planner/shared';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';

export function PreferencesPage() {
  const { auth, appData, setAppDb, showToast } = useAuth();
  const navigate = useNavigate();
  const [prefs, setPrefs] = useState<UserPreferences>(defaultPreferences());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!auth?.authenticated) {
      navigate('/planner', { replace: true });
      return;
    }
    if (appData?.db.preferences) {
      setPrefs(appData.db.preferences);
    }
  }, [auth?.authenticated, appData?.db.preferences, navigate]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await api.savePreferences(prefs);
      setAppDb(res.db);
      showToast('Preferences saved successfully!');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save preferences.', true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Dietary &amp; Meal Preferences</h1>
          <p className="mt-1 text-sm" style={{ color: 'var(--mhdv-text-secondary)' }}>
            Configure allergies, dietary goals, household diner count, and default calendar times for every plan.
          </p>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="mhdv-btn-primary inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold disabled:opacity-60"
        >
          <Save className="h-4 w-4" />
          <span>{saving ? 'Saving...' : 'Save Preferences'}</span>
        </button>
      </div>

      <div className="mhdv-card space-y-5 p-6">
        <div>
          <label htmlFor="pref-allergies" className="mb-1 block text-xs font-semibold" style={{ color: 'var(--mhdv-text-secondary)' }}>
            Allergy &amp; Sensitivity Constraints
          </label>
          <p className="mb-2 text-xs" style={{ color: 'var(--mhdv-text-muted)' }}>
            Ingredients strictly avoided with zero tolerance across all generated plans.
          </p>
          <textarea
            id="pref-allergies"
            rows={2}
            value={prefs.allergies}
            onChange={(e) => setPrefs({ ...prefs, allergies: e.target.value })}
            placeholder="e.g., No peanuts, tree nuts, or shellfish..."
            className="mhdv-input w-full px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label htmlFor="pref-dietary" className="mb-1 block text-xs font-semibold" style={{ color: 'var(--mhdv-text-secondary)' }}>
            Dietary &amp; Cuisine Preferences
          </label>
          <p className="mb-2 text-xs" style={{ color: 'var(--mhdv-text-muted)' }}>
            Favorite cuisines (Mediterranean, Italian, Mexican, Asian), dietary styles, or ingredients to avoid.
          </p>
          <textarea
            id="pref-dietary"
            rows={3}
            value={prefs.dietaryPreferences}
            onChange={(e) => setPrefs({ ...prefs, dietaryPreferences: e.target.value })}
            placeholder="e.g., Prefer Mediterranean, Mexican, and Italian cuisines. High protein, plenty of vegetables..."
            className="mhdv-input w-full px-3 py-2 text-sm"
          />
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
          <div>
            <label htmlFor="pref-diners" className="mb-1 block text-xs font-semibold" style={{ color: 'var(--mhdv-text-secondary)' }}>
              Number of Diners
            </label>
            <input
              id="pref-diners"
              type="number"
              min={1}
              max={100}
              value={prefs.dinersCount}
              onChange={(e) => setPrefs({ ...prefs, dinersCount: Math.max(1, Number(e.target.value) || 4) })}
              className="mhdv-input w-28 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="pref-meal-time" className="mb-1 block text-xs font-semibold" style={{ color: 'var(--mhdv-text-secondary)' }}>
              Default Dinner Time
            </label>
            <input
              id="pref-meal-time"
              type="text"
              value={prefs.defaultMealTime}
              onChange={(e) => setPrefs({ ...prefs, defaultMealTime: e.target.value })}
              placeholder="5:30pm"
              className="mhdv-input w-44 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="pref-grocery-time" className="mb-1 block text-xs font-semibold" style={{ color: 'var(--mhdv-text-secondary)' }}>
              Default Grocery Time
            </label>
            <input
              id="pref-grocery-time"
              type="text"
              value={prefs.defaultGroceryTime}
              onChange={(e) => setPrefs({ ...prefs, defaultGroceryTime: e.target.value })}
              placeholder="10:00am"
              className="mhdv-input w-44 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="pt-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="mhdv-btn-primary inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold disabled:opacity-60"
          >
            <Save className="h-4 w-4" />
            <span>{saving ? 'Saving...' : 'Save Preferences'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
