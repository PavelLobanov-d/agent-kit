import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { stripVTControlCharacters } from 'node:util';
import React from 'react';
import { render } from 'ink-testing-library';
import { App } from '../src/app.ts';
import type { RunningProject } from '../src/discovery.ts';
import { DEFAULT_TIMEOUT_MS, poll, sleep } from './poll.ts';

const h = React.createElement;
const ROOT = 'C:\\Projects';

function todayAt(hours: number, minutes: number): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), hours, minutes);
}

function daysAgoAt(daysAgo: number, hours: number, minutes: number): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, hours, minutes);
}

// Намеренно независимый оракул формата даты, а не дубль продакшен-кода.
function formatOldStart(date: Date): string {
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  return `${day}.${month} ${time}`;
}

function project(overrides: Partial<RunningProject>): RunningProject {
  return {
    pid: 1000,
    absolutePath: 'C:\\Projects\\apps\\web',
    relativePath: 'apps/web',
    ports: [3000],
    startedAt: todayAt(9, 5),
    ...overrides,
  };
}

interface PanelOptions {
  projects?: RunningProject[];
  loadProjects?: (root: string) => Promise<RunningProject[]>;
  stopProcessTree?: (pid: number) => Promise<void>;
  confirmTimeoutMs?: number;
}

function renderPanel(t: TestContext, options: PanelOptions) {
  const stopCalls: number[] = [];
  const loadProjects =
    options.loadProjects ??
    (async () => options.projects ?? []);
  const stopProcessTree = async (pid: number) => {
    stopCalls.push(pid);
    await options.stopProcessTree?.(pid);
  };

  const view = render(
    h(App, {
      root: ROOT,
      loadProjects,
      stopProcessTree,
      confirmTimeoutMs: options.confirmTimeoutMs,
    }),
  );
  t.after(() => view.unmount());

  return { view, stopCalls };
}

function frameText(view: ReturnType<typeof render>): string {
  return stripVTControlCharacters(view.lastFrame() ?? '');
}

async function waitFor(
  view: ReturnType<typeof render>,
  predicate: (text: string) => boolean,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<string> {
  return poll(
    () => {
      const text = frameText(view);
      return predicate(text) ? text : undefined;
    },
    {
      timeoutMs,
      timeoutMessage: () =>
        `Условие не выполнено за ${timeoutMs} мс. Последний кадр:\n${frameText(view)}`,
    },
  );
}

function waitForStopCall(stopCalls: number[]): Promise<boolean> {
  return poll(
    () => (stopCalls.length > 0 ? true : undefined),
    { timeoutMessage: () => `Не дождались: вызов операции Остановки за ${DEFAULT_TIMEOUT_MS} мс` },
  );
}

const DOWN_ARROW = '\u001B[B';
const ESCAPE = '\u001B';
const ENTER = '\r';

async function press(view: ReturnType<typeof render>, input: string): Promise<void> {
  await sleep(20);
  view.stdin.write(input);
  await sleep(50);
}

function twoProjects(oldStartedAt = daysAgoAt(1, 7, 8)): RunningProject[] {
  return [
    project({
      pid: 4100,
      absolutePath: 'C:\\Projects\\apps\\web',
      relativePath: 'apps/web',
      ports: [3000, 3001],
      startedAt: todayAt(9, 5),
    }),
    project({
      pid: 4200,
      absolutePath: 'C:\\Projects\\apps\\api',
      relativePath: 'apps/api',
      ports: [4000],
      startedAt: oldStartedAt,
    }),
  ];
}

test('Строки фикстуры видны с путём, PID, портами и временем старта', async (t) => {
  const oldStartedAt = daysAgoAt(1, 7, 8);
  const { view } = renderPanel(t, { projects: twoProjects(oldStartedAt) });

  const text = await waitFor(view, (frame) => frame.includes('apps/web'));
  assert.match(text, /apps\/web\s+4100\s+3000, 3001\s+09:05/);
  const oldRow = text.split('\n').find((line) => line.includes('apps/api'));
  assert.ok(oldRow, `Строка apps/api не найдена:\n${text}`);
  assert.match(oldRow, /\s4200\s+4000\s/);
  assert.ok(oldRow.trimEnd().endsWith(formatOldStart(oldStartedAt)));
});

test('k показывает подтверждение Остановки выбранной Строки', async (t) => {
  const { view, stopCalls } = renderPanel(t, { projects: twoProjects() });
  await waitFor(view, (frame) => frame.includes('apps/web'));

  await press(view, DOWN_ARROW);
  await press(view, 'k');

  await waitFor(view, (frame) => frame.includes('apps/api: k или Enter — остановить, Esc — отмена'));
  assert.deepEqual(stopCalls, []);
});

test('второй k подтверждает Остановку и вызывает операцию с PID выбранной Строки', async (t) => {
  const { view, stopCalls } = renderPanel(t, { projects: twoProjects() });
  await waitFor(view, (frame) => frame.includes('apps/web'));

  await press(view, DOWN_ARROW);
  await press(view, 'k');
  await waitFor(view, (frame) => frame.includes('apps/api: k или Enter'));
  await press(view, 'k');

  await waitForStopCall(stopCalls);
  assert.deepEqual(stopCalls, [4200]);
});

test('Enter подтверждает Остановку и вызывает операцию с PID выбранной Строки', async (t) => {
  const { view, stopCalls } = renderPanel(t, { projects: twoProjects() });
  await waitFor(view, (frame) => frame.includes('apps/web'));

  await press(view, 'k');
  await waitFor(view, (frame) => frame.includes('apps/web: k или Enter'));
  await press(view, ENTER);

  await waitForStopCall(stopCalls);
  assert.deepEqual(stopCalls, [4100]);
});

test('Esc отменяет подтверждение без вызова операции Остановки', async (t) => {
  const { view, stopCalls } = renderPanel(t, { projects: twoProjects() });
  await waitFor(view, (frame) => frame.includes('apps/web'));

  await press(view, 'k');
  await waitFor(view, (frame) => frame.includes('apps/web: k или Enter'));
  await press(view, ESCAPE);

  await waitFor(view, (frame) => !frame.includes('k или Enter — остановить'));
  await sleep(50);
  assert.deepEqual(stopCalls, []);
});

test('подтверждение истекает само по таймауту без вызова операции Остановки', async (t) => {
  const confirmTimeoutMs = 150;
  const { view, stopCalls } = renderPanel(t, { projects: twoProjects(), confirmTimeoutMs });
  await waitFor(view, (frame) => frame.includes('apps/web'));

  await press(view, 'k');
  await waitFor(view, (frame) => frame.includes('apps/web: k или Enter'));

  await waitFor(
    view,
    (frame) => !frame.includes('k или Enter — остановить'),
    confirmTimeoutMs + 500,
  );
  assert.deepEqual(stopCalls, []);
});

test('пустой список показывает сообщение об отсутствии запущенных проектов', async (t) => {
  const { view } = renderPanel(t, { projects: [] });

  await waitFor(view, (frame) => frame.includes('Запущенных проектов нет'));
});

test('ошибка загрузки видна в подвале панели', async (t) => {
  const { view } = renderPanel(t, {
    loadProjects: async () => {
      throw new Error('PowerShell недоступен');
    },
  });

  const text = await waitFor(view, (frame) => frame.includes('Ошибка: PowerShell недоступен'));
  const footer = text.trimEnd().split('\n').at(-1) ?? '';
  assert.equal(footer, 'Ошибка: PowerShell недоступен');
});

test('после успешной Остановки панель показывает сообщение об остановленном проекте', async (t) => {
  let projects = [project({ pid: 4100, relativePath: 'apps/web' })];
  const { view } = renderPanel(t, {
    loadProjects: async () => projects,
    stopProcessTree: async (pid) => {
      projects = projects.filter((item) => item.pid !== pid);
    },
  });
  await waitFor(view, (frame) => frame.includes('apps/web'));

  await press(view, 'k');
  await waitFor(view, (frame) => frame.includes('apps/web: k или Enter'));
  await press(view, 'k');

  await waitFor(view, (frame) => frame.includes('Остановлено: apps/web'));
});

test('ошибка загрузки в подвале важнее сообщения об успешной Остановке', async (t) => {
  let loads = 0;
  let projects = [project({ pid: 4100, relativePath: 'apps/web' })];
  const { view } = renderPanel(t, {
    loadProjects: async () => {
      loads += 1;
      if (loads === 1) return projects;
      throw new Error('Список недоступен');
    },
    stopProcessTree: async (pid) => {
      projects = projects.filter((item) => item.pid !== pid);
    },
  });
  await waitFor(view, (frame) => frame.includes('apps/web'));

  await press(view, 'k');
  await waitFor(view, (frame) => frame.includes('apps/web: k или Enter'));
  await press(view, 'k');

  const text = await waitFor(view, (frame) => frame.includes('Ошибка: Список недоступен'));
  const footer = text.trimEnd().split('\n').at(-1) ?? '';
  assert.equal(footer, 'Ошибка: Список недоступен');
});

test('обновление, пропущенное во время загрузки, выполняется после неё без наложения', async (t) => {
  let projects = [project({ pid: 4100, relativePath: 'apps/web' })];
  const stale = projects;
  let releaseInFlight!: (rows: RunningProject[]) => void;
  const inFlight = new Promise<RunningProject[]>((resolve) => {
    releaseInFlight = resolve;
  });
  let loads = 0;
  let active = 0;
  let maxActive = 0;

  const { view } = renderPanel(t, {
    loadProjects: async () => {
      loads += 1;
      active += 1;
      maxActive = Math.max(maxActive, active);
      try {
        if (loads === 1) return projects;
        if (loads === 2) return await inFlight;
        return projects;
      } finally {
        active -= 1;
      }
    },
    stopProcessTree: async (pid) => {
      projects = projects.filter((item) => item.pid !== pid);
    },
  });
  await waitFor(view, (frame) => frame.includes('apps/web'));

  await press(view, 'r');
  await press(view, 'k');
  await waitFor(view, (frame) => frame.includes('apps/web: k или Enter'));
  await press(view, 'k');

  releaseInFlight(stale);
  const text = await waitFor(
    view,
    (frame) => frame.includes('Запущенных проектов нет'),
    1000,
  );
  assert.match(text, /Остановлено: apps\/web/);
  assert.equal(maxActive, 1);
});
