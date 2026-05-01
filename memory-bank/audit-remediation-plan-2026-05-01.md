# Remediation plan — AUD-001 through AUD-011 (2026-05-01)

**Source:** [audit-2026-05-01.md](audit-2026-05-01.md). No P0/P1 findings.

## Priority order

1. **P2** (correctness / contract alignment)
2. **P3** (tooling, docs, CI, ergonomics)

---

## P2 — Ship first

### AUD-002 — Fix failing pond test (`StopIteration` on `time.time` mock)

| Field | Detail |
|-------|--------|
| **Files** | [tests/test_enhanced_people.py](tests/test_enhanced_people.py); optionally [follow_up_boss/enhanced_people.py](follow_up_boss/enhanced_people.py) only if product wants fewer `time.time()` calls during logging |
| **Minimal change** | Replace finite `side_effect=[1000.0, 1003.0]` with a callable / sufficient iterator so logging’s internal `time.time()` calls do not exhaust the mock |
| **Tests** | `pytest tests/test_enhanced_people.py::TestEnhancedPeopleGetByPond::test_get_by_pond_successful_extraction`; full suite with `pip install -e ".[dev]"` |
| **Deploy** | None |

### AUD-004 — Align QA summary SQL with active-ISA roster contract

| Field | Detail |
|-------|--------|
| **Files** | [apps/api/src/services/qa-summary.ts](apps/api/src/services/qa-summary.ts) |
| **Minimal change** | Add `AND src.active = 1` and `AND i.active = 1` on both `INNER JOIN isas` clauses (mirror [receiving-agent-leaderboard.ts](apps/api/src/services/receiving-agent-leaderboard.ts)) |
| **Tests** | [apps/api/test/qa-summary.test.ts](apps/api/test/qa-summary.test.ts) — assert inactive ISA rows excluded |
| **Deploy** | **`deploy:api`** |

### AUD-007 — Configurable FUB app base (“Open in FUB”)

| Field | Detail |
|-------|--------|
| **Files** | [apps/web/src/lib/fub.ts](apps/web/src/lib/fub.ts), [.env.example](.env.example), [DEPLOY.md](DEPLOY.md) or [README.md](README.md) |
| **Minimal change** | `import.meta.env.VITE_FUB_APP_BASE ?? "https://theperry2.followupboss.com"` |
| **Tests** | Optional `vi.stubEnv` |
| **Deploy** | **`deploy:web`** |

---

## P3 — After P2

| ID | Action | Deploy |
|----|--------|--------|
| AUD-001 | Document `pip install -e ".[dev]"` or ADR-narrow pytest `addopts` | None |
| AUD-003 | Clearer pond-membership assertion in test | None |
| AUD-005 | `messageFromUnknown(err)` helper in Worker; replace `(err as Error).message` in stats/index/ai | **`deploy:api`** |
| AUD-006 | Python `verify_fub_webhook_signature` + tests mirroring Worker [verify.test.ts](apps/api/test/verify.test.ts) | PyPI on release |
| AUD-008 | Defer — toolchain upgrade when Vite/plugin stable | None |
| AUD-009 | Add CI workflow: typecheck + npm tests + web vitest + pytest | None |
| AUD-010 | Reword stats route JSDoc (legacy funnel reference) | **`deploy:api`** |
| AUD-011 | `mcp_server.py` use `logging` for missing optional deps | PyPI on release |

---

## Merge verification gate

- `npm run typecheck` && `npm run test` && `npm --workspace apps/web run test`
- `pytest` with dev extras (full green)
- **`deploy:api`** if AUD-004 / AUD-005 / AUD-010 land; **`deploy:web`** if AUD-007 lands
