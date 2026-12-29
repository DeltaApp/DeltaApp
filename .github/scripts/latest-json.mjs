// The manifest that installed apps ask for updates:
//   node latest-json.mjs <folder with the signed files> <version> <address the files are uploaded to> > latest.json
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ARCH = { amd64: 'x86_64', x64: 'x86_64', x86_64: 'x86_64', arm64: 'aarch64', aarch64: 'aarch64' };
/** end of the name, system, installer, and whether it is what the system gets when its installer is not listed */
const KINDS = [
  ['.AppImage', 'linux', 'appimage', true],
  ['.deb', 'linux', 'deb'],
  ['.rpm', 'linux', 'rpm'],
  ['.msi', 'windows', 'msi', true],
  ['-setup.exe', 'windows', 'nsis'],
  ['.app.tar.gz', 'darwin', 'app', true],
];
const EXPECTED = ['linux-x86_64', 'linux-aarch64', 'windows-x86_64', 'darwin-x86_64', 'darwin-aarch64'];

const [dir, version, base] = process.argv.slice(2);
const platforms = {};
for (const name of readdirSync(dir).sort()) {
  const kind = KINDS.find(([end]) => name.endsWith(end));
  if (!kind) continue;
  const [, system, installer, standard] = kind;
  const arch = ARCH[name.match(/[_.-](amd64|x64|x86_64|arm64|aarch64)(?=[_.-])/)?.[1]];
  if (!arch) throw new Error(`${name}: for which processor?`);
  const entry = { signature: readFileSync(join(dir, `${name}.sig`), 'utf8').trim(), url: `${base}/${name}` };
  platforms[`${system}-${arch}-${installer}`] = entry;
  if (standard) platforms[`${system}-${arch}`] = entry;
}
const missing = EXPECTED.filter((p) => !platforms[p]);
if (missing.length) throw new Error(`nothing for ${missing.join(', ')}`);
console.log(JSON.stringify({ version, notes: 'See the assets to download this version and install.', pub_date: new Date().toISOString(), platforms }, null, 2));
