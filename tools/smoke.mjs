// Launch the desktop build in self-test mode (electron/main.cjs, NF_SMOKE=1):
// start screen → new match → days pass → quick save. Exits non-zero on failure.
// usage: npm run smoke            (unpacked, from dist/)
//        node tools/smoke.mjs <path to an exe>   (a packed or portable build)
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const exe = process.argv[2] ?? require('electron');
const args = process.argv[2] ? [] : ['.'];
const out = join(tmpdir(), `nf-smoke-${process.pid}.json`);
rmSync(out, { force: true });
// the portable launcher unpacks and starts the app, then may exit early: wait for the result file
spawn(exe, args, { env: { ...process.env, NF_SMOKE: '1', NF_SMOKE_OUT: out }, stdio: 'ignore', detached: false });
const deadline = Date.now() + 120_000;
while (!existsSync(out) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 500));
if (!existsSync(out)) {
  console.log('no result within 120 s');
  process.exit(1);
}
await new Promise((r) => setTimeout(r, 300));
const line = readFileSync(out, 'utf-8');
rmSync(out, { force: true });
console.log(line);
process.exit(JSON.parse(line).ok ? 0 : 1);
