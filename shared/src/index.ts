import { z } from 'zod';

// ==============================================================================
// MHDV Standard AI & User Contracts
// ==============================================================================

export const AiProviderSchema = z.enum(['gemini', 'openai', 'anthropic']);
export type AiProvider = z.infer<typeof AiProviderSchema>;

export const AiModelTierSchema = z.enum(['fast', 'quality']);
export type AiModelTier = z.infer<typeof AiModelTierSchema>;

export interface StoredAiConfig {
  provider: AiProvider;
  modelTier: AiModelTier;
  encryptedApiKey: string | null;
  keyLast4: string | null;
  updatedAt: string | null;
}

export interface PublicAiConfig {
  provider: AiProvider;
  modelTier: AiModelTier;
  hasCustomApiKey: boolean;
  keyLast4: string | null;
  mode: 'hybrid_starter';
  starterKeyAvailable: boolean;
}

// ==============================================================================
// Meal Planning Domain Types & Constants
// ==============================================================================

export const AISLE_CATEGORIES = [
  '🥬 Produce',
  '🥩 Meat & Seafood',
  '🧀 Dairy & Refrigerated',
  '🥫 Pantry & Canned',
  '🧂 Spices & Baking',
] as const;

export type AisleCategory = (typeof AISLE_CATEGORIES)[number];

export const QUICK_PRESET_TAGS = [
  { id: 'quick', label: 'Quick Meals', description: 'Under 30 minutes total prep & cook time' },
  { id: 'one_pot', label: 'One Pot/Pan', description: 'Single-skillet, pot, or sheet-pan dinners' },
  { id: 'kid_friendly', label: 'Kid Friendly', description: 'Mild, approachable family favorites' },
  { id: 'slow_cooker', label: 'Slow Cooker', description: 'Hands-off Crock-Pot or Instant Pot meals' },
] as const;

export const IngredientSchema = z.object({
  name: z.string().min(1),
  amount: z.coerce.number().default(1),
  unit: z.string().default(''),
});
export type Ingredient = z.infer<typeof IngredientSchema>;

export const RecipeSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(1),
  description: z.string().default(''),
  prepTime: z.string().default('15 mins'),
  cookTime: z.string().default('25 mins'),
  ingredients: z.array(IngredientSchema).default([]),
  instructions: z.array(z.string()).default([]),
  docUrl: z.string().optional().default(''),
  docId: z.string().optional().default(''),
  originalDiners: z.number().int().positive().optional().default(4),
  lastScheduledDate: z.string().optional(),
  dateAdded: z.string().optional(),
  isReused: z.boolean().optional(),
  isFavorite: z.boolean().optional(),
  rating: z.number().int().min(0).max(5).optional(),
});
export type Recipe = z.infer<typeof RecipeSchema>;

export interface ShoppingAmount {
  amount: number;
  unit: string;
}

export interface ConsolidatedShoppingItem {
  name: string;
  category: string;
  amounts: ShoppingAmount[];
}

export interface CustomGroceryItem {
  name: string;
  amount?: string;
  category?: string;
}

export interface ExecutionResult {
  calendarEventsCreated: number;
  groceriesEventCreated: boolean;
  shoppingList: ConsolidatedShoppingItem[];
}

export interface MealPlan {
  recipes: Recipe[];
  approved: boolean;
  selectedTags: string[];
  pantryIngredients: string[];
  lockedIndices: number[];
  generatedAt: string;
  executionResult: ExecutionResult | null;
  shoppingList?: ConsolidatedShoppingItem[];
  checkedItems?: string[];
  customItems?: CustomGroceryItem[];
}

export const PreferencesSchema = z.object({
  allergies: z.string().default(''),
  dietaryPreferences: z.string().default(''),
  cuisinePreferences: z.record(z.enum(['prefer', 'avoid'])).default({}),
  dinersCount: z.coerce.number().int().min(1).max(100).default(4),
  defaultMealTime: z.string().default('5:30pm'),
  defaultGroceryTime: z.string().default('10:00am'),
  skipWelcomePage: z.boolean().default(false),
  pantryIngredients: z.array(z.string()).default([]),
});
export type UserPreferences = z.infer<typeof PreferencesSchema>;

export interface RecipeRating {
  isFavorite: boolean;
  rating: number;
  favoritedAt?: string | null;
  ratedAt?: string | null;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoUrl?: string | null;
  createdAt?: string;
  updatedAt?: string;
  lastLoginAt?: string;
  loginCount?: number;
  driveMigratedAt?: string | null;
  driveBackupFileId?: string | null;
}

export interface UserDoc extends UserProfile {
  aiConfig: StoredAiConfig;
  preferences: UserPreferences;
  deletedRecipes?: string[];
}

export interface AuthMeResponse {
  authenticated: boolean;
  appEnv: 'local' | 'dev' | 'production';
  version: string;
  schemaVersion: number;
  devMockAuthEnabled: boolean;
  privacyPolicyUrl: string;
  termsUrl: string;
  user: {
    uid: string;
    email: string;
    name: string;
    picture?: string | null;
    driveMigratedAt?: string | null;
  } | null;
  aiConfig: PublicAiConfig;
}

export interface AppDataResponse {
  success: boolean;
  authenticated: boolean;
  appEnv: string;
  appVersion: string;
  schemaVersion: number;
  hasApiKey: boolean;
  aiConfig: PublicAiConfig;
  db: {
    schemaVersion: number;
    appVersion: string;
    preferences: UserPreferences;
    mealPlan: MealPlan | null;
    recipeRatings: Record<string, RecipeRating>;
    recipeLibrary: Record<string, Recipe>;
    lastUpdated: string;
  };
}

export interface HistoryItem {
  id?: string;
  name: string;
  date: string;
  description: string;
  prepTime: string;
  cookTime: string;
  url: string;
  docUrl: string;
  fileId: string;
  isFavorite: boolean;
  rating: number;
  scheduledTime: number;
}

export const defaultPreferences = (): UserPreferences => ({
  allergies: '',
  dietaryPreferences: '',
  cuisinePreferences: {},
  dinersCount: 4,
  defaultMealTime: '5:30pm',
  defaultGroceryTime: '10:00am',
  skipWelcomePage: false,
  pantryIngredients: [],
});

export const defaultAiConfig = (): StoredAiConfig => ({
  provider: 'gemini',
  modelTier: 'fast',
  encryptedApiKey: null,
  keyLast4: null,
  updatedAt: null,
});

// ==============================================================================
// Request Validation Schemas
// ==============================================================================

export const UpdateProfileSchema = z.object({
  displayName: z.string().trim().min(1, 'Display name cannot be empty.').max(120),
});

export const SaveAiKeySchema = z.object({
  provider: AiProviderSchema.default('gemini'),
  modelTier: AiModelTierSchema.default('fast'),
  apiKey: z.string().optional().default(''),
});

export const TestAiKeySchema = z.object({
  provider: AiProviderSchema.optional(),
  modelTier: AiModelTierSchema.optional(),
  apiKey: z.string().optional().default(''),
});

export const GeneratePlanSchema = z.object({
  mealCount: z.coerce.number().int().min(1).max(14).default(4),
  planPreferences: z.string().max(2000).optional().default(''),
  reusedRecipeNames: z.array(z.string()).optional().default([]),
  selectedTags: z.array(z.string()).optional().default([]),
  lockedIndices: z.array(z.coerce.number().int().min(0)).optional().default([]),
  pantryIngredients: z.array(z.string()).optional().default([]),
});

export const RerollRecipeSchema = z.object({
  targetIndex: z.coerce.number().int().min(0).default(0),
  existingRecipes: z.array(RecipeSchema).optional().default([]),
  planPreferences: z.string().max(2000).optional().default(''),
  selectedTags: z.array(z.string()).optional().default([]),
  pantryIngredients: z.array(z.string()).optional().default([]),
});

export const ApprovePlanSchema = z.object({
  approvedMealsWithDates: z
    .array(
      z.object({
        name: z.string().min(1),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      })
    )
    .min(1, 'Please approve at least one recipe.'),
});

export const DeleteAccountSchema = z.object({
  confirm: z.literal('DELETE', {
    errorMap: () => ({ message: 'Account deletion requires typing DELETE to confirm.' }),
  }),
  deleteDriveDocs: z.boolean().optional().default(false),
});
