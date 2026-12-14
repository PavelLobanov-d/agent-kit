# process-panel

Панель запущенных локальных dev-серверов для Windows.

## Запуск

```powershell
cd cases/process-panel
npm install
npm start
```

Корень поиска по умолчанию — `C:\Users\ploba\source\repos`. Другой задаётся флагом:

```powershell
npm start -- --root D:\work
```

## Клавиши

- `↑` `↓` — выбор строки.
- `k` — остановка: второе нажатие `k` или `Enter` подтверждает, `Esc` отменяет.
- `r` — обновить сейчас.
- `q` — выход.

Список обновляется каждые 2 секунды.

## Тесты

```powershell
npm test
npm run test:integration
npm run typecheck
```

`npm test` проверяет панель на фикстурах. `npm run test:integration` поднимает
настоящий `npm run dev` во временном проекте и проверяет обнаружение и остановку.

## Что попадает в список

Проект считается запущенным, если процесс `node.exe` слушает TCP-порт, имеет
предка `npm run dev` и лежит внутри корня. Проект определяется по пути
исполняемого файла в `CommandLine` (см. `docs/adr/0001-discover-project-by-command-line.md`).

## Ограничения

- Только Windows.
- Dev-скрипт должен запускать бинарник из `node_modules` (`next`, `vite`,
  `react-scripts` и подобные). Скрипт вида `node server.js` с относительным путём
  проект не даёт найти: Windows не отдаёт рабочую папку чужого процесса.
- Остановка принудительная (`taskkill /T /F`), dev-сервер не успевает закрыть
  соединения.
