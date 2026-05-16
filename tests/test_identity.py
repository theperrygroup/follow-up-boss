"""

Test the Identity API.

@file tests/test_identity.py
@purpose Hephaestus follow-up-boss — see existing module prose above/below.
@connections tests/ and follow_up_boss/ peers
@owner Python SDK
@last-reviewed 2026-05-15
"""

import os

import pytest

from follow_up_boss.client import FollowUpBossApiClient
from follow_up_boss.identity import Identity

pytestmark = pytest.mark.integration  # Mark all tests in this module as integration


@pytest.fixture
def client():
    """Create a Follow Up Boss API client for testing."""
    return FollowUpBossApiClient(
        api_key=os.getenv("FOLLOW_UP_BOSS_API_KEY"),
        x_system=os.getenv("X_SYSTEM"),
        x_system_key=os.getenv("X_SYSTEM_KEY"),
    )


@pytest.fixture
def identity(client):
    """Create an Identity instance for testing."""
    return Identity(client)


def test_get_identity(identity):
    """Test getting identity information."""
    response = identity.get_identity()

    # Print response for debugging
    print("Response:", response)

    # Check basic structure of the response
    assert isinstance(response, dict)
    assert "account" in response
    assert "user" in response

    # Check account data
    assert "id" in response["account"]
    assert "name" in response["account"]

    # Check user data
    assert "id" in response["user"]
    assert "email" in response["user"]
