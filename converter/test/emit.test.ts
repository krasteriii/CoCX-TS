// What the converter writes for each AS3 rule it handles. The AS3 here is written for these tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { stripTypeScriptTypes } from "node:module";
import { Corpus } from "../corpus.ts";
import { convertFile, embeddedFilesModule, type Converted } from "../emit.ts";
import { XML } from "../../src/as3/xml.ts";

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
	has(`import { asType, eachValue, isType, registerClass, trace } from "../../as3/builtins.ts";`);
	has(`import { int } from "../../as3/coerce.ts";`);
	// Game classes all come through all.ts, whose order is the load order (see loadorder.test.ts).
	has(`import { BaseContent, Thing, Utils } from "../../all.ts";`);
	assert.ok(!room.code.includes("import classes"), "AS3 imports are removed");
	assert.ok(!room.code.includes("package"), "the package wrapper is removed");
});

test("declarations take TypeScript's form", () => {
	has("export class Room extends BaseContent {");
	has("private static visits:int = 0;");
	// A subclass's field gets its value before the base class's constructor runs; see the construction order test.
	has("declare thing:Thing;\n\t\toverride [FIELDS]() {\n\t\t\tthis.thing = new Thing();\n\t\t}");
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

test("classes register their AS3 name first in the body, for getQualifiedClassName and getDefinitionByName", () => {
	const sources: [string, string][] = [
		["classes/Npc.as", `package classes {
	import flash.utils.*;

	public class Npc implements Talker {
		public static const ME:Npc = new Npc();
		public function save():Object { return { myClass: getQualifiedClassName(this) }; }
		public static function load(name:String):Class { return getDefinitionByName(name) as Class; }
	}
}
class Helper {}`],
		["classes/Talker.as", `package classes {
	public interface Talker {}
}`],
		["Top.as", `package {
	public class Top {}
}`],
	];
	const corpus = new Corpus(sources);
	const [npc, talker, top] = sources.map(([path]) => convertFile(corpus, corpus.files.get(path)!));
	has(`export class Npc implements Talker { static { registerClass(Npc, "classes::Npc"); }`, npc);
	has("return { myClass: getQualifiedClassName(this) };", npc);
	has("return asType(getDefinitionByName(name), Function);", npc);
	has(`import { asType, bindMethods, getDefinitionByName, getQualifiedClassName, implementInterfaces, registerClass } from "../as3/builtins.ts";`, npc);
	has("class Helper {}", npc);
	has(`export class Top { static { registerClass(Top, "Top"); }}`, top);
	assert.ok(!talker.code.includes("registerClass"), "interfaces aren't classes");
	for (const out of [npc, talker, top]) {
		assert.deepEqual(out.diagnostics, [], out.path);
		assert.doesNotThrow(() => stripTypeScriptTypes(out.code), out.path);
	}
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

test("definitions under CONFIG:: always exist, and the statements that use them check the flag at runtime", () => {
	// The shape of upstream's Saves.as: imports, a field and a method that only the AIR build compiles.
	const sources: [string, string][] = [["classes/Store.as", `package classes {
	CONFIG::AIR
	{
		import flash.filesystem.File;
	}

	public class Store {
		CONFIG::AIR {
		public var airFile:File;
		}
		CONFIG::debug public function dump():void { trace(slots); }
		public var slots:int;

		public function load():void {
			CONFIG::AIR
			{
				loadAIR();
			}
		}

		CONFIG::AIR
		{
		public function loadAIR():void { airFile.load(); }
		}
	}
}`], ["classes/Odd.as", `package classes {
	public class Odd {
		CONFIG::debug { public var checks:int = 3; }
		CONFIG::AIR public static var dir:String = "saves";
		CONFIG::AIR public function save():void {}
		CONFIG::STANDALONE public function save():void {}
	}
}`]];
	const corpus = new Corpus(sources);
	const [store, odd] = sources.map(([path]) => convertFile(corpus, corpus.files.get(path)!));
	assert.ok(!store.code.includes("import flash") && !store.code.includes("CONFIG::AIR\n"), store.code);
	has("/* CONFIG::AIR { */\n\t\tairFile:File = null;\n\t\t/* } */", store);
	has("/* CONFIG::debug */ dump():void { trace(this.slots); }", store);
	has("if (CONFIG.AIR)", store);
	has("this.loadAIR();", store);
	has("loadAIR():void { this.airFile.load(); }", store);
	assert.doesNotThrow(() => stripTypeScriptTypes(store.code));
	// AIR's File is one of the Flash classes the converter knows, from converter/platform/.
	assert.deepEqual(store.diagnostics.map((d) => d.message), []);
	// AS3 would never run these initializers with the flag off; kept unconditionally, they would. Nor would it
	// compile two definitions of one name, which here would both be kept.
	assert.deepEqual(odd.diagnostics.map((d) => [d.line, d.message]), [
		[3, "Code that runs only under CONFIG::debug is not converted yet"],
		[4, "Code that runs only under CONFIG::AIR is not converted yet"],
		[6, '"save" defined under both CONFIG::AIR and CONFIG::STANDALONE is not converted yet'],
	]);
});

test("a Vector that may be fixed-length is reported, since an array can't be", () => {
	const corpus = new Corpus([["classes/Grid.as", `package classes {
	public class Grid {
		public function make(n:int, locked:Boolean):void {
			var a:Vector.<int> = new Vector.<int>(n, false);
			var b:Vector.<int> = new Vector.<int>(n, true);
			var c:Vector.<int> = new Vector.<int>(n, locked);
		}
	}
}`]]);
	const grid = convertFile(corpus, corpus.files.get("classes/Grid.as")!);
	assert.ok(grid.code.includes("var a:int[] = new Array(n).fill(0);"), grid.code);
	assert.deepEqual(grid.diagnostics.map((d) => [d.line, d.message]), [
		[5, "A fixed-length Vector is not converted yet"],
		[6, "A fixed-length Vector is not converted yet"],
	]);
});

test("several catch clauses become one that runs the first matching clause and rethrows when none matches", async () => {
	// The shape of Saves.onDataLoaded in upstream.
	const sources: [string, string][] = [["classes/Loader.as", `package classes {
	public class Loader {
		public static var finished:int;

		public static function load(thrown:*):String {
			try {
				throw thrown;
			}
			catch (rangeError:RangeError)
			{
				return "range: " + rangeError.message;
			}
			catch (error:Error)
			{
				return "error: " + error.message;
			}
			finally { finished++; }
			return "none";
		}
	}
}`]];
	const corpus = new Corpus(sources);
	const loader = convertFile(corpus, corpus.files.get("classes/Loader.as")!);
	assert.deepEqual(loader.diagnostics, []);
	has("catch (rangeError) { if (isType(rangeError, RangeError)) {", loader);
	has("else if (isType(rangeError, Error)) { let error = rangeError;", loader);
	has("} else throw rangeError; }\n\t\t\tfinally { Loader.finished++; }", loader);
	// Run it, with the runtime helpers imported from src/as3.
	const js = stripTypeScriptTypes(loader.code).replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { Loader } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
	assert.equal(Loader.load(new RangeError("short")), "range: short");
	assert.equal(Loader.load(new Error("bad")), "error: bad");
	assert.throws(() => Loader.load("not an Error"), (e) => e === "not an Error");
	assert.equal(Loader.finished, 3);
});

test("one catch clause typed narrower than Error lets other errors through, and ArgumentError is AS3's", async () => {
	// The shapes of Block.getElementIndex, which catches the ArgumentError Flash's display list throws, and MainView.setMenuButton.
	const sources: [string, string][] = [["classes/Menu.as", `package classes {
	public class Menu {
		public static function setMenuButton(name:String):void {
			throw new ArgumentError("Invalid menu button name: " + name);
		}

		public static function indexOf(thrown:*):int {
			var i:int = -1;
			try {
				throw thrown;
			} catch (e:ArgumentError) {}
			return i;
		}
	}
}`]];
	const corpus = new Corpus(sources);
	const menu = convertFile(corpus, corpus.files.get("classes/Menu.as")!);
	assert.deepEqual(menu.diagnostics, []);
	has("} catch (e) { if (isType(e, ArgumentError)) {} else throw e; }", menu);
	const js = stripTypeScriptTypes(menu.code).replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { Menu } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
	assert.throws(() => Menu.setMenuButton("x"), { name: "ArgumentError", message: "Invalid menu button name: x" });
	const { ArgumentError } = await import("../../src/as3/builtins.ts");
	assert.equal(Menu.indexOf(new ArgumentError("not a child")), -1);
	assert.throws(() => Menu.indexOf(new TypeError("null")), TypeError, "AS3 catches only the clause's type");
});

test("[Embed] fields become classes that name the file by its path in the upstream checkout", async () => {
	// The shapes of upstream's SpriteDb.as and CoCLoader.as, which sits at classes/classes/display/ in the checkout.
	const sources: [string, string][] = [["classes/display/Assets.as", `package classes.display {
	public class Assets {
		[Embed(source="../../../res/sprites/aiko.png")]
		public static const aiko:Class;
		[Embed(source = '../../../content/coc.xml', mimeType="application/octet-stream")]
		public static var text:Class;
		[Embed(source="/res/rooted.png")]
		public static var rooted:Class;
	}
}`]];
	const corpus = new Corpus(sources);
	const assets = convertFile(corpus, corpus.files.get("classes/display/Assets.as")!);
	has(`static readonly aiko:any = embed("res/sprites/aiko.png");`, assets);
	has(`static text:any = embed("content/coc.xml", { mimeType: "application/octet-stream" });`, assets);
	// Upstream has no source rooted at "/", so that form stays reported.
	assert.deepEqual(assets.diagnostics.map((d) => [d.line, d.message]), [[7, "[Embed] assets are not converted yet"]]);
	const js = stripTypeScriptTypes(assets.code).replaceAll(`"../../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { Assets } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
	assert.equal(Assets.aiko.source, "res/sprites/aiko.png");
	assert.deepEqual(Assets.text.attributes, { mimeType: "application/octet-stream" });
	assert.notEqual(Assets.aiko, Assets.text, "each asset is a class of its own, as in AS3");
	assert.ok(new Assets.aiko() instanceof Assets.aiko, "and can be instantiated, as CoCLoader does while loading");
});

test("embedded.ts lists the files static [Embed] fields name, for a page to read before the classes load", async () => {
	const corpus = new Corpus([["classes/display/Assets.as", `package classes.display {
	public class Assets {
		[Embed(source="../../../res/sprites/aiko.png")]
		public static const aiko:Class;
		[Embed(source="../../../res/sprites/aiko.png")]
		public static const aikoAgain:Class;
		[Embed(source="../../../content/coc.xml", mimeType="application/octet-stream")]
		public static var text:Class;
		[Embed(source="../../../res/ui/font.ttf", fontName="Ronda", mimeType="application/x-font")]
		protected var ronda:Class;
	}
}`]]);
	const code = embeddedFilesModule(corpus, corpus.files.values());
	const { EMBEDDED_FILES } = await import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(code))}`);
	// An instance field's asset is created only with its instance, after the files are read, as bit101's Component.Ronda is.
	assert.deepEqual(EMBEDDED_FILES, [["content/coc.xml", { mimeType: "application/octet-stream" }], ["res/sprites/aiko.png", {}]]);
});

test("a Dictionary becomes a Map, which looks keys up by identity as AS3 does", async () => {
	// The shapes of upstream's ItemType.as (string ids), ExplorationEngine.as and AlchemyExtraction.as (object keys),
	// and PerkManager.count(), which reads the entry named "length".
	const sources: [string, string][] = [["classes/internals/Utils.as", `package classes.internals {
	public class Utils {
		public static function objectEntries(o:Object, reflect:Boolean = false):Array { return []; }
	}
}`], ["classes/Library.as", `package classes {
	import classes.internals.Utils;
	import flash.utils.Dictionary;

	public class Library {
		private static var BY_ID:Dictionary = new Dictionary();
		public var seen:Dictionary = new Dictionary(true);

		public static function register(id:String, item:Object):void {
			if (id in BY_ID) trace("duplicate " + id);
			BY_ID[id] = item;
		}

		public static function lookup(id:String):Object {
			return BY_ID[id] || null;
		}

		public static function library():Dictionary {
			return BY_ID;
		}

		public function visit(o:Object):int {
			if (!(o in seen)) seen[o] = 0;
			seen[o]++;
			seen[o] += 10;
			return seen[o];
		}

		public function forget(o:Object):void {
			delete seen[o];
		}

		public function ids():Array {
			var r:Array = [];
			for (var id:String in library()) r.push(id);
			return r;
		}

		public function items():Array {
			var r:Array = [];
			for each (var item:Object in BY_ID) r.push(item);
			return r;
		}

		public function later():void {
			setTimeout(trace, 0, "later");
		}

		public function entries():Array {
			return Utils.objectEntries(seen);
		}

		public function named(d:Dictionary):int {
			d.size = 2;
			d.size += 1;
			delete d.gone;
			return d.length;
		}

		public function unconverted(d:Dictionary):void {
			var copy:Object = d;
			trace(d["x"] = 1);
			d[next()] += 2;
			d.hasOwnProperty("x");
		}

		private function next():String { return "k"; }
	}
}`]];
	const corpus = new Corpus(sources);
	const library = convertFile(corpus, corpus.files.get("classes/Library.as")!);
	has("private static BY_ID:Map<any, any> = new Map();", library);
	has("seen:Map<any, any> = new Map();", library);
	has(`if (Library.BY_ID.has(id)) trace("duplicate " + id);`, library);
	has("Library.BY_ID.set(id, item);", library);
	has("return Library.BY_ID.get(id) || null;", library);
	has("if (!(this.seen.has(o))) this.seen.set(o, 0);", library);
	has("this.seen.set(o, this.seen.get(o) + 1);", library);
	has("this.seen.set(o, this.seen.get(o) + 10);", library);
	has("this.seen.delete(o);", library);
	has("for (var id of Library.library().keys())", library);
	has("for (var item of eachValue<any>(Library.BY_ID))", library);
	has(`setTimeout(trace, 0, "later");`, library);
	has("return [...this.seen.entries()];", library);
	has(`d.set("size", 2);`, library);
	has(`d.set("size", d.get("size") + 1);`, library);
	has(`d.delete("gone");`, library);
	has(`return int(d.get("length"));`, library);
	// What reads it as an object can't be followed, Map.set returns the map rather than the value,
	// and AS3 finds Object's methods on a Dictionary unless an entry has that name.
	assert.deepEqual(library.diagnostics.map((d) => [d.line, d.message]), [
		[61, 'Dictionary stored as "Object" is not converted yet'],
		[62, "A Dictionary write used as a value is not converted yet"],
		[63, "Compound assignment to a Dictionary entry is not converted yet"],
		[64, "Method call on a Dictionary is not converted yet"],
	]);
	assert.doesNotThrow(() => stripTypeScriptTypes(library.code));
	const js = stripTypeScriptTypes(library.code).replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { Library } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
	const sword = { name: "sword" };
	Library.register("sword", sword);
	Library.register("shield", { name: "shield" });
	assert.equal(Library.lookup("sword"), sword);
	assert.equal(Library.lookup("toString"), null, "no inherited entries, as in a Dictionary");
	const lib = new Library();
	assert.deepEqual(lib.ids(), ["sword", "shield"]);
	assert.deepEqual(lib.items().map((i: { name: string }) => i.name), ["sword", "shield"]);
	// Two objects are two keys. An object would have turned both into "[object Object]".
	const a = {};
	const b = {};
	assert.equal(lib.visit(a), 11);
	assert.equal(lib.visit(a), 22);
	assert.equal(lib.visit(b), 11);
	lib.forget(a);
	assert.equal(lib.visit(a), 11);
	assert.deepEqual(lib.entries(), [[b, 11], [a, 11]], "object keys stay objects, as AlchemyExtraction needs");
	// An entry named "size" is not the Map's own size, and AS3 reads the missing entry "length" as int 0.
	const d = new Map([["gone", 1]]);
	assert.equal(lib.named(d), 0);
	assert.deepEqual([...d], [["size", 3]]);
});

test("E4X becomes calls to the XML runtime, with AS3's conversions on storing", async () => {
	// The shapes of upstream's CharView.as, IconLib.as and StoryCompiler.as.
	const sources: [string, string][] = [["coc/view/Model.as", `package coc.view {
	public class Model {
		public var name:String;
		public var size:int;
		public var colors:Object = {};
		public var layers:Array = [];

		public function Model(name:String) {
			this.name = name;
		}

		public static function load(text:String):Model {
			var xml:XML = XML(text);
			var m:Model = new Model(xml.@name);
			m.size = xml.@size || 0;
			for each (var color:XML in xml.palette.color) m.colors[color.@name] = color.text().toString();
			for each (var layer:XML in xml..layer) m.layers.push(String(layer.@name));
			return m;
		}

		public static function first(xml:XML, tag:String):XML {
			return xml[tag][0];
		}

		public static function isFirstText(x:XML):Boolean {
			var texts:XMLList = x.parent().text();
			return x == texts[0];
		}

		public static function required(x:XML):Boolean {
			return x.@required != "false";
		}

		public static function prefix(x:XML):String {
			return x.@prefix || "";
		}

		public static function all(xml:XML):XMLList {
			return xml.*;
		}

		public static function only(list:XMLList):XML {
			return list;
		}
	}
}`], ["coc/view/Unconverted.as", `package coc.view {
	public class Unconverted {
		public static function forms(xml:XML):void {
			trace(xml..@id);
			trace(xml.(@id == 1));
			trace("a" == xml.@a);
			trace(xml.a + xml.b);
			xml.frobnicate();
			xml.@id = 2;
		}
	}
}`]];
	const corpus = new Corpus(sources);
	const model = convertFile(corpus, corpus.files.get("coc/view/Model.as")!);
	has(`import { XML, type XMLList } from "../../as3/xml.ts";`, model);
	has("var xml:XML = XML.from(text);", model);
	has(`var m:Model = new Model(String(xml.attribute("name")));`, model);
	has(`m.size = int(xml.attribute("size") || 0);`, model);
	has(`for (var color of eachValue<XML>(xml.child("palette").child("color"))) m.colors[color.attribute("name")] = color.text().toString();`, model);
	has(`for (var layer of eachValue<XML>(xml.descendants("layer"))) m.layers.push(String(layer.attribute("name")));`, model);
	has("return xml.get(tag).get(0);", model);
	has("return x.equals(texts.get(0));", model);
	has(`return !x.attribute("required").equals("false");`, model);
	has(`return String(x.attribute("prefix") || "");`, model);
	has("return xml.children();", model);
	has("return XML.from(list);", model);
	assert.deepEqual(model.diagnostics, []);
	// Forms upstream doesn't use stay reported.
	const unconverted = convertFile(corpus, corpus.files.get("coc/view/Unconverted.as")!);
	assert.deepEqual(unconverted.diagnostics.map((d) => [d.line, d.message]), [
		[4, "E4X expressions are not converted yet"],
		[5, "E4X expressions are not converted yet"],
		[6, "Comparing with XML on the right is not converted yet"],
		[7, "Adding two XML values, which makes an XMLList in AS3, is not converted yet"],
		[8, 'E4X method "frobnicate" is not converted yet'],
		[9, "Writing to XML is not converted yet"],
	]);

	const js = stripTypeScriptTypes(model.code).replaceAll(`"../../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { Model } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
	const m = Model.load(`<model name="body" size="12"><palette><color name="skin">#fc9</color></palette>
		<layers><group><layer name="arm"/></group><layer name="leg"/></layers></model>`);
	assert.equal(m.name, "body", "stored as a string, as AS3 converts it");
	assert.equal(m.size, 12);
	assert.deepEqual(m.colors, { skin: "#fc9" });
	assert.deepEqual(m.layers, ["arm", "leg"]);
	assert.equal(Model.load("<model/>").size, 0);
	const xml = XML.from("<p>a<b/>a</p>");
	assert.equal(Model.first(xml, "b").localName(), "b");
	assert.ok([...xml.text()].every((t) => Model.isFirstText(t)), "AS3 compares text nodes by their text");
	assert.equal(Model.required(XML.from("<include required='false'/>")), false);
	assert.equal(Model.required(XML.from("<include/>")), true);
	assert.equal(Model.prefix(XML.from("<file prefix='p'/>")), "p");
	assert.equal(Model.prefix(XML.from("<file/>")), "");
	assert.equal(Model.all(xml).length(), 3);
	assert.equal(Model.only(xml.elements()).localName(), "b");
});

test("describeType becomes the runtime helper, also where it's named with its package", async () => {
	// The shapes of upstream's Enum.initEnum, which CockTypesEnum runs while loading, and Utils.keys(o, true).
	const sources: [string, string][] = [["classes/Color.as", `package classes {
	import flash.utils.describeType;

	public class Color {
		public static const RED:Color = new Color();
		public static const BLUE:Color = new Color();
		public var name:String;

		protected static function initEnum(i_type:Class):void {
			var type:XML = flash.utils.describeType(i_type);
			for each (var constant:XML in type.constant) {
				var c:Color = i_type[constant.@name];
				c.name = constant.@name;
			}
		}

		public static function keys(o:Object):Array {
			var r:Array = [];
			var desc:XML = describeType(o);
			for each (var node:XML in desc.*) {
				var tag:String = node.name();
				if (tag === "variable" || tag === "constant" || tag === "method") r.push(node.@name.toString());
			}
			return r;
		}

		{initEnum(Color);}
	}
}`]];
	const corpus = new Corpus(sources);
	const color = convertFile(corpus, corpus.files.get("classes/Color.as")!);
	assert.deepEqual(color.diagnostics, []);
	has("var type:XML = describeType(i_type);", color);
	has(`import { describeType, eachValue, registerClass } from "../as3/builtins.ts";`, color);
	const js = stripTypeScriptTypes(color.code).replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { Color } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
	assert.equal(Color.RED.name, "RED", "named while the class loads, as Enum names its constants");
	assert.equal(Color.BLUE.name, "BLUE");
	assert.deepEqual(Color.keys(Color).sort(), ["BLUE", "RED", "initEnum", "keys"]);
	assert.deepEqual(Color.keys(Color.RED), ["name"]);
});

test("game logic's Flash and Flex classes become runtime helpers, and `extends Object` is dropped", async (t) => {
	// The shapes of upstream's LoggerFactory, TemporaryBuff, Creature.checkVaginaPresent, Utils.formatNumber and CoC.setUpLogging.
	const sources: [string, string][] = [["classes/Stats.as", `package classes {
	import flash.errors.IllegalOperationError;
	import flash.utils.getQualifiedClassName;
	import mx.formatters.NumberFormatter;
	import mx.logging.ILogger;
	import mx.logging.Log;
	import mx.logging.LogEventLevel;
	import mx.logging.targets.TraceTarget;

	public class Stats extends Object {
		private static var LOGGER:ILogger = Log.getLogger(getQualifiedClassName(Stats).replace(/::/g, "."));
		public var hp:Number = 10;

		public function Stats() {
		}

		public static function setUpLogging():void {
			var traceTarget:TraceTarget = new TraceTarget();
			traceTarget.level = LogEventLevel.WARN;
			CONFIG::debug
			{
				traceTarget.level = LogEventLevel.DEBUG;
			}
			traceTarget.includeCategory = true;
			traceTarget.includeLevel = true;
			Log.addTarget(traceTarget);
		}

		public static function formatNumber(value:Number):String {
			var nf:NumberFormatter = new NumberFormatter();
			return nf.format(value);
		}

		public function checkAlive():void {
			if (hp <= 0) {
				LOGGER.warn("dead");
				throw new IllegalOperationError("Creature is dead.");
			}
			LOGGER.debug("alive");
		}

		public function check():String {
			try { checkAlive(); }
			catch (e:IllegalOperationError) { return (e is IllegalOperationError) + " " + e.message; }
			catch (e:Error) { return "other"; }
			return "alive";
		}

		public static function category():String { return LOGGER.category; }
	}
}`]];
	const corpus = new Corpus(sources);
	const stats = convertFile(corpus, corpus.files.get("classes/Stats.as")!);
	assert.deepEqual(stats.diagnostics, []);
	has("export class Stats {", stats);
	has("private static LOGGER:ILogger = Log.getLogger(", stats);
	has("var nf:NumberFormatter = new NumberFormatter();", stats);
	has("var traceTarget:TraceTarget = new TraceTarget();", stats);
	has("if (CONFIG.debug)", stats);
	has(`import { bindMethods, CONFIG, getQualifiedClassName, IllegalOperationError, type ILogger, isType, Log, LogEventLevel, NumberFormatter, registerClass, TraceTarget } from "../as3/builtins.ts";`, stats);
	const js = stripTypeScriptTypes(stats.code).replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { Stats } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
	const lines: string[] = [];
	t.mock.method(console, "log", (text: string) => lines.push(text));
	Stats.setUpLogging();
	const s = new Stats();
	assert.equal(s.hp, 10, "constructs: with `extends Object` kept, the constructor would need a super() call");
	assert.equal(s.check(), "alive");
	s.hp = 0;
	assert.equal(s.check(), "true Creature is dead.", "the IllegalOperationError clause catches it, not the Error one");
	assert.deepEqual(lines, ["[WARN] classes.Stats dead"], "the target set up at WARN traces the warning, not the debug message");
	assert.equal(Stats.formatNumber(1234567.5), "1,234,567.5");
	assert.equal(Stats.category(), "classes.Stats");
});

test("a flash.utils.Proxy subclass extends the runtime helper, with its flash_proxy handlers as plain methods", async () => {
	// The shape of upstream's DefaultDict, the type of the flags table.
	const sources: [string, string][] = [["classes/Table.as", `package classes {
	import flash.utils.Proxy;
	import flash.utils.flash_proxy;

	public dynamic class Table extends Proxy {
		private var _dict:Object;
		private var size:int = 10;

		public function Table(_size:int = 10) {
			size = _size;
			_dict = new Object();
		}

		override flash_proxy function hasProperty(name:*):Boolean { return true; }

		override flash_proxy function getProperty(name:*):* {
			if (name == "length") return size;
			return name in _dict ? _dict[name] : 0;
		}

		override flash_proxy function setProperty(name:*, value:*):void {
			if (value != 0) _dict[name] = value;
			else delete _dict[name];
		}

		override flash_proxy function deleteProperty(name:*):Boolean { return delete _dict[name]; }
	}
}`]];
	const corpus = new Corpus(sources);
	const table = convertFile(corpus, corpus.files.get("classes/Table.as")!);
	assert.deepEqual(table.diagnostics, []);
	has("export class Table extends Proxy", table);
	has("constructor(_size:int = 10) { super();", table);
	has("override getProperty(name:any):any {", table);
	has(`import { bindMethods, Proxy, registerClass } from "../as3/builtins.ts";`, table);
	const js = stripTypeScriptTypes(table.code).replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { Table } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
	const flags = new Table(3500);
	assert.equal(flags[212], 0, "an unset entry reads as 0");
	flags[212]++;
	assert.equal(flags[212], 1);
	assert.equal(flags.length, 3500, "save code counts flags through length, which getProperty answers");
	assert.ok(999 in flags, "hasProperty answers in");
	delete flags[212];
	assert.equal(flags[212], 0);
});

test("IExternalizable and its IDataInput and IDataOutput become types from the runtime helpers", async () => {
	// The shape of upstream's Enum, which every enum class extends.
	const sources: [string, string][] = [["classes/Kind.as", `package classes {
	import flash.utils.*;

	public class Kind implements IExternalizable {
		private var _index:int = -1;

		public function writeExternal(outData:IDataOutput):void {
			outData.writeInt(_index);
		}

		public function readExternal(inData:IDataInput):void {
			_index = inData.readInt();
		}

		public function get Index():int { return _index; }
	}
}`]];
	const corpus = new Corpus(sources);
	const kind = convertFile(corpus, corpus.files.get("classes/Kind.as")!);
	assert.deepEqual(kind.diagnostics, []);
	has("export class Kind implements IExternalizable", kind);
	has("writeExternal(outData:IDataOutput):void", kind);
	has("readExternal(inData:IDataInput):void", kind);
	has(`import { bindMethods, type IDataInput, type IDataOutput, type IExternalizable, registerClass } from "../as3/builtins.ts";`, kind);
	const js = stripTypeScriptTypes(kind.code).replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { Kind } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
	const k = new Kind();
	k.readExternal({ readInt: () => 3 });
	const written: number[] = [];
	k.writeExternal({ writeInt: (v: number) => written.push(v) });
	assert.equal(k.Index, 3);
	assert.deepEqual(written, [3], "a stored enum value is its index alone");
});

test("flash.ui.Keyboard becomes the runtime helper, whose codes describeType lists as constants", async () => {
	// The shapes of upstream's BindingPane.keyName, which labels hotkeys on buttons, and ControlBindings' debug cheat.
	const sources: [string, string][] = [["classes/Keys.as", `package classes {
	import flash.ui.Keyboard;
	import flash.utils.Dictionary;
	import flash.utils.describeType;

	public class Keys {
		private static var _keyDict:Dictionary;

		private static function PopulateKeyboardDict():void {
			var keyDescriptions:XML = describeType(Keyboard);
			var keyNames:XMLList = keyDescriptions..constant.@name;
			_keyDict = new Dictionary();
			for (var i:int = 0; i < keyNames.length(); i++) {
				_keyDict[Keyboard[keyNames[i]]] = humanize(keyNames[i].toString());
			}
			_keyDict[ -1] = "Unbound";
		}

		private static function humanize(name:String):String {
			if (name.indexOf("NUMBER_") == 0) name = name.slice("NUMBER_".length);
			return name;
		}
		PopulateKeyboardDict();
		public static function keyName(keyCode:int, defaultName:String):String {
			return _keyDict[keyCode] || defaultName;
		}

		public static function isCheat(keyCode:int):Boolean {
			return keyCode == Keyboard.D;
		}
	}
}`]];
	const corpus = new Corpus(sources);
	const keys = convertFile(corpus, corpus.files.get("classes/Keys.as")!);
	assert.deepEqual(keys.diagnostics, []);
	has("return keyCode == Keyboard.D;", keys);
	has(`import { describeType, Keyboard, registerClass } from "../as3/builtins.ts";`, keys);
	const js = stripTypeScriptTypes(keys.code).replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { Keys } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
	assert.equal(Keys.isCheat(68), true);
	assert.equal(Keys.isCheat(69), false);
	// ControlBindings' default bindings: Show Stats, Quicksave 1, Show Menu, Button 1, Font Size+ and Font Size-.
	assert.deepEqual([83, 112, 8, 49, 187, 189].map((code) => Keys.keyName(code, "")), ["S", "F1", "BACKSPACE", "1", "EQUAL", "MINUS"]);
	assert.equal(Keys.keyName(-1, ""), "Unbound");
	assert.equal(Keys.keyName(1000, "?"), "?");
});

test("flash.net.SharedObject becomes the runtime helper, as a value and as a type", async () => {
	// The shapes of ControlBindings' quick-load hotkeys and Saves.restore.
	const sources: [string, string][] = [["classes/Slots.as", `package classes {
	import flash.net.SharedObject;

	public class Slots {
		public static function exists(slot:String):Boolean {
			var saveFile:* = SharedObject.getLocal(slot, "/");
			return saveFile.data.exists == true;
		}

		public static function restore(slotName:String):void {
			var backupFile:SharedObject = SharedObject.getLocal(slotName + "_backup", "/");
			var overwriteFile:SharedObject = SharedObject.getLocal(slotName, "/");
			for (var prop:String in backupFile.data) {
				overwriteFile.data[prop] = backupFile.data[prop];
			}
			overwriteFile.flush();
		}
	}
}`]];
	const corpus = new Corpus(sources);
	const slots = convertFile(corpus, corpus.files.get("classes/Slots.as")!);
	assert.deepEqual(slots.diagnostics, []);
	has(`import { registerClass, SharedObject } from "../as3/builtins.ts";`, slots);
	has(`backupFile:SharedObject = SharedObject.getLocal(slotName + "_backup", "/");`, slots);
	const js = stripTypeScriptTypes(slots.code).replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { Slots } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
	const { SharedObject } = await import("../../src/as3/builtins.ts");
	assert.equal(Slots.exists("CoC_1"), false);
	SharedObject.getLocal("CoC_1_backup", "/").data.exists = true;
	Slots.restore("CoC_1");
	assert.equal(Slots.exists("CoC_1"), true);
});

test("flash.net.navigateToURL and URLRequest become the runtime helpers, as values and as a type", async (t) => {
	// The shapes of EngineCore.openURL and CoCLoader's typed request.
	const sources: [string, string][] = [["classes/Links.as", `package classes {
	import flash.net.URLRequest;
	import flash.net.navigateToURL;

	public class Links {
		public static function openURL(url:String):void {
			navigateToURL(new URLRequest(url), "_blank");
		}

		public static function request(path:String):URLRequest {
			var req:URLRequest = new URLRequest(path);
			return req;
		}
	}
}`]];
	const corpus = new Corpus(sources);
	const links = convertFile(corpus, corpus.files.get("classes/Links.as")!);
	assert.deepEqual(links.diagnostics, []);
	has(`import { navigateToURL, registerClass, URLRequest } from "../as3/builtins.ts";`, links);
	has(`var req:URLRequest = new URLRequest(path);`, links);
	const js = stripTypeScriptTypes(links.code).replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { Links } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
	assert.equal(Links.request("res/model.xml").url, "res/model.xml");
	assert.doesNotThrow(() => Links.openURL("https://example.com/"), "without window.open, as in Node, nothing happens");

	const opened = { opener: {} as unknown };
	const calls: unknown[][] = [];
	Object.defineProperty(globalThis, "open", { value: (...args: unknown[]) => (calls.push(args), opened), configurable: true });
	t.after(() => delete (globalThis as any).open);
	Links.openURL("https://example.com/");
	const { navigateToURL, URLRequest } = await import("../../src/as3/builtins.ts");
	navigateToURL(new URLRequest("https://example.com/b"));
	assert.deepEqual(calls, [["https://example.com/", "_blank"], ["https://example.com/b", "_blank"]], "Flash's default window, null, is a new one");
	assert.equal(opened.opener, null, "the opened page can't reach back into the game");
});

test("flash.system.Security becomes the runtime helper", async (t) => {
	// The shapes of DebugInfo and ImageManager's constructor.
	const sources: [string, string][] = [["classes/Sandbox.as", `package classes {
	import flash.system.Security;

	public class Sandbox {
		public static function describe():String {
			return "Current Sandbox mode: " + Security.sandboxType;
		}

		public static function readsLocalFiles():Boolean {
			return Security.sandboxType != Security.REMOTE;
		}
	}
}`]];
	const corpus = new Corpus(sources);
	const sandbox = convertFile(corpus, corpus.files.get("classes/Sandbox.as")!);
	assert.deepEqual(sandbox.diagnostics, []);
	has(`import { registerClass, Security } from "../as3/builtins.ts";`, sandbox);
	has(`return Security.sandboxType != Security.REMOTE;`, sandbox);
	const js = stripTypeScriptTypes(sandbox.code).replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { Sandbox } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
	assert.equal(Sandbox.describe(), "Current Sandbox mode: remote", "Node has no page, so it doesn't check for images");
	assert.equal(Sandbox.readsLocalFiles(), false);

	const page = (href: string) => Object.defineProperty(globalThis, "location", { value: new URL(href), configurable: true });
	t.after(() => delete (globalThis as any).location);
	page("file:///C:/games/CoCX/index.html");
	assert.equal(Sandbox.describe(), "Current Sandbox mode: localWithFile");
	assert.equal(Sandbox.readsLocalFiles(), true, "a page opened from a file lists the image pack, as a SWF opened from one did");
	page("https://example.com/cocx/");
	assert.equal(Sandbox.readsLocalFiles(), false, "a page on a web server doesn't send a request for every image name");
});

test("flash.utils.ByteArray becomes the runtime helper, and copies save data through AMF3", async () => {
	// The shape of EngineCore.clone. Saves writes a save file and reads it back the same way.
	const sources: [string, string][] = [["classes/Copier.as", `package classes {
	import flash.utils.ByteArray;

	public class Copier {
		public static function clone(source:Object):* {
			var copier:ByteArray = new ByteArray();
			copier.writeObject(source);
			copier.position = 0;
			return (copier.readObject());
		}
	}
}`]];
	const corpus = new Corpus(sources);
	const copier = convertFile(corpus, corpus.files.get("classes/Copier.as")!);
	assert.deepEqual(copier.diagnostics, []);
	has(`import { ByteArray, registerClass } from "../as3/builtins.ts";`, copier);
	has(`var copier:ByteArray = new ByteArray();`, copier);
	const js = stripTypeScriptTypes(copier.code).replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { Copier } = await import(`data:text/javascript,${encodeURIComponent(js)}`);

	// Saves.saveGameObject keeps each cock as an array holding its values as named properties.
	const cock: any = [];
	Object.assign(cock, { cockLength: 5.5, cockType: 0, pShortDesc: "" });
	const save = { data: { exists: true, version: "0.9a", short: "Ålice ✓", notes: undefined, gems: -1, xp: 2 ** 40, hp: NaN, cocks: [cock, cock], gap: [1, , 3] } };
	const copy = Copier.clone(save);
	assert.notEqual(copy.data, save.data);
	assert.deepEqual(copy, save, "undefined, NaN, named properties on arrays and holes come back, unlike in SharedObject's JSON");
	assert.equal(copy.data.cocks[0], copy.data.cocks[1], "an object written twice comes back as one");
	const looped: any = { name: "loop" };
	looped.self = looped;
	const loopedCopy = Copier.clone(looped);
	assert.equal(loopedCopy.self, loopedCopy);
	assert.deepEqual(Copier.clone({ act: () => 1 }), { act: undefined }, "a function is written as undefined");
	assert.throws(() => Copier.clone({ when: new Date(0) }), /Writing \[object Date\] as AMF3 isn't implemented/);
	assert.throws(() => Copier.clone(new Map()), /Map/);
	assert.throws(() => Copier.clone(XML.from("<a/>")), /Writing XML as AMF3/);

	const { ByteArray } = await import("../../src/as3/builtins.ts");
	const bytesOf = (value: unknown) => {
		const bytes = new ByteArray();
		bytes.writeObject(value);
		bytes.position = 0;
		return Array.from({ length: bytes.length }, () => bytes.readUnsignedByte());
	};
	const read = (...bytes: number[]) => {
		const into = new ByteArray();
		for (const b of bytes) into.writeByte(b);
		into.position = 0;
		return into.readObject();
	};
	const text = (s: string) => [...new TextEncoder().encode(s)];
	// Encodings from the AMF3 specification, which is what Flash writes.
	assert.deepEqual(bytesOf(200), [0x04, 0x81, 0x48]);
	assert.deepEqual(bytesOf(-1), [0x04, 0xff, 0xff, 0xff, 0xff]);
	assert.deepEqual(bytesOf(2 ** 28 - 1), [0x04, 0xbf, 0xff, 0xff, 0xff]);
	assert.deepEqual(bytesOf(2 ** 28), [0x05, 0x41, 0xb0, 0, 0, 0, 0, 0, 0], "an integer past 29 bits is a double");
	assert.deepEqual(bytesOf("é"), [0x06, 0x05, 0xc3, 0xa9], "a string's length counts its UTF-8 bytes");
	assert.deepEqual(bytesOf(["x", "x"]), [0x09, 0x05, 0x01, 0x06, 0x03, 0x78, 0x06, 0x00], "the second string is a reference");
	assert.deepEqual(bytesOf({ a: 1 }), [0x0a, 0x0b, 0x01, 0x03, 0x61, 0x04, 0x01, 0x01]);
	for (const n of [0, 127, 128, 16383, 16384, 2 ** 21 - 1, 2 ** 21, -(2 ** 28), 0.5, -0]) assert.equal(read(...bytesOf(n)), n);

	// What the reader must take that the writer never makes: a typed object, and references to its traits, a string and itself.
	const typed = read(0x09, 0x09, 0x01,
		0x0a, 0x23, 0x09, ...text("Cock"), 0x15, ...text("cockLength"), 0x1b, ...text("cockThickness"), 0x04, 0x05, 0x05, 0x3f, 0xf8, 0, 0, 0, 0, 0, 0,
		0x0a, 0x01, 0x04, 0x06, 0x04, 0x02,
		0x06, 0x00,
		0x0a, 0x02);
	assert.deepEqual(typed, [{ cockLength: 5, cockThickness: 1.5 }, { cockLength: 6, cockThickness: 2 }, "Cock", { cockLength: 5, cockThickness: 1.5 }]);
	assert.equal(typed[3], typed[0]);
	const proto = read(0x0a, 0x0b, 0x01, 0x13, ...text("__proto__"), 0x0a, 0x0b, 0x01, 0x03, 0x78, 0x03, 0x01, 0x01);
	assert.equal(Object.getPrototypeOf(proto), Object.prototype, "a key named __proto__ read from a file is a property");
	assert.deepEqual(Object.keys(proto), ["__proto__"]);

	// A broken save file throws.
	assert.throws(() => read(0x06, 0x09, 0x41), /End of file/);
	assert.throws(() => read(0x06, 0xff, 0xff, 0xff, 0xff), /End of file/, "a string longer than the file isn't allocated");
	assert.throws(() => read(0x06, 0x02), /out of bounds/);
	assert.throws(() => read(0x0a, 0x07, 0x09, ...text("Cock")), /externalizable class "Cock"/);
	assert.throws(() => read(0x08, 0x01), /AMF3 type 8/);

	// GamedataExporter writes its export as text.
	const exported = new ByteArray();
	exported.writeUTFBytes("let ExportedGamedata=");
	exported.writeUTFBytes("é");
	assert.equal(exported.length, 23);
});

test("flash.net.registerClassAlias becomes the runtime helper, and lets ByteArray store an enum value as Flash does", async () => {
	// The shapes of upstream's Enum and of CoC's constructor, which registers it.
	const sources: [string, string][] = [["classes/Kind.as", `package classes {
	import flash.net.registerClassAlias;
	import flash.utils.*;

	public class Kind implements IExternalizable {
		public static const A:Kind = new Kind(1);
		public static const B:Kind = new Kind(2);
		private var _index:int = -1;

		public function Kind(index:int = -1) { _index = index; }
		public function writeExternal(outData:IDataOutput):void { outData.writeInt(_index); }
		public function readExternal(inData:IDataInput):void { _index = inData.readInt(); }
		public function get Index():int { return _index; }

		public static function register():void {
			registerClassAlias("Kind", Kind);
		}
	}
}`]];
	const corpus = new Corpus(sources);
	const kind = convertFile(corpus, corpus.files.get("classes/Kind.as")!);
	assert.deepEqual(kind.diagnostics, []);
	has(`import { bindMethods, type IDataInput, type IDataOutput, type IExternalizable, registerClass, registerClassAlias } from "../as3/builtins.ts";`, kind);
	has(`registerClassAlias("Kind", Kind);`, kind);
	const js = stripTypeScriptTypes(kind.code).replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { Kind } = await import(`data:text/javascript,${encodeURIComponent(js)}`);

	const { ByteArray } = await import("../../src/as3/builtins.ts");
	const bytesOf = (value: unknown) => {
		const bytes = new ByteArray();
		bytes.writeObject(value);
		bytes.position = 0;
		return Array.from({ length: bytes.length }, () => bytes.readUnsignedByte());
	};
	const read = (bytes: number[]) => {
		const into = new ByteArray();
		for (const b of bytes) into.writeByte(b);
		into.position = 0;
		return into.readObject();
	};
	const text = (s: string) => [...new TextEncoder().encode(s)];
	const flags = [Kind.A, Kind.B, Kind.A, { x: 1 }];
	assert.deepEqual(bytesOf(Kind.A), [0x0a, 0x0b, 0x01, 0x0d, ...text("_index"), 0x04, 0x01, 0x01], "unregistered, it's written as a plain object");

	Kind.register();
	// From the AMF3 specification: an externalizable object is its class name, then what writeExternal writes.
	const written = [0x09, 0x09, 0x01,
		0x0a, 0x07, 0x09, ...text("Kind"), 0, 0, 0, 1,
		0x0a, 0x01, 0, 0, 0, 2,
		0x0a, 0x02,
		0x0a, 0x0b, 0x01, 0x03, 0x78, 0x04, 0x01, 0x01];
	assert.deepEqual(bytesOf(flags), written, "the second Kind refers to the first one's traits, and the anonymous object gets its own");
	const copy = read(written);
	assert.ok(copy[0] instanceof Kind && copy[1] instanceof Kind, "an aliased class is read back as itself");
	assert.deepEqual([copy[0].Index, copy[1].Index], [1, 2]);
	assert.notEqual(copy[0], Kind.A, "it's created with no arguments, as Flash does, so it isn't the constant");
	assert.equal(copy[2], copy[0]);
	assert.deepEqual(copy[3], { x: 1 });
	assert.throws(() => read([0x0a, 0x07, 0x09, ...text("Cock")]), /externalizable class "Cock" from AMF3 needs registerClassAlias/);

	const ints = new ByteArray();
	ints.writeInt(-2);
	ints.writeInt(0x7fffffff);
	ints.position = 0;
	assert.deepEqual([ints.readInt(), ints.readInt(), ints.length], [-2, 0x7fffffff, 8]);
});

test("flash.net.FileReference becomes the hand-written class, and saves a ByteArray as a download", async (t) => {
	// The shape of GamedataExporter.exportGameData.
	const sources: [string, string][] = [["classes/Exporter.as", `package classes {
	import flash.net.FileReference;
	import flash.utils.ByteArray;

	public class Exporter {
		public static function exportGameData(text:String):void {
			var file:FileReference = new FileReference();
			var bytes:ByteArray    = new ByteArray();
			bytes.writeUTFBytes("let ExportedGamedata=");
			bytes.writeUTFBytes(text);
			file.save(bytes, "gamedata.js");
		}
	}
}`]];
	const corpus = new Corpus(sources);
	const exporter = convertFile(corpus, corpus.files.get("classes/Exporter.as")!);
	assert.deepEqual(exporter.diagnostics, []);
	has(`import { ByteArray, registerClass } from "../as3/builtins.ts";`, exporter);
	has(`import { FileReference } from "../as3/flash/net.ts";`, exporter);
	has(`var file:FileReference = new FileReference();`, exporter);
	const js = stripTypeScriptTypes(exporter.code).replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { Exporter } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
	assert.doesNotThrow(() => Exporter.exportGameData("{}"), "without a page, as in Node, nothing is saved");

	const links: { href: string; download: string; clicked: boolean }[] = [];
	const document = { createElement: () => (links.push({ href: "", download: "", clicked: false, click() { this.clicked = true; } } as any), links.at(-1)) };
	Object.defineProperty(globalThis, "document", { value: document, configurable: true });
	// A browser without showSaveFilePicker asks for the name; the player takes the one offered, or types "Jay".
	const offered: string[] = [];
	(globalThis as any).prompt = (_message: string, name: string) => (offered.push(name), name || "Jay");
	t.after(() => { delete (globalThis as any).document; delete (globalThis as any).prompt; });
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const { resolveObjectURL } = await import("node:buffer");
	const saved = async (i: number) => new Uint8Array(await resolveObjectURL(links[i].href)!.arrayBuffer());

	Exporter.exportGameData(`{"name":"Ålice"}`);
	assert.equal(offered[0], "gamedata.js");
	assert.equal(links[0].download, "gamedata.js");
	assert.equal(links[0].clicked, true);
	assert.equal(new TextDecoder().decode(await saved(0)), `let ExportedGamedata={"name":"Ålice"}`);

	// Saves.saveGameObject writes the save, so position is at its end; the whole ByteArray is saved, and position stays.
	const { ByteArray } = await import("../../src/as3/builtins.ts");
	const { FileReference } = await import("../../src/as3/flash/net.ts");
	const bytes = new ByteArray();
	bytes.writeObject({ data: { short: "Jay" } });
	const end = bytes.position;
	new FileReference().save(bytes, null);
	assert.equal(bytes.position, end);
	assert.equal(offered[1], "Jay.coc", "named after the character, as the AIR build names it");
	assert.equal(links[1].download, "Jay.coc");
	const copy = new ByteArray();
	for (const b of await saved(1)) copy.writeByte(b);
	copy.position = 0;
	assert.deepEqual(copy.readObject(), { data: { short: "Jay" } });

	t.mock.timers.tick(40_000);
	assert.equal(resolveObjectURL(links[0].href), undefined, "the file's URL is let go once the download has read it");
});

test("flash.events' Event, TextEvent, ErrorEvent and IOErrorEvent become the hand-written classes", async () => {
	// DebugMenu.testScene's Back button, which calls its link handler with a link event of its own, and CoCLoader.loadText,
	// which hands a failed load to its callback as an ErrorEvent, which CharView logs.
	const sources: [string, string][] = [["classes/Links.as", `package classes {
	import flash.events.ErrorEvent;
	import flash.events.Event;
	import flash.events.IOErrorEvent;
	import flash.events.TextEvent;

	public class Links {
		public static var log:Array = [];

		public static function back():void {
			linkhandler(new TextEvent(TextEvent.LINK,false,false,"-1"));
		}
		public static function linkhandler(e:TextEvent):void {
			log.push(e.text == "-1" ? "back" : e.text);
		}
		public static function loadText(callback:Function):void {
			callback(false, null, new ErrorEvent("error",false,false,"Not found"));
		}
		public static function onText(success:Boolean, result:*, e:Event):void {
			log.push(e.type + ": " + e);
		}
		public static function onIOError(e:IOErrorEvent):void {}
		public static function asLink(e:Event):TextEvent {
			return TextEvent(e);
		}
		public static function done():String {
			return Event.COMPLETE;
		}
	}
}`]];
	const corpus = new Corpus(sources);
	const links = convertFile(corpus, corpus.files.get("classes/Links.as")!);
	assert.deepEqual(links.diagnostics, []);
	has(`static onText(success:boolean, result:any, e:Event):void {`, links);
	has(`Links.linkhandler(new TextEvent(TextEvent.LINK,false,false,"-1"));`, links);
	has(`return cast(e, TextEvent);`, links);
	const js = stripTypeScriptTypes(links.code).replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { Links } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
	Links.back();
	Links.loadText(Links.onText);
	assert.deepEqual(Links.log, ["back", `error: [ErrorEvent type="error" bubbles=false cancelable=false eventPhase=2 text="Not found" errorID=0]`]);
	assert.equal(Links.done(), "complete");

	const { Event, EventDispatcher, TextEvent, ErrorEvent, IOErrorEvent } = await import("../../src/as3/flash/events.ts");
	const link = new TextEvent(TextEvent.LINK, false, true, "camp");
	assert.equal(Links.asLink(link), link);
	assert.throws(() => Links.asLink(new Event(Event.CHANGE)), TypeError, "as in AS3, a cast to a class the value isn't throws");

	// A text field dispatches the link event as its own, with Flash's target and phase.
	const text = new EventDispatcher();
	const seen: string[] = [];
	text.addEventListener(TextEvent.LINK, (e: InstanceType<typeof TextEvent>) => {
		assert.equal(e, link);
		assert.equal(e.target, text);
		assert.equal(e.currentTarget, text);
		seen.push(String(e));
		e.preventDefault();
	});
	assert.equal(text.dispatchEvent(link), false, "as in Flash, dispatchEvent returns false when a listener cancels the event");
	assert.deepEqual(seen, [`[TextEvent type="link" bubbles=false cancelable=true eventPhase=2 text="camp"]`]);
	assert.equal(link.text, "camp");

	const io = new IOErrorEvent(IOErrorEvent.IO_ERROR, false, false, "Error #2035: URL Not Found.", 2035);
	assert.ok(io instanceof ErrorEvent && io instanceof TextEvent && io instanceof Event);
	assert.equal(String(io), `[IOErrorEvent type="ioError" bubbles=false cancelable=false eventPhase=2 text="Error #2035: URL Not Found." errorID=2035]`);
	assert.equal(String(new Event(Event.COMPLETE, true)), `[Event type="complete" bubbles=true cancelable=false eventPhase=2]`);
});

test("a cast like Kind(x) checks the type, since JavaScript can't call a class without new", async () => {
	// The shapes of CockTypesEnum.ParseConstantByIndex and Saves.onFileLoaded.
	const sources: [string, string][] = [["classes/Kind.as", `package classes {
	import flash.net.FileReference;

	public class Kind {
		public static function of(value:*):Kind { return Kind(value); }
		public static function file(target:Object):FileReference { return FileReference(target); }
		public static function fail(text:String):void { throw Error(text); }
	}
}`]];
	const corpus = new Corpus(sources);
	const kind = convertFile(corpus, corpus.files.get("classes/Kind.as")!);
	assert.deepEqual(kind.diagnostics, []);
	has("return cast(value, Kind);", kind);
	has("return cast(target, FileReference);", kind);
	has("throw Error(text);", kind);
	const js = stripTypeScriptTypes(kind.code).replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { Kind } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
	assert.equal(Kind.of(null), null);
	assert.equal(Kind.of(undefined), null);
	const k = new Kind();
	assert.equal(Kind.of(k), k);
	assert.throws(() => Kind.of("3"), { name: "TypeError", message: "Error #1034: Type Coercion failed: cannot convert 3 to Kind." });
	assert.throws(() => Kind.file(k), TypeError);
});

test("construction keeps AS3's order: a subclass's fields and code before super() come before the base class's constructor", async () => {
	// The shapes of bit101's Component and ScrollBar, and of upstream's pills.
	const sources: [string, string][] = [["classes/Widget.as", `package classes {
	public class Widget {
		public var name:String;
		public var handler:Function;

		public function Widget(name:String = null, handler:Function = null) {
			this.name = name;
			this.handler = handler;
			init();
		}

		protected function init():void {}
	}
}`], ["classes/Bar.as", `package classes {
	public class Bar extends Widget {
		private var step:int = 3;
		public var buttons:Array = [];
		public var _orientation:String;

		public function Bar(orientation:String) {
			_orientation = orientation;
			super("bar", onChange);
		}

		override protected function init():void {
			buttons.push(_orientation + " button " + step);
		}

		public function onChange():String { return "changed " + _orientation; }
	}
}`], ["classes/Pill.as", `package classes {
	public class Pill extends Widget {
		public var power:int;

		public function Pill(p:int) {
			power = p * 2;
			var label:String = "pill " + power;
			super(label);
		}
	}
}`]];
	const corpus = new Corpus(sources);
	const [widget, bar, pill] = ["Widget", "Bar", "Pill"].map((name) => convertFile(corpus, corpus.files.get(`classes/${name}.as`)!));
	for (const out of [widget, bar, pill]) assert.deepEqual(out.diagnostics, []);
	// The root sets its subclasses' fields first thing, before Widget's constructor calls init().
	has("#bound = bindMethods(this, Widget); #fields = initFields(this, Widget);", widget);
	has("declare private step:int;", bar);
	has("[FIELDS]() {\n\t\t\tthis.step = 3;\n\t\t\tthis.buttons = [];\n\t\t\tthis._orientation = null;\n\t\t}", bar);
	// Statements that only act on the instance run from initFields; a method passed to super() is called through an arrow.
	has(`beforeSuper(Bar, function (this: Bar) { this._orientation = orientation;\n\t\t\t}); super("bar", (...args: any[]) => this.onChange(...args));`, bar);
	// Code that computes super()'s arguments from the instance runs on a stand-in.
	has(`constructor(p:int) { const early = standIn(Pill);\n\t\t\tearly.power = p * 2;\n\t\t\tvar label:string = "pill " + early.power;\n\t\t\tsuper(label);`, pill);

	const moduleUrl = (out: Converted, all = "") => `data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(out.code)
		.replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`).replaceAll(`"../all.ts"`, `"${all}"`))}`;
	const { Bar } = await import(moduleUrl(bar, moduleUrl(widget)));
	const b = new Bar("up");
	assert.deepEqual(b.buttons, ["up button 3"], "init() saw Bar's field values and the orientation set before super(), and its button stayed");
	assert.equal(b.name, "bar");
	assert.equal(b.handler(), "changed up");
	const { Pill } = await import(moduleUrl(pill, moduleUrl(widget)));
	const p = new Pill(5);
	assert.equal(p.power, 10);
	assert.equal(p.name, "pill 10");
	assert.ok(Object.keys(p).includes("power"), "the stand-in's field is the instance's own");
});

test("a super() call inside a branch stays the only one, as in CelessScene's singleton check", async () => {
	const corpus = new Corpus([["classes/Npc.as", `package classes {
	public class Npc {
		public var story:String;
		public function Npc(story:String) { this.story = story; }
	}
}`], ["classes/Celess.as", `package classes {
	public class Celess extends Npc {
		private static var _instance:Celess;
		public function Celess() {
			if (!_instance) {
				super("celess");
				_instance = this;
			} else {
				throw new Error("Singleton. Use instance to access");
			}
		}
	}
}`], ["classes/Early.as", `package classes {
	public class Early extends Npc {
		public var ready:Boolean;
		public function Early() {
			if (!ready) super("early");
		}
	}
}`]]);
	const [npc, celess, early] = ["Npc", "Celess", "Early"].map((name) => convertFile(corpus, corpus.files.get(`classes/${name}.as`)!));
	assert.deepEqual(celess.diagnostics, []);
	has(`constructor() {\n\t\t\tif (!Celess._instance) {\n\t\t\t\tsuper("celess");`, celess);
	assert.deepEqual(early.diagnostics.map((d) => d.message), ["Code before a super() inside a branch that uses the instance is not converted yet"]);
	const moduleUrl = (out: Converted, all = "") => `data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(out.code)
		.replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`).replaceAll(`"../all.ts"`, `"${all}"`))}`;
	const { Celess } = await import(moduleUrl(celess, moduleUrl(npc)));
	assert.equal(new Celess().story, "celess");
	assert.throws(() => new Celess(), { message: "Singleton. Use instance to access" });
});

test("array.sortOn(...) becomes the runtime helper, and Array's sort options become SortOptions", async () => {
	// The shapes of Races.load, Utils.sortedBy and PerkManager.
	const corpus = new Corpus([["classes/Ranking.as", `package classes {
	public class Ranking {
		public var races:Array = [];

		public function byName():Array { return races.slice().sortOn("name", Array.CASEINSENSITIVE); }

		public function byScore(scores:Array, descending:Boolean):Array {
			var flags:int = descending ? Array.DESCENDING : 0;
			scores.sortOn(["1", "0"], [flags | Array.NUMERIC, 0]);
			races.sortOn("id");
			return scores;
		}

		public function odd(list:Array):void { list.sortOn("x", Array.UNIQUESORT); }
	}
}`]]);
	const ranking = convertFile(corpus, corpus.files.get("classes/Ranking.as")!);
	has(`return sortOn(this.races.slice(), "name", SortOptions.CASEINSENSITIVE);`, ranking);
	has(`var flags:int = int(descending ? SortOptions.DESCENDING : 0);`, ranking);
	has(`sortOn(scores, ["1", "0"], [flags | SortOptions.NUMERIC, 0]);`, ranking);
	has(`sortOn(this.races, "id");`, ranking);
	// Upstream uses no other option, so the rest are reported.
	assert.deepEqual(ranking.diagnostics.map((d) => [d.line, d.message]), [[14, "Array.UNIQUESORT is not converted yet"]]);

	const js = stripTypeScriptTypes(ranking.code).replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { Ranking } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
	const r = new Ranking();
	r.races = [{ name: "b", id: 2 }, { name: "C", id: 1 }, { name: "a", id: 3 }];
	assert.deepEqual(r.byName().map((x: { name: string }) => x.name), ["a", "b", "C"]);
	assert.deepEqual(r.byScore([["x", 9], ["y", 10], ["w", 10]], true), [["w", 10], ["y", 10], ["x", 9]]);
	assert.deepEqual(r.races.map((x: { id: number }) => x.id), [1, 2, 3]);
});

test("o.hasOwnProperty(k) becomes the runtime helper, which counts the getters o's class declares, as AS3 does", async () => {
	// The shapes of Cock.validate, through Utils.validateNonNegativeNumberFields, and of the parser's aspect lookup.
	const corpus = new Corpus([["classes/Cock.as", `package classes {
	public class Cock {
		private var _cockLength:Number = 5.5;
		public var options:Object = {};

		public function get cockLength():Number { return _cockLength; }

		public function misspelled(fields:Array):Array {
			var bad:Array = [];
			for each (var field:String in fields) if (!this.hasOwnProperty(field)) bad.push(field);
			return bad;
		}

		public function hasOption(key:String):Boolean { return options.hasOwnProperty(key); }
	}
}`]]);
	const cock = convertFile(corpus, corpus.files.get("classes/Cock.as")!);
	assert.deepEqual(cock.diagnostics, []);
	has(`if (!hasOwnProperty(this, field)) bad.push(field);`, cock);
	has(`return hasOwnProperty(this.options, key);`, cock);

	const js = stripTypeScriptTypes(cock.code).replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { Cock } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
	const c = new Cock();
	assert.deepEqual(c.misspelled(["cockLength", "misspelled", "options", "cockLenght"]), ["cockLenght"]);
	c.options.x = 1;
	assert.equal(c.hasOption("x"), true);
	assert.equal(c.hasOption("toString"), false);
});

test("a class that overrides one of a getter and setter gets the other, forwarding to the inherited one, as AS3 keeps it", async () => {
	// The shapes of Monster's `long`, which monsters override only to read, SkinLayer's `set type`, and a Flash property.
	const corpus = new Corpus([["classes/Part.as", `package classes {
	public class Part {
		private var _size:int = 1;
		public function get size():int { return _size; }
		public function set size(v:int):void { _size = v; }
	}
}`], ["classes/Doubled.as", `package classes {
	public class Doubled extends Part {
		override public function get size():int { return super.size * 2; }
	}
}`], ["classes/Bumped.as", `package classes {
	public class Bumped extends Doubled {
		override public function set size(v:int):void { super.size = v + 1; }
	}
}`], ["classes/Panel.as", `package classes {
	import flash.display.Sprite;

	public class Panel extends Sprite {
		public var resized:int;
		override public function set width(w:Number):void { resized++; }
	}
}`]]);
	const [part, doubled, bumped, panel] = ["Part", "Doubled", "Bumped", "Panel"].map((name) => convertFile(corpus, corpus.files.get(`classes/${name}.as`)!));
	has("override get size():int { return int(super.size * 2); } override set size(value:int) { super.size = value; }", doubled);
	has("override set size(v:int) { super.size = v + 1; } override get size() { return super.size; }", bumped);
	has("override set width(w:number) { this.resized++; } override get width() { return super.width; }", panel);
	assert.ok(!part.code.includes("super."), "a class with both halves gets nothing");

	const moduleUrl = (out: Converted, all = "") => `data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(out.code)
		.replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`).replaceAll(`"../all.ts"`, `"${all}"`))}`;
	const partUrl = moduleUrl(part);
	const doubledUrl = moduleUrl(doubled, partUrl);
	const { Bumped } = await import(moduleUrl(bumped, `data:text/javascript,${encodeURIComponent(`export * from "${partUrl}"; export * from "${doubledUrl}";`)}`));
	const b = new Bumped();
	b.size = 4;
	assert.equal(b.size, 10, "Bumped's setter stored 5 through Part's, and Doubled's getter doubles it");
	const { Panel } = await import(moduleUrl(panel));
	const p = new Panel();
	p.width = 30;
	assert.equal(p.resized, 1);
	assert.equal(p.width, 0, "the empty sprite's width, read through Sprite's getter");
});

test("error.getStackTrace() becomes error.stack, as CoCButton's error handler shows it", async () => {
	const corpus = new Corpus([["classes/Scene.as", `package classes {
	public class Scene {
		public static function run(scene:Function):String {
			try {
				scene();
			}
			catch (e:Error) {
				return "Error in scene: " + e.message + "\\n" + e.getStackTrace();
			}
			return "fine";
		}
	}
}`]]);
	const scene = convertFile(corpus, corpus.files.get("classes/Scene.as")!);
	has(`return "Error in scene: " + e.message + "\\n" + e.stack;`, scene);
	const js = stripTypeScriptTypes(scene.code).replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { Scene } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
	assert.match(Scene.run(() => { throw new Error("broken"); }), /^Error in scene: broken\nError: broken\n\s+at /);
});

test("names it can't resolve are reported with their position", () => {
	assert.deepEqual(room.diagnostics.map((d) => d.message), ['Unknown name "mystery"']);
	assert.equal(room.diagnostics[0].line, 22);
});
