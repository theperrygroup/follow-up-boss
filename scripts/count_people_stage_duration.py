"""Hephaestus ad-hoc script.

@file scripts/count_people_stage_duration.py
@purpose One-off or research script; not part of published wheel surface.
@connections Follow Up Boss API as used in-script
@owner Python SDK / scripts
@last-reviewed 2026-05-15
"""

"""
Ad-hoc: count people in a given lead stage whose *time in current stage* lies in
(days_min, days_max) with strict inequality (default 14 < days < 180).

Follow Up Boss REST behavior (verified 2026-05-12 against live /people + allFields):
  - ``GET /v1/people`` supports ``stage=<stage name>`` (see official /people docs).
  - Person records include ``stage``, ``stageId`` but **no** ``stageUpdated`` /
    ``enteredStageAt`` / equivalent on ``fields=allFields``.
  - ``GET /v1/events`` documents that many lead events are **not** exposed via API;
    the documented ``type`` filter list does **not** include stage transitions, so
    historical "entered this stage at" is **not** reconstructable from REST alone.

Therefore this script:
  1) Resolves the canonical stage name via ``GET /v1/stages`` (case-insensitive match).
  2) Pages ``GET /v1/people?stage=...`` and reports **total people currently in that stage**.
  3) Prints a clear **blocker** for the duration-filtered count and documents how you
     would re-run if FUB later exposes an entry timestamp (or you maintain webhooks).

Reads ``FOLLOW_UP_BOSS_API_KEY`` (+ optional X-System headers) from repo-root ``.env``
or ``apps/api/.dev.vars``. Never prints secrets.

Usage:
    python3 scripts/count_people_stage_duration.py
    python3 scripts/count_people_stage_duration.py --stage-label "Met With Customer"
"""
from __future__ import annotations

import argparse
import asyncio
import logging
import os
import sys
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import httpx
from dotenv import load_dotenv

LOG = logging.getLogger("count_people_stage_duration")

BASE_URL = "https://api.followupboss.com/v1"
PAGE_LIMIT = 100
RETRY_STATUSES = {429, 500, 502, 503, 504}
MAX_RETRIES = 6


def _load_env() -> None:
    repo_root = Path(__file__).resolve().parent.parent
    for path in (
        repo_root / ".env",
        repo_root / "apps" / "api" / ".env",
        repo_root / "apps" / "api" / ".dev.vars",
    ):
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
            ra = resp.headers.get("Retry-After")
            sleep_for = float(ra) if ra else delay
            LOG.warning(
                "status %s (attempt %d); sleeping %.1fs",
                resp.status_code,
                attempt,
                sleep_for,
            )
            await asyncio.sleep(sleep_for)
            delay = min(delay * 2, 30)
            continue
        if resp.status_code >= 400:
            text_excerpt = resp.text[:200].replace("\n", " ")
            raise RuntimeError(f"HTTP {resp.status_code}: {text_excerpt}")
        return resp.json()  # type: ignore[no-any-return]
    raise RuntimeError("exhausted retries")


def _resolve_stage_name(
    stages_payload: Dict[str, object], label: str
) -> Tuple[str, Optional[int]]:
    raw = stages_payload.get("stages")
    if not isinstance(raw, list):
        raise RuntimeError("unexpected /stages shape: missing stages[]")
    needle = label.strip().lower()
    matches: List[Tuple[str, int]] = []
    for row in raw:
        if not isinstance(row, dict):
            continue
        name = row.get("name")
        sid = row.get("id")
        if not isinstance(name, str) or not isinstance(sid, int):
            continue
        if needle in name.lower():
            matches.append((name, sid))
    if len(matches) == 1:
        return matches[0][0], matches[0][1]
    if not matches:
        raise RuntimeError(
            f"no stage name containing {label!r}; refine --stage-label or inspect GET /v1/stages"
        )
    names = [m[0] for m in matches]
    raise RuntimeError(
        f"ambiguous stage label {label!r}; candidates={names!r} — pick an exact ``--stage-name``"
    )


async def _page_people_in_stage(
    client: httpx.AsyncClient, stage_name: str
) -> Tuple[int, Optional[int]]:
    """Return (row_count, first_page_total_hint)."""
    params: Dict[str, object] = {
        "stage": stage_name,
        "limit": PAGE_LIMIT,
        "fields": "id,stage",
        "includeTrash": "false",
        "includeUnclaimed": "true",
    }
    next_link: Optional[str] = None
    ids: List[int] = []
    total_hint: Optional[int] = None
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
            if isinstance(person, dict):
                pid = person.get("id")
                if isinstance(pid, int):
                    ids.append(pid)
        meta = payload.get("_metadata") if isinstance(payload, dict) else None
        meta_dict = meta if isinstance(meta, dict) else {}
        if total_hint is None:
            th = meta_dict.get("total")
            if isinstance(th, int):
                total_hint = th
        LOG.info(
            "people page %d: batch=%d running_ids=%d total_hint=%s",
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
        params["offset"] = int(params.get("offset", 0)) + PAGE_LIMIT
    return len(ids), total_hint


async def _main_async(stage_label: str, days_min: int, days_max: int) -> int:
    api_key = os.getenv("FOLLOW_UP_BOSS_API_KEY")
    if not api_key:
        LOG.error("missing FOLLOW_UP_BOSS_API_KEY; load .env or export the variable")
        return 2

    headers = _build_headers()
    auth = httpx.BasicAuth(api_key, "")
    timeout = httpx.Timeout(60.0, connect=15.0)

    async with httpx.AsyncClient(headers=headers, auth=auth, timeout=timeout) as client:
        stages = await _request_json(client, "GET", f"{BASE_URL}/stages")
        canonical, stage_id = _resolve_stage_name(stages, stage_label)
        LOG.info("resolved stage %r -> %r (id=%s)", stage_label, canonical, stage_id)

        count, total_hint = await _page_people_in_stage(client, canonical)

    print("\n=== Hephaestus — stage cohort (FUB REST) ===")
    print(f"stage_label_query : {stage_label!r}")
    print(f"stage_name_api    : {canonical!r}")
    print(f"stage_id          : {stage_id}")
    print(f"people_paged      : {count}")
    print(f"_metadata.total   : {total_hint} (hint from first page; should match people_paged)")
    if total_hint is not None and total_hint != count:
        print(
            f"WARNING: total_hint ({total_hint}) != people_paged ({count}) — investigate pagination."
        )

    print("\n--- Duration filter (requested) ---")
    print(f"Target interval   : {days_min} < days_in_current_stage < {days_max} (strict)")
    print(
        "Interpretation    : each ``day`` would be full 24h elapsed "
        "``floor((now_utc - entered_stage_utc).total_seconds() / 86400)`` "
        "if ``entered_stage_utc`` existed; calendar-date deltas in a specific "
        "timezone would differ at boundaries (not applicable until FUB exposes a timestamp)."
    )
    print("EXACT COUNT       : **not available via public REST** (no entered-stage timestamp on person;")
    print("                    ``GET /v1/events`` does not expose stage-change history per FUB docs).")
    print("\nClosest supported approaches:")
    print(
        "  • FUB Smart List + ``GET /v1/people`` with the account’s smart-list query param "
        "(official docs: ``smartListId``; Hephaestus Worker uses ``listId``) if FUB evaluates "
        "time-in-stage server-side."
    )
    print("  • Continuous ``peopleStageUpdated`` webhooks → your own append-only log (this repo’s")
    print("    ISA Worker uses ``lead_stage_events`` for the funnel — not a full-account mirror).")
    print(f"\nPartial metric    : **{count}** people currently in stage {canonical!r} (no duration filter).")
    print("\nRe-run:")
    print(
        "  python3 scripts/count_people_stage_duration.py "
        f'--stage-label {stage_label!r} --days-min {days_min} --days-max {days_max}'
    )
    return 0


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    p = argparse.ArgumentParser(description="Stage cohort helper (Hephaestus / FUB REST).")
    p.add_argument(
        "--stage-label",
        default="Met With Customer",
        help="Substring matched case-insensitively against GET /v1/stages names (must be unique).",
    )
    p.add_argument("--days-min", type=int, default=14, help="Exclusive lower bound (documentation).")
    p.add_argument("--days-max", type=int, default=180, help="Exclusive upper bound (documentation).")
    args = p.parse_args()
    try:
        rc = asyncio.run(_main_async(args.stage_label, args.days_min, args.days_max))
    except Exception as exc:
        LOG.error("%s: %s", type(exc).__name__, exc)
        rc = 1
    sys.exit(rc)


if __name__ == "__main__":
    _load_env()
    main()
