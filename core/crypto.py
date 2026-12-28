"""
Cross-runtime AES-256-GCM encryption utility.

Wire format (shared identically between Python Phase 1-4 and Node Phase 5):
    v1:<base64(12-byte iv)>:<base64(16-byte authTag)>:<base64(ciphertext)>

Uses ENCRYPTION_KEY (32-byte key as 64 hex characters) from Secret Manager / env.
In local dev when ENCRYPTION_KEY is unset, derives a deterministic 32-byte fallback
from SECRET_KEY via SHA-256 so local workflows function without manual key setup.
"""

import base64
import hashlib
import json
import logging
import os
from typing import Any, Dict, Optional

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from config import Config

logger = logging.getLogger(__name__)

WIRE_VERSION = "v1"
IV_BYTES = 12
TAG_BYTES = 16
KEY_BYTES = 32


class CryptoError(ValueError):
    """Raised when encryption or decryption fails due to key or payload errors."""


def resolve_encryption_key(key_hex: Optional[str] = None) -> bytes:
    """
    Resolves the 32-byte AES-256 encryption key.
    Prefers explicit key_hex or Config.ENCRYPTION_KEY (64 hex chars).
    Falls back to SHA-256(Config.SECRET_KEY) only when ENCRYPTION_KEY is unset.
    """
    raw_hex = (key_hex if key_hex is not None else Config.ENCRYPTION_KEY or "").strip()
    if raw_hex:
        try:
            key_bytes = bytes.fromhex(raw_hex)
        except ValueError as exc:
            raise CryptoError("ENCRYPTION_KEY must be a valid hex string.") from exc
        if len(key_bytes) != KEY_BYTES:
            raise CryptoError(
                f"ENCRYPTION_KEY must decode to exactly {KEY_BYTES} bytes (64 hex characters)."
            )
        return key_bytes

    if Config.APP_ENV != "local":
        logger.warning(
            "ENCRYPTION_KEY is not set; deriving fallback AES-256 key from SECRET_KEY. "
            "Configure ENCRYPTION_KEY in Google Cloud Secret Manager before production rollout."
        )
    return hashlib.sha256(Config.SECRET_KEY.encode("utf-8")).digest()


def is_encrypted_token(value: Any) -> bool:
    """Returns True if value matches the v1:<iv>:<tag>:<ciphertext> wire format."""
    if not isinstance(value, str):
        return False
    parts = value.split(":")
    return len(parts) == 4 and parts[0] == WIRE_VERSION and all(parts[1:])


def encrypt_text(
    plaintext: str,
    key_hex: Optional[str] = None,
    *,
    iv: Optional[bytes] = None,
) -> str:
    """
    Encrypts a UTF-8 string with AES-256-GCM and returns the canonical wire string:
        v1:<base64(iv)>:<base64(authTag)>:<base64(ciphertext)>
    """
    if not isinstance(plaintext, str):
        raise CryptoError("Plaintext must be a string.")

    key = resolve_encryption_key(key_hex)
    nonce = iv if iv is not None else os.urandom(IV_BYTES)
    if len(nonce) != IV_BYTES:
        raise CryptoError(f"IV must be exactly {IV_BYTES} bytes.")

    aesgcm = AESGCM(key)
    ct_and_tag = aesgcm.encrypt(nonce, plaintext.encode("utf-8"), None)
    ciphertext = ct_and_tag[:-TAG_BYTES]
    auth_tag = ct_and_tag[-TAG_BYTES:]

    iv_b64 = base64.b64encode(nonce).decode("ascii")
    tag_b64 = base64.b64encode(auth_tag).decode("ascii")
    ct_b64 = base64.b64encode(ciphertext).decode("ascii")
    return f"{WIRE_VERSION}:{iv_b64}:{tag_b64}:{ct_b64}"


def decrypt_text(token: str, key_hex: Optional[str] = None) -> str:
    """
    Decrypts a v1:<b64iv>:<b64tag>:<b64ct> AES-256-GCM wire string back to UTF-8 text.
    Raises CryptoError if malformed, tampered, or decrypted with the wrong key.
    """
    if not isinstance(token, str):
        raise CryptoError("Encrypted token must be a string.")

    parts = token.split(":")
    if len(parts) != 4 or parts[0] != WIRE_VERSION:
        raise CryptoError("Invalid encrypted token format.")

    try:
        nonce = base64.b64decode(parts[1], validate=True)
        auth_tag = base64.b64decode(parts[2], validate=True)
        ciphertext = base64.b64decode(parts[3], validate=True)
    except Exception as exc:
        raise CryptoError("Malformed base64 encoding in encrypted token.") from exc

    if len(nonce) != IV_BYTES or len(auth_tag) != TAG_BYTES:
        raise CryptoError("Invalid IV or authentication tag length.")

    key = resolve_encryption_key(key_hex)
    aesgcm = AESGCM(key)
    try:
        plaintext_bytes = aesgcm.decrypt(nonce, ciphertext + auth_tag, None)
    except Exception as exc:
        raise CryptoError("Failed to decrypt or authenticate ciphertext.") from exc

    return plaintext_bytes.decode("utf-8")


def encrypt_json(data: Dict[str, Any], key_hex: Optional[str] = None) -> str:
    """Serializes a JSON object compactly and encrypts it with AES-256-GCM."""
    serialized = json.dumps(data, separators=(",", ":"), ensure_ascii=False)
    return encrypt_text(serialized, key_hex=key_hex)


def decrypt_json(token: str, key_hex: Optional[str] = None) -> Dict[str, Any]:
    """Decrypts an AES-256-GCM wire token and parses the resulting JSON object."""
    raw = decrypt_text(token, key_hex=key_hex)
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise CryptoError("Decrypted payload is not valid JSON.") from exc
    if not isinstance(parsed, dict):
        raise CryptoError("Decrypted JSON payload must be an object.")
    return parsed
