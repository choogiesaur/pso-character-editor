# External reference material

Third-party content kept locally to inform work on this project, never
committed (see `.gitignore` in this folder — everything except this file and
the gitignore itself is excluded).

## `ep3-card-order-wiki.html`

Raw page content from the Fandom PSO wiki's Episode III card list:

<https://phantasystar.fandom.com/wiki/Phantasy_Star_Online_Episode_III_C.A.R.D._Revolution/Card_List>

The user supplied this directly (pasted from their own browser) after
`WebFetch` returned `HTTP 402 Payment Required` from its own fetch proxy on
this URL — Fandom itself isn't normally paywalled, so that looks like a tool/
proxy limitation rather than the site actually blocking access.

**Purpose:** a candidate source for the Episode III collection page's
still-unsolved "real game order" sort (see `project_ep3_true_card_order_unresolved`
in the auto-memory store). **Not authoritative** — per the user, corroborate
against real screenshots before trusting any part of it, the same as any
other fan wiki.

**What's saved:** only the first page load the user pasted, which the
platform truncated at 50,000 characters. It covers card numbers 1 through
roughly 63 (through the "51-100" table, cut off partway through). The page's
own table of contents lists far more sections - 1-50 through 451-477, plus
"Event cards" and "Unobtainable cards" - none of which are captured yet.

**Confirmed against the app's own data**, cross-referencing the wiki's
"card number" column (1, 2, 3, ...) with `web/data/ep3-cards.json` by name:
this numbering is *not* sequential card ID - it's the same in-game display
order the user demonstrated with real screenshots earlier (No.1 Akiko's Wok
= id 341, No.2 Saber = id 9, No.3 DB's Saber = id 15, No.4 Durandal = id 582,
matching exactly). The wiki content is a genuine lead, not a fan
reconstruction.

Extracted so far (wiki number → name, from the truncated HTML):

```
1  Akiko's Wok        11 Sword              21 Dark Flow          31 Chameleon Scythe   41 Plantain Huge Fan  51 Lightning Partisan
2  Saber               12 Flowen's Sword     22 Dagger             32 Partisan           42 Berdysh            52 Double Saber
3  DB's Saber          13 Last Survivor      23 Blade Dance        33 Brionac            43 Slicer             53 Stag Cutlery
4  Durandal            14 Dragon Slayer      24 Cross Scar         34 Vjaya              44 Slicer of Assassin 54 Monkey King Bar
5  Kaladbolg           15 Zanba              25 Berill's Hands     35 Red Partisan       45 Diska of Liberator 55 Black King Bar
6  Delsaber's Buster   16 Red Sword          26 Akiko's Wok Set    36 Imperial Pick      46 Diska of Braveman  56 Meteor Cudgel
7  Red Saber           17 Victor Axe         27 Twin Chakram       37 Soul Eater         47 Rappy's Fan        57 Double Cannon
8  Elysion             18 Chain Sawd (sic)   28 Red Dagger         38 Madam's Umbrella   48 Flight Fan         58 Photon Claw
9  Ancient Saber       19 Sealed J-Sword     29 P-Arm's Blade      39 Madam's Umbrella+  49 Red Slicer         59 Silence Claw
10 Lavis Cannon        20 Tsumikiri J-Sword  30 Lavis Blade        40 Madam's Parasol    50 Flight Cutter      60 Booma's Claw

61 Morning Glory
62 Rika's Claw
63 Rika's Claw+
(cut off here - "Heart Poumn..." partially visible, then truncated)
```

"Chain Sawd" at 18 reads as a wiki typo for "Chain Sword", going by every
other entry in that block being a sword-family weapon.

**To finish this:** either have the user paste the remaining sections in
further chunks, or find a way past the WebFetch 402 to pull the rest
directly.
