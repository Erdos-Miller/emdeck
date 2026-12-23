export interface PathMatch {
  start: number;
  end: number;
  path: string;
  line?: number;
  column?: number;
}

// An extension is required: agent output is full of bare words that are not paths.
const REFERENCE =
  /(?:[A-Za-z]:[\\/]|\.{0,2}[\\/])?[\w@+~.-]+(?:[\\/][\w@+~.-]+)*\.[A-Za-z]\w*(?::\d+){0,2}/g;
const QUOTED_REFERENCE =
  /(["'`])((?:[A-Za-z]:[\\/]|\.{0,2}[\\/])?[\w@+~(). -]+(?:[\\/][\w@+~(). -]+)*\.[A-Za-z]\w*(?::\d+){0,2})\1/g;
const URL = /\w+:\/\/\S+/g;

// Without a directory to vouch for it, `self.method` is indistinguishable from a file.
const SOURCE_EXTENSIONS = new Set([
  'bash',
  'c',
  'cjs',
  'cpp',
  'cs',
  'css',
  'go',
  'h',
  'hpp',
  'html',
  'htm',
  'java',
  'js',
  'json',
  'jsx',
  'kt',
  'lock',
  'md',
  'mjs',
  'php',
  'py',
  'rb',
  'rs',
  'scss',
  'sh',
  'sql',
  'svelte',
  'swift',
  'toml',
  'ts',
  'tsx',
  'txt',
  'vue',
  'xml',
  'yaml',
  'yml',
]);

const named = (path: string) =>
  /[\\/]/.test(path) || SOURCE_EXTENSIONS.has(path.split('.').pop()?.toLowerCase() ?? '');

export const isHtmlPath = (match: PathMatch) => /\.html?$/i.test(match.path) && !match.line;

const ranges = (text: string, pattern: RegExp) =>
  [...text.matchAll(pattern)].map(match => [match.index, match.index + match[0].length] as const);

// A wrapped line is one logical string laid over fixed-width rows, so offsets divide.
export const linkRange = (match: PathMatch, startRow: number, columns: number) => ({
  start: { x: (match.start % columns) + 1, y: startRow + Math.floor(match.start / columns) },
  end: {
    x: ((match.end - 1) % columns) + 1,
    y: startRow + Math.floor((match.end - 1) / columns),
  },
});

export const findPaths = (text: string): PathMatch[] => {
  const urls = ranges(text, URL);
  const matches: PathMatch[] = [];
  const add = (reference: string, start: number) => {
    const end = start + reference.length;
    if (urls.some(([from, to]) => start < to && end > from)) return;
    if (matches.some(match => start < match.end && end > match.start)) return;
    const suffix = /:(\d+)(?::(\d+))?$/.exec(reference);
    const path = suffix ? reference.slice(0, suffix.index) : reference;
    if (!named(path)) return;
    const line = suffix ? Number(suffix[1]) : undefined;
    const column = suffix?.[2] ? Number(suffix[2]) : undefined;
    matches.push({ start, end, path, line, column });
  };
  for (const match of text.matchAll(QUOTED_REFERENCE)) add(match[2], match.index + 1);
  for (const match of text.matchAll(REFERENCE)) add(match[0], match.index);
  return matches.sort((a, b) => a.start - b.start);
};
