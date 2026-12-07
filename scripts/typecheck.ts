// The `typecheck` script: oxfmt over the tree, then `tsc -b tsconfig.json`.
// Prints per-step and total durations.
export {};

const startedAll = performance.now();
const times: [string, number][] = [];
const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

async function run(name: string, cmd: string[]): Promise<void> {
  const started = performance.now();
  const proc = Bun.spawn({ cmd, stdout: 'inherit', stderr: 'inherit' });
  const code = await proc.exited;
  times.push([name, performance.now() - started]);
  if (code !== 0) process.exit(code);
}

await run('format', ['bun', 'run', 'format']);
await run('astro sync', ['bun', '--bun', 'astro', 'sync']);
await run('tsc', ['bun', '--bun', 'tsc', '-b', 'tsconfig.json']);

for (const [name, ms] of times) console.log(`  ${name}: ${secs(ms)}`);
console.log(`typecheck: done in ${secs(performance.now() - startedAll)}`);
