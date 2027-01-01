// The shapes ai/src/synthkb/manuals.py returns, and the limits in its chunk.py.

import type { UploadedDocument } from "./uploads";

/** How a manual is split into the passages that search finds, in characters. */
export type Chunking = { characters: number; overlap: number };

export const chunkLimits = { min: 300, max: 3000, usual: { characters: 1500, overlap: 200 } };

export const maxOverlap = (characters: number) => Math.floor(characters / 4);

export type ManualDetail = {
  document: UploadedDocument;
  chunking: Chunking;
  chunks: number;
  average_characters: number;
  preparing: boolean;
  problem: string | null;
  has_picture: boolean;
};

/** Why these sizes cannot be used, or nothing. */
export function chunkingProblem({ characters, overlap }: Chunking): string | undefined {
  const { min, max } = chunkLimits;
  if (!Number.isInteger(characters) || characters < min || characters > max) {
    return `The length must be a whole number from ${min} to ${max}.`;
  }
  if (!Number.isInteger(overlap) || overlap < 0 || overlap > maxOverlap(characters)) {
    return `With this length, the overlap must be from 0 to ${maxOverlap(characters)}.`;
  }
}
