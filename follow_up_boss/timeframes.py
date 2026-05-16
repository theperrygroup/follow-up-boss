"""
API bindings for Follow Up Boss Timeframes endpoint.

@file follow_up_boss/timeframes.py
@purpose Hephaestus follow-up-boss — see existing module prose above/below.
@connections tests/ and follow_up_boss/ peers
@owner Python SDK
@last-reviewed 2026-05-15
"""

import logging
from typing import Any, Dict, Optional

from .client import FollowUpBossApiClient

logger = logging.getLogger(__name__)


class Timeframes:
    """
    Provides access to the Timeframes endpoint of the Follow Up Boss API.
    This endpoint likely lists predefined timeframes used in reporting or filtering.
    """

    def __init__(self, client: FollowUpBossApiClient):
        """
        Initializes the Timeframes resource.

        Args:
            client: An instance of the FollowUpBossApiClient.
        """
        self.client = client

    def list_timeframes(self, **kwargs: Any) -> Dict[str, Any]:
        """
        Retrieves a list of available timeframes.

        Args:
            **kwargs: Additional query parameters if any are supported.

        Returns:
            A dictionary containing the list of timeframes.
        """
        params: Dict[str, Any] = {}
        params.update(kwargs)

        return self.client._get("timeframes", params=params)
