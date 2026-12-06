// Run: node --test tests/
const test = require("node:test");
const assert = require("node:assert");
const { load, collection } = require("./load");

const { g } = load();
const pool = Object.values(collection(g));
const report = (opp, deck) => g("matchupReport")(opp, pool, deck || null);
const byName = (list, name) => list.filter((c) => c.name === name)[0];

// ── Shape / robustness ───────────────────────────────────────────────────

test("empty opponent deck returns an empty report, not a crash", function () {
  const rep = report([], pool);
  assert.strictEqual(rep.empty, true);
  assert.deepEqual(rep.threats, []);
  assert.deepEqual(rep.counters, []);
  assert.deepEqual(rep.playbook, []);
});

test("unknown card names never crash the report", function () {
  const rep = report(["Mystery Card", "New Card 2027", "Hog Rider"], pool, null);
  assert.strictEqual(rep.empty, false);
  // The known card is still classified as a threat.
  const win = rep.threats.find((t) => t.id === "win");
  assert.ok(win && win.cards.includes("Hog Rider"));
});

test("report is deterministic for identical input", function () {
  const opp = ["Hog Rider", "Musketeer", "Ice Spirit", "Skeletons", "Fireball", "The Log", "Cannon", "Bats"];
  assert.strictEqual(JSON.stringify(report(opp, null)), JSON.stringify(report(opp, null)));
});

test("no counter is ever offered without a real beat", function () {
  const rep = report(["Hog Rider", "Musketeer", "Ice Spirit", "Skeletons", "Fireball", "The Log", "Cannon", "Bats"], pool, null);
  rep.counters.forEach(function (c) {
    assert.ok(c.beats.length > 0, c.name + " has no beats");
    c.beats.forEach(function (b) {
      assert.ok(rep.opp.cards.includes(b.card), b.card + " is not in the opponent deck");
      assert.ok(typeof b.why === "string" && b.why.length);
    });
  });
});

// ── Threat classification ────────────────────────────────────────────────

test("Hog Rider is flagged as a win-condition threat", function () {
  const rep = report(["Hog Rider", "Furnace", "Ice Spirit", "Skeletons", "Bats", "The Log", "Fireball", "Cannon"], null);
  const win = rep.threats.find((t) => t.id === "win");
  assert.ok(win, "no win threat");
  assert.ok(win.cards.includes("Hog Rider"));
  assert.ok(win.weight >= 2, "win conditions outrank support threats");
});

test("air decks produce an air-pressure threat from actual flyers", function () {
  const rep = report(["Balloon", "Baby Dragon", "Minions", "Lava Hound", "Bats", "Arrow", "Zap", "Tombstone"], null);
  const air = rep.threats.find((t) => t.id === "air");
  assert.ok(air, "no air threat");
  // Balloon and Lava Hound are air:false but ARE flyers — the old
  // air-flag confusion would have missed both.
  ["Balloon", "Baby Dragon", "Minions", "Lava Hound", "Bats"].forEach((n) =>
    assert.ok(air.cards.includes(n), n + " missing from air pressure"));
  assert.ok(!air.cards.includes("Tombstone"), "a building is not air pressure");
  assert.ok(rep.counters.some((c) => c.beats.some((b) => b.card === "Balloon" && b.why === "air answer")),
    "no air answer recommended against the Balloon");
});

test("ground swarms are answered by splash cards", function () {
  const rep = report(["Skeleton Army", "Goblins", "Bats", "Barbarians", "Hog Rider", "The Log", "Fireball", "Zap"], null);
  const splashers = rep.counters.filter((c) => c.beats.some((b) => /clears the swarm/.test(b.why)));
  assert.ok(splashers.length > 0, "no splash answer to the swarms");
  splashers.forEach((c) =>
    assert.ok(c.beats.some((b) => ["Skeleton Army", "Goblins"].includes(b.card))));
});

test("tanks are answered by tank killers and pulled by buildings", function () {
  const rep = report(["Giant", "Skeleton Army", "Baby Dragon", "Musketeer", "Fireball", "Zap", "Bats", "Barbarians"], null);
  assert.ok(rep.counters.some((c) => c.beats.some((b) => b.card === "Giant" && b.why === "tank killer")),
    "no tank killer offered against the Giant");
  assert.ok(rep.counters.some((c) => c.beats.some((b) => b.card === "Giant" && /pulls/.test(b.why))),
    "no building pull offered against the Giant");
});

test("buildings in the opponent deck are answerable by air", function () {
  const rep = report(["Hog Rider", "Tombstone", "Barbarian Hut", "Ice Spirit", "Skeletons", "Arrows", "Fireball", "Bats"], null);
  const miner = byName(rep.counters, "Minions");
  assert.ok(miner && miner.beats.some((b) => /building/.test(b.why)), "Minions should ignore the buildings");
});

// ── Holes need a real deck ───────────────────────────────────────────────

test("no deck means no holes", function () {
  const rep = report(["Balloon", "Baby Dragon", "Minions", "Lava Hound", "Bats", "Arrows", "Zap", "Tombstone"], null);
  assert.deepEqual(rep.holes, []);
});

test("a ground-only deck against air pressure has an anti-air hole", function () {
  const idx = g("allCardsDb");
  // A hypothetical deck with zero air answers (all ground cards).
  const groundDeck = ["Hog Rider", "Cannon", "Skeletons", "Barbarians", "Goblins", "Fireball", "The Log", "Mini P.E.K.K.A"]
    .map((n) => ({ name: n, elixirCost: (g("CARD_ROLES")[n] || {}).cycle || 4 }));
  const roles = g("CARD_ROLES");
  const isSpell = (n) => { const r = roles[n] || {}; return r.role === "spell" || (r.tags || []).includes("spell"); };
  assert.strictEqual(groundDeck.filter((c) => (roles[c.name] || {}).air && !isSpell(c.name)).length, 0);
  const rep = report(["Balloon", "Baby Dragon", "Minions", "Minion Horde", "Bats", "Arrows", "Zap", "Tombstone"], groundDeck);
  const hole = rep.holes.find((h) => h.id === "air");
  assert.ok(hole, "expected an anti-air hole");
  assert.match(hole.detail, /air attackers/);
});

test("tank decks with no tank killer get a tank-killer hole", function () {
  // No Musketeer here — its tank-killer tag would close the hole honestly.
  const groundNoTK = ["Giant", "Baby Dragon", "Knight", "Barbarians", "Fireball", "Zap", "Skeletons", "The Log"]
    .map((n) => ({ name: n, elixirCost: (g("CARD_ROLES")[n] || {}).cycle || 4 }));
  const rep = report(["Golem", "Baby Dragon", "Musketeer", "Bats", "Tombstone", "Fireball", "Zap", "Skeletons"], groundNoTK);
  assert.ok(rep.holes.find((h) => h.id === "tankkill"), "expected a tank-killer hole");
});

// ── Openings ─────────────────────────────────────────────────────────────

test("a spell-less deck is flagged as an opening", function () {
  const rep = report(["Hog Rider", "Valkyrie", "Musketeer", "Baby Dragon", "Barbarians", "Skeletons", "Bats", "Ice Spirit"], null);
  assert.ok(rep.openings.some((o) => /No spells/i.test(o)), "expected the no-spells opening");
});

test("a deck with no air answer gets the press-with-air opening", function () {
  const rep = report(["Hog Rider", "Valkyrie", "Knight", "Barbarians", "Fireball", "The Log", "Skeletons", "Ice Spirit"], null);
  assert.ok(rep.openings.some((o) => /No air answer/i.test(o)));
});

// ── Playbook honesty ─────────────────────────────────────────────────────

test("playbook names only cards from the two decks and is capped", function () {
  const opp = ["Hog Rider", "Skeleton Army", "Baby Dragon", "Musketeer", "Fireball", "The Log", "Cannon", "Bats"];
  const rep = report(opp, null);
  const known = new Set(Object.keys(g("CARD_ROLES")));
  assert.ok(rep.playbook.length > 0 && rep.playbook.length <= 8);
  rep.threats.forEach(function (t) {
    t.cards.forEach(function (c) { assert.ok(known.has(c)); });
  });
  // Every threat's cards must be mentioned somewhere in the playbook.
  const text = rep.playbook.join(" ");
  rep.threats.forEach(function (t) {
    t.cards.forEach(function (c) { assert.ok(text.includes(c), "playbook misses threat card " + c); });
  });
});

test("counter scores order heavier answers first", function () {
  const rep = report(["Giant", "Balloon", "Baby Dragon", "Skeleton Army", "Fireball", "The Log", "Tombstone", "Bats"], pool, null);
  for (let i = 1; i < rep.counters.length; i++) {
    assert.ok(rep.counters[i - 1].score >= rep.counters[i].score);
  }
  assert.ok(rep.counters.length <= 8);
});