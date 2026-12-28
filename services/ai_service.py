"""
Unified Multi-Provider BYOK AI Service (Google Gemini, OpenAI, Anthropic).

Implements the MHDV standard server-side AI adapter contract (02-CORE-FEATURES-UX.md §4.4):
  - Single provider-agnostic interface for meal plan generation, recipe reroll,
    recipe import interpretation, and live API key testing
  - Server-side `fast` / `quality` model tier mapping
  - Exponential backoff on transient 5xx / network errors + model cascade fallback
  - Clean JSON markdown-fence stripping and structured schema guidance
  - Friendly, provider-specific error messages for invalid keys, billing, or quota limits
"""

import json
import logging
import random
import re
import time
from typing import Any, Dict, List, Optional

import requests

from config import Config
from core.exceptions import AppError, GeminiError, GeminiQuotaError
from services.gemini_service import (
    RECIPE_ITEM_SCHEMA,
    build_pantry_directive_text,
    build_tag_directives_text,
)

logger = logging.getLogger(__name__)

PROVIDER_DISPLAY_NAMES = {
    "gemini": "Google Gemini",
    "openai": "OpenAI",
    "anthropic": "Anthropic",
}

ANTHROPIC_API_VERSION = "2023-06-01"

RECIPE_JSON_STRUCTURE_HINT = (
    "Return ONLY valid raw JSON (no markdown code fences, no commentary) matching this structure:\n"
    '{"name": "string", "description": "string", "prepTime": "15 mins", "cookTime": "30 mins", '
    '"ingredients": [{"name": "string", "amount": 1.5, "unit": "lbs"}], '
    '"instructions": ["step 1", "step 2"]}'
)

MEAL_PLAN_JSON_STRUCTURE_HINT = (
    "Return ONLY valid raw JSON (no markdown code fences, no commentary) matching this structure:\n"
    '{"recipes": [{"name": "string", "description": "string", "prepTime": "15 mins", "cookTime": "30 mins", '
    '"ingredients": [{"name": "string", "amount": 1.5, "unit": "lbs"}], '
    '"instructions": ["step 1", "step 2"]}]}'
)


def get_models_for_provider(provider: str, model_tier: str = "fast") -> List[str]:
    """Maps (provider, model_tier) to an ordered list of stable model IDs."""
    tier = "quality" if model_tier == "quality" else "fast"
    if provider == "gemini":
        if tier == "quality":
            return list(Config.GEMINI_QUALITY_MODELS)
        return list(Config.GEMINI_FALLBACK_MODELS)
    if provider == "openai":
        if tier == "quality":
            return [Config.OPENAI_QUALITY_MODEL, Config.OPENAI_FAST_MODEL]
        return [Config.OPENAI_FAST_MODEL]
    if provider == "anthropic":
        if tier == "quality":
            return [Config.ANTHROPIC_QUALITY_MODEL, Config.ANTHROPIC_FAST_MODEL]
        return [Config.ANTHROPIC_FAST_MODEL]
    raise AppError(f"Unsupported AI provider '{provider}'.", status_code=400)


def parse_json_from_model_output(raw_text: str) -> Dict[str, Any]:
    """
    Strips markdown code fences and extraneous wrapper text from model output,
    returning the parsed JSON object or raising GeminiError.
    """
    if not isinstance(raw_text, str) or not raw_text.strip():
        raise GeminiError("AI provider returned an empty response.")

    cleaned = raw_text.strip()
    # Strip ```json ... ``` or ``` ... ``` fences
    fence_match = re.match(r"^```(?:json)?\s*\n?(.*?)\n?\s*```$", cleaned, flags=re.DOTALL | re.IGNORECASE)
    if fence_match:
        cleaned = fence_match.group(1).strip()

    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    # Fallback: extract outermost JSON object {...}
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end > start:
        try:
            parsed = json.loads(cleaned[start : end + 1])
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            pass

    raise GeminiError(f"Failed to parse JSON response from AI model. Preview: {cleaned[:200]}")


def _raise_for_provider_error(
    provider: str,
    status: int,
    response_text: str,
    key_type: str,
) -> None:
    """Translates non-retryable HTTP errors into clear, actionable user-facing errors."""
    label = PROVIDER_DISPLAY_NAMES.get(provider, provider)
    if status in (401, 403):
        if key_type == "shared":
            raise GeminiError(
                f"The shared starter {label} API key is currently unavailable (Status {status}). "
                "Please add your own API key in Profile & Settings.",
                status_code=502,
            )
        raise AppError(
            f"Your {label} API key was rejected (invalid, expired, or unauthorized). "
            "Please double-check your key in Profile & Settings.",
            status_code=400,
        )
    if status == 402:
        raise AppError(
            f"Your {label} account reported insufficient credits or inactive billing. "
            "Please check your provider billing settings.",
            status_code=402,
        )
    if status == 429:
        if key_type == "shared":
            raise GeminiQuotaError(
                "The shared starter API quota is temporarily full. Please wait a moment, "
                "or add your own personal API key (Google Gemini, OpenAI, or Anthropic) in Profile & Settings."
            )
        raise GeminiQuotaError(
            f"Your personal {label} API rate limit or quota has been reached. "
            "Please check your provider usage limits or try again shortly."
        )
    raise GeminiError(f"{label} API error (Status {status}): {response_text[:250]}", status_code=502)


def _call_gemini_once(
    model_name: str,
    prompt: str,
    api_key: str,
    response_schema: Optional[Dict[str, Any]] = None,
    system_instruction: Optional[str] = None,
    max_output_tokens: Optional[int] = None,
) -> requests.Response:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent"
    gen_config: Dict[str, Any] = {"responseMimeType": "application/json"}
    if response_schema:
        gen_config["responseSchema"] = response_schema
    if max_output_tokens:
        gen_config["maxOutputTokens"] = max_output_tokens

    payload: Dict[str, Any] = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": gen_config,
    }
    if system_instruction:
        payload["systemInstruction"] = {"parts": [{"text": system_instruction}]}

    return requests.post(
        url,
        headers={
            "Content-Type": "application/json",
            "x-goog-api-key": api_key,
        },
        json=payload,
        timeout=60,
    )


def _extract_gemini_text(json_resp: Dict[str, Any]) -> str:
    candidates = json_resp.get("candidates", [])
    if not candidates or not candidates[0].get("content", {}).get("parts", []):
        raise GeminiError("Google Gemini returned an empty candidate response.")
    return candidates[0]["content"]["parts"][0].get("text", "")


def _call_openai_once(
    model_name: str,
    prompt: str,
    api_key: str,
    system_instruction: Optional[str] = None,
    max_output_tokens: Optional[int] = None,
) -> requests.Response:
    url = "https://api.openai.com/v1/chat/completions"
    messages = []
    sys_text = system_instruction or "You are a helpful culinary assistant. Respond with strict valid JSON only."
    messages.append({"role": "system", "content": sys_text})
    messages.append({"role": "user", "content": prompt})

    payload: Dict[str, Any] = {
        "model": model_name,
        "messages": messages,
        "response_format": {"type": "json_object"},
    }
    if max_output_tokens:
        payload["max_tokens"] = max_output_tokens

    return requests.post(
        url,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        json=payload,
        timeout=60,
    )


def _extract_openai_text(json_resp: Dict[str, Any]) -> str:
    choices = json_resp.get("choices", [])
    if not choices:
        raise GeminiError("OpenAI returned an empty choices array.")
    return choices[0].get("message", {}).get("content", "") or ""


def _call_anthropic_once(
    model_name: str,
    prompt: str,
    api_key: str,
    system_instruction: Optional[str] = None,
    max_output_tokens: Optional[int] = None,
) -> requests.Response:
    url = "https://api.anthropic.com/v1/messages"
    payload: Dict[str, Any] = {
        "model": model_name,
        "max_tokens": max_output_tokens or 4096,
        "messages": [{"role": "user", "content": prompt}],
    }
    if system_instruction:
        payload["system"] = system_instruction

    return requests.post(
        url,
        headers={
            "Content-Type": "application/json",
            "x-api-key": api_key,
            "anthropic-version": ANTHROPIC_API_VERSION,
        },
        json=payload,
        timeout=60,
    )


def _extract_anthropic_text(json_resp: Dict[str, Any]) -> str:
    content = json_resp.get("content", [])
    if not content:
        raise GeminiError("Anthropic returned an empty content list.")
    parts = [block.get("text", "") for block in content if isinstance(block, dict) and block.get("type") == "text"]
    return "\n".join(parts).strip()


def generate_structured_json(
    prompt: str,
    *,
    provider: str = "gemini",
    model_tier: str = "fast",
    api_key: str = "",
    key_type: str = "shared",
    response_schema: Optional[Dict[str, Any]] = None,
    system_instruction: Optional[str] = None,
    max_output_tokens: Optional[int] = None,
) -> Dict[str, Any]:
    """
    Executes a structured JSON generation call against Google Gemini, OpenAI, or Anthropic
    with automatic model cascade and exponential backoff on transient errors.
    """
    if not api_key:
        raise AppError(
            "No AI API key is configured. Please supply a Google Gemini, OpenAI, or Anthropic key in Profile & Settings.",
            status_code=400,
        )

    models_to_try = get_models_for_provider(provider, model_tier)
    label = PROVIDER_DISPLAY_NAMES.get(provider, provider)
    last_error: Optional[Exception] = None

    for m_idx, model_name in enumerate(models_to_try):
        delay = Config.GEMINI_INITIAL_RETRY_DELAY
        for attempt in range(1, Config.GEMINI_MAX_RETRIES + 1):
            try:
                if provider == "gemini":
                    resp = _call_gemini_once(
                        model_name, prompt, api_key,
                        response_schema=response_schema,
                        system_instruction=system_instruction,
                        max_output_tokens=max_output_tokens,
                    )
                elif provider == "openai":
                    resp = _call_openai_once(
                        model_name, prompt, api_key,
                        system_instruction=system_instruction,
                        max_output_tokens=max_output_tokens,
                    )
                elif provider == "anthropic":
                    resp = _call_anthropic_once(
                        model_name, prompt, api_key,
                        system_instruction=system_instruction,
                        max_output_tokens=max_output_tokens,
                    )
                else:
                    raise AppError(f"Unsupported AI provider '{provider}'.", status_code=400)

                status = resp.status_code
                response_text = resp.text

                if status == 200:
                    json_resp = resp.json()
                    if provider == "gemini":
                        raw_text = _extract_gemini_text(json_resp)
                    elif provider == "openai":
                        raw_text = _extract_openai_text(json_resp)
                    else:
                        raw_text = _extract_anthropic_text(json_resp)

                    parsed = parse_json_from_model_output(raw_text)
                    return {
                        "provider": provider,
                        "modelUsed": model_name,
                        "text": raw_text,
                        "data": parsed,
                    }

                if status == 404:
                    logger.warning(f"{label} model {model_name} returned 404; trying next fallback model.")
                    last_error = GeminiError(f"{label} model {model_name} not found (404).")
                    break

                if status in (500, 502, 503, 504):
                    logger.warning(
                        f"{label} transient error {status} for {model_name} (attempt {attempt}/{Config.GEMINI_MAX_RETRIES})"
                    )
                    last_error = GeminiError(f"{label} transient error (Status {status})", status_code=502)
                    if attempt < Config.GEMINI_MAX_RETRIES:
                        time.sleep(delay + random.uniform(0, 0.3))
                        delay *= 2
                        continue
                    break

                _raise_for_provider_error(provider, status, response_text, key_type)

            except (AppError, GeminiQuotaError) as non_retryable:
                if not isinstance(non_retryable, GeminiError) or isinstance(non_retryable, GeminiQuotaError):
                    raise
                last_error = non_retryable
                if attempt < Config.GEMINI_MAX_RETRIES:
                    time.sleep(delay)
                    delay *= 2
            except requests.RequestException as req_err:
                logger.warning(f"Network error calling {label}: {req_err}")
                last_error = GeminiError(f"Network error connecting to {label}.", status_code=502)
                if attempt < Config.GEMINI_MAX_RETRIES:
                    time.sleep(delay)
                    delay *= 2

        if m_idx < len(models_to_try) - 1:
            logger.info(f"Falling back from {model_name} to {models_to_try[m_idx + 1]} ({label}).")

    raise last_error or GeminiError(f"Failed to generate response from {label} after retries.")


def test_api_key(
    provider: str,
    api_key: str,
    model_tier: str = "fast",
) -> Dict[str, Any]:
    """Performs a lightweight live probe verifying that an API key works for the selected provider."""
    cleaned_key = (api_key or "").strip()
    if not cleaned_key:
        raise AppError("API key is required to test connection.", status_code=400)

    result = generate_structured_json(
        'Respond with this exact JSON object: {"ok": true}',
        provider=provider,
        model_tier=model_tier,
        api_key=cleaned_key,
        key_type="personal",
        system_instruction='Return only valid raw JSON: {"ok": true}',
        max_output_tokens=32,
    )
    return {
        "valid": True,
        "provider": provider,
        "modelUsed": result["modelUsed"],
    }


test_api_key.__test__ = False


def _build_cuisine_constraint_text(preferences: Dict[str, Any]) -> str:
    cuisine_prefs = preferences.get("cuisinePreferences", {}) or {}
    preferred = [k for k, v in cuisine_prefs.items() if v == "prefer"]
    avoided = [k for k, v in cuisine_prefs.items() if v == "avoid"]
    text = ""
    if preferred:
        text += f"- Preferred Cuisines: Prioritize and feature dinner recipes inspired by the following cuisines: {', '.join(preferred)}.\n"
    if avoided:
        text += f"- Avoided Cuisines: Strictly DO NOT generate any recipes, flavor profiles, or dishes associated with the following cuisines: {', '.join(avoided)}.\n"
    return text


def generate_meal_plan_unified(
    *,
    remaining_count: int,
    preferences: Dict[str, Any],
    plan_preferences: str = "",
    selected_tags: Optional[List[str]] = None,
    avoid_names: Optional[List[str]] = None,
    pantry_ingredients: Optional[List[str]] = None,
    provider: str = "gemini",
    model_tier: str = "fast",
    api_key: str = "",
    key_type: str = "shared",
) -> List[Dict[str, Any]]:
    """Provider-agnostic meal plan generation (Gemini, OpenAI, Anthropic)."""
    diners_count = preferences.get("dinersCount", 4)
    allergies = preferences.get("allergies", "None specified")
    dietary_prefs = preferences.get("dietaryPreferences", "None specified")
    cuisine_constraint_text = _build_cuisine_constraint_text(preferences)

    avoid_text = ""
    if avoid_names:
        avoid_text = (
            f"- Avoid Duplicating Planned Meals: The user has already selected/locked the following dishes: "
            f"[{', '.join(avoid_names)}]. Do NOT generate duplicates or dishes with identical primary flavor profiles.\n"
        )

    tag_directives_text = build_tag_directives_text(selected_tags)
    pantry_directive_text = build_pantry_directive_text(
        pantry_ingredients,
        target_count=min(remaining_count, 2 if len(pantry_ingredients or []) > 1 else 1),
    )
    plan_pref_text = f"- Specific Preferences / Requests for this meal plan: {plan_preferences}\n\n" if plan_preferences else "\n\n"

    prompt = (
        f"You are an acclaimed executive chef and home meal-planning specialist. "
        f"You have been professionally trained as a nutritionist and seek to provide high quality meals that contain depth of flavor in each meal. "
        f"Create a delicious dinner meal plan consisting of exactly {remaining_count} distinct dinner recipes. "
        f"All ingredient quantities must be precisely scaled to serve exactly {diners_count} diners.\n\n"
        "=== CULINARY EXCELLENCE GUIDELINES ===\n"
        "1. COMPLETE, NUTRITIONALLY BALANCED MEALS: Each recipe must represent a satisfying, complete dinner "
        "(incorporating a main protein/centerpiece, vibrant vegetables, and complementary starches or sides).\n"
        "2. FLAVOR & TECHNIQUE: Emphasize chef-grade flavor building—seasoning in stages, aromatic bases, proper searing/caramelization, and balancing acids or fresh herbs.\n"
        "3. VARIED WEEKLY MENU: Ensure diversity in primary proteins, cooking methods, and flavor profiles.\n"
        "4. ACTIONABLE, RELIABLE INSTRUCTIONS: Include pan types, heat levels, sensory doneness cues, and approximate cook times per step.\n"
        "5. CLEAN GROCERY INGREDIENTS: Keep 'name' clean as a standard grocery item (e.g., 'yellow onion', 'chicken thighs') and put prep in instructions.\n\n"
        "=== CRITICAL CONSTRAINTS (STRICT ADHERENCE REQUIRED) ===\n"
        f"- ALLERGIES & ABSOLUTE EXCLUSIONS (Zero Tolerance): {allergies}. Never include these or their hidden derivatives.\n"
        f"- Dietary & Household Preferences: {dietary_prefs}\n"
        f"{cuisine_constraint_text}"
        f"{pantry_directive_text}"
        f"{avoid_text}"
        f"{tag_directives_text}"
        f"{plan_pref_text}"
        f"{MEAL_PLAN_JSON_STRUCTURE_HINT}"
    )

    response_schema = {
        "type": "OBJECT",
        "properties": {
            "recipes": {
                "type": "ARRAY",
                "description": f"A list of {remaining_count} dinner recipes satisfying all constraints",
                "items": RECIPE_ITEM_SCHEMA,
            }
        },
        "required": ["recipes"],
    }

    result = generate_structured_json(
        prompt,
        provider=provider,
        model_tier=model_tier,
        api_key=api_key,
        key_type=key_type,
        response_schema=response_schema,
        system_instruction="You are an executive chef and nutritionist. Output strict valid JSON only.",
    )
    recipes = result["data"].get("recipes", [])
    if not isinstance(recipes, list) or not recipes:
        raise GeminiError("AI provider returned an empty recipes list.")
    return recipes


def reroll_single_recipe_unified(
    *,
    target_index: int,
    existing_recipes: List[Dict[str, Any]],
    preferences: Dict[str, Any],
    plan_preferences: str = "",
    selected_tags: Optional[List[str]] = None,
    pantry_ingredients: Optional[List[str]] = None,
    provider: str = "gemini",
    model_tier: str = "fast",
    api_key: str = "",
    key_type: str = "shared",
) -> Dict[str, Any]:
    """Provider-agnostic single recipe reroll."""
    diners_count = preferences.get("dinersCount", 4)
    allergies = preferences.get("allergies", "None specified")
    dietary_prefs = preferences.get("dietaryPreferences", "None specified")
    cuisine_constraint_text = _build_cuisine_constraint_text(preferences)

    existing_names = [
        r.get("name") for idx, r in enumerate(existing_recipes)
        if r and r.get("name") and idx != target_index
    ]
    if target_index < len(existing_recipes) and existing_recipes[target_index].get("name"):
        existing_names.append(existing_recipes[target_index]["name"])

    avoid_text = (
        f"- Avoid Duplicating Planned Meals: The user already has or wants to replace: [{', '.join(existing_names)}]. "
        "Do NOT generate duplicates or dishes with identical primary flavor profiles.\n"
        if existing_names
        else ""
    )
    tag_directives_text = build_tag_directives_text(selected_tags)
    pantry_directive_text = (
        f"- CRITICAL: Prioritize incorporating the following on-hand ingredients: [{', '.join(pantry_ingredients)}].\n"
        if pantry_ingredients
        else ""
    )
    plan_pref_text = f"- Specific Preferences / Requests for this meal plan: {plan_preferences}\n\n" if plan_preferences else "\n\n"

    prompt = (
        f"You are an acclaimed executive chef and home meal-planning specialist. "
        f"Create 1 delicious replacement dinner recipe precisely scaled to serve exactly {diners_count} diners.\n\n"
        "=== CRITICAL CONSTRAINTS (STRICT ADHERENCE REQUIRED) ===\n"
        f"- ALLERGIES & ABSOLUTE EXCLUSIONS (Zero Tolerance): {allergies}.\n"
        f"- Dietary & Household Preferences: {dietary_prefs}\n"
        f"{cuisine_constraint_text}"
        f"{pantry_directive_text}"
        f"{avoid_text}"
        f"{tag_directives_text}"
        f"{plan_pref_text}"
        f"{RECIPE_JSON_STRUCTURE_HINT}"
    )

    result = generate_structured_json(
        prompt,
        provider=provider,
        model_tier=model_tier,
        api_key=api_key,
        key_type=key_type,
        response_schema=RECIPE_ITEM_SCHEMA,
        system_instruction="You are an executive chef and nutritionist. Output strict valid JSON only.",
    )
    recipe = result["data"]
    if not isinstance(recipe, dict) or not recipe.get("name"):
        raise GeminiError("AI provider returned an invalid replacement recipe.")
    return recipe


def interpret_imported_recipe_unified(
    *,
    title: str,
    raw_text: str,
    provider: str = "gemini",
    model_tier: str = "fast",
    api_key: str = "",
    key_type: str = "shared",
) -> Dict[str, Any]:
    """Provider-agnostic unstructured recipe text importer."""
    if not raw_text or not raw_text.strip():
        raise AppError("Recipe text cannot be empty.", status_code=400)

    title_clean = title.strip() if title else ""
    title_directive = (
        f"USER TITLE OVERRIDE (prioritize this exact dish name if appropriate): {title_clean}\n"
        if title_clean
        else ""
    )

    prompt = (
        "You are an expert culinary assistant and recipe editor. "
        "Convert the following raw recipe notes, pasted website text, or cookbook excerpt into a standardized recipe JSON object.\n\n"
        f"{title_directive}"
        f"RAW RECIPE CONTENT:\n\"\"\"\n{raw_text.strip()}\n\"\"\"\n\n"
        "Normalize ingredient amounts to numbers (convert fractions to decimals) and provide clear ordered instructions.\n"
        f"{RECIPE_JSON_STRUCTURE_HINT}"
    )

    result = generate_structured_json(
        prompt,
        provider=provider,
        model_tier=model_tier,
        api_key=api_key,
        key_type=key_type,
        response_schema=RECIPE_ITEM_SCHEMA,
        system_instruction="You are an expert recipe editor. Output strict valid JSON only.",
    )
    recipe = result["data"]
    if not isinstance(recipe, dict) or not recipe.get("name"):
        raise GeminiError("AI provider returned an invalid or incomplete recipe structure.")

    recipe.setdefault("description", f"Delicious homemade {recipe['name']}.")
    recipe.setdefault("prepTime", "15 mins")
    recipe.setdefault("cookTime", "25 mins")
    if not isinstance(recipe.get("ingredients"), list):
        recipe["ingredients"] = []
    if not isinstance(recipe.get("instructions"), list):
        recipe["instructions"] = []
    return recipe
