# AgentKit

Общий harness для проектов: корень задаёт skills, настройки и pipeline, общие для
всех проектов.

## Кейсы

Работа ведётся кейсами. Один кейс — одна папка в `cases/`, со своим словарём
(`GLOSSARY.md`) и своим обсуждением (`docs/`). Текущий кейс:
`cases/process-panel/`.

## Agent skills

### Issue tracker

Issues and specs live as GitHub issues in `PavelLobanov-d/agent-kit`. See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical triage roles use the default label strings. See `docs/agents/triage-labels.md`.

### Domain docs

Multi-context: each case under `cases/` has its own `GLOSSARY.md`. See `docs/agents/domain.md`.
