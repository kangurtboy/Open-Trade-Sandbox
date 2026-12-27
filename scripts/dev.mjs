import { spawn } from 'node:child_process';

const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

const procs = [
  { name: 'server', args: ['run', 'dev:server'] },
  { name: 'web', args: ['run', 'dev:web'] },
];

const children = [];
let shuttingDown = false;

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

for (const proc of procs) {
  const child = spawn(npmCmd, proc.args, {
    stdio: 'inherit',
    shell: isWin,
  });

  child.on('exit', (code) => {
    if (!shuttingDown && code && code !== 0) {
      console.error(`[${proc.name}] exited with code ${code}`);
      shutdown(code);
    }
  });

  children.push(child);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
