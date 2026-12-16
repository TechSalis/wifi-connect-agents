// Copy the canonical skill metadata.yaml files into packages/cli/metadata/
// so the published @wificonnect/cli package is self-contained. Runs as the
// npm `prebuild`/`dev` step; the copies are gitignored build artifacts.
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cliRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = join(cliRoot, '..', '..');
const outDir = join(cliRoot, 'metadata');
mkdirSync(outDir, { recursive: true });

for (const vendorType of ['mikrotik', 'omada', 'unifi', 'tp-link', 'generic']) {
  const src = join(repoRoot, 'packages', vendorType, vendorType, 'metadata.yaml');
  const dest = join(outDir, `${vendorType}.yaml`);
  if (existsSync(src)) {
    cpSync(src, dest);
  } else {
    console.warn(`copy-metadata: not found, skipping: ${src}`);
  }
}
