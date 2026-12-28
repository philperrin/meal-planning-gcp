# ==============================================================================
# One-Time GCP Infrastructure Bootstrap (MHDV Standard 03-STANDARD-GCP-STACK.md)
# Target Project: meal-planning-app-507921 (us-central1)
#
# Idempotently provisions:
#   1. Required GCP APIs (Cloud Run, Artifact Registry, Cloud Build, Firestore, Secret Manager, Workspace)
#   2. Cloud Firestore (Native Mode in us-central1) for `users/{uid}` metadata & encrypted BYOK keys
#   3. Artifact Registry Docker repository (retiring deprecated gcr.io)
#   4. Least-privilege runtime service account (`meal-planner-runtime`)
#   5. Secret Manager secrets (`google-oauth-client-secret`, `session-secret`, `encryption-key`, `gemini-starter-api-key`)
#
# Usage (Owner executes locally once before first Secret-Manager-backed deploy):
#   .\scripts\setup-gcp-infra.ps1
# ==============================================================================

$ErrorActionPreference = "Stop"

$ProjectId = "meal-planning-app-507921"
$Region = "us-central1"
$ArtifactRepo = "meal-planning-app"
$RuntimeSaName = "meal-planner-runtime"
$RuntimeSaEmail = "$RuntimeSaName@$ProjectId.iam.gserviceaccount.com"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "MHDV GCP Infrastructure Bootstrap — Meal Planning Assistant" -ForegroundColor Cyan
Write-Host "Project: $ProjectId | Region: $Region" -ForegroundColor Cyan
Write-Host "=========================================================="

# 1. Configure project & enable required APIs
gcloud config set project $ProjectId

Write-Host "`n[1/5] Enabling required GCP APIs..." -ForegroundColor Yellow
gcloud services enable `
    run.googleapis.com `
    artifactregistry.googleapis.com `
    cloudbuild.googleapis.com `
    firestore.googleapis.com `
    secretmanager.googleapis.com `
    iam.googleapis.com `
    calendar-json.googleapis.com `
    docs.googleapis.com `
    drive.googleapis.com

# 2. Ensure Firestore Native Mode database exists
Write-Host "`n[2/5] Ensuring Firestore (Native Mode) database exists in $Region..." -ForegroundColor Yellow
$existingDb = gcloud firestore databases list --project=$ProjectId --format="value(name)" 2>$null
if (-not $existingDb) {
    gcloud firestore databases create --project=$ProjectId --location=$Region --type=firestore-native
    Write-Host "Created Firestore Native Mode database." -ForegroundColor Green
} else {
    Write-Host "Firestore database already exists: $existingDb" -ForegroundColor Green
}

# 3. Ensure Artifact Registry Docker repository exists
Write-Host "`n[3/5] Ensuring Artifact Registry Docker repository '$ArtifactRepo' exists..." -ForegroundColor Yellow
$existingRepo = gcloud artifacts repositories describe $ArtifactRepo --location=$Region --project=$ProjectId --format="value(name)" 2>$null
if (-not $existingRepo) {
    gcloud artifacts repositories create $ArtifactRepo `
        --repository-format=docker `
        --location=$Region `
        --project=$ProjectId `
        --description="MHDV Meal Planning Assistant container images"
    Write-Host "Created Artifact Registry repo." -ForegroundColor Green
} else {
    Write-Host "Artifact Registry repo already exists." -ForegroundColor Green
}

# 4. Create least-privilege runtime service account & grant minimal roles
Write-Host "`n[4/5] Provisioning least-privilege runtime service account ($RuntimeSaEmail)..." -ForegroundColor Yellow
$existingSa = gcloud iam service-accounts describe $RuntimeSaEmail --project=$ProjectId --format="value(email)" 2>$null
if (-not $existingSa) {
    gcloud iam service-accounts create $RuntimeSaName `
        --project=$ProjectId `
        --display-name="Meal Planner Cloud Run Runtime SA"
}

$Roles = @(
    "roles/datastore.user",
    "roles/secretmanager.secretAccessor",
    "roles/logging.logWriter"
)
foreach ($Role in $Roles) {
    gcloud projects add-iam-policy-binding $ProjectId `
        --member="serviceAccount:$RuntimeSaEmail" `
        --role="$Role" `
        --quiet | Out-Null
    Write-Host "  Bound $Role" -ForegroundColor DarkGray
}

# 5. Seed Secret Manager secrets from local .env (or generate random 32-byte hex keys)
Write-Host "`n[5/5] Ensuring Secret Manager secrets exist..." -ForegroundColor Yellow

$EnvMap = @{}
$EnvPath = Join-Path (Split-Path $PSScriptRoot -Parent) ".env"
if (Test-Path $EnvPath) {
    Get-Content $EnvPath | ForEach-Object {
        $line = $_.Trim()
        if ($line -and -not $line.StartsWith("#") -and $line.Contains("=")) {
            $parts = $line.Split("=", 2)
            $EnvMap[$parts[0].Trim()] = $parts[1].Trim()
        }
    }
}

function New-RandomHex32 {
    $bytes = New-Object byte[] 32
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    return ($bytes | ForEach-Object { $_.ToString("x2") }) -join ""
}

function Ensure-SecretValue {
    param(
        [string]$SecretName,
        [string]$Value
    )
    $exists = gcloud secrets describe $SecretName --project=$ProjectId --format="value(name)" 2>$null
    if (-not $exists) {
        gcloud secrets create $SecretName --project=$ProjectId --replication-policy="automatic" | Out-Null
        if ($Value) {
            $Value | gcloud secrets versions add $SecretName --project=$ProjectId --data-file=- | Out-Null
            Write-Host "  Created & populated secret '$SecretName'." -ForegroundColor Green
        } else {
            Write-Warning "  Created empty secret '$SecretName' — populate manually with: gcloud secrets versions add $SecretName --data-file=-"
        }
    } else {
        Write-Host "  Secret '$SecretName' already exists (leaving current version untouched)." -ForegroundColor DarkGray
    }
}

$OAuthSecret = $EnvMap["GOOGLE_CLIENT_SECRET"]
$SessionSecret = if ($EnvMap["SESSION_SECRET"]) { $EnvMap["SESSION_SECRET"] } elseif ($EnvMap["SECRET_KEY"] -and $EnvMap["SECRET_KEY"].Length -ge 32) { $EnvMap["SECRET_KEY"] } else { New-RandomHex32 }
$EncryptionKey = if ($EnvMap["ENCRYPTION_KEY"] -and $EnvMap["ENCRYPTION_KEY"].Length -eq 64) { $EnvMap["ENCRYPTION_KEY"] } else { New-RandomHex32 }
$GeminiStarter = $EnvMap["GEMINI_API_KEY"]

Ensure-SecretValue -SecretName "google-oauth-client-secret" -Value $OAuthSecret
Ensure-SecretValue -SecretName "session-secret" -Value $SessionSecret
Ensure-SecretValue -SecretName "encryption-key" -Value $EncryptionKey
Ensure-SecretValue -SecretName "gemini-starter-api-key" -Value $GeminiStarter

Write-Host "`n==========================================================" -ForegroundColor Green
Write-Host "[SUCCESS] GCP bootstrap complete for $ProjectId!" -ForegroundColor Green
Write-Host "Next: Run .\deploy.ps1 to deploy with Secret Manager & Artifact Registry." -ForegroundColor Green
Write-Host "==========================================================" -ForegroundColor Green
