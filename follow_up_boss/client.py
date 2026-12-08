"""
Follow Up Boss API Client.

This module provides a comprehensive client for interacting with the Follow Up Boss API.
The client includes support for custom headers, system registration, error handling,
and opt-in standard-library debug logging.

Key Features:
    - Custom headers support for API requests
    - X-System registration for higher rate limits
    - Enhanced error messages with context-specific guidance
    - Explicit error handling and rate-limit metadata (use RobustApiClient for retries)
    - Support for all HTTP methods (GET, POST, PUT, DELETE)
    - File upload capabilities
    - Security measures to prevent header injection

Usage:
    Basic usage:
        client = FollowUpBossApiClient(api_key="your_api_key")

    With system registration for higher rate limits:
        client = FollowUpBossApiClient(
            api_key="your_api_key",
            custom_headers={
                'X-System': 'YourSystemName',
                'X-System-Key': 'your_system_key'
            }
        )

For more information, see: https://docs.followupboss.com/reference#identification
"""

import logging
import os
import re
from typing import Any, Dict, Optional, Union, cast
from urllib.parse import urlsplit

import requests

logger = logging.getLogger(__name__)

BASE_URL = "https://api.followupboss.com/v1"  # Follow Up Boss API base URL


def _safe_request_target(url: str) -> str:
    """Return the URL path without query string, fragment, or credentials."""
    parsed = urlsplit(url)
    return parsed.path or "/"


# Environment variables behind the module attributes API_KEY, X_SYSTEM and
# X_SYSTEM_KEY. Their values are read only when a client is built or when one of
# these attributes is accessed, never at import, so no key is kept in a module
# global or in a default argument value.
_ENV_VARIABLES: Dict[str, str] = {
    "API_KEY": "FOLLOW_UP_BOSS_API_KEY",  # Primary API key for authentication
    "X_SYSTEM": "X_SYSTEM",  # System identifier for rate limit benefits
    "X_SYSTEM_KEY": "X_SYSTEM_KEY",  # System key for enhanced API access
}


def __getattr__(name: str) -> Optional[str]:
    """
    Return API_KEY, X_SYSTEM or X_SYSTEM_KEY from the environment (PEP 562).

    These names are not module globals, so their values never appear in
    ``help()``, pydoc or a function signature. ``from follow_up_boss.client
    import API_KEY`` still works and returns the current value of the
    environment variable.

    Args:
        name: The module attribute that the normal lookup did not find.

    Returns:
        The current value of the matching environment variable, or None when
        the variable is not set.

    Raises:
        AttributeError: If ``name`` is not API_KEY, X_SYSTEM or X_SYSTEM_KEY.
    """
    env_name = _ENV_VARIABLES.get(name)
    if env_name is None:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    return os.getenv(env_name)


class FollowUpBossApiException(Exception):
    """
    Custom exception for API-related errors.

    Attributes:
        status_code: HTTP status code of the error response.
        message: Error message from the API or a default message.
        response_data: The full JSON response data from the API, if available.
    """

    def __init__(
        self,
        message: str,
        status_code: Optional[int] = None,
        response_data: Optional[Dict[str, Any]] = None,
    ) -> None:
        """
        Initialize the FollowUpBossApiException.

        Args:
            message: A descriptive error message explaining what went wrong.
            status_code: HTTP status code from the failed request, if available.
            response_data: The full JSON response data from the API, if available.
                          This can contain additional error details from the server.
        """
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.response_data = response_data

    def __str__(self) -> str:
        if self.status_code:
            return (
                f"FollowUpBossApiException: [Status {self.status_code}] {self.message}"
            )
        else:
            return f"FollowUpBossApiException: {self.message}"


class FollowUpBossAuthError(FollowUpBossApiException):
    """Authentication/authorization error (e.g., 401/403)."""


class FollowUpBossRateLimitError(FollowUpBossApiException):
    """Rate limit exceeded (e.g., 429).

    Attributes:
        retry_after: Optional value of the HTTP ``Retry-After`` response
            header (delta-seconds or HTTP-date string), or ``None`` if absent.
    """

    def __init__(
        self,
        message: str,
        status_code: Optional[int] = None,
        response_data: Optional[Dict[str, Any]] = None,
        retry_after: Optional[str] = None,
    ) -> None:
        super().__init__(
            message=message,
            status_code=status_code,
            response_data=response_data,
        )
        self.retry_after = retry_after


class FollowUpBossValidationError(FollowUpBossApiException):
    """Validation or bad request error (e.g., 400/422)."""


class FollowUpBossNotFoundError(FollowUpBossApiException):
    """Resource not found (404)."""


class FollowUpBossServerError(FollowUpBossApiException):
    """Server-side error (5xx)."""


class FollowUpBossApiClient:
    """
    A client for interacting with the Follow Up Boss API.

    Attributes:
        api_key: The API key for authentication.
        base_url: The base URL for the API.
        x_system: The X-System header value.
        x_system_key: The X-System-Key header value.
        custom_headers: Custom headers to include in all requests.
    """

    def __init__(
        self,
        api_key: Optional[str] = None,
        base_url: str = BASE_URL,
        x_system: Optional[str] = None,
        x_system_key: Optional[str] = None,
        custom_headers: Optional[Dict[str, str]] = None,
    ) -> None:
        """
        Initializes the FollowUpBossApiClient.

        Args:
            api_key: The API key for authentication. When None, it is read from
                the FOLLOW_UP_BOSS_API_KEY environment variable when the client is
                built.
            base_url: The base URL for the API.
            x_system: The X-System header value for system registration. When None,
                it is read from the X_SYSTEM environment variable when the client is
                built.
            x_system_key: The X-System-Key header value for system registration.
                When None, it is read from the X_SYSTEM_KEY environment variable
                when the client is built.
            custom_headers: Additional custom headers to include in all requests.
                           These headers will be merged with default headers.
                           Custom headers take precedence over defaults (except for critical auth headers).

        Raises:
            ValueError: If the API key is not passed and FOLLOW_UP_BOSS_API_KEY is
                not set.
        """
        # Read the environment when the client is built, never at import, so that
        # no key becomes a default argument value.
        if api_key is None:
            api_key = os.getenv("FOLLOW_UP_BOSS_API_KEY")
        if x_system is None:
            x_system = os.getenv("X_SYSTEM")
        if x_system_key is None:
            x_system_key = os.getenv("X_SYSTEM_KEY")
        if not api_key:
            raise ValueError(
                "API key not found. Please set FOLLOW_UP_BOSS_API_KEY in your .env file or pass it to the client."
            )
        self.api_key = api_key
        self.base_url = base_url
        self.x_system = x_system
        self.x_system_key = x_system_key
        self.custom_headers = custom_headers or {}
        # Track latest rate limit metadata parsed from response headers
        self._last_rate_limit: Optional[Dict[str, int]] = None

    def get_last_rate_limit(self) -> Optional[Dict[str, int]]:
        """
        Return the most recent rate limit information captured from response headers.

        Returns:
            A dictionary containing keys like ``limit``, ``remaining``, and ``reset``
            when available, or ``None`` if not yet populated.
        """
        return self._last_rate_limit

    def _get_headers(self) -> Dict[str, str]:
        """
        Returns the headers for API requests.
        Does not include Authorization, as that's handled by `auth` in _request.

        Returns:
            A dictionary of headers with default headers merged with custom headers.
            Custom headers take precedence over defaults, except for critical headers.
        """
        # Start with default headers
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json",
        }

        # Add legacy system headers only if they exist (for backward compatibility)
        if self.x_system is not None:
            headers["X-System"] = self.x_system
        if self.x_system_key is not None:
            headers["X-System-Key"] = self.x_system_key

        # Merge custom headers (these take precedence over defaults)
        # Security measure: Filter out potentially dangerous headers that could
        # compromise authentication or interfere with HTTP protocol handling
        protected_headers = {"authorization", "content-length"}

        for key, value in self.custom_headers.items():
            # Case-insensitive check to prevent bypassing security via capitalization
            if key.lower() not in protected_headers:
                headers[key] = value
            # Note: Protected headers are silently ignored rather than raising an error
            # to maintain backward compatibility and prevent accidental breakage

        return headers

    def _enhance_error_message(
        self,
        error_message: str,
        endpoint: str,
        json_data: Optional[Dict[str, Any]] = None,
    ) -> str:
        """
        Enhance error messages with context-specific guidance.

        Args:
            error_message: The original error message.
            endpoint: The API endpoint being called.
            json_data: The JSON data that was sent in the request.

        Returns:
            Enhanced error message with helpful guidance.
        """
        enhanced_message = error_message

        # Deal-specific error enhancements
        if "deals" in endpoint and json_data:
            # Check for commission field related errors
            if any(
                field in str(json_data)
                for field in ["commissionValue", "agentCommission", "teamCommission"]
            ):
                if (
                    "invalid" in error_message.lower()
                    or "field" in error_message.lower()
                ):
                    enhanced_message += (
                        "\n\nDEAL COMMISSION GUIDANCE:\n"
                        "Commission fields (commissionValue, agentCommission, teamCommission) must be passed as "
                        "top-level parameters when creating/updating deals, not in custom_fields.\n"
                        "Example: create_deal(name='Deal', stage_id=1, commissionValue=13500.0)"
                    )

            # Check for required field errors
            if "required" in error_message.lower() and "stage" in error_message.lower():
                enhanced_message += (
                    "\n\nDEAL CREATION GUIDANCE:\n"
                    "The 'stage_id' parameter is required for all deal creation. "
                    "Get valid stage IDs from the stages API endpoint."
                )

        # Field name guidance
        if (
            "invalid field" in error_message.lower()
            or "unknown field" in error_message.lower()
        ):
            enhanced_message += (
                "\n\nFIELD NAME GUIDANCE:\n"
                "The API expects camelCase field names. Common mappings:\n"
                "- close_date → projectedCloseDate\n"
                "- user_id → userId\n"
                "- person_id → personId\n"
                "- stage_id → stageId\n"
                "- pipeline_id → pipelineId"
            )

        return enhanced_message

    def _request(
        self,
        method: str,
        endpoint: str,
        params: Optional[Dict[str, Any]] = None,
        data: Optional[Dict[str, Any]] = None,
        json: Optional[Dict[str, Any]] = None,
        files: Optional[Dict[str, Any]] = None,
    ) -> requests.Response:
        """
        Makes a request to the Follow Up Boss API.

        Args:
            method: The HTTP method (GET, POST, PUT, DELETE).
            endpoint: The API endpoint.
            params: URL parameters for the request.
            data: Form data for the request body.
            json: JSON data for the request body.
            files: Files to upload.

        Returns:
            The response from the API.

        Raises:
            FollowUpBossApiException: If the API returns an error or the request fails.
        """
        # Support absolute URLs (e.g., nextLink) in addition to endpoint paths
        if endpoint.startswith("http://") or endpoint.startswith("https://"):
            url = endpoint
        else:
            url = f"{self.base_url}/{endpoint}"
        headers = self._get_headers()
        auth = (self.api_key, "")  # API Key as username, empty password

        # Handle file uploads: Remove Content-Type header when uploading files
        # to allow requests library to set multipart/form-data with proper boundary
        if files:
            headers.pop("Content-Type", None)

        safe_path = _safe_request_target(url)
        logger.debug("Follow Up Boss API request: %s %s", method, safe_path)

        try:
            response = requests.request(
                method,
                url,
                headers=headers,
                auth=auth,  # Use Basic Auth
                params=params,
                data=data,
                json=json,
                files=files,
                timeout=30,  # Adding a timeout for requests
            )

            logger.debug(
                "Follow Up Boss API response: %s %s -> %s",
                method,
                safe_path,
                response.status_code,
            )

            # Capture rate limit metadata for programmatic access
            self._last_rate_limit = self._extract_rate_limit_info(response)

            response.raise_for_status()  # Raise HTTPError for bad responses (4xx or 5xx)
            return response
        except requests.exceptions.HTTPError as http_err:
            error_response = getattr(http_err, "response", None)
            error_status = getattr(error_response, "status_code", None)
            logger.debug(
                "Follow Up Boss API HTTP error: %s %s -> %s",
                method,
                safe_path,
                error_status,
            )
            mapped_error: FollowUpBossApiException
            try:
                if error_response is None:
                    raise ValueError("Missing HTTP response")
                error_content = error_response.content.decode("utf-8", errors="replace")

                # Try to parse JSON error response if available
                try:
                    error_data = error_response.json()
                    if isinstance(error_data, dict):
                        error_detail = error_data.get("title", error_content)
                        if (
                            "errors" in error_data
                            and isinstance(error_data["errors"], list)
                            and error_data["errors"]
                        ):
                            details = [
                                (
                                    str(err.get("detail", err))
                                    if isinstance(err, dict)
                                    else str(err)
                                )
                                for err in error_data["errors"]
                            ]
                            error_detail += ": " + ", ".join(details)

                        # Enhance the error message with context-specific guidance
                        enhanced_error = self._enhance_error_message(
                            error_detail, endpoint, json
                        )
                        mapped_error = self._map_exception(
                            http_err, enhanced_error, error_data
                        )
                    else:
                        enhanced_error = self._enhance_error_message(
                            error_content, endpoint, json
                        )
                        mapped_error = self._map_exception(http_err, enhanced_error)
                except ValueError:
                    # If not JSON, just use the content as error message
                    enhanced_error = self._enhance_error_message(
                        error_content, endpoint, json
                    )
                    mapped_error = self._map_exception(http_err, enhanced_error)
            except Exception:
                # Fallback when we can't parse the response content or JSON
                mapped_error = self._map_exception(http_err, str(http_err))
            raise mapped_error from http_err
        except requests.exceptions.RequestException as req_err:
            logger.debug(
                "Follow Up Boss API request exception: %s %s (%s)",
                method,
                safe_path,
                type(req_err).__name__,
            )
            raise FollowUpBossApiException(message=str(req_err)) from req_err

    def _extract_rate_limit_info(
        self, response: requests.Response
    ) -> Optional[Dict[str, int]]:
        """
        Extract rate limit metadata from response headers.

        Args:
            response: The HTTP response object.

        Returns:
            A RateLimitInfo dict when headers are present, otherwise None.
        """
        headers = {k.lower(): v for k, v in response.headers.items()}
        limit = headers.get("x-ratelimit-limit")
        remaining = headers.get("x-ratelimit-remaining")
        reset = headers.get("x-ratelimit-reset")

        def _to_int(value: Optional[str]) -> Optional[int]:
            try:
                return int(value) if value is not None else None
            except (TypeError, ValueError):
                return None

        info: Dict[str, int] = {}
        lim = _to_int(limit)
        rem = _to_int(remaining)
        res = _to_int(reset)
        if lim is not None:
            info["limit"] = lim
        if rem is not None:
            info["remaining"] = rem
        if res is not None:
            info["reset"] = res
        return info or None

    def _extract_retry_after(
        self, response: Optional[requests.Response]
    ) -> Optional[str]:
        """Extract the Retry-After header value from an HTTP response, if present."""
        if response is None:
            return None
        headers = getattr(response, "headers", None)
        if not headers or not hasattr(headers, "items"):
            return None
        for key, value in headers.items():
            if str(key).lower() == "retry-after":
                stripped = str(value).strip()
                return stripped or None
        return None

    def _map_exception(
        self,
        http_err: requests.exceptions.HTTPError,
        message: str,
        response_data: Optional[Dict[str, Any]] = None,
    ) -> FollowUpBossApiException:
        """
        Map HTTP status codes to explicit exceptions.

        Args:
            http_err: The underlying HTTPError.
            message: Error message to include.
            response_data: Optional parsed JSON payload for context.

        Returns:
            An instance of a specific FollowUpBossApiException subclass.
        """
        status_code: Optional[int] = None
        response = getattr(http_err, "response", None)
        try:
            if response is not None:
                status_code = response.status_code
        except Exception:
            pass

        if status_code in (401, 403):
            return FollowUpBossAuthError(
                message=message, status_code=status_code, response_data=response_data
            )
        if status_code == 404:
            return FollowUpBossNotFoundError(
                message=message, status_code=status_code, response_data=response_data
            )
        if status_code == 429:
            retry_after = self._extract_retry_after(response)
            return FollowUpBossRateLimitError(
                message=message,
                status_code=status_code,
                response_data=response_data,
                retry_after=retry_after,
            )
        if status_code in (400, 422):
            return FollowUpBossValidationError(
                message=message, status_code=status_code, response_data=response_data
            )
        if status_code is not None and 500 <= status_code <= 599:
            return FollowUpBossServerError(
                message=message, status_code=status_code, response_data=response_data
            )
        return FollowUpBossApiException(
            message=message, status_code=status_code, response_data=response_data
        )

    def _extract_pagination_links(
        self, response: requests.Response
    ) -> Optional[Dict[str, str]]:
        """
        Extract pagination links from RFC5988 Link header if present.

        Args:
            response: The HTTP response object.

        Returns:
            A dict possibly containing 'nextLink' and 'prevLink'.
        """
        link_header = response.headers.get("Link") or response.headers.get("link")
        if not link_header:
            return None
        links: Dict[str, str] = {}
        # Example: <https://api.followupboss.com/v1/people?next=...>; rel="next", <...>; rel="prev"
        for part in link_header.split(","):
            section = part.strip()
            if not section.startswith("<") or ">" not in section:
                continue
            url = section[1 : section.find(">")]
            rel_match = re.search(r'rel="(.*?)"', section)
            if not rel_match:
                continue
            rel = rel_match.group(1)
            if rel == "next":
                links["nextLink"] = url
            elif rel == "prev":
                links["prevLink"] = url
        return links or None

    def get_absolute(self, url: str) -> Dict[str, Any]:
        """
        GET a fully-qualified Follow Up Boss API URL.

        Args:
            url: Absolute URL returned by the API (e.g., nextLink).

        Returns:
            Parsed JSON dict from the API, enriched with _rateLimit and link metadata.
        """
        return self._get(url)

    def _get(
        self, endpoint: str, params: Optional[Dict[str, Any]] = None
    ) -> Dict[str, Any]:
        """
        Execute a GET request to the Follow Up Boss API.

        This method handles GET requests with automatic JSON parsing and error handling.
        It includes all configured headers (including custom headers) and properly
        handles authentication.

        Args:
            endpoint: The API endpoint path (without base URL).
                     Example: "people", "deals/123", "identity"
            params: Optional URL query parameters to include in the request.
                   Will be properly URL encoded.

        Returns:
            A dictionary containing the parsed JSON response from the API.
            Returns an empty dict if the response is not a valid JSON object.

        Raises:
            FollowUpBossApiException: If the API returns an error status code
                                    or if there's a network/connection issue.

        Example:
            response = client._get("people", {"limit": 10, "offset": 0})
        """
        response = self._request("GET", endpoint, params=params)
        json_response = response.json()
        payload: Dict[str, Any] = (
            json_response if isinstance(json_response, dict) else {}
        )
        # Attach rate limit info when available for programmatic access
        if self._last_rate_limit is not None:
            payload.setdefault("_rateLimit", self._last_rate_limit)
        # Attach pagination links parsed from response headers if missing from body
        links = self._extract_pagination_links(response)
        if links:
            meta = cast(Dict[str, Any], payload.get("_metadata", {}))
            payload.setdefault("_metadata", meta)
            if "nextLink" not in meta and links.get("nextLink"):
                meta["nextLink"] = links["nextLink"]
            if "prevLink" not in meta and links.get("prevLink"):
                meta["prevLink"] = links["prevLink"]
        return payload

    def _post(
        self,
        endpoint: str,
        params: Optional[Dict[str, Any]] = None,
        data: Optional[Dict[str, Any]] = None,
        json_data: Optional[Dict[str, Any]] = None,
        files: Optional[Dict[str, Any]] = None,
    ) -> Union[Dict[str, Any], str]:
        """
        Execute a POST request to the Follow Up Boss API.

        This method handles POST requests with support for JSON data, form data,
        and file uploads. It automatically handles content-type headers and
        provides flexible response parsing.

        Args:
            endpoint: The API endpoint path (without base URL).
                     Example: "people", "deals", "notes"
            params: Optional URL query parameters to include in the request.
            data: Optional form data for the request body. Used for form-encoded requests.
                 Cannot be used together with json_data.
            json_data: Optional JSON data for the request body. Used for JSON API requests.
                      Cannot be used together with data.
            files: Optional files to upload. When provided, Content-Type header
                  is automatically set for multipart/form-data.

        Returns:
            A dictionary containing the parsed JSON response from the API,
            or a string containing the response text if JSON parsing fails.
            Returns empty dict for non-JSON responses like 204 No Content.

        Raises:
            FollowUpBossApiException: If the API returns an error status code
                                    or if there's a network/connection issue.

        Example:
            # JSON request
            response = client._post("people", json_data={"name": "John Doe"})

            # File upload
            with open("document.pdf", "rb") as f:
                response = client._post("attachments", files={"file": f})
        """
        response = self._request(
            "POST", endpoint, params=params, data=data, json=json_data, files=files
        )
        try:
            json_response = response.json()
            payload: Dict[str, Any] = (
                json_response if isinstance(json_response, dict) else {}
            )
            if self._last_rate_limit is not None:
                payload.setdefault("_rateLimit", self._last_rate_limit)
            # Attach pagination links when present
            links = self._extract_pagination_links(response)
            if links:
                meta = cast(Dict[str, Any], payload.get("_metadata", {}))
                payload.setdefault("_metadata", meta)
                if "nextLink" not in meta and links.get("nextLink"):
                    meta["nextLink"] = links["nextLink"]
                if "prevLink" not in meta and links.get("prevLink"):
                    meta["prevLink"] = links["prevLink"]
            return payload
        except requests.exceptions.JSONDecodeError:
            # Handle cases where response might not be JSON (e.g., 204 No Content)
            return response.text

    def _put(
        self,
        endpoint: str,
        data: Optional[Dict[str, Any]] = None,
        json_data: Optional[Dict[str, Any]] = None,
        files: Optional[Dict[str, Any]] = None,
    ) -> Union[Dict[str, Any], str]:
        """
        Execute a PUT request to the Follow Up Boss API.

        This method handles PUT requests for updating existing resources.
        It supports JSON data, form data, and file uploads with automatic
        content-type handling and flexible response parsing.

        Args:
            endpoint: The API endpoint path (without base URL).
                     Example: "people/123", "deals/456", "notes/789"
            data: Optional form data for the request body. Used for form-encoded requests.
                 Cannot be used together with json_data.
            json_data: Optional JSON data for the request body. Used for JSON API requests.
                      This is the most common format for PUT requests.
            files: Optional files to upload. When provided, Content-Type header
                  is automatically set for multipart/form-data.

        Returns:
            A dictionary containing the parsed JSON response from the API,
            or a string containing the response text if JSON parsing fails.
            Many PUT requests return the updated resource data.

        Raises:
            FollowUpBossApiException: If the API returns an error status code
                                    or if there's a network/connection issue.

        Example:
            # Update a person's information
            response = client._put("people/123", json_data={
                "name": "Jane Doe",
                "email": "jane.doe@example.com"
            })
        """
        response = self._request(
            "PUT", endpoint, data=data, json=json_data, files=files
        )
        try:
            json_response = response.json()
            payload: Dict[str, Any] = (
                json_response if isinstance(json_response, dict) else {}
            )
            if self._last_rate_limit is not None:
                payload.setdefault("_rateLimit", self._last_rate_limit)
            links = self._extract_pagination_links(response)
            if links:
                meta = cast(Dict[str, Any], payload.get("_metadata", {}))
                payload.setdefault("_metadata", meta)
                if "nextLink" not in meta and links.get("nextLink"):
                    meta["nextLink"] = links["nextLink"]
                if "prevLink" not in meta and links.get("prevLink"):
                    meta["prevLink"] = links["prevLink"]
            return payload
        except requests.exceptions.JSONDecodeError:
            return response.text

    def _delete(
        self,
        endpoint: str,
        data: Optional[Dict[str, Any]] = None,
        json_data: Optional[Dict[str, Any]] = None,
    ) -> Union[Dict[str, Any], str]:
        """
        Execute a DELETE request to the Follow Up Boss API.

        This method handles DELETE requests for removing resources from the API.
        It properly handles the common case where DELETE requests return 204 No Content
        with no response body, as well as cases where deletion information is returned.

        Args:
            endpoint: The API endpoint path (without base URL).
                     Example: "people/123", "deals/456", "notes/789"
            data: Optional form data for the request body. Rarely used with DELETE.
            json_data: Optional JSON data for the request body. Some DELETE endpoints
                      may require additional parameters for conditional deletion.

        Returns:
            A dictionary containing the parsed JSON response from the API,
            a string containing the response text, or an empty string for
            204 No Content responses (which is the most common for DELETE requests).

        Raises:
            FollowUpBossApiException: If the API returns an error status code
                                    or if there's a network/connection issue.

        Example:
            # Delete a person
            result = client._delete("people/123")

            # Conditional delete with parameters
            result = client._delete("deals/456", json_data={"reason": "duplicate"})

        Note:
            Most successful DELETE requests return HTTP 204 (No Content) with an empty
            response body, which this method handles by returning an empty string.
        """
        response = self._request("DELETE", endpoint, data=data, json=json_data)
        # DELETE often returns 204 No Content, which is not valid JSON
        if response.status_code == 204:
            return ""
        try:
            json_response = response.json()
            payload: Dict[str, Any] = (
                json_response if isinstance(json_response, dict) else {}
            )
            if self._last_rate_limit is not None:
                payload.setdefault("_rateLimit", self._last_rate_limit)
            links = self._extract_pagination_links(response)
            if links:
                meta = cast(Dict[str, Any], payload.get("_metadata", {}))
                payload.setdefault("_metadata", meta)
                if "nextLink" not in meta and links.get("nextLink"):
                    meta["nextLink"] = links["nextLink"]
                if "prevLink" not in meta and links.get("prevLink"):
                    meta["prevLink"] = links["prevLink"]
            return payload
        except requests.exceptions.JSONDecodeError:
            return response.text
