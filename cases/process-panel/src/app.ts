import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Text, useApp, useInput } from 'ink';
import type { RunningProject } from './discovery.ts';

const h = React.createElement;

const REFRESH_MS = 2000;
const DEFAULT_CONFIRM_MS = 3000;
const MIN_PATH_WIDTH = 24;
const MAX_PATH_WIDTH = 56;

function pad(text: string, width: number): string {
  if (text.length >= width) return `${text.slice(0, width - 1)}…`;
  return text + ' '.repeat(width - text.length);
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatStart(date: Date): string {
  if (Number.isNaN(date.getTime())) return '—';

  const time = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return time;
  return `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)} ${time}`;
}

function formatClock(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

export interface AppProps {
  root: string;
  loadProjects: (root: string) => Promise<RunningProject[]>;
  stopProcessTree: (pid: number) => Promise<void>;
  confirmTimeoutMs?: number;
}

export function App(props: AppProps) {
  const { root, loadProjects, stopProcessTree, confirmTimeoutMs = DEFAULT_CONFIRM_MS } = props;
  const { exit } = useApp();

  const projectsState = useState<RunningProject[]>([]);
  const projects = projectsState[0];
  const setProjects = projectsState[1];

  const errorState = useState<string | null>(null);
  const error = errorState[0];
  const setError = errorState[1];

  const messageState = useState<string | null>(null);
  const message = messageState[0];
  const setMessage = messageState[1];

  const selectedState = useState<number | null>(null);
  const selectedPid = selectedState[0];
  const setSelectedPid = selectedState[1];

  const confirmState = useState<number | null>(null);
  const confirmPid = confirmState[0];
  const setConfirmPid = confirmState[1];

  const updatedState = useState<Date | null>(null);
  const updatedAt = updatedState[0];
  const setUpdatedAt = updatedState[1];

  const refreshPromise = useRef<Promise<void> | null>(null);
  const refreshQueued = useRef(false);

  const refresh = useCallback(async (): Promise<void> => {
    if (refreshPromise.current) {
      refreshQueued.current = true;
      return refreshPromise.current;
    }

    const run = (async () => {
      await Promise.resolve();
      try {
        for (;;) {
          refreshQueued.current = false;
          try {
            const next = await loadProjects(root);
            setProjects(next);
            setError(null);
            setUpdatedAt(new Date());
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
          }
          if (!refreshQueued.current) break;
        }
      } finally {
        refreshPromise.current = null;
      }
    })();

    refreshPromise.current = run;
    return run;
  }, [root, loadProjects, setError, setProjects, setUpdatedAt]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const timer = setInterval(() => {
      void refresh();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    if (projects.length === 0) {
      setSelectedPid(null);
      return;
    }
    if (selectedPid !== null && projects.some((project) => project.pid === selectedPid)) return;
    setSelectedPid(projects[0]?.pid ?? null);
  }, [projects, selectedPid, setSelectedPid]);

  useEffect(() => {
    if (confirmPid === null) return;
    const timer = setTimeout(() => setConfirmPid(null), confirmTimeoutMs);
    return () => clearTimeout(timer);
  }, [confirmPid, confirmTimeoutMs, setConfirmPid]);

  const selectedIndex = projects.findIndex((project) => project.pid === selectedPid);
  const current = selectedIndex >= 0 ? projects[selectedIndex] : undefined;
  const pending = confirmPid === null ? undefined : projects.find((project) => project.pid === confirmPid);

  const stop = useCallback(
    async (project: RunningProject) => {
      setConfirmPid(null);
      setMessage(null);

      try {
        await stopProcessTree(project.pid);
        setMessage(`Остановлено: ${project.relativePath}`);
      } catch (cause) {
        setMessage(`Не удалось остановить: ${cause instanceof Error ? cause.message : String(cause)}`);
      }

      await refresh();
    },
    [refresh, stopProcessTree, setConfirmPid, setMessage],
  );

  useInput((input, key) => {
    if (input === 'q' || (key.ctrl && input === 'c')) {
      exit();
      return;
    }

    if (input === 'r') {
      void refresh();
      return;
    }

    if (confirmPid !== null) {
      if (input === 'k' || key.return) {
        if (pending) void stop(pending);
        else setConfirmPid(null);
        return;
      }
      if (key.escape) setConfirmPid(null);
      return;
    }

    if (key.upArrow) {
      const next = Math.max(0, (selectedIndex < 0 ? 0 : selectedIndex) - 1);
      setSelectedPid(projects[next]?.pid ?? null);
      return;
    }

    if (key.downArrow) {
      const next = Math.min(projects.length - 1, (selectedIndex < 0 ? 0 : selectedIndex) + 1);
      setSelectedPid(projects[next]?.pid ?? null);
      return;
    }

    if (input === 'k' && current) {
      setMessage(null);
      setConfirmPid(current.pid);
    }
  });

  const pathWidth = useMemo(() => {
    const longest = projects.reduce((max, project) => Math.max(max, project.relativePath.length), 0);
    return Math.min(MAX_PATH_WIDTH, Math.max(MIN_PATH_WIDTH, longest));
  }, [projects]);

  const header = `${pad('Проект', pathWidth)}  ${pad('PID', 7)}  ${pad('Порты', 12)}  Старт`;

  let footer = '↑↓ выбор · k остановить · r обновить · q выход';
  if (updatedAt) footer = `${footer} · обновлено ${formatClock(updatedAt)}`;
  if (pending) footer = `${pending.relativePath}: k или Enter — остановить, Esc — отмена`;
  else if (error) footer = `Ошибка: ${error}`;
  else if (message) footer = message;

  const rows =
    projects.length === 0
      ? h(Text, { dimColor: true }, 'Запущенных проектов нет. Нажмите r для обновления.')
      : projects.map((project) =>
          h(
            Text,
            { key: project.pid, inverse: project.pid === selectedPid },
            `${pad(project.relativePath, pathWidth)}  ${pad(String(project.pid), 7)}  ${pad(project.ports.join(', '), 12)}  ${formatStart(project.startedAt)}`,
          ),
        );

  return h(
    Box,
    { flexDirection: 'column' },
    h(Text, { bold: true }, 'Процессы разработки'),
    h(Text, { dimColor: true }, `Корень: ${root}`),
    h(Text, null, ' '),
    h(Text, { dimColor: true }, header),
    rows,
    h(Text, null, ' '),
    h(Text, { dimColor: true }, footer),
  );
}
