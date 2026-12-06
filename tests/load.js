// Loads the browser globals (card-data → card-roles → meta-decks →
// deck-engine → deck-analysis → matchup) into one vm context, in index.html order,
// so the pure deck logic can be tested under node with no DOM.
// app.js is DOM-bound and is not loaded; the two helpers the pure files
// borrow from it (cardsForNext / goldForNext) are stubbed below.

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const FILES = ["card-data.js", "card-roles.js", "meta-decks.js", "deck-engine.js", "deck-analysis.js", "matchup.js"];

function load() {
  const ctx = vm.createContext({ console });
  FILES.forEach(function (f) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: f });
  });
  vm.runInContext(
    "function cardsForNext(c) { return nextUpgradeCost(c).cards; }" +
    "function goldForNext(c) { return nextUpgradeCost(c).gold; }" +
    "var allCardsDb = {};",
    ctx
  );
  // `const` declarations live in the script scope, not on the context object.
  const g = function (expr) { return vm.runInContext(expr, ctx); };
  return { ctx, g };
}

// A synthetic, fully-owned collection built from the reference lists in
// meta-decks.js: every card owned at `level`, elixir from CARD_ROLES.cycle,
// champions at champion rarity, evo-capable cards with one evo level.
// `opts.evoUnlocked` (names) decides which evolutions are unlocked.
function collection(g, opts) {
  opts = opts || {};
  const roles = g("CARD_ROLES");
  const champs = new Set(g("CHAMPION_CARDS"));
  const evos = new Set(g("EVO_CAPABLE"));
  const unlocked = new Set(opts.evoUnlocked || []);
  const level = opts.level || 14;
  const out = {};
  g("API_CARD_NAMES").forEach(function (name) {
    const r = roles[name] || {};
    out[name] = {
      name: name,
      rarity: champs.has(name) ? "champion" : "common",
      level: level,
      maxLevel: 16,
      count: 0,
      owned: true,
      elixirCost: name === "Mirror" ? undefined : (r.cycle || 4),
      maxEvolutionLevel: evos.has(name) ? 1 : 0,
      evolutionLevel: unlocked.has(name) ? 1 : 0,
      type: "troop",
    };
  });
  return out;
}

module.exports = { load, collection };
