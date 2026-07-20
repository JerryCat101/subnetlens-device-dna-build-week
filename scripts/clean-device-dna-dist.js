const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..');
const outputDir = path.resolve(repoRoot, 'dist-electron-device-dna');

if (
  path.dirname(outputDir) !== repoRoot
  || path.basename(outputDir) !== 'dist-electron-device-dna'
) {
  throw new Error(`Refusing to clean unexpected output directory: ${outputDir}`);
}

fs.rmSync(outputDir, {
  recursive: true,
  force: true,
  maxRetries: 10,
  retryDelay: 200,
});

console.log(`Cleaned Device DNA output: ${outputDir}`);
