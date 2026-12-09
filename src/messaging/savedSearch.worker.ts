import MiniSearch from "minisearch";
import type {
  SavedSearchDocument,
  SavedSearchHit,
  SavedSearchRequest,
  SavedSearchResult,
} from "./savedSearch";

const MAX_RESULTS = 25;
const SNIPPET_BEFORE = 38;
const SNIPPET_AFTER = 84;
const WORD = /[\p{L}\p{M}\p{N}]+/gu;

function normalized(term: string) {
  return term.normalize("NFC").toLocaleLowerCase("ru").replaceAll("ё", "е");
}

const index = new MiniSearch<SavedSearchDocument>({
  idField: "messageId",
  fields: ["text"],
  tokenize: (text) => text.match(WORD) ?? [],
  processTerm: normalized,
  searchOptions: {
    combineWith: "AND",
    prefix: true,
    fuzzy: (term) => (term.length >= 5 ? 0.2 : false),
    maxFuzzy: 2,
  },
});

let documents = new Map<string, SavedSearchDocument>();

function makeHit(
  { messageId, text, sentAt }: SavedSearchDocument,
  terms: string[],
): SavedSearchHit {
  const found = new Set(terms);
  const word = Array.from(text.matchAll(WORD)).find((candidate) =>
    found.has(normalized(candidate[0])),
  );
  const index = word?.index ?? 0;
  const match = word?.[0] ?? "";
  const leading = Array.from(text.slice(0, index));
  const trailing = Array.from(text.slice(index + match.length));
  return {
    messageId,
    sentAt,
    before:
      (leading.length > SNIPPET_BEFORE ? "…" : "") +
      leading.slice(-SNIPPET_BEFORE).join(""),
    match,
    after:
      trailing.slice(0, SNIPPET_AFTER).join("") +
      (trailing.length > SNIPPET_AFTER ? "…" : ""),
  };
}

self.addEventListener("message", (event: MessageEvent<SavedSearchRequest>) => {
  const request = event.data;
  if (request.type === "index") {
    index.removeAll();
    index.addAll(request.documents);
    documents = new Map(
      request.documents.map((document) => [document.messageId, document]),
    );
    return;
  }

  const matches = index.search(request.query);
  const result: SavedSearchResult = {
    requestId: request.requestId,
    total: matches.length,
    hits: matches
      .slice(0, MAX_RESULTS)
      .map((match) => makeHit(documents.get(String(match.id))!, match.terms)),
  };
  self.postMessage(result);
});
