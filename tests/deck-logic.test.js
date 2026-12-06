// Run: node --test tests/
const test = require("node:test");
const assert = require("node:assert");
const { load, collection } = require("./load");

const { g } = load();
const pick = (idx, names) => names.map(function (n) { return idx[n]; });

// ── Data integrity ──────────────────────────────────────────────────────

test("DECK_CHECKS weights sum to 100", function () {
  assert.strictEqual(g("DECK_CHECK_TOTAL"), 100);
});

test("every API card and tower troop has a CARD_ROLES entry", function () {
  const roles = g("CARD_ROLES");
  const missing = g("API_CARD_NAMES").concat(g("TOWER_TROOPS")).filter(function (n) { return !roles[n]; });
  assert.deepEqual(missing, []);
});

test("every META_DECKS card is a known API card name", function () {
  const known = new Set(g("API_CARD_NAMES"));
  const bad = [];
  g("META_DECKS").forEach(function (d) {
    d.cards.forEach(function (c) { if (!known.has(c)) bad.push(d.name + ": " + c); });
  });
  assert.deepEqual(bad, []);
});

test("HEROES in card-data.js match RELEASED_HEROES in meta-decks.js", function () {
  const a = g("HEROES").map(function (h) { return h.base; }).sort();
  const b = g("RELEASED_HEROES").slice().sort();
  assert.deepEqual(a, b);
});

test("CARD_ROLES flags are well-formed", function () {
  const roles = g("CARD_ROLES");
  const bad = Object.keys(roles).filter(function (n) {
    const r = roles[n];
    return typeof r.role !== "string" || typeof r.air !== "boolean" ||
      typeof r.splash !== "boolean" || !Array.isArray(r.tags);
  });
  assert.deepEqual(bad, []);
});

// ── Slot assignment (3 special slots: evolution, hero, wild) ────────────

test("assignSlots activates every special when an assignment exists", function () {
  // Knight is evo + hero capable. Greedy deck order used to seat Knight in
  // the evolution slot and strand the second plain evolution.
  const idx = collection(g, { evoUnlocked: ["Knight", "Bats", "Firecracker"] });
  const deck = pick(idx, ["Knight", "Bats", "Firecracker", "Skeletons", "Cannon", "Hog Rider", "The Log", "Fireball"]);
  const res = g("assignSlots")(deck);
  assert.deepEqual(res.overflow, []);
  assert.strictEqual(res.slots.Knight, "hero");
  assert.strictEqual(res.specials.length, 3);
});

test("assignSlots never overfills: 2 champions + 2 evos keeps one plain", function () {
  const idx = collection(g, { evoUnlocked: ["Bats", "Firecracker"] });
  const deck = pick(idx, ["Archer Queen", "Skeleton King", "Bats", "Firecracker", "Skeletons", "Cannon", "Hog Rider", "The Log"]);
  const res = g("assignSlots")(deck);
  const champs = ["Archer Queen", "Skeleton King"];
  champs.forEach(function (c) { assert.notStrictEqual(res.slots[c], "normal", c + " must be seated"); });
  assert.strictEqual(res.specials.length, 3);
  assert.strictEqual(res.overflow.length, 1);
});

test("assignSlots ignores locked evolutions", function () {
  const idx = collection(g, { evoUnlocked: [] });
  const deck = pick(idx, ["Bats", "Firecracker", "Skeletons", "Cannon", "Hog Rider", "The Log", "Fireball", "Ice Spirit"]);
  const res = g("assignSlots")(deck);
  assert.strictEqual(res.specials.length, 0);
});

test("fitsSpecialSlots models the 3-slot rules", function () {
  const fits = g("fitsSpecialSlots");
  const idx = collection(g, { evoUnlocked: ["Bats", "Firecracker", "Cannon"] });
  // 3 unlocked evos: only 2 can be active (evolution + wild).
  assert.strictEqual(fits(pick(idx, ["Bats", "Firecracker", "Cannon"])), false);
  // 2 evos + a champion: evolution, wild, hero.
  assert.strictEqual(fits(pick(idx, ["Bats", "Firecracker", "Archer Queen"])), true);
  // 2 champions + 1 evo: hero, wild, evolution.
  assert.strictEqual(fits(pick(idx, ["Archer Queen", "Monk", "Bats"])), true);
  // 2 champions + 2 evos: 4 specials, 3 slots.
  assert.strictEqual(fits(pick(idx, ["Archer Queen", "Monk", "Bats", "Firecracker"])), false);
  // A locked evolution is a plain card and takes no slot.
  assert.strictEqual(fits(pick(idx, ["Archer Queen", "Monk", "Bats", "Wall Breakers"])), true);
});

// ── Analysis over the archetype library ─────────────────────────────────

test("every META_DECKS list analyzes, classifies and scores in range", function () {
  const idx = collection(g);
  g("META_DECKS").forEach(function (d) {
    const cards = pick(idx, d.cards);
    const an = g("analyzeDeck")(cards, d.tower);
    assert.ok(an.score >= 0 && an.score <= 100, d.name + " score " + an.score);
    assert.ok("SABCDE".indexOf(an.grade) !== -1);
    const arch = g("deckArchetype")(cards);
    assert.ok(arch.build.length >= 3 && arch.build.length <= 5, d.name + ": " + arch.build.length + " build steps");
    // Build steps may only name cards that are actually in the deck.
    const names = new Set(d.cards);
    arch.build.concat([arch.why]).forEach(function (line) {
      g("API_CARD_NAMES").forEach(function (n) {
        // "The Log" is named as the opponent's answer in bait plans.
        if (names.has(n) || n === "The Log") return;
        const re = new RegExp("(^|[^A-Za-z.])" + n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "($|[^A-Za-z.])");
        // A card name may be a substring of an in-deck name ("Goblins" in "Spear Goblins").
        const inDeckSuper = d.cards.some(function (c) { return c !== n && c.indexOf(n) !== -1 && line.indexOf(c) !== -1; });
        if (!inDeckSuper) assert.ok(!re.test(line), d.name + ' mentions "' + n + '" not in deck: ' + line);
      });
    });
    assert.ok(g("deckStrategy")(cards).length > 0);
  });
});

test("META_DECKS archetypes all grade C or better (proven lists are not holes)", function () {
  const idx = collection(g);
  const low = g("META_DECKS").filter(function (d) {
    return g("analyzeDeck")(pick(idx, d.cards), d.tower).score < 60;
  }).map(function (d) { return d.name; });
  assert.deepEqual(low, []);
});

test("rankArchetypes scores every archetype and sorts descending", function () {
  const idx = collection(g, { evoUnlocked: ["Knight", "Bats"] });
  const ranked = g("rankArchetypes")(idx, "Hog Rider");
  assert.strictEqual(ranked.length, g("META_DECKS").length);
  for (let i = 1; i < ranked.length; i++) assert.ok(ranked[i - 1].score >= ranked[i].score);
});

// ── Autofill ────────────────────────────────────────────────────────────

test("autofillDeck builds a legal, playable 8-card deck", function () {
  const idx = collection(g, { evoUnlocked: ["Knight", "Bats", "Firecracker", "Cannon", "Valkyrie"] });
  const pool = Object.keys(idx).map(function (n) { return idx[n]; });
  const out = g("autofillDeck")(pool);
  assert.strictEqual(out.length, 8);
  assert.strictEqual(new Set(out.map(function (d) { return d.name; })).size, 8);
  const cards = pick(idx, out.map(function (d) { return d.name; }));
  assert.deepEqual(g("deckViolations")(cards, "Tower Princess"), []);
  const special = out.filter(function (d) { return d.slot !== "normal"; });
  assert.ok(special.length <= 3, "at most 3 special slots, got " + special.length);
  const slots = special.map(function (d) { return d.slot; });
  assert.strictEqual(new Set(slots).size, slots.length, "one card per special slot");
  // Champions have no plain form: every one must be seated.
  out.forEach(function (d) {
    if (idx[d.name].rarity === "champion") assert.notStrictEqual(d.slot, "normal", d.name);
  });
  const an = g("analyzeDeck")(cards, null);
  assert.ok(an.checks.filter(function (c) { return c.id === "win"; })[0].ok, "has a win condition");
});

// ── Swap suggestions ────────────────────────────────────────────────────

test("swapSuggestions never offers a no-op and respects the caps", function () {
  const idx = collection(g);
  const pool = Object.keys(idx).map(function (n) { return idx[n]; });
  g("META_DECKS").slice(0, 30).forEach(function (d) {
    const cards = pick(idx, d.cards);
    const sugg = g("swapSuggestions")(cards, pool);
    assert.ok(sugg.length <= g("TOTAL_SWAP_SUGGESTIONS"));
    sugg.forEach(function (s) {
      assert.ok(d.cards.indexOf(s.out) !== -1, "victim in deck");
      assert.ok(d.cards.indexOf(s.inn) === -1, "candidate not in deck");
      assert.strictEqual(s.trade === "keeps everything", s.broken.length === 0);
    });
  });
});

// ── Upgrade tiers ───────────────────────────────────────────────────────

test("suggestionTier buckets", function () {
  const t = g("suggestionTier");
  assert.strictEqual(t({ missing: ["X"], violations: [] }, { steps: 0, blocked: 0 }), "work");
  assert.strictEqual(t({ missing: [], violations: [] }, { steps: 0, blocked: 0 }), "ready");
  assert.strictEqual(t({ missing: [], violations: [] }, { steps: 2, blocked: 0 }), "ready");
  assert.strictEqual(t({ missing: [], violations: [] }, { steps: 2, blocked: 1 }), "almost");
  assert.strictEqual(t({ missing: [], violations: [] }, { steps: 7, blocked: 0 }), "work");
});

test("nextUpgradeCost reads the target-level index", function () {
  const c = g("nextUpgradeCost")({ rarity: "epic", level: 15, maxLevel: 16 });
  assert.deepEqual(c, { cards: 180, gold: 120000 });
  assert.deepEqual(g("nextUpgradeCost")({ rarity: "epic", level: 16, maxLevel: 16 }), { cards: null, gold: null });
});

// ── Anti-air / splash see area damage, not just air-shooting troops ──────

test("anti-air is weighted: chip and area damage are not full answers", function () {
  // Goblin Drill / Cannon / Poison / Skeletons / Royal Delivery / Berserker /
  // Giant Snowball / Firecracker. Credit: Firecracker 1 + Poison ½ +
  // Giant Snowball ¼ = 1¾ — under the 2-point bar, so anti-air honestly
  // fails. Splash still passes (Firecracker + Poison + Royal Delivery).
  const names = ["Goblin Drill", "Cannon", "Poison", "Skeletons",
    "Royal Delivery", "Berserker", "Giant Snowball", "Firecracker"];
  const cards = names.map((n) => ({ name: n, elixirCost: g("CARD_ROLES")[n].cycle, level: 15, maxLevel: 16, owned: true }));
  const an = g("analyzeDeck")(cards, "Tower Princess");
  const air = an.checks.find((c) => c.id === "air");
  const splash = an.checks.find((c) => c.id === "splash");
  assert.ok(!air.ok, "1¾ points must not pass the 2-point anti-air bar");
  assert.match(air.detail, /1¾/, "detail should show the quarter-fraction total");
  assert.match(air.detail, /Poison/, "detail should name the half-credit cards");
  assert.ok(splash.ok, "splash should pass: " + splash.detail);
});

test("two dedicated air shooters pass; one shooter + chip does not", function () {
  const mk = (names) => names.map((n) => ({ name: n, elixirCost: g("CARD_ROLES")[n].cycle, level: 15, maxLevel: 16, owned: true }));
  const strong = g("analyzeDeck")(mk(["Musketeer", "Archers", "Hog Rider", "Knight", "Skeletons", "Ice Spirit", "The Log", "Fireball"]), "Tower Princess");
  assert.ok(strong.checks.find((c) => c.id === "air").ok, "Musketeer + Archers = 2 points, must pass");
  const weak = g("analyzeDeck")(mk(["Musketeer", "Giant Snowball", "Hog Rider", "Knight", "Skeletons", "Ice Spirit", "The Log", "Fireball"]), "Tower Princess");
  assert.ok(!weak.checks.find((c) => c.id === "air").ok, "Musketeer + chip = 1¼ points, must fail");
});

test("airAnswerCredit tiers: shooter 1, air building ¾, area spell ½, chip ¼, ground 0", function () {
  const credit = g("airAnswerCredit");
  assert.strictEqual(credit("Musketeer"), 1);        // dedicated mobile shooter
  assert.strictEqual(credit("Firecracker"), 1);
  assert.strictEqual(credit("Tesla"), 0.75);         // air-shooting building
  assert.strictEqual(credit("Goblin Hut"), 0.75);
  assert.strictEqual(credit("Poison"), 0.5);         // area spell hitting air
  assert.strictEqual(credit("Zap"), 0.5);
  assert.strictEqual(credit("Furnace"), 0.5);        // air-spawning support
  assert.strictEqual(credit("Giant Snowball"), 0.25);// chip only
  assert.strictEqual(credit("Rocket"), 0.25);
  assert.strictEqual(credit("Cannon"), 0);           // cannot touch air
  assert.strictEqual(credit("Royal Delivery"), 0);   // ground-only spell
  assert.strictEqual(credit("Goblin Barrel"), 0);
  assert.strictEqual(credit("Mirror"), 0);           // never a reliable answer
});

test("a ground-only spell does NOT inflate the anti-air check", function () {
  // Goblin Barrel is air:false splash:false — it takes towers, not air.
  // A deck whose only spell-ish coverage is Goblin Barrel + one troop must
  // still fail: one real air answer is not two.
  const names = ["Hog Rider", "Goblin Barrel", "Knight", "Archers", "Skeletons", "Ice Spirit", "The Log", "Cannon"];
  const cards = names.map((n) => ({ name: n, elixirCost: g("CARD_ROLES")[n].cycle, level: 15, maxLevel: 16, owned: true }));
  const air = g("deckChecks")(cards).find((c) => c.id === "air");
  assert.ok(!air.ok, "one air answer (Archers) must not pass the 2+ check");
  assert.ok(!/Goblin Barrel/.test(air.detail), "Goblin Barrel is not an air answer");
});
