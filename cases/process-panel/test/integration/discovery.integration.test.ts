import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { discover, type RunningProject } from '../../src/discovery.ts';
import { stopProcessTree } from '../../src/kill.ts';
import { poll } from '../poll.ts';

const RELATIVE_PATH = 'apps/demo';
const WAIT_TIMEOUT_MS = 20_000;

interface FixtureState {
  port: number;
  childPid: number;
}

async function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') resolve(false);
      else reject(error);
    });
    server.listen(port, '127.0.0.1', () => {
      server.close((error) => {
        if (error) reject(error);
        else resolve(true);
      });
    });
  });
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw error;
  }
}

async function createFixtureProject(root: string): Promise<string> {
  const projectDir = path.join(root, ...RELATIVE_PATH.split('/'));
  const binDir = path.join(projectDir, 'node_modules', '.bin');
  const serverDir = path.join(projectDir, 'node_modules', 'fixture-dev-server');
  await mkdir(binDir, { recursive: true });
  await mkdir(serverDir, { recursive: true });

  await writeFile(
    path.join(projectDir, 'package.json'),
    JSON.stringify(
      {
        name: 'fixture-project',
        version: '0.0.0',
        private: true,
        scripts: { dev: 'fixture-dev-server' },
      },
      null,
      2,
    ),
  );

  await writeFile(
    path.join(serverDir, 'server.mjs'),
    [
      "import { spawn } from 'node:child_process';",
      "import { writeFile } from 'node:fs/promises';",
      "import http from 'node:http';",
      "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });",
      "if (!child.pid) throw new Error('Не удалось запустить дочерний процесс');",
      "const server = http.createServer((_request, response) => response.end('ok'));",
      "server.listen(0, '127.0.0.1', async () => {",
      '  const address = server.address();',
      "  if (!address || typeof address === 'string') throw new Error('Не удалось получить порт');",
      '  const state = { port: address.port, childPid: child.pid };',
      '  await writeFile(process.env.FIXTURE_STATE_FILE, JSON.stringify(state));',
      '});',
      '',
    ].join('\n'),
  );

  // Шим как у next: запускает node с абсолютным путём через node_modules.
  await writeFile(
    path.join(binDir, 'fixture-dev-server.cmd'),
    '@echo off\r\nnode "%~dp0..\\fixture-dev-server\\server.mjs" %*\r\n',
  );

  return projectDir;
}

function isRow(candidate: RunningProject, row: RunningProject): boolean {
  return candidate.pid === row.pid || candidate.relativePath === row.relativePath;
}

async function waitForFixtureState(
  stateFile: string,
  describeOutput: () => string,
): Promise<FixtureState> {
  return poll(
    async () => {
      try {
        const parsed = JSON.parse(await readFile(stateFile, 'utf8')) as Partial<FixtureState>;
        if (typeof parsed.port !== 'number' || typeof parsed.childPid !== 'number') {
          return undefined;
        }
        return { port: parsed.port, childPid: parsed.childPid };
      } catch {
        return undefined;
      }
    },
    {
      timeoutMs: WAIT_TIMEOUT_MS,
      intervalMs: 100,
      timeoutMessage: () =>
        `Фикстура не записала порт за ${WAIT_TIMEOUT_MS} мс\nВывод dev-сервера:\n${describeOutput()}`,
    },
  );
}

async function waitForRow(
  root: string,
  port: number,
  describeOutput: () => string,
): Promise<RunningProject> {
  return poll(
    async () => {
      const rows = await discover(root);
      return rows.find(
        (candidate) =>
          candidate.relativePath === RELATIVE_PATH && candidate.ports.includes(port),
      );
    },
    {
      timeoutMs: WAIT_TIMEOUT_MS,
      intervalMs: 300,
      timeoutMessage: ({ lastError }) => {
        const details = lastError instanceof Error ? `\nОшибка обнаружения: ${lastError.message}` : '';
        return `Строка ${RELATIVE_PATH} с портом ${port} не найдена за ${WAIT_TIMEOUT_MS} мс${details}\nВывод dev-сервера:\n${describeOutput()}`;
      },
    },
  );
}

test(
  'Обнаружение находит Запущенный проект, а Остановка освобождает порт',
  { timeout: 90_000 },
  async (t) => {
    const cleanups: Array<() => Promise<void>> = [];
    t.after(async () => {
      const errors: unknown[] = [];
      for (const cleanup of [...cleanups].reverse()) {
        try {
          await cleanup();
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length > 0) throw errors[0];
    });

    const root = await mkdtemp(path.join(os.tmpdir(), 'process-panel-it-'));
    cleanups.push(async () => {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    });

    const stateFile = path.join(root, 'fixture-state.json');
    const projectDir = await createFixtureProject(root);

    let serverOutput = '';
    const child = spawn('cmd.exe', ['/d', '/s', '/c', 'npm run dev'], {
      cwd: projectDir,
      env: { ...process.env, FIXTURE_STATE_FILE: stateFile },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    cleanups.push(async () => {
      if (child.pid) await stopProcessTree(child.pid).catch(() => {});
      child.stdout?.destroy();
      child.stderr?.destroy();
    });
    child.stdout?.on('data', (chunk: Buffer) => {
      serverOutput += chunk.toString();
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      serverOutput += chunk.toString();
    });

    const state = await waitForFixtureState(stateFile, () => serverOutput);
    cleanups.push(async () => {
      await stopProcessTree(state.childPid).catch(() => {});
    });
    assert.equal(isProcessAlive(state.childPid), true, 'Дочерний процесс фикстуры не запущен');

    const row = await waitForRow(root, state.port, () => serverOutput);
    cleanups.push(async () => {
      await stopProcessTree(row.pid).catch(() => {});
    });

    assert.equal(row.relativePath, RELATIVE_PATH);
    assert.ok(row.ports.includes(state.port), `Порты Строки: ${row.ports.join(', ')}`);
    assert.ok(row.pid > 0);
    assert.equal(row.absolutePath.toLowerCase(), projectDir.toLowerCase());

    await stopProcessTree(row.pid);

    await poll(
      async () => {
        const remaining = await discover(root);
        return remaining.some((candidate) => isRow(candidate, row)) ? undefined : true;
      },
      {
        timeoutMs: WAIT_TIMEOUT_MS,
        intervalMs: 200,
        timeoutMessage: ({ lastError }) => {
          const details = lastError instanceof Error ? `\nОшибка обнаружения: ${lastError.message}` : '';
          return `Строка осталась после Остановки за ${WAIT_TIMEOUT_MS} мс${details}`;
        },
      },
    );
    const remaining = await discover(root);
    assert.equal(
      remaining.some((candidate) => isRow(candidate, row)),
      false,
      `Строка осталась после Остановки: ${JSON.stringify(remaining)}`,
    );
    await poll(
      async () => ((await isPortFree(state.port)) ? true : undefined),
      {
        timeoutMs: WAIT_TIMEOUT_MS,
        intervalMs: 100,
        timeoutMessage: () => `Порт ${state.port} не освободился за ${WAIT_TIMEOUT_MS} мс`,
      },
    );
    await poll(
      () => (isProcessAlive(row.pid) ? undefined : true),
      {
        timeoutMs: WAIT_TIMEOUT_MS,
        intervalMs: 100,
        timeoutMessage: () => `Процесс ${row.pid} не завершился за ${WAIT_TIMEOUT_MS} мс`,
      },
    );
    await poll(
      () => (isProcessAlive(state.childPid) ? undefined : true),
      {
        timeoutMs: WAIT_TIMEOUT_MS,
        intervalMs: 100,
        timeoutMessage: () =>
          `Дочерний процесс ${state.childPid} не завершился за ${WAIT_TIMEOUT_MS} мс`,
      },
    );
    await poll(
      () => (child.exitCode !== null || child.signalCode !== null ? true : undefined),
      {
        timeoutMs: WAIT_TIMEOUT_MS,
        intervalMs: 100,
        timeoutMessage: () =>
          `Обёртка cmd → npm не завершилась за ${WAIT_TIMEOUT_MS} мс`,
      },
    );
  },
);
