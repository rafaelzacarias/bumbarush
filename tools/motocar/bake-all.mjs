/** Rebuilds everything in public/models from a Motocar Parintins checkout: npm run models */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
for (const file of fs.readdirSync(here).filter((name) => /^bake-(?!all)/.test(name)).sort()) {
  console.log(file);
  const { status } = spawnSync(process.execPath, [here + file], { stdio: 'inherit' });
  if (status) process.exit(status);
}
