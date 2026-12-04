"""
Tests that keep Follow Up Boss keys out of signatures, module globals and pydoc.

Issue theperrygroup/follow-up-boss#2: in 0.4.0 the API key and the system key were
read from the environment at import time and used as default argument values, so
inspect.signature(), help() and pydoc printed them. The clients must read the
environment when they are built, and API_KEY, X_SYSTEM and X_SYSTEM_KEY must stay
importable without being module globals.

These tests use only fake sentinel values. Every check that could see a key value
compares it first and asserts on the boolean result, so a failing test names what
went wrong but never prints a key, a module's globals or a rendered document.
"""

import inspect
import json
import os
import re
import subprocess
import sys
import textwrap
from types import ModuleType
from typing import Any, Dict, List, Mapping, Optional, Tuple, Type

import pytest

import follow_up_boss.client as client_module
import follow_up_boss.enhanced_client as enhanced_client_module
from follow_up_boss.client import FollowUpBossApiClient
from follow_up_boss.enhanced_client import RobustApiClient

API_KEY_SENTINEL = "sentinel-fub-api-key-not-real"
X_SYSTEM_SENTINEL = "sentinel-x-system-not-real"
X_SYSTEM_KEY_SENTINEL = "sentinel-x-system-key-not-real"

# Environment variable -> fake sentinel value.
SENTINELS: Dict[str, str] = {
    "FOLLOW_UP_BOSS_API_KEY": API_KEY_SENTINEL,
    "X_SYSTEM": X_SYSTEM_SENTINEL,
    "X_SYSTEM_KEY": X_SYSTEM_KEY_SENTINEL,
}

# Client argument -> environment variable that fills it when it is None.
ARGUMENT_ENVIRONMENT: Dict[str, str] = {
    "api_key": "FOLLOW_UP_BOSS_API_KEY",
    "x_system": "X_SYSTEM",
    "x_system_key": "X_SYSTEM_KEY",
}

# Compatibility module attribute -> environment variable that it returns.
ATTRIBUTE_ENVIRONMENT: Dict[str, str] = {
    "API_KEY": "FOLLOW_UP_BOSS_API_KEY",
    "X_SYSTEM": "X_SYSTEM",
    "X_SYSTEM_KEY": "X_SYSTEM_KEY",
}

CLIENT_CLASSES = [FollowUpBossApiClient, RobustApiClient]
KEY_MODULES = [client_module, enhanced_client_module]

MISSING_KEY_MESSAGE = (
    "API key not found. Please set FOLLOW_UP_BOSS_API_KEY in your .env file "
    "or pass it to the client."
)
UNKNOWN_ATTRIBUTE = "NOT_A_FOLLOW_UP_BOSS_ATTRIBUTE"

REPOSITORY_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROBE_MARKER = "FUB-KEY-PROBE-RESULT "
PROBE_TIMEOUT_SECONDS = 60
# Number of checks in each probe section: 3 variables; 2 classes x 3 arguments;
# 2 modules x 3 names; 4 pydoc targets x 3 sentinels.
PROBE_SECTION_SIZES = {"environment": 3, "signature": 6, "globals": 6, "pydoc": 12}

# The probe runs in a fresh interpreter whose environment holds the sentinels
# before follow_up_boss is imported. argv[1] is the result marker and argv[2] is
# the JSON map of environment variable to sentinel. Each check is computed as a
# boolean in the child; the child prints one marker line of those booleans and
# never a value, a key or a rendered document.
_PROBE_SCRIPT = textwrap.dedent("""
    import inspect
    import json
    import os
    import pydoc
    import sys


    def probe(sentinels):
        import follow_up_boss
        import follow_up_boss.client as client_module
        import follow_up_boss.enhanced_client as enhanced_client_module
        from follow_up_boss.client import FollowUpBossApiClient
        from follow_up_boss.enhanced_client import RobustApiClient

        results = {"environment": {}, "signature": {}, "globals": {}, "pydoc": {}}
        for env_name, sentinel in sentinels.items():
            results["environment"][env_name] = os.environ.get(env_name) == sentinel
        for client_class in (FollowUpBossApiClient, RobustApiClient):
            parameters = inspect.signature(client_class.__init__).parameters
            for argument in ("api_key", "x_system", "x_system_key"):
                label = client_class.__name__ + "." + argument
                results["signature"][label] = parameters[argument].default is None
        for module in (client_module, enhanced_client_module):
            module_globals = vars(module)
            for name in ("API_KEY", "X_SYSTEM", "X_SYSTEM_KEY"):
                label = module.__name__ + "." + name
                results["globals"][label] = name not in module_globals
        targets = (
            ("follow_up_boss.client", client_module),
            ("FollowUpBossApiClient", FollowUpBossApiClient),
            ("follow_up_boss.enhanced_client", enhanced_client_module),
            ("RobustApiClient", RobustApiClient),
        )
        for target_name, target in targets:
            rendered = pydoc.plain(pydoc.render_doc(target))
            for env_name, sentinel in sentinels.items():
                label = target_name + "/" + env_name
                results["pydoc"][label] = sentinel not in rendered
        return results


    try:
        outcome = probe(json.loads(sys.argv[2]))
    except BaseException as error:
        outcome = {"error": type(error).__name__}
    print()
    print(sys.argv[1] + json.dumps(outcome, sort_keys=True))
    """)


def _name_of(value: Any) -> str:
    """Return the ``__name__`` of a class or module, for readable test ids.

    Args:
        value: A class or a module.

    Returns:
        Its ``__name__``.
    """
    return str(value.__name__)


def _default_is_none(client_class: Type[FollowUpBossApiClient], argument: str) -> bool:
    """Tell whether an argument of ``client_class.__init__`` defaults to None.

    Args:
        client_class: The client class to inspect.
        argument: The name of the ``__init__`` argument.

    Returns:
        True when the default is None. The default itself is never returned, so a
        failing test cannot print it.
    """
    parameter = inspect.signature(client_class.__init__).parameters[argument]
    return parameter.default is None


def _key_attribute_mismatches(
    client: FollowUpBossApiClient, expected: Mapping[str, Optional[str]]
) -> List[str]:
    """Name the key attributes of a client that do not hold the expected values.

    Args:
        client: The client to inspect.
        expected: Maps each key attribute name to the value the client should hold.

    Returns:
        The sorted names of the attributes that differ. Values are never returned.
    """
    return sorted(
        argument
        for argument, value in expected.items()
        if getattr(client, argument) != value
    )


def _client_from_import_mismatches(expected: Mapping[str, Optional[str]]) -> List[str]:
    """Import the key names from follow_up_boss.client and compare them.

    Args:
        expected: Maps API_KEY, X_SYSTEM and X_SYSTEM_KEY to the expected values.

    Returns:
        The sorted names whose imported value differs. Values are never returned.
    """
    from follow_up_boss.client import API_KEY, X_SYSTEM, X_SYSTEM_KEY

    imported = {"API_KEY": API_KEY, "X_SYSTEM": X_SYSTEM, "X_SYSTEM_KEY": X_SYSTEM_KEY}
    return sorted(name for name, value in imported.items() if value != expected[name])


def _enhanced_client_from_import_mismatches(
    expected: Mapping[str, Optional[str]],
) -> List[str]:
    """Import the key names from follow_up_boss.enhanced_client and compare them.

    Args:
        expected: Maps API_KEY, X_SYSTEM and X_SYSTEM_KEY to the expected values.

    Returns:
        The sorted names whose imported value differs. Values are never returned.
    """
    from follow_up_boss.enhanced_client import API_KEY, X_SYSTEM, X_SYSTEM_KEY

    imported = {"API_KEY": API_KEY, "X_SYSTEM": X_SYSTEM, "X_SYSTEM_KEY": X_SYSTEM_KEY}
    return sorted(name for name, value in imported.items() if value != expected[name])


def _probe_environment() -> Dict[str, str]:
    """Build the explicit environment of the probe interpreter.

    Returns:
        A copy of os.environ with dotenv loading disabled, PYTHONPATH set to the
        repository root and the three key variables set to the fake sentinels.
    """
    environment = dict(os.environ)
    environment["PYTHON_DOTENV_DISABLED"] = "1"
    environment["PYTHONPATH"] = REPOSITORY_ROOT
    environment.update(SENTINELS)
    return environment


def _run_import_time_probe() -> Tuple[Optional[int], Optional[Dict[str, Any]]]:
    """Run the probe in a fresh interpreter with the sentinels set before import.

    Returns:
        The exit code (None when the interpreter could not run or timed out) and
        the parsed probe result (None when the probe printed no single result
        line). The probe's output itself is never returned, so it is never printed.
    """
    try:
        completed = subprocess.run(
            [
                sys.executable,
                "-c",
                _PROBE_SCRIPT,
                PROBE_MARKER,
                json.dumps(SENTINELS),
            ],
            cwd=REPOSITORY_ROOT,
            env=_probe_environment(),
            capture_output=True,
            text=True,
            timeout=PROBE_TIMEOUT_SECONDS,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None, None
    result_lines = [
        line[len(PROBE_MARKER) :]
        for line in completed.stdout.splitlines()
        if line.startswith(PROBE_MARKER)
    ]
    if len(result_lines) != 1:
        return completed.returncode, None
    try:
        result: Dict[str, Any] = json.loads(result_lines[0])
    except ValueError:
        return completed.returncode, None
    return completed.returncode, result


def _failed_labels(checks: Mapping[str, bool]) -> List[str]:
    """Return the sorted labels of the probe checks that did not pass.

    Args:
        checks: One probe section, mapping a label to True when its check passed.

    Returns:
        The labels whose check failed.
    """
    return sorted(label for label, passed in checks.items() if not passed)


@pytest.fixture(scope="module")
def import_time_probe() -> Dict[str, Dict[str, bool]]:
    """Run the import-time probe once for this module.

    Returns:
        The probe sections environment, signature, globals and pydoc. Each maps a
        label to True when that check passed.
    """
    return_code, result = _run_import_time_probe()
    if return_code != 0 or result is None:
        pytest.fail(
            f"the import-time probe gave no result (exit code {return_code})",
            pytrace=False,
        )
    if "error" in result:
        pytest.fail(f"the import-time probe raised {result['error']}", pytrace=False)
    section_sizes = {section: len(checks) for section, checks in result.items()}
    if section_sizes != PROBE_SECTION_SIZES:
        pytest.fail(
            f"the import-time probe gave sections of sizes {section_sizes}",
            pytrace=False,
        )
    if not all(result["environment"].values()):
        pytest.fail(
            "the import-time probe did not see the sentinel environment",
            pytrace=False,
        )
    return result


@pytest.mark.unit
class TestKeyArgumentDefaults:
    """The key arguments default to None, so a signature never holds a key."""

    @pytest.mark.parametrize("argument", sorted(ARGUMENT_ENVIRONMENT))
    @pytest.mark.parametrize("client_class", CLIENT_CLASSES, ids=_name_of)
    def test_key_argument_defaults_to_none(
        self,
        import_time_probe: Dict[str, Dict[str, bool]],
        client_class: Type[FollowUpBossApiClient],
        argument: str,
    ) -> None:
        """inspect.signature() shows None as the default of each key argument.

        The default is checked in this process and in a fresh interpreter whose
        environment held the sentinel keys before follow_up_boss was imported.
        """
        label = f"{client_class.__name__}.{argument}"
        default_is_none = _default_is_none(client_class, argument)
        none_with_keys_at_import = import_time_probe["signature"][label]
        assert default_is_none, f"{label} does not default to None"
        assert none_with_keys_at_import, f"{label} is not None, keys set at import"

    def test_base_url_stays_a_module_constant_and_the_default(self) -> None:
        """BASE_URL stays a plain global of client.py and the base_url default."""
        assert vars(client_module)["BASE_URL"] == "https://api.followupboss.com/v1"
        parameters = inspect.signature(FollowUpBossApiClient.__init__).parameters
        assert parameters["base_url"].default == client_module.BASE_URL


@pytest.mark.unit
class TestEnvironmentReadAtCallTime:
    """Clients read the environment when they are built, never at import."""

    @pytest.mark.parametrize("client_class", CLIENT_CLASSES, ids=_name_of)
    def test_client_reads_environment_when_built(
        self,
        monkeypatch: pytest.MonkeyPatch,
        client_class: Type[FollowUpBossApiClient],
    ) -> None:
        """Keys set after import reach every client that is built afterwards."""
        for env_name, sentinel in SENTINELS.items():
            monkeypatch.setenv(env_name, sentinel)
        expected = {
            argument: SENTINELS[env_name]
            for argument, env_name in ARGUMENT_ENVIRONMENT.items()
        }
        mismatches = _key_attribute_mismatches(client_class(), expected)
        assert not mismatches, f"not read from the environment: {mismatches}"

        for env_name, sentinel in SENTINELS.items():
            monkeypatch.setenv(env_name, sentinel + "-changed")
        changed = {argument: value + "-changed" for argument, value in expected.items()}
        mismatches = _key_attribute_mismatches(client_class(), changed)
        assert not mismatches, f"a later client missed the change: {mismatches}"

    @pytest.mark.parametrize("client_class", CLIENT_CLASSES, ids=_name_of)
    def test_explicit_arguments_win_over_environment(
        self,
        monkeypatch: pytest.MonkeyPatch,
        client_class: Type[FollowUpBossApiClient],
    ) -> None:
        """Explicit arguments are used even when the environment holds keys."""
        for env_name, sentinel in SENTINELS.items():
            monkeypatch.setenv(env_name, sentinel)
        explicit = {
            "api_key": "explicit-fub-api-key-not-real",
            "x_system": "explicit-x-system-not-real",
            "x_system_key": "explicit-x-system-key-not-real",
        }
        client = client_class(**explicit)
        mismatches = _key_attribute_mismatches(client, explicit)
        assert not mismatches, f"the environment replaced arguments: {mismatches}"

    @pytest.mark.parametrize("client_class", CLIENT_CLASSES, ids=_name_of)
    def test_missing_api_key_raises_value_error(
        self,
        monkeypatch: pytest.MonkeyPatch,
        client_class: Type[FollowUpBossApiClient],
    ) -> None:
        """Without an API key argument or environment value the client fails."""
        for env_name in SENTINELS:
            monkeypatch.delenv(env_name, raising=False)
        with pytest.raises(ValueError, match=re.escape(MISSING_KEY_MESSAGE)):
            client_class()
        with pytest.raises(ValueError, match=re.escape(MISSING_KEY_MESSAGE)):
            client_class(api_key=None)

        # The system keys alone do not replace the API key.
        monkeypatch.setenv("X_SYSTEM", X_SYSTEM_SENTINEL)
        monkeypatch.setenv("X_SYSTEM_KEY", X_SYSTEM_KEY_SENTINEL)
        with pytest.raises(ValueError, match=re.escape(MISSING_KEY_MESSAGE)):
            client_class()


@pytest.mark.unit
class TestModuleAttributes:
    """API_KEY, X_SYSTEM and X_SYSTEM_KEY are read from the environment on access."""

    @pytest.mark.parametrize("name", sorted(ATTRIBUTE_ENVIRONMENT))
    @pytest.mark.parametrize("module", KEY_MODULES, ids=_name_of)
    def test_key_name_is_not_a_module_global(
        self,
        import_time_probe: Dict[str, Dict[str, bool]],
        module: ModuleType,
        name: str,
    ) -> None:
        """The key names are neither module globals nor listed by dir().

        vars() is checked in this process and in a fresh interpreter whose
        environment held the sentinel keys before follow_up_boss was imported.
        """
        label = f"{module.__name__}.{name}"
        in_globals = name in vars(module)
        in_dir = name in dir(module)
        absent_with_keys_at_import = import_time_probe["globals"][label]
        assert not in_globals, f"{label} is a module global"
        assert not in_dir, f"dir() lists {label}"
        assert absent_with_keys_at_import, f"{label} is a global, keys set at import"

    def test_from_import_returns_current_environment_value(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """``from <module> import API_KEY`` returns the environment value."""
        for env_name, sentinel in SENTINELS.items():
            monkeypatch.setenv(env_name, sentinel)
        expected = {
            name: SENTINELS[env_name]
            for name, env_name in ATTRIBUTE_ENVIRONMENT.items()
        }
        client_mismatches = _client_from_import_mismatches(expected)
        enhanced_mismatches = _enhanced_client_from_import_mismatches(expected)
        assert not client_mismatches, f"client: not set: {client_mismatches}"
        assert not enhanced_mismatches, f"enhanced: not set: {enhanced_mismatches}"

        for env_name in SENTINELS:
            monkeypatch.delenv(env_name)
        unset: Dict[str, Optional[str]] = {name: None for name in ATTRIBUTE_ENVIRONMENT}
        client_mismatches = _client_from_import_mismatches(unset)
        enhanced_mismatches = _enhanced_client_from_import_mismatches(unset)
        assert not client_mismatches, f"client: not None: {client_mismatches}"
        assert not enhanced_mismatches, f"enhanced: not None: {enhanced_mismatches}"

    @pytest.mark.parametrize("name", sorted(ATTRIBUTE_ENVIRONMENT))
    @pytest.mark.parametrize("module", KEY_MODULES, ids=_name_of)
    def test_module_attribute_reads_environment_at_access_time(
        self, monkeypatch: pytest.MonkeyPatch, module: ModuleType, name: str
    ) -> None:
        """getattr() returns the environment value at the time of each access.

        The value is never cached: a changed or removed variable shows at the next
        access, and the name does not become a module global.
        """
        label = f"{module.__name__}.{name}"
        env_name = ATTRIBUTE_ENVIRONMENT[name]
        sentinel = SENTINELS[env_name]
        changed = sentinel + "-changed"

        monkeypatch.setenv(env_name, sentinel)
        reads_sentinel = getattr(module, name) == sentinel
        monkeypatch.setenv(env_name, changed)
        reads_change = getattr(module, name) == changed
        monkeypatch.delenv(env_name)
        reads_none = getattr(module, name) is None
        still_not_a_global = name not in vars(module)

        assert reads_sentinel, f"{label} is not the {env_name} value"
        assert reads_change, f"{label} missed a change of {env_name}"
        assert reads_none, f"{label} is not None without {env_name}"
        assert still_not_a_global, f"{label} became a module global on access"

    @pytest.mark.parametrize("module", KEY_MODULES, ids=_name_of)
    def test_unknown_module_attribute_raises_attribute_error(
        self, module: ModuleType
    ) -> None:
        """Names other than the three keys still raise AttributeError."""
        message = f"module {module.__name__!r} has no attribute {UNKNOWN_ATTRIBUTE!r}"
        with pytest.raises(AttributeError, match=re.escape(message)):
            getattr(module, UNKNOWN_ATTRIBUTE)
        assert not hasattr(module, UNKNOWN_ATTRIBUTE)


@pytest.mark.unit
class TestPydocRender:
    """pydoc never shows a key, also when the keys are set before import."""

    def test_pydoc_shows_no_sentinel_when_keys_are_set_before_import(
        self, import_time_probe: Dict[str, Dict[str, bool]]
    ) -> None:
        """No sentinel appears in pydoc of both modules and both client classes.

        The probe interpreter runs sys.executable in the repository root with the
        sentinels in its environment before import. It renders pydoc.render_doc of
        follow_up_boss.client, FollowUpBossApiClient, follow_up_boss.enhanced_client
        and RobustApiClient and reports only whether each sentinel appeared.
        """
        leaked = _failed_labels(import_time_probe["pydoc"])
        assert not leaked, f"pydoc shows these sentinels (target/variable): {leaked}"
