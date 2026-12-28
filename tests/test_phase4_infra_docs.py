"""
Phase 4 Infrastructure Hygiene, Deploy Script Guardrails, and Standard Docs Tests.
"""

from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


def test_standard_mhdv_docs_exist():
    required_docs = [
        "docs/DOCS.md",
        "docs/SPEC.md",
        "docs/DEPLOYMENT.md",
        "docs/FEATURES.md",
        "docs/SUMMARY.md",
        "docs/CLEANUP.md",
        "scripts/setup-gcp-infra.ps1",
    ]
    for rel in required_docs:
        path = BASE_DIR / rel
        assert path.exists(), f"Missing standard file: {rel}"
        assert path.stat().st_size > 100


def test_deploy_scripts_use_artifact_registry_secret_manager_and_gates():
    for script_name in ("deploy.ps1", "deploy.sh"):
        content = (BASE_DIR / script_name).read_text(encoding="utf-8")

        # Must NOT use deprecated gcr.io
        assert "gcr.io/" not in content

        # Must use Artifact Registry in us-central1
        assert "docker.pkg.dev" in content

        # Must mount all 4 secrets via Secret Manager (--set-secrets)
        assert "--set-secrets" in content
        for secret_mapping in (
            "GOOGLE_CLIENT_SECRET=google-oauth-client-secret:latest",
            "SESSION_SECRET=session-secret:latest",
            "ENCRYPTION_KEY=encryption-key:latest",
            "GEMINI_API_KEY=gemini-starter-api-key:latest",
        ):
            assert secret_mapping in content

        # Must attach dedicated least-privilege runtime SA
        assert "--service-account" in content
        assert "meal-planner-runtime" in content

        # Must run pre-deploy pytest gate & post-deploy /api/health smoke test
        assert "pytest" in content
        assert "/api/health" in content
        assert "DATA_STORE=firestore" in content or '"DATA_STORE"' in content
        assert "APP_ENV=production" in content or '"APP_ENV"' in content


def test_gcp_bootstrap_script_provisions_canonical_resources():
    script = (BASE_DIR / "scripts" / "setup-gcp-infra.ps1").read_text(encoding="utf-8")
    assert "firestore.googleapis.com" in script
    assert "secretmanager.googleapis.com" in script
    assert "artifactregistry.googleapis.com" in script
    assert "firestore-native" in script
    assert "meal-planner-runtime" in script
    assert "roles/datastore.user" in script
    assert "roles/secretmanager.secretAccessor" in script
    assert "roles/logging.logWriter" in script
    for secret in ("google-oauth-client-secret", "session-secret", "encryption-key", "gemini-starter-api-key"):
        assert secret in script
