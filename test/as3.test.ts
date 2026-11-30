// AS3 behaviours that JavaScript doesn't have, and the helpers that restore them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { int, uint } from "../src/as3/coerce.ts";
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
