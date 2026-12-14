import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface RunningProject {
  pid: number;
  absolutePath: string;
  relativePath: string;
  ports: number[];
  startedAt: Date;
}

interface RawProcess {
  ProcessId: number;
  ParentProcessId: number;
  Name: string;
  CommandLine: string | null;
  StartedAt: string | null;
}

interface RawListener {
  OwningProcess: number;
  LocalPort: number;
  LocalAddress: string;
}

const QUERY_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$procs = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, CommandLine, @{n='StartedAt'; e={ if ($_.CreationDate) { $_.CreationDate.ToString('o') } }}",
  '$listeners = Get-NetTCPConnection -State Listen | Select-Object OwningProcess, LocalPort, LocalAddress',
  '@{ processes = @($procs); listeners = @($listeners) } | ConvertTo-Json -Depth 3 -Compress',
].join('\n');

const DEV_COMMAND = /\b(npm|pnpm|yarn|bun)\b[^\r\n]*\brun\s+dev\b/i;
const MAX_ANCESTOR_DEPTH = 12;
const MAX_ROOT_DEPTH = 12;

function toArray<T>(value: T | T[] | null | undefined): T[] {
  if (value === null || value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

async function queryWindows(): Promise<{ processes: RawProcess[]; listeners: RawListener[] }> {
  const encoded = Buffer.from(QUERY_SCRIPT, 'utf16le').toString('base64');
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    { maxBuffer: 64 * 1024 * 1024, windowsHide: true },
  );

  const parsed = JSON.parse(stdout) as {
    processes?: RawProcess | RawProcess[];
    listeners?: RawListener | RawListener[];
  };

  return {
    processes: toArray(parsed.processes),
    listeners: toArray(parsed.listeners),
  };
}

export function splitCommandLine(commandLine: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let inQuotes = false;
  let started = false;

  for (const char of commandLine) {
    if (char === '"') {
      inQuotes = !inQuotes;
      started = true;
      continue;
    }
    if (char === ' ' && !inQuotes) {
      if (started) {
        tokens.push(current);
        current = '';
        started = false;
      }
      continue;
    }
    current += char;
    started = true;
  }

  if (started) tokens.push(current);
  return tokens;
}

function findPackageRoot(filePath: string): string | null {
  let dir = path.dirname(filePath);
  const marker = `${path.sep}node_modules${path.sep}`;
  const cut = dir.toLowerCase().lastIndexOf(marker.toLowerCase());
  if (cut >= 0) dir = dir.slice(0, cut);

  for (let depth = 0; depth < MAX_ROOT_DEPTH; depth += 1) {
    if (existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

export function resolveProjectRoot(commandLine: string | null): string | null {
  if (!commandLine) return null;

  for (const token of splitCommandLine(commandLine).slice(1)) {
    if (!/^[a-z]:\\/i.test(token)) continue;
    if (!/\.(mjs|cjs|js|mts|cts|ts)$/i.test(token) && !/\\node_modules\\/i.test(token)) continue;

    const root = findPackageRoot(token);
    if (root) return root;
  }
  return null;
}

function hasDevAncestor(process: RawProcess, byPid: Map<number, RawProcess>): boolean {
  let current: RawProcess | undefined = process;
  const seen = new Set<number>();

  for (let depth = 0; depth < MAX_ANCESTOR_DEPTH && current; depth += 1) {
    if (current.CommandLine && DEV_COMMAND.test(current.CommandLine)) return true;
    if (seen.has(current.ProcessId)) break;
    seen.add(current.ProcessId);
    current = byPid.get(current.ParentProcessId);
  }
  return false;
}

function isInside(root: string, candidate: string): string | null {
  const normalized = path.normalize(candidate).replace(/[\\/]+$/, '');
  const relative = path.relative(root, normalized);
  if (path.isAbsolute(relative) || relative.split(path.sep)[0] === '..') return null;
  if (!relative) return path.basename(normalized);
  return relative.split(path.sep).join('/');
}

function listeningPorts(listeners: RawListener[]): Map<number, number[]> {
  const byPid = new Map<number, number[]>();

  for (const listener of listeners) {
    if (!listener || typeof listener.OwningProcess !== 'number') continue;
    const ports = byPid.get(listener.OwningProcess) ?? [];
    if (!ports.includes(listener.LocalPort)) ports.push(listener.LocalPort);
    byPid.set(listener.OwningProcess, ports);
  }

  for (const ports of byPid.values()) ports.sort((a, b) => a - b);
  return byPid;
}

export async function discover(rootArgument: string): Promise<RunningProject[]> {
  const root = path.resolve(rootArgument);
  const { processes, listeners } = await queryWindows();
  const byPid = new Map(processes.map((process) => [process.ProcessId, process]));
  const portsByPid = listeningPorts(listeners);
  const found: RunningProject[] = [];

  for (const process of processes) {
    if (!process || !/^node(\.exe)?$/i.test(process.Name)) continue;

    const ports = portsByPid.get(process.ProcessId);
    if (!ports || ports.length === 0) continue;
    if (!hasDevAncestor(process, byPid)) continue;

    const projectRoot = resolveProjectRoot(process.CommandLine);
    if (!projectRoot) continue;

    const relativePath = isInside(root, projectRoot);
    if (!relativePath) continue;

    found.push({
      pid: process.ProcessId,
      absolutePath: projectRoot,
      relativePath,
      ports,
      startedAt: new Date(process.StartedAt ?? 0),
    });
  }

  return found.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}
