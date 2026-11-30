// What the converter writes for each AS3 rule it handles. The AS3 here is written for these tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { stripTypeScriptTypes } from "node:module";
import { Corpus } from "../corpus.ts";
import { convertFile, type Converted } from "../emit.ts";

const BASE = `package classes {
	public class Base {
		protected static function say(text:String):void {}
		protected function get hp():int { return 7; }
		protected var count:int;
		public static function rand(max:int):int { return 0; }
		protected function later(fn:Function):void {}
	}
}`;

const THING = `package classes {
	public class Thing {
		public var weight:Number = 1.5;
	}
}`;

const ROOM = `package classes.scenes {
	import classes.*;

	public class Room extends Base {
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
	}
}`;

function convert(): Converted {
	const corpus = new Corpus([["classes/Base.as", BASE], ["classes/Thing.as", THING], ["classes/scenes/Room.as", ROOM]]);
	return convertFile(corpus, corpus.files.get("classes/scenes/Room.as")!);
}

const room = convert();

function has(snippet: string): void {
	assert.ok(room.code.includes(snippet), `expected the output to contain:\n  ${snippet}\n--- output ---\n${room.code}`);
}

test("the output is valid TypeScript with only erasable syntax", () => {
	assert.doesNotThrow(() => stripTypeScriptTypes(room.code));
	assert.equal(room.path, "classes/scenes/Room.ts");
});

test("imports are generated from the names the file uses, values and types apart", () => {
	has(`import { asType, eachValue, isType, trace } from "../../as3/builtins.ts";`);
	has(`import { int } from "../../as3/coerce.ts";`);
	has(`import { Base } from "../Base.ts";`);
	has(`import { Thing } from "../Thing.ts";`);
	assert.ok(!room.code.includes("import classes"), "AS3 imports are removed");
	assert.ok(!room.code.includes("package"), "the package wrapper is removed");
});

test("declarations take TypeScript's form", () => {
	has("export class Room extends Base {");
	has("private static visits:int = 0;");
	has("thing:Thing = new Thing();");
	has("constructor() { super();");
	has("enter(times:int, ...rest:any[]):void {");
	has("set size(v:int) {}");
});

test("members get this. and the class's own statics get its name", () => {
	has(`this.say("hi");`);
	has("Room.visits++;");
	has("this.rand(3);");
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
