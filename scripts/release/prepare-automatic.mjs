import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkChangelog, prepareRelease } from './changelog.mjs';

const git = (root, ...args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true }).trim();

export const automaticVersion = (sourceVersion, sequence) => {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(sourceVersion);
  const number = Number(sequence);
  if (!match || !Number.isSafeInteger(number) || number < 1)
    throw new Error('A stable source version and positive workflow run number are required.');
  const patch = Number(match[3]) + number;
  if (patch > 65535) throw new Error('Automatic patch version exceeds the Windows version limit.');
  return `${match[1]}.${match[2]}.${patch}`;
};

const replaceVersion = (root, path, pattern, oldVersion, version) => {
  const file = join(root, path);
  const content = readFileSync(file, 'utf8');
  const match = content.match(pattern);
  if (!match || match[2] !== oldVersion)
    throw new Error(`${path} does not contain the source version ${oldVersion}.`);
  writeFileSync(file, content.replace(pattern, `$1${version}$3`));
};

export const prepareAutomaticRelease = (
  root,
  {
    sequence = process.env.GITHUB_RUN_NUMBER,
    before = process.env.EMDECK_BASE_SHA,
    expectedSource = process.env.GITHUB_SHA,
  } = {}
) => {
  if (git(root, 'status', '--porcelain')) throw new Error('Start from a clean checkout.');
  const source = git(root, 'rev-parse', 'HEAD');
  if (expectedSource && source !== expectedSource)
    throw new Error('Checkout does not match the main push that started this workflow.');
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const version = automaticVersion(pkg.version, sequence);
  const tag = `v${version}`;
  if (git(root, 'tag', '--list', tag)) {
    const releaseCommit = git(root, 'rev-parse', `${tag}^{commit}`);
    const parents = git(root, 'rev-list', '--parents', '-n', '1', releaseCommit).split(' ');
    const subject = git(root, 'log', '-1', '--format=%s', releaseCommit);
    if (
      parents.length !== 2 ||
      parents[1] !== source ||
      subject !== `chore(release): automatic ${tag}`
    )
      throw new Error(`${tag} already identifies a different release.`);
    return { version, tag, source, reused: true };
  }

  const baseline = Number(sequence) === 1 ? `v${pkg.version}` : before;
  if (!baseline) throw new Error('The previous main SHA is required.');
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', baseline, source], {
      cwd: root,
      stdio: 'ignore',
      windowsHide: true,
    });
  } catch {
    throw new Error(`${baseline} is not an ancestor of the main push.`);
  }
  const changed = new Set(
    git(root, 'diff', '--name-only', '--diff-filter=AMR', baseline, source, '--', '.changes')
      .split('\n')
      .filter(path => path.startsWith('.changes/') && path !== '.changes/README.md')
  );
  const { fragments } = checkChangelog(root);
  for (const fragment of fragments) {
    if (!changed.has(`.changes/${fragment.name}`)) unlinkSync(fragment.path);
  }
  if (!fragments.some(fragment => changed.has(`.changes/${fragment.name}`))) {
    const short = source.slice(0, 12);
    writeFileSync(
      join(root, '.changes', `automatic-${short}.md`),
      `- Maintenance update from main merge ${short}.\n`
    );
  }

  replaceVersion(root, 'package.json', /("version": ")([^"]+)(")/, pkg.version, version);
  replaceVersion(
    root,
    'src-tauri/tauri.conf.json',
    /("version": ")([^"]+)(")/,
    pkg.version,
    version
  );
  replaceVersion(root, 'src-tauri/Cargo.toml', /^(version = ")([^"]+)(")/m, pkg.version, version);
  replaceVersion(
    root,
    'src-tauri/Cargo.lock',
    /(name = "emdeck-ide"\r?\nversion = ")([^"]+)(")/,
    pkg.version,
    version
  );
  prepareRelease(root, version, true);
  return { version, tag, source, reused: false };
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = prepareAutomaticRelease(process.cwd());
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `version=${result.version}\ntag=${result.tag}\nreused=${result.reused}\n`
    );
  console.log(`${result.reused ? 'Reusing' : 'Prepared'} ${result.tag} from ${result.source}.`);
}
