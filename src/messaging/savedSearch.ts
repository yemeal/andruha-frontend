export type SavedSearchDocument = {
  messageId: string;
  text: string;
  sentAt: string;
};

export type SavedSearchRequest =
  | { type: "index"; documents: SavedSearchDocument[] }
  | { type: "search"; requestId: number; query: string };

export type SavedSearchHit = Pick<
  SavedSearchDocument,
  "messageId" | "sentAt"
> & {
  before: string;
  match: string;
  after: string;
};

export type SavedSearchResult = {
  requestId: number;
  total: number;
  hits: SavedSearchHit[];
};
