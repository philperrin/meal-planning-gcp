import { GoogleGenAI } from '@google/genai';
import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import type { AiModelTier, AiProvider, Recipe, UserPreferences } from '@meal-planner/shared';
import { config } from '../config.js';

export class HttpError extends Error {
  constructor(public message: string, public statusCode = 400) {
    super(message);
    this.name = 'HttpError';
  }
}

const PROVIDER_LABELS: Record<AiProvider, string> = {
  gemini: 'Google Gemini',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
};

const TAG_DIRECTIVES: Record<string, string> = {
  quick: '- Speed & Prep: Ensure all recipes require under 30 minutes of total active prep and cooking time combined.',
  one_pot: '- Minimal Cleanup: Prioritize single-pot, single-skillet, or sheet-pan meals requiring minimal cookware and easy cleanup.',
  kid_friendly: '- Family & Kids: Focus on mild, approachable, kid-approved flavor profiles with familiar textures.',
  slow_cooker: '- Hands-Off Cooking: Prioritize slow-cooker (Crock-Pot), multi-cooker, or Instant Pot recipes.',
  high_veggie: '- Fresh & Light: Emphasize vegetable-forward, nutrient-dense, lighter dinners with seasonal produce.',
  comfort: '- Comfort Food: Feature hearty, warm comfort food classics.',
};

const RECIPE_JSON_HINT =
  'Return ONLY valid raw JSON (no markdown fences, no commentary) matching:\n' +
  '{"name":"string","description":"string","prepTime":"15 mins","cookTime":"30 mins",' +
  '"ingredients":[{"name":"string","amount":1.5,"unit":"lbs"}],"instructions":["step 1","step 2"]}';

const MEAL_PLAN_JSON_HINT =
  'Return ONLY valid raw JSON (no markdown fences, no commentary) matching:\n' +
  '{"recipes":[{"name":"string","description":"string","prepTime":"15 mins","cookTime":"30 mins",' +
  '"ingredients":[{"name":"string","amount":1.5,"unit":"lbs"}],"instructions":["step 1","step 2"]}]}';

export function getModelsForProvider(provider: AiProvider, tier: AiModelTier = 'fast'): string[] {
  if (provider === 'gemini') {
    return tier === 'quality' ? [...config.geminiQualityModels] : [...config.geminiFastModels];
  }
  if (provider === 'openai') {
    return tier === 'quality' ? [config.openaiQualityModel, config.openaiFastModel] : [config.openaiFastModel];
  }
  return tier === 'quality' ? [config.anthropicQualityModel, config.anthropicFastModel] : [config.anthropicFastModel];
}

export function parseJsonFromModelOutput<T = Record<string, unknown>>(rawText: string): T {
  const cleaned = (rawText || '').trim();
  if (!cleaned) {
    throw new HttpError('AI provider returned an empty response.', 502);
  }

  const fenceMatch = cleaned.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?\s*```$/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : cleaned;

  try {
    return JSON.parse(candidate) as T;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1)) as T;
      } catch {
        // fall through
      }
    }
    throw new HttpError(`Failed to parse JSON response from AI model.`, 502);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getHttpStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as Record<string, unknown>;
  if (typeof e.status === 'number') return e.status;
  if (typeof e.statusCode === 'number') return e.statusCode;
  if (typeof e.code === 'number') return e.code;
  return undefined;
}

function mapProviderError(err: unknown, provider: AiProvider, keyType: 'personal' | 'shared'): HttpError {
  const status = getHttpStatus(err);
  const label = PROVIDER_LABELS[provider];
  if (status === 401 || status === 403) {
    return keyType === 'shared'
      ? new HttpError(`The shared starter ${label} key is unavailable. Please add your own key in Profile & Settings.`, 502)
      : new HttpError(`Your ${label} API key was rejected (invalid, expired, or unauthorized).`, 400);
  }
  if (status === 402) {
    return new HttpError(`Your ${label} account reported insufficient credits or inactive billing.`, 402);
  }
  if (status === 429) {
    return keyType === 'shared'
      ? new HttpError('The shared starter AI quota is temporarily full. Try again shortly or add your own API key in Profile & Settings.', 429)
      : new HttpError(`Your personal ${label} API rate limit or quota has been reached.`, 429);
  }
  const msg = err instanceof Error ? err.message : String(err);
  return new HttpError(`${label} API error: ${msg.slice(0, 220)}`, 502);
}

async function callProviderOnce(params: {
  provider: AiProvider;
  model: string;
  apiKey: string;
  systemInstruction: string;
  prompt: string;
  maxTokens?: number;
}): Promise<string> {
  if (params.provider === 'gemini') {
    const ai = new GoogleGenAI({ apiKey: params.apiKey });
    const response = await ai.models.generateContent({
      model: params.model,
      contents: params.prompt,
      config: {
        systemInstruction: params.systemInstruction,
        responseMimeType: 'application/json',
        ...(params.maxTokens ? { maxOutputTokens: params.maxTokens } : {}),
      },
    });
    return response.text || '';
  }

  if (params.provider === 'openai') {
    const client = new OpenAI({ apiKey: params.apiKey });
    const completion = await client.chat.completions.create({
      model: params.model,
      response_format: { type: 'json_object' },
      ...(params.maxTokens ? { max_tokens: params.maxTokens } : {}),
      messages: [
        { role: 'system', content: params.systemInstruction },
        { role: 'user', content: params.prompt },
      ],
    });
    return completion.choices[0]?.message?.content || '';
  }

  const client = new Anthropic({ apiKey: params.apiKey });
  const msg = await client.messages.create({
    model: params.model,
    max_tokens: params.maxTokens || 4096,
    system: params.systemInstruction,
    messages: [{ role: 'user', content: params.prompt }],
  });
  return msg.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n');
}

export async function generateStructuredJson<T = Record<string, unknown>>(params: {
  provider: AiProvider;
  modelTier: AiModelTier;
  apiKey: string;
  keyType: 'personal' | 'shared';
  systemInstruction: string;
  prompt: string;
  maxTokens?: number;
}): Promise<{ provider: AiProvider; modelUsed: string; data: T }> {
  if (!params.apiKey) {
    throw new HttpError('No AI API key configured. Please add a key in Profile & Settings.', 400);
  }

  const models = getModelsForProvider(params.provider, params.modelTier);
  let lastError: HttpError | null = null;

  for (const model of models) {
    let delayMs = 1200;
    for (let attempt = 1; attempt <= config.aiMaxRetries; attempt++) {
      try {
        const text = await callProviderOnce({
          provider: params.provider,
          model,
          apiKey: params.apiKey,
          systemInstruction: params.systemInstruction,
          prompt: params.prompt,
          maxTokens: params.maxTokens,
        });
        const data = parseJsonFromModelOutput<T>(text);
        return { provider: params.provider, modelUsed: model, data };
      } catch (err) {
        if (err instanceof HttpError && err.statusCode < 500) {
          throw err;
        }
        const status = getHttpStatus(err);
        if (status === 401 || status === 402 || status === 403 || status === 429) {
          throw mapProviderError(err, params.provider, params.keyType);
        }
        if (status === 404) {
          lastError = mapProviderError(err, params.provider, params.keyType);
          break; // try next fallback model immediately
        }
        lastError = err instanceof HttpError ? err : mapProviderError(err, params.provider, params.keyType);
        if (attempt < config.aiMaxRetries) {
          await sleep(delayMs);
          delayMs *= 2;
        }
      }
    }
  }

  throw lastError ?? new HttpError(`Failed to generate response from ${PROVIDER_LABELS[params.provider]}.`, 502);
}

export async function testAiApiKey(params: {
  provider: AiProvider;
  modelTier: AiModelTier;
  apiKey: string;
}): Promise<{ valid: true; provider: AiProvider; modelUsed: string }> {
  const result = await generateStructuredJson<{ ok?: boolean }>({
    provider: params.provider,
    modelTier: params.modelTier,
    apiKey: params.apiKey,
    keyType: 'personal',
    systemInstruction: 'Return only valid raw JSON: {"ok": true}',
    prompt: 'Respond with {"ok": true}',
    maxTokens: 32,
  });
  return { valid: true, provider: result.provider, modelUsed: result.modelUsed };
}

function buildCuisineText(prefs: UserPreferences): string {
  const entries = Object.entries(prefs.cuisinePreferences || {});
  const preferred = entries.filter(([, v]) => v === 'prefer').map(([k]) => k);
  const avoided = entries.filter(([, v]) => v === 'avoid').map(([k]) => k);
  let out = '';
  if (preferred.length) out += `- Preferred Cuisines: Prioritize ${preferred.join(', ')}.\n`;
  if (avoided.length) out += `- Avoided Cuisines: Strictly DO NOT generate ${avoided.join(', ')}.\n`;
  return out;
}

function buildTagText(tags: string[]): string {
  const lines = tags.map((t) => TAG_DIRECTIVES[t]).filter(Boolean);
  return lines.length ? `- Quick Presets:\n${lines.join('\n')}\n` : '';
}

function buildPantryText(pantry: string[], targetCount: number): string {
  const clean = pantry.map((s) => s.trim()).filter(Boolean);
  if (!clean.length) return '';
  const n = Math.max(1, Math.min(targetCount, clean.length));
  return `- CRITICAL: Prioritize incorporating these on-hand ingredients across the first ${n} meals: [${clean.join(', ')}].\n`;
}

export async function generateMealPlanAi(params: {
  remainingCount: number;
  preferences: UserPreferences;
  planPreferences: string;
  selectedTags: string[];
  avoidNames: string[];
  pantryIngredients: string[];
  provider: AiProvider;
  modelTier: AiModelTier;
  apiKey: string;
  keyType: 'personal' | 'shared';
}): Promise<Recipe[]> {
  const { remainingCount, preferences } = params;
  const avoidText = params.avoidNames.length
    ? `- Avoid Duplicating Planned Meals: Do NOT duplicate [${params.avoidNames.join(', ')}].\n`
    : '';
  const prompt =
    `Create a delicious dinner meal plan consisting of exactly ${remainingCount} distinct dinner recipes, ` +
    `precisely scaled to serve exactly ${preferences.dinersCount || 4} diners.\n\n` +
    `=== CULINARY EXCELLENCE ===\n` +
    `1. Complete, balanced dinners with main protein/centerpiece, vegetables, and sides.\n` +
    `2. Chef-grade flavor building, varied proteins, and clear actionable steps with pan/heat/doneness cues.\n` +
    `3. Clean standard grocery ingredient names (put prep like diced/minced in instructions).\n\n` +
    `=== CRITICAL CONSTRAINTS ===\n` +
    `- ALLERGIES & EXCLUSIONS (Zero Tolerance): ${preferences.allergies || 'None specified'}\n` +
    `- Dietary & Household Preferences: ${preferences.dietaryPreferences || 'None specified'}\n` +
    buildCuisineText(preferences) +
    buildPantryText(params.pantryIngredients, Math.min(remainingCount, params.pantryIngredients.length > 1 ? 2 : 1)) +
    avoidText +
    buildTagText(params.selectedTags) +
    (params.planPreferences ? `- Specific Requests for this plan: ${params.planPreferences}\n` : '') +
    `\n${MEAL_PLAN_JSON_HINT}`;

  const res = await generateStructuredJson<{ recipes?: Recipe[] }>({
    provider: params.provider,
    modelTier: params.modelTier,
    apiKey: params.apiKey,
    keyType: params.keyType,
    systemInstruction: 'You are an acclaimed executive chef and nutritionist. Output strict valid JSON only.',
    prompt,
  });

  if (!Array.isArray(res.data.recipes) || res.data.recipes.length === 0) {
    throw new HttpError('AI provider returned an empty recipes list.', 502);
  }
  return res.data.recipes;
}

export async function rerollSingleRecipeAi(params: {
  targetIndex: number;
  existingRecipes: Recipe[];
  preferences: UserPreferences;
  planPreferences: string;
  selectedTags: string[];
  pantryIngredients: string[];
  provider: AiProvider;
  modelTier: AiModelTier;
  apiKey: string;
  keyType: 'personal' | 'shared';
}): Promise<Recipe> {
  const avoidNames = params.existingRecipes.map((r) => r.name).filter(Boolean);
  const prompt =
    `Create 1 delicious replacement dinner recipe scaled for exactly ${params.preferences.dinersCount || 4} diners.\n\n` +
    `=== CRITICAL CONSTRAINTS ===\n` +
    `- ALLERGIES & EXCLUSIONS (Zero Tolerance): ${params.preferences.allergies || 'None specified'}\n` +
    `- Dietary & Household Preferences: ${params.preferences.dietaryPreferences || 'None specified'}\n` +
    buildCuisineText(params.preferences) +
    (avoidNames.length ? `- Avoid duplicating: [${avoidNames.join(', ')}].\n` : '') +
    buildTagText(params.selectedTags) +
    (params.pantryIngredients.length ? `- Prioritize on-hand ingredients: [${params.pantryIngredients.join(', ')}].\n` : '') +
    (params.planPreferences ? `- Plan Notes: ${params.planPreferences}\n` : '') +
    `\n${RECIPE_JSON_HINT}`;

  const res = await generateStructuredJson<Recipe>({
    provider: params.provider,
    modelTier: params.modelTier,
    apiKey: params.apiKey,
    keyType: params.keyType,
    systemInstruction: 'You are an executive chef and nutritionist. Output strict valid JSON only.',
    prompt,
  });

  if (!res.data || !res.data.name) {
    throw new HttpError('AI provider returned an invalid replacement recipe.', 502);
  }
  return res.data;
}

export async function interpretImportedRecipeAi(params: {
  title: string;
  rawText: string;
  provider: AiProvider;
  modelTier: AiModelTier;
  apiKey: string;
  keyType: 'personal' | 'shared';
}): Promise<Recipe> {
  if (!params.rawText.trim()) {
    throw new HttpError('Recipe text cannot be empty.', 400);
  }
  const prompt =
    `Convert the following raw recipe text/notes into a standardized recipe JSON object.\n` +
    (params.title.trim() ? `USER TITLE OVERRIDE: ${params.title.trim()}\n` : '') +
    `RAW RECIPE:\n"""\n${params.rawText.trim()}\n"""\n\n` +
    `Normalize ingredient amounts to numbers (decimals for fractions) and provide clear ordered steps.\n${RECIPE_JSON_HINT}`;

  const res = await generateStructuredJson<Recipe>({
    provider: params.provider,
    modelTier: params.modelTier,
    apiKey: params.apiKey,
    keyType: params.keyType,
    systemInstruction: 'You are an expert culinary editor. Output strict valid JSON only.',
    prompt,
  });

  if (!res.data || !res.data.name) {
    throw new HttpError('AI provider returned an invalid recipe structure.', 502);
  }

  return {
    name: res.data.name,
    description: res.data.description || `Delicious homemade ${res.data.name}.`,
    prepTime: res.data.prepTime || '15 mins',
    cookTime: res.data.cookTime || '25 mins',
    ingredients: Array.isArray(res.data.ingredients) ? res.data.ingredients : [],
    instructions: Array.isArray(res.data.instructions) ? res.data.instructions : [],
    docUrl: '',
    docId: '',
    originalDiners: 4,
  };
}
