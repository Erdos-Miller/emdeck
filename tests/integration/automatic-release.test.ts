import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { expect, it } from 'vitest';
import {
  automaticVersion,
  prepareAutomaticRelease,
} from '../../scripts/release/prepare-automatic.mjs';

const notice =
  'Pending release notes live in [`.changes/`](.changes/README.md).\n' +
  'Add a separate fragment for each change; do not add entries here.';
const git = (root: string, ...args: string[]) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
const write = (root: string, path: string, value: string) => writeFileSync(join(root, path), value);
const read = (root: string, path: string) => readFileSync(join(root, path), 'utf8');

const withRepository = (run: (root: string) => void) => {
  const base = realpathSync(tmpdir());
  const root = mkdtempSync(join(base, 'emdeck-auto-release-'));
  if (!root.startsWith(base + sep)) throw new Error('Unexpected fixture directory');
  try {
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'config', 'user.name', 'Release test');
    git(root, 'config', 'user.email', 'release-test@example.invalid');
    mkdirSync(join(root, '.changes'));
    mkdirSync(join(root, 'src-tauri'));
    write(root, '.changes/README.md', 'Contributor instructions.\n');
    write(
      root,
      'CHANGELOG.md',
      `# Changelog\n\n## Unreleased\n\n${notice}\n\n## 0.1.22\n\n- Previous release.\n`
    );
    write(root, 'package.json', '{\n  "version": "0.1.22"\n}\n');
    write(root, 'src-tauri/tauri.conf.json', '{\n  "version": "0.1.22"\n}\n');
    write(root, 'src-tauri/Cargo.toml', 'version = "0.1.22"\n');
    write(root, 'src-tauri/Cargo.lock', '[[package]]\nname = "emdeck-ide"\nversion = "0.1.22"\n');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'Previous release');
    git(root, 'tag', 'v0.1.22');
    run(root);
  } finally {
    if (resolve(root).startsWith(base + sep)) rmSync(root, { recursive: true, force: true });
  }
};

it('assigns each main workflow run a distinct patch version', () => {
  expect(automaticVersion('0.1.22', 1)).toBe('0.1.23');
  expect(automaticVersion('0.1.22', 2)).toBe('0.1.24');
  expect(automaticVersion('0.2.0', 3)).toBe('0.2.3');
});

it('prepares successive main merges without repeating older release notes', () => {
  withRepository(root => {
    write(root, '.changes/first.md', '- First merged feature.\n');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'Merge first feature');
    const firstSource = git(root, 'rev-parse', 'HEAD');
    git(root, 'switch', '--detach', '-q');
    expect(prepareAutomaticRelease(root, { sequence: 1, expectedSource: firstSource })).toEqual({
      version: '0.1.23',
      tag: 'v0.1.23',
      source: firstSource,
      reused: false,
    });
    expect(read(root, 'package.json')).toContain('"version": "0.1.23"');
    expect(read(root, 'src-tauri/tauri.conf.json')).toContain('"version": "0.1.23"');
    expect(read(root, 'src-tauri/Cargo.toml')).toContain('version = "0.1.23"');
    expect(read(root, 'src-tauri/Cargo.lock')).toContain('version = "0.1.23"');
    expect(read(root, 'CHANGELOG.md')).toContain('## 0.1.23\n\n- First merged feature.');
    expect(existsSync(join(root, '.changes/first.md'))).toBe(false);
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'chore(release): automatic v0.1.23');
    git(root, 'tag', 'v0.1.23');

    git(root, 'switch', '-q', 'main');
    expect(prepareAutomaticRelease(root, { sequence: 1, expectedSource: firstSource })).toEqual({
      version: '0.1.23',
      tag: 'v0.1.23',
      source: firstSource,
      reused: true,
    });
    expect(git(root, 'status', '--porcelain')).toBe('');
    write(root, '.changes/second.md', '- Second merged feature.\n');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'Merge second feature');
    const secondSource = git(root, 'rev-parse', 'HEAD');
    git(root, 'switch', '--detach', '-q');
    expect(
      prepareAutomaticRelease(root, {
        sequence: 2,
        before: firstSource,
        expectedSource: secondSource,
      }).version
    ).toBe('0.1.24');
    const changelog = read(root, 'CHANGELOG.md');
    expect(changelog).toContain('## 0.1.24\n\n- Second merged feature.');
    expect(changelog).not.toContain('First merged feature.');
    expect(existsSync(join(root, '.changes/first.md'))).toBe(false);
    expect(existsSync(join(root, '.changes/second.md'))).toBe(false);
  });
});

it('prepares older and newer merges independently when workflows finish out of order', () => {
  withRepository(root => {
    write(root, '.changes/first.md', '- First merged feature.\n');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'Merge first feature');
    const firstSource = git(root, 'rev-parse', 'HEAD');
    write(root, '.changes/second.md', '- Second merged feature.\n');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'Merge second feature');
    const secondSource = git(root, 'rev-parse', 'HEAD');
    git(root, 'switch', '--detach', '-q');

    expect(
      prepareAutomaticRelease(root, {
        sequence: 2,
        before: firstSource,
        expectedSource: secondSource,
      }).version
    ).toBe('0.1.24');
    expect(read(root, 'CHANGELOG.md')).toContain('- Second merged feature.');
    expect(read(root, 'CHANGELOG.md')).not.toContain('- First merged feature.');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'chore(release): automatic v0.1.24');
    git(root, 'tag', 'v0.1.24');

    git(root, 'switch', '--detach', '-q', firstSource);
    expect(
      prepareAutomaticRelease(root, { sequence: 1, expectedSource: firstSource }).version
    ).toBe('0.1.23');
    expect(read(root, 'CHANGELOG.md')).toContain('- First merged feature.');
    expect(read(root, 'CHANGELOG.md')).not.toContain('- Second merged feature.');
  });
});

it('records a maintenance note when a merge has no release fragment', () => {
  withRepository(root => {
    write(root, 'README.md', 'Documentation update.\n');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'Merge documentation update');
    const source = git(root, 'rev-parse', 'HEAD');
    git(root, 'switch', '--detach', '-q');
    expect(prepareAutomaticRelease(root, { sequence: 1, expectedSource: source }).version).toBe(
      '0.1.23'
    );
    expect(read(root, 'CHANGELOG.md')).toContain(
      `- Maintenance update from main merge ${source.slice(0, 12)}.`
    );
  });
});
