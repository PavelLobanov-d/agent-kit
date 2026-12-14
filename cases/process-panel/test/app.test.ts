import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { stripVTControlCharacters } from 'node:util';
import React from 'react';
import { render } from 'ink-testing-library';
import { App } from '../src/app.ts';
import type { RunningProject } from '../src/discovery.ts';

const h = React.createElement;
const ROOT = 'C:\\Projects';

function todayAt(hours: number, minutes: number): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), hours, minutes);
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
  stopProject?: (pid: number) => Promise<void>;
}

function renderPanel(t: TestContext, options: PanelOptions) {
  const stopCalls: number[] = [];
  const loadProjects =
    options.loadProjects ??
    (async () => options.projects ?? []);
  const stopProject = async (pid: number) => {
    stopCalls.push(pid);
    await options.stopProject?.(pid);
  };

  const view = render(h(App, { root: ROOT, loadProjects, stopProject }));
  t.after(() => view.unmount());

  return { view, stopCalls };
}

function frameText(view: ReturnType<typeof render>): string {
  return stripVTControlCharacters(view.lastFrame() ?? '');
}

async function waitFor(
  view: ReturnType<typeof render>,
  predicate: (text: string) => boolean,
  timeoutMs = 2000,
): Promise<string> {
  const started = Date.now();
  for (;;) {
    const text = frameText(view);
    if (predicate(text)) return text;
    if (Date.now() - started > timeoutMs) {
      assert.fail(`Условие не выполнено за ${timeoutMs} мс. Последний кадр:\n${text}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function waitUntil(
  predicate: () => boolean,
  description: string,
  timeoutMs = 2000,
): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) {
      assert.fail(`Не дождались: ${description} за ${timeoutMs} мс`);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const DOWN_ARROW = '\u001B[B';
const ESCAPE = '\u001B';
const ENTER = '\r';

async function press(view: ReturnType<typeof render>, input: string): Promise<void> {
  view.stdin.write(input);
  await new Promise((resolve) => setTimeout(resolve, 50));
}

function twoProjects(): RunningProject[] {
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
      startedAt: new Date(2024, 2, 4, 7, 8),
    }),
  ];
}

test('Строки фикстуры видны с путём, PID, портами и временем старта', async (t) => {
  const { view } = renderPanel(t, { projects: twoProjects() });

  const text = await waitFor(view, (frame) => frame.includes('apps/web'));
  assert.match(text, /apps\/web\s+4100\s+3000, 3001\s+09:05/);
  assert.match(text, /apps\/api\s+4200\s+4000\s+04\.03 07:08/);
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

  await waitUntil(() => stopCalls.length > 0, 'вызов операции Остановки');
  assert.deepEqual(stopCalls, [4200]);
});

test('Enter подтверждает Остановку и вызывает операцию с PID выбранной Строки', async (t) => {
  const { view, stopCalls } = renderPanel(t, { projects: twoProjects() });
  await waitFor(view, (frame) => frame.includes('apps/web'));

  await press(view, 'k');
  await waitFor(view, (frame) => frame.includes('apps/web: k или Enter'));
  await press(view, ENTER);

  await waitUntil(() => stopCalls.length > 0, 'вызов операции Остановки');
  assert.deepEqual(stopCalls, [4100]);
});

test('Esc отменяет подтверждение без вызова операции Остановки', async (t) => {
  const { view, stopCalls } = renderPanel(t, { projects: twoProjects() });
  await waitFor(view, (frame) => frame.includes('apps/web'));

  await press(view, 'k');
  await waitFor(view, (frame) => frame.includes('apps/web: k или Enter'));
  await press(view, ESCAPE);

  await waitFor(view, (frame) => !frame.includes('k или Enter — остановить'));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(stopCalls, []);
});

test('подтверждение истекает само по таймауту без вызова операции Остановки', async (t) => {
  const { view, stopCalls } = renderPanel(t, { projects: twoProjects() });
  await waitFor(view, (frame) => frame.includes('apps/web'));

  await press(view, 'k');
  await waitFor(view, (frame) => frame.includes('apps/web: k или Enter'));

  await waitFor(view, (frame) => !frame.includes('k или Enter — остановить'), 4500);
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
    stopProject: async (pid) => {
      projects = projects.filter((item) => item.pid !== pid);
    },
  });
  await waitFor(view, (frame) => frame.includes('apps/web'));

  await press(view, 'k');
  await waitFor(view, (frame) => frame.includes('apps/web: k или Enter'));
  await press(view, 'k');

  await waitFor(view, (frame) => frame.includes('Остановлено: apps/web'));
});
