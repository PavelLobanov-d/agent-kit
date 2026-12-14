# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

## Before exploring, read these

- **`GLOSSARY.md`** in the current case folder (`cases/<case>/`), and
- **`GLOSSARY-MAP.md`** at the repo root if it exists: it points at one `GLOSSARY.md` per case. Read each one relevant to the topic.
- **`docs/adr/`** at the repo root, and **`cases/<case>/docs/adr/`** in the current case: read ADRs that touch the area you're about to work in.

If any of these files don't exist, **proceed silently**. Don't flag their absence; don't suggest creating them upfront. The `/domain-modeling` skill (reached via `/grill-with-docs` and `/improve-codebase-architecture`) creates them lazily when terms or decisions actually get resolved.

## File structure

Each case is a bounded context with its own glossary, discussion docs, and ADRs. The repo root holds what every case shares: skills, settings, pipeline, and system-wide decisions.

```
/
├── GLOSSARY-MAP.md                    ← optional: points at one glossary per case
├── docs/adr/                          ← system-wide decisions
└── cases/
    ├── process-panel/
    │   ├── GLOSSARY.md
    │   ├── docs/                      ← discussion
    │   └── docs/adr/                  ← case-specific decisions
    └── other-case/
        ├── GLOSSARY.md
        ├── docs/
        └── docs/adr/
```

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in the case's `GLOSSARY.md`. Don't drift to synonyms the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, that's a signal: either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-0007 (event-sourced orders), but worth reopening because…_
