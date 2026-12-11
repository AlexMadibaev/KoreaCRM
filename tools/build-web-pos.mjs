import { mkdir, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';

const root = await realpath(fileURLToPath(new URL('../', import.meta.url)));
const mobileRoot = join(root, 'apps', 'mobile');
const output = join(root, 'apps', 'web', 'public', 'pos');

// Vite clears this generated directory. Refuse a symlink/junction to another location.
await mkdir(output, { recursive: true });
if ((await realpath(output)) !== output || (await realpath(dirname(output))) !== dirname(output)) {
  throw new Error('Web POS output must stay in apps/web/public/pos.');
}

const require = createRequire(join(mobileRoot, 'package.json'));
const { build } = await import(pathToFileURL(require.resolve('vite')).href);
await build({
  root: mobileRoot,
  configFile: join(mobileRoot, 'vite.config.ts'),
  base: '/pos/',
  // The cabinet and checkout share the deployed API; never bake a local server into this build.
  define: { 'import.meta.env.VITE_API_URL': 'undefined' },
  build: { outDir: output, emptyOutDir: true },
});
