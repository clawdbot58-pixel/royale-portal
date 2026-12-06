/* =====================================================
   matchup.js — pure matchup analysis: "how do I beat
   this deck?" Given the opponent's deck (card names from
   the battle log) plus the player's owned collection and
   (optionally) their current deck, it answers:

     family / label / why  — what the opponent deck IS
                             (deckArchetype over pseudo cards)
     threats               — their pressure sources, grouped
                             (win condition, air, tanks, swarm,
                             spells, buildings) with a note
     counters              — ranked owned cards, each carrying
                             the opponent cards it answers and why
     holes                 — their strengths your CURRENT deck
                             cannot answer (deck omitted → none)
     openings              — their weaknesses your collection
                             can exploit
     playbook              — synthesized game plan, naming only
                             cards that actually exist in either deck

   Heuristics are deliberately coarse and honest: they read
   CARD_ROLES (role / air / flyer / splash / tags) and never invent
   card knowledge. A counter is offered only when a real
   role/tag relationship exists — no invented "best cards".
   `air` = can attack air; `flyer` = IS an air unit. Mixing the
   two would call Archers a threat and Balloon an answer.
   Loaded after deck-analysis.js; reads its globals
   (deckCoverage, deckArchetype, roleEntry, hasTag, elixirOf).
   ===================================================== */

// Build a pseudo merged card from a name so the deck-analysis helpers
// (deckCoverage, deckArchetype) can classify an opponent deck that only
// exists as battle-log names. Elixir comes from CARD_ROLES.cycle; unknown
// cards fall back to the 4⚡ default elixirOf() already applies.
function pseudoCard(name) {
  var r = roleEntry(name) || {};
  return { name: name, elixirCost: typeof r.cycle === "number" ? r.cycle : 4 };
}

function isSpellCard(r) {
  return !!r && (r.role === "spell" || hasTag(r, "spell"));
}

function oppCardsOf(oppNames) {
  return (oppNames || []).filter(Boolean).map(pseudoCard);
}

// Threat groups present in the opponent deck. Each entry:
// { id, label, cards: [names], note, weight } — weight ranks the group's
// importance when choosing which cards to recommend as counters.
function matchupThreats(opp) {
  var cov = deckCoverage(opp);
  var out = [];
  function role(c) { return roleEntry(c.name) || {}; }
  function push(id, label, cards, note, weight) {
    if (cards && cards.length) out.push({ id: id, label: label, cards: cards.map(function (c) { return c.name; }), note: note, weight: weight });
  }

  push("win", "Win condition", cov.win,
    "These cards take towers — every defense must start here.", 3);

  var tanks = opp.filter(function (c) {
    var r = role(c);
    return !isSpellCard(r) && (r.role === "tank" || hasTag(r, "tank") || hasTag(r, "beatdown"));
  });
  push("tank", "Tanks", tanks,
    "High-health pushes that survive cheap single answers.", 2);

  // Air pressure = their actual FLYING units (CARD_ROLES.flyer), not cards
  // that can shoot air — `air: true` alone would list Archers as a threat.
  var airAtk = opp.filter(function (c) {
    var r = role(c);
    return !isSpellCard(r) && r.flyer;
  });
  push("air", "Air pressure", airAtk,
    "Air troops force elixir into anti-air or walk over ground-only decks.", 2);

  var swarmy = opp.filter(function (c) {
    var r = role(c);
    if (isSpellCard(r) || r.air) return false;
    return r.role === "swarm" || hasTag(r, "log-bait") ||
      (r.role === "cycle" && elixirOf(c) <= 3);
  });
  push("swarm", "Swarms & bait", swarmy,
    "Cheap ground units — one answer at a time loses to numbers.", 1);

  var bigSpells = opp.filter(function (c) {
    var r = role(c);
    return isSpellCard(r) && !isWildcardSpell(c.name) && elixirOf(c) >= 4;
  });
  push("bigspell", "Big spells", bigSpells,
    "Rocket-class spells delete clustered pushes — spread damage out.", 1);

  var smallSpells = opp.filter(function (c) {
    var r = role(c);
    return isSpellCard(r) && !isWildcardSpell(c.name) && elixirOf(c) <= 3;
  });
  push("smallspell", "Small spells", smallSpells,
    "They erase swarms and punish spell-bait — respect the spell before committing.", 1);

  push("building", "Buildings", cov.building,
    "Buildings kite tanks but fall to spells and air.", 1);

  return out;
}

// Weight of an opponent card when scoring a candidate counter.
function oppCardWeight(name, threats) {
  var w = 1;
  threats.forEach(function (t) {
    if (t.cards.indexOf(name) !== -1) w = Math.max(w, t.weight);
  });
  return w;
}

// For one owned card: which opponent cards does it answer, and why?
// Only real role/tag relationships count — a counter with no beats is
// never offered.
function beatsForCard(me, opp, threats) {
  var r = roleEntry(me.name) || {};
  var mySpell = isSpellCard(r);
  var myCost = elixirOf(me);
  var myFlyer = !!r.flyer;
  var beats = [];
  var seen = {};
  function add(cardName, why) {
    if (seen[cardName]) return;
    seen[cardName] = true;
    beats.push({ card: cardName, why: why });
  }
  opp.forEach(function (c) {
    var or = roleEntry(c.name) || {};
    // Their flying units need a durable air ANSWER (air:true, not a spell).
    if (!mySpell && r.air && or.flyer) add(c.name, "air answer");
    // Their buildings can't hit air — a flyer of mine takes them for free.
    if (myFlyer && !mySpell && isDefBuilding(or)) add(c.name, "air — buildings can't hit it");
    // Their ground swarms die to splash; small splash spells clear them too.
    var swarmy = !isSpellCard(or) && !or.air &&
      (or.role === "swarm" || hasTag(or, "log-bait") || (or.role === "cycle" && elixirOf(c) <= 3));
    if (swarmy) {
      if (!mySpell && r.splash) add(c.name, "splash clears the swarm");
      else if (mySpell && r.splash && myCost <= 3) add(c.name, "spell clears the swarm");
    }
    // Their tanks (and building-targeting win conditions) are pulled by
    // defensive buildings and shredded by tank killers.
    var tanky = !isSpellCard(or) &&
      (or.role === "tank" || hasTag(or, "tank") || hasTag(or, "beatdown") ||
        (or.role === "win-condition" && hasTag(or, "building-target")));
    if (tanky) {
      if (r.role === "tank-killer" || hasTag(r, "tank-killer")) add(c.name, "tank killer");
      else if (isDefBuilding(r)) add(c.name, "building pulls and kites");
    }
  });
  return beats;
}

// Rank the owned pool by how much of the opponent deck it answers.
function matchupCounters(opp, pool, threats) {
  var scored = [];
  (pool || []).forEach(function (me) {
    if (!me || !me.name || me.type === "tower") return;
    var beats = beatsForCard(me, opp, threats);
    if (!beats.length) return;
    var score = beats.reduce(function (a, b) { return a + oppCardWeight(b.card, threats); }, 0);
    scored.push({ name: me.name, beats: beats, score: score });
  });
  return scored.sort(function (a, b) {
    return b.score - a.score || a.name.localeCompare(b.name);
  }).slice(0, 8);
}

// Gaps in the player's CURRENT deck against this opponent. Without a deck
// there is nothing to be a hole in, so holes stay empty.
function matchupHoles(opp, deck) {
  if (!deck || !deck.length) return [];
  var covMine = deckCoverage(deck);
  var covOpp = deckCoverage(opp);
  var role = function (c) { return roleEntry(c.name) || {}; };
  var airAtk = opp.filter(function (c) { var r = role(c); return !isSpellCard(r) && r.flyer; }).length;
  var swarmy = opp.filter(function (c) {
    var r = role(c);
    return !isSpellCard(r) && !r.air &&
      (r.role === "swarm" || hasTag(r, "log-bait") || (r.role === "cycle" && elixirOf(c) <= 3));
  }).length;
  var tanks = opp.filter(function (c) {
    var r = role(c);
    return !isSpellCard(r) && (r.role === "tank" || hasTag(r, "tank") || hasTag(r, "beatdown"));
  }).length;
  var smallSpells = covOpp.small.length;
  var mySwarf = deck.filter(function (c) {
    var r = role(c);
    return !isSpellCard(r) && (r.role === "swarm" || hasTag(r, "log-bait") || r.role === "cycle");
  }).length;

  var holes = [];
  // Same anti-air definition as deckChecks(): troops/buildings that shoot
  // air, plus area-damage spells that hit air and ground. A deck leaning on
  // Poison + an air-shooting building is not hole-flagged.
  var myAir = covMine.air.length + covMine.aoeSpells.length +
    covMine.building.filter(function (c) { var r = roleEntry(c.name) || {}; return r.air; }).length;
  if (airAtk >= 2 && myAir < 2) {
    holes.push({ id: "air", label: "Anti-air",
      detail: airAtk + " air attackers against your " + myAir +
        " answer" + (myAir === 1 ? "" : "s") + " — they will press it." });
  }
  if (swarmy >= 2 && covMine.splash.length === 0) {
    holes.push({ id: "splash", label: "Splash damage",
      detail: "Their " + swarmy + " cheap ground units outrun single-target answers." });
  }
  if (tanks >= 1 && covMine.tankkill.length === 0) {
    holes.push({ id: "tankkill", label: "Tank killer",
      detail: "Their tank survives everything you run — no tank killer, no building pull." });
  }
  if (smallSpells >= 1 && mySwarf >= 3) {
    holes.push({ id: "spellbait", label: "Spell bait",
      detail: smallSpells + " small spell" + (smallSpells === 1 ? "" : "s") +
        " erase your " + mySwarf + "-card swarm stack for cheap." });
  }
  return holes;
}

// Their weaknesses, exploitable with cards the player actually owns.
function matchupOpenings(opp, pool) {
  var cov = deckCoverage(opp);
  var role = function (c) { return roleEntry(c.name) || {}; };
  var out = [];
  // "No air answer" = nothing in their deck can shoot air (air:true). To
  // exploit it I need my own FLYERS, not just cards that shoot air.
  var oppAirDefense = opp.filter(function (c) { var r = role(c); return !isSpellCard(r) && r.air; });
  if (!oppAirDefense.length) {
    var mine = (pool || []).filter(function (c) {
      var r = roleEntry(c.name) || {};
      return c.owned !== false && c.type !== "tower" && !isSpellCard(r) && r.flyer;
    }).sort(function (a, b) { return elixirOf(a) - elixirOf(b); });
    out.push("No air answer in their deck" +
      (mine.length ? " — press with " + names(mine.slice(0, 2)) : "") + ".");
  }
  if (!cov.splash.length) {
    out.push("No splash damage — grouped pushes survive longer than usual.");
  }
  if (!cov.small.length && !cov.big.length) {
    out.push("No spells at all — your swarms and building face zero spell punishment.");
  } else if (!cov.small.length) {
    out.push("No small spell — swarm and building plays are safe from chip answers.");
  }
  var avg = cov.count ? cov.elixir / cov.count : 0;
  if (avg >= 4.2) {
    out.push("Heavy deck (" + avg.toFixed(1) + " avg elixir) — punish overcommitted pushes with fast counterpressures.");
  }
  return out;
}

// The synthesized game plan. Names only cards that exist in the two decks —
// never invented advice.
function matchupPlaybook(rep) {
  var lines = [];
  if (rep.label) lines.push("Their deck reads as " + rep.label.toLowerCase() + (rep.why ? " — " + rep.why : "") + ".");
  (rep.threats || []).forEach(function (t) {
    var answer = null;
    (rep.counters || []).forEach(function (c) {
      if (answer) return;
      c.beats.forEach(function (b) {
        if (!answer && t.cards.indexOf(b.card) !== -1) answer = c.name + " (" + b.why + ")";
      });
    });
    lines.push(t.cards.join(", ") + " — " + t.note +
      (answer ? " Answer with " + answer + "." : " You own no direct counter — play around it defensively."));
  });
  (rep.holes || []).forEach(function (h) {
    lines.push("Gap — " + h.label + ": " + h.detail);
  });
  (rep.openings || []).forEach(function (o) { lines.push("Opening — " + o); });
  if (lines.length) {
    lines.push("Play defensively first: let them commit, then counterpush with what survives. Against mechanical perfection the elixir trade wins, not the click speed.");
  }
  return lines.slice(0, 8);
}

/* Full report. oppNames: array of card names (battle log). pool: owned
   merged cards (counters are drawn from here). deck: current deck merged
   objects or null — holes are only meaningful against a real deck. */
function matchupReport(oppNames, pool, deck) {
  var opp = oppCardsOf(oppNames);
  if (!opp.length) {
    return { empty: true, family: "misc", threats: [], counters: [], holes: [], openings: [], playbook: [] };
  }
  var arch = { family: "misc", label: "", why: "" };
  if (typeof deckArchetype === "function") {
    try { arch = deckArchetype(opp) || arch; } catch (e) { /* classification is a bonus, not a blocker */ }
  }
  var threats = matchupThreats(opp);
  var counters = matchupCounters(opp, pool, threats);
  var holes = matchupHoles(opp, deck);
  var openings = matchupOpenings(opp, pool);
  var cov = deckCoverage(opp);
  var rep = {
    empty: false,
    family: arch.family, label: arch.label, why: arch.why,
    threats: threats, counters: counters, holes: holes, openings: openings,
    opp: {
      cards: opp.map(function (c) { return c.name; }),
      avg: cov.count ? cov.elixir / cov.count : 0,
    },
    playbook: [],
  };
  rep.playbook = matchupPlaybook(rep);
  return rep;
}