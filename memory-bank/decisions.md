# Architectural Decisions

**Codename:** Hephaestus

## Template for new entries:
### YYYY-MM-DD: [Decision Title]
**Decided:** [What was chosen]
**Reason:** [Why]
**Rejected alternatives:** [What was NOT chosen and why]
**Do not suggest:** [Explicit instruction to Cursor]

---

### 2026-04-25: Project codename Hephaestus
**Decided:** This repository is identified everywhere as **Hephaestus** (docs, rules, memory-bank, package metadata description).
**Reason:** Single internal name for the project while keeping the PyPI distribution name `follow-up-boss` unchanged.
**Rejected alternatives:** Renaming the PyPI package to match the codename (would break installs and imports).
**Do not suggest:** Dropping the codename from new docs or referring to the repo only by the folder name when a human-facing label is appropriate.

---

### 2026-04-25: README and Cursor rules match Python client reality
**Decided:** README states clearly that **theperrygroup/follow-up-boss** is the canonical remote for *this* codebase (not a parallel “effort elsewhere”). `.cursorrules` and `memory-bank/techContext.md` describe the Python `follow_up_boss` / `tests` layout and stack, not Node/Express/Prisma.
**Reason:** Avoid misleading contributors and assistants about repo identity and technology.
**Rejected alternatives:** Leaving a Node-oriented `.cursorrules` “for future app work” (would contradict the actual repository contents).
**Do not suggest:** Reintroducing an Express/`src/` stack description for this repo without an explicit project scope change.

---

### 2026-04-25: Memory-bank canonical remote references corrected
**Decided:** Memory-bank files must use **theperrygroup/follow-up-boss** as the canonical GitHub remote; **Hephaestus** remains an internal codename only.
**Reason:** Contradictory remote names in internal docs cause contributor confusion and conflict with actual git configuration.
**Rejected alternatives:** Keeping a codename-based remote alias in memory-bank while using `theperrygroup/follow-up-boss` in README and package metadata.
**Do not suggest:** Treating the internal codename as a separate repository remote unless the repository is explicitly renamed.

---

### 2026-04-25: Personal private `origin` plus org `upstream`
**Decided:** This checkout uses **`origin` → johnbarry-tpg/follow-up-boss** (private, full history pushed) and **`upstream` → theperrygroup/follow-up-boss** for optional fetch/merge or cross-repo PRs. README and `pyproject.toml` continue to link **theperrygroup/follow-up-boss** unless a deliberate publication change is requested.
**Reason:** Satisfies a personal private GitHub home for day-to-day pushes while preserving a clear path to stay aligned with the organization repository.
**Rejected alternatives:** Replacing all README/pyproject URLs with the personal repo without an explicit product decision (would confuse PyPI users if the “official” repo stays under the org).
**Do not suggest:** Removing `upstream` or force-pushing to it from this workspace without explicit instruction.
