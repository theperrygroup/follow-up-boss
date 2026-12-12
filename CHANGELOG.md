# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.5.0] - 2026-12-08

### BREAKING CHANGES
- **Removed import-time `load_dotenv()` side effects and `python-dotenv` runtime dependency**: importing `follow_up_boss`, `follow_up_boss.client`, or `follow_up_boss.enhanced_client` no longer searches for or loads `.env` files into `os.environ` (closes #4).
  - **Migration**: pass credentials directly via constructor arguments (`FollowUpBossApiClient(api_key=..., x_system=..., x_system_key=...)`) or export `FOLLOW_UP_BOSS_API_KEY`, `X_SYSTEM`, and `X_SYSTEM_KEY` in the process environment before building a client. Applications that want `.env` loading should install `python-dotenv` themselves and call `load_dotenv()` explicitly at application startup.

### Security
- Removed all `print()` stdout/stderr dumps of request/response headers (including `X-System` and `X-System-Key`), query parameters, payloads, and response bodies from `FollowUpBossApiClient._request`
- Replaced `_request` print output (and redacted `RobustApiClient._request` logging) with `logging.getLogger(__name__)` at `DEBUG`, logging only safe non-secret metadata (HTTP method, status code, duration, and exception class name) and attaching `logging.NullHandler()` to the `follow_up_boss` package logger
- Stopped logging contact email/phone PII on errors in `People.find_person_id` and `Users.find_user_by_email`
- Stopped logging full request payloads at `DEBUG` in `Deals.create_deal` and `Tasks.create_task`

### Added
- `FollowUpBossRateLimitError.retry_after`: optional attribute populated from the HTTP `Retry-After` header on `429` responses (defaults to `None` when absent)

### Fixed
- Corrected the `follow_up_boss.client` module docstring so it no longer claims automatic retry logic on `FollowUpBossApiClient` (directing callers to `RobustApiClient` for retries)
- Fixed an exception-handling bug in `FollowUpBossApiClient._request` where parsed `response_data` and enhanced error messages were swallowed before raising mapped `FollowUpBossApiException` subclasses

## [0.4.1] - 2026-12-04

### Security
- API keys are read from the environment when a client is built, not when the module is imported
- `FollowUpBossApiClient` defaults `api_key`, `x_system` and `x_system_key` to `None`, so `inspect.signature()`, `help()` and `pydoc` no longer show keys (fixes #2)
- `API_KEY`, `X_SYSTEM` and `X_SYSTEM_KEY` are no longer module globals of `follow_up_boss.client` and `follow_up_boss.enhanced_client`; they stay importable through a module `__getattr__` that reads the environment at access time

### Changed
- An explicit `x_system=None` or `x_system_key=None` passed to `FollowUpBossApiClient` now reads `X_SYSTEM` or `X_SYSTEM_KEY` from the environment, the same as the default (in 0.4.0 it sent no `X-System` or `X-System-Key` header)
- `test_missing_api_key_error` controls the environment instead of patching a module constant

## [0.4.0] - 2024-10-30

### Fixed
- **100% Test Pass Rate**: Fixed all 24 failing unit tests to achieve complete test coverage
- Enhanced API key validation in `RobustApiClient` with explicit error handling
- Improved error propagation in emergency pond filtering methods
- Fixed `_person_in_pond` method to handle invalid data types gracefully
- Updated test mocking to match refactored implementations
- Fixed webhook payload type validation to handle non-dictionary inputs

### Changed
- Updated `last_extraction` initialization to `None` instead of empty string
- Improved `SmartPaginator` to handle Mock objects in strategy classes
- Enhanced error handling with proper exception propagation
- Updated pond extraction methods to use emergency local filtering consistently

### Testing
- All 181 unit tests now passing (100% pass rate)
- Fixed complex pagination strategy mocking scenarios
- Updated verification tests to match emergency mode implementation
- Improved test reliability and maintainability

## [0.3.0] - 2024-10-30

### Added

#### Action Plans Enhancements
- `pause_action_plan(assignment_id, reason=None)`: Convenience method to pause an action plan assignment with optional reason
- `resume_action_plan(assignment_id)`: Convenience method to resume a paused action plan assignment
- `pause_all_for_person(person_id, reason=None, only_active=True)`: Batch pause all action plans for a specific person

#### People Enhancements
- `find_person_id(email=None, phone=None)`: Search for a person by email or phone and return their ID
- `assign_to_user(person_id, user_id)`: Convenience method to assign a person to a user
- `get_person_created_at(person_id)`: Get the creation timestamp for a person with robust format handling
- `_parse_timestamp(value)`: Internal utility to parse various timestamp formats from Follow Up Boss API
- Enhanced `add_tags()` method with `skip_if_created_within` parameter to prevent tagging newly created leads within a specified time window

#### Users Enhancements
- `find_user_by_email(email)`: Search for a user by their email address
- `get_user_id_by_email(email)`: Convenience method to get a user's ID by their email address

#### Webhook Utilities Module
- New `webhook_utils.py` module with comprehensive webhook payload parsing utilities
- `extract_person_id_from_payload(payload, client=None)`: Extract person ID from various webhook payload formats
- `get_event_name(payload)`: Extract the event name from a webhook payload
- `get_resource_by_collection(client, collection, resource_id)`: Fetch resources by collection name

### Changed
- Updated version to 0.3.0
- Enhanced `add_tags()` in People class with optional creation time guard parameter
- Improved timestamp parsing to handle ISO8601, Unix epoch, and nested object formats

### Fixed
- Robust timestamp parsing handles various Follow Up Boss API response formats
- Better error handling in webhook payload parsing

### Testing
- Added comprehensive unit tests for all new features:
  - `test_action_plans_enhancements.py`: 8 tests covering pause/resume functionality
  - `test_people_enhancements.py`: 20 tests covering search, assignment, and timestamp parsing
  - `test_users_enhancements.py`: 9 tests covering user search functionality
  - `test_webhook_utils.py`: 18 tests covering webhook payload parsing

## [0.2.10] - Previous Release

- Previous features and functionality

