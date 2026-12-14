# agent-kit

Набор инструментов и конфигураций для работы с кодирующими агентами.

## Скиллы

Скиллы лежат в `.agents/skills/`. Источник и порядок обновления описаны в
`.agents/skills/README.md`.

## Подключение к агентам

OpenCode читает `.agents/skills/` напрямую. Настройка не нужна.

Claude Code читает `.claude/skills`. Это ссылка на `.agents/skills`, чтобы не
дублировать файлы.

Папку `.claude/skills` в git не добавляем. Её создают локально одной командой.

### Windows

```powershell
cmd /c "mklink /J .claude\skills .agents\skills"
```

Junction не требует прав администратора. Обычный симлинк требует включённый
Developer Mode.

### macOS и Linux

```bash
mkdir -p .claude
ln -s ../.agents/skills .claude/skills
```
