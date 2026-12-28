"""
View routes and OAuth 2.0 endpoint handlers.
"""

import logging
from flask import Blueprint, abort, render_template, redirect, request, url_for, session, jsonify

from core.auth import (
    get_authorization_url,
    exchange_code_for_tokens,
    clear_session_auth,
    is_authenticated,
    is_dev_mock_auth_enabled,
    get_current_user,
)
from config import Config

logger = logging.getLogger(__name__)

views_bp = Blueprint("views", __name__)


@views_bp.route("/")
def index():
    """Serves the Single Page Application."""
    user = get_current_user()
    authenticated = is_authenticated()
    return render_template(
        "index.html",
        authenticated=authenticated,
        user=user,
        project_id=Config.GCP_PROJECT_ID,
        app_env=Config.APP_ENV,
        app_version=Config.APP_VERSION,
        schema_version=Config.SCHEMA_VERSION,
        ga_measurement_id=Config.GA_MEASUREMENT_ID,
        dev_mock_auth_enabled=is_dev_mock_auth_enabled(),
        privacy_policy_url=Config.PRIVACY_POLICY_URL,
        terms_url=Config.TERMS_URL,
    )


@views_bp.route("/auth/login")
def auth_login():
    """Initiates Google OAuth 2.0 login flow."""
    auth_url, state, code_verifier = get_authorization_url()
    session["oauth_state"] = state
    if code_verifier:
        session["code_verifier"] = code_verifier
    session.modified = True
    return redirect(auth_url)


@views_bp.route("/auth/callback")
def auth_callback():
    """Handles the OAuth 2.0 redirect callback from Google."""
    code = request.args.get("code")
    state = request.args.get("state")
    error = request.args.get("error")

    if error:
        error_desc = request.args.get("error_description", error)
        logger.error(f"Google OAuth provider returned error: {error} - {error_desc}")
        return redirect(url_for("views.index", error="oauth_denied", details=error_desc))

    if not code:
        logger.error("OAuth callback missing code parameter.")
        return redirect(url_for("views.index", error="oauth_missing_code"))

    code_verifier = session.pop("code_verifier", None)
    session.pop("oauth_state", None)

    try:
        exchange_code_for_tokens(code, state=state, code_verifier=code_verifier)
        logger.info("Google OAuth 2.0 authorization completed successfully.")
        return redirect(url_for("views.index", logged_in="true"))
    except Exception as e:
        logger.error(f"OAuth token exchange error: {e}", exc_info=True)
        return redirect(url_for("views.index", error="oauth_failed"))


@views_bp.route("/auth/logout")
def auth_logout():
    """Clears user session and logs out."""
    clear_session_auth()
    return redirect(url_for("views.index"))


@views_bp.route("/auth/status")
def auth_status():
    """Returns current authentication status."""
    return jsonify({
        "authenticated": is_authenticated(),
        "user": get_current_user(),
    })


@views_bp.route("/palette-tester")
def palette_tester():
    """Serves the dev-only color palette studio (strictly disabled in production)."""
    if Config.APP_ENV not in ("local", "dev"):
        abort(404)
    return render_template("palette_tester.html")
