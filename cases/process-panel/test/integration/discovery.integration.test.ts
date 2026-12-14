import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { discover, type RunningProject } from '../../src/discovery.ts';
import { stopProcessTree } from '../../src/kill.ts';

const execFileAsync = promisify(execFile);
const RELATIVE_PATH = 'apps/demo';
const WAIT_TIMEOUT_MS = 20_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pickFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Не удалось получить свободный порт'));
        return;
      }
      const { port } = address;
      server.close((error) => {
        if (error) reject(error);
        else resolve(port);
      });
    });
  });
}

async function canConnect(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    const finish = (result: boolean) => {
      socket.destroy();
      resolve(result);
    };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

async function waitForPort(port: number, timeoutMs = WAIT_TIMEOUT_MS): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await canConnect(port)) return;
    await sleep(100);
  }
  throw new Error(`Порт ${port} не открылся за ${timeoutMs} мс`);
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

async function waitForPortFree(port: number, timeoutMs = WAIT_TIMEOUT_MS): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await isPortFree(port)) return;
    await sleep(100);
  }
  throw new Error(`Порт ${port} не освободился за ${timeoutMs} мс`);
}

async function killProcessTree(pid: number | undefined): Promise<void> {
  if (!pid) return;
  try {
    await execFileAsync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
  } catch {
    // Процесс уже завершён.
  }
}

async function createFixtureProject(root: string, port: number): Promise<string> {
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
        scripts: { dev: `fixture-dev-server --port ${port}` },
      },
      null,
      2,
    ),
  );

  await writeFile(
    path.join(serverDir, 'server.mjs'),
    [
      "import http from 'node:http';",
      "const index = process.argv.indexOf('--port');",
      'const port = Number(process.argv[index + 1]);',
      "const server = http.createServer((_request, response) => response.end('ok'));",
      "server.listen(port, '127.0.0.1');",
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

async function waitForRow(
  root: string,
  port: number,
  describeOutput: () => string,
): Promise<RunningProject> {
  const started = Date.now();
  let lastError: unknown;
  while (Date.now() - started < WAIT_TIMEOUT_MS) {
    try {
      const rows = await discover(root);
      const row = rows.find(
        (candidate) => candidate.relativePath === RELATIVE_PATH && candidate.ports.includes(port),
      );
      if (row) return row;
      lastError = undefined;
    } catch (error) {
      lastError = error;
    }
    await sleep(300);
  }
  const details = lastError instanceof Error ? `\nОшибка обнаружения: ${lastError.message}` : '';
  throw new Error(
    `Строка ${RELATIVE_PATH} с портом ${port} не найдена за ${WAIT_TIMEOUT_MS} мс${details}\nВывод dev-сервера:\n${describeOutput()}`,
  );
}

test(
  'Обнаружение находит Запущенный проект, а Остановка освобождает порт',
  { timeout: 90_000 },
  async (t) => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'process-panel-it-'));
    const port = await pickFreePort();
    const projectDir = await createFixtureProject(root, port);

    let child: ChildProcess | undefined;
    let discoveredPid: number | undefined;
    let serverOutput = '';

    t.after(async () => {
      await killProcessTree(child?.pid);
      await killProcessTree(discoveredPid);
      child?.stdout?.destroy();
      child?.stderr?.destroy();
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    });

    child = spawn('cmd.exe', ['/d', '/s', '/c', 'npm run dev'], {
      cwd: projectDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    child.stdout?.on('data', (chunk: Buffer) => {
      serverOutput += chunk.toString();
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      serverOutput += chunk.toString();
    });

    await waitForPort(port);
    const row = await waitForRow(root, port, () => serverOutput);
    discoveredPid = row.pid;

    assert.equal(row.relativePath, RELATIVE_PATH);
    assert.ok(row.ports.includes(port), `Порты Строки: ${row.ports.join(', ')}`);
    assert.ok(row.pid > 0);
    assert.equal(row.absolutePath.toLowerCase(), projectDir.toLowerCase());

    await stopProcessTree(row.pid);

    const started = Date.now();
    let remaining = await discover(root);
    while (
      remaining.some(
        (candidate) => candidate.pid === row.pid || candidate.relativePath === RELATIVE_PATH,
      ) &&
      Date.now() - started < WAIT_TIMEOUT_MS
    ) {
      await sleep(200);
      remaining = await discover(root);
    }

    assert.equal(
      remaining.some(
        (candidate) => candidate.pid === row.pid || candidate.relativePath === RELATIVE_PATH,
      ),
      false,
      `Строка осталась после Остановки: ${JSON.stringify(remaining)}`,
    );
    await waitForPortFree(port);
  },
);
