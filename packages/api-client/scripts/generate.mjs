import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const pkgDir = resolve(scriptDir, '..');
const repoRoot = resolve(pkgDir, '../..');
const apiCargoPath = join(repoRoot, 'apps/api/Cargo.toml');
const openApiPath = join(pkgDir, 'openapi.json');

if (existsSync(apiCargoPath) && process.env.USE_EXISTING_OPENAPI !== '1') {
  console.log('[api-client] Exporting OpenAPI schema from apps/api...');
  const exported = spawnSync(
    'cargo',
    ['run', '--quiet', '-p', 'gamehub-api', '--', '--export-openapi'],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );

  if (exported.status !== 0) {
    process.exit(exported.status ?? 1);
  }

  const trimmed = exported.stdout.trim();
  if (trimmed.startsWith('{')) {
    writeFileSync(openApiPath, `${trimmed}\n`, 'utf8');
  }
} else {
  console.log('[api-client] Using existing openapi.json to generate TypeScript client.');
}

const gen = spawnSync('pnpm', ['exec', 'openapi-ts'], {
  cwd: pkgDir,
  stdio: 'inherit',
});

if (gen.status !== 0) {
  process.exit(gen.status ?? 1);
}
