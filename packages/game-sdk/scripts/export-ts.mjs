import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const pkgDir = resolve(scriptDir, '..');
const repoRoot = resolve(pkgDir, '../..');
const outDir = join(pkgDir, 'src/generated');
const barrelPath = join(outDir, 'index.ts');
const gameCoreCargo = join(repoRoot, 'crates/game-core/Cargo.toml');

mkdirSync(outDir, { recursive: true });

if (existsSync(gameCoreCargo)) {
  const result = spawnSync('cargo', ['test', '-p', 'game-core', '--features', 'ts'], {
    cwd: repoRoot,
    env: {
      ...process.env,
      TS_RS_EXPORT_DIR: outDir,
    },
    stdio: 'inherit',
  });

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
} else {
  console.log(
    '[game-sdk] crates/game-core not found yet; rebuilding src/generated/index.ts from existing files.',
  );
}

const tsFiles = readdirSync(outDir)
  .filter((name) => name.endsWith('.ts') && name !== 'index.ts')
  .sort();

const header = [
  '/**',
  ' * Auto-generated TypeScript bindings exported from Rust (`crates/game-core`) via `ts-rs`.',
  ' * Run `pnpm --filter @gamehub/game-sdk export-ts` (or `just codegen`) to regenerate.',
  ' */',
];

const body =
  tsFiles.length > 0
    ? tsFiles.map((file) => `export * from './${file.replace(/\.ts$/, '.js')}';`)
    : ['export {};'];

writeFileSync(barrelPath, `${[...header, ...body].join('\n')}\n`, 'utf8');
console.log(`[game-sdk] Updated ${barrelPath} (${tsFiles.length} generated modules).`);
