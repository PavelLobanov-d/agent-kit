import React from 'react';
import { render } from 'ink';
import { App } from './app.ts';
import { discover } from './discovery.ts';
import { stopProcessTree } from './kill.ts';

const DEFAULT_ROOT = 'C:\\Users\\ploba\\source\\repos';

function parseRoot(argv: string[]): string {
  const index = argv.indexOf('--root');
  if (index < 0) return DEFAULT_ROOT;

  const value = argv[index + 1];
  return value && !value.startsWith('--') ? value : DEFAULT_ROOT;
}

if (!process.stdin.isTTY) {
  console.error('Панель работает только в терминале. Запустите npm start из интерактивного окна.');
  process.exit(1);
}

render(
  React.createElement(App, {
    root: parseRoot(process.argv.slice(2)),
    loadProjects: discover,
    stopProject: stopProcessTree,
  }),
);
