export declare const automaticVersion: (sourceVersion: string, sequence: number | string) => string;

export declare const prepareAutomaticRelease: (
  root: string,
  options?: { sequence?: number | string; before?: string; expectedSource?: string | null }
) => { version: string; tag: string; source: string; reused: boolean };
