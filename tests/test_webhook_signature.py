"""Tests for Follow Up Boss webhook HMAC verification (X-System-Key model).

@file tests/test_webhook_signature.py
@purpose Hephaestus follow-up-boss — see existing module prose above/below.
@connections tests/ and follow_up_boss/ peers
@owner Python SDK
@last-reviewed 2026-05-15
"""

import base64
import hashlib
import hmac

import pytest

from follow_up_boss.webhook_utils import verify_fub_webhook_signature


def _fub_sign(system_key: str, raw_body: str) -> str:
    """Match Worker / PHP model: HMAC-SHA256(key, base64(raw_body))."""
    b64 = base64.b64encode(raw_body.encode("utf-8")).decode("ascii")
    return hmac.new(
        system_key.encode("utf-8"),
        b64.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


@pytest.mark.unit
def test_verify_accepts_correct_lowercase_hex() -> None:
    system_key = "test-x-system-key-keep-it-quiet"
    payload = (
        '{"event":"peopleTagsCreated","eventId":"evt_123",'
        '"resourceIds":[301617],"eventCreated":"2026-04-25T12:34:56Z"}'
    )
    sig = _fub_sign(system_key, payload)
    assert verify_fub_webhook_signature(payload, sig, system_key) is True


@pytest.mark.unit
def test_verify_accepts_uppercase_hex() -> None:
    system_key = "test-x-system-key-keep-it-quiet"
    payload = '{"event":"peopleUpdated"}'
    sig = _fub_sign(system_key, payload).upper()
    assert verify_fub_webhook_signature(payload, sig, system_key) is True


@pytest.mark.unit
def test_verify_rejects_tampered_body() -> None:
    system_key = "test-x-system-key-keep-it-quiet"
    payload = '{"event":"peopleUpdated"}'
    sig = _fub_sign(system_key, payload)
    assert verify_fub_webhook_signature(payload + " ", sig, system_key) is False


@pytest.mark.unit
def test_verify_rejects_wrong_key() -> None:
    system_key = "test-x-system-key-keep-it-quiet"
    payload = '{"event":"peopleUpdated"}'
    sig = _fub_sign(system_key, payload)
    assert verify_fub_webhook_signature(payload, sig, "nope") is False


@pytest.mark.unit
def test_verify_rejects_missing_header_and_malformed_hex() -> None:
    system_key = "k"
    payload = "{}"
    assert verify_fub_webhook_signature(payload, None, system_key) is False
    assert verify_fub_webhook_signature(payload, "", system_key) is False
    assert verify_fub_webhook_signature(payload, "zz", system_key) is False
    assert verify_fub_webhook_signature(payload, "abc", system_key) is False
