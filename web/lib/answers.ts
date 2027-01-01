// The shapes ai/src/synthkb/answers.py returns.

import type { Item } from "./uploads";

export const MAX_QUESTION = 500;
/** In 24 hours, without an account. */
export const VISITOR_QUESTIONS = 3;

export type Citation = {
  kind: "passage" | "spec";
  document_id: number;
  page: number;
  quote: string;
};

export type Point = { text: string; citations: Citation[] };

export type CitedManual = {
  id: number;
  revision: string | null;
  source_url: string | null;
  item: Item;
};

export type Answer = {
  id: number;
  question: string;
  created_at: string;
  status: "answered" | "not_found" | "failed" | "pending" | "withdrawn";
  title: string | null;
  points: Point[];
  documents: CitedManual[];
  items: Item[];
  helpful: boolean | null;
  /** For visitors: how many more they can ask now. */
  questions_left: number | null;
};

/** Why a question was refused, from the error code the AI service sent. */
export function askError(code: string): string {
  switch (code) {
    case "daily_limit":
      return "You have asked 30 questions in the last 24 hours, which is the limit. Try again later.";
    case "visitor_limit":
      return `You have asked ${VISITOR_QUESTIONS} questions in the last 24 hours, which is the limit without an account. You can ask again tomorrow.`;
    case "visitor_busy":
      return "The questions we can answer without an account are used up for now. Try again later.";
    case "not_human":
      return "We could not check that you are not a bot. Try again if you like.";
    case "spending_limit":
      return "Synth KB has reached its limit for answers today. Try again later.";
    case "item_not_found":
      return "That item no longer exists. Ask from the home page instead.";
    case "rack_not_found":
      return "That rack no longer exists. Ask from the home page instead.";
    case "status_422":
      return `Write a question of 3 to ${MAX_QUESTION} characters.`;
    case "answer_failed":
      return "We couldn't write an answer we can back up. Try again, or ask it another way. This one doesn't count towards your daily limit.";
    default:
      return "Asking isn't working right now. Try again in a moment.";
  }
}
