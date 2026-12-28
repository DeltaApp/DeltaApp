// the update manifest: without it, or with a wrong name in it, installed apps never see a new version
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'delta-manifest-'));
const run = () =>
  execFileSync(
    process.execPath,
    [
      '.github/scripts/latest-json.mjs',
      dir,
      '0.2.4',
      'https://github.com/DeltaApp/DeltaApp/releases/download/v0.2.4',
    ],
    { encoding: 'utf8', stdio: 'pipe' },
  );
const put = (name: string) => {
  writeFileSync(join(dir, name), 'x');
  writeFileSync(join(dir, `${name}.sig`), `sig of ${name}\n`);
};
try {
  // the names of the released files of v0.2.3, and those of the systems that came later
  for (const f of [
    'delta_0.2.4_amd64.AppImage',
    'delta_0.2.4_amd64.deb',
    'delta-0.2.4-1.x86_64.rpm',
    'delta_x64.app.tar.gz',
    'delta_aarch64.app.tar.gz',
    'delta_0.2.4_x64-setup.exe',
    'delta_0.2.4_x64_en-US.msi',
  ])
    put(f);
  for (const f of ['delta_0.2.4_x64.dmg', 'delta_0.2.4_android.apk'])
    writeFileSync(join(dir, f), 'x');
  assert.throws(
    run,
    /nothing for linux-aarch64/,
    'a system that would get no more updates stops the release',
  );
  for (const f of [
    'delta_0.2.4_aarch64.AppImage',
    'delta_0.2.4_arm64.deb',
    'delta-0.2.4-1.aarch64.rpm',
  ])
    put(f);
  const made = JSON.parse(run());
  assert.equal(made.version, '0.2.4');
  assert.ok(!Number.isNaN(Date.parse(made.pub_date)));
  const files = Object.fromEntries(
    Object.entries<any>(made.platforms).map(([k, v]) => [k, v.url.split('/').at(-1)]),
  );
  assert.deepEqual(files, {
    'linux-x86_64': 'delta_0.2.4_amd64.AppImage',
    'linux-x86_64-appimage': 'delta_0.2.4_amd64.AppImage',
    'linux-x86_64-deb': 'delta_0.2.4_amd64.deb',
    'linux-x86_64-rpm': 'delta-0.2.4-1.x86_64.rpm',
    'linux-aarch64': 'delta_0.2.4_aarch64.AppImage',
    'linux-aarch64-appimage': 'delta_0.2.4_aarch64.AppImage',
    'linux-aarch64-deb': 'delta_0.2.4_arm64.deb',
    'linux-aarch64-rpm': 'delta-0.2.4-1.aarch64.rpm',
    'windows-x86_64': 'delta_0.2.4_x64_en-US.msi',
    'windows-x86_64-msi': 'delta_0.2.4_x64_en-US.msi',
    'windows-x86_64-nsis': 'delta_0.2.4_x64-setup.exe',
    'darwin-x86_64': 'delta_x64.app.tar.gz',
    'darwin-x86_64-app': 'delta_x64.app.tar.gz',
    'darwin-aarch64': 'delta_aarch64.app.tar.gz',
    'darwin-aarch64-app': 'delta_aarch64.app.tar.gz',
  });
  for (const v of Object.values<any>(made.platforms))
    assert.equal(v.signature, `sig of ${v.url.split('/').at(-1)}`);
  rmSync(join(dir, 'delta_0.2.4_amd64.deb.sig'));
  assert.throws(run, /ENOENT/, 'nor is an unsigned file offered');
} finally {
  rmSync(dir, { recursive: true });
}
console.log('latest-json ok');
