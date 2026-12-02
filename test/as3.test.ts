// AS3 behaviours that JavaScript doesn't have, and the helpers that restore them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { asType, ByteArray, defineInterface, describeType, eachValue, getDefinitionByName, getQualifiedClassName, hasOwnProperty, IllegalOperationError, implementInterfaces, isType, Log, LogEventLevel, NumberFormatter, Proxy, registerClass, sortOn, SortOptions, TraceTarget } from "../src/as3/builtins.ts";
import { int, uint } from "../src/as3/coerce.ts";
import { firstUse, initOnFirstUse, lazy } from "../src/as3/statics.ts";
import { createDefaultDict } from "../src/as3/DefaultDict.ts";
import { rand, random, seedRandom } from "../src/as3/random.ts";
import { XML, type XMLList } from "../src/as3/xml.ts";
import { BaseContent, bindAllMethods } from "../src/classes/BaseContent.ts";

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

test("describeType lists a class's statics and an instance's members, without running getters", () => {
	const tags = (xml: XML): string[] => [...xml.children()].map((n) => `${n.name()} ${n.attribute("name")}`).sort();
	let ran = 0;
	class Scene {
		static { registerClass(Scene, "classes.Scenes::Scene"); }
		static readonly HUMAN = new Scene();
		static readonly LAZY = lazy(() => ++ran);
		static parse(): void {}
		static get count(): number { return ++ran; }
		static { initOnFirstUse(Scene); }
		next: Scene | null = null;
		kind: unknown = Scene;
		['a<"b'] = 1;
		enter(): void {}
		get hp(): number { return ++ran; }
		set hp(_v: number) {}
	}
	class Bazaar extends Scene {
		override enter(): void {}
		leave(): void {}
	}
	const cls = describeType(Scene);
	assert.equal(cls.attribute("name").toString(), "classes.Scenes::Scene");
	assert.deepEqual(tags(cls), ["accessor count", "constant HUMAN", "constant LAZY", "method parse"]);
	assert.equal(cls.child("constant").get(0)?.attribute("type").toString(), "classes.Scenes::Scene", "a field's type is its value's class");
	const bazaar = new Bazaar();
	bazaar.next = new Scene();
	bindAllMethods(bazaar);
	const inst = describeType(bazaar);
	assert.deepEqual(tags(inst), ["accessor hp", 'variable a<"b', "method enter", "method leave", "variable kind", "variable next"].sort(),
		"inherited members once each, and methods copied onto the instance stay methods");
	assert.equal(inst.child("accessor").get(0)?.attribute("access").toString(), "readwrite");
	assert.deepEqual([...inst.child("variable")].map((v) => `${v.attribute("name")}: ${v.attribute("type")}`).sort(),
		['a<"b: int', "kind: Class", "next: classes.Scenes::Scene"]);
	assert.equal(ran, 0, "no getter ran, and the lazy static still waits for its first use");
	assert.equal(describeType(null).children().length(), 0);
});

test("IllegalOperationError is an Error that is and catch can tell apart", () => {
	const e = new IllegalOperationError("This class cannot be instantiated.");
	assert.ok(isType(e, IllegalOperationError) && isType(e, Error));
	assert.ok(!isType(new Error("x"), IllegalOperationError));
	assert.equal(String(e), "IllegalOperationError: This class cannot be instantiated.");
});

test("Proxy sends names its subclass doesn't declare to the handlers, and throws AS3's error for a handler left out", () => {
	class Echo extends Proxy {
		seen: string[] = [];
		label = "echo";

		override getProperty(name: any): any {
			this.seen.push(name);
			return `<${name}>`;
		}
	}
	const echo = new Echo() as Echo & Record<string, any>;
	assert.equal(echo.label, "echo", "a declared field is read directly");
	assert.equal(echo.colour, "<colour>");
	assert.deepEqual(echo.seen, ["colour"], "inside a handler, this.seen is the field, not a handler call");
	echo.label = "changed";
	assert.equal(echo.label, "changed", "writing a declared field stores it");
	assert.ok(isType(echo, Echo) && isType(echo, Proxy));
	assert.throws(() => { echo.colour = 1; }, (e) => e instanceof IllegalOperationError && e.message === "Error #2088: The Proxy class does not implement setProperty. It must be overridden by a subclass.");
});

test("NumberFormatter formats as Flex's does with its en_US defaults", () => {
	const nf = new NumberFormatter();
	const cases: [number, string][] = [
		[0, "0"], [-0, "0"], [5, "5"], [100, "100"], [1000, "1,000"], [1234567, "1,234,567"], [-1234567, "-1,234,567"],
		[1234.5678, "1,234.5678"], [0.5, ".5"], [-0.5, "-.5"], [1e21, "1,000,000,000,000,000,000,000"],
		[1.5e22, "15,000,000,000,000,000,000,000"], [1.5e-7, ".00000015"], [NaN, ""],
	];
	for (const [value, text] of cases) assert.equal(nf.format(value), text, String(value));
});

test("Log writes nothing until a target is added, then traces what the target's level lets through, as Flex's TraceTarget does", (t) => {
	const lines: string[] = [];
	t.mock.method(console, "log", (text: string) => lines.push(text));
	t.mock.timers.enable({ apis: ["Date"], now: new Date(2026, 2, 5, 9, 5, 7, 42).getTime() });
	const logger = Log.getLogger("classes.StatusEffects.TemporaryBuff");
	assert.equal(logger.category, "classes.StatusEffects.TemporaryBuff");
	logger.warn("Not found external");
	assert.deepEqual(lines, [], "no target yet");
	// What CoC.setUpLogging adds in a release build.
	const target = new TraceTarget();
	target.level = LogEventLevel.WARN;
	target.includeDate = target.includeTime = target.includeCategory = target.includeLevel = true;
	Log.addTarget(target);
	t.after(() => Log.removeTarget(target));
	logger.debug("buffHost()");
	logger.info("Loaded external");
	logger.warn("Not found external");
	assert.deepEqual(lines, ["3/5/2026 09:05:07.042 [WARN] classes.StatusEffects.TemporaryBuff Not found external"], "the date unpadded, the time padded");
	// A debug build sets DEBUG. With every include off, as Flex's defaults are, only the message is left.
	target.level = LogEventLevel.DEBUG;
	target.includeDate = target.includeTime = target.includeCategory = target.includeLevel = false;
	logger.debug("buffHost()");
	logger.info("Loaded external");
	assert.deepEqual(lines.slice(1), ["buffHost()", "Loaded external"]);
});

test("Log gives one logger per category, sends each target only the categories its filters take, and fills {0} from extra arguments, as Flex does", (t) => {
	const lines: string[] = [];
	t.mock.method(console, "log", (text: string) => lines.push(text));
	// LoggerFactory.getLogger's comment counts on this.
	assert.equal(Log.getLogger("classes.Scenes.Camp"), Log.getLogger("classes.Scenes.Camp"));
	const target = new TraceTarget();
	target.includeCategory = true;
	assert.deepEqual(target.filters, ["*"]);
	Log.addTarget(target);
	t.after(() => Log.removeTarget(target));
	const log = (...categories: string[]): string[] => {
		lines.length = 0;
		for (const c of categories) Log.getLogger(c).warn("hi");
		return lines.map((line) => line.split(" ")[0]);
	};

	target.filters = ["classes.Scenes.*"];
	assert.deepEqual(log("classes.Scenes.Camp", "classes.Items.Armor"), ["classes.Scenes.Camp"]);
	// Flex compares up to the character before the `*`, and a filter without one matches any category it starts with.
	target.filters = ["classes.Scenes*"];
	assert.deepEqual(log("classes.ScenesX", "classes.Scene.Camp", "classes.Scen"), ["classes.ScenesX", "classes.Scene.Camp"]);
	target.filters = ["classes.Scenes.Camp"];
	assert.deepEqual(log("classes.Scenes.Camp", "classes.Scenes", "classes.Scenes.Camp.Tent"), ["classes.Scenes.Camp", "classes.Scenes"]);
	target.filters = null;
	assert.deepEqual(target.filters, ["*"], "null means every category");

	lines.length = 0;
	const logger = Log.getLogger("classes.StatusEffects.TemporaryBuff");
	logger.warn("{0} of {1}: {0}", "buffHost", 3);
	logger.warn("{0} and {1}", "$&");
	assert.deepEqual(lines, [
		"classes.StatusEffects.TemporaryBuff buffHost of 3: buffHost",
		"classes.StatusEffects.TemporaryBuff {0} and {1}",
	], "every match is filled, a placeholder with no argument stays, and `$&` in an argument is the match, as in AS3's replace()");
	Log.removeTarget(target);
	lines.length = 0;
	logger.warn("gone");
	assert.deepEqual(lines, []);
});

test("SharedObject keeps one object per name and path, stored as AMF3 in localStorage, and stores them all when the page is hidden", async (t) => {
	const key = (name: string): string => JSON.stringify(["/", name]);
	// AMF3 as flush() stores it, one character per byte, and back.
	const amf = (value: unknown): string => {
		const bytes = new ByteArray();
		bytes.writeObject(value);
		bytes.position = 0;
		return Array.from({ length: bytes.length }, () => String.fromCharCode(bytes.readUnsignedByte())).join("");
	};
	const read = (text: string | undefined): unknown => {
		const bytes = new ByteArray();
		for (const c of text ?? "") bytes.writeByte(c.charCodeAt(0));
		bytes.position = 0;
		return bytes.readObject();
	};
	// Saves stores each item slot as an Array with named properties, which JSON dropped.
	const itemSlot = Object.assign([], { id: "GobAle", quantity: 1, unlocked: true });
	const stored = new Map([[key("CoC_1"), `{"exists":true,"flags":[null,5]}`], [key("CoC_2"), "{broken"], [key("CoC_4"), amf({ itemSlot1: itemSlot })]]);
	let hide = (): void => {};
	const document = {
		visibilityState: "visible",
		addEventListener(_type: string, listener: () => void): void {
			hide = () => {
				document.visibilityState = "hidden";
				listener();
			};
		},
	};
	const full = key("CoC_3");
	const localStorage = {
		getItem: (k: string) => stored.get(k) ?? null,
		setItem(k: string, v: string): void {
			if (k === full) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
			stored.set(k, v);
		},
		removeItem: (k: string) => void stored.delete(k),
	};
	const nodeStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	Object.defineProperty(globalThis, "localStorage", { value: localStorage, configurable: true });
	Object.defineProperty(globalThis, "document", { value: document, configurable: true });
	t.after(() => {
		delete (globalThis as any).document;
		if (nodeStorage) Object.defineProperty(globalThis, "localStorage", nodeStorage);
	});
	// A fresh copy of the module, so it sees the page's document when it loads.
	const { SharedObject } = (await import(new URL("../src/as3/builtins.ts?page", import.meta.url).href)) as typeof import("../src/as3/builtins.ts");

	const slot = SharedObject.getLocal("CoC_1", "/");
	assert.deepEqual(slot.data, { exists: true, flags: [null, 5] }, "a copy stored as JSON, before AMF3, still reads");
	assert.equal(SharedObject.getLocal("CoC_1", "/"), slot, "the same object for the rest of the session");
	assert.notEqual(SharedObject.getLocal("CoC_1"), slot, "another path is another object");
	slot.data.notes = "camp";
	slot.data.hp = NaN;
	assert.equal(slot.flush(), "flushed");
	assert.deepEqual(read(stored.get(key("CoC_1"))), { exists: true, flags: [null, 5], notes: "camp", hp: NaN });
	assert.deepEqual(SharedObject.getLocal("CoC_4", "/").data.itemSlot1, itemSlot, "an array's named properties come back");
	slot.clear();
	assert.deepEqual(slot.data, {});
	assert.equal(stored.has(key("CoC_1")), false, "clear deletes the stored copy");

	const tooBig = SharedObject.getLocal("CoC_3", "/");
	tooBig.data.exists = true;
	assert.throws(() => tooBig.flush(), { name: "QuotaExceededError" }, "a save that didn't fit isn't reported as saved");
	// savePermObject sets CoC_Main without flushing it. Flash stores it when the game closes.
	SharedObject.getLocal("CoC_Main", "/").data.achievements = [1];
	assert.equal(stored.has(key("CoC_Main")), false);
	assert.throws(() => SharedObject.getLocal("CoC_2", "/"), SyntaxError);
	const errors = t.mock.method(console, "error", () => {});
	hide();
	assert.deepEqual(read(stored.get(key("CoC_Main"))), { achievements: [1] }, "stored even after CoC_3 didn't fit");
	assert.equal(errors.mock.callCount(), 1);
	assert.equal(stored.get(key("CoC_2")), "{broken", "a stored copy that doesn't parse is never written over");
});

test("eachValue visits what AS3 for each visits", () => {
	assert.deepEqual([...eachValue([1, 2])], [1, 2]);
	assert.deepEqual([...eachValue({ a: 1, b: 2 })], [1, 2]);
	assert.deepEqual([...eachValue(new Map([["k", 3]]))], [3]);
	assert.deepEqual([...eachValue(null)], [], "for each over null runs zero times");
	const xml = XML.from("<a><b/><c/></a>");
	assert.deepEqual([...eachValue(xml.children())].map((x) => x.localName()), ["b", "c"]);
	assert.deepEqual([...eachValue(xml)], [xml], "an XML node is a list of itself");
});

// The shapes of upstream's res/model.xml and the xxc story files.
const MODEL = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE model [
	<!ELEMENT model (palette|layers)*>
	<!ATTLIST model name CDATA #REQUIRED>
]>
<model name="body" width="200" xmlns="xxc-story">
	<!-- skin tones -->
	<palette name="skin">
		<color name="light">#ffe0c0</color>
		<color name="dark"> #604030 &amp; &#x41;&#66; </color>
	</palette>
	<layers><group><layer name="arm"/></group><layer name="leg"/></layers>
	<text><![CDATA[ <kept> ]]></text>
</model>`;

test("XML parses markup and reads it the way E4X does", () => {
	const model = XML.from(MODEL);
	assert.equal(model.localName(), "model");
	assert.equal(model.nodeKind(), "element");
	assert.deepEqual([...model.attributes()].map((a) => a.localName()), ["name", "width"], "xmlns declares a namespace; it is not an attribute");
	assert.deepEqual([...model.children()].map((x) => x.localName()), ["palette", "layers", "text"], "no comments, and no whitespace text by default");
	const colors = model.child("palette").child("color");
	assert.equal(colors.length(), 2);
	assert.equal(colors.get(1)!.toString(), "#604030 & AB", "text is trimmed and its references decoded");
	assert.equal(model.descendants("text").toString(), " <kept> ", "CDATA is text, kept as written");
	assert.deepEqual([...model.descendants("layer").attribute("name")].map(String), ["arm", "leg"], "descendants come in document order");
	assert.equal((model.get("palette") as XMLList).length(), 1, "x[name] is the children of that name");
	assert.equal(model.get(0), model, "x[0] on one node is the node");
	assert.equal(model.get(1), undefined);
	assert.equal((model.get("@width") as XMLList).toString(), "200");
	assert.equal(colors.get(0)!.parent(), model.child("palette").get(0));
	assert.equal(colors.text().length(), 2);
	// An attribute reads as its value wherever AS3 turns it into a string or number.
	const width = model.attribute("width");
	assert.equal("w" + width, "w200");
	assert.equal(int(width as unknown as number), 200);
	assert.equal(parseInt(width as unknown as string), 200);
	assert.equal(({ "200": "found" } as Record<string, string>)[width as unknown as string], "found");
	assert.equal(model.attribute("missing").toString(), "");
	// Complex content gives markup.
	assert.equal(model.child("layers").toString(), `<layers><group><layer name="arm"/></group><layer name="leg"/></layers>`);
});

test("XML compares by content and converts the way AS3's XML() does", () => {
	const p = XML.from("<p>a<b/>a</p>");
	const [first, , last] = p.children();
	assert.ok(first.equals(last), "two text nodes with the same text are equal in AS3");
	assert.ok(p.text().get(0)!.equals(first));
	assert.ok(XML.from("<x id='1'><y/></x>").equals(XML.from(`<x id="1"><y/></x>`)), "elements compare by name, attributes and children");
	assert.ok(!XML.from("<x id='1'/>").equals(XML.from("<x id='2'/>")));
	const attr = XML.from("<i required='false'/>").attribute("required");
	assert.ok(attr.equals("false"));
	assert.ok(!attr.equals("true"));
	const none = XML.from("<i/>").attribute("required");
	assert.ok(none.equals(undefined) && none.equals(null), "an empty list equals undefined");
	assert.ok(!none.equals(""), "but not an empty string");
	assert.ok(attr.contains("false"));
	// XML(value) and new XML(value).
	const only = p.elements();
	assert.equal(XML.from(only), only.get(0), "a one-item list converts to its item");
	assert.throws(() => XML.from(p.children()), TypeError, "a longer list doesn't convert");
	assert.throws(() => XML.from("<a/><b/>"), TypeError, "nor does markup with two roots");
	assert.throws(() => XML.from("<a><b></a>"), TypeError, "nor malformed markup");
	assert.equal(XML.from("").nodeKind(), "text");
	const copy = new XML(p);
	assert.ok(copy.equals(p) && copy !== p && copy.parent() === undefined, "new XML(x) copies x");
	assert.equal(copy.children().get(0)!.parent(), copy);
});

test("with ignoreWhitespace off, as IncludeStmt sets it for story files, text keeps its whitespace", () => {
	XML.ignoreWhitespace = false;
	try {
		const story = XML.from(`<?xml version="1.0"?>\n<story>\n\t<b>x</b> said  \n</story>\n`);
		assert.deepEqual([...story.children()].map(String), ["\n\t", "x", " said  \n"]);
	}
	finally {
		XML.ignoreWhitespace = true;
	}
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

test("firstUse runs a waiting class's statics when it's used as a value, as StoryContext uses SceneLib", () => {
	const ran: string[] = [];
	class Lib {
		static camp: string = lazy(() => (ran.push("camp"), "camp"));
		static { initOnFirstUse(Lib); }
	}
	const context = { SceneLib: firstUse(Lib) };
	assert.deepEqual(ran, ["camp"], "naming the class ran its initializers, as getlex does in AS3");
	assert.equal(context.SceneLib, Lib);
	firstUse(Lib);
	assert.deepEqual(ran, ["camp"], "once");
	assert.equal(firstUse(Map), Map, "a class that doesn't wait passes through");
});

test("writing a lazy static first still runs the initializers before the write", () => {
	class Lib {
		static count: number = lazy(() => 5);
		static { initOnFirstUse(Lib); }
	}
	Lib.count = 9;
	assert.equal(Lib.count, 9);
});

test("ByteArray reads a save file the Flash game wrote, and writes it back as Flash did", () => {
	// A level-102 character from CoCX-Xianxia 0.9a.1007, written by Flash's ByteArray.writeObject.
	const file = readFileSync(new URL("saves/Jay.coc", import.meta.url));
	const bytes = new ByteArray();
	for (const b of file) bytes.writeByte(b);
	bytes.position = 0;
	const save = bytes.readObject();
	assert.equal(bytes.position, file.length, "it reads the whole file");
	const { data } = save;
	assert.equal(Object.keys(data).length, 216);
	assert.equal(data.exists, true);
	assert.equal(data.version, "1.0.2_mod_Xianxia_v0.9a.1007 (<b></b>)");
	assert.equal(data.short, "Jay");
	assert.equal(data.level, 102);
	assert.equal(data.gems, 75061);
	assert.equal(data.itemSlot41.id, "NOTHING!", "an item slot is an array holding its values as named properties");
	assert.equal(data.flags[1024], 3);

	const copy = new ByteArray();
	copy.writeObject(save);
	// Not byte for byte: Flash wrote the flags' keys in its hash order, and JavaScript lists index keys in numeric order.
	// The same size means every value, reference and traits entry is written as Flash wrote it.
	assert.equal(copy.length, file.length);
	copy.position = 0;
	assert.deepEqual(copy.readObject(), save);
});

test("hasOwnProperty counts an instance's declared and inherited members, as AS3 does, but not statics or constructor", () => {
	class Base { static count = 1; get long() { return "a cock"; } describe() { return this.long; } }
	class Cock extends Base { length = 5.5; }
	const c = new Cock();
	for (const name of ["length", "long", "describe"]) assert.equal(hasOwnProperty(c, name), true, name);
	for (const name of ["count", "constructor", "toString", "lenght"]) assert.equal(hasOwnProperty(c, name), false, name);
	// A plain object and an array answer as JavaScript's own hasOwnProperty does.
	assert.equal(hasOwnProperty({ constructor: 1, 2: "b" }, "constructor"), true);
	assert.equal(hasOwnProperty({ 2: "b" }, 2), true);
	assert.equal(hasOwnProperty({}, "toString"), false);
	assert.equal(hasOwnProperty(["a"], "0"), true);
	assert.equal(hasOwnProperty(["a"], "push"), false);
	// A class has its own statics only, and null throws, as in AS3.
	assert.equal(hasOwnProperty(Base, "count"), true);
	assert.equal(hasOwnProperty(Cock, "count"), false);
	assert.throws(() => hasOwnProperty(null as unknown as object, "x"), TypeError);
});

test("sortOn sorts by fields as AS3's Array.sortOn does: as strings by character code unless NUMERIC, ties broken by the next field", () => {
	const names = [{ name: "b" }, { name: "B" }, { name: "a" }];
	assert.equal(sortOn(names, "name"), names, "it sorts in place and returns the array");
	assert.deepEqual(names.map((r) => r.name), ["B", "a", "b"]);
	// Races.load sorts its races so.
	assert.deepEqual(sortOn([{ name: "b" }, { name: "C" }, { name: "a" }], "name", SortOptions.CASEINSENSITIVE).map((r) => r.name), ["a", "b", "C"]);
	// As strings, 10 sorts before 9; NUMERIC compares numbers. Player sorts race scores so, highest first.
	assert.deepEqual(sortOn([["x", 9], ["y", 10], ["z", 2]], "1").map((r) => r[1]), [10, 2, 9]);
	assert.deepEqual(sortOn([["x", 9], ["y", 10], ["z", 2]], "1", SortOptions.NUMERIC | SortOptions.DESCENDING).map((r) => r[0]), ["y", "x", "z"]);
	// PerkTree breaks ties in distance by id; options may also be one per field, as in InputManager.
	const perks = [{ distance: 2, id: 5 }, { distance: 1, id: 9 }, { distance: 2, id: 3 }];
	assert.deepEqual(sortOn(perks, ["distance", "id"], SortOptions.NUMERIC).map((p) => p.id), [9, 3, 5]);
	assert.deepEqual(sortOn(perks, ["distance", "id"], [SortOptions.NUMERIC, SortOptions.NUMERIC | SortOptions.DESCENDING]).map((p) => p.id), [9, 5, 3]);
	// "@name" reads an XML element's attribute, as DebugMenu sorts describeType's entries.
	const methods = [...XML.from(`<type><method name="b"/><method name="a"/></type>`).child("method")];
	assert.deepEqual(sortOn(methods, "@name").map((m) => String(m.attribute("name"))), ["a", "b"]);
});
