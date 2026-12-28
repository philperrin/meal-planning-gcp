# ==============================================================================
# One-Time GCP Infrastructure Bootstrap (MHDV Standard 03-STANDARD-GCP-STACK.md)
# Target Project: meal-planning-app-507921 (us-central1)
#
# Idempotently provisions:
#   1. Required GCP APIs (Cloud Run, Artifact Registry, Cloud Build, Firestore, Secret Manager, Workspace)
#   2. Cloud Firestore (Native Mode in us-central1) for users/{uid} metadata and encrypted BYOK keys
#   3. Artifact Registry Docker repository (retiring deprecated gcr.io)
#   4. Least-privilege runtime service account (meal-planner-runtime)
#   5. Secret Manager secrets (google-oauth-client-secret, session-secret, encryption-key, gemini-starter-api-key)
#
# Pure ASCII for Windows PowerShell 5.1 compatibility + IAM propagation retries.
# Usage:
#   .\scripts\setup-gcp-infra.ps1
# ==============================================================================

$ErrorActionPreference = "Continue"

$ProjectId = "meal-planning-app-507921"
$Region = "us-central1"
$ArtifactRepo = "meal-planning-app"
$RuntimeSaName = "meal-planner-runtime"
$RuntimeSaEmail = "$RuntimeSaName@$ProjectId.iam.gserviceaccount.com"

function Invoke-Gcloud {
    param(
        [string[]]$Arguments,
        [switch]$AllowFailure
    )
    $output = & gcloud @Arguments 2>&1
    $code = $LASTEXITCODE
    $text = ($output | ForEach-Object { $_.ToString() }) -join "`n"
    if (-not $AllowFailure -and $code -ne 0) {
        Write-Host $text -ForegroundColor Red
        throw "gcloud failed (exit $code): gcloud $($Arguments -join ' ')"
    }
    return [PSCustomObject]@{
        ExitCode = $code
        Output   = $text
    }
}

function Invoke-GcloudWithRetry {
    param(
        [string[]]$Arguments,
        [int]$MaxAttempts = 4,
        [int]$DelaySeconds = 5
    )
    for ($attempt = 1; $attempt -le $MaxAttempts; $attempt++) {
        $res = Invoke-Gcloud -AllowFailure -Arguments $Arguments
        if ($res.ExitCode -eq 0) {
            return $res
        }
        if ($attempt -lt $MaxAttempts -and ($res.Output -match "does not exist|CONCURRENT|ABORTED|UNAVAILABLE")) {
            Write-Host "  Waiting ${DelaySeconds}s for GCP IAM propagation (attempt $attempt/$MaxAttempts)..." -ForegroundColor DarkGray
            Start-Sleep -Seconds $DelaySeconds
            continue
        }
        Write-Host $res.Output -ForegroundColor Red
        throw "gcloud failed (exit $($res.ExitCode)): gcloud $($Arguments -join ' ')"
    }
}

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "MHDV GCP Infrastructure Bootstrap - Meal Planning Assistant" -ForegroundColor Cyan
Write-Host "Project: $ProjectId | Region: $Region" -ForegroundColor Cyan
Write-Host "=========================================================="

# 1. Configure project and enable required APIs
Invoke-Gcloud -Arguments @("config", "set", "project", $ProjectId, "--quiet") | Out-Null

Write-Host "`n[1/5] Enabling required GCP APIs..." -ForegroundColor Yellow
Invoke-Gcloud -Arguments @(
    "services", "enable",
    "run.googleapis.com",
    "artifactregistry.googleapis.com",
    "cloudbuild.googleapis.com",
    "firestore.googleapis.com",
    "secretmanager.googleapis.com",
    "iam.googleapis.com",
    "calendar-json.googleapis.com",
    "docs.googleapis.com",
    "drive.googleapis.com",
    "--project=$ProjectId",
    "--quiet"
) | Out-Null
Write-Host "  Required APIs enabled." -ForegroundColor Green

# 2. Ensure Firestore Native Mode database exists
Write-Host "`n[2/5] Ensuring Firestore (Native Mode) database exists in $Region..." -ForegroundColor Yellow
$fsRes = Invoke-Gcloud -AllowFailure -Arguments @(
    "firestore", "databases", "create",
    "--project=$ProjectId",
    "--location=$Region",
    "--type=firestore-native",
    "--quiet"
)
if ($fsRes.ExitCode -eq 0) {
    Write-Host "  Created Firestore Native Mode database ($Region)." -ForegroundColor Green
} elseif ($fsRes.Output -match "already exists|ALREADY_EXISTS|already has a|already contains") {
    Write-Host "  Firestore database already exists." -ForegroundColor Green
} elseif ($fsRes.Output -match "unrecognized arguments|Invalid choice") {
    $legacyRegion = if ($Region -eq "us-central1") { "us-central" } else { $Region }
    $fsLegacy = Invoke-Gcloud -AllowFailure -Arguments @(
        "firestore", "databases", "create",
        "--project=$ProjectId",
        "--region=$legacyRegion",
        "--quiet"
    )
    if ($fsLegacy.ExitCode -eq 0) {
        Write-Host "  Created Firestore Native Mode database ($legacyRegion)." -ForegroundColor Green
    } elseif ($fsLegacy.Output -match "already exists|ALREADY_EXISTS|already has a|already contains") {
        Write-Host "  Firestore database already exists." -ForegroundColor Green
    } else {
        Write-Host $fsLegacy.Output -ForegroundColor Red
        throw "Failed to create Firestore database."
    }
} else {
    Write-Host $fsRes.Output -ForegroundColor Red
    throw "Failed to create Firestore database."
}

# 3. Ensure Artifact Registry Docker repository exists
Write-Host "`n[3/5] Ensuring Artifact Registry Docker repository '$ArtifactRepo' exists..." -ForegroundColor Yellow
$arCheck = Invoke-Gcloud -AllowFailure -Arguments @(
    "artifacts", "repositories", "describe", $ArtifactRepo,
    "--location=$Region", "--project=$ProjectId", "--quiet"
)
if ($arCheck.ExitCode -ne 0) {
    Invoke-Gcloud -Arguments @(
        "artifacts", "repositories", "create", $ArtifactRepo,
        "--repository-format=docker",
        "--location=$Region",
        "--project=$ProjectId",
        "--description=MHDV Meal Planning Assistant container images",
        "--quiet"
    ) | Out-Null
    Write-Host "  Created Artifact Registry repo '$ArtifactRepo'." -ForegroundColor Green
} else {
    Write-Host "  Artifact Registry repo already exists." -ForegroundColor Green
}

# 4. Create least-privilege runtime service account and grant minimal roles
Write-Host "`n[4/5] Provisioning least-privilege runtime service account ($RuntimeSaEmail)..." -ForegroundColor Yellow
$saCheck = Invoke-Gcloud -AllowFailure -Arguments @(
    "iam", "service-accounts", "describe", $RuntimeSaEmail, "--project=$ProjectId", "--quiet"
)
if ($saCheck.ExitCode -ne 0) {
    Invoke-Gcloud -Arguments @(
        "iam", "service-accounts", "create", $RuntimeSaName,
        "--project=$ProjectId",
        "--display-name=Meal Planner Cloud Run Runtime SA",
        "--quiet"
    ) | Out-Null
    Write-Host "  Created service account $RuntimeSaEmail. Waiting 8s for IAM propagation..." -ForegroundColor Green
    Start-Sleep -Seconds 8
} else {
    Write-Host "  Service account already exists." -ForegroundColor Green
}

$Roles = @(
    "roles/datastore.user",
    "roles/secretmanager.secretAccessor",
    "roles/logging.logWriter"
)
foreach ($Role in $Roles) {
    Invoke-GcloudWithRetry -Arguments @(
        "projects", "add-iam-policy-binding", $ProjectId,
        "--member=serviceAccount:$RuntimeSaEmail",
        "--role=$Role",
        "--quiet"
    ) | Out-Null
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
    $secCheck = Invoke-Gcloud -AllowFailure -Arguments @(
        "secrets", "describe", $SecretName, "--project=$ProjectId", "--quiet"
    )
    if ($secCheck.ExitCode -ne 0) {
        Invoke-Gcloud -Arguments @(
            "secrets", "create", $SecretName,
            "--project=$ProjectId",
            "--replication-policy=automatic",
            "--quiet"
        ) | Out-Null
        if ($Value) {
            $tmpFile = [System.IO.Path]::GetTempFileName()
            try {
                # Write exact UTF-8 bytes without BOM or trailing CRLF
                $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
                [System.IO.File]::WriteAllText($tmpFile, $Value, $utf8NoBom)
                Invoke-Gcloud -Arguments @(
                    "secrets", "versions", "add", $SecretName,
                    "--project=$ProjectId",
                    "--data-file=$tmpFile",
                    "--quiet"
                ) | Out-Null
            } finally {
                if (Test-Path $tmpFile) { Remove-Item $tmpFile -Force }
            }
            Write-Host "  Created and populated secret '$SecretName'." -ForegroundColor Green
        } else {
            Write-Warning "  Created empty secret '$SecretName' - populate manually with gcloud secrets versions add."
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
Write-Host "Next: Run .\scripts\setup-gcp-cicd.ps1 -GitHubRepo `"philperrin/meal-planning-gcp`"" -ForegroundColor Green
Write-Host "==========================================================" -ForegroundColor Green
