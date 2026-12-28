"""
Phase 3 UI Design System, Left Sidebar App Shell, Unified Profile (A->B->C->D),
Legal Footer, DEV PORTAL Banner, and Dev-Only Palette Inspector Verification Tests.
"""

from pathlib import Path

from app import create_app
from config import Config

BASE_DIR = Path(__file__).resolve().parent.parent


def test_mhdv_static_assets_and_zero_legacy_tokens():
    tokens_path = BASE_DIR / "static" / "css" / "mhdv-tokens.css"
    logo_path = BASE_DIR / "static" / "img" / "mhdv-logo.png"
    styles_path = BASE_DIR / "static" / "css" / "styles.css"
    api_client_path = BASE_DIR / "static" / "js" / "api_client.js"
    app_js_path = BASE_DIR / "static" / "js" / "app.js"

    assert tokens_path.exists()
    assert logo_path.exists()
    assert "--mhdv-brand: #16445c;" in tokens_path.read_text(encoding="utf-8")

    # Zero legacy Mineral Forest palette remnants
    styles_css = styles_path.read_text(encoding="utf-8")
    for legacy in ("#F2EFE9", "#566555", "#AA7755", "#E3DDD2", "DM Sans"):
        assert legacy not in styles_css

    # Legacy google.script.run shim completely removed
    assert "google.script.run" not in api_client_path.read_text(encoding="utf-8")
    assert "google.script.run" not in app_js_path.read_text(encoding="utf-8")


def test_sidebar_shell_typography_and_legal_footer(auth_client):
    resp = auth_client.get("/")
    assert resp.status_code == 200
    html = resp.get_data(as_text=True)

    # Canonical fonts & branding
    assert "Plus+Jakarta+Sans" in html
    assert "Inter" in html
    assert "JetBrains+Mono" in html
    assert "mhdv-logo.png" in html
    assert "mhdv-tokens.css" in html

    # Left Sidebar App Shell + Mobile Header
    assert 'class="mhdv-shell"' in html
    assert 'id="app-sidebar"' in html
    assert 'class="mhdv-mobile-header"' in html
    assert 'id="sidebar-ai-status"' in html

    # Persistent legal & cross-site footer
    assert 'https://www.milehighdataviz.com' in html
    assert 'https://www.milehighdataviz.com/privacy' in html
    assert 'https://www.milehighdataviz.com/terms' in html


def test_unified_profile_section_order_and_byok_controls(auth_client):
    html = auth_client.get("/").get_data(as_text=True)

    # Strict A -> B -> C -> D ordering in #profile-view
    idx_a = html.index('id="profile-personal-section"')
    idx_b = html.index('id="ai-settings"')
    idx_c = html.index('id="profile-integrations-section"')
    idx_d_export = html.index('id="profile-portability-section"')
    idx_d_danger = html.index('id="profile-danger-zone"')
    assert idx_a < idx_b < idx_c < idx_d_export < idx_d_danger

    # Multi-provider BYOK controls
    assert 'data-provider="gemini"' in html
    assert 'data-provider="openai"' in html
    assert 'data-provider="anthropic"' in html
    assert 'data-tier="fast"' in html
    assert 'data-tier="quality"' in html
    assert 'type="password" id="api-key-input"' in html
    assert 'id="btn-test-ai-key"' in html
    assert 'id="btn-export-data"' in html
    assert 'id="delete-account-confirm"' in html
    assert 'id="btn-delete-account"' in html


def test_dev_banner_and_palette_inspector_env_gating(monkeypatch):
    # Production: NO DEV PORTAL banner, NO palette_inspector.js
    monkeypatch.setattr(Config, "APP_ENV", "production")
    prod_html = create_app().test_client().get("/").get_data(as_text=True)
    assert "DEV PORTAL" not in prod_html
    assert "palette_inspector.js" not in prod_html

    # Local: NO DEV PORTAL banner, YES palette_inspector.js
    monkeypatch.setattr(Config, "APP_ENV", "local")
    local_html = create_app().test_client().get("/").get_data(as_text=True)
    assert "DEV PORTAL" not in local_html
    assert "palette_inspector.js" in local_html

    # Dev Portal: YES DEV PORTAL banner, YES palette_inspector.js
    monkeypatch.setattr(Config, "APP_ENV", "dev")
    dev_html = create_app().test_client().get("/").get_data(as_text=True)
    assert "DEV PORTAL — Review Environment" in dev_html
    assert "palette_inspector.js" in dev_html
