#!/usr/bin/env node
// 啟動本機 Firebase Emulators（僅 Firestore + Auth；不啟用 Cloud Functions 與原民會背景自動追蹤排程）
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const emu = spawn(
  process.execPath,
  [
    path.join(root, 'scripts', 'with-java.mjs'),
    'firebase',
    'emulators:start',
    '--only',
    'firestore,auth',
    '--project',
    'demo-leave-wallet',
  ],
  { cwd: root, stdio: 'inherit' },
);

const shutdown = () => {
  if (!emu.killed) emu.kill('SIGINT');
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
emu.on('exit', (code) => {
  process.exit(code ?? 0);
});
