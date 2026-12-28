# ==============================================================================
# Tier A GitHub Actions CI/CD Workload Identity Federation Bootstrap
# Target Project: meal-planning-app-507921 | Region: us-central1
#
# Run AFTER .\scripts\setup-gcp-infra.ps1 to enable keyless GitHub Actions
# Dev Portal (dev-mealplanner.milehighdataviz.com) -> APPROVE -> Prod promotion.
#
# Usage:
#   .\scripts\setup-gcp-cicd.ps1 -GitHubRepo "philperrin/Meal-Planning"
# ==============================================================================

param(
    [Parameter(Mandatory = $true)]
    [string]$GitHubRepo
)

$ErrorActionPreference = "Stop"

$ProjectId = "meal-planning-app-507921"
$RuntimeSa = "meal-planner-runtime@$ProjectId.iam.gserviceaccount.com"
$DeployerSaName = "github-deployer"
$DeployerSa = "$DeployerSaName@$ProjectId.iam.gserviceaccount.com"
$PoolId = "github-pool"
$ProviderId = "github-provider"

gcloud config set project $ProjectId
$ProjectNumber = gcloud projects describe $ProjectId --format="value(projectNumber)"

Write-Host "Provisioning Workload Identity Federation for $GitHubRepo (Project #$ProjectNumber)..." -ForegroundColor Cyan

gcloud services enable iamcredentials.googleapis.com sts.googleapis.com

# 1. Create github-deployer service account
$existingSa = gcloud iam service-accounts describe $DeployerSa --project=$ProjectId --format="value(email)" 2>$null
if (-not $existingSa) {
    gcloud iam service-accounts create $DeployerSaName --project=$ProjectId --display-name="GitHub Actions Deployer SA"
}

foreach ($Role in @("roles/run.admin", "roles/artifactregistry.writer")) {
    gcloud projects add-iam-policy-binding $ProjectId `
        --member="serviceAccount:$DeployerSa" `
        --role="$Role" --quiet | Out-Null
}

# Scope iam.serviceAccountUser strictly to the runtime SA
gcloud iam service-accounts add-iam-policy-binding $RuntimeSa `
    --project=$ProjectId `
    --member="serviceAccount:$DeployerSa" `
    --role="roles/iam.serviceAccountUser" --quiet | Out-Null

# 2. Create Workload Identity Pool & GitHub OIDC Provider
$existingPool = gcloud iam workload-identity-pools describe $PoolId --location="global" --project=$ProjectId --format="value(name)" 2>$null
if (-not $existingPool) {
    gcloud iam workload-identity-pools create $PoolId `
        --project=$ProjectId --location="global" --display-name="GitHub Actions Pool"
}

$existingProv = gcloud iam workload-identity-pools providers describe $ProviderId --workload-identity-pool=$PoolId --location="global" --project=$ProjectId --format="value(name)" 2>$null
if (-not $existingProv) {
    gcloud iam workload-identity-pools providers create-oidc $ProviderId `
        --project=$ProjectId --location="global" --workload-identity-pool=$PoolId `
        --display-name="GitHub Actions OIDC Provider" `
        --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository" `
        --attribute-condition="assertion.repository=='$GitHubRepo'" `
        --issuer-uri="https://token.actions.githubusercontent.com"
}

$Principal = "principalSet://iam.googleapis.com/projects/$ProjectNumber/locations/global/workloadIdentityPools/$PoolId/attribute.repository/$GitHubRepo"
gcloud iam service-accounts add-iam-policy-binding $DeployerSa `
    --project=$ProjectId `
    --member=$Principal `
    --role="roles/iam.serviceAccountUser" --quiet | Out-Null
gcloud iam service-accounts add-iam-policy-binding $DeployerSa `
    --project=$ProjectId `
    --member=$Principal `
    --role="roles/iam.workloadIdentityUser" --quiet | Out-Null

$WifProvider = "projects/$ProjectNumber/locations/global/workloadIdentityPools/$PoolId/providers/$ProviderId"

Write-Host "`n==========================================================" -ForegroundColor Green
Write-Host "[SUCCESS] Tier A CI/CD WIF configured!" -ForegroundColor Green
Write-Host "Add these GitHub Repository Secrets:" -ForegroundColor Yellow
Write-Host "  GCP_WORKLOAD_IDENTITY_PROVIDER = $WifProvider"
Write-Host "  GCP_DEPLOYER_SERVICE_ACCOUNT   = $DeployerSa"
Write-Host "  GCP_RUNTIME_SERVICE_ACCOUNT    = $RuntimeSa"
Write-Host "`nAdd these GitHub Repository Variables:" -ForegroundColor Yellow
Write-Host "  GOOGLE_CLIENT_ID               = <your OAuth Web Client ID>"
Write-Host "  DEV_APP_ORIGIN                 = https://dev-mealplanner.milehighdataviz.com"
Write-Host "  PROD_APP_ORIGIN                = https://mealplanner.milehighdataviz.com"
Write-Host "  DEV_GOOGLE_REDIRECT_URI        = https://dev-mealplanner.milehighdataviz.com/auth/callback"
Write-Host "  PROD_GOOGLE_REDIRECT_URI       = https://mealplanner.milehighdataviz.com/auth/callback"
Write-Host "==========================================================" -ForegroundColor Green
