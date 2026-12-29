// GameCube-only Progress tab: difficulties, areas, quests, and the raw story
// flags and quest counters behind them.

import {
  AREAS, DIFFICULTIES, NUM_STORY_FLAGS, QUESTS,
  describeStoryFlag, highestDifficulty, isQuestAvailable, missingForQuest,
  setAreaUnlocked, setHighestDifficulty, unlockQuest,
} from "../src/storyFlags.js";
import { field, grid, numberInput, section } from "./characterSections.js";

// Kept across re-renders and character switches.
let difficulty = 0;
let search = "";
let show = "named";
let onlySet = false;

const SHOW = {
  named: { label: "Flags with a known meaning", kinds: ["named"] },
  used: { label: "All flags the game's own scripts use", kinds: ["named", "script"] },
  all: { label: "All 1,024 flags", kinds: ["named", "script", "unknown"] },
};

function element(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}

function checkbox(label, checked, onChange) {
  const input = element("input", { type: "checkbox", checked });
  input.addEventListener("change", () => onChange(input.checked));
  return element("label", { className: "check" }, input, ` ${label}`);
}

function select(value, options, onChange) {
  const el = element("select");
  for (const [v, text] of options) el.append(element("option", { value: v, textContent: text, selected: v === value }));
  el.addEventListener("change", () => onChange(el.value));
  return el;
}

function tabs(labels, selected, onSelect) {
  const nav = element("div", { className: "char-tabs" });
  labels.forEach((label, i) => {
    const b = element("button", { type: "button", className: `char-tab${i === selected ? " active" : ""}`, textContent: label });
    b.addEventListener("click", () => onSelect(i));
    nav.append(b);
  });
  return nav;
}

function renderDifficulties(flags, rerender) {
  const box = section("Difficulties", "Unlocking marks Dark Falz as beaten on the difficulties before it. Locking marks both final bosses as not beaten.");
  const current = highestDifficulty(flags);
  grid(box).append(field("Highest unlocked", select(String(current), DIFFICULTIES.map((d, i) => [String(i), d]), (v) => {
    setHighestDifficulty(flags, Number(v));
    rerender();
  })));
  return box;
}

function renderAreas(flags, rerender) {
  const box = section("Areas unlocked", "Choices on the main transporter. Each also sets the boss before it, which split-screen and online games check instead. Forest and VR Temple are always open.");
  const row = grid(box);
  for (const area of AREAS) {
    const offline = flags.get(difficulty, area.offline);
    const online = flags.get(difficulty, area.online);
    const box_ = checkbox(area.name, offline && online, (on) => {
      setAreaUnlocked(flags, difficulty, area, on);
      rerender();
    });
    if (offline !== online) {
      box_.querySelector("input").indeterminate = true;
      box_.append(` (${offline ? "one-player only" : "split-screen and online only"})`);
    }
    row.append(box_);
  }
  return box;
}

function renderQuests(flags, rerender) {
  const box = section("Offline quests", "Unlock does what the game asks for: it marks the quests before it as cleared and opens the area it needs.");
  const body = element("tbody");
  for (const q of QUESTS) {
    const available = isQuestAvailable(flags, difficulty, q);
    const status = element("td");
    if (available) {
      status.textContent = "Available";
    } else {
      const unlock = element("button", { type: "button", className: "secondary", textContent: "Unlock" });
      unlock.setAttribute("aria-label", `Unlock ${q.name}`);
      unlock.addEventListener("click", () => {
        unlockQuest(flags, difficulty, q);
        rerender();
      });
      status.append(unlock, element("span", { className: "hint", textContent: ` Needs ${missingForQuest(flags, difficulty, q).join(", ")}` }));
    }
    const cleared = checkbox("Cleared", flags.get(difficulty, q.clearedFlag), (on) => {
      flags.set(difficulty, q.clearedFlag, on);
      rerender();
    });
    body.append(element("tr", {}, element("td", { textContent: `Ep ${q.episode}` }), element("td", { textContent: q.name }), element("td", {}, cleared), status));
  }
  box.append(element("table", { className: "items progress-table" }, body));
  return box;
}

function renderAllFlags(flags, rerender) {
  const box = section("All story flags", "Everything above is stored in these. Changing one here changes only that flag.");
  const body = element("tbody");
  const count = element("p", { className: "hint" });
  const list = () => {
    const query = search.trim().toLowerCase();
    body.replaceChildren();
    for (let flag = 0; flag < NUM_STORY_FLAGS; flag++) {
      const { kind, text } = describeStoryFlag(flag);
      const id = `0x${flag.toString(16).toUpperCase().padStart(3, "0")}`;
      const on = flags.get(difficulty, flag);
      if (!SHOW[show].kinds.includes(kind) || (onlySet && !on)) continue;
      if (query && !`${id} ${flag} ${text}`.toLowerCase().includes(query)) continue;
      const toggle = checkbox(id, on, (v) => {
        flags.set(difficulty, flag, v);
        rerender();
      });
      body.append(element("tr", {}, element("td", {}, toggle), element("td", { textContent: text })));
    }
    count.textContent = `${body.children.length} shown`;
  };
  const find = element("input", { type: "search", value: search });
  find.addEventListener("input", () => { search = find.value; list(); });
  grid(box).append(
    field("Show", select(show, Object.entries(SHOW).map(([k, v]) => [k, v.label]), (v) => { show = v; list(); })),
    field("Find by number or description", find),
    checkbox("Only flags that are set", onlySet, (v) => { onlySet = v; list(); }),
  );
  box.append(count, element("div", { className: "flag-list" }, element("table", { className: "items progress-table" }, body)));
  list();
  return box;
}

function renderCounters(c) {
  const box = section("Quest counters", "Numbers that quests save, mostly online and downloaded ones. They're shared by all difficulties, and each quest uses them its own way.");
  const row = grid(box, "field-grid compact");
  c.questCounters.forEach((value, i) => {
    row.append(field(`Counter ${i}`, numberInput(value, (v) => c.setQuestCounter(i, v), { max: 0xffffffff })));
  });
  return box;
}

export function renderProgress(c, rerender) {
  // Re-rendering rebuilds the flag list, so put its scroll position back.
  const refresh = () => {
    const top = document.querySelector(".flag-list")?.scrollTop ?? 0;
    const y = window.scrollY;
    rerender();
    document.querySelector(".flag-list").scrollTop = top;
    window.scrollTo(0, y);
  };
  const flags = c.storyFlags;
  return element("div", {},
    renderDifficulties(flags, refresh),
    element("p", { className: "hint", textContent: "Areas, quests and flags are saved separately for each difficulty:" }),
    tabs(DIFFICULTIES, difficulty, (i) => { difficulty = i; refresh(); }),
    renderAreas(flags, refresh),
    renderQuests(flags, refresh),
    renderAllFlags(flags, refresh),
    renderCounters(c),
  );
}
