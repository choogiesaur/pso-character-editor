// Rare cards are not counted the way ordinary cards are.
//
// A card ranked S, SS, E or D2 gets one entry in the save's `rare_tokens`
// array per copy held - the game's anti-memory-editing measure, since the
// count in card_counts can be cross-checked against the tokens. The array has
// a fixed 450 slots, and it sits immediately before the deck array:
//
//   rare_tokens  0x05A4 + 450 * 8 = 0x13B4
//   unknown_a7   0x13B4 + 0x80    = 0x1434  <- decks start here
//
// So a collection claiming more rare copies than 450 makes the game write
// tokens past the end of the array, through unknown_a7 and into the decks.
// The visible symptom is the game deleting decks on load ("The corrupt or
// compromised Deck has been deleted."), which is why an editor has to keep
// the total inside the budget rather than treat card counts as free.

export const RARE_TOKEN_SLOTS = 450;

export const TOKEN_BACKED_RANKS = new Set(["S", "SS", "E", "D2"]);

export const isTokenBackedRank = (rank) => TOKEN_BACKED_RANKS.has(rank);

// `rankFor(cardId)` returns the card's rank, or undefined for a non-card.
export function rareTokensUsed(counts, rankFor) {
  let used = 0;
  for (let id = 0; id < counts.length; id++) {
    if (counts[id] > 0 && isTokenBackedRank(rankFor(id))) used += counts[id];
  }
  return used;
}

export function rareTokenBudget(counts, rankFor) {
  const used = rareTokensUsed(counts, rankFor);
  return { used, capacity: RARE_TOKEN_SLOTS, over: Math.max(0, used - RARE_TOKEN_SLOTS) };
}

// The largest number of copies a rare card may be raised to without pushing
// the total past the budget, given what the rest of the collection already
// claims.
export function headroomForCard(counts, rankFor, cardId) {
  if (!isTokenBackedRank(rankFor(cardId))) return Infinity;
  const others = rareTokensUsed(counts, rankFor) - counts[cardId];
  return Math.max(0, RARE_TOKEN_SLOTS - others);
}

// Brings a collection back inside the budget by trimming rare cards, taking
// from the largest stacks first so the collection stays as broad as possible
// and cards held in ones and twos - the ones decks actually depend on - are
// the last to be touched. Returns the number of copies removed.
export function trimRareCardsToFit(counts, rankFor, floor = 0) {
  let { over } = rareTokenBudget(counts, rankFor);
  if (over <= 0) return 0;

  const rare = [];
  for (let id = 0; id < counts.length; id++) {
    if (counts[id] > floor && isTokenBackedRank(rankFor(id))) rare.push(id);
  }

  let removed = 0;
  while (over > 0) {
    rare.sort((a, b) => counts[b] - counts[a]);
    const top = rare[0];
    if (top === undefined || counts[top] <= floor) break;
    counts[top] -= 1;
    removed += 1;
    over -= 1;
    if (counts[top] <= floor) rare.shift();
  }
  return removed;
}
