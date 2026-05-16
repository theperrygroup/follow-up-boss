"""Hephaestus ad-hoc script.

@file scripts/mean_calls_by_source.py
@purpose One-off or research script; not part of published wheel surface.
@connections Follow Up Boss API as used in-script
@owner Python SDK / scripts
@last-reviewed 2026-05-15
"""

"""
Ad-hoc: mean total calls per lead for source == "Zillow Preferred".

Usage:
    python3 scripts/mean_calls_by_source.py [--source "Zillow Preferred"] [--concurrency 12]

Reads FOLLOW_UP_BOSS_API_KEY (and optional X-System / X-System-Key) from .env
in the repo root or from apps/api/.dev.vars. The key is never printed.

Approach:
    1. Page GET /v1/people?source=<URL-encoded source>&fields=id to collect person IDs.
    2. Fan out at high concurrency to GET /v1/calls?personId=<id>&limit=1; read
       _metadata.total when present, otherwise count via pagination.
    3. Compute mean = sum(totals) / N.
"""
from __future__ import annotations

import argparse
import asyncio
import logging
import os
import sys
import time
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import httpx
from dotenv import load_dotenv

LOG = logging.getLogger("mean_calls_by_source")

BASE_URL = "https://api.followupboss.com/v1"
DEFAULT_SOURCE = "Zillow Preferred"
PAGE_LIMIT = 100  # FUB max page size for /people
RETRY_STATUSES = {429, 500, 502, 503, 504}
MAX_RETRIES = 6


def _load_env() -> None:
    """Load env from repo root .env first, then apps/api/.dev.vars as fallback."""
    repo_root = Path(__file__).resolve().parent.parent
    candidates = [
        repo_root / ".env",
        repo_root / "apps" / "api" / ".env",
        repo_root / "apps" / "api" / ".dev.vars",
    ]
    for path in candidates:
        if path.exists():
            load_dotenv(path, override=False)


def _build_headers() -> Dict[str, str]:
    headers = {"Accept": "application/json", "Content-Type": "application/json"}
    x_system = os.getenv("FOLLOW_UP_BOSS_X_SYSTEM") or os.getenv("X_SYSTEM")
    x_system_key = os.getenv("FOLLOW_UP_BOSS_X_SYSTEM_KEY") or os.getenv("X_SYSTEM_KEY")
    if x_system:
        headers["X-System"] = x_system
    if x_system_key:
        headers["X-System-Key"] = x_system_key
    return headers


async def _request_json(
    client: httpx.AsyncClient,
    method: str,
    url: str,
    *,
    params: Optional[Dict[str, object]] = None,
) -> Dict[str, object]:
    """Issue a request with bounded retry/backoff on 429/5xx, return parsed JSON."""
    delay = 1.0
    for attempt in range(1, MAX_RETRIES + 1):
        try:
            resp = await client.request(method, url, params=params)
        except (httpx.RequestError, httpx.HTTPError) as exc:
            if attempt == MAX_RETRIES:
                raise
            LOG.warning("network error (attempt %d): %s", attempt, type(exc).__name__)
            await asyncio.sleep(delay)
            delay = min(delay * 2, 30)
            continue
        if resp.status_code in RETRY_STATUSES:
            retry_after = resp.headers.get("Retry-After")
            sleep_for = float(retry_after) if retry_after else delay
            LOG.warning(
                "status %s on %s (attempt %d); sleeping %.1fs",
                resp.status_code,
                resp.url.path,
                attempt,
                sleep_for,
            )
            await asyncio.sleep(sleep_for)
            delay = min(delay * 2, 30)
            continue
        if resp.status_code >= 400:
            text_excerpt = resp.text[:200].replace("\n", " ")
            raise RuntimeError(
                f"HTTP {resp.status_code} on {resp.url.path}: {text_excerpt}"
            )
        return resp.json()
    raise RuntimeError(f"exhausted retries on {url}")


async def fetch_person_ids(
    client: httpx.AsyncClient, source: str
) -> List[int]:
    """Page through /people filtered by source, return all person IDs."""
    ids: List[int] = []
    params: Dict[str, object] = {
        "source": source,
        "limit": PAGE_LIMIT,
        "offset": 0,
        "fields": "id",
        "includeTrash": "false",
        "includeUnclaimed": "true",
    }
    next_link: Optional[str] = None
    page = 0
    while True:
        page += 1
        if next_link:
            payload = await _request_json(client, "GET", next_link)
        else:
            payload = await _request_json(
                client, "GET", f"{BASE_URL}/people", params=params
            )
        people = payload.get("people") if isinstance(payload, dict) else None
        if not isinstance(people, list):
            people = []
        for person in people:
            pid = person.get("id") if isinstance(person, dict) else None
            if isinstance(pid, int):
                ids.append(pid)
        meta = payload.get("_metadata") if isinstance(payload, dict) else None
        meta_dict = meta if isinstance(meta, dict) else {}
        total_hint = meta_dict.get("total")
        LOG.info(
            "people page %d: got %d (running %d, total hint=%s)",
            page,
            len(people),
            len(ids),
            total_hint,
        )
        next_link_candidate = meta_dict.get("nextLink")
        if isinstance(next_link_candidate, str) and next_link_candidate:
            next_link = next_link_candidate
            continue
        if len(people) < PAGE_LIMIT:
            break
        next_link = None
        params["offset"] = int(params["offset"]) + PAGE_LIMIT
    return ids


async def count_calls_for_person(
    client: httpx.AsyncClient, person_id: int
) -> int:
    """Return total calls for a person. Prefer _metadata.total, fall back to paging."""
    payload = await _request_json(
        client,
        "GET",
        f"{BASE_URL}/calls",
        params={"personId": person_id, "limit": 1},
    )
    meta = payload.get("_metadata") if isinstance(payload, dict) else None
    if isinstance(meta, dict):
        total = meta.get("total")
        if isinstance(total, int):
            return total
    calls = payload.get("calls") if isinstance(payload, dict) else None
    count = len(calls) if isinstance(calls, list) else 0
    next_link = meta.get("nextLink") if isinstance(meta, dict) else None
    while isinstance(next_link, str) and next_link:
        page = await _request_json(client, "GET", next_link)
        page_calls = page.get("calls") if isinstance(page, dict) else None
        count += len(page_calls) if isinstance(page_calls, list) else 0
        page_meta = page.get("_metadata") if isinstance(page, dict) else None
        next_link = page_meta.get("nextLink") if isinstance(page_meta, dict) else None
    return count


async def gather_call_counts(
    client: httpx.AsyncClient,
    person_ids: List[int],
    *,
    concurrency: int,
) -> Dict[int, int]:
    """Fan out per-person call-count fetches with bounded concurrency."""
    sem = asyncio.Semaphore(concurrency)
    results: Dict[int, int] = {}
    completed = 0
    total = len(person_ids)
    last_log = time.monotonic()

    async def _worker(pid: int) -> Tuple[int, Optional[int], Optional[str]]:
        async with sem:
            try:
                count = await count_calls_for_person(client, pid)
                return pid, count, None
            except Exception as exc:
                return pid, None, f"{type(exc).__name__}: {exc}"

    tasks = [asyncio.create_task(_worker(pid)) for pid in person_ids]
    errors: List[str] = []
    for fut in asyncio.as_completed(tasks):
        pid, count, err = await fut
        completed += 1
        if err is not None:
            errors.append(f"person {pid}: {err}")
        elif count is not None:
            results[pid] = count
        now = time.monotonic()
        if now - last_log >= 5 or completed == total:
            LOG.info("progress: %d / %d (errors=%d)", completed, total, len(errors))
            last_log = now
    if errors:
        LOG.warning("encountered %d errors fetching call counts", len(errors))
        for line in errors[:10]:
            LOG.warning("  %s", line)
    return results


async def main_async(source: str, concurrency: int) -> int:
    api_key = os.getenv("FOLLOW_UP_BOSS_API_KEY")
    if not api_key:
        LOG.error(
            "missing FOLLOW_UP_BOSS_API_KEY in environment / .env files; aborting"
        )
        return 2

    headers = _build_headers()
    auth = httpx.BasicAuth(api_key, "")
    timeout = httpx.Timeout(30.0, connect=10.0)
    limits = httpx.Limits(max_connections=concurrency * 2, max_keepalive_connections=concurrency)

    async with httpx.AsyncClient(
        headers=headers, auth=auth, timeout=timeout, limits=limits
    ) as client:
        LOG.info("fetching person IDs for source=%r ...", source)
        ids = await fetch_person_ids(client, source)
        n = len(ids)
        LOG.info("collected %d person IDs", n)
        if n == 0:
            print("\n=== RESULT ===")
            print(f"source           : {source}")
            print(f"N (people)       : 0")
            print(f"sum (calls)      : 0")
            print(f"mean (calls/lead): n/a (empty cohort)")
            return 0
        unique_ids = sorted(set(ids))
        if len(unique_ids) != n:
            LOG.info("deduplicated %d -> %d unique person IDs", n, len(unique_ids))
        LOG.info("fetching call counts at concurrency=%d ...", concurrency)
        counts = await gather_call_counts(client, unique_ids, concurrency=concurrency)

    answered = len(counts)
    total_calls = sum(counts.values())
    mean = (total_calls / answered) if answered else float("nan")
    nonzero = sum(1 for v in counts.values() if v > 0)
    max_calls = max(counts.values()) if counts else 0
    min_calls = min(counts.values()) if counts else 0

    print("\n=== RESULT ===")
    print(f"source                  : {source}")
    print(f"N (people, queried)     : {len(unique_ids)}")
    print(f"N (people, answered)    : {answered}")
    print(f"sum (total calls)       : {total_calls}")
    print(f"mean (calls / lead)     : {mean:.4f}")
    print(f"people with >=1 call    : {nonzero}")
    print(f"min / max calls per lead: {min_calls} / {max_calls}")
    if answered != len(unique_ids):
        print(
            f"NOTE: {len(unique_ids) - answered} persons excluded due to fetch errors"
        )
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", default=DEFAULT_SOURCE)
    parser.add_argument("--concurrency", type=int, default=12)
    parser.add_argument("--verbose", action="store_true")
    args = parser.parse_args()

    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
    )
    _load_env()
    try:
        return asyncio.run(main_async(args.source, args.concurrency))
    except KeyboardInterrupt:
        LOG.error("interrupted")
        return 130
    except Exception as exc:
        LOG.error("fatal: %s: %s", type(exc).__name__, exc)
        return 1


if __name__ == "__main__":
    sys.exit(main())
