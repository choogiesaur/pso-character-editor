let itemNamesPromise = null;

// Item identifier -> name table for GC-era items (data1[0..2], 3 bytes, hex
// e.g. "000100" = "Saber"). Sourced from newserv's system/item-tables/
// names-v3.json. There's no meseta entry here — that's handled as its own
// dedicated field in the UI, not through this search.
export function loadItemNames() {
  if (!itemNamesPromise) {
    itemNamesPromise = fetch("./data/item-names.json")
      .then((res) => res.json())
      .then((obj) => new Map(Object.entries(obj)));
  }
  return itemNamesPromise;
}

// A text input with a filtered, click-to-select results list beneath it.
// `itemNames` is the Map from loadItemNames(). `initialHex` pre-fills the
// input with the current item's name (or its raw hex if unrecognized).
// `onSelect(hex)` fires when the user picks a result.
export function createItemSearchInput(itemNames, initialHex, onSelect) {
  const wrap = document.createElement("div");
  wrap.className = "item-search";

  const input = document.createElement("input");
  input.type = "text";
  input.className = "item-search-input";
  input.placeholder = "Search item name…";
  input.value = itemNames.get(initialHex) ?? `(unknown: ${initialHex})`;
  input.autocomplete = "off";

  const results = document.createElement("div");
  results.className = "item-search-results";
  results.hidden = true;

  function showResults(query) {
    const q = query.trim().toLowerCase();
    results.innerHTML = "";
    if (!q) {
      results.hidden = true;
      return;
    }
    let count = 0;
    for (const [hex, name] of itemNames) {
      if (!name.toLowerCase().includes(q)) continue;
      const row = document.createElement("div");
      row.className = "item-search-result";
      row.textContent = name;
      row.addEventListener("mousedown", (e) => {
        e.preventDefault();
        input.value = name;
        results.hidden = true;
        onSelect(hex);
      });
      results.appendChild(row);
      count++;
      if (count >= 40) break;
    }
    results.hidden = count === 0;
  }

  input.addEventListener("input", () => showResults(input.value));
  input.addEventListener("focus", () => input.select());
  input.addEventListener("blur", () => {
    // Delay so the mousedown handler on a result fires before we hide it.
    setTimeout(() => (results.hidden = true), 150);
  });

  wrap.append(input, results);
  wrap.refresh = (hex) => {
    input.value = itemNames.get(hex) ?? `(unknown: ${hex})`;
  };
  return wrap;
}
