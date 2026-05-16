"""
API bindings for Follow Up Boss Identity endpoint.

@file follow_up_boss/identity.py
@purpose Hephaestus follow-up-boss — see existing module prose above/below.
@connections tests/ and follow_up_boss/ peers
@owner Python SDK
@last-reviewed 2026-05-15
"""

import logging
from typing import Any, Dict

from .client import FollowUpBossApiClient

logger = logging.getLogger(__name__)


class Identity:
    """
    Provides access to the Identity endpoint of the Follow Up Boss API.
    This typically returns information about the authenticated API key and account.
    """

    def __init__(self, client: FollowUpBossApiClient):
        """
        Initializes the Identity resource.

        Args:
            client: An instance of the FollowUpBossApiClient.
        """
        self.client = client

    def get_identity(self) -> Dict[str, Any]:
        """
        Retrieves identity information associated with the API key.

        Returns:
            A dictionary containing identity information.
        """
        return self.client._get("identity")
