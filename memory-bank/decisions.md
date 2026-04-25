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
