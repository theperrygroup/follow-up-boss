"""
Unit tests for issue #4 security fixes:
- No import-time .env loading (load_dotenv removed)
- No stdout/stderr print dumps or secret/body logging in _request
- Package logger attaches logging.NullHandler()
- No contact PII or payload dumps in People, Users, Deals, and Tasks logs
- FollowUpBossRateLimitError preserves HTTP Retry-After header
"""

import json
import logging
import os
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional
from unittest.mock import Mock, patch

import pytest
import requests

import follow_up_boss
import follow_up_boss.client as client_module
from follow_up_boss.client import (
    FollowUpBossApiClient,
    FollowUpBossApiException,
    FollowUpBossRateLimitError,
    FollowUpBossServerError,
    FollowUpBossValidationError,
)
from follow_up_boss.deals import Deals
from follow_up_boss.enhanced_client import RobustApiClient
from follow_up_boss.people import People
from follow_up_boss.tasks import Tasks
from follow_up_boss.users import Users

REPO_ROOT = str(Path(__file__).resolve().parent.parent)


class _StubResponse:
    """Minimal requests.Response-like object for offline unit tests."""

    def __init__(
        self,
        status_code: int = 200,
        body: Optional[Dict[str, Any]] = None,
        headers: Optional[Dict[str, str]] = None,
        text: Optional[str] = None,
        url: str = "https://api.followupboss.com/v1/people",
    ) -> None:
        self.status_code = status_code
        self._body = body
        self.headers: Dict[str, str] = headers or {}
        if text is not None:
            self.text = text
            self.content = text.encode("utf-8")
        elif body is not None:
            serialized = json.dumps(body)
            self.text = serialized
            self.content = serialized.encode("utf-8")
        else:
            self.text = ""
            self.content = b""
        self.url = url

    def json(self) -> Any:
        if self._body is None:
            raise ValueError("No JSON body")
        return self._body

    def raise_for_status(self) -> None:
        if self.status_code >= 400:
            http_err = requests.exceptions.HTTPError(
                f"{self.status_code} Error for url: {self.url}"
            )
            http_err.response = self
            raise http_err


def _record_contains_any(
    records: List[logging.LogRecord], needles: List[str]
) -> List[str]:
    """Return any needles present in formatted log messages or record extras."""
    found: List[str] = []
    for record in records:
        message = record.getMessage()
        extra_repr = " ".join(
            f"{k}={v!r}" for k, v in record.__dict__.items() if k not in {"msg", "args"}
        )
        combined = f"{message} {extra_repr}"
        for needle in needles:
            if needle in combined and needle not in found:
                found.append(needle)
    return found


@pytest.mark.unit
class TestNoImportTimeDotenv:
    """Importing follow_up_boss must never load .env files into os.environ."""

    def test_import_does_not_load_dotenv_file_into_os_environ(
        self, tmp_path: Path
    ) -> None:
        """Importing in a directory with a .env file leaves os.environ untouched."""
        dotenv_file = tmp_path / ".env"
        dotenv_file.write_text(
            "\n".join(
                [
                    "FOLLOW_UP_BOSS_API_KEY=dotenv-sentinel-api-key",
                    "X_SYSTEM=dotenv-sentinel-system",
                    "X_SYSTEM_KEY=dotenv-sentinel-system-key",
                    "FUB_DOTENV_SENTINEL=should-never-load",
                ]
            )
            + "\n",
            encoding="utf-8",
        )

        env = dict(os.environ)
        for key in (
            "FOLLOW_UP_BOSS_API_KEY",
            "X_SYSTEM",
            "X_SYSTEM_KEY",
            "FUB_DOTENV_SENTINEL",
            "PYTHON_DOTENV_DISABLED",
        ):
            env.pop(key, None)
        env["PYTHONPATH"] = REPO_ROOT

        script = (
            "import json, os; "
            "import follow_up_boss; "
            "import follow_up_boss.client; "
            "import follow_up_boss.enhanced_client; "
            "keys = ['FOLLOW_UP_BOSS_API_KEY', 'X_SYSTEM', "
            "'X_SYSTEM_KEY', 'FUB_DOTENV_SENTINEL']; "
            "print(json.dumps({k: (k in os.environ) for k in keys}))"
        )
        completed = subprocess.run(
            [sys.executable, "-c", script],
            cwd=str(tmp_path),
            env=env,
            capture_output=True,
            text=True,
            check=False,
            timeout=30,
        )
        assert completed.returncode == 0, completed.stderr
        assert completed.stderr == ""
        present = json.loads(completed.stdout.strip())
        assert present == {
            "FOLLOW_UP_BOSS_API_KEY": False,
            "X_SYSTEM": False,
            "X_SYSTEM_KEY": False,
            "FUB_DOTENV_SENTINEL": False,
        }

    def test_import_never_imports_or_calls_dotenv_even_when_installed(
        self, tmp_path: Path
    ) -> None:
        """Even if dotenv is on sys.path, importing the package never calls it."""
        fake_site = tmp_path / "fake_site"
        fake_site.mkdir()
        (fake_site / "dotenv.py").write_text(
            "raise AssertionError('dotenv must never be imported by follow_up_boss')\n",
            encoding="utf-8",
        )
        (tmp_path / ".env").write_text(
            "FUB_DOTENV_SENTINEL=must-not-load\n",
            encoding="utf-8",
        )

        env = dict(os.environ)
        env.pop("FUB_DOTENV_SENTINEL", None)
        env["PYTHONPATH"] = f"{fake_site}{os.pathsep}{REPO_ROOT}"

        script = (
            "import os, sys; "
            "import follow_up_boss; "
            "import follow_up_boss.client; "
            "import follow_up_boss.enhanced_client; "
            "assert 'dotenv' not in sys.modules; "
            "assert 'FUB_DOTENV_SENTINEL' not in os.environ"
        )
        completed = subprocess.run(
            [sys.executable, "-c", script],
            cwd=str(tmp_path),
            env=env,
            capture_output=True,
            text=True,
            check=False,
            timeout=30,
        )
        assert completed.returncode == 0, completed.stderr
        assert completed.stdout == ""
        assert completed.stderr == ""

    def test_package_logger_attaches_null_handler(self) -> None:
        """The top-level package logger attaches logging.NullHandler()."""
        pkg_logger = logging.getLogger("follow_up_boss")
        assert any(
            isinstance(handler, logging.NullHandler) for handler in pkg_logger.handlers
        )


@pytest.mark.unit
class TestRequestSilenceAndSafeLogging:
    """_request must emit zero stdout/stderr and log only safe metadata at DEBUG."""

    def test_base_client_request_success_no_output_and_safe_debug_logs(
        self,
        capsys: pytest.CaptureFixture[str],
        caplog: pytest.LogCaptureFixture,
    ) -> None:
        client = FollowUpBossApiClient(
            api_key="sentinel-api-key-val",
            x_system="sentinel-x-system-val",
            x_system_key="sentinel-x-system-key-val",
            custom_headers={"X-Custom-Token": "sentinel-custom-tok"},
        )
        stub = _StubResponse(
            status_code=200,
            body={
                "id": 42,
                "email": "customer-resp@example.com",
                "secret": "resp-secret",
            },
            headers={"Set-Cookie": "session=resp-cookie-secret"},
        )

        with (
            patch("requests.request", return_value=stub),
            caplog.at_level(logging.DEBUG, logger="follow_up_boss"),
        ):
            response = client._request(
                "POST",
                (
                    "people/path-pii@example.com"
                    "?email=url-query@example.com&token=url-secret-tok"
                ),
                params={
                    "email": "param-query@example.com",
                    "token": "param-secret-tok",
                },
                json={"firstName": "Alice", "email": "body-json@example.com"},
            )

        assert response.status_code == 200
        captured = capsys.readouterr()
        assert captured.out == ""
        assert captured.err == ""

        messages = [r.getMessage() for r in caplog.records]
        assert any("POST" in m for m in messages)
        assert any("200" in m for m in messages)

        leaked = _record_contains_any(
            caplog.records,
            [
                "sentinel-api-key-val",
                "sentinel-x-system-val",
                "sentinel-x-system-key-val",
                "X-System",
                "X-System-Key",
                "Authorization",
                "sentinel-custom-tok",
                "path-pii@example.com",
                "url-query@example.com",
                "url-secret-tok",
                "param-query@example.com",
                "param-secret-tok",
                "body-json@example.com",
                "customer-resp@example.com",
                "resp-secret",
                "resp-cookie-secret",
            ],
        )
        assert leaked == [], f"Sensitive values leaked into logs: {leaked}"

    def test_base_client_request_http_error_no_output_and_safe_debug_logs(
        self,
        capsys: pytest.CaptureFixture[str],
        caplog: pytest.LogCaptureFixture,
    ) -> None:
        client = FollowUpBossApiClient(
            api_key="sentinel-api-key-val",
            x_system="sentinel-x-system-val",
            x_system_key="sentinel-x-system-key-val",
        )
        stub = _StubResponse(
            status_code=400,
            body={"title": "Invalid payload", "detail": "sensitive-err-body-value"},
            url=(
                "https://api.followupboss.com/v1/people"
                "?email=err-query@example.com&token=err-tok"
            ),
        )

        with (
            patch("requests.request", return_value=stub),
            caplog.at_level(logging.DEBUG, logger="follow_up_boss"),
            pytest.raises(FollowUpBossValidationError) as exc_info,
        ):
            client._request(
                "POST",
                "people?email=err-query@example.com&token=err-tok",
                params={"phone": "555-0100"},
                json={"email": "req-err-body@example.com"},
            )

        assert exc_info.value.status_code == 400
        assert exc_info.value.response_data == {
            "title": "Invalid payload",
            "detail": "sensitive-err-body-value",
        }
        captured = capsys.readouterr()
        assert captured.out == ""
        assert captured.err == ""

        leaked = _record_contains_any(
            caplog.records,
            [
                "sentinel-api-key-val",
                "sentinel-x-system-val",
                "sentinel-x-system-key-val",
                "X-System",
                "X-System-Key",
                "err-query@example.com",
                "err-tok",
                "555-0100",
                "req-err-body@example.com",
                "sensitive-err-body-value",
            ],
        )
        assert leaked == [], f"Sensitive values leaked into error logs: {leaked}"

    def test_base_client_request_exception_no_output_and_safe_debug_logs(
        self,
        capsys: pytest.CaptureFixture[str],
        caplog: pytest.LogCaptureFixture,
    ) -> None:
        client = FollowUpBossApiClient(
            api_key="sentinel-api-key-val",
            x_system="sentinel-x-system-val",
            x_system_key="sentinel-x-system-key-val",
        )
        net_err = requests.exceptions.ConnectionError(
            "Connection failed for "
            "https://api.followupboss.com/v1/people"
            "?email=net-leak@example.com&token=net-tok"
        )

        with (
            patch("requests.request", side_effect=net_err),
            caplog.at_level(logging.DEBUG, logger="follow_up_boss"),
            pytest.raises(FollowUpBossApiException),
        ):
            client._request("GET", "people?email=net-leak@example.com&token=net-tok")

        captured = capsys.readouterr()
        assert captured.out == ""
        assert captured.err == ""

        leaked = _record_contains_any(
            caplog.records,
            [
                "sentinel-api-key-val",
                "sentinel-x-system-val",
                "sentinel-x-system-key-val",
                "net-leak@example.com",
                "net-tok",
            ],
        )
        assert leaked == [], f"Sensitive values leaked on RequestException: {leaked}"

    def test_robust_client_request_redacts_headers_params_and_error_bodies(
        self,
        capsys: pytest.CaptureFixture[str],
        caplog: pytest.LogCaptureFixture,
    ) -> None:
        client = RobustApiClient(
            api_key="robust-api-key-val",
            x_system="robust-x-system-val",
            x_system_key="robust-x-system-key-val",
        )
        ok_stub = _StubResponse(status_code=200, body={"ok": True})
        err_stub = _StubResponse(
            status_code=500,
            body={"title": "Server Error", "secret": "robust-error-body-secret"},
            url="https://api.followupboss.com/v1/deals?token=robust-url-tok",
        )

        with (
            patch.object(client.session, "request", return_value=ok_stub),
            caplog.at_level(logging.DEBUG, logger="follow_up_boss"),
        ):
            client._request(
                "GET",
                "deals?token=robust-url-tok",
                params={"email": "robust-param@example.com"},
            )

        with (
            patch.object(client.session, "request", return_value=err_stub),
            caplog.at_level(logging.DEBUG, logger="follow_up_boss"),
            pytest.raises(FollowUpBossApiException),
        ):
            client._request(
                "POST",
                "deals?token=robust-url-tok",
                params={"email": "robust-param@example.com"},
                json={"name": "robust-body-secret"},
            )

        captured = capsys.readouterr()
        assert captured.out == ""
        assert captured.err == ""

        leaked = _record_contains_any(
            caplog.records,
            [
                "robust-api-key-val",
                "robust-x-system-val",
                "robust-x-system-key-val",
                "X-System",
                "X-System-Key",
                "robust-url-tok",
                "robust-param@example.com",
                "robust-body-secret",
                "robust-error-body-secret",
            ],
        )
        assert leaked == [], f"Sensitive values leaked from RobustApiClient: {leaked}"


@pytest.mark.unit
class TestNoPiiOrPayloadLoggingInResources:
    """People, Users, Deals, and Tasks must never log contact PII or payloads."""

    def test_people_find_person_id_logs_no_email_or_phone_on_error(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        mock_client = Mock(spec=FollowUpBossApiClient)
        people = People(mock_client)

        secret_email = "private-lead@example.com"
        secret_phone = "+1-555-019-8877"

        people.list_people = Mock(  # type: ignore[method-assign]
            side_effect=FollowUpBossServerError(
                f"Upstream error while searching {secret_email}",
                status_code=502,
            )
        )
        with caplog.at_level(logging.DEBUG, logger="follow_up_boss"):
            result_email = people.find_person_id(email=secret_email)

        assert result_email is None
        assert any(r.levelno == logging.ERROR for r in caplog.records)
        assert _record_contains_any(caplog.records, [secret_email]) == []

        caplog.clear()
        people.list_people = Mock(  # type: ignore[method-assign]
            side_effect=RuntimeError(f"Lookup failed for {secret_phone}")
        )
        with caplog.at_level(logging.DEBUG, logger="follow_up_boss"):
            result_phone = people.find_person_id(phone=secret_phone)

        assert result_phone is None
        assert any(r.levelno == logging.ERROR for r in caplog.records)
        assert (
            _record_contains_any(caplog.records, [secret_phone, "555-019-8877"]) == []
        )

    def test_users_find_user_by_email_logs_no_email_on_error(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        mock_client = Mock(spec=FollowUpBossApiClient)
        users = Users(mock_client)
        secret_email = "private-agent@example.com"

        users.list_users = Mock(  # type: ignore[method-assign]
            side_effect=FollowUpBossServerError(
                f"Upstream error for {secret_email}",
                status_code=503,
            )
        )
        with caplog.at_level(logging.DEBUG, logger="follow_up_boss"):
            result = users.find_user_by_email(secret_email)

        assert result is None
        assert any(r.levelno == logging.ERROR for r in caplog.records)
        assert _record_contains_any(caplog.records, [secret_email]) == []

    def test_deals_create_deal_logs_no_payload_values(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        mock_client = Mock(spec=FollowUpBossApiClient)
        mock_client._post.return_value = {"id": 999, "name": "Secret Address Deal"}
        deals = Deals(mock_client)

        with caplog.at_level(logging.DEBUG, logger="follow_up_boss"):
            created = deals.create_deal(
                name="742 Evergreen Terrace Confidential Deal",
                stage_id=26,
                price=1250000.0,
                description="Private client financing notes",
                commissionValue=37500.0,
                customSecret="confidential-custom-field",
            )

        assert isinstance(created, dict)
        assert created["id"] == 999
        leaked = _record_contains_any(
            caplog.records,
            [
                "742 Evergreen Terrace Confidential Deal",
                "1250000",
                "Private client financing notes",
                "37500",
                "confidential-custom-field",
            ],
        )
        assert leaked == [], f"Deal payload values leaked into logs: {leaked}"

    def test_tasks_create_task_logs_no_payload_values(
        self, caplog: pytest.LogCaptureFixture
    ) -> None:
        mock_client = Mock(spec=FollowUpBossApiClient)
        mock_client._post.return_value = {"id": 321}
        tasks = Tasks(mock_client)

        with caplog.at_level(logging.DEBUG, logger="follow_up_boss"):
            created = tasks.create_task(
                name="Call Confidential Client",
                person_id=101,
                details="Private phone callback note 555-0199",
            )

        assert isinstance(created, dict)
        assert created["id"] == 321
        leaked = _record_contains_any(
            caplog.records,
            [
                "Call Confidential Client",
                "Private phone callback note",
                "555-0199",
            ],
        )
        assert leaked == [], f"Task payload values leaked into logs: {leaked}"


@pytest.mark.unit
class TestRateLimitRetryAfterAndDocstring:
    """429 responses preserve Retry-After and client docstring stays accurate."""

    def test_rate_limit_error_preserves_retry_after_delta_seconds(self) -> None:
        client = FollowUpBossApiClient(api_key="sentinel-api-key")
        stub = _StubResponse(
            status_code=429,
            body={"title": "Too Many Requests"},
            headers={"Retry-After": "45"},
        )

        with (
            patch("requests.request", return_value=stub),
            pytest.raises(FollowUpBossRateLimitError) as exc_info,
        ):
            client._get("people")

        assert exc_info.value.status_code == 429
        assert exc_info.value.retry_after == "45"
        assert exc_info.value.response_data == {"title": "Too Many Requests"}

    def test_rate_limit_error_preserves_retry_after_case_insensitive_http_date(
        self,
    ) -> None:
        client = FollowUpBossApiClient(api_key="sentinel-api-key")
        http_date = "Wed, 21 Oct 2026 07:28:00 GMT"
        stub = _StubResponse(
            status_code=429,
            text="Rate limit exceeded",
            headers={"retry-after": f" {http_date} "},
        )

        with (
            patch("requests.request", return_value=stub),
            pytest.raises(FollowUpBossRateLimitError) as exc_info,
        ):
            client._get("people")

        assert exc_info.value.status_code == 429
        assert exc_info.value.retry_after == http_date

    def test_rate_limit_error_retry_after_none_when_header_missing(self) -> None:
        client = FollowUpBossApiClient(api_key="sentinel-api-key")
        stub = _StubResponse(status_code=429, body={"title": "Too Many Requests"})

        with (
            patch("requests.request", return_value=stub),
            pytest.raises(FollowUpBossRateLimitError) as exc_info,
        ):
            client._get("people")

        assert exc_info.value.status_code == 429
        assert exc_info.value.retry_after is None

    def test_rate_limit_error_constructor_backwards_compatible(self) -> None:
        err_default = FollowUpBossRateLimitError("Rate limited", status_code=429)
        assert err_default.retry_after is None

        err_with_value = FollowUpBossRateLimitError(
            "Rate limited", status_code=429, retry_after="12"
        )
        assert err_with_value.retry_after == "12"

    def test_client_module_docstring_does_not_promise_automatic_retries(self) -> None:
        doc = client_module.__doc__ or ""
        assert "Automatic retry logic" not in doc

    def test_package_version_bumped(self) -> None:
        assert follow_up_boss.__version__ == "0.5.0"
