import { spawn } from 'node:child_process';

const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';
const apiPort = process.env.PORT || '3001';
const healthUrl = `http://127.0.0.1:${apiPort}/api/v1/health`;

const children = [];
let shuttingDown = false;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForApiReady(timeoutMs = 15_000) {
  const start = Date.now();
  while (!shuttingDown && Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(healthUrl, { signal: AbortSignal.timeout(1000) });
      if (res.ok) return true;
    } catch {
      // Server still booting
    }
    await sleep(250);
  }
  return false;
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;

  for (const child of children) {
    if (!child.killed) {
      try {
        if (isWin && child.pid) {
          spawn('taskkill', ['/pid', String(child.pid), '/f', '/t'], { stdio: 'ignore' });
        } else {
          child.kill('SIGTERM');
        }
      } catch {
        // ignore
      }
    }
  }

  setTimeout(() => process.exit(exitCode), 200);
}

function spawnProc(name, args) {
  const child = spawn(npmCmd, args, {
    stdio: 'inherit',
    shell: isWin,
  });

  child.on('exit', (code) => {
    if (!shuttingDown && code && code !== 0) {
      console.error(`[${name}] exited with code ${code}`);
      shutdown(code);
    }
  });

  children.push(child);
  return child;
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

async function main() {
  // Start API server first so Vite proxy never hits ECONNREFUSED on open browser tabs
  spawnProc('server', ['run', 'dev:server']);
  await waitForApiReady();
  if (!shuttingDown) {
    spawnProc('web', ['run', 'dev:web']);
  }
}

void main();
