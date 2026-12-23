import { spawn } from 'node:child_process';

const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

const procs = [
  spawn(npmCmd, ['--workspace=@radar/api', 'run', 'dev'], {
    stdio: 'inherit',
    shell: isWin,
  }),
  spawn(npmCmd, ['--workspace=@radar/web', 'run', 'dev'], {
    stdio: 'inherit',
    shell: isWin,
  }),
];

function shutdown(signal) {
  for (const p of procs) {
    if (!p.killed) {
      p.kill(signal);
    }
  }
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

for (const p of procs) {
  p.on('exit', (code) => {
    if (code && code !== 0) {
      shutdown('SIGTERM');
    }
  });
}
