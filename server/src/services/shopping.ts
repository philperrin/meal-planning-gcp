import type { ConsolidatedShoppingItem, Recipe } from '@meal-planner/shared';

const RE_PANTRY_SAUCES =
  /broth|stock|bouillon|olive oil|vegetable oil|sesame oil|canola oil|cooking spray|vinegar|soy sauce|tamari|worcestershire|fish sauce|hot sauce|sriracha|salsa|tomato sauce|tomato paste|marinara|canned|beans|diced tomato|crushed tomato|coconut milk|peanut butter|honey|maple syrup|mayo|mustard|ketchup|dressing/i;

const RE_SPICES_BAKING =
  /powder|seasoning|\brub\b|extract|sugar|flour|cornstarch|baking|cocoa|yeast|cinnamon|nutmeg|paprika|cumin|turmeric|coriander|curry powder|cardamom|cayenne|allspice|vanilla|chocolate chip|red pepper flake|chili flake/i;

const RE_SALT_PEPPER =
  /\bsalt\b|\bpepper\b|\bpeppercorn\b|\bpeppercorns\b|\bkosher salt\b|\bsea salt\b|\bblack pepper\b/i;

const RE_PEPPER_VEGGIES =
  /bell pepper|chili pepper|jalapeno|poblano|serrano|sweet pepper|banana pepper/i;

const RE_MEAT_SEAFOOD =
  /chicken|beef|steak|pork|turkey|duck|lamb|veal|bacon|pancetta|prosciutto|sausage|chorizo|\bham\b|ribeye|sirloin|ground beef|ground turkey|ground pork|salmon|\btuna\b|shrimp|prawn|fish|\bcod\b|tilapia|halibut|mahi|trout|crab|lobster|scallop|clam|mussel|calamari|squid|anchov|meat/i;

const RE_DAIRY =
  /milk|butter|cheese|cheddar|mozzarella|parmesan|parmigiano|ricotta|feta|gouda|swiss|provolone|brie|pecorino|yogurt|cream|sour cream|half and half|half & half|egg|eggs|egg white|egg yolk|tofu|tempeh|ghee|margarine|cream cheese|cottage cheese|mascarpone|queso/i;

const RE_PRODUCE =
  /garlic|onion|shallot|leek|scallion|ginger|tomato|potato|potatoes|sweet potato|lettuce|spinach|kale|arugula|cabbage|bok choy|chard|celery|carrot|bell pepper|jalapeno|chili|poblano|serrano|avocado|cucumber|zucchini|squash|broccoli|cauliflower|asparagus|mushroom|green bean|\bpea\b|\bpeas\b|snap pea|snow pea|eggplant|\bcorn\b|radish|beet|lemon|lime|orange|apple|banana|berry|berries|strawberry|blueberry|raspberry|blackberry|mango|pineapple|grape|peach|pear|melon|watermelon|cilantro|parsley|basil|rosemary|thyme|mint|dill|\bsage\b|tarragon|lemongrass|sprout|herb/i;

const RE_GRAINS_PANTRY =
  /pasta|spaghetti|penne|noodle|rice|quinoa|oat|bread|tortilla|pita|cracker|panko|breadcrumb|chip|olive|caper|\bnut\b|\bnuts\b|almond|walnut|peanut|cashew|pecan|pine nut|seed|sunflower|sesame/i;

export function categorizeIngredient(rawName: string): string {
  const name = (rawName || '').toLowerCase().trim();
  if (!name) return '🥫 Pantry & Canned';

  if (RE_PANTRY_SAUCES.test(name)) return '🥫 Pantry & Canned';
  if (RE_SPICES_BAKING.test(name)) return '🧂 Spices & Baking';
  if (RE_SALT_PEPPER.test(name) && !RE_PEPPER_VEGGIES.test(name)) return '🧂 Spices & Baking';
  if (RE_MEAT_SEAFOOD.test(name)) return '🥩 Meat & Seafood';
  if (RE_DAIRY.test(name)) return '🧀 Dairy & Refrigerated';
  if (RE_PRODUCE.test(name)) return '🥬 Produce';
  if (RE_GRAINS_PANTRY.test(name)) return '🥫 Pantry & Canned';
  return '🥫 Pantry & Canned';
}

export function consolidateShoppingList(recipes: Recipe[]): ConsolidatedShoppingItem[] {
  const rawList = new Map<string, Array<{ amount: number; unit: string }>>();

  for (const recipe of recipes) {
    if (!recipe || !Array.isArray(recipe.ingredients)) continue;
    for (const ing of recipe.ingredients) {
      const name = (ing.name || '').toLowerCase().trim();
      if (!name) continue;
      const amount = Number.isFinite(Number(ing.amount)) ? Number(ing.amount) : 0;
      const unit = (ing.unit || '').toLowerCase().trim();
      const bucket = rawList.get(name) ?? [];
      bucket.push({ amount, unit });
      rawList.set(name, bucket);
    }
  }

  const consolidated: ConsolidatedShoppingItem[] = [];
  for (const [name, items] of rawList.entries()) {
    const merged: Array<{ amount: number; unit: string }> = [];
    for (const item of items) {
      const existing = merged.find((m) => m.unit === item.unit);
      if (existing) {
        existing.amount = Math.round((existing.amount + item.amount) * 100) / 100;
      } else {
        merged.push({ amount: Math.round(item.amount * 100) / 100, unit: item.unit });
      }
    }
    consolidated.push({
      name,
      category: categorizeIngredient(name),
      amounts: merged,
    });
  }

  consolidated.sort((a, b) => a.name.localeCompare(b.name));
  return consolidated;
}
