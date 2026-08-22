// Rare cards are not counted the way ordinary cards are.
//
// A card ranked S, SS, E or D2 gets one entry in the save's `rare_tokens`
// array per copy held - the game's anti-memory-editing measure, since the
// count in card_counts can be cross-checked against the tokens.
//
// No card in the table is natively D2: the eleven base ranks are E, N1-N4,
// R1-R4, S and SS, and D1/D2 are offline ranks the rank-override flags
// produce at play time. D2 stays in the set below to match the rule the game
// states, but in practice this means S, SS and E.
//
// The array has a fixed 450 slots, and it sits immediately before the decks:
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

// ---------------------------------------------------------------- encoding

// A token packs into 64 bits as:
//
//   ???????? PPPPPPPP PPPPVVVV VVVVVVVV VVVVVVVV VVVVVVVV VVVVVVVV VVVVVVVV
//
// The top byte is not read by the game's decoder; P is a prime between 1009
// and 2039; V is a 44-bit value whose remainder modulo P is the card ID. The
// game recomputes a rare card's count by decoding every token and tallying
// the IDs, so tokens are what actually decide the count - writing card_counts
// alone leaves a claim the game will overwrite the next time it recounts.
export const RARE_TOKEN_PRIME_MIN = 1009;
export const RARE_TOKEN_PRIME_MAX = 2039;

export const RARE_TOKEN_PRIMES = (() => {
  const primes = [];
  for (let n = RARE_TOKEN_PRIME_MIN; n <= RARE_TOKEN_PRIME_MAX; n++) {
    let prime = n > 1;
    for (let d = 2; d * d <= n; d++) {
      if (n % d === 0) { prime = false; break; }
    }
    if (prime) primes.push(n);
  }
  return primes;
})();

const V_BITS = 44n;
const V_MASK = (1n << V_BITS) - 1n;

export function decodeRareToken(value) {
  if (value === 0n) return null;
  const prime = Number((value >> V_BITS) & 0xfffn);
  if (prime < RARE_TOKEN_PRIME_MIN || prime > RARE_TOKEN_PRIME_MAX) return null;
  return { prime, cardId: Number((value & V_MASK) % BigInt(prime)) };
}

// `random` returns a float in [0, 1); injectable so tests can be deterministic.
export function encodeRareToken(cardId, random = Math.random) {
  const prime = RARE_TOKEN_PRIMES[Math.floor(random() * RARE_TOKEN_PRIMES.length)];
  const p = BigInt(prime);
  // V = k*P + cardId, with k chosen so V stays inside 44 bits.
  const maxK = (V_MASK - BigInt(cardId)) / p;
  const k = BigInt(Math.floor(random() * Number(maxK)));
  const v = k * p + BigInt(cardId);
  const high = BigInt(Math.floor(random() * 256));
  return (high << 56n) | (BigInt(prime) << V_BITS) | v;
}

// One token per copy held, for every card the game tracks this way.
export function buildRareTokens(counts, rankFor, random = Math.random) {
  const tokens = [];
  for (let id = 0; id < counts.length; id++) {
    if (!isTokenBackedRank(rankFor(id))) continue;
    for (let n = 0; n < counts[id]; n++) {
      if (tokens.length >= RARE_TOKEN_SLOTS) return tokens;
      tokens.push(encodeRareToken(id, random));
    }
  }
  return tokens;
}
