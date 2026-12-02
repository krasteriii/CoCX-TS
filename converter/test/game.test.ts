// Checks of the converted game's own systems, run in Node: what its stats, perks, status effects, saves and helpers
// compute, against what upstream's AS3 computes. A converter change that alters game behaviour fails here even when
// every file still converts.
//
// Needs an upstream CoCX checkout: set COCX_UPSTREAM to its folder (CI fetches the commit pinned in
// .github/workflows/ci.yml). Skipped otherwise.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { ENTRY_POINT, loadUpstream } from "../corpus.ts";
import { convertFile, LOAD_ORDER_MODULE, loadOrderModule } from "../emit.ts";

const upstream = process.env.COCX_UPSTREAM;
const skip = !upstream && "set COCX_UPSTREAM to an upstream CoCX checkout";
let dir = "";
let game: any;
// The game's own copy of the AS3 helpers, whose interface marks and class aliases the converted classes use.
let as3: typeof import("../../src/as3/builtins.ts");

before(async () => {
	if (!upstream) return;
	const corpus = loadUpstream(upstream);
	const reachable = corpus.reachableFrom(ENTRY_POINT);
	dir = mkdtempSync(join(tmpdir(), "cocx-game-"));
	cpSync(new URL("../../src/as3", import.meta.url), join(dir, "as3"), { recursive: true });
	for (const file of reachable) {
		const out = convertFile(corpus, file);
		mkdirSync(dirname(join(dir, out.path)), { recursive: true });
		writeFileSync(join(dir, out.path), out.code);
	}
	writeFileSync(join(dir, LOAD_ORDER_MODULE), loadOrderModule(corpus, reachable));
	// Upstream's PerkLib has two perks with the id "Hypersensitivity VI", which it reports while loading, as Flash does.
	game = await import(pathToFileURL(join(dir, LOAD_ORDER_MODULE)).href);
	as3 = await import(pathToFileURL(join(dir, "as3/builtins.ts")).href);
});

after(() => {
	if (dir) rmSync(dir, { recursive: true, force: true });
});

test("the converted game loads through all.ts in Node", { skip }, () => {
	assert.equal(game.Races.HUMAN.name, "Human", "Races builds each race while loading");
});

test("a primary stat is core × mult + train × (mult + 1) / 2 + bonus, at least 1, as PrimaryStat computes it", { skip }, () => {
	const player = new game.Player();
	assert.equal(player.str, 15, "a new character's strength is all training: core 0, train 15");
	// The example in upstream's Stats/README.md, with a buff in place of addCurse, which redraws the stat bars.
	player.strStat.core.value = 20;
	player.buff("Curse").addStat("str", -5).permanent();
	player.buff("Might").addStat("str", +20).withText("Might spell").combatTemporary(4);
	player.buff("Racials").setStats({ "str.mult": +0.2, "tou.mult": +0.4 }).withText("Racial").permanent();
	assert.equal(player.strStat.bonus.value, 15);
	assert.equal(player.strStat.mult.value, 1.2);
	assert.equal(player.str, 55.5, "20 × 1.2 + 15 × 1.1 + 15");
	assert.equal(player.tou, 18, "15 training × (1.4 + 1) / 2");
	// The README's 39 predates training, and training can't go below 1.
	player.strStat.train.value = 0;
	assert.equal(player.strStat.train.value, 1);
	assert.equal(player.str, 40.1, "20 × 1.2 + 1 × 1.1 + 15");
});

test("buffs last their hours or the combat, and a permanent one stays, as StatStore counts them down", { skip }, () => {
	const player = new game.Player();
	const store = player.statStore;
	player.strStat.core.value = 20;
	player.buff("Might").addStat("str", 20).combatTemporary(4);
	player.buff("Poison").setStats({ str: -10, spe: -10 }).withText("Poisoned!").forHours(4);
	player.buff("Racial").addStat("str", 5).permanent();
	assert.equal(player.str, 50, "20 core + 15 training + 20 - 10 + 5");
	assert.equal(player.spe, 5);
	store.addTicksToBuffs("Poison", 1.5);
	assert.equal(player.buff("Poison").getRemainingTicks(), 5, "a buff's tick is an int, so buff.tick += 1.5 drops the half hour");
	store.advanceTime(game.Buff.RATE_HOURS, 4);
	assert.equal(player.str, 50, "the poison has an hour left");
	store.advanceTime(game.Buff.RATE_HOURS, 1);
	assert.equal(player.str, 60);
	assert.equal(store.hasBuff("Poison"), false);
	assert.deepEqual(store.recentlyRemovedTags, { Poison: true }, "the game tells the player which buffs ran out");
	store.removeCombatRoundTrackingBuffs();
	assert.equal(player.str, 40, "combat's buffs end with it");
	assert.deepEqual(store.recentlyRemovedTags, { Might: true });
	assert.equal(store.hasBuff("Racial"), true);
	player.buff("Doom").addStat("str", -1000).permanent();
	assert.equal(player.str, 1, "a primary stat is at least 1");
	player.buff("Doom").remove();
	assert.equal(player.str, 40);
});

test("perks keep four values, can't be added twice, and add and remove their buffs, as PerkManager's Dictionary keeps them", { skip }, () => {
	const { PerkLib } = game;
	const player = new game.Player();
	player.createPerk(PerkLib.StrongBack, 1, 2, 3, 4);
	player.addPerkValue(PerkLib.StrongBack, 1, 5);
	player.setPerkValue(PerkLib.StrongBack, 2, 9);
	player.createPerk(PerkLib.StrongBack, 7, 7, 7, 7);
	assert.deepEqual([player.perkv1(PerkLib.StrongBack), player.perkv2(PerkLib.StrongBack), player.perkv3(PerkLib.StrongBack), player.perkv4(PerkLib.StrongBack)], [6, 9, 3, 4],
		"creating a perk the creature has is ignored");
	assert.equal(player.perks.length, 1);
	assert.equal(player.hasPerk(PerkLib.TankI), false);
	assert.equal(player.perkv1(PerkLib.TankI), 0, "a missing perk's values read 0");
	assert.equal(player.removePerk(PerkLib.StrongBack), true);
	assert.equal(player.removePerk(PerkLib.StrongBack), false);
	assert.equal(player.hasPerk(PerkLib.StrongBack), false);

	// Strong's buffs are { "str.mult": 0.5 }.
	player.createPerk(PerkLib.Strong, 0, 0, 0, 0);
	assert.equal(player.statStore.hasBuff("perk_Strong"), true);
	assert.equal(player.str, 18.75, "15 training × (1.5 + 1) / 2");
	player.removePerk(PerkLib.Strong);
	assert.equal(player.statStore.hasBuff("perk_Strong"), false);
	assert.equal(player.str, 15);
});

test("status effects keep four values that can be set and added to, and a missing one reads 0", { skip }, () => {
	const { StatusEffects } = game;
	const player = new game.Player();
	player.createStatusEffect(StatusEffects.Heat, 5, 10, 0, 0);
	player.changeStatusValue(StatusEffects.Heat, 3, 7);
	player.addStatusValue(StatusEffects.Heat, 1, -2);
	assert.equal(player.hasStatusEffect(StatusEffects.Heat), true);
	assert.deepEqual([1, 2, 3, 4].map((i) => player[`statusEffectv${i}`](StatusEffects.Heat)), [3, 10, 7, 0]);
	assert.equal(player.hasStatusEffect(StatusEffects.Rut), false);
	assert.equal(player.statusEffectv1(StatusEffects.Rut), 0);
	player.removeStatusEffect(StatusEffects.Heat);
	assert.equal(player.hasStatusEffect(StatusEffects.Heat), false);
});

test("stats and their buffs survive a save file, written and read as Saves does", { skip }, () => {
	const { BuffableStat, Jsonable } = game;
	const { asType, ByteArray, isType } = as3;
	const saved = new game.Player();
	saved.strStat.core.value = 20;
	saved.buff("Racials").setStats({ "str.mult": 0.2, "tou.mult": 0.4 }).permanent();
	saved.buff("Curse").addStat("str", -5).permanent();

	// saveGameObject
	const stats: Record<string, unknown> = {};
	for (const k of saved.statStore.allStatNames()) {
		const stat = asType(saved.statStore.findStat(k), Jsonable);
		if (stat) stats[k] = stat.saveToObject();
	}
	assert.ok(Object.keys(stats).length > 0, "stats implement Jsonable at runtime");
	const file = new ByteArray();
	file.writeObject({ data: { stats } });
	file.position = 0;
	const { data } = file.readObject();

	// loadGameObject
	const loaded = new game.Player();
	loaded.statStore.forEachStat((stat: any) => {
		if (isType(stat, BuffableStat)) stat.removeAllBuffs();
	});
	for (const k in data.stats) {
		const stat = loaded.statStore.findStat(k);
		if (stat && isType(stat, Jsonable)) stat.loadFromObject(data.stats[k], false);
	}
	assert.equal(loaded.strStat.core.value, 20);
	assert.equal(loaded.str, saved.str);
	assert.equal(loaded.tou, saved.tou);
	assert.deepEqual([loaded.statStore.hasBuff("Racials"), loaded.statStore.hasBuff("Curse")], [true, true]);
});

test("Buff.loadFromObject reads the buffs a Flash save holds as [value, tag, options], and rejects anything else", { skip }, () => {
	const { BuffableStat, Jsonable } = game;
	const { ByteArray, isType } = as3;
	// test/saves/Jay.coc, a level-102 character the Flash game saved, loaded into a new character as loadGameObject does.
	const bytes = new ByteArray();
	for (const b of readFileSync(new URL("../../test/saves/Jay.coc", import.meta.url))) bytes.writeByte(b);
	bytes.position = 0;
	const { stats } = bytes.readObject().data;
	const jay = new game.Player();
	jay.statStore.forEachStat((stat: any) => {
		if (isType(stat, BuffableStat)) stat.removeAllBuffs();
	});
	for (const k in stats) {
		const stat = jay.statStore.findStat(k);
		if (stat && isType(stat, Jsonable)) stat.loadFromObject(stats[k], false);
	}
	assert.deepEqual(jay.strStat.mult.listBuffs().map((b: any) => b.tag), ["Mutagen", "Alchemical", "Racials"]);
	// Her saved str, 452.4, also counts her perks' buffs, which aren't saved: loading perks re-adds them.
	assert.equal(jay.str, 334.4, "80 training × (7.11 + 1) / 2 + 10");
	// A Kitsune shrine meditation, +0.1 to int.mult and wis.mult for 4 days, comes back with its time left.
	const shrine = jay.statStore.findBuffableStat("int.mult").findBuff("KitsuneShrine");
	assert.deepEqual([shrine.value, shrine.rate, shrine.tick, shrine.text], [0.1, game.Buff.RATE_DAYS, 4, "Kitsune shrine Meditation"]);
	assert.equal(jay.inte, 786.4, "100 core × 5.26 + 80 training × 3.13 + 10");
	jay.statStore.advanceTime(game.Buff.RATE_DAYS, 4);
	assert.deepEqual(jay.statStore.recentlyRemovedTags, { KitsuneShrine: true });
	assert.equal(jay.inte, 772.4);

	const stat = new game.Player().strStat.bonus;
	// A save editor can write what Flash never would; AS3 reads the value as a number and the tick as an int.
	stat.loadFromObject({ effects: [["5", "Edited", { rate: game.Buff.RATE_HOURS, tick: 4.7, text: "Edited", show: true, save: true }]] }, false);
	assert.deepEqual([stat.findBuff("Edited").value, stat.findBuff("Edited").tick], [5, 4]);
	assert.equal(stat.value, 5);
	stat.loadFromObject({ effects: [[2, "Bare"]] }, false);
	assert.deepEqual([stat.findBuff("Bare").rate, stat.findBuff("Bare").save], [game.Buff.RATE_PERMANENT, false],
		"without options it's permanent, and BuffableStat creates it unsaved, so the next save drops it");
	assert.throws(() => stat.loadFromObject({ effects: [{ tag: "x" }] }, false), (e) => e === "Not a valid Buff: [object Object]",
		"AS3 throws a string, not an Error");
	stat.loadFromObject({ effects: [{ tag: "x" }, [3, "Ok", {}]] }, true);
	assert.deepEqual(stat.listBuffs().map((b: any) => [b.tag, b.value]), [["", 0], ["Ok", 3]],
		"upstream's: ignoring the error still adds an empty buff in its place");
});

test("cocks measure, sort and remove as Creature does, and CockTypesEnum finds its constants by index and name", { skip }, () => {
	const { CockTypesEnum } = game;
	const player = new game.Player();
	player.createCock(8, 1.5);
	player.createCock(5.5, 1);
	player.createCock(12, 2.5, CockTypesEnum.DOG);
	assert.deepEqual([player.cockArea(0), player.cockArea(1), player.cockArea(2)], [12, 5.5, 30], "length × thickness");
	assert.deepEqual([player.biggestCockIndex(), player.smallestCockIndex(), player.biggestCockArea()], [2, 1, 30]);
	assert.equal(player.countCocksOfType(CockTypesEnum.DOG), 1);
	player.removeCock(0, 1);
	assert.deepEqual(player.cocks.map((c: any) => c.cockLength), [5.5, 12]);

	// A save loads each cock's type by index, through the cast CockTypesEnum(...); the enum looks itself up by its AS3 class name.
	assert.equal(CockTypesEnum.ParseConstantByIndex(CockTypesEnum.DOG.Index), CockTypesEnum.DOG);
	assert.equal(CockTypesEnum.ParseConstantByIndex(-1), null);
	assert.equal(CockTypesEnum.ParseConstant("dog"), CockTypesEnum.DOG);
	assert.equal(CockTypesEnum.ParseConstant("DOG", true), CockTypesEnum.DOG);
	assert.equal(CockTypesEnum.ParseConstant("dog", true), null);
	assert.equal(CockTypesEnum.ParseConstant("nope"), null, "AS3's cast turns undefined into null");
});

test("Utils computes what upstream's AS3 computes, int division and bit 31 included", { skip }, () => {
	const { Utils } = game;
	// ipow halves an int exponent with exp /= 2, which only ends because AS3 truncates it.
	assert.deepEqual([Utils.ipow(2, 10), Utils.ipow(3, 5), Utils.ipow(2, -2), Utils.ipow(5, 0)], [1024, 243, 0.25, 1]);
	assert.deepEqual([Utils.intOr(5), Utils.intOr(3.7), Utils.intOr(-3.7), Utils.intOr("5"), Utils.intOr(null, 9), Utils.intOr(NaN, 9)], [5, 3, -3, 0, 9, 0]);
	assert.deepEqual([Utils.getBit(8, 3), Utils.getBit(8, 2), Utils.setBit(0, 3, true), Utils.setBit(15, 0, false), Utils.xorBit(8, 3)], [true, false, 8, 14, 0]);
	assert.deepEqual([Utils.setBit(-1, 31, false), Utils.setBit(0, 31, true)], [0x7fffffff, -(2 ** 31)], "bit 31 is an int's sign");
	assert.deepEqual([Utils.boundInt(1, -3, 10), Utils.boundInt(1, 99, 10), Utils.boundFloat(0, NaN, 1)], [1, 10, 0]);
	assert.deepEqual([Utils.addComma(1234567), Utils.addComma(1005), Utils.addComma(-2500.4), Utils.addComma(0)], ["1,234,567", "1,005", "-2,500", "0"]);
	assert.deepEqual([Utils.solveSum(10), Utils.tieredBonus(50, 10, 20), Utils.tieredBonus(10, 10, 20), Utils.round(2.25, 1)], [4, 100, 0, 2.3]);

	assert.deepEqual([Utils.formatNumber(1234567.5), Utils.formatNumber(-0.25), Utils.formatNumber(NaN)], ["1,234,567.5", "-.25", "NaN"], "Flex's NumberFormatter drops the leading zero");
	assert.deepEqual([Utils.floor(3.14159, 2), Utils.floor(1.1, 2), Utils.floor(2.5)], ["3.14", "1.1", "2"]);
	assert.deepEqual([Utils.formatSignedFloat(2.5, 2), Utils.formatSignedFloat(3, 1), Utils.formatSignedFloat(-1.5, 2)], ["+2.5", "+3", "-1.5"]);

	assert.deepEqual([Utils.num2Text(3), Utils.num2Text(11), Utils.num2Text(100, 100), Utils.Num2Text(3), Utils.Num2Text2(1)], ["three", "11", "one hundred", "Three", "First"]);
	assert.deepEqual([Utils.num2Text2(2), Utils.num2Text2(22), Utils.num2Text2(24)], ["second", "22nd", "24th"]);
	assert.deepEqual([Utils.num2Text2(11), Utils.num2Text2(13)], ["11st", "13rd"], "upstream's own: past maxnumber it suffixes by the last digit alone");
	assert.deepEqual([Utils.formatStringArray([]), Utils.formatStringArray(["a", "b"]), Utils.formatStringArray(["a", "b", "c"])], ["", "a and b", "a, b and c"]);
	assert.deepEqual([Utils.numberOfThings(0, "brain"), Utils.numberOfThings(1, "head"), Utils.numberOfThings(3, "hoof", "hooves")], ["no brains", "one head", "3 hooves"]);
	assert.equal(Utils.mergeSentences(["You eat.", "", "It tastes good.", "You feel full."]), "You eat, it tastes good, and you feel full.");
	assert.deepEqual([Utils.repeatString("ab", 3), Utils.padStart("7", 3, "0"), Utils.padEnd("x", 3, "-")], ["ababab", "007", "x--"]);

	// The examples in substitute's comment, which evaluates each {expression} with the game's Eval.
	const power = { power: 5 };
	assert.equal(Utils.substitute("{power} fire damage", power), "5 fire damage");
	assert.equal(Utils.substitute("{power*10;+d}% strength", power), "+50% strength");
	assert.equal(Utils.substitute("{power*0.5;+1f}% fire resistance", power), "+2.5% fire resistance");
	assert.equal(Utils.substitute("{power;1f} fire damage", power), "5.0 fire damage", "the comment says 5, but toFixed(1) gives 5.0 in AS3 too");
	assert.equal(Utils.substitute("{power/100;1f} fire damage", power), "0.1 fire damage");
	assert.equal(Utils.substitute("{x/3;2F}", { x: 1 }), "0.33");
	assert.equal(Utils.substitute("{name;C} hits", { name: "imp" }), "Imp hits");
});
