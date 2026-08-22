// The game's own deck validation, ported from newserv's
// Episode3::RulerServer::verify_deck.
//
// This matters to an editor because the check runs against the card
// collection: lowering a card's count can invalidate a deck that depends on
// it, and the game's response is to delete the deck ("The corrupt or
// compromised Deck has been deleted."), not to warn about it. So an edit to
// the collection can destroy decks the user never touched.

// The game verifies a fixed 31-entry array: the SC card plus 30 others.
export const DECK_VERIFY_SLOTS = 0x1f;

// The game's own return codes, kept as-is so they can be matched against
// newserv or a disassembly without translation.
export const DeckError = {
  NO_DEFINITION: -0x7c,
  SC_SLOT_NOT_SC: -0x80,
  TOO_MANY_COPIES: -0x7f,
  NOT_ENOUGH_OWNED: -0x7b,
  SC_IN_DECK_BODY: -0x7a,
  ITEM_UNDER_ARKZ_SC: -0x7e,
  CREATURE_UNDER_HUNTERS_SC: -0x7d,
};

const DECK_ERROR_TEXT = {
  [DeckError.NO_DEFINITION]: "contains a card the game doesn't know",
  [DeckError.SC_SLOT_NOT_SC]: "doesn't start with a story character card",
  [DeckError.TOO_MANY_COPIES]: "uses more than 3 copies of a card",
  [DeckError.NOT_ENOUGH_OWNED]: "uses more copies of a card than the collection holds",
  [DeckError.SC_IN_DECK_BODY]: "uses a story character card as an ordinary card",
  [DeckError.ITEM_UNDER_ARKZ_SC]: "uses an item card under an Arkz character",
  [DeckError.CREATURE_UNDER_HUNTERS_SC]: "uses a creature card under a Hunters character",
};

export function deckErrorText(code) {
  return DECK_ERROR_TEXT[code] ?? `fails the game's deck check (${code})`;
}

const SC_TYPES = new Set(["HUNTERS_SC", "ARKZ_SC"]);

// `definitionFor(cardId)` returns the card's table entry (anything with a
// `type`), or null/undefined if the ID isn't a real card. `counts` is
// optional: without it the ownership rule is skipped, which is how the game
// verifies a deck it isn't checking against a collection.
//
// Returns { code, cardId }: code 0 means the deck passes.
export function verifyDeck(cardIds, definitionFor, counts = null) {
  const ids = [...cardIds];
  if (!ids.length) return { code: 0, cardId: null };

  for (const id of ids) {
    if (!definitionFor(id)) return { code: DeckError.NO_DEFINITION, cardId: id };
  }

  const sc = definitionFor(ids[0]);
  if (!sc || !SC_TYPES.has(sc.type)) return { code: DeckError.SC_SLOT_NOT_SC, cardId: ids[0] };
  const isArkz = sc.type === "ARKZ_SC";

  for (let z = 1; z < ids.length; z++) {
    let copies = 0;
    for (let w = 1; w < ids.length; w++) if (ids[z] === ids[w]) copies++;
    if (copies > 3) return { code: DeckError.TOO_MANY_COPIES, cardId: ids[z] };

    if (counts && (counts[ids[z]] ?? 0) < copies) {
      return { code: DeckError.NOT_ENOUGH_OWNED, cardId: ids[z] };
    }

    const def = definitionFor(ids[z]);
    if (!def) return { code: DeckError.SC_IN_DECK_BODY, cardId: ids[z] };
    if (SC_TYPES.has(def.type)) return { code: DeckError.SC_IN_DECK_BODY, cardId: ids[z] };
    if (def.type === "ITEM" && isArkz) return { code: DeckError.ITEM_UNDER_ARKZ_SC, cardId: ids[z] };
    if (def.type === "CREATURE" && !isArkz) return { code: DeckError.CREATURE_UNDER_HUNTERS_SC, cardId: ids[z] };
  }

  return { code: 0, cardId: null };
}

// How many copies of each card the collection must hold for every deck to
// pass the ownership rule.
//
// The game checks one deck at a time, so the requirement is the largest number
// of copies any single deck uses - not the total across decks. The SC card in
// slot 0 is excluded because the game never checks ownership for it.
export function requiredCountsForDecks(decks) {
  const required = new Map();
  for (const cardIds of decks) {
    const ids = [...cardIds];
    if (ids.length < 2) continue;
    const perDeck = new Map();
    for (let z = 1; z < ids.length; z++) {
      perDeck.set(ids[z], (perDeck.get(ids[z]) ?? 0) + 1);
    }
    for (const [id, n] of perDeck) {
      if (n > (required.get(id) ?? 0)) required.set(id, n);
    }
  }
  return required;
}

// The cards a collection is short of, given what the decks need.
export function shortfallForDecks(decks, counts) {
  const short = [];
  for (const [id, need] of requiredCountsForDecks(decks)) {
    const held = counts[id] ?? 0;
    if (held < need) short.push({ cardId: id, held, need });
  }
  return short.sort((a, b) => a.cardId - b.cardId);
}
