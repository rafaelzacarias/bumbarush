import { defineConfig } from 'vite';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const { version } = require('./package.json');
const buildId = (process.env.VITE_BUILD_ID || process.env.GITHUB_SHA || 'dev').slice(0, 7);
const buildDate = process.env.VITE_BUILD_DATE || new Date().toISOString().slice(0, 10);

/** The models keep their names, so the worker gets their list and a version that changes with their bytes. */
const precacheModels = {
  name: 'precache-models',
  apply: 'build',
  writeBundle({ dir }) {
    const file = `${dir}/sw.js`, names = fs.readdirSync('public/models').sort();
    const hash = createHash('sha256');
    for (const name of names) hash.update(fs.readFileSync(`public/models/${name}`));
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8')
      .replace('/* MODELS */', names.map((name) => `'./models/${name}',`).join('\n  '))
      .replace(/const VERSION = '([^']+)'/, `const VERSION = '$1-${hash.digest('hex').slice(0, 8)}'`));
  },
};

export default defineConfig({
  plugins: [precacheModels],
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __BUILD_ID__: JSON.stringify(buildId),
    __BUILD_DATE__: JSON.stringify(buildDate),
  },
  server: {
    host: true,
    port: 5174,
  },
  build: {
    target: 'es2020',
    minify: 'esbuild',
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
        },
      },
    },
  },
});
