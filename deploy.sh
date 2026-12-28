#!/usr/bin/env bash
# ==============================================================================
# Cloud Run Automated Deployment Script (Bash — MHDV Tier B Compliant)
# Target Project: meal-planning-app-507921 | Region: us-central1
#
# Standards enforced (03-STANDARD-GCP-STACK.md & 04-DEVELOPMENT-LIFECYCLE.md):
#   1. Pre-deploy local pytest verification gate
#   2. Artifact Registry image tag (us-central1-docker.pkg.dev — no deprecated gcr.io)
#   3. Google Cloud Secret Manager mounting (--set-secrets — zero secrets in --set-env-vars)
#   4. Dedicated least-privilege runtime service account (meal-planner-runtime)
#   5. Post-deploy /api/health live smoke test
# ==============================================================================

set -euo pipefail

PROJECT_ID="meal-planning-app-507921"
SERVICE_NAME="meal-planning-app"
REGION="us-central1"
ARTIFACT_REPO="meal-planning-app"
RUNTIME_SA="meal-planner-runtime@${PROJECT_ID}.iam.gserviceaccount.com"
APP_ORIGIN="https://mealplanner.milehighdataviz.com"

echo "=========================================================="
echo "Deploying Meal Planning Assistant to Google Cloud Run"
echo "Project: $PROJECT_ID | Service: $SERVICE_NAME | Region: $REGION"
echo "=========================================================="

# 1. Pre-deploy local quality gate
echo ""
echo "[1/6] Running local pytest quality gate..."
if [ -x ".venv/bin/python" ]; then
    .venv/bin/python -m pytest -v
else
    pytest -v
fi

# 2. Auto-increment application build version in config.py
CONFIG_FILE="config.py"
NEW_VERSION="latest"
if [ -f "$CONFIG_FILE" ]; then
    CURRENT_VERSION=$(grep -E '^\s*APP_VERSION\s*=' "$CONFIG_FILE" | head -n 1 | sed -E 's/.*["'\'']([0-9]{4}\.[0-9]+\.[0-9]+)["'\''].*/\1/')
    if [ -n "$CURRENT_VERSION" ]; then
        YEAR=$(echo "$CURRENT_VERSION" | cut -d. -f1)
        MINOR=$(echo "$CURRENT_VERSION" | cut -d. -f2)
        BUILD=$(echo "$CURRENT_VERSION" | cut -d. -f3)
        NEXT_BUILD=$(printf "%03d" $((10#$BUILD + 1)))
        NEW_VERSION="$YEAR.$MINOR.$NEXT_BUILD"
        echo ""
        echo "[2/6] Incremented APP_VERSION: $CURRENT_VERSION -> $NEW_VERSION"
        sed -i.bak -E "s/(APP_VERSION.*[\"'])$CURRENT_VERSION([\"'])/\1$NEW_VERSION\2/" "$CONFIG_FILE" && rm -f "$CONFIG_FILE.bak"
    fi
fi

# 3. Configure gcloud project
echo ""
echo "[3/6] Configuring gcloud project ($PROJECT_ID)..."
gcloud config set project "$PROJECT_ID"

# 4. Assemble strictly NON-SECRET environment variables (allowlist only)
ENV_VARS=(
    "APP_ENV=production"
    "GCP_PROJECT_ID=$PROJECT_ID"
    "PROJECT_ID=$PROJECT_ID"
    "APP_ORIGIN=$APP_ORIGIN"
    "GOOGLE_REDIRECT_URI=$APP_ORIGIN/auth/callback"
    "STORAGE_MODE=drive"
    "DATA_STORE=firestore"
    "FIRESTORE_USERS_COLLECTION=users"
    "PRIVACY_POLICY_URL=https://www.milehighdataviz.com/privacy"
    "TERMS_URL=https://www.milehighdataviz.com/terms"
    "APP_VERSION=$NEW_VERSION"
)

if [ -f ".env" ]; then
    while IFS='=' read -r key val || [ -n "$key" ]; do
        key=$(echo "$key" | tr -d '[:space:]')
        val=$(echo "$val" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')
        case "$key" in
            GOOGLE_CLIENT_ID|GA_MEASUREMENT_ID|GEMINI_PRIMARY_MODEL|OPENAI_FAST_MODEL|OPENAI_QUALITY_MODEL|ANTHROPIC_FAST_MODEL|ANTHROPIC_QUALITY_MODEL|GUEST_AI_RATE_LIMIT|STARTER_AI_RATE_LIMIT)
                if [ -n "$val" ]; then
                    ENV_VARS+=("$key=$val")
                fi
                ;;
        esac
    done < ".env"
fi

ENV_VARS_STRING=$(IFS=','; echo "${ENV_VARS[*]}")
SECRETS_STRING="GOOGLE_CLIENT_SECRET=google-oauth-client-secret:latest,SESSION_SECRET=session-secret:latest,ENCRYPTION_KEY=encryption-key:latest,GEMINI_API_KEY=gemini-starter-api-key:latest"

# 5. Build container image to Artifact Registry
IMAGE_TAG="${REGION}-docker.pkg.dev/${PROJECT_ID}/${ARTIFACT_REPO}/app:${NEW_VERSION}"
echo ""
echo "[4/6] Building container image ($IMAGE_TAG) with Cloud Build..."
gcloud builds submit --tag "$IMAGE_TAG" --project "$PROJECT_ID"

# 6. Deploy container to Cloud Run with Secret Manager & dedicated runtime SA
echo ""
echo "[5/6] Deploying container to Cloud Run..."
gcloud run deploy "$SERVICE_NAME" \
    --image "$IMAGE_TAG" \
    --project "$PROJECT_ID" \
    --region "$REGION" \
    --service-account "$RUNTIME_SA" \
    --allow-unauthenticated \
    --platform managed \
    --memory 512Mi \
    --timeout 300 \
    --set-env-vars "$ENV_VARS_STRING" \
    --set-secrets "$SECRETS_STRING"

# 7. Post-deploy /api/health smoke test
echo ""
echo "[6/6] Running post-deploy /api/health smoke test..."
SERVICE_URL=$(gcloud run services describe "$SERVICE_NAME" --platform managed --region "$REGION" --format 'value(status.url)')
HEALTH_JSON=$(curl -fsS "${SERVICE_URL}/api/health")
echo "$HEALTH_JSON" | grep -q '"status":"ok"' || echo "$HEALTH_JSON" | grep -q '"status": "ok"'

echo ""
echo "=========================================================="
echo "[SUCCESS] Deployment complete & verified! Version: $NEW_VERSION"
echo "[URL]     Service URL:    $SERVICE_URL"
echo "[DOMAIN]  Production URL: $APP_ORIGIN"
echo "=========================================================="
