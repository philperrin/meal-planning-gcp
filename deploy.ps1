# ==============================================================================
# Cloud Run Automated Deployment Script (PowerShell — MHDV Tier B Compliant)
# Target Project: meal-planning-app-507921 | Region: us-central1
#
# Standards enforced (03-STANDARD-GCP-STACK.md & 04-DEVELOPMENT-LIFECYCLE.md):
#   1. Pre-deploy local pytest verification gate
#   2. Artifact Registry image tag (us-central1-docker.pkg.dev — no deprecated gcr.io)
#   3. Google Cloud Secret Manager mounting (--set-secrets — zero secrets in --set-env-vars)
#   4. Dedicated least-privilege runtime service account (meal-planner-runtime)
#   5. Post-deploy /api/health live smoke test
# ==============================================================================

$ErrorActionPreference = "Stop"

$ProjectId = "meal-planning-app-507921"
$ServiceName = "meal-planning-app"
$Region = "us-central1"
$ArtifactRepo = "meal-planning-app"
$RuntimeSa = "meal-planner-runtime@$ProjectId.iam.gserviceaccount.com"
$AppOrigin = "https://mealplanner.milehighdataviz.com"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "Deploying Meal Planning Assistant to Google Cloud Run" -ForegroundColor Cyan
Write-Host "Project: $ProjectId | Service: $ServiceName | Region: $Region"
Write-Host "=========================================================="

# 1. Pre-deploy local quality gate (pytest)
Write-Host "`n[1/6] Running local pytest quality gate..." -ForegroundColor Yellow
$VenvPython = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"
if (Test-Path $VenvPython) {
    & $VenvPython -m pytest -v
} else {
    pytest -v
}
if ($LASTEXITCODE -ne 0) {
    throw "Pre-deploy pytest gate failed. Aborting deployment."
}

# 2. Auto-increment application build version in config.py
$ConfigFile = Join-Path $PSScriptRoot "config.py"
if (-not (Test-Path $ConfigFile)) {
    $ConfigFile = "config.py"
}

$NewVersion = "latest"
if (Test-Path $ConfigFile) {
    $ConfigContent = Get-Content $ConfigFile -Raw
    $VersionRegex = '(?m)^(\s*APP_VERSION\s*=\s*(?:os\.getenv\("APP_VERSION",\s*)?["''])(\d{4}\.\d+\.\d+)(["''].*)$'
    if ($ConfigContent -match $VersionRegex) {
        $OldVersion = $Matches[2]
        $parts = $OldVersion.Split('.')
        $Year = $parts[0]
        $Minor = $parts[1]
        $Build = [int]$parts[2]
        $NextBuildStr = "{0:D3}" -f ($Build + 1)
        $NewVersion = "$Year.$Minor.$NextBuildStr"

        Write-Host "`n[2/6] Incremented APP_VERSION: $OldVersion -> $NewVersion" -ForegroundColor Cyan
        $Replacement = '${1}' + $NewVersion + '${3}'
        $ConfigContent = [regex]::Replace($ConfigContent, $VersionRegex, $Replacement)
        [System.IO.File]::WriteAllText((Resolve-Path $ConfigFile).Path, $ConfigContent, [System.Text.Encoding]::UTF8)
    } else {
        Write-Warning "Could not find APP_VERSION in $ConfigFile to increment."
    }
}

# 3. Configure gcloud project
Write-Host "`n[3/6] Configuring gcloud project ($ProjectId)..." -ForegroundColor Yellow
gcloud config set project $ProjectId

# 4. Assemble strictly NON-SECRET environment variables (allowlist only)
$NonSecretAllowlist = @(
    "GOOGLE_CLIENT_ID",
    "GA_MEASUREMENT_ID",
    "GEMINI_PRIMARY_MODEL",
    "OPENAI_FAST_MODEL",
    "OPENAI_QUALITY_MODEL",
    "ANTHROPIC_FAST_MODEL",
    "ANTHROPIC_QUALITY_MODEL",
    "GUEST_AI_RATE_LIMIT",
    "STARTER_AI_RATE_LIMIT"
)

$EnvDict = [ordered]@{
    "APP_ENV"                    = "production"
    "GCP_PROJECT_ID"             = $ProjectId
    "PROJECT_ID"                 = $ProjectId
    "APP_ORIGIN"                 = $AppOrigin
    "GOOGLE_REDIRECT_URI"        = "$AppOrigin/auth/callback"
    "STORAGE_MODE"               = "drive"
    "DATA_STORE"                 = "firestore"
    "FIRESTORE_USERS_COLLECTION" = "users"
    "PRIVACY_POLICY_URL"         = "https://www.milehighdataviz.com/privacy"
    "TERMS_URL"                  = "https://www.milehighdataviz.com/terms"
    "APP_VERSION"                = $NewVersion
}

if (Test-Path ".env") {
    Get-Content ".env" | ForEach-Object {
        $line = $_.Trim()
        if ($line -and -not $line.StartsWith("#") -and $line.Contains("=")) {
            $parts = $line.Split("=", 2)
            $k = $parts[0].Trim()
            $v = $parts[1].Trim()
            if ($NonSecretAllowlist -contains $k -and $v) {
                $EnvDict[$k] = $v
            }
        }
    }
}

$EnvVarsString = ($EnvDict.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join ","
$SecretsString = "GOOGLE_CLIENT_SECRET=google-oauth-client-secret:latest,SESSION_SECRET=session-secret:latest,ENCRYPTION_KEY=encryption-key:latest,GEMINI_API_KEY=gemini-starter-api-key:latest"

# 5. Build and push container image to Artifact Registry
$ImageTag = "$Region-docker.pkg.dev/$ProjectId/$ArtifactRepo/app:$NewVersion"
Write-Host "`n[4/6] Building container image ($ImageTag) with Cloud Build..." -ForegroundColor Yellow
gcloud builds submit --tag $ImageTag --project $ProjectId

# 6. Deploy container to Cloud Run with Secret Manager & dedicated runtime SA
Write-Host "`n[5/6] Deploying container to Cloud Run..." -ForegroundColor Yellow
gcloud run deploy $ServiceName `
    --image $ImageTag `
    --project $ProjectId `
    --region $Region `
    --service-account $RuntimeSa `
    --allow-unauthenticated `
    --platform managed `
    --memory 512Mi `
    --timeout 300 `
    --set-env-vars $EnvVarsString `
    --set-secrets $SecretsString

# 7. Post-deploy /api/health smoke test
Write-Host "`n[6/6] Running post-deploy /api/health smoke test..." -ForegroundColor Yellow
$ServiceUrl = gcloud run services describe $ServiceName --platform managed --region $Region --format 'value(status.url)'
$HealthUrl = "$ServiceUrl/api/health"
$HealthResp = Invoke-RestMethod -Uri $HealthUrl -Method Get -TimeoutSec 20
if ($HealthResp.status -ne "ok") {
    throw "Health check at $HealthUrl returned unexpected status: $($HealthResp | ConvertTo-Json -Compress)"
}

Write-Host ""
Write-Host "==========================================================" -ForegroundColor Green
Write-Host "[SUCCESS] Deployment complete & verified!" -ForegroundColor Green
Write-Host "[VERSION] Deployed version: $($HealthResp.version) (env=$($HealthResp.appEnv))" -ForegroundColor Green
Write-Host "[URL]     Service URL:      $ServiceUrl" -ForegroundColor Green
Write-Host "[DOMAIN]  Production URL:   $AppOrigin" -ForegroundColor Green
Write-Host "==========================================================" -ForegroundColor Green
