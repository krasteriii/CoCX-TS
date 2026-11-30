// AS3 behaviours that JavaScript doesn't have, and the helpers that restore them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { asType, defineInterface, eachValue, getDefinitionByName, getQualifiedClassName, implementInterfaces, isType, registerClass } from "../src/as3/builtins.ts";
import { int, uint } from "../src/as3/coerce.ts";
import { initOnFirstUse, lazy } from "../src/as3/statics.ts";
import { createDefaultDict } from "../src/as3/DefaultDict.ts";
import { rand, random, seedRandom } from "../src/as3/random.ts";
import { BaseContent } from "../src/classes/BaseContent.ts";

test("int() truncates like assigning to an AS3 :int", () => {
	assert.equal(int(7 / 2), 3);
	assert.equal(int(-7 / 2), -3);
	assert.equal(int(Number.NaN), 0);
	assert.equal(int(2 ** 31), -(2 ** 31), "wraps at 2^31 like AS3");
	assert.equal(uint(-1), 4294967295);
});

test("DefaultDict reads unset flags as 0 and forgets flags set back to 0", () => {
	const flags = createDefaultDict();
	assert.equal(flags[212], 0);
	assert.equal(212 in flags, true, "every flag 'exists', like AS3 hasProperty");
	flags[212]++;
	flags[211] = 1;
	assert.equal(flags[212], 1);
	assert.equal(JSON.stringify(flags), '{"212":1,"211":1}');
	flags[211] = 0;
	assert.equal(JSON.stringify(flags), '{"212":1}', "setting the default deletes the key");
	assert.equal(flags.length, 3500, "save code reads MAX_FLAG_VALUE through .length");
});

test("seeded rand() repeats exactly and stays in range", () => {
	seedRandom(42);
	const first = Array.from({ length: 20 }, () => rand(10));
	seedRandom(42);
	const second = Array.from({ length: 20 }, () => rand(10));
	assert.deepEqual(first, second);
	assert.ok(first.every((n) => Number.isInteger(n) && n >= 0 && n < 10));
	seedRandom(42);
	assert.ok(random() < 1);
});

test("a scene method passed as a value still knows its object (AS3 method closure)", () => {
	class Probe extends BaseContent {
		answer = 42;

		read(): number {
			return this.answer;
		}
	}
	const probe = new Probe();
	const detached = probe.read;
	assert.equal(detached(), 42);
});

test("binding keeps the most-derived override and leaves getters alone", () => {
	class Base extends BaseContent {
		who(): string {
			return "base";
		}
	}
	class Derived extends Base {
		override who(): string {
			return "derived";
		}

		get calls(): number {
			throw new Error("a getter was run while binding");
		}
	}
	const instance = new Derived();
	const detached = instance.who;
	assert.equal(detached(), "derived");
});

test("isType and asType follow AS3's is and as, including int and uint", () => {
	class Animal {}
	class Cat extends Animal {}
	const cat = new Cat();
	assert.equal(isType(cat, Animal), true);
	assert.equal(isType(new Animal(), Cat), false);
	assert.equal(isType(2, int), true);
	assert.equal(isType(2.5, int), false);
	assert.equal(isType(2.5, Number), true);
	assert.equal(isType(-1, uint), false);
	assert.equal(isType("a", String), true);
	assert.equal(isType(null, Object), false, "null is not an Object in AS3");
	assert.equal(asType(cat, Animal), cat);
	assert.equal(asType(new Animal(), Cat), null);
});

test("isType and asType check AS3 interfaces, their bases, and subclasses of implementers", () => {
	const Jsonable = defineInterface("Jsonable");
	const SaveableState = defineInterface("SaveableState", Jsonable);
	const Encounter = defineInterface("Encounter");
	class Stat {
		static { implementInterfaces(Stat, SaveableState); }
	}
	class BuffStat extends Stat {}
	assert.equal(isType(new Stat(), SaveableState), true);
	assert.equal(isType(new Stat(), Jsonable), true, "implementing an interface implements its bases");
	assert.equal(isType(new BuffStat(), Jsonable), true, "subclasses inherit what their base implements");
	assert.equal(isType(new Stat(), Encounter), false);
	assert.equal(isType({}, Jsonable), false);
	assert.equal(isType(() => {}, Encounter), false);
	assert.equal(isType(3, Jsonable), false);
	assert.equal(isType(null, Jsonable), false);
	const stat = new BuffStat();
	assert.equal(asType(stat, Jsonable), stat);
	assert.equal(asType(stat, Encounter), null);
});

test("getQualifiedClassName gives AS3 names, already while the class's static initializers run", () => {
	// Like upstream's Enum: the constructor asks for the class name while the enum's static constants are created.
	class Enum {
		readonly typeName = getQualifiedClassName(this);
	}
	class CockTypes extends Enum {
		static { registerClass(CockTypes, "classes::CockTypes"); }
		static readonly HUMAN = new CockTypes();
	}
	class Unregistered extends CockTypes {}
	assert.equal(CockTypes.HUMAN.typeName, "classes::CockTypes");
	assert.equal(getQualifiedClassName(CockTypes), "classes::CockTypes");
	assert.equal(getQualifiedClassName(new Unregistered()), "Unregistered", "a subclass doesn't take its base's name");
	const builtins: [unknown, string][] = [
		[null, "null"], [undefined, "void"], [3, "int"], [2.5, "Number"], ["s", "String"], [true, "Boolean"], [[], "Array"],
		[{}, "Object"], [Object.create(null), "Object"], [new Map(), "flash.utils::Dictionary"], [int, "int"], [String, "String"],
	];
	for (const [value, name] of builtins) assert.equal(getQualifiedClassName(value), name, String(name));
});

test("getDefinitionByName finds a registered class by either form of its name, and throws for others as AS3 does", () => {
	class CelessScene {
		static { registerClass(CelessScene, "classes.Scenes.NPCs::CelessScene"); }
	}
	// Saves store the name getQualifiedClassName gives; Flash code writes the dotted form.
	assert.equal(getDefinitionByName(getQualifiedClassName(new CelessScene())), CelessScene);
	assert.equal(getDefinitionByName("classes.Scenes.NPCs.CelessScene"), CelessScene);
	assert.equal(getDefinitionByName("flash.utils.Dictionary"), Map);
	assert.throws(() => getDefinitionByName("classes.Scenes.NPCs::Nobody"), ReferenceError);
});

test("eachValue visits what AS3 for each visits", () => {
	assert.deepEqual([...eachValue([1, 2])], [1, 2]);
	assert.deepEqual([...eachValue({ a: 1, b: 2 })], [1, 2]);
	assert.deepEqual([...eachValue(new Map([["k", 3]]))], [3]);
	assert.deepEqual([...eachValue(null)], [], "for each over null runs zero times");
});

test("statics marked lazy run all at once, in order, on the class's first use", () => {
	const ran: string[] = [];
	class Lib {
		static plain = 1;
		static first: string = lazy(() => (ran.push("first"), "a"));
		static second: string = lazy(() => (ran.push("second"), Lib.first + "b"));
		static { initOnFirstUse(Lib); }
	}
	assert.deepEqual(ran, [], "nothing runs at load time");
	assert.equal(Lib.plain, 1);
	assert.deepEqual(ran, [], "constants don't trigger initialization");
	assert.equal(Lib.second, "ab");
	assert.deepEqual(ran, ["first", "second"], "both ran, in declaration order, on the first read");
	Lib.first = "z";
	assert.equal(Lib.first, "z", "later writes are plain writes");
	assert.deepEqual(ran, ["first", "second"], "and nothing runs twice");
});

test("writing a lazy static first still runs the initializers before the write", () => {
	class Lib {
		static count: number = lazy(() => 5);
		static { initOnFirstUse(Lib); }
	}
	Lib.count = 9;
	assert.equal(Lib.count, 9);
});
