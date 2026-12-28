import { useEffect, useMemo, useState } from 'react';
import {
  CalendarCheck,
  ChevronDown,
  ChevronUp,
  Lock,
  Plus,
  RefreshCw,
  ShoppingCart,
  Sparkles,
  Star,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import {
  AISLE_CATEGORIES,
  QUICK_PRESET_TAGS,
  type ConsolidatedShoppingItem,
  type CustomGroceryItem,
  type Recipe,
} from '@meal-planner/shared';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';

function getNextSundayDate(offsetDays: number): string {
  const d = new Date();
  const day = d.getDay();
  const steps = day === 0 ? 7 : 7 - day;
  d.setDate(d.getDate() + steps + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

function buildClientShoppingList(recipes: Recipe[]): ConsolidatedShoppingItem[] {
  const map = new Map<string, Array<{ amount: number; unit: string }>>();
  for (const r of recipes) {
    for (const ing of r.ingredients || []) {
      const name = (ing.name || '').toLowerCase().trim();
      if (!name) continue;
      const list = map.get(name) ?? [];
      list.push({ amount: Number(ing.amount) || 0, unit: (ing.unit || '').toLowerCase().trim() });
      map.set(name, list);
    }
  }
  const items: ConsolidatedShoppingItem[] = [];
  for (const [name, list] of map.entries()) {
    const merged: Array<{ amount: number; unit: string }> = [];
    for (const item of list) {
      const ex = merged.find((m) => m.unit === item.unit);
      if (ex) ex.amount = Math.round((ex.amount + item.amount) * 100) / 100;
      else merged.push({ amount: Math.round(item.amount * 100) / 100, unit: item.unit });
    }
    items.push({ name, category: '🥫 Pantry & Canned', amounts: merged });
  }
  return items.sort((a, b) => a.name.localeCompare(b.name));
}

export function PlannerPage() {
  const { auth, appData, setAppDb, reusedRecipes, setReusedRecipes, showToast } = useAuth();
  const authenticated = Boolean(auth?.authenticated && auth.user);
  const plan = appData?.db.mealPlan ?? null;
  const ratings = appData?.db.recipeRatings ?? {};

  const [mealCount, setMealCount] = useState(4);
  const [planPreferences, setPlanPreferences] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [pantryInput, setPantryInput] = useState('');
  const [pantryIngredients, setPantryIngredients] = useState<string[]>([]);
  const [lockedIndices, setLockedIndices] = useState<number[]>([]);
  const [expandedIdx, setExpandedIdx] = useState<Record<number, boolean>>({});
  const [selectedForCalendar, setSelectedForCalendar] = useState<Record<string, boolean>>({});
  const [datesByRecipe, setDatesByRecipe] = useState<Record<string, string>>({});

  const [generating, setGenerating] = useState(false);
  const [rerollingIdx, setRerollingIdx] = useState<number | null>(null);
  const [approving, setApproving] = useState(false);

  // Grocery Checklist state (persisted to localStorage + synced to Firestore when authenticated)
  const [showGrocery, setShowGrocery] = useState(false);
  const [checkedItems, setCheckedItems] = useState<string[]>([]);
  const [customItems, setCustomItems] = useState<CustomGroceryItem[]>([]);
  const [newCustomItem, setNewCustomItem] = useState('');

  useEffect(() => {
    if (!plan) return;
    setSelectedTags(plan.selectedTags || []);
    setLockedIndices(plan.lockedIndices || []);
    if (plan.pantryIngredients?.length) setPantryIngredients(plan.pantryIngredients);

    const sel: Record<string, boolean> = {};
    const dates: Record<string, string> = {};
    (plan.recipes || []).forEach((r, idx) => {
      sel[r.name] = true;
      dates[r.name] = getNextSundayDate(idx);
    });
    setSelectedForCalendar(sel);
    setDatesByRecipe(dates);

    const storageKey = `mp_checklist_${plan.generatedAt || 'active'}`;
    try {
      const cached = localStorage.getItem(storageKey);
      const parsed = cached ? JSON.parse(cached) : null;
      setCheckedItems(Array.isArray(parsed) ? parsed : plan.checkedItems || []);
    } catch {
      setCheckedItems(plan.checkedItems || []);
    }
    setCustomItems(plan.customItems || []);
  }, [plan?.generatedAt]);

  const shoppingList = useMemo(() => {
    if (!plan) return [];
    const base =
      plan.executionResult?.shoppingList ||
      plan.shoppingList ||
      buildClientShoppingList(plan.recipes || []);
    const merged = [...base];
    for (const c of customItems) {
      merged.push({
        name: c.name,
        category: c.category || '🥫 Pantry & Canned',
        amounts: c.amount ? [{ amount: 1, unit: c.amount }] : [],
      });
    }
    return merged;
  }, [plan, customItems]);

  const toggleTag = (tagId: string) => {
    setSelectedTags((prev) => (prev.includes(tagId) ? prev.filter((t) => t !== tagId) : [...prev, tagId]));
  };

  const addPantryItem = () => {
    const cleaned = pantryInput.trim();
    if (!cleaned) return;
    if (!pantryIngredients.includes(cleaned)) {
      setPantryIngredients((prev) => [...prev, cleaned]);
    }
    setPantryInput('');
  };

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      const res = await api.generateMealPlan({
        mealCount,
        planPreferences,
        reusedRecipeNames: reusedRecipes,
        selectedTags,
        lockedIndices,
        pantryIngredients,
      });
      setAppDb(res.db);
      setReusedRecipes([]);
      showToast('Meal plan generated successfully!');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Generation failed.', true);
    } finally {
      setGenerating(false);
    }
  };

  const handleReroll = async (idx: number) => {
    if (!plan) return;
    setRerollingIdx(idx);
    try {
      const res = await api.rerollRecipe({
        targetIndex: idx,
        existingRecipes: plan.recipes,
        planPreferences,
        selectedTags,
        pantryIngredients,
      });
      setAppDb(res.db);
      showToast(`Replaced with "${res.newRecipe.name}"!`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Reroll failed.', true);
    } finally {
      setRerollingIdx(null);
    }
  };

  const handleRemoveRecipe = async (idx: number) => {
    if (!plan) return;
    const nextRecipes = plan.recipes.filter((_, i) => i !== idx);
    setLockedIndices((prev) => prev.filter((i) => i !== idx).map((i) => (i > idx ? i - 1 : i)));
    if (authenticated) {
      try {
        const res = await api.saveActiveMealPlan(nextRecipes);
        setAppDb(res.db);
        showToast('Removed meal from plan.');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not update plan.', true);
      }
    } else if (appData) {
      setAppDb({ ...appData.db, mealPlan: { ...plan, recipes: nextRecipes } });
    }
  };

  const handleToggleFav = async (recipe: Recipe) => {
    if (!authenticated) {
      showToast('Sign in with Google to save favorites.', true);
      return;
    }
    const curr = Boolean(ratings[recipe.name]?.isFavorite || (ratings[recipe.name]?.rating ?? 0) > 0);
    try {
      const res = await api.toggleFavorite(recipe.name, !curr, recipe);
      if (appData) {
        setAppDb({
          ...appData.db,
          recipeRatings: {
            ...appData.db.recipeRatings,
            [recipe.name]: { isFavorite: res.isFavorite, rating: res.rating },
          },
        });
      }
      showToast(res.isFavorite ? `Added "${recipe.name}" to Favorites!` : `Removed "${recipe.name}" from Favorites.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update favorite.', true);
    }
  };

  const handleApprovePlan = async () => {
    if (!plan) return;
    const approvedMealsWithDates = plan.recipes
      .filter((r) => selectedForCalendar[r.name] !== false)
      .map((r, idx) => ({ name: r.name, date: datesByRecipe[r.name] || getNextSundayDate(idx) }));

    if (!approvedMealsWithDates.length) {
      showToast('Select at least one recipe to schedule.', true);
      return;
    }

    setApproving(true);
    try {
      const res = await api.approveMealPlan(approvedMealsWithDates);
      setAppDb(res.db);
      setShowGrocery(true);
      showToast('Scheduled dinners and grocery checklist to Google Calendar!');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Calendar sync failed.', true);
    } finally {
      setApproving(false);
    }
  };

  const persistChecklist = (nextChecked: string[], nextCustom: CustomGroceryItem[]) => {
    if (plan) {
      try {
        localStorage.setItem(`mp_checklist_${plan.generatedAt || 'active'}`, JSON.stringify(nextChecked));
      } catch {}
    }
    if (authenticated) {
      void api.syncShoppingChecklist(nextChecked, nextCustom).catch(() => {});
    }
  };

  const toggleGroceryCheck = (itemName: string) => {
    const next = checkedItems.includes(itemName)
      ? checkedItems.filter((i) => i !== itemName)
      : [...checkedItems, itemName];
    setCheckedItems(next);
    persistChecklist(next, customItems);
  };

  const handleAddCustomGrocery = () => {
    const name = newCustomItem.trim();
    if (!name) return;
    const next = [...customItems, { name, category: '🥫 Pantry & Canned' }];
    setCustomItems(next);
    setNewCustomItem('');
    persistChecklist(checkedItems, next);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Meal Planner</h1>
          <p className="mt-1 text-sm" style={{ color: 'var(--mhdv-text-secondary)' }}>
            Generate tailored dinners, customize selections, and schedule directly to Google Calendar.
          </p>
        </div>
        <button
          type="button"
          disabled={generating}
          onClick={() => void handleGenerate()}
          className="mhdv-btn-primary inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold disabled:opacity-60"
        >
          <Sparkles className="h-4 w-4" />
          <span>{generating ? 'Generating Plan...' : 'Generate Dinner Plan'}</span>
        </button>
      </div>

      {!authenticated && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3 text-sm"
          style={{
            backgroundColor: 'var(--mhdv-warning-soft)',
            border: '1px solid rgba(180, 83, 9, 0.25)',
          }}
        >
          <span>
            <strong>Guest Mode:</strong> Generate sample dinner plans right away. Sign in with Google to save history,
            scale diners, and publish to Google Calendar.
          </span>
          <a href="/auth/login" className="mhdv-btn-primary px-3.5 py-1.5 text-xs font-semibold no-underline">
            Sign In
          </a>
        </div>
      )}

      {/* Generator Controls Card */}
      <div className="mhdv-card space-y-5 p-6">
        <div>
          <label className="mb-1.5 block text-xs font-semibold" style={{ color: 'var(--mhdv-text-secondary)' }}>
            Preferences for this week&apos;s plan
          </label>
          <textarea
            rows={2}
            value={planPreferences}
            onChange={(e) => setPlanPreferences(e.target.value)}
            placeholder="e.g., One sheet-pan salmon dinner and one kid-friendly pasta night..."
            className="mhdv-input w-full px-3 py-2 text-sm"
          />
        </div>

        {/* Quick Presets */}
        <div>
          <div className="mb-2 text-xs font-semibold" style={{ color: 'var(--mhdv-text-secondary)' }}>
            Quick Presets
          </div>
          <div className="flex flex-wrap gap-2">
            {QUICK_PRESET_TAGS.map((tag) => {
              const active = selectedTags.includes(tag.id);
              return (
                <button
                  key={tag.id}
                  type="button"
                  onClick={() => toggleTag(tag.id)}
                  className="rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--mhdv-brand)' : 'var(--mhdv-surface-muted)',
                    color: active ? '#ffffff' : 'var(--mhdv-text-secondary)',
                    border: `1px solid ${active ? 'var(--mhdv-brand)' : 'var(--mhdv-border)'}`,
                  }}
                >
                  {tag.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Pantry Ingredients */}
        <div>
          <div className="mb-1.5 text-xs font-semibold" style={{ color: 'var(--mhdv-text-secondary)' }}>
            On-Hand Ingredients to Use Up (Optional)
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={pantryInput}
              onChange={(e) => setPantryInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addPantryItem();
                }
              }}
              placeholder="e.g., spinach, bell peppers, leftover rotisserie chicken"
              className="mhdv-input flex-1 px-3 py-2 text-sm"
            />
            <button type="button" onClick={addPantryItem} className="mhdv-btn-secondary px-3.5 text-sm font-semibold">
              Add
            </button>
          </div>
          {pantryIngredients.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {pantryIngredients.map((item) => (
                <span
                  key={item}
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium"
                  style={{ backgroundColor: 'var(--mhdv-brand-soft)', color: 'var(--mhdv-brand)' }}
                >
                  {item}
                  <button
                    type="button"
                    onClick={() => setPantryIngredients((prev) => prev.filter((p) => p !== item))}
                    aria-label={`Remove ${item}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {reusedRecipes.length > 0 && (
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-4 py-2.5 text-xs"
            style={{ backgroundColor: 'var(--mhdv-brand-soft)', color: 'var(--mhdv-brand)' }}
          >
            <div>
              <strong>{reusedRecipes.length} recipe(s) staged from History:</strong> {reusedRecipes.join(', ')}
            </div>
            <button
              type="button"
              onClick={() => setReusedRecipes([])}
              className="font-semibold underline"
            >
              Clear
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4 border-t pt-4" style={{ borderColor: 'var(--mhdv-border)' }}>
          <div className="flex items-center gap-3">
            <label htmlFor="meal-count" className="text-sm font-medium" style={{ color: 'var(--mhdv-text-secondary)' }}>
              Number of dinners:
            </label>
            <input
              id="meal-count"
              type="number"
              min={1}
              max={14}
              value={mealCount}
              onChange={(e) => setMealCount(Math.max(1, Math.min(14, Number(e.target.value) || 4)))}
              className="mhdv-input w-20 px-3 py-1.5 text-sm"
            />
          </div>
          <button
            type="button"
            disabled={generating}
            onClick={() => void handleGenerate()}
            className="mhdv-btn-primary inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold disabled:opacity-60"
          >
            <Sparkles className="h-4 w-4" />
            <span>{generating ? 'Generating...' : 'Generate Dinner Plan'}</span>
          </button>
        </div>
      </div>

      {/* Active Meal Plan Cards */}
      {plan && plan.recipes?.length > 0 ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <h2 className="font-display text-lg font-semibold">Your Weekly Plan ({plan.recipes.length} dinners)</h2>
              {plan.approved && (
                <span
                  className="rounded-full px-3 py-0.5 text-xs font-semibold"
                  style={{ backgroundColor: 'var(--mhdv-success-soft)', color: 'var(--mhdv-success)' }}
                >
                  Synced to Calendar
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setShowGrocery((s) => !s)}
                className="mhdv-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold"
              >
                <ShoppingCart className="h-3.5 w-3.5" />
                <span>{showGrocery ? 'Hide Grocery Checklist' : 'Grocery Checklist'}</span>
              </button>
              {authenticated && (
                <button
                  type="button"
                  disabled={approving}
                  onClick={() => void handleApprovePlan()}
                  className="mhdv-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  <CalendarCheck className="h-3.5 w-3.5" />
                  <span>{approving ? 'Scheduling...' : 'Approve & Sync Calendar'}</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {plan.recipes.map((recipe, idx) => {
              const isLocked = lockedIndices.includes(idx);
              const isExpanded = Boolean(expandedIdx[idx]);
              const isFav = Boolean(ratings[recipe.name]?.isFavorite || (ratings[recipe.name]?.rating ?? 0) > 0);
              const isRerolling = rerollingIdx === idx;

              return (
                <div key={`${recipe.name}-${idx}`} className="mhdv-card flex flex-col justify-between p-5">
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="font-display text-base font-semibold">{recipe.name}</h3>
                        <div className="mt-1 text-xs" style={{ color: 'var(--mhdv-text-muted)' }}>
                          Prep: {recipe.prepTime || '15m'} &middot; Cook: {recipe.cookTime || '25m'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setLockedIndices((prev) =>
                              prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx]
                            )
                          }
                          title={isLocked ? 'Unlock recipe' : 'Lock recipe during regeneration'}
                          className="rounded-md p-1.5 hover:bg-slate-100"
                          style={{ color: isLocked ? 'var(--mhdv-brand)' : 'var(--mhdv-text-muted)' }}
                        >
                          {isLocked ? <Lock className="h-4 w-4" /> : <Unlock className="h-4 w-4" />}
                        </button>
                        <button
                          type="button"
                          disabled={isRerolling}
                          onClick={() => void handleReroll(idx)}
                          title="Reroll this dinner"
                          className="rounded-md p-1.5 hover:bg-slate-100 disabled:opacity-50"
                          style={{ color: 'var(--mhdv-text-secondary)' }}
                        >
                          <RefreshCw className={`h-4 w-4 ${isRerolling ? 'animate-spin' : ''}`} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleFav(recipe)}
                          title={isFav ? 'Remove from favorites' : 'Save to favorites'}
                          className="rounded-md p-1.5 hover:bg-slate-100"
                          style={{ color: isFav ? 'var(--mhdv-accent)' : 'var(--mhdv-text-muted)' }}
                        >
                          <Star className="h-4 w-4" fill={isFav ? 'currentColor' : 'none'} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveRecipe(idx)}
                          title="Remove from plan"
                          className="rounded-md p-1.5 hover:bg-red-50"
                          style={{ color: 'var(--mhdv-danger)' }}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    <p className="mt-2.5 text-sm leading-relaxed" style={{ color: 'var(--mhdv-text-secondary)' }}>
                      {recipe.description}
                    </p>

                    {authenticated && (
                      <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
                        <label className="inline-flex items-center gap-1.5 font-medium">
                          <input
                            type="checkbox"
                            checked={selectedForCalendar[recipe.name] !== false}
                            onChange={(e) =>
                              setSelectedForCalendar((prev) => ({ ...prev, [recipe.name]: e.target.checked }))
                            }
                          />
                          <span>Schedule on Calendar</span>
                        </label>
                        <input
                          type="date"
                          value={datesByRecipe[recipe.name] || getNextSundayDate(idx)}
                          onChange={(e) =>
                            setDatesByRecipe((prev) => ({ ...prev, [recipe.name]: e.target.value }))
                          }
                          className="mhdv-input px-2 py-1 text-xs"
                          style={{ minHeight: '30px' }}
                        />
                      </div>
                    )}
                  </div>

                  <div className="mt-4 border-t pt-3" style={{ borderColor: 'var(--mhdv-border)' }}>
                    <button
                      type="button"
                      onClick={() => setExpandedIdx((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold"
                      style={{ color: 'var(--mhdv-brand)' }}
                    >
                      {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      <span>
                        {isExpanded
                          ? 'Hide Ingredients & Steps'
                          : `View Ingredients (${recipe.ingredients?.length || 0}) & Steps`}
                      </span>
                    </button>

                    {isExpanded && (
                      <div className="mt-3 space-y-3 text-xs">
                        <div>
                          <div className="mb-1 font-semibold uppercase tracking-wide" style={{ color: 'var(--mhdv-text-muted)' }}>
                            Ingredients
                          </div>
                          <ul className="list-disc space-y-0.5 pl-4" style={{ color: 'var(--mhdv-text-secondary)' }}>
                            {(recipe.ingredients || []).map((ing, i) => (
                              <li key={i}>
                                <strong>
                                  {ing.amount} {ing.unit}
                                </strong>{' '}
                                {ing.name}
                              </li>
                            ))}
                          </ul>
                        </div>
                        <div>
                          <div className="mb-1 font-semibold uppercase tracking-wide" style={{ color: 'var(--mhdv-text-muted)' }}>
                            Instructions
                          </div>
                          <ol className="list-decimal space-y-1 pl-4" style={{ color: 'var(--mhdv-text-secondary)' }}>
                            {(recipe.instructions || []).map((step, i) => (
                              <li key={i}>{step}</li>
                            ))}
                          </ol>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* 5-Aisle Interactive Grocery Checklist */}
          {showGrocery && (
            <div className="mhdv-card space-y-4 p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-semibold">5-Aisle Grocery Checklist</h3>
                  <p className="text-xs" style={{ color: 'var(--mhdv-text-muted)' }}>
                    Check items off as you shop—saved offline and synced automatically.
                  </p>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newCustomItem}
                    onChange={(e) => setNewCustomItem(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleAddCustomGrocery();
                    }}
                    placeholder="Add extra item..."
                    className="mhdv-input px-3 py-1.5 text-xs"
                    style={{ minHeight: '34px' }}
                  />
                  <button
                    type="button"
                    onClick={handleAddCustomGrocery}
                    className="mhdv-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {AISLE_CATEGORIES.map((cat) => {
                  const catItems = shoppingList.filter((i) => i.category === cat);
                  if (!catItems.length) return null;
                  return (
                    <div
                      key={cat}
                      className="rounded-xl p-4"
                      style={{ backgroundColor: 'var(--mhdv-bg)', border: '1px solid var(--mhdv-border)' }}
                    >
                      <div className="mb-2 text-xs font-bold">{cat}</div>
                      <ul className="space-y-1.5">
                        {catItems.map((item) => {
                          const checked = checkedItems.includes(item.name);
                          const amt = item.amounts.map((a) => `${a.amount} ${a.unit}`.trim()).join(', ');
                          return (
                            <li key={item.name}>
                              <label className="flex cursor-pointer items-center gap-2 text-xs">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleGroceryCheck(item.name)}
                                />
                                <span className={checked ? 'line-through opacity-55' : ''}>
                                  <span className="capitalize">{item.name}</span>
                                  {amt ? ` — ${amt}` : ''}
                                </span>
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div
          className="mhdv-card flex flex-col items-center justify-center border-dashed py-14 text-center"
          style={{ borderStyle: 'dashed' }}
        >
          <Sparkles className="mb-3 h-8 w-8" style={{ color: 'var(--mhdv-brand)' }} />
          <h3 className="font-display text-base font-semibold">No active meal plan yet</h3>
          <p className="mt-1 max-w-md text-sm" style={{ color: 'var(--mhdv-text-secondary)' }}>
            Choose your presets or weekly ideas above, then click <strong>Generate Dinner Plan</strong> to build your
            menu.
          </p>
        </div>
      )}
    </div>
  );
}
