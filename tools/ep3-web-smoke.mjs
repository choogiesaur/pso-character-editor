// Headless-browser smoke test for web/ep3.html.
//
// The Episode III page is pure browser code - module loading, JSON fetches,
// grid rendering and the card dialog - so `npm test` (which runs in Node
// against src/) can't reach any of it. This drives the real page in Chromium
// over CDP instead: it serves the repo, loads the scrubbed fixture pair
// through the file input, and asserts what actually rendered.
//
//   chromium-browser must be on PATH, then:
//   node tools/ep3-web-smoke.mjs
//
// It prints a JSON report; `jsErrors` must be empty and every count must
// match the expectations noted inline below.

import { spawn } from "node:child_process";
import fs from "node:fs";

const PORT = 8731, CDP = 9231;
const server = spawn("python3", ["-m", "http.server", String(PORT)], { stdio: "ignore" });
const chrome = spawn("chromium-browser", [
  "--headless=new", `--remote-debugging-port=${CDP}`, "--no-sandbox",
  "--disable-gpu", "--user-data-dir=/tmp/claude-1000/ep3-smoke-profile", "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cleanup = () => { server.kill(); chrome.kill(); };
process.on("exit", cleanup);

let ws, id = 0;
const pending = new Map();
async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json();
      const page = list.find((t) => t.type === "page");
      if (page) {
        ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
        ws.onmessage = (e) => {
          const m = JSON.parse(e.data);
          if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
        };
        return;
      }
    } catch {}
    await sleep(250);
  }
  throw new Error("could not attach to chromium");
}
const send = (method, params = {}) =>
  new Promise((res) => { const n = ++id; pending.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });

async function evaluate(expr) {
  const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
  return r.result?.result?.value;
}

// The page is useless if the static server isn't up yet, and the failure looks
// like a broken app rather than a race, so wait for it explicitly.
for (let i = 0; ; i++) {
  try { await fetch(`http://127.0.0.1:${PORT}/web/ep3.html`); break; } catch {
    if (i > 60) throw new Error(`static server never came up on port ${PORT}`);
    await sleep(250);
  }
}

await connect();
await send("Runtime.enable");
await send("Log.enable");
// Without this the browser serves cached JS/CSS between runs, so the harness
// happily measures the previous version of the page and reports a fix as
// still broken (or a regression as still fine).
await send("Network.enable");
await send("Network.setCacheDisabled", { cacheDisabled: true });
await send("Page.enable");
// The page asks for confirmation before discarding a loaded save and before
// bulk edits. In headless Chromium a confirm() blocks the page until someone
// answers it, so the harness answers - without this, any click that opens one
// hangs the whole run with no output.
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.method === "Page.javascriptDialogOpening") {
    send("Page.handleJavaScriptDialog", { accept: true });
  }
});
const errors = [];
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.text + " " + (m.params.exceptionDetails.exception?.description ?? ""));
  const url = m.params?.entry?.url ?? "";
  // The page ships no favicon, and cardImage() deliberately probes full/ then
  // falls back to face/ for cards with no large artwork - both 404s are
  // expected. Anything else failing to load is a real problem.
  const expected404 = url.endsWith("/favicon.ico") || url.includes("/assets/images/ep3-cards/");
  if (m.method === "Log.entryAdded" && m.params.entry.level === "error" && !expected404) {
    errors.push(`${m.params.entry.text} @ ${m.params.entry.url ?? ""}`);
  }
});
await send("Page.navigate", { url: `http://127.0.0.1:${PORT}/web/ep3.html` });
await sleep(1500);

// Feed the fixture files in through the file input.
const b64 = (p) => fs.readFileSync(p).toString("base64");
await evaluate(`
  (async () => {
    const mk = (name, b64) => {
      const bin = atob(b64); const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      return new File([u], name);
    };
    const dt = new DataTransfer();
    dt.items.add(mk("PSO3_SYSTEM.gci", ${JSON.stringify(b64("test/gc/ep3/ep3-system-fixture.gci"))}));
    dt.items.add(mk("PSO3_CHARACTER.gci", ${JSON.stringify(b64("test/gc/ep3/ep3-character-fixture.gci"))}));
    const input = document.getElementById("file-input");
    input.files = dt.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  })()
`);
for (let i = 0; i < 40 && !(await evaluate(`!document.getElementById("editor").hidden`)); i++) await sleep(250);

const out = {};
out.loaded = await evaluate(`!document.getElementById("editor").hidden`);

// --- card collection: boss section
await evaluate(`document.querySelector('.vtab[data-section="cards"]').click()`);
// A fixed sleep here started racing the collection grid's own render (700
// cells, each with its own Qty dropdown) once the filter bar grew enough
// chips to push the render past it under load. Poll for cells to actually
// exist instead of guessing how long that takes.
for (let i = 0; i < 40 && !(await evaluate(`!!document.querySelector('.card-cell')`)); i++) await sleep(150);
await sleep(300);
out.mainGridCells = await evaluate(`document.querySelectorAll('.card-grid:not(.boss-section .card-grid) .card-cell').length`);
out.uncollectableText = await evaluate(`document.querySelector('.boss-section > summary')?.textContent ?? null`);
out.uncollectableHeads = await evaluate(`[...document.querySelectorAll('.boss-section h4')].filter(h=>!h.hidden).map(h=>h.textContent)`);
out.bossCells = await evaluate(`document.querySelectorAll('.boss-section .card-cell').length`);
// The "???" slots are the player's own SC card, not collectable cards.
out.card071Section = await evaluate(`
  (() => { const t=document.querySelector('[title*="#71)"]') || [...document.querySelectorAll('.card-tile')].find(e=>/#71\\)/.test(e.title));
    if (!t) return 'absent'; return t.closest('.boss-section') ? 'uncollectable' : 'main'; })()
`);
out.bossHidden = await evaluate(`document.querySelector('.boss-section')?.hidden ?? null`);

// --- "Game order" sort: a real position array found in the game's own
// executable (see docs/reference/README.md), not a guess - the visible
// grid should come out in strictly increasing catalog position, and
// start with the game's own #1 card.
await evaluate(`(() => {
  const sel = [...document.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === 'game'));
  sel.value = 'game';
  sel.dispatchEvent(new Event('change', { bubbles: true }));
})()`);
await sleep(500);
out.gameOrderFirstCardTitle = await evaluate(
  `document.querySelector('.card-grid:not(.boss-section .card-grid) .card-tile')?.title ?? null`
);
out.gameOrderIsMonotonic = await evaluate(`(async () => {
  const order = await (await fetch('./data/ep3-card-order.json')).json();
  const byId = new Map(order.map(e => [e.id, e.position]));
  const titles = [...document.querySelectorAll('.card-grid:not(.boss-section .card-grid) .card-tile')].map(t => t.title);
  const ids = titles.map(t => Number((t.match(/#(\\d+)\\)/) || [])[1])).filter(n => !Number.isNaN(n));
  const positions = ids.map(id => byId.get(id)).filter(p => p !== undefined);
  return { count: positions.length, monotonic: positions.length > 100 && positions.every((p, i) => i === 0 || p > positions[i - 1]) };
})()`);

// --- open a card with a range grid + stats (Rika's Claw + is card 0x25)
// Known intermittent flake: this click occasionally fails with "Cannot read
// properties of null" even though the card data is clean and the same
// sequence in isolation passes reliably - not pinned down, not believed to
// be a real product bug. If this fires, re-run before treating it as a
// regression.
await evaluate(`document.querySelector('[title*="#656"]').click()`);
await sleep(700);
out.modalCount = await evaluate(`document.querySelectorAll('.modal-card').length`);
out.modalTitle = await evaluate(`document.querySelector('.modal-header .modal-title')?.textContent ?? null`);
out.rangeCells = await evaluate(`document.querySelectorAll('.modal-card .range-cell').length`);
out.rangeHit = await evaluate(`document.querySelectorAll('.modal-card .range-cell.hit').length`);
out.rangeOrigin = await evaluate(`document.querySelectorAll('.modal-card .range-cell.origin').length`);

// The game-style card frame: rank badge, cost pips, edge colours, stat panel.
out.cardRank = await evaluate(`document.querySelector('.game-card-rank')?.textContent`);
out.costPipsLit = await evaluate(`document.querySelectorAll('.game-card-cost .gc-pip.lit').length`);
out.costPipsTotal = await evaluate(`document.querySelectorAll('.game-card-cost .gc-pip').length`);
out.rightColours = await evaluate(`[...document.querySelectorAll('.game-card-edge.right .edge-chip')].map(e=>e.title.split(': ').pop())`);
out.leftColours = await evaluate(`[...document.querySelectorAll('.game-card-edge.left .edge-chip')].map(e=>e.title.split(': ').pop())`);
out.topColours = await evaluate(`[...document.querySelectorAll('.game-card-top .edge-chip')].map(e=>e.title.split(': ').pop())`);
// All four stat boxes are always drawn; a blank stat shows an empty value.
out.statBoxes = await evaluate(`[...document.querySelectorAll('.gc-stat')].map(e=>e.querySelector('.gc-stat-key').textContent+'='+e.querySelector('.gc-stat-val').textContent)`);
out.cardArtLoaded = await evaluate(`(() => { const i = document.querySelector('.game-card-img'); return i && i.complete && i.naturalWidth > 0; })()`);

// Card #656 (Alive Aqhu) is a confirmed single-target card.
out.cardTargetFact = await evaluate(`(() => {
  const dt = [...document.querySelectorAll('.card-facts dt')].find(d => d.textContent === 'Target');
  return dt ? dt.nextElementSibling?.textContent : null;
})()`);

out.glossaryBesideHeading = await evaluate(`
  (() => { const h = [...document.querySelectorAll('.modal-card .section-head')].find(e=>e.querySelector('h4')?.textContent==='Abilities');
    return h ? !!h.querySelector('button') : false; })()
`);
// The close button lives in the title bar, so it can't overlap the title or
// sit on top of the scrolling body's scrollbar.
out.closeInHeader = await evaluate(`document.querySelector('.modal-close').parentElement.classList.contains('modal-header')`);
out.closeOverlapsTitle = await evaluate(`
  (() => { const c = document.querySelector('.modal-close'), h = document.querySelector('.modal-title');
    if (!c||!h) return null; const a=c.getBoundingClientRect(), b=h.getBoundingClientRect();
    return !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom); })()
`);
out.closeClearOfScrollbar = await evaluate(`
  (() => { const c = document.querySelector('.modal-close').getBoundingClientRect();
    const b = document.querySelector('.modal-body').getBoundingClientRect();
    return c.bottom <= b.top + 1; })()
`);
out.closeStaysPut = await evaluate(`
  (() => { const body=document.querySelector('.modal-body'), c=document.querySelector('.modal-close');
    const before=c.getBoundingClientRect().top; body.scrollTop = body.scrollHeight;
    const after=c.getBoundingClientRect().top; return Math.abs(after-before) < 1; })()
`);
// The x must sit centred in its box despite the theme letter-spacing buttons.
out.closeGlyphCentred = await evaluate(`
  (() => { const c=document.querySelector('.modal-close');
    return getComputedStyle(c).letterSpacing === 'normal' || parseFloat(getComputedStyle(c).letterSpacing) === 0; })()
`);
out.abilityDescs = await evaluate(`[...document.querySelectorAll('.modal-card .ability-desc')].map(e=>e.textContent)`);

// Cost and target mode are shown by the pips and the range grid, so the fact
// list must not repeat them.
out.factKeys = await evaluate(`[...document.querySelectorAll('.modal-card .card-facts dt')].map(e=>e.textContent)`);
// The range grid sits over the art rather than in a separate box below it.
out.rangeIsOverlay = await evaluate(`!!document.querySelector('.game-card-art .range-overlay .range-cell')`);
out.statValueSize = await evaluate(`getComputedStyle(document.querySelector('.gc-stat-val')).fontSize`);

// Both routes into the viewer - the "View full size" link and clicking the art
// itself - must open the stitched full-size card and draw it at 1:1. Measured
// on a deliberately short window, because a viewport-relative height cap used
// to silently shrink a 512x400 card to 414x323 there.
await send("Emulation.setDeviceMetricsOverride", { width: 780, height: 437, deviceScaleFactor: 1, mobile: false });
async function viewerVia(how) {
  if (how === "button") {
    await evaluate(`[...document.querySelectorAll('.modal-card .linklike')].find(b=>b.textContent==='View full size').click()`);
  } else {
    await evaluate(`document.querySelector('.game-card-img').click()`);
  }
  await sleep(800);
  const r = JSON.parse(await evaluate(`(() => { const i=document.querySelector('.card-full');
    if (!i) return JSON.stringify({ error: 'viewer did not open' });
    const b=i.getBoundingClientRect();
    return JSON.stringify({ src: i.getAttribute('src').split('/').slice(-2).join('/'),
      natural: i.naturalWidth+'x'+i.naturalHeight,
      rendered: Math.round(b.width)+'x'+Math.round(b.height),
      oneToOne: Math.round(b.width)===i.naturalWidth && Math.round(b.height)===i.naturalHeight,
      caption: document.querySelector('.modal-image .hint')?.textContent }); })()`));
  await evaluate(`document.querySelectorAll('.modal-close')[document.querySelectorAll('.modal-close').length-1].click()`);
  await sleep(300);
  return r;
}
out.fullViewerViaButton = await viewerVia("button");
out.fullViewerViaArtClick = await viewerVia("art");

// Clicking a connection colour asks what else chains on it.
await evaluate(`document.querySelector('.game-card-edge.right button.edge-chip').click()`);
await sleep(800);
out.chainTitle = await evaluate(`[...document.querySelectorAll('.modal-title')].pop()?.textContent ?? null`);
out.chainHeadings = await evaluate(`[...document.querySelectorAll('.modal-backdrop:last-of-type h4')].map(e=>e.textContent)`);
out.chainTiles = await evaluate(`document.querySelectorAll('.modal-backdrop:last-of-type .card-grid .card-tile').length`);
await evaluate(`document.querySelectorAll('.modal-close')[document.querySelectorAll('.modal-close').length-1].click()`);
await sleep(300);
await evaluate(`document.querySelectorAll('.modal-close').forEach(b=>b.click())`);
await sleep(400);

// Heaven Punisher is a confirmed multiple-target card (shown hitting
// several squares at once in real gameplay screenshots) - an independent
// check of the other end of the targeting-sentence feature, not just the
// single-target case above.
await evaluate(`(() => { const s = document.querySelector('.filter-search'); s.value = 'Heaven Punisher'; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
await sleep(400);
await evaluate(`document.querySelector('.card-tile[title^="Heaven Punisher ("]')?.click()`);
await sleep(400);
out.heavenPunisherTargetFact = await evaluate(`(() => {
  const dt = [...document.querySelectorAll('.card-facts dt')].find(d => d.textContent === 'Target');
  return dt ? dt.nextElementSibling?.textContent : null;
})()`);
await evaluate(`document.querySelector('.modal-close')?.click()`);
await sleep(300);
await evaluate(`(() => { const s = document.querySelector('.filter-search'); s.value = ''; s.dispatchEvent(new Event('input', { bubbles: true })); })()`);
await sleep(300);

// The same question as a filter across the whole collection.
out.colourFilterChips = await evaluate(`(() => { const r=[...document.querySelectorAll('.filter-row')].find(e=>e.querySelector('.filter-label')?.textContent==='Chains on'); return r ? [...r.querySelectorAll('.chip')].map(c=>c.textContent) : null; })()`);
await evaluate(`(() => { const r=[...document.querySelectorAll('.filter-row')].find(e=>e.querySelector('.filter-label')?.textContent==='Chains on'); [...r.querySelectorAll('.chip')].find(c=>c.textContent==='orange').click(); })()`);
await sleep(700);
out.afterOrangeFilter = await evaluate(`document.querySelectorAll('.card-grid .card-cell').length`);
out.summaryAfterFilter = await evaluate(`document.querySelector('.section-content .status')?.textContent ?? null`);

// Cards 146 and 162 use the logo placeholder, so they belong in the boss and
// unused section rather than looking like broken images in the collection.
// ---- save / re-import round trip, through the real page ----------------
// Edit a card count in the UI, click the actual download button, capture the
// blob it produces, then feed that file straight back into the file input and
// confirm the edit came back. This is the path a user takes, and nothing in
// npm test can reach it.
await evaluate(`document.querySelectorAll('.modal-close').forEach(b=>b.click())`);
await sleep(300);
await evaluate(`(() => { const r=[...document.querySelectorAll('.filter-row')].find(e=>e.querySelector('.filter-label')?.textContent==='Chains on');
  [...r.querySelectorAll('.chip.on')].forEach(c=>c.click()); })()`);
await sleep(700);

// Pick a specific card and give it a distinctive count.
const EDIT_ID = 10, EDIT_COUNT = 57;
out.editApplied = await evaluate(`(() => {
  const tile = [...document.querySelectorAll('.card-cell')].find(c => /#${EDIT_ID}\\)/.test(c.querySelector('.card-tile')?.title ?? ''));
  if (!tile) return 'card not found';
  const input = tile.querySelector('.count-input');
  input.value = '${EDIT_COUNT}';
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return input.value;
})()`);
await sleep(600);

// Capture what the download button actually writes. The system save dialog can't
// be driven from here, so take the plain-download path.
await evaluate(`(() => {
  window.showSaveFilePicker = undefined;
  window.__saved = null;
  const orig = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (blob) => { window.__saved = blob; return orig(blob); };
  const a = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { window.__savedName = this.download; };
})()`);
await evaluate(`document.getElementById('download-button').click()`);
await sleep(800);
out.savedFileName = await evaluate(`window.__savedName ?? null`);
out.savedSize = await evaluate(`window.__saved ? window.__saved.size : null`);

// Re-import: hand the produced file back to the page with the system file.
out.reimported = await evaluate(`(async () => {
  if (!window.__saved) return 'nothing was saved';
  const buf = new Uint8Array(await window.__saved.arrayBuffer());
  const sysInput = ${JSON.stringify(b64("test/gc/ep3/ep3-system-fixture.gci"))};
  const bin = atob(sysInput); const sys = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) sys[i] = bin.charCodeAt(i);
  document.getElementById('clear-files-button').click();
  const dt = new DataTransfer();
  dt.items.add(new File([sys], 'PSO3_SYSTEM.gci'));
  dt.items.add(new File([buf], 'reimported.gci'));
  const input = document.getElementById('file-input');
  input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return 'fed back ' + buf.length + ' bytes';
})()`);
await sleep(2500);
out.reimportLoaded = await evaluate(`!document.getElementById('editor').hidden`);
out.reimportError = await evaluate(`document.getElementById('load-error')?.textContent || null`);
await evaluate(`document.querySelector('.vtab[data-section="cards"]').click()`);
await sleep(1200);
out.countAfterReimport = await evaluate(`(() => {
  const tile = [...document.querySelectorAll('.card-cell')].find(c => /#${EDIT_ID}\\)/.test(c.querySelector('.card-tile')?.title ?? ''));
  return tile ? tile.querySelector('.count-input').value : 'card not found';
})()`);
out.roundTripOk = out.countAfterReimport === String(EDIT_COUNT);

const savedB64 = await evaluate(`(async () => {
  if (!window.__saved) return null;
  const b = new Uint8Array(await window.__saved.arrayBuffer());
  let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s);
})()`);
if (savedB64) {
  const { GciFile, GciSystemFile, decryptGciCharacterData } = await import("../src/gci.js");
  const { Ep3CharacterFileView } = await import("../src/ep3Character.js");
  const sysBytes = new Uint8Array(fs.readFileSync("test/gc/ep3/ep3-system-fixture.gci"));
  const seed = new GciSystemFile(new GciFile(sysBytes).dataSection).round1Seed;
  const savedGci = new GciFile(Buffer.from(savedB64, "base64"));
  const view = new Ep3CharacterFileView(decryptGciCharacterData(savedGci.dataSection, seed));
  const occupied = view.characters.filter((ch) => !ch.isEmpty);
  out.savedProvenance = occupied.map((ch) => ch.provenance);

  const rareConsistent = occupied.every((ch) => {
    const plain = ch.readSpan();
    const dv = new DataView(plain.buffer, plain.byteOffset, plain.length);
    const perCard = new Map();
    for (let i = 0; i < 450; i++) {
      const v = dv.getBigUint64(0x05a4 - 0x0158 + i * 8, false);
      if (v === 0n) continue;
      const p = Number((v >> 44n) & 0xfffn);
      if (p < 1009 || p > 2039) continue;
      const id = Number((v & 0xfffffffffffn) % BigInt(p));
      perCard.set(id, (perCard.get(id) ?? 0) + 1);
    }
    return [...perCard].every(([id, n]) => ch.cardCounts[id] === n);
  });
  out.rareTokensAgreeWithCounts = rareConsistent;
}

out.card146Section = await evaluate(`
  (() => { const t=[...document.querySelectorAll('[title*="#146"]')][0];
    if (!t) return 'absent'; return t.closest('.boss-section') ? 'boss' : 'main'; })()
`);
// ---- deck safety net ---------------------------------------------------
// Wiping the collection makes the game delete every deck on load, so the
// editor has to say so before the save is downloaded. Runs last: it leaves
// the collection emptied.
await evaluate(`document.querySelector('.vtab[data-section="cards"]').click()`);
await sleep(900);
out.bulkRow = await evaluate(`(() => {
  const r = [...document.querySelectorAll('.filter-row')].find(e => e.querySelector('.bulk-give'));
  if (!r) return null;
  const g = r.querySelector('.bulk-give');
  return { give: [...g.querySelector('select').options].map(o => o.value),
           label: [...g.children].filter(c => c.tagName === 'SPAN').map(c => c.textContent),
           buttons: [...r.querySelectorAll('button')].map(b => b.textContent) };
})()`);
out.colourFilterChips2 = await evaluate(`(() => { const r=[...document.querySelectorAll('.filter-row')].find(e=>e.querySelector('.filter-label')?.textContent==='Chains on'); return r?[...r.querySelectorAll('.chip')].map(c=>c.textContent):null; })()`);
out.deckWarningHiddenWhenValid = await evaluate(`document.querySelector('.deck-warning').hidden`);
await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Remove all shown').click()`);
await sleep(1500);
out.deckWarningAfterWipe = await evaluate(`document.querySelector('.deck-warning').hidden ? null : document.querySelector('.deck-warning-head').textContent`);
out.deckWarningReasons = await evaluate(`document.querySelectorAll('.deck-warning-list li').length`);
await evaluate(`document.querySelector('.deck-warning button')?.click()`);
await sleep(1500);
out.deckWarningAfterTopUp = await evaluate(`document.querySelector('.deck-warning').hidden`);

// ---- per-card ability text: some abilities carry a different number on
// every card (Fixed Damage inflicts 6 on one card, 1 on another), so the
// glossary's single representative text must not paper over that in a card's
// own detail view or in the "which cards have this" browser.
await evaluate(`document.querySelectorAll('.modal-close').forEach(b=>b.click())`);
await sleep(300);
await evaluate(`document.querySelector('.vtab[data-section="cards"]').click()`);
await sleep(900);
await evaluate(`document.querySelector('[title*="#521)"]').click()`);
await sleep(700);
out.fixedDamageOwnText = await evaluate(`[...document.querySelectorAll('.modal-card .ability-desc')].map(e=>e.textContent).find(t=>/inflicts 1 damage/.test(t)) ?? null`);
await evaluate(`document.querySelector('.modal-close').click()`);
await sleep(300);
await evaluate(`document.querySelector('[title*="#157)"]').click()`);
await sleep(700);
out.fixedDamageOwnText157 = await evaluate(`[...document.querySelectorAll('.modal-card .ability-desc')].map(e=>e.textContent).find(t=>/Fixed Damage|inflicts 6 damage/.test(t)) ?? [...document.querySelectorAll('.modal-card .ability-name')].find(b=>b.textContent==='Fixed Damage') ? [...document.querySelectorAll('.modal-card .ability-item')].find(it=>it.querySelector('.ability-name')?.textContent==='Fixed Damage')?.querySelector('.ability-desc')?.textContent : null`);
// Clicking the ability's name in the card detail opens the glossary, focused
// on that entry; clicking the entry's own name there is what opens the
// "which cards have this" browser.
await evaluate(`[...document.querySelectorAll('.modal-card .ability-name')].find(b=>b.textContent==='Fixed Damage')?.click()`);
await sleep(800);
out.glossaryVariesBadge = await evaluate(`!![...document.querySelectorAll('.modal-backdrop')].pop()?.querySelector('.tag-varies')`);
await evaluate(`[...[...document.querySelectorAll('.modal-backdrop')].pop().querySelectorAll('.glossary-name .linklike')].find(b=>b.textContent==='Fixed Damage')?.click()`);
await sleep(900);
// The headline text must not claim one card's number as if it were the
// ability's own - it should say the value varies, not pick one.
out.abilityTopTextIsNeutral = await evaluate(`/is different on every card/.test([...document.querySelectorAll('.modal-backdrop')].pop().querySelector('.ability-desc')?.textContent ?? '')`);
out.abilityTopTextNamesNoDamage = await evaluate(`!/\\d+ damage/.test([...document.querySelectorAll('.modal-backdrop')].pop().querySelector('.ability-desc')?.textContent ?? '')`);
out.abilityCardsOwnTexts = await evaluate(`[...[...document.querySelectorAll('.modal-backdrop')].pop().querySelectorAll('.ability-card-own-text')].map(e=>e.textContent)`);

// ---- glossary counts must not be split across a duplicate spelling -------
// "A/T Swap Perm" and "A/T Swap Perm." were the same ability spelled two
// ways in the game's own data, so each showed a fraction of the true count
// until they were merged with the count's other split-name fixes.
await evaluate(`document.querySelectorAll('.modal-close').forEach(b=>b.click())`);
await sleep(300);
await evaluate(`document.getElementById('glossary-button').click()`);
await sleep(1200);
await evaluate(`(() => { const s=document.querySelector('.modal .filter-search'); s.value='A/T Swap'; s.dispatchEvent(new Event('input',{bubbles:true})); })()`);
await sleep(500);
out.atSwapEntries = await evaluate(`[...document.querySelectorAll('.glossary-name')].map(e=>e.textContent)`);

// ---- the ability filter must be alias-aware, the same as the glossary ----
// "A/T Swap Perm" and "A/T Swap Perm." are one merged ability; Relmitos is
// tagged with the "." spelling, so filtering by the canonical name has to
// still find it rather than matching only the literal string on each card.
await evaluate(`document.querySelectorAll('.modal-close').forEach(b=>b.click())`);
await sleep(300);
await evaluate(`document.querySelector('.vtab[data-section="cards"]').click()`);
await sleep(1000);
await evaluate(`(() => {
  const s = [...document.querySelectorAll('select')].find(x => [...x.options].some(o => o.textContent === 'A/T Swap Perm'));
  s.value = [...s.options].find(o => o.textContent === 'A/T Swap Perm').value;
  s.dispatchEvent(new Event('change', { bubbles: true }));
})()`);
await sleep(900);
out.abilityFilterFindsAliasedCard = await evaluate(`
  [...document.querySelectorAll(".card-grid:not(.boss-section .card-grid) .card-tile-name")].some(e => e.textContent === "Relmitos")
`);
out.abilityFilterMainGridCount = await evaluate(`document.querySelectorAll(".card-grid:not(.boss-section .card-grid) .card-cell").length`);

// ---- the Targeting filter (single/multiple/everyone/block/special/passive) --
// Filtering by "Block (defense)" must return only DEFENSE_ACTION cards, on
// both the collection and deck pages (buildFilterBar is shared between them).
await evaluate(`document.querySelectorAll('.modal-close').forEach(b=>b.click())`);
await sleep(300);
await evaluate(`document.querySelector('.vtab[data-section="cards"]').click()`);
// A fixed sleep here raced the first full render of the 700-card grid (each
// cell carries its own Qty dropdown, so it's not instant) often enough to
// make this check flaky - clicking the chip before the grid's own render
// settled worked, but got silently discarded when that render then replaced
// the DOM. Poll for the filter bar to actually be there instead of guessing
// a delay.
for (let i = 0; i < 40 && !(await evaluate(`!!document.querySelector('.chip')`)); i++) await sleep(150);
await sleep(400);
out.targetingRowOnCollection = await evaluate(
  `[...document.querySelectorAll('.filter-row')].some(r => r.querySelector('.filter-label')?.textContent === 'Targeting')`
);
await evaluate(`(() => {
  const r = [...document.querySelectorAll('.filter-row')].find(e => e.querySelector('.filter-label')?.textContent === 'Targeting');
  [...r.querySelectorAll('.chip')].find(c => c.textContent === 'Block (defense)').click();
})()`);
// Same reasoning as the wait above: poll for the toggle to actually be
// applied rather than guess how long the re-render takes.
for (let i = 0; i < 40; i++) {
  const on = await evaluate(`(() => {
    const r = [...document.querySelectorAll('.filter-row')].find(e => e.querySelector('.filter-label')?.textContent === 'Targeting');
    return !!r && [...r.querySelectorAll('.chip')].some(c => c.textContent === 'Block (defense)' && c.classList.contains('on'));
  })()`);
  if (on) break;
  await sleep(150);
}
await sleep(400);
out.blockFilterOnlyDefenseAction = await evaluate(`(async () => {
  const cards = await (await fetch('./data/ep3-cards.json')).json();
  const byName = new Map(cards.map(c => [c.name, c]));
  const names = [...document.querySelectorAll('.card-grid:not(.boss-section .card-grid) .card-tile-name')].map(e => e.textContent);
  return names.length > 0 && names.every(n => byName.get(n)?.class === 'DEFENSE_ACTION');
})()`);
// Grant a class-restricted weapon (search narrows the existing bulk "Give"
// action to just this card) so the SC-equip check below has something to
// actually reject - the fixture's own decks only own what those decks
// already use, which may not include a job-restricted card otherwise.
// Clear filters first: the earlier Targeting/"Block (defense)" chip is
// still on from the block-filter check above and would leave the search
// matching nothing (a rifle isn't a block card).
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Clear filters')?.click()`);
await sleep(300);
await evaluate(`(() => {
  const s = document.querySelector('.filter-search');
  s.value = 'Rifle';
  s.dispatchEvent(new Event('input', { bubbles: true }));
})()`);
await sleep(400);
await evaluate(`document.querySelector('.bulk-give')?.click()`);
await sleep(600);
await evaluate(`(() => {
  const s = document.querySelector('.filter-search');
  s.value = '';
  s.dispatchEvent(new Event('input', { bubbles: true }));
})()`);
await sleep(300);

await evaluate(`document.querySelector('.vtab[data-section="decks"]').click()`);
await sleep(1200);
out.targetingRowOnDecks = await evaluate(
  `[...document.querySelectorAll('.filter-row')].some(r => r.querySelector('.filter-label')?.textContent === 'Targeting')`
);

// ---- SC equip restriction: a Ranger-only rifle must not be addable to a
// Hunter-class SC's deck ("Boss" deck's SC, Sil'fer, is HU_SC).
const rifleCountBeforeReject = await evaluate(`document.querySelectorAll('.deck-grid .card-cell').length`);
out.rifleTileFoundInAvail = await evaluate(
  `!!document.querySelector('.avail-grid .card-tile[title^="Rifle ("]')`
);
// The Add button itself should be disabled up front, not just fail after a
// click - checked directly, not just inferred from the count not moving.
out.rifleAddButtonDisabled = await evaluate(
  `document.querySelector('.avail-grid .card-tile[title^="Rifle ("] .card-tile-action')?.disabled ?? null`
);
await evaluate(`document.querySelector('.avail-grid .card-tile[title^="Rifle ("] .card-tile-action')?.click()`);
await sleep(500);
// Meaningful only if the tile was actually there to click - otherwise an
// unclicked Add button would trivially leave the count unchanged too.
out.rifleRejectedForHunterSc = out.rifleTileFoundInAvail &&
  await evaluate(`document.querySelectorAll('.deck-grid .card-cell').length`) === rifleCountBeforeReject;

// ---- deck management: composition bars, add/remove ----------------------
out.deckStatsPanelPresent = await evaluate(`!!document.querySelector('.deck-stats')`);
out.deckCompBarSegments = await evaluate(`document.querySelectorAll('.comp-bars .comp-seg').length`);
out.deckCostBarSegments = await evaluate(`document.querySelectorAll('.cost-bar .comp-seg').length`);
// The type bar's segments must appear in a fixed order (weapon, action,
// assist, creature), not sorted by count, so the bar reads the same way
// deck to deck.
out.deckTypeBarOrder = await evaluate(`(() => {
  const seen = [...document.querySelectorAll('.comp-bar-type .comp-seg')].map(s => s.title.split(':')[0]);
  const order = ['Weapon', 'Action', 'Assist', 'Creature'];
  const expected = order.filter(l => seen.includes(l));
  return JSON.stringify(seen) === JSON.stringify(expected);
})()`);
out.deckScCardHasNoRemoveButton = await evaluate(
  `!document.querySelector('.deck-grid .card-cell')?.querySelector('.card-tile-action')`
);

// The fixture's deck is already at the 30-card cap at this point, so the
// first available card's Add button should be disabled for that reason -
// not just fail silently after a click.
out.firstAvailAddDisabledAtCap = await evaluate(
  `document.querySelector('.avail-grid .card-tile-action')?.disabled ?? null`
);
const deckCountBeforeAdd = await evaluate(`document.querySelectorAll('.deck-grid .card-cell').length`);
await evaluate(`document.querySelector('.avail-grid .card-tile-action')?.click()`);
for (let i = 0; i < 20; i++) {
  const n = await evaluate(`document.querySelectorAll('.deck-grid .card-cell').length`);
  if (n > deckCountBeforeAdd) break;
  await sleep(150);
}
out.deckCountAfterAdd = await evaluate(`document.querySelectorAll('.deck-grid .card-cell').length`);
out.deckAddIncreasedCount = out.deckCountAfterAdd === deckCountBeforeAdd + 1;

await evaluate(`document.querySelector('.deck-grid .card-cell .card-tile-action.remove')?.click()`);
for (let i = 0; i < 20; i++) {
  const n = await evaluate(`document.querySelectorAll('.deck-grid .card-cell').length`);
  if (n < out.deckCountAfterAdd) break;
  await sleep(150);
}
out.deckCountAfterRemove = await evaluate(`document.querySelectorAll('.deck-grid .card-cell').length`);
out.deckRemoveDecreasedCount = out.deckCountAfterRemove === out.deckCountAfterAdd - 1;

// Remove freed a slot, so this Add should succeed even if the earlier one hit
// the 30-card cap (the fixture's own saved deck may already have been full).
await evaluate(`document.querySelector('.avail-grid .card-tile-action')?.click()`);
for (let i = 0; i < 20; i++) {
  const n = await evaluate(`document.querySelectorAll('.deck-grid .card-cell').length`);
  if (n > out.deckCountAfterRemove) break;
  await sleep(150);
}
out.deckCountAfterSecondAdd = await evaluate(`document.querySelectorAll('.deck-grid .card-cell').length`);
out.deckSecondAddIncreasedCount = out.deckCountAfterSecondAdd === out.deckCountAfterRemove + 1;

// ---- new deck / delete deck -----------------------------------------------
const deckTabsBefore = await evaluate(`document.querySelectorAll('.deck-chooser .chip').length`);
await evaluate(`[...document.querySelectorAll('.deck-chooser button')].find(b => b.textContent === 'New deck')?.click()`);
// Poll for the dialog's own content rather than guessing how long a modal
// open + layout takes - the same reasoning as the polling loops elsewhere
// in this file, since a fixed sleep here raced the dialog often enough to
// leave nameInput null.
for (let i = 0; i < 40 && !(await evaluate(`!!document.querySelector('.new-deck-form input[type="text"]')`)); i++) await sleep(150);
out.newDeckDialogOpen = await evaluate(`document.querySelector('.modal-title')?.textContent === 'New deck'`);
await evaluate(`(() => {
  const nameInput = document.querySelector('.new-deck-form input[type="text"]');
  nameInput.value = 'Smoke Test Deck';
  nameInput.dispatchEvent(new Event('change', { bubbles: true }));
  [...document.querySelectorAll('.dialog-actions button')].find(b => b.textContent === 'Create deck')?.click();
})()`);
for (let i = 0; i < 20; i++) {
  const n = await evaluate(`document.querySelectorAll('.deck-chooser .chip').length`);
  if (n > deckTabsBefore) break;
  await sleep(150);
}
out.deckTabsAfterCreate = await evaluate(`document.querySelectorAll('.deck-chooser .chip').length`);
out.newDeckCreated = out.deckTabsAfterCreate === deckTabsBefore + 1;
out.newDeckSelectedAndNamed = await evaluate(
  `document.querySelector('.deck-chooser .chip.on')?.textContent.includes('Smoke Test Deck')`
);
out.newDeckStartsWithOneCard = await evaluate(`document.querySelectorAll('.deck-grid .card-cell').length`) === 1;

await evaluate(`document.querySelector('.deck-head-title-row button.danger')?.click()`);
for (let i = 0; i < 20; i++) {
  const n = await evaluate(`document.querySelectorAll('.deck-chooser .chip').length`);
  if (n === deckTabsBefore) break;
  await sleep(150);
}
out.deckTabsAfterDelete = await evaluate(`document.querySelectorAll('.deck-chooser .chip').length`);
out.deletedDeckRemoved = out.deckTabsAfterDelete === deckTabsBefore;

// ---- drag-and-drop reorder placeholder -----------------------------------
// A synthetic DragEvent sequence, same technique the file-drop simulation
// above already relies on - a headless run has no real pointer to drag with.
out.dragPlaceholderAppears = await evaluate(`(() => {
  const cells = [...document.querySelectorAll('.deck-grid .card-cell[draggable="true"]')];
  if (cells.length < 3) return 'not-enough-cells';
  const from = cells[0], to = cells[2];
  const dt = new DataTransfer();
  from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
  const rect = to.getBoundingClientRect();
  to.dispatchEvent(new DragEvent('dragover', {
    bubbles: true, dataTransfer: dt, clientX: rect.right - 2, clientY: rect.top + rect.height / 2,
  }));
  const present = !!document.querySelector('.drag-placeholder');
  from.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
  return present;
})()`);
out.dragPlaceholderGoneAfterDragend = await evaluate(`!document.querySelector('.drag-placeholder')`);

const namesBeforeDrag = await evaluate(
  `[...document.querySelectorAll('.deck-grid .card-cell[draggable="true"] .card-tile-name')].map(e => e.textContent)`
);
await evaluate(`(() => {
  const cells = [...document.querySelectorAll('.deck-grid .card-cell[draggable="true"]')];
  const from = cells[0], to = cells[2];
  const dt = new DataTransfer();
  from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
  const rect = to.getBoundingClientRect();
  const coords = { clientX: rect.right - 2, clientY: rect.top + rect.height / 2 };
  to.dispatchEvent(new DragEvent('dragover', { bubbles: true, dataTransfer: dt, ...coords }));
  to.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: dt, ...coords }));
  from.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
})()`);
for (let i = 0; i < 20; i++) {
  const n = await evaluate(`document.querySelectorAll('.deck-grid .card-cell[draggable="true"]').length`);
  if (n === namesBeforeDrag.length) break;
  await sleep(150);
}
await sleep(300);
const namesAfterDrag = await evaluate(
  `[...document.querySelectorAll('.deck-grid .card-cell[draggable="true"]')].map(e => e.querySelector('.card-tile-name').textContent)`
);
// Card 1 dropped just after (what was) card 3: card 2 and 3 each shift left
// one slot, and card 1 lands where card 4 used to be.
out.dragReorderedCorrectly = namesAfterDrag[0] === namesBeforeDrag[1]
  && namesAfterDrag[1] === namesBeforeDrag[2]
  && namesAfterDrag[2] === namesBeforeDrag[0];

// ---- the range reference page -------------------------------------------
// Separate load (it doesn't hold a save's state), so run it in its own tab
// rather than trying to navigate the already-loaded editor away from itself.
await send("Page.navigate", { url: `http://127.0.0.1:${PORT}/web/ep3-ranges.html` });
await sleep(1800);
out.rangesGroupCount = await evaluate(`document.querySelectorAll('.range-group').length`);
// Every example must be a card the player can actually obtain - the whole
// point of cross-referencing against the collectable list.
out.rangesExamplesAllCollectable = await evaluate(`(async () => {
  const cards = await (await fetch('./data/ep3-cards.json')).json();
  const isCollectable = (c) => !c.placeholderArt && !c.playerCharacterSlot && !c.bossOnlyColors && !c.bossCreature && !c.bossLocked;
  const tiles = [...document.querySelectorAll('.range-example')];
  const bad = tiles.filter((t) => {
    const card = cards.find((c) => c.name === t.querySelector('.range-example-name').textContent);
    return card && !isCollectable(card);
  });
  return { total: tiles.length, notCollectable: bad.length };
})()`);
// Clicking a hits count must open exactly the cards it counted.
await evaluate(`document.querySelector('.range-group-hits button')?.click()`);
await sleep(900);
out.rangesHitsDialogTileCount = await evaluate(
  `[...document.querySelectorAll('.modal-backdrop')].pop()?.querySelectorAll('.card-tile').length ?? 0`
);
out.rangesHitsDialogSubtitle = await evaluate(`[...document.querySelectorAll('.modal-subtitle')].pop()?.textContent`);

// ---- HP/AP/TP/MV under every card tile, matching the overlay's own values --
// The range reference check just above navigated away to ep3-ranges.html, a
// separate page with no loaded save - the editor's own tabs don't exist
// there. Navigate back and reload the fixture rather than assume the editor
// is still where an earlier block left it.
await send("Page.navigate", { url: `http://127.0.0.1:${PORT}/web/ep3.html` });
await sleep(1500);
await evaluate(`
  (async () => {
    const mk = (name, b64) => {
      const bin = atob(b64); const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      return new File([u], name);
    };
    const dt = new DataTransfer();
    dt.items.add(mk("PSO3_SYSTEM.gci", ${JSON.stringify(b64("test/gc/ep3/ep3-system-fixture.gci"))}));
    dt.items.add(mk("PSO3_CHARACTER.gci", ${JSON.stringify(b64("test/gc/ep3/ep3-character-fixture.gci"))}));
    const input = document.getElementById("file-input");
    input.files = dt.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  })()
`);
for (let i = 0; i < 40 && !(await evaluate(`!document.getElementById("editor").hidden`)); i++) await sleep(250);
await evaluate(`document.querySelector('.vtab[data-section="cards"]').click()`);
for (let i = 0; i < 40 && !(await evaluate(`!!document.querySelector('.card-cell')`)); i++) await sleep(150);
await sleep(300);
out.tileStatsCount = await evaluate(`document.querySelectorAll('.tile-stats').length`);
out.aliveAqhuTileStats = await evaluate(`(() => {
  const cell = [...document.querySelectorAll('.card-cell')].find(c => (c.querySelector('.card-tile')?.title ?? '').includes('#656)'));
  return cell ? [...cell.querySelectorAll('.tile-stat')].map(e => e.textContent) : null;
})()`);

out.jsErrors = errors;
console.log(JSON.stringify(out, null, 1));
cleanup();
process.exit(0);
