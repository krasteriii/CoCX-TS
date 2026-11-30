// What the converter writes for each AS3 rule it handles. The AS3 here is written for these tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { stripTypeScriptTypes } from "node:module";
import { Corpus } from "../corpus.ts";
import { convertFile, type Converted } from "../emit.ts";

// Named BaseContent, the class whose statics also get instance versions.
const BASE = `package classes {
	import classes.internals.Utils;

	public class BaseContent extends Utils {
		protected static function say(text:String):void {}
		protected static function get hour():int { return 7; }
		protected static function log(text:String):void {}
		public static const LIMIT:int = 3;
		private static function secret():void {}
		protected function get hp():int { return 7; }
		protected var count:int;
		protected function later(fn:Function):void {}
	}
}`;

const UTILS = `package classes.internals {
	public class Utils {
		public static function rand(max:int):int { return 0; }
	}
}`;

const THING = `package classes {
	public class Thing {
		public var weight:Number = 1.5;
	}
}`;

const ROOM = `package classes.scenes {
	import classes.*;

	public class Room extends BaseContent {
		private static var visits:int;
		public var thing:Thing = new Thing();

		public function Room() {
		}

		public function enter(times:int, ...rest):void {
			say("hi");
			var half:int = hp / 2;
			var total:int;
			visits++;
			count = times * 2;
			count /= 3;
			rand(3);
			for each (var t:Thing in rest) trace(t);
			if (thing is Thing) (thing as Thing).weight = 2;
			later(function():void { say("x"); });
			mystery();
		}

		public function helpers():void {
			later(pick);
			function pick():void { say("p"); count = 1; }
		}

		public function loop():void {
			for (var i:int = 0; i < 3; i++) { var n:int; n++; }
		}

		public function odds():void {
			var let:int = 010;
			trace(let);
			var a:Vector.<int> = new Vector.<int>(3);
			var b:Vector.<String> = new Vector.<String>();
			try { trace(a); } catch (e:Error) { trace(e); }
			var pick:Function = thing.weight > 1 || function():void {};
		}

		public function set size(v:int):void {}

		public function statics():void {
			var h:int = hour + LIMIT;
		}

		public static function shout():void {
			say("loud");
		}

		protected function log(text:String):void {}
	}
}`;

function convert(path: string): Converted {
	const corpus = new Corpus([
		["classes/BaseContent.as", BASE], ["classes/internals/Utils.as", UTILS], ["classes/Thing.as", THING], ["classes/scenes/Room.as", ROOM],
	]);
	return convertFile(corpus, corpus.files.get(path)!);
}

const room = convert("classes/scenes/Room.as");
const base = convert("classes/BaseContent.as");

function has(snippet: string, out: Converted = room): void {
	assert.ok(out.code.includes(snippet), `expected the output to contain:\n  ${snippet}\n--- output ---\n${out.code}`);
}

test("the output is valid TypeScript with only erasable syntax", () => {
	assert.doesNotThrow(() => stripTypeScriptTypes(room.code));
	assert.equal(room.path, "classes/scenes/Room.ts");
});

test("imports are generated from the names the file uses, values and types apart", () => {
	has(`import { asType, eachValue, isType, trace } from "../../as3/builtins.ts";`);
	has(`import { int } from "../../as3/coerce.ts";`);
	// Game classes all come through all.ts, whose order is the load order (see loadorder.test.ts).
	has(`import { BaseContent, Thing, Utils } from "../../all.ts";`);
	assert.ok(!room.code.includes("import classes"), "AS3 imports are removed");
	assert.ok(!room.code.includes("package"), "the package wrapper is removed");
});

test("declarations take TypeScript's form", () => {
	has("export class Room extends BaseContent {");
	has("private static visits:int = 0;");
	has("thing:Thing = new Thing();");
	has("constructor() { super();");
	has("enter(times:int, ...rest:any[]):void {");
	has("set size(v:int) {}");
});

test("members get this. and statics get their class's name", () => {
	has(`this.say("hi");`);
	has("Room.visits++;");
	has("Utils.rand(3);");
});

test("BaseContent's statics get instance versions that forward to them", () => {
	has("protected say(...args: Parameters<typeof BaseContent.say>) { return BaseContent.say(...args); }", base);
	has("protected get hour() { return BaseContent.hour; }", base);
	has("protected static say(text:string):void {}", base);
	assert.ok(!base.code.includes("secret(...args"), "private statics can't be reached from subclasses, so they get none");
	assert.ok(!base.code.includes("get LIMIT"), "static fields stay static only");
	assert.doesNotThrow(() => stripTypeScriptTypes(base.code));
});

test("subclasses reach those instance versions through this, except from static code", () => {
	has("var h:int = this.hour + BaseContent.LIMIT;");
	has(`BaseContent.say("loud");`);
	has("protected override log(text:string):void {}");
});

test("values stored into int slots are coerced the way AS3 does it", () => {
	has("var half:int = int(this.hp / 2);");
	has("this.count = times * 2;");
	has("this.count = int(this.count / 3);");
});

test("variables start at their AS3 default, once per call even inside a loop", () => {
	has("var total:int = 0;");
	has("loop():void { var n:int = 0;");
	has("{ var n:int; n++; }");
});

test("is, as and for each use the runtime helpers", () => {
	has("for (var t of eachValue<Thing>(rest)) trace(t);");
	has("if (isType(this.thing, Thing)) (asType(this.thing, Thing)).weight = 2;");
});

test("interfaces get a runtime value and implementing classes register theirs, so is and as can check them", () => {
	const sources: [string, string][] = [
		["classes/internals/Jsonable.as", `package classes.internals {
	public interface Jsonable {
		function saveToObject():Object;
	}
}`],
		["classes/internals/SaveableState.as", `package classes.internals {
	public interface SaveableState extends Jsonable {
		function resetState():void;
	}
}`],
		["classes/Stat.as", `package classes {
	import classes.internals.Jsonable;
	import classes.internals.SaveableState;

	public class Stat implements SaveableState {
		public function saveToObject():Object { return {}; }
		public function resetState():void {}
		public static function saveable(o:*):Jsonable { return o is Jsonable ? o as Jsonable : null; }
	}
}`],
	];
	const corpus = new Corpus(sources);
	const [jsonable, saveable, stat] = sources.map(([path]) => convertFile(corpus, corpus.files.get(path)!));
	has(`export const Jsonable = defineInterface("Jsonable");`, jsonable);
	has("export interface SaveableState extends Jsonable {", saveable);
	has(`export const SaveableState = defineInterface("SaveableState", Jsonable);`, saveable);
	has(`import { Jsonable } from "../../all.ts";`, saveable);
	has("export class Stat implements SaveableState {", stat);
	has("static { implementInterfaces(Stat, SaveableState); }", stat);
	has("return isType(o, Jsonable) ? asType(o, Jsonable) : null;", stat);
	has(`import { Jsonable, SaveableState } from "../all.ts";`, stat);
	for (const out of [jsonable, saveable, stat]) {
		assert.deepEqual(out.diagnostics, [], out.path);
		assert.doesNotThrow(() => stripTypeScriptTypes(out.code), out.path);
	}
});

test("definitions under CONFIG:: are always defined, and the code that uses them checks the flag at runtime", () => {
	const sources: [string, string][] = [["classes/Saver.as", `package classes {
	CONFIG::AIR
	{
		import flash.filesystem.File;
	}

	public class Saver {
		CONFIG::AIR {
		public var slot:int;
		public var ready:Boolean = open();
		}

		CONFIG::AIR
		public function open():Boolean { return true; }

		public function save():void {
			CONFIG::AIR { open(); }
		}
	}
}`]];
	const corpus = new Corpus(sources);
	const saver = convertFile(corpus, corpus.files.get("classes/Saver.as")!);
	has("/* CONFIG::AIR\n\t{ */\n\t/* } */", saver);
	has("/* CONFIG::AIR { */\n\t\tslot:int = 0;", saver);
	has("ready:boolean = this.open();\n\t\t/* } */", saver);
	has("/* CONFIG::AIR */\n\t\topen():boolean", saver);
	has("if (CONFIG.AIR) { this.open(); }", saver);
	// AS3 wouldn't build the field with the flag off; here its initializer runs anyway.
	assert.deepEqual(saver.diagnostics.map((d) => `${d.line}: ${d.message}`), ["10: Runs even when CONFIG::AIR is off"]);
	assert.doesNotThrow(() => stripTypeScriptTypes(saver.code));
});

test("closures keep the instance: function expressions become arrows, nested functions use self", () => {
	has(`this.later(():void => { this.say("x"); });`);
	has("helpers():void { const self = this;");
	has(`function pick():void { self.say("p"); self.count = 1; }`);
	has("this.thing.weight > 1 || (():void => {});");
});

test("smaller AS3 differences", () => {
	has("var let_:int = 10;");
	has("trace(let_);");
	has("var a:int[] = new Array(3).fill(0);");
	has("var b:string[] = [];");
	has("catch (e) { trace(e); }");
});

test("names it can't resolve are reported with their position", () => {
	assert.deepEqual(room.diagnostics.map((d) => d.message), ['Unknown name "mystery"']);
	assert.equal(room.diagnostics[0].line, 22);
});
