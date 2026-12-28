import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ExternalLink, FilePlus2, Plus, Sparkles, Star, Trash2, X } from 'lucide-react';
import type { HistoryItem, Recipe } from '@meal-planner/shared';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';

export function HistoryPage() {
  const { auth, appData, setAppDb, reusedRecipes, setReusedRecipes, showToast } = useAuth();
  const navigate = useNavigate();

  const [tab, setTab] = useState<'recent' | 'favorites'>('recent');
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [favorites, setFavorites] = useState<HistoryItem[]>([]);
  const [library, setLibrary] = useState<Record<string, Recipe>>({});
  const [loading, setLoading] = useState(true);
  const [creatingDoc, setCreatingDoc] = useState<string | null>(null);

  // Import Recipe Modal state
  const [importOpen, setImportOpen] = useState(false);
  const [importTitle, setImportTitle] = useState('');
  const [importRawText, setImportRawText] = useState('');
  const [importFavorite, setImportFavorite] = useState(false);
  const [interpreting, setInterpreting] = useState(false);
  const [previewRecipe, setPreviewRecipe] = useState<Recipe | null>(null);
  const [savingImport, setSavingImport] = useState(false);

  // Delete confirmation modal
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getHistory();
      setHistory(res.history || []);
      setFavorites(res.favorites || []);
      setLibrary(res.library || {});
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load recipe history.', true);
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (!auth?.authenticated) {
      navigate('/planner', { replace: true });
      return;
    }
    void loadHistory();
  }, [auth?.authenticated, loadHistory, navigate]);

  const items = tab === 'recent' ? history : favorites;

  const toggleSelect = (name: string) => {
    setReusedRecipes((prev) => (prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name]));
  };

  const handleToggleFav = async (item: HistoryItem) => {
    try {
      await api.toggleFavorite(item.name, !item.isFavorite, library[item.name]);
      showToast(!item.isFavorite ? `Added "${item.name}" to Favorites!` : `Removed "${item.name}" from Favorites.`);
      await loadHistory();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update favorite.', true);
    }
  };

  const handleQuickAdd = async (name: string) => {
    const rec = library[name];
    if (!rec) return;
    const current = appData?.db.mealPlan?.recipes || [];
    if (current.some((r) => r.name === name)) {
      showToast(`"${name}" is already in your active plan.`);
      navigate('/planner');
      return;
    }
    try {
      const res = await api.saveActiveMealPlan([...current, { ...rec, isReused: true }]);
      setAppDb(res.db);
      showToast(`Added "${name}" to your active plan!`);
      navigate('/planner');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not add recipe to plan.', true);
    }
  };

  const handleCreateDoc = async (name: string) => {
    setCreatingDoc(name);
    try {
      const res = await api.createRecipeDoc(name);
      showToast(`Google Doc created for "${name}"!`);
      window.open(res.docUrl, '_blank', 'noopener,noreferrer');
      await loadHistory();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not create Google Doc.', true);
    } finally {
      setCreatingDoc(null);
    }
  };

  const handleInterpret = async () => {
    if (!importRawText.trim()) {
      showToast('Paste recipe text or notes first.', true);
      return;
    }
    setInterpreting(true);
    try {
      const res = await api.interpretImportedRecipe(importTitle, importRawText);
      setPreviewRecipe(res.recipe);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI interpretation failed.', true);
    } finally {
      setInterpreting(false);
    }
  };

  const handleSaveImport = async () => {
    if (!previewRecipe) return;
    setSavingImport(true);
    try {
      await api.saveImportedRecipe(previewRecipe, importFavorite);
      showToast(`Imported "${previewRecipe.name}"!`);
      setImportOpen(false);
      setPreviewRecipe(null);
      setImportTitle('');
      setImportRawText('');
      setImportFavorite(false);
      await loadHistory();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save imported recipe.', true);
    } finally {
      setSavingImport(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!reusedRecipes.length) return;
    setDeleting(true);
    try {
      await api.deleteRecipes(reusedRecipes);
      showToast(`Removed ${reusedRecipes.length} recipe(s) from History.`);
      setReusedRecipes([]);
      setDeleteOpen(false);
      await loadHistory();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete recipes.', true);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Recipes &amp; History</h1>
          <p className="mt-1 text-sm" style={{ color: 'var(--mhdv-text-secondary)' }}>
            Review past recipes, star family favorites, import custom recipes, and create on-demand Google Docs.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setPreviewRecipe(null);
            setImportOpen(true);
          }}
          className="mhdv-btn-primary inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold"
        >
          <Plus className="h-4 w-4" />
          <span>Import Recipe</span>
        </button>
      </div>

      <div className="mhdv-card p-6">
        {/* Subtabs */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b pb-3" style={{ borderColor: 'var(--mhdv-border)' }}>
          <div className="inline-flex gap-1 rounded-lg p-1" style={{ backgroundColor: 'var(--mhdv-surface-muted)' }}>
            <button
              type="button"
              onClick={() => setTab('recent')}
              className="rounded-md px-3.5 py-1.5 text-xs font-semibold"
              style={{
                backgroundColor: tab === 'recent' ? 'var(--mhdv-surface)' : 'transparent',
                color: tab === 'recent' ? 'var(--mhdv-brand)' : 'var(--mhdv-text-secondary)',
              }}
            >
              Full History ({history.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('favorites')}
              className="rounded-md px-3.5 py-1.5 text-xs font-semibold"
              style={{
                backgroundColor: tab === 'favorites' ? 'var(--mhdv-surface)' : 'transparent',
                color: tab === 'favorites' ? 'var(--mhdv-brand)' : 'var(--mhdv-text-secondary)',
              }}
            >
              Favorites ({favorites.length})
            </button>
          </div>
        </div>

        {/* Selected Actions Banner */}
        {reusedRecipes.length > 0 && (
          <div
            className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3 text-xs"
            style={{ backgroundColor: 'var(--mhdv-brand-soft)' }}
          >
            <span className="font-semibold" style={{ color: 'var(--mhdv-brand)' }}>
              {reusedRecipes.length} recipe(s) selected
            </span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => navigate('/planner')}
                className="mhdv-btn-primary px-3 py-1.5 text-xs font-semibold"
              >
                Open in Planner
              </button>
              <button
                type="button"
                onClick={() => setDeleteOpen(true)}
                className="mhdv-btn-danger inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold"
              >
                <Trash2 className="h-3.5 w-3.5" /> Remove
              </button>
              <button
                type="button"
                onClick={() => setReusedRecipes([])}
                className="mhdv-btn-secondary px-3 py-1.5 text-xs font-semibold"
              >
                Clear
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="py-10 text-center text-sm" style={{ color: 'var(--mhdv-text-muted)' }}>
            Loading recipe library...
          </div>
        ) : items.length === 0 ? (
          <div className="py-10 text-center">
            <h3 className="font-display text-base font-semibold">
              {tab === 'recent' ? 'No recipes saved yet' : 'No favorites yet'}
            </h3>
            <p className="mt-1 text-sm" style={{ color: 'var(--mhdv-text-secondary)' }}>
              {tab === 'recent'
                ? 'Generate a meal plan or import a recipe to start building your personal library.'
                : 'Click the star icon on any recipe to bookmark family staples here.'}
            </p>
          </div>
        ) : (
          <div className="divide-y" style={{ borderColor: 'var(--mhdv-border)' }}>
            {items.map((item) => {
              const selected = reusedRecipes.includes(item.name);
              return (
                <div key={item.name} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() => toggleSelect(item.name)}
                      aria-label={`Select ${item.name}`}
                    />
                    <span className="font-mono text-xs" style={{ color: 'var(--mhdv-text-muted)' }}>
                      {item.date}
                    </span>
                    <span className="truncate text-sm font-semibold">{item.name}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleToggleFav(item)}
                      className="mhdv-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium"
                      style={{ color: item.isFavorite ? 'var(--mhdv-accent-hover)' : 'var(--mhdv-text-secondary)' }}
                    >
                      <Star className="h-3.5 w-3.5" fill={item.isFavorite ? 'currentColor' : 'none'} />
                      <span>{item.isFavorite ? 'Favorite' : 'Star'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleQuickAdd(item.name)}
                      className="mhdv-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add to Plan
                    </button>
                    {item.docUrl ? (
                      <a
                        href={item.docUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mhdv-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold no-underline"
                      >
                        <ExternalLink className="h-3.5 w-3.5" /> Open Doc
                      </a>
                    ) : (
                      <button
                        type="button"
                        disabled={creatingDoc === item.name}
                        onClick={() => void handleCreateDoc(item.name)}
                        className="mhdv-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold disabled:opacity-50"
                      >
                        <FilePlus2 className="h-3.5 w-3.5" />
                        <span>{creatingDoc === item.name ? 'Creating...' : 'Create Doc'}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Import Recipe Modal */}
      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: 'rgba(13, 37, 51, 0.55)' }}>
          <div className="mhdv-card max-h-[90vh] w-full max-w-xl overflow-y-auto p-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Import Recipe with AI</h2>
              <button type="button" onClick={() => setImportOpen(false)} className="rounded p-1 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>

            {!previewRecipe ? (
              <div className="space-y-4">
                <div>
                  <label className="mb-1 block text-xs font-semibold">Recipe Title (Optional)</label>
                  <input
                    type="text"
                    value={importTitle}
                    onChange={(e) => setImportTitle(e.target.value)}
                    placeholder="e.g., Grandma's Lasagna"
                    className="mhdv-input w-full px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">Recipe Text or Notes *</label>
                  <textarea
                    rows={7}
                    value={importRawText}
                    onChange={(e) => setImportRawText(e.target.value)}
                    placeholder="Paste ingredients and instructions..."
                    className="mhdv-input w-full px-3 py-2 text-sm"
                  />
                </div>
                <label className="inline-flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={importFavorite}
                    onChange={(e) => setImportFavorite(e.target.checked)}
                  />
                  <span>Mark as Family Favorite immediately</span>
                </label>
                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setImportOpen(false)} className="mhdv-btn-secondary px-4 py-2 text-sm font-semibold">
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={interpreting}
                    onClick={() => void handleInterpret()}
                    className="mhdv-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold disabled:opacity-60"
                  >
                    <Sparkles className="h-4 w-4" />
                    <span>{interpreting ? 'Analyzing...' : 'Interpret with AI'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <label className="mb-1 block text-xs font-semibold">Dish Name</label>
                  <input
                    type="text"
                    value={previewRecipe.name}
                    onChange={(e) => setPreviewRecipe({ ...previewRecipe, name: e.target.value })}
                    className="mhdv-input w-full px-3 py-2 text-sm font-semibold"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">Description</label>
                  <input
                    type="text"
                    value={previewRecipe.description}
                    onChange={(e) => setPreviewRecipe({ ...previewRecipe, description: e.target.value })}
                    className="mhdv-input w-full px-3 py-2 text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold">Prep Time</label>
                    <input
                      type="text"
                      value={previewRecipe.prepTime}
                      onChange={(e) => setPreviewRecipe({ ...previewRecipe, prepTime: e.target.value })}
                      className="mhdv-input w-full px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold">Cook Time</label>
                    <input
                      type="text"
                      value={previewRecipe.cookTime}
                      onChange={(e) => setPreviewRecipe({ ...previewRecipe, cookTime: e.target.value })}
                      className="mhdv-input w-full px-3 py-2 text-sm"
                    />
                  </div>
                </div>
                <div className="rounded-lg p-3 text-xs" style={{ backgroundColor: 'var(--mhdv-bg)' }}>
                  <strong>Ingredients ({previewRecipe.ingredients.length}):</strong>{' '}
                  {previewRecipe.ingredients.map((i) => `${i.amount} ${i.unit} ${i.name}`).join(', ')}
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setPreviewRecipe(null)}
                    className="mhdv-btn-secondary px-4 py-2 text-sm font-semibold"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={savingImport}
                    onClick={() => void handleSaveImport()}
                    className="mhdv-btn-primary px-4 py-2 text-sm font-semibold disabled:opacity-60"
                  >
                    {savingImport ? 'Saving...' : 'Confirm & Save to Library'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: 'rgba(13, 37, 51, 0.55)' }}>
          <div className="mhdv-card w-full max-w-md p-6">
            <h2 className="font-display text-lg font-bold">Remove Recipes from History?</h2>
            <p className="mt-2 text-sm" style={{ color: 'var(--mhdv-text-secondary)' }}>
              Permanently remove {reusedRecipes.length} selected recipe(s) and move any generated Google Docs to Trash?
            </p>
            <ul className="my-3 list-disc pl-5 text-sm font-medium">
              {reusedRecipes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setDeleteOpen(false)} className="mhdv-btn-secondary px-4 py-2 text-sm font-semibold">
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="mhdv-btn-danger px-4 py-2 text-sm font-semibold disabled:opacity-60"
              >
                {deleting ? 'Removing...' : 'Permanently Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
