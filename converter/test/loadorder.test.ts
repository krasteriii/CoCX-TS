// Converted code has to load: base classes before subclasses, static initializers after what
// they use, and statics that need the running game only once it exists. These tests convert a
// small AS3 program with upstream's shapes, write it to a temp folder, and run it in Node.
// The AS3 is written for these tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { Corpus } from "../corpus.ts";
import { convertFile, LOAD_ORDER_MODULE, loadOrderModule } from "../emit.ts";

const SOURCES: Record<string, string> = {
	// The game object: its instance exists only once the game has started.
	"classes/CoC.as": `package classes {
		public class CoC {
			private static var _instance:CoC;
			public static function get instance():CoC { return _instance; }
			public var saves:Object = { slot: 1 };
			public var flags:Array = [0, 0, 3];
			public function CoC() { _instance = this; }
		}
	}`,
	"classes/internals/Utils.as": `package classes.internals {
		public class Utils {
			public static function rand(max:int):int { return 0; }
		}
	}`,
	// BaseContent → SceneLib → Camp → BaseContent: upstream's import cycle.
	"classes/BaseContent.as": `package classes {
		import classes.Scenes.Camp;
		import classes.Scenes.SceneLib;
		import classes.internals.Utils;
		public class BaseContent extends Utils {
			protected function get camp():Camp { return SceneLib.camp; }
		}
	}`,
	"classes/Scenes/SceneLib.as": `package classes.Scenes {
		import classes.CoC;
		public class SceneLib {
			public static var camp:Camp = new Camp();
			public static var inventory:Inventory = new Inventory(CoC.instance.saves);
		}
	}`,
	"classes/Scenes/Camp.as": `package classes.Scenes {
		import classes.BaseContent;
		public class Camp extends BaseContent {
			public function name():String { return "camp"; }
		}
	}`,
	"classes/Scenes/Inventory.as": `package classes.Scenes {
		public class Inventory {
			public static var made:int = 0;
			public var saves:Object;
			public function Inventory(saves:Object) { this.saves = saves; made++; }
		}
	}`,
	"classes/Scenes/Places/Bazaar.as": `package classes.Scenes.Places {
		import classes.BaseContent;
		public class Bazaar extends BaseContent {
			public function where():String { return camp.name(); }
		}
	}`,
	// A library that registers into another class while loading. Alphabetically PerkLib comes first.
	"classes/PerkType.as": `package classes {
		public class PerkType {
			public static var LIBRARY:Object = {};
			public var id:String;
			public function PerkType(id:String) {
				if (LIBRARY[id]) CoC_Settings.error("Duplicate perk id " + id);
				this.id = id;
				LIBRARY[id] = this;
			}
		}
	}`,
	"classes/PerkLib.as": `package classes {
		public class PerkLib {
			public static const AGILITY:PerkType = new PerkType("agility");
			public static const SPEED:PerkType = new PerkType("speed");
			public static const SPEED_AGAIN:PerkType = new PerkType("speed");
		}
	}`,
	// Reads the game only once there is one, so it's safe while loading.
	"classes/CoC_Settings.as": `package classes {
		public class CoC_Settings {
			public static var errors:Array = [];
			public static function error(description:String):void {
				errors.push(description);
				if (CoC.instance && CoC.instance.saves) CoC.instance.saves.lastError = description;
			}
		}
	}`,
	// A static that reads the game through the constructor it calls, and one that reads that static.
	"classes/PregnancyStore.as": `package classes {
		public class PregnancyStore {
			private var _flag:int;
			public var type:int;
			public function PregnancyStore(flag:int) { _flag = flag; update(); }
			public function update():void { type = CoC.instance.flags[_flag]; }
		}
	}`,
	"classes/Scenes/Farm.as": `package classes.Scenes {
		import classes.PregnancyStore;
		public class Farm {
			public static var pregnancy:PregnancyStore = new PregnancyStore(2);
		}
	}`,
	"classes/Scenes/FarmCorruption.as": `package classes.Scenes {
		public class FarmCorruption {
			public static const PREGNANT_AT_START:Boolean = Farm.pregnancy.type > 0;
		}
	}`,
	// An enum filled by a static statement, as in upstream's body parts.
	"classes/EnumValue.as": `package classes {
		public class EnumValue {
			public static function add(list:Array, index:int, id:String):void { list[index] = id; }
		}
	}`,
	"classes/BodyParts/Face.as": `package classes.BodyParts {
		import classes.EnumValue;
		public class Face {
			public static var Types:Array = [];
			public static const HUMAN:int = 0;
			EnumValue.add(Types, HUMAN, "HUMAN");
		}
	}`,
	// A class registering an interface that extends another. Alphabetically Ability comes first.
	"classes/internals/Jsonable.as": `package classes.internals {
		public interface Jsonable {
			function saveToObject():Object;
		}
	}`,
	"classes/internals/SaveableState.as": `package classes.internals {
		public interface SaveableState extends Jsonable {}
	}`,
	"classes/Ability.as": `package classes {
		import classes.internals.Jsonable;
		import classes.internals.SaveableState;
		public class Ability implements SaveableState {
			public function saveToObject():Object { return {}; }
			public static function saveable(o:*):Boolean { return o is Jsonable; }
		}
	}`,
};

/** Convert SOURCES into a new temp folder next to a copy of the runtime helpers. */
function writeConverted(): string {
	const corpus = new Corpus(Object.entries(SOURCES));
	const dir = mkdtempSync(join(tmpdir(), "cocx-load-order-"));
	cpSync(new URL("../../src/as3", import.meta.url), join(dir, "as3"), { recursive: true });
	for (const file of corpus.files.values()) {
		const out = convertFile(corpus, file);
		assert.deepEqual(out.diagnostics, [], `${file.path} converts fully`);
		mkdirSync(dirname(join(dir, out.path)), { recursive: true });
		writeFileSync(join(dir, out.path), out.code);
	}
	writeFileSync(join(dir, LOAD_ORDER_MODULE), loadOrderModule(corpus, corpus.files.values()));
	return dir;
}

const load = (dir: string, path: string) => import(pathToFileURL(join(dir, path)).href);

test("loaded through all.ts, the program runs: bases first, initializers after what they use", async () => {
	const dir = writeConverted();
	try {
		const corpus = new Corpus(Object.entries(SOURCES));
		const order = loadOrderModule(corpus, corpus.files.values());
		assert.ok(order.indexOf("PerkType.ts") < order.indexOf("PerkLib.ts"), "PerkType loads before the library that registers into it");
		assert.ok(order.indexOf("SaveableState.ts") < order.indexOf("Ability.ts"), "interfaces load before the classes that implement them");
		const game = await load(dir, LOAD_ORDER_MODULE);
		assert.equal(game.Ability.saveable(new game.Ability()), true, "is checks an interface through its sub-interface");
		assert.equal(game.Ability.saveable(new game.EnumValue()), false);
		assert.equal(game.PerkType.LIBRARY.agility, game.PerkLib.AGILITY);
		assert.equal(game.Face.Types[game.Face.HUMAN], "HUMAN", "static statements run while loading");
		assert.equal(game.Inventory.made, 0, "SceneLib's statics wait for first use, as in AS3: there's no game yet");
		assert.deepEqual(game.CoC_Settings.errors, ["Duplicate perk id speed"], "a read of the game behind a null check runs while loading");
		new game.CoC();
		assert.equal(game.SceneLib.inventory.saves.slot, 1, "on first use, after the game started, they run");
		assert.equal(game.Inventory.made, 1);
		assert.equal(new game.Bazaar().where(), "camp", "a scene reaches another through SceneLib");
		assert.equal(game.Farm.pregnancy.type, 3, "a static reading the game through a constructor's call waits too");
		assert.equal(game.FarmCorruption.PREGNANT_AT_START, true, "and so does one reading that static");
	}
	finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("a class waits for first use when anything its statics run reads the game, unless a null check of CoC.instance guards the read", () => {
	const corpus = new Corpus(Object.entries(SOURCES));
	const waiting = [...corpus.defs.values()].filter((d) => d.kind === "class" && corpus.initializesOnFirstUse(d)).map((d) => d.fqn);
	assert.deepEqual(waiting.sort(), ["classes.Scenes.Farm", "classes.Scenes.FarmCorruption", "classes.Scenes.SceneLib"]);
});

test("the entry point has to load all.ts first: entering through a base class's own file fails", async () => {
	const dir = writeConverted();
	try {
		// BaseContent.ts imports all.ts, which then loads Camp while BaseContent is still waiting on its imports.
		await assert.rejects(load(dir, "classes/BaseContent.ts"), /Cannot access 'BaseContent' before initialization/);
	}
	finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
