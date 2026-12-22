// The shapes ai/src/synthkb/request_routes.py returns.

export type ManualRequest = {
  id: number;
  maker: string;
  name: string;
  status: "open" | "accepted" | "fulfilled" | "declined";
  votes: number;
  voted: boolean;
  created_at: string;
  reason: string | null;
  item_id: number | null;
};

export type RequestBoard = { active: ManualRequest[]; total: number; closed: ManualRequest[] };

export const requestTitle = ({ maker, name }: { maker: string; name: string }) =>
  `${maker} ${name}`;

export const voteCount = (votes: number) => `${votes} ${votes === 1 ? "vote" : "votes"}`;
