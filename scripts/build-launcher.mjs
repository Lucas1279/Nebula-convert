// Build the self-extracting NebulaConvert.command launcher.
// Embeds the entire site/ as a base64'd tar.gz after a marker line, so a
// single double-clickable file carries the whole offline website.
// Usage: node scripts/build-launcher.mjs [outPath]
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, writeFile, mkdir, chmod, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const prom = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = join(ROOT, 'site');
const OUT = process.argv[2] || join(ROOT, 'downloads', 'NebulaConvert.command');
const MARK = '__NEBULA_PAYLOAD_MARKER__';

// 1) tar.gz the site
const tgzPath = join(ROOT, 'downloads', '.site.tgz');
await mkdir(dirname(tgzPath), { recursive: true });
await rm(tgzPath, { force: true });
await prom('tar', ['-czf', tgzPath, '-C', SITE, '--exclude', 'downloads', '.']);
const tgz = await readFile(tgzPath);
const b64 = tgz.toString('base64').replace(/(.{200})/g, '$1\n');

// 2) compose: template script + marker + payload (sha stamped for staleness check)
const { createHash } = await import('node:crypto');
const sha = createHash('sha256').update(tgz).digest('hex').slice(0, 16);
const template = (await readFile(join(ROOT, 'scripts', 'launcher-template.sh'), 'utf8')).replace('__NEBULA_PAYLOAD_SHA__', sha);
await mkdir(dirname(OUT), { recursive: true });
await writeFile(OUT, template + '\n' + MARK + '\n' + b64 + '\n');
await chmod(OUT, 0o755);
await rm(tgzPath, { force: true });
console.log(`built ${OUT} (${((await stat(OUT)).size / 1024 / 1024).toFixed(2)} MB)`);
