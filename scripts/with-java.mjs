#!/usr/bin/env node
// 以專案內可攜式 JRE (.tools/jre) 執行 Firebase 模擬器指令，不修改系統 PATH。
// Usage: node scripts/with-java.mjs firebase emulators:start ...
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const jreRoot = path.join(root, '.tools', 'jre');
const env = { ...process.env };

if (existsSync(jreRoot)) {
  const jdkDir = readdirSync(jreRoot).find((d) => existsSync(path.join(jreRoot, d, 'bin')));
  if (jdkDir) {
    const bin = path.join(jreRoot, jdkDir, 'bin');
    env.JAVA_HOME = path.join(jreRoot, jdkDir);
    env.PATH = `${bin}${path.delimiter}${env.PATH ?? env.Path ?? ''}`;
    delete env.Path;
  }
}

const [cmd, ...args] = process.argv.slice(2);
if (!cmd) {
  console.error('usage: with-java.mjs <command> [...args]');
  process.exit(2);
}
const firebaseJs = path.join(root, 'node_modules', 'firebase-tools', 'lib', 'bin', 'firebase.js');
let child;
if (cmd === 'firebase' && existsSync(firebaseJs)) {
  // 直接以 node 執行，避免 Windows shell 拆解帶空白的參數
  child = spawn(process.execPath, [firebaseJs, ...args], { stdio: 'inherit', env });
} else {
  const localBin = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? `${cmd}.cmd` : cmd);
  const exe = existsSync(localBin) ? localBin : cmd;
  child = spawn(exe, args, { stdio: 'inherit', env, shell: process.platform === 'win32' });
}
child.on('exit', (code) => process.exit(code ?? 1));
