// Plays the ported Bazaar entrance headlessly, the way a differential test would.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { boot, labels, press, record, screen } from "./harness.ts";
import { kFLAGS } from "../src/classes/GlobalFlags/kFLAGS.ts";

test("first visit: a pure champion is turned away at the gate", () => {
	const game = boot(1);
	press("Explore");
	assert.match(screen(), /Warm, earthy breezes/);
	assert.match(screen(), /You raise your fists and cautiously creep/, "[weapon] tag was filled in");
	assert.equal(game.flags[kFLAGS.BAZAAR_ENCOUNTERED], 1);
	assert.deepEqual(labels(), ["Yes", "No"]);

	press("Yes");
	assert.match(screen(), /Leave at once\./);
	assert.deepEqual(labels(), ["FIGHT!", "Leave"]);
});

test("second visit uses the short description", () => {
	const game = boot(1);
	press("Explore");
	press("No");
	assert.equal(game.model.time.hours, 13, "explorer.done went back to camp and used an hour");
	press("Explore");
	assert.match(screen(), /Once again you smell a campfire/);
	assert.equal(game.flags[kFLAGS.BAZAAR_ENCOUNTERED], 1, "AS3 only counts the first encounter");
});

test("a corrupt champion walks in and sees the AS3 button layout", () => {
	const game = boot(1);
	game.player.cor = 50;
	game.flags[kFLAGS.BAZAAR_DEMONS_CONVERSATION] = 3; // skip the random demon scene for this check
	press("Explore");
	press("Yes");
	assert.match(screen(), /Welcome to the Bizarre Bazaar\./);
	press("Enter");
	assert.match(screen(), /You breeze past the crimson guard/);
	assert.equal(game.flags[kFLAGS.BAZAAR_ENTERED], 1);
	assert.deepEqual(labels(), ["Shops", "Tent", "Food Tent", "Demon", "Lizans", "???", "Leave"]);
});

test("a pure champion fights, wins and gets in", () => {
	const game = boot(1);
	game.flags[kFLAGS.BAZAAR_DEMONS_CONVERSATION] = 3;
	press("Explore");
	press("Yes");
	press("FIGHT!");
	assert.match(screen(), /You are fighting the guard/);
	press("Win");
	assert.match(screen(), /knock the guard off his feet/);
	press("Next");
	assert.match(screen(), /With the gatekeeper defeated/);
	press("Next");
	assert.match(screen(), /You breeze past the crimson guard/);
	assert.ok(labels().includes("Leave"));
});

test("placeholder scenes return to the Bazaar without re-rolling the demons", () => {
	const game = boot(1);
	game.player.cor = 50;
	game.flags[kFLAGS.BAZAAR_DEMONS_CONVERSATION] = 3;
	press("Explore");
	press("Yes");
	press("Enter");
	press("Lizans");
	assert.match(screen(), /Roxanne isn't part of this prototype/);
	press("Next");
	assert.match(screen(), /You breeze past the crimson guard/);
});

test("same seed, same playthrough (golden transcript)", () => {
	// With seed 7, rand(4) rolls 0 on entry, so the griping-demons placeholder appears
	// and its "Next" returns to the Bazaar with demons = false. A different seed takes a different path.
	const steps = ["Explore", "Yes", "FIGHT!", "Win", "Next", "Next", "Next", "Leave", "Explore", "No"];
	const first = record(7, steps);
	assert.equal(record(7, steps), first, "two runs with one seed must match exactly");

	const goldenDir = new URL("./golden/", import.meta.url);
	const golden = new URL("bazaar-entrance.txt", goldenDir);
	if (!existsSync(golden) || process.env.UPDATE_GOLDEN) {
		mkdirSync(goldenDir, { recursive: true });
		writeFileSync(golden, first);
	}
	assert.equal(first, readFileSync(golden, "utf8"), "output changed; rerun with UPDATE_GOLDEN=1 if that was intended");
});
