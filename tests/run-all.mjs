// Orchestrator agent: runs every test agent in sequence and writes a master
// report. Order matters: unit (fast) → probe → node-remux (engine) → e2e (browser).
//   node tests/run-all.mjs            # full suite
//   node tests/run-all.mjs --no-e2e   # skip the browser suite (slow)
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const RESULTS = new URL('./results/', import.meta.url).pathname;
const noE2E = process.argv.includes('--no-e2e');

function run(name, file, args = []) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    console.log(`\n=== ${name} (${file}) ===`);
    const child = spawn(process.execPath, [new URL(file, import.meta.url).pathname, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; process.stdout.write(d); });
    child.stderr.on('data', (d) => { err += d; process.stderr.write(d); });
    child.on('close', (code) => resolve({ name, file, code, ms: Date.now() - t0, out, err }));
    child.on('error', (e) => resolve({ name, file, code: -1, ms: Date.now() - t0, out, err: String(e) }));
  });
}

await mkdir(RESULTS, { recursive: true });
const t0 = Date.now();
const runs = [];

runs.push(await run('Unit: pure logic', './agents/unit-logic.mjs'));
runs.push(await run('Cover: parsers + embed', './agents/cover-art.mjs'));
runs.push(await run('Probe: fixture manifest', './agents/fixture-probe.mjs'));
runs.push(await run('Engine: node remux', './agents/node-remux.mjs'));
if (!noE2E) {
  runs.push(await run('E2E: browser conversions', './agents/e2e-convert.mjs'));
  runs.push(await run('Sync: A/V accuracy', './agents/av-sync.mjs'));
}

const failed = runs.filter((r) => r.code !== 0);
const report = {
  startedAt: new Date().toISOString(),
  totalMs: Date.now() - t0,
  suites: runs.map((r) => ({ name: r.name, file: r.file, exit: r.code, ms: r.ms })),
  pass: runs.every((r) => r.code === 0),
};
await writeFile(join(RESULTS, 'master-report.json'), JSON.stringify(report, null, 2));

console.log(`\n================ SUMMARY (${(report.totalMs / 1000).toFixed(1)}s) ================`);
for (const r of runs) console.log(`  ${r.code === 0 ? '✓' : '✗'} ${r.name.padEnd(28)} ${r.ms}ms exit=${r.code}`);
console.log(failed.length === 0 ? 'ALL SUITES PASSED' : `${failed.length} SUITE(S) FAILED`);
process.exit(failed.length ? 1 : 0);
