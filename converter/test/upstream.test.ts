// Checks against the real upstream sources.
//
// Needs an upstream CoCX checkout: set COCX_UPSTREAM to its folder (CI fetches
// the commit pinned in .github/workflows/ci.yml). Skipped otherwise.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { ENTRY_POINT, loadUpstream, type Corpus, type SourceFile } from "../corpus.ts";
import { convertFile, LOAD_ORDER_MODULE, loadOrderModule } from "../emit.ts";
import { tokenize } from "../lexer.ts";
import { Keyboard } from "../../src/as3/builtins.ts";
import { repairCmap } from "../../src/as3/embed.ts";
import { ErrorEvent, Event, IOErrorEvent, TextEvent } from "../../src/as3/flash/events.ts";
import { XML } from "../../src/as3/xml.ts";

const upstream = process.env.COCX_UPSTREAM;
const skip = !upstream && "set COCX_UPSTREAM to an upstream CoCX checkout";
let loaded: Corpus | undefined;
const corpus = (): Corpus => (loaded ??= loadUpstream(upstream!));

/**
 * Upstream files with real syntax errors. Nothing the game builds refers to
 * them (Flex compiles only classes reachable from the main class), which is
 * how upstream ships with them broken.
 */
const BROKEN_UPSTREAM = [
	"classes/Scenes/Combat/AbstractSummonMonster.as",
	"classes/Scenes/Combat/MonsterSummons/NPCSummons/AlchemicalElderRalthazul.as",
	"classes/Scenes/Combat/MonsterSummons/NPCSummons/CorruptedKaijuVenus.as",
	"classes/Scenes/Combat/MonsterSummons/NPCSummons/FeatheredBroodMBimboSophie.as",
	"classes/Scenes/Combat/MonsterSummons/NPCSummons/FinalFlamebearerEmber.as",
	"classes/Scenes/Combat/MonsterSummons/NPCSummons/FlameDragonKiha.as",
	"classes/Scenes/NPCs/JojoyScene.as",
];

test("every upstream file parses except the known-broken unused ones", { skip }, () => {
	assert.deepEqual(corpus().parseErrors.map((e) => e.path).sort(), BROKEN_UPSTREAM);
	assert.ok(corpus().files.size > 2000);
});

test("the files reachable from CoC.as are the game, without the unused ones", { skip }, () => {
	const reachable = corpus().reachableFrom(ENTRY_POINT);
	const paths = new Set([...reachable].map((f) => f.path));
	assert.ok(paths.has("classes/Scenes/Places/Bazaar.as"));
	assert.ok(paths.has("classes/Scenes/Places/Bazaar/Roxanne.as"), "reached through a field's type");
	assert.ok(!paths.has("classes/Scenes/NPCs/Preggocolypse.as"), "a scratch file of loose functions");
	assert.ok(![...paths].some((p) => p.includes("/MonsterSummons/")), "the unfinished summons package");
	// The broken files never got indexed, so references to them can't be followed. Make sure
	// nothing the game builds names one of their classes, imported or from the same package.
	const brokenClasses = new Set(BROKEN_UPSTREAM.map((p) => p.slice(p.lastIndexOf("/") + 1, -".as".length)));
	for (const f of reachable) {
		const used = tokenize(f.src).find((t) => t.type === "name" && brokenClasses.has(t.value));
		assert.equal(used, undefined, `${f.path} uses ${used?.value}, which doesn't parse`);
	}
});

test("every file the game builds converts to valid TypeScript with nothing left to convert by hand", { skip }, () => {
	const left: string[] = [];
	let files = 0;
	for (const file of corpus().reachableFrom(ENTRY_POINT)) {
		const converted = convertFile(corpus(), file);
		files++;
		for (const d of converted.diagnostics) left.push(`${file.path}:${d.line} ${d.message}`);
		assert.doesNotThrow(() => stripTypeScriptTypes(converted.code), file.path);
	}
	assert.equal(files, 1840);
	assert.deepEqual(left, []);
});

test("BaseContent.as converts, with an instance version of each static method and accessor", { skip }, () => {
	const converted = convertFile(corpus(), corpus().files.get("classes/BaseContent.as")!);
	assert.deepEqual(converted.diagnostics, []);
	assert.doesNotThrow(() => stripTypeScriptTypes(converted.code));
	for (const line of [
		"protected static outputText(output:string):void",
		"protected outputText(...args: Parameters<typeof BaseContent.outputText>) { return BaseContent.outputText(...args); }",
		"protected get player() { return BaseContent.player; }",
		"protected get flags() { return BaseContent.flags; }",
	]) assert.ok(converted.code.includes(line), `missing: ${line}`);
	assert.ok(!/get USEFATG_NORMAL/.test(converted.code), "static fields get no instance version");
});

test("the game has a load order: each file after its base class and what its static initializers use", { skip }, () => {
	const reachable = corpus().reachableFrom(ENTRY_POINT);
	const order = corpus().loadOrder(reachable);
	assert.equal(order.length, reachable.size);
	const position = new Map(order.map((f, i) => [f, i]));
	for (const f of order) {
		for (const dep of corpus().loadDependencies(f)) {
			if (position.has(dep)) assert.ok(position.get(dep)! < position.get(f)!, `${dep.path} must load before ${f.path}`);
		}
	}
	const at = (path: string): number => position.get(corpus().files.get(path)!)!;
	assert.ok(at("classes/internals/Utils.as") < at("classes/BaseContent.as"));
	assert.ok(at("classes/BaseContent.as") < at("classes/Scenes/Places/Bazaar.as"));
	assert.ok(at("classes/PerkType.as") < at("classes/PerkLib.as"), "PerkLib registers its perks into PerkType while loading");
});

test("the converted game loads through all.ts in Node", { skip }, async () => {
	const reachable = corpus().reachableFrom(ENTRY_POINT);
	const dir = mkdtempSync(join(tmpdir(), "cocx-upstream-"));
	try {
		cpSync(new URL("../../src/as3", import.meta.url), join(dir, "as3"), { recursive: true });
		for (const file of reachable) {
			const out = convertFile(corpus(), file);
			mkdirSync(dirname(join(dir, out.path)), { recursive: true });
			writeFileSync(join(dir, out.path), out.code);
		}
		writeFileSync(join(dir, LOAD_ORDER_MODULE), loadOrderModule(corpus(), reachable));
		// Upstream's PerkLib has two perks with the id "Hypersensitivity VI", which it reports while loading, as Flash does.
		const game = await import(pathToFileURL(join(dir, LOAD_ORDER_MODULE)).href);
		assert.equal(game.Races.HUMAN.name, "Human", "Races builds each race while loading");
	}
	finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("three classes wait for first use: two read the running game while loading, one creates an [Embed] image", { skip }, () => {
	const reachable = corpus().reachableFrom(ENTRY_POINT);
	const waiting = [...corpus().defs.values()].filter((d) => d.kind === "class" && reachable.has(d.file) && corpus().initializesOnFirstUse(d));
	assert.deepEqual(waiting.map((d) => d.fqn).sort(), [
		"classes.Scenes.Places.HeXinDao.AdventurerGuild", // [useables.IMPSKLL, ...] reads CoC.instance through BaseContent's static getter
		"classes.Scenes.SceneLib", // new Inventory(CoC.instance.saves)
		"coc.view.CoCButton", // new BorderImage((new ButtonBorderImage() as Bitmap).bitmapData, ...)
	]);
	const converted = convertFile(corpus(), corpus().files.get("classes/Scenes/SceneLib.as")!);
	assert.ok(converted.code.includes("static camp:Camp = lazy(() => (new Camp(/*campInitialize*/)));"));
	assert.ok(converted.code.includes("static { initOnFirstUse(SceneLib); }"));
});

// The six methods ported by hand in src/ must come out of the converter the
// same, token for token (comments and spacing aside). The hand port is checked
// by replaying a recorded playthrough, so matching it means the converted code
// would play the same.
const HAND_PORTED = ["findBazaar", "approachBazaarGuard", "enterTheBazaar", "initiateFightGuard", "winAgainstGuard", "enterTheBazaarAndMenu"];

/** The tokens of a method declaration, from its name to its closing brace. */
function methodTokens(tokens: string[], name: string): string[] {
	const start = tokens.findIndex((t, i) => t === name && tokens[i + 1] === "(" && tokens[i - 1] !== ".");
	assert.ok(start >= 0, `method ${name} not found`);
	let depth = 0;
	for (let i = tokens.indexOf("{", start); i < tokens.length; i++) {
		if (tokens[i] === "{") depth++;
		else if (tokens[i] === "}" && --depth === 0) return tokens.slice(start, i + 1);
	}
	throw new Error(`method ${name} never closes`);
}

/** Drop the `if (...) { ... }` statement that contains `marker`. */
function withoutIf(tokens: string[], marker: string): string[] {
	const at = tokens.indexOf(marker);
	let start = at;
	while (tokens[start] !== "if") start--;
	let depth = 0;
	for (let i = tokens.indexOf("{", at); i < tokens.length; i++) {
		if (tokens[i] === "{") depth++;
		else if (tokens[i] === "}" && --depth === 0) return [...tokens.slice(0, start), ...tokens.slice(i + 1)];
	}
	throw new Error("unbalanced braces");
}

test("every [Embed] the game builds converts, naming a file that exists in the checkout", { skip }, () => {
	const paths: string[] = [];
	for (const file of corpus().reachableFrom(ENTRY_POINT)) {
		if (!file.src.includes("[Embed")) continue;
		const converted = convertFile(corpus(), file);
		assert.deepEqual(converted.diagnostics.filter((d) => d.message.startsWith("[Embed]")), [], file.path);
		paths.push(...[...converted.code.matchAll(/\bembed\("([^"]*)"/g)].map((m) => m[1]));
	}
	assert.equal(paths.length, 323);
	// CI checks out only classes/, so the files are looked up in git's tree rather than on disk. Case counts, as on a web server.
	const tree = new Set(execFileSync("git", ["-C", upstream!, "ls-tree", "-r", "--name-only", "HEAD"], { encoding: "utf8", maxBuffer: 64 << 20 }).split("\n"));
	assert.deepEqual(paths.filter((p) => !tree.has(p)), []);
});

test("every Dictionary the game uses becomes a Map", { skip }, () => {
	// The files that might use one: those naming the type or a public member declared as one.
	const members = new Set<string>();
	for (const def of corpus().defs.values()) {
		if (def.kind !== "class") continue;
		for (const m of def.members.values()) if (!m.private && [m.type, m.fn?.returnType].some((t) => t?.name === "Dictionary")) members.add(m.name);
	}
	const usesOne = new RegExp(`\\b(?:Dictionary|${[...members].join("|")})\\b`);
	const left: string[] = [];
	for (const file of corpus().reachableFrom(ENTRY_POINT)) {
		if (!usesOne.test(file.src)) continue;
		for (const d of convertFile(corpus(), file).diagnostics) if (d.message.includes("Dictionary")) left.push(`${file.path}:${d.line} ${d.message}`);
	}
	assert.deepEqual(left, []);
	const code = (path: string) => convertFile(corpus(), corpus().files.get(path)!).code;
	assert.ok(code("classes/Scenes/Crafting/AlchemyExtraction.as").includes("var list:any[] = [...results.entries()];"));
	// An upstream bug, kept: a Dictionary has no length, so count() reads the entry named "length".
	assert.ok(code("classes/PerkManager.as").includes(`return this.perks.get("length");`));
});

test("class names convert, so saves find NPCs by the AS3 name a Flash save stored", { skip }, () => {
	const left: string[] = [];
	for (const file of corpus().reachableFrom(ENTRY_POINT)) {
		if (!/getQualifiedClassName|getDefinitionByName/.test(file.src)) continue;
		for (const d of convertFile(corpus(), file).diagnostics) if (/getQualifiedClassName|getDefinitionByName|"Class"/.test(d.message)) left.push(`${file.path}:${d.line} ${d.message}`);
	}
	assert.deepEqual(left, []);
	const celess = convertFile(corpus(), corpus().files.get("classes/Scenes/NPCs/CelessScene.as")!).code;
	assert.ok(celess.includes(`static { registerClass(CelessScene, "classes.Scenes.NPCs::CelessScene"); }`));
});

test("every E4X expression the game uses converts, and the XML files it loads parse", { skip }, () => {
	const left: string[] = [];
	for (const file of corpus().reachableFrom(ENTRY_POINT)) {
		if (!/\bXML|\.@|\w\.\.[\w*@]/.test(file.src)) continue;
		for (const d of convertFile(corpus(), file).diagnostics) if (/E4X|XML/.test(d.message)) left.push(`${file.path}:${d.line} ${d.message}`);
	}
	assert.deepEqual(left, []);
	// CI checks out only classes/, so the files are read from git, which fetches them on demand.
	const read = (path: string): string => execFileSync("git", ["-C", upstream!, "show", `HEAD:${path}`], { encoding: "utf8", maxBuffer: 16 << 20 });
	const model = XML.from(read("res/model.xml"));
	assert.equal(String(model.attribute("width")), "200", "CharView's model");
	assert.equal(model.descendants("cell").length(), 1698);
	assert.equal(XML.from(read("res/icons.xml")).child("aliases").child("alias").length(), 73, "IconLib's icons");
	assert.equal(XML.from(read("img/images.xml")).child("ImageList").child("ImageSet").length(), 571, "ImageManager's list");
	// IncludeStmt turns ignoreWhitespace off before it parses a story file.
	XML.ignoreWhitespace = false;
	try {
		assert.equal(String(XML.from(read("content/coc.xml")).elements().get(0)!.attribute("path")), "coc/NPC/teladreshops.xml");
		const shops = XML.from(read("content/coc/NPC/teladreshops.xml"));
		assert.equal(String(shops.attribute("name")), "teladreshops");
		assert.equal(shops.elements().length(), 4);
	}
	finally {
		XML.ignoreWhitespace = true;
	}
});

test("DefaultDict, the flags table, converts and reads unset flags as 0", { skip }, async () => {
	const converted = convertFile(corpus(), corpus().files.get("classes/DefaultDict.as")!);
	assert.deepEqual(converted.diagnostics, []);
	const js = stripTypeScriptTypes(converted.code).replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { DefaultDict } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
	const flags = new DefaultDict();
	assert.equal(flags[212], 0);
	flags[212]++;
	flags[211] = 1;
	assert.equal(flags[212], 1);
	flags[211] = 0;
	assert.equal(flags[211], 0, "setting the default back forgets the flag");
	assert.equal(flags.length, 3500, "Saves loops over flags up to MAX_FLAG_VALUE through length");
	assert.ok(12345 in flags);
});

test("Enum, the base of every enum class, converts with nothing left by hand", { skip }, () => {
	assert.deepEqual(convertFile(corpus(), corpus().files.get("classes/Enum.as")!).diagnostics, []);
});

test("ControlBindings, whose quick-load hotkeys read the save slots, converts with nothing left by hand", { skip }, () => {
	assert.deepEqual(convertFile(corpus(), corpus().files.get("classes/ControlBindings.as")!).diagnostics, []);
});

test("IncludeStmt, which loads the story files a story includes, converts with nothing left by hand", { skip }, () => {
	assert.deepEqual(convertFile(corpus(), corpus().files.get("coc/xxc/stmts/IncludeStmt.as")!).diagnostics, []);
});

test("no file the game builds reports navigateToURL or URLRequest", { skip }, () => {
	const left: string[] = [];
	for (const file of corpus().reachableFrom(ENTRY_POINT)) {
		if (!/\b(navigateToURL|URLRequest)\b/.test(file.src)) continue;
		for (const d of convertFile(corpus(), file).diagnostics) if (/"(navigateToURL|URLRequest)"/.test(d.message)) left.push(`${file.path}:${d.line} ${d.message}`);
	}
	assert.deepEqual(left, []);
});

test("DebugInfo, which prints the security sandbox, converts with nothing left, and no file the game builds reports Security", { skip }, () => {
	assert.deepEqual(convertFile(corpus(), corpus().files.get("classes/display/DebugInfo.as")!).diagnostics, []);
	const left: string[] = [];
	for (const file of corpus().reachableFrom(ENTRY_POINT)) {
		if (!/\bSecurity\b/.test(file.src)) continue;
		for (const d of convertFile(corpus(), file).diagnostics) if (/"Security"/.test(d.message)) left.push(`${file.path}:${d.line} ${d.message}`);
	}
	assert.deepEqual(left, []);
});

test("EngineCore, whose clone copies through a ByteArray, converts with nothing left, and no file the game builds reports ByteArray", { skip }, () => {
	assert.deepEqual(convertFile(corpus(), corpus().files.get("classes/EngineCore.as")!).diagnostics, []);
	const left: string[] = [];
	for (const file of corpus().reachableFrom(ENTRY_POINT)) {
		if (!/\bByteArray\b/.test(file.src)) continue;
		for (const d of convertFile(corpus(), file).diagnostics) if (/"ByteArray"/.test(d.message)) left.push(`${file.path}:${d.line} ${d.message}`);
	}
	assert.deepEqual(left, []);
});

test("GamedataExporter, which saves its export as a file, converts with nothing left, and no file the game builds reports FileReference", { skip }, () => {
	assert.deepEqual(convertFile(corpus(), corpus().files.get("classes/internals/GamedataExporter.as")!).diagnostics, []);
	const left: string[] = [];
	for (const file of corpus().reachableFrom(ENTRY_POINT)) {
		if (!/\bFileReference\b/.test(file.src)) continue;
		for (const d of convertFile(corpus(), file).diagnostics) if (/"FileReference"/.test(d.message)) left.push(`${file.path}:${d.line} ${d.message}`);
	}
	assert.deepEqual(left, []);
});

test("CoC's registerClassAlias calls convert, so a CockTypesEnum in a save's flags reads back as one, as in Flash", { skip }, async () => {
	const coc = convertFile(corpus(), corpus().files.get("classes/CoC.as")!);
	assert.deepEqual(coc.diagnostics.filter((d) => d.message.includes(`"registerClassAlias"`)), []);
	assert.ok(coc.code.includes(`registerClassAlias("CockTypesEnum", CockTypesEnum);`));
	// The converted enum classes, with Enum standing in for the load-order module CockTypesEnum imports it from.
	const moduleUrl = (path: string, all = "") => `data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(convertFile(corpus(), corpus().files.get(path)!).code)
		.replaceAll(`"../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`).replaceAll(`"../all.ts"`, `"${all}"`))}`;
	const { CockTypesEnum } = await import(moduleUrl("classes/CockTypesEnum.as", moduleUrl("classes/Enum.as")));
	const { ByteArray, isType, registerClassAlias } = await import("../../src/as3/builtins.ts");
	registerClassAlias("CockTypesEnum", CockTypesEnum);

	// LatexGirl sets flags[GOO_DICK_TYPE] = CockTypesEnum.DOG, and saveGameObject stores the flags as they are.
	// Flash writes it as the alias, then Enum.writeExternal's index.
	const dog = [0x0a, 0x07, 0x1b, ...new TextEncoder().encode("CockTypesEnum"), 0, 0, 0, CockTypesEnum.DOG.Index];
	const written = new ByteArray();
	written.writeObject(CockTypesEnum.DOG);
	written.position = 0;
	assert.deepEqual(Array.from({ length: written.length }, () => written.readUnsignedByte()), dog);
	written.position = 0;
	const loaded = written.readObject();
	assert.ok(isType(loaded, CockTypesEnum), "loadGameObject keeps a flag that is a CockTypesEnum, instead of resetting the goo girl's to human");
	assert.equal(loaded.Index, CockTypesEnum.DOG.Index);
});

test("CockTypesEnum, which loads each cock in a save, converts, and no file the game builds still calls a class without new", { skip }, () => {
	assert.deepEqual(convertFile(corpus(), corpus().files.get("classes/CockTypesEnum.as")!).diagnostics, []);
	// AS3's cast `Foo(x)`: a class name called, not after `new`, `.` or `function`, nor in metadata such as `[Event(name="draw")]`.
	const castsIn = (file: SourceFile, code: string): string[] => {
		const tokens = tokenize(code);
		return tokens.flatMap((t, i) => t.type === "name" && tokens[i + 1]?.value === "(" && !["new", ".", "function", "["].includes(tokens[i - 1]?.value)
			&& corpus().resolveClass(t.value, file) ? [`${file.path} ${t.value}`] : []);
	};
	const left: string[] = [];
	let found = 0;
	for (const file of corpus().reachableFrom(ENTRY_POINT)) {
		const casts = castsIn(file, file.src);
		if (!casts.length) continue;
		found += casts.length;
		// The AS3 lexer doesn't read a JavaScript private name such as #bound; only the casts matter here.
		left.push(...castsIn(file, convertFile(corpus(), file).code.replaceAll("#", "_")));
	}
	assert.equal(found, 7,"CockTypesEnum's two, Saves' FileReference, MainView's ComboBox and List's three ListItems");
	assert.deepEqual(left, []);
});

test("every Keyboard key code the game names is in the runtime helper", { skip }, () => {
	const left: string[] = [];
	for (const file of corpus().reachableFrom(ENTRY_POINT)) {
		if (!/\bKeyboard\b/.test(file.src)) continue;
		for (const d of convertFile(corpus(), file).diagnostics) if (d.message.includes(`"Keyboard"`)) left.push(`${file.path}:${d.line} ${d.message}`);
		for (const [, name] of file.src.matchAll(/\bKeyboard\.(\w+)/g)) if (!(name in Keyboard)) left.push(`${file.path}: Keyboard.${name}`);
	}
	assert.deepEqual(left, []);
});

test("no file the game builds reports Event, TextEvent, ErrorEvent or IOErrorEvent, and every constant it names on them is in the runtime helper", { skip }, () => {
	const events: Record<string, object> = { Event, TextEvent, ErrorEvent, IOErrorEvent };
	const left: string[] = [];
	for (const file of corpus().reachableFrom(ENTRY_POINT)) {
		if (!/\b(Event|TextEvent|ErrorEvent|IOErrorEvent)\b/.test(file.src)) continue;
		for (const d of convertFile(corpus(), file).diagnostics) if (/"(Event|TextEvent|ErrorEvent|IOErrorEvent)"/.test(d.message)) left.push(`${file.path}:${d.line} ${d.message}`);
		for (const [, cls, name] of file.src.matchAll(/\b(Event|TextEvent|ErrorEvent|IOErrorEvent)\.([A-Z_]+)\b/g)) if (!(name in events[cls])) left.push(`${file.path}: ${cls}.${name}`);
	}
	assert.deepEqual(left, []);
});

test("converted Bazaar.as matches the hand port", { skip }, () => {
	const converted = convertFile(corpus(), corpus().files.get("classes/Scenes/Places/Bazaar.as")!);
	assert.deepEqual(converted.diagnostics, [], "nothing in Bazaar.as is left to convert by hand");
	assert.doesNotThrow(() => stripTypeScriptTypes(converted.code));

	const handPort = readFileSync(new URL("../../src/classes/Scenes/Places/Bazaar.ts", import.meta.url), "utf8");
	// The hand port's placeholder methods start here; one of them uses a template literal the AS3 lexer doesn't read.
	const handTokens = tokenize(handPort.slice(0, handPort.indexOf("// ---- Defined further down"))).map((t) => t.value);
	const convertedTokens = tokenize(converted.code).map((t) => t.value);
	for (const name of HAND_PORTED) {
		let ours = methodTokens(convertedTokens, name);
		// The prototype has no Tel'Adre, so the hand port leaves out the Niamh button.
		if (name === "enterTheBazaarAndMenu") ours = withoutIf(ours, "NIAMH_STATUS");
		assert.deepEqual(ours.join(" "), methodTokens(handTokens, name).join(" "), `${name} differs from the hand port`);
	}
});

test("repairCmap fixes the cmap Chrome rejects in upstream's button font, and nothing else", { skip }, () => {
	const original = new Uint8Array(readFileSync(join(upstream!, "res/ui/Shrewsbury-Titling_Bold.ttf")));
	const font = original.slice();
	repairCmap(font);
	const v = new DataView(font.buffer);
	const record = [...Array(v.getUint16(4)).keys()].map((i) => 12 + i * 16).find((o) => v.getUint32(o) === 0x636d6170)!;
	const cmap = v.getUint32(record + 8);
	const sub = cmap + v.getUint32(cmap + 16); // the second subtable, Windows' format 4
	assert.equal(v.getUint16(sub), 4);
	const segX2 = v.getUint16(sub + 6);
	assert.deepEqual([segX2, v.getUint16(sub + 8), v.getUint16(sub + 10), v.getUint16(sub + 12)], [4, 4, 1, 0], "2 segments: searchRange 4, entrySelector 1, rangeShift 0");
	assert.deepEqual([v.getInt16(sub + 14 + 3 * segX2), v.getUint16(sub + 14 + 4 * segX2)], [1, 0], "0xFFFF maps to the missing glyph");
	const changed = original.reduce((n, b, i) => n + (b === font[i] ? 0 : 1), 0);
	assert.equal(changed, 5, "searchRange's low byte, and the last segment's idDelta and idRangeOffset");
});
