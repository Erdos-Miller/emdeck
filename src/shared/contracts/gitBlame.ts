export interface BlameRequest {
  path: string;
  line: number;
  content: string;
}

export type BlameResult =
  | {
      kind: 'committed';
      hash: string;
      author: string;
      email: string;
      timestamp: number;
      summary: string;
      originalPath: string;
      originalLine: number;
    }
  | { kind: 'uncommitted' | 'no-history' };

export interface BlamePort {
  read: (request: BlameRequest) => Promise<BlameResult>;
}

/** A gutter gesture captures the exact document and line visible to the user. */
export interface BlameContext extends BlameRequest {
  x: number;
  y: number;
  restoreFocus: () => void;
}
