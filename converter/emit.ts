/**
 * Converts one AS3 file to TypeScript by editing its original text, so
 * comments, strings and layout come through unchanged. Constructs it can't
 * convert yet become diagnostics; the corpus-wide count of those is the
 * converter's progress measure.
 */
import { posix } from "node:path";
import type * as A from "./ast.ts";
import { classMembers, isConstantInit, isSuperCall, type ClassInfo, type Corpus, type Def, type MemberInfo, type SourceFile } from "./corpus.ts";
import { lineCol } from "./lexer.ts";

export interface Diagnostic {
	line: number;
	col: number;
	message: string;
}

export interface Converted {
	/** Output path under the TypeScript source root, such as "classes/Player.ts". */
	path: string;
	code: string;
	diagnostics: Diagnostic[];
}

/** Hand-written runtime helpers, as paths under the TypeScript source root (`src/`). */
const COERCE = "as3/coerce.ts";
const BUILTINS = "as3/builtins.ts";
const CONSTRUCT = "as3/construct.ts";
const HELPERS = new Map([
	["int", COERCE], ["uint", COERCE], ["bindMethods", BUILTINS], ["isType", BUILTINS], ["asType", BUILTINS], ["cast", BUILTINS], ["eachValue", BUILTINS],
	["trace", BUILTINS], ["CONFIG", BUILTINS], ["defineInterface", BUILTINS], ["implementInterfaces", BUILTINS], ["embed", "as3/embed.ts"],
	["registerClass", BUILTINS], ["getQualifiedClassName", BUILTINS], ["getDefinitionByName", BUILTINS], ["describeType", BUILTINS],
	["IllegalOperationError", BUILTINS], ["ArgumentError", BUILTINS], ["NumberFormatter", BUILTINS], ["Log", BUILTINS], ["ILogger", BUILTINS], ["TraceTarget", BUILTINS],
	["LogEventLevel", BUILTINS], ["Proxy", BUILTINS], ["IExternalizable", BUILTINS], ["IDataInput", BUILTINS], ["IDataOutput", BUILTINS],
	["Keyboard", BUILTINS], ["SharedObject", BUILTINS], ["URLRequest", BUILTINS], ["navigateToURL", BUILTINS], ["Security", BUILTINS], ["ByteArray", BUILTINS], ["registerClassAlias", BUILTINS],
	["lazy", "as3/statics.ts"], ["initOnFirstUse", "as3/statics.ts"], ["firstUse", "as3/statics.ts"], ["XML", "as3/xml.ts"], ["XMLList", "as3/xml.ts"],
	["FIELDS", CONSTRUCT], ["initFields", CONSTRUCT], ["beforeSuper", CONSTRUCT], ["standIn", CONSTRUCT],
	["sortOn", BUILTINS], ["SortOptions", BUILTINS], ["hasOwnProperty", BUILTINS],
]);

/** The generated module every converted file imports game definitions from; its order is the load order. */
export const LOAD_ORDER_MODULE = "all.ts";
/** The generated module listing the files static `[Embed]` fields name; see embeddedFilesModule. */
export const EMBEDDED_FILES_MODULE = "embedded.ts";
/**
 * AS3 names the converter maps to a helper of the same name. ILogger, IExternalizable, IDataInput and IDataOutput
 * are types only, so they're not here: see mapType.
 */
const AS3_GLOBAL_HELPERS = new Set(["int", "uint", "trace", "getQualifiedClassName", "getDefinitionByName", "describeType", "XML", "XMLList",
	"IllegalOperationError", "ArgumentError", "NumberFormatter", "Log", "TraceTarget", "LogEventLevel", "Proxy", "Keyboard", "SharedObject", "URLRequest", "navigateToURL", "Security", "ByteArray", "registerClassAlias"]);
/** The helper classes that `Foo(x)` casts to. Calling an Error class creates one instead, as in JavaScript, and XML(x) converts. */
const CAST_HELPERS = new Set(["NumberFormatter", "TraceTarget", "Proxy", "Keyboard", "SharedObject", "URLRequest", "Security", "ByteArray"]);
/** The options of AS3's Array.sortOn that upstream uses, which SortOptions in src/as3/builtins.ts has. */
const SORT_OPTIONS = new Set(["CASEINSENSITIVE", "DESCENDING", "NUMERIC"]);

/**
 * The E4X methods of XML and XMLList (src/as3/xml.ts), by the type they return.
 * On a value typed XML or XMLList, any other name is its children: `x.item` is `x.child("item")`.
 */
const E4X_METHODS = new Map([
	["attribute", "XMLList"], ["attributes", "XMLList"], ["child", "XMLList"], ["children", "XMLList"], ["elements", "XMLList"],
	["descendants", "XMLList"], ["text", "XMLList"], ["parent", "XML"], ["copy", "XML"], ["localName", "String"], ["name", "String"],
	["nodeKind", "String"], ["toString", "String"], ["toXMLString", "String"], ["length", "int"], ["contains", "Boolean"],
	["hasSimpleContent", "Boolean"],
]);

function isE4X(t: Ty): boolean {
	return t === "XML" || t === "XMLList";
}

/** Fine as AS3 variable names, but not as JavaScript strict-mode bindings. They get a trailing "_". */
const STRICT_RESERVED = new Set(["let", "yield", "await", "enum", "implements", "package", "private", "protected", "public", "static", "interface"]);

/**
 * Classes whose static methods and accessors also become instance members.
 * Scenes call BaseContent's statics without a prefix about 250,000 times from
 * instance code, which becomes `this.x`. But static code uses them too (837
 * times) and a few classes outside the hierarchy write `BaseContent.x`, so
 * the static stays and the instance member forwards to it. Static fields
 * stay static only: as instance fields, each scene would get its own copy of
 * shared state.
 */
const FORWARDED_STATICS = new Set(["classes.BaseContent"]);

function isForwarded(m: MemberInfo): boolean {
	return m.static && !m.private && (m.kind === "method" || m.kind === "accessor") && FORWARDED_STATICS.has(m.owner.fqn);
}

/** AS3 top-level names that mean the same thing in JavaScript. */
const JS_GLOBALS = new Set([
	"Math", "Number", "String", "Boolean", "Array", "Object", "Date", "RegExp", "Error", "TypeError",
	"RangeError", "ReferenceError", "SyntaxError", "EvalError", "JSON", "isNaN", "isFinite", "parseInt",
	"parseFloat", "encodeURI", "encodeURIComponent", "decodeURI", "decodeURIComponent", "escape",
	"unescape", "NaN", "Infinity", "undefined", "Function",
	// flash.utils, with the same arguments: a function, a delay in ms, and what to call it with.
	"setTimeout",
]);

/**
 * AS3 built-in types and their TypeScript spelling. `int` and `uint` stay as imported aliases.
 * flash.utils.Dictionary is a Map: both look keys up by identity, where an object would turn
 * them into strings. Its reads and writes are rewritten; see dictionaryWrite.
 * shortcut: a Map keeps 1 and "1" apart, where AS3 makes them one entry. Each upstream Dictionary
 * uses keys of one type; one that mixes them needs a Map subclass that normalizes keys as AS3 does.
 */
const TYPE_NAMES = new Map([
	["*", "any"], ["void", "void"], ["Number", "number"], ["Boolean", "boolean"], ["String", "string"],
	["Object", "any"], ["Array", "any[]"], ["Function", "Function"], ["Class", "any"], ["Date", "Date"],
	["RegExp", "RegExp"], ["Error", "Error"], ["Dictionary", "Map<any, any>"],
]);

const BUILTIN_TYPES = new Set(["int", "uint", "Number", "Boolean", "String", "Object", "Array", "Function", "Class", "*", "void", "Date", "RegExp", "Error", "Dictionary", "XML", "XMLList"]);

/** Utils functions that list an object's entries with for-in and o[k], and the Map method that lists a Dictionary's. */
const UTILS_FILE = "classes/internals/Utils.as";
const MAP_READERS = new Map([["keys", "keys"], ["values", "values"], ["objectEntries", "entries"]]);

/** A resolved type: an AS3 built-in type name, a class, or unknown. */
type Ty = string | ClassInfo | null;

interface Scope {
	vars: Map<string, A.TypeRef | null>;
	parent: Scope | null;
}

interface Ctx {
	cls: ClassInfo | null;
	isStatic: boolean;
	scope: Scope | null;
	/** Return type of the enclosing function, for coercing `return` values. */
	returnType: A.TypeRef | null;
	/** Position just inside the enclosing function body's `{`, where hoisted defaults go. */
	bodyStart: number;
	/** Just inside the body of the method whose `this` is the instance; arrow functions share it. */
	methodStart: number;
	/**
	 * Set inside a nested `function`, whose own `this` is not the instance.
	 * Members are reached through `self`, declared at the start of the method.
	 */
	alias: SelfAlias | null;
	/** Code before super() that computes its arguments from the instance, which reaches the stand-in `early` instead; see constructorStart. */
	early: A.Span[];
}

interface SelfAlias {
	at: number;
	used: boolean;
}

export function convertFile(corpus: Corpus, file: SourceFile): Converted {
	return new Emitter(corpus, file).run();
}

/**
 * Whether a value of type `value` stored into a slot of type `slot` needs
 * wrapping in int() or uint(). AS3 converts silently on assignment to an
 * int-typed variable, field, parameter or return value; JavaScript doesn't.
 */
export function needsIntCoercion(slot: Ty, value: Ty): boolean {
	if (slot !== "int" && slot !== "uint") return false;
	if (value === slot) return false;
	// shortcut: a uint above 2^31 stored in an int would wrap negative; game values never get that big. Revisit if a save editor allows it.
	if (slot === "int" && value === "uint") return false;
	return true;
}

function isIntTy(t: Ty): boolean {
	return t === "int" || t === "uint";
}

interface Edit {
	start: number;
	end: number;
	text: string;
	seq: number;
}

class Edits {
	private list: Edit[] = [];
	private seq = 0;

	replace(start: number, end: number, text: string): void {
		this.list.push({ start, end, text, seq: this.seq++ });
	}

	insert(pos: number, text: string): void {
		this.replace(pos, pos, text);
	}

	/** The output for src[start, end), with the edits inside that range applied and removed from the list. */
	take(src: string, start: number, end: number): string {
		const inside: Edit[] = [];
		const rest: Edit[] = [];
		for (const e of this.list) (e.start >= start && e.end <= end ? inside : rest).push(e);
		this.list = rest;
		return applyEdits(src, inside, start, end);
	}

	apply(src: string): string {
		return applyEdits(src, this.list, 0, src.length);
	}
}

function applyEdits(src: string, edits: Edit[], start: number, end: number): string {
	// Insertions at a position go before a replacement starting there; otherwise keep the order they were made in.
	const sorted = [...edits].sort((a, b) => a.start - b.start || (a.end - a.start === 0 ? 0 : 1) - (b.end - b.start === 0 ? 0 : 1) || a.seq - b.seq);
	let out = "";
	let cursor = start;
	for (const e of sorted) {
		if (e.start < cursor) throw new Error(`Converter bug: overlapping edits at ${e.start}`);
		out += src.slice(cursor, e.start) + e.text;
		cursor = e.end;
	}
	return out + src.slice(cursor, end);
}

/** Visit every AST node below `node`, without entering nested functions when `intoFunctions` is false. */
function walk(node: unknown, visit: (n: any) => void, intoFunctions: boolean): void {
	if (Array.isArray(node)) {
		for (const child of node) walk(child, visit, intoFunctions);
		return;
	}
	if (!node || typeof node !== "object") return;
	const n = node as { kind?: string };
	if (n.kind) visit(n);
	if (!intoFunctions && (n.kind === "Function" || n.kind === "FunctionDecl")) return;
	for (const value of Object.values(n)) if (value && typeof value === "object") walk(value, visit, intoFunctions);
}

class Emitter {
	private readonly corpus: Corpus;
	private readonly file: SourceFile;
	private readonly src: string;
	private readonly edits = new Edits();
	private readonly diagnostics: Diagnostic[] = [];
	/** The class being converted's members defined under a CONFIG flag, with the flag; see configured. */
	private readonly configNames = new Map<string, string>();
	/** Module path under src/ → local name → the name the module exports it as, and whether it's a value or type-only import. */
	private readonly imports = new Map<string, Map<string, { exported: string; mode: "value" | "type" }>>();
	private readonly outPath: string;
	private readonly aliases = new Map<number, SelfAlias>();
	/** Class names that reach a member, as `X.y`, or are created, as `new X`, rather than used as a value; see ident. */
	private readonly reached = new WeakSet<A.Expr>();
	/** The class's instance fields' values, which go into its [FIELDS]() method; see earlyField. */
	private fieldValues: { lines: string[]; after: number; indent: string } | null = null;

	constructor(corpus: Corpus, file: SourceFile) {
		this.corpus = corpus;
		this.file = file;
		this.src = file.src;
		this.outPath = file.path.replace(/\.as$/, ".ts");
	}

	run(): Converted {
		const src = this.src;
		if (src.charCodeAt(0) === 0xfeff) this.edits.replace(0, 1, "");
		let header: { start: number; end: number } | null = null;
		for (const item of this.file.program.items) {
			if (item.kind === "Package") {
				header = { start: item.start, end: item.bodyStart + 1 };
				this.edits.replace(item.bodyEnd, item.end, "");
				for (const def of item.body) this.definition(def, null, true);
			}
			else this.definition(item, null, false);
		}
		for (const alias of this.aliases.values()) if (alias.used) this.edits.insert(alias.at, " const self = this;");
		const importBlock = this.importBlock();
		if (header) this.edits.replace(header.start, header.end, importBlock);
		else this.edits.insert(src.charCodeAt(0) === 0xfeff ? 1 : 0, importBlock);
		let code: string;
		try {
			code = this.edits.apply(src);
		}
		catch (error) {
			this.diag(0, (error as Error).message);
			code = src;
		}
		// A few upstream files end in a stray control character that TypeScript rejects.
		code = code.replace(/[\u0000-\u0008\u000e-\u001f]+(\s*)$/, "$1");
		return { path: this.outPath, code, diagnostics: this.diagnostics };
	}

	// ---- Bookkeeping ----

	private diag(pos: number, message: string): void {
		const { line, col } = lineCol(this.src, pos);
		this.diagnostics.push({ line, col, message });
	}

	private useModule(module: string, name: string, mode: "value" | "type", exported = name): void {
		const names = this.imports.get(module) ?? new Map<string, { exported: string; mode: "value" | "type" }>();
		if (names.get(name)?.mode !== "value") names.set(name, { exported, mode });
		this.imports.set(module, names);
	}

	/**
	 * Game definitions are imported from all.ts, never from their own file; see loadOrderModule. A Flash or Flex
	 * definition is imported from its package's hand-written module, as flash.display.Sprite is from as3/flash/display.ts.
	 */
	private useDef(def: Def, mode: "value" | "type"): void {
		if (def.file === this.file) return;
		if (def.file.platform) this.useModule(`as3/${def.fqn.split(".").slice(0, -1).join("/")}.ts`, def.name, mode);
		else this.useModule(LOAD_ORDER_MODULE, def.name, mode, this.corpus.exportName(def));
	}

	private useHelper(name: string, mode: "value" | "type" = "value"): string {
		this.useModule(HELPERS.get(name)!, name, mode);
		return name;
	}

	private importBlock(): string {
		const lines: string[] = [];
		const fromDir = posix.dirname(this.outPath);
		for (const module of [...this.imports.keys()].sort()) {
			const names = [...this.imports.get(module)!].sort(([a], [b]) => a.localeCompare(b));
			let rel = posix.relative(fromDir, module);
			if (!rel.startsWith(".")) rel = "./" + rel;
			const allTypes = names.every(([, { mode }]) => mode === "type");
			const list = names.map(([name, { exported, mode }]) => `${mode === "type" && !allTypes ? "type " : ""}${exported === name ? name : `${exported} as ${name}`}`).join(", ");
			lines.push(`import ${allTypes ? "type " : ""}{ ${list} } from "${rel}";`);
		}
		return lines.length ? lines.join("\n") + "\n" : "";
	}

	/** Remove a whole line if `span` is the only thing on it, otherwise just the span. */
	private removeLine(span: A.Span): void {
		let { start, end } = span;
		const src = this.src;
		let s = start;
		while (s > 0 && (src[s - 1] === " " || src[s - 1] === "\t")) s--;
		let e = end;
		while (e < src.length && (src[e] === " " || src[e] === "\t")) e++;
		if ((s === 0 || src[s - 1] === "\n") && (src[e] === "\n" || src[e] === "\r" || e === src.length)) {
			start = s;
			end = src[e] === "\r" ? e + 2 : e + 1;
		}
		this.edits.replace(start, Math.min(end, src.length), "");
	}

	private skipSpace(pos: number): number {
		while (pos < this.src.length && /\s/.test(this.src[pos])) pos++;
		return pos;
	}

	// ---- Types ----

	private mapType(t: A.TypeRef): string {
		const builtin = TYPE_NAMES.get(t.name);
		if (builtin) return builtin;
		if (t.name === "Vector" || t.name === "__AS3__.vec.Vector") return `${t.args[0] ? this.mapType(t.args[0]) : "any"}[]`;
		const def = this.corpus.resolve(t.name, this.file);
		if (def?.kind === "class") {
			this.useDef(def, "type");
			return def.name;
		}
		// int, uint, and the Flash and Flex types a helper stands in for, such as XML and ILogger.
		if (HELPERS.has(t.name)) return this.useHelper(t.name, "type");
		this.diag(t.start, `Unknown type "${t.name}"`);
		return "any";
	}

	private replaceType(t: A.TypeRef): void {
		this.edits.replace(t.start, t.end, this.mapType(t));
	}

	private resolveTy(ref: A.TypeRef | null, file: SourceFile): Ty {
		if (!ref) return null;
		if (BUILTIN_TYPES.has(ref.name)) return ref.name;
		return this.corpus.resolveClass(ref, file);
	}

	private defaultValue(t: A.TypeRef | null): string | null {
		if (!t || t.name === "*") return null;
		switch (t.name) {
			case "int":
			case "uint":
				return "0";
			case "Number":
				return "NaN";
			case "Boolean":
				return "false";
			default:
				return "null";
		}
	}

	// ---- Definitions ----

	private definition(d: A.Definition, cls: ClassInfo | null, inPackage: boolean): void {
		switch (d.kind) {
			case "Import":
			case "UseNamespace":
				this.removeLine(d);
				return;
			case "ConfigMembers":
				// Imports are regenerated from the names used, so a block of only imports just goes.
				if (d.members.every((m) => m.kind === "Import")) {
					this.removeLine(d);
					return;
				}
				this.edits.replace(d.start, d.bodyStart + 1, `/* CONFIG::${d.name} { */`);
				for (const m of d.members) {
					this.configured(m, d.name);
					this.definition(m, cls, inPackage);
				}
				this.edits.replace(d.bodyEnd, d.end, "/* } */");
				return;
			case "Namespace":
				this.diag(d.start, "Namespace declarations are not converted yet");
				return;
			case "Class":
				this.classDecl(d, inPackage);
				return;
			case "Method":
				if (cls) this.method(d, cls);
				else this.packageFunction(d, inPackage);
				return;
			case "Field":
				if (cls) this.field(d, cls);
				else this.packageVar(d, inPackage);
				return;
			case "StaticInit":
				if (cls && this.corpus.initializesOnFirstUse(cls) && !this.corpus.runsAtLoad(cls, d)) this.diag(d.start, "Static statements that read the running game or statics waiting for first use are not converted yet");
				this.statement(d.stmt, this.ctx(cls, true), false);
				// Statements in an AS3 class body run once when the class loads: a TypeScript static block.
				if (cls) this.edits.replace(d.start, d.end, `static { ${this.edits.take(this.src, d.start, d.end)} }`);
		}
	}

	private ctx(cls: ClassInfo | null, isStatic: boolean): Ctx {
		return { cls, isStatic, scope: null, returnType: null, bodyStart: 0, methodStart: 0, alias: null, early: [] };
	}

	private attributes(d: A.ClassDecl | A.MethodDef | A.FieldDef, embedded = false): void {
		for (const m of d.metadata) {
			const text = this.src.slice(m.start, m.end);
			if (text.startsWith("[Embed") && !embedded) this.diag(m.start, "[Embed] assets are not converted yet");
			this.edits.replace(m.start, m.end, `/* ${text.replaceAll("*/", "* /")} */`);
		}
		if (d.config) {
			this.configured(d, d.config.name);
			this.edits.replace(d.config.start, d.config.end, `/* CONFIG::${d.config.name} */`);
		}
	}

	/**
	 * AS3 compiles a definition under `CONFIG::flag` only when the flag is
	 * set. Here it always exists, as the corpus already assumes, and the
	 * statement-level `if (CONFIG.flag)` blocks that use it decide whether it
	 * runs. That holds only while declaring it runs nothing, and while no name
	 * is defined under two flags, which would keep both definitions.
	 */
	private configured(d: A.Definition, flag: string): void {
		if (d.kind === "StaticInit" || (d.kind === "Field" && d.decl.decls.some((v) => v.init))) {
			this.diag(d.start, `Code that runs only under CONFIG::${flag} is not converted yet`);
		}
		const isStatic = (d.kind === "Method" || d.kind === "Field") && d.modifiers.some((m) => m.name === "static");
		const names = d.kind === "Method" ? [[d.fn.name?.name ?? "", d.fn.accessor ?? ""]] : d.kind === "Field" ? d.decl.decls.map((v) => [v.name.name, ""]) : [];
		for (const [name, accessor] of names) {
			const key = `${isStatic ? "static " : ""}${accessor} ${name}`;
			const other = this.configNames.get(key);
			if (other !== undefined && other !== flag) this.diag(d.start, `"${name}" defined under both CONFIG::${other} and CONFIG::${flag} is not converted yet`);
			this.configNames.set(key, flag);
		}
	}

	/** TypeScript modifiers in the order TypeScript requires. `public`, `internal` and `final` are dropped. */
	private modifiers(mods: A.Name[], readonly: boolean, override = false): string {
		const names = new Set(mods.map((m) => m.name));
		if (override) names.add("override");
		for (const m of mods) {
			// flash_proxy marks a Proxy subclass's handlers, which the Proxy helper calls as plain methods.
			if (!["public", "private", "protected", "internal", "static", "override", "final", "native", "virtual", "dynamic", "flash_proxy"].includes(m.name)) {
				this.diag(m.start, `Namespace modifier "${m.name}" was dropped`);
			}
		}
		const out: string[] = [];
		if (names.has("private")) out.push("private");
		else if (names.has("protected")) out.push("protected");
		if (names.has("static")) out.push("static");
		if (names.has("override")) out.push("override");
		if (readonly) out.push("readonly");
		return out.join(" ");
	}

	private classDecl(c: A.ClassDecl, inPackage: boolean): void {
		const info = (inPackage ? this.corpus.defs.get(this.file.pkg ? `${this.file.pkg}.${c.name.name}` : c.name.name) : this.file.privateDefs.get(c.name.name)) as ClassInfo;
		this.attributes(c);
		this.configNames.clear();
		const headStart = c.modifiers[0]?.start ?? c.keyword.start;
		this.edits.replace(headStart, c.keyword.end, `${inPackage ? "export " : ""}${c.interface ? "interface" : "class"}`);
		// First in the body, so the name exists before the class's static initializers run; see registerClass.
		// File-private classes get none: AS3 names them with a number the compiler picks.
		if (inPackage && !c.interface) {
			const as3Name = this.file.pkg ? `${this.file.pkg}::${c.name.name}` : c.name.name;
			this.edits.insert(c.bodyStart + 1, ` static { ${this.useHelper("registerClass")}(${c.name.name}, ${JSON.stringify(as3Name)}); }`);
		}
		// AS3 keeps a method's instance when code takes the method as a value; see bindMethods. A game base class does it for its subclasses.
		if (!c.interface && info && this.isGameRoot(c) && this.corpus.hasInstanceMethods(info)) this.edits.insert(c.bodyStart + 1, ` #bound = ${this.useHelper("bindMethods")}(this, ${c.name.name});`);
		// AS3 sets a subclass's fields before its base class's constructor runs; see src/as3/construct.ts. After #bound, so they can hold bound methods.
		if (!c.interface && info && this.isGameRoot(c) && this.corpus.hasEarlySubclass(info)) this.edits.insert(c.bodyStart + 1, ` #fields = ${this.useHelper("initFields")}(this, ${c.name.name});`);
		// Interfaces are values too, for `is` and `as`: see defineInterface in src/as3/builtins.ts.
		const bases: string[] = [];
		for (const t of c.extends) {
			// Every AS3 class extends Object anyway. In JavaScript the clause would need a super() call, which constructors get only for a game base class.
			if (t.name === "Object") {
				this.edits.replace(c.name.end, t.end, "");
				continue;
			}
			const def = this.corpus.resolve(t.name, this.file);
			if (def?.kind === "class") {
				this.useDef(def, "value");
				this.edits.replace(t.start, t.end, def.name);
				bases.push(def.name);
			}
			else if (AS3_GLOBAL_HELPERS.has(t.name)) this.edits.replace(t.start, t.end, this.useHelper(t.name));
			else this.diag(t.start, `Unknown base class "${t.name}"`);
		}
		const implemented: string[] = [];
		for (const t of c.implements) {
			this.replaceType(t);
			const def = this.corpus.resolve(t.name, this.file);
			if (def && isInterface(def)) {
				this.useDef(def, "value");
				implemented.push(def.name);
			}
		}
		this.fieldValues = null;
		for (const m of c.members) {
			if (c.interface && m.kind === "Method") this.interfaceMethod(m);
			else this.definition(m, info, true);
		}
		if (this.fieldValues) this.fieldsMethod(info, this.fieldValues);
		if (c.interface) {
			const lineStart = this.src.lastIndexOf("\n", headStart - 1) + 1;
			const indent = /^[ \t]*/.exec(this.src.slice(lineStart))![0];
			const args = [JSON.stringify(c.name.name), ...bases].join(", ");
			this.edits.insert(c.end, `${this.eol()}${indent}${inPackage ? "export " : ""}const ${c.name.name} = ${this.useHelper("defineInterface")}(${args});`);
		}
		if (implemented.length) this.staticBlock(c, `${this.useHelper("implementInterfaces")}(${c.name.name}, ${implemented.join(", ")});`);
		if (info && !c.interface && this.corpus.initializesOnFirstUse(info)) this.staticBlock(c, `${this.useHelper("initOnFirstUse")}(${info.name});`);
	}

	/** Whether a class has no game class above it: no base class but Object, or a Flash one, or one the converter can't find. */
	private isGameRoot(c: A.ClassDecl): boolean {
		const base = c.extends[0];
		if (!base || base.name === "Object") return true;
		const def = this.corpus.resolve(base.name, this.file);
		return !def || def.file.platform === true;
	}

	private eol(): string {
		return this.src.includes("\r\n") ? "\r\n" : "\n";
	}

	/**
	 * `static { code }` as the class body's last line. Used for
	 * `initOnFirstUse(X)` (see src/as3/statics.ts) and `implementInterfaces(X, ...)`.
	 * `registerClass(X, name)` goes first instead; see classDecl.
	 */
	private staticBlock(c: A.ClassDecl, code: string): void {
		const src = this.src;
		const text = `static { ${code} }`;
		const lineStart = src.lastIndexOf("\n", c.bodyEnd - 1) + 1;
		const firstMember = c.members[0];
		const memberLine = firstMember ? src.lastIndexOf("\n", firstMember.start - 1) + 1 : lineStart;
		const indent = /^[ \t]*/.exec(src.slice(memberLine))![0];
		if (/^\s*$/.test(src.slice(lineStart, c.bodyEnd))) this.edits.insert(lineStart, indent + text + this.eol());
		else this.edits.insert(c.bodyEnd, ` ${text} `);
	}

	private interfaceMethod(m: A.MethodDef): void {
		const fn = m.fn;
		this.edits.replace(m.modifiers[0]?.start ?? fn.keyword.start, this.skipSpace(fn.keyword.end), "");
		this.signature(fn, this.ctx(null, false));
	}

	private method(m: A.MethodDef, cls: ClassInfo): void {
		const fn = m.fn;
		const isStatic = m.modifiers.some((x) => x.name === "static");
		const start = m.modifiers[0]?.start ?? fn.keyword.start;
		this.attributes(m);
		const isConstructor = fn.name?.name === cls.name && !fn.accessor;
		if (isConstructor) this.edits.replace(start, fn.name!.end, "constructor");
		else {
			// AS3 never marks a method that shadows an ancestor's static as `override`, but once that static
			// has an instance version, TypeScript needs it.
			const base = this.corpus.superclass(cls);
			const shadowed = !isStatic && fn.name && base ? this.corpus.findMember(base, fn.name.name) : null;
			const mods = this.modifiers(m.modifiers, false, shadowed !== null && isForwarded(shadowed));
			this.edits.replace(start, this.skipSpace(fn.keyword.end), mods ? mods + " " : "");
		}
		// TypeScript setters and constructors can't declare a return type.
		const noReturnType = fn.accessor === "set" || isConstructor;
		if (noReturnType && fn.returnType) this.edits.replace(fn.paramsEnd + 1, fn.returnType.end, "");
		const ctx = this.ctx(cls, isStatic);
		this.signature(fn, ctx, noReturnType);
		if (!fn.body) return;
		// AS3 calls super() implicitly unless the constructor calls it somewhere, even inside a branch, as CelessScene's
		// singleton check does. TypeScript requires it to be written, before anything else.
		const superCalls: A.Call[] = [];
		if (isConstructor) walk(fn.body.body, (n) => { if (n.kind === "Call" && n.callee.kind === "Super") superCalls.push(n); }, false);
		// Any base but Object, whose clause classDecl drops: a game class, a helper such as Proxy, or an unknown one.
		const base = cls.decl.extends[0];
		if (isConstructor && base && base.name !== "Object" && !superCalls.length) this.edits.insert(fn.body.start + 1, " super();");
		if (superCalls.length) this.constructorStart(fn, cls, ctx, superCalls[0]);
		this.body(fn, ctx);
		const member = fn.name ? cls.members.get(fn.name.name) : undefined;
		if (isStatic && member && isForwarded(member) && !m.modifiers.some((x) => x.name === "private")) this.instanceForwarder(m, cls);
		if (fn.accessor && !isStatic) this.inheritedAccessorHalf(m, cls);
	}

	/**
	 * AS3 keeps a property's getter and setter apart, so a class can override one and inherit the other. In JavaScript
	 * they're one property, and a class that defines one hides the other it inherits: SkinLayer's `set type` alone made
	 * `type` read undefined, and assigning to a property with only a getter throws. So the class gets the other half
	 * too, right after the one it has, calling the inherited one through super.
	 */
	private inheritedAccessorHalf(m: A.MethodDef, cls: ClassInfo): void {
		const fn = m.fn;
		const name = fn.name!.name;
		const other = fn.accessor === "get" ? "set" : "get";
		if (this.corpus.hasAccessor(cls, name, other) || !this.corpus.inheritsAccessor(cls, name, other)) return;
		const access = m.modifiers.find((x) => x.name === "private" || x.name === "protected")?.name;
		const type = fn.accessor === "get" ? fn.returnType : fn.params[0]?.type;
		const half = other === "get" ? `get ${name}() { return super.${name}; }`
			: `set ${name}(value:${type ? this.mapType(type) : "any"}) { super.${name} = value; }`;
		this.edits.insert(fn.end, ` ${access ? access + " " : ""}override ${half}`);
	}

	/**
	 * A constructor's code before super() that uses the instance, which AS3 allows and JavaScript doesn't; see
	 * src/as3/construct.ts. Statements that only act on the instance stay where they are, wrapped in
	 * `beforeSuper(C, function (this: C) { ... });`, and initFields runs them before the base class's constructor, as AS3
	 * did. When they declare variables, which super()'s arguments may use, or the arguments use the instance, they run
	 * on a stand-in, `early`, whose fields initFields copies onto the instance. A method passed to super() becomes an
	 * arrow function that calls it, because its bound copy doesn't exist yet. Runs before the body is converted, so the
	 * wrapper comes before the `this.` a statement may start with.
	 */
	private constructorStart(fn: A.FunctionNode, cls: ClassInfo, ctx: Ctx, call: A.Call): void {
		const stmts = fn.body!.body;
		const at = stmts.findIndex((s) => s.start <= call.start && call.end <= s.end);
		const locals = this.functionScope(fn, null).vars;
		const instanceMember = (name: string): MemberInfo | null => {
			const m = locals.has(name) ? null : this.corpus.findMember(cls, name);
			return m && !m.static ? m : null;
		};
		const isInstance = (n: any): boolean => n.kind === "This" || n.kind === "Super" || (n.kind === "Ident" && instanceMember(n.name) !== null);
		const usesInstance = (node: unknown): boolean => {
			let found = false;
			walk(node, (n) => { found ||= isInstance(n); }, true);
			return found;
		};
		const isMethod = (a: A.Expr): boolean => (a.kind === "Ident" ? instanceMember(a.name)
			: a.kind === "Member" && a.op === "." && a.object.kind === "This" ? instanceMember(a.property.name) : null)?.kind === "method";
		for (const a of call.args.filter(isMethod)) {
			this.edits.insert(a.start, "(...args: any[]) => ");
			this.edits.insert(a.end, "(...args)");
		}
		const before = stmts.slice(0, at);
		const args = call.args.filter((a) => !isMethod(a));
		if (!isSuperCall(stmts[at])) {
			// super() inside a branch, which JavaScript allows as long as nothing before it reaches the instance.
			let early = args.some(usesInstance);
			walk(stmts.slice(0, at + 1), (n) => { early ||= n.end <= call.start && isInstance(n); }, true);
			if (early) this.diag(call.start, "Code before a super() inside a branch that uses the instance is not converted yet");
			return;
		}
		if (!before.some(usesInstance) && !args.some(usesInstance)) return;
		if (!this.corpus.hasGameBase(cls)) {
			this.diag(call.start, "Code before super() that uses the instance is not converted yet where the base class isn't a game class");
			return;
		}
		let declares = false;
		for (const s of before) walk(s, (n) => { declares ||= n.kind === "Var" || n.kind === "FunctionDecl"; }, false);
		if (!declares && !args.some(usesInstance)) {
			this.edits.insert(before[0].start, `${this.useHelper("beforeSuper")}(${cls.name}, function (this: ${cls.name}) { `);
			this.edits.insert(stmts[at].start, "}); ");
			return;
		}
		if (locals.has("early")) this.diag(fn.start, "A local is named `early`, the name of the constructor's stand-in for `this` before super()");
		this.edits.insert(fn.body!.start + 1, ` const early = ${this.useHelper("standIn")}(${cls.name});`);
		ctx.early = [{ start: stmts[0].start, end: stmts[at].start }, ...args];
	}

	/** The instance member that forwards to a static, on the line after it. */
	private instanceForwarder(m: A.MethodDef, cls: ClassInfo): void {
		const fn = m.fn;
		const name = fn.name!.name;
		const target = `${cls.name}.${name}`;
		const access = m.modifiers.some((x) => x.name === "protected") ? "protected " : "";
		const text = fn.accessor === "get" ? `${access}get ${name}() { return ${target}; }`
			: fn.accessor === "set" ? `${access}set ${name}(value: typeof ${target}) { ${target} = value; }`
			: `${access}${name}(...args: Parameters<typeof ${target}>) { return ${target}(...args); }`;
		const src = this.src;
		const lineStart = src.lastIndexOf("\n", m.start - 1) + 1;
		const indent = /^[ \t]*/.exec(src.slice(lineStart))![0];
		const eol = src.includes("\r\n") ? "\r\n" : "\n";
		const nextLine = src.indexOf("\n", fn.end);
		if (nextLine < 0) this.edits.insert(src.length, eol + indent + text);
		else this.edits.insert(nextLine + 1, indent + text + eol);
	}

	private field(f: A.FieldDef, cls: ClassInfo): void {
		const isStatic = f.modifiers.some((x) => x.name === "static");
		// A readonly field couldn't be given its value in [FIELDS]().
		const early = !isStatic && this.corpus.hasGameBase(cls);
		const mods = [early ? "declare" : "", this.modifiers(f.modifiers, f.decl.keyword.name === "const" && !early)].filter(Boolean).join(" ");
		const asset = this.embedded(f);
		this.attributes(f, asset !== null);
		const start = f.modifiers[0]?.start ?? f.decl.keyword.start;
		this.edits.replace(start, this.skipSpace(f.decl.keyword.end), mods ? mods + " " : "");
		const ctx = this.ctx(cls, isStatic);
		const onFirstUse = isStatic && this.corpus.initializesOnFirstUse(cls);
		f.decl.decls.forEach((d, i) => {
			// `var a:int, b:int;` becomes two TypeScript fields.
			if (i > 0) this.edits.replace(f.decl.decls[i - 1].end, d.start, `; ${mods ? mods + " " : ""}`);
			if (early) {
				this.earlyField(f, d, ctx, asset);
				return;
			}
			if (asset) {
				if (d.type) this.replaceType(d.type);
				// shortcut: an instance field gets a new class per instance, once loadEmbeddedFiles has run. Upstream's one,
				// Component.Ronda, is never compared, and nothing draws in its font, so the name "PF Ronda Seven" isn't given
				// to the browser. Make it a static the field refers to if an instance embed's class or font matters.
				this.edits.insert(d.end, ` = ${asset}`);
				return;
			}
			this.declarator(d, ctx);
			if (onFirstUse && d.init && !isConstantInit(d.init)) {
				const init = this.edits.take(this.src, d.init.start, d.init.end);
				this.edits.replace(d.init.start, d.init.end, `${this.useHelper("lazy")}(() => (${init}))`);
			}
		});
	}

	/**
	 * An instance field of a class with a game class above it. AS3 gives it its value before the base class's
	 * constructor runs, and JavaScript sets a subclass's fields after; see src/as3/construct.ts. So the declaration
	 * keeps only its type, with `declare`, and the value, or the AS3 default, goes into the class's [FIELDS]().
	 */
	private earlyField(f: A.FieldDef, d: A.Declarator, ctx: Ctx, asset: string | null): void {
		if (d.type) this.replaceType(d.type);
		// An untyped field is undefined, and set anyway so it's the instance's own, as before.
		let value = asset ?? this.defaultValue(d.type) ?? "undefined";
		if (d.init) {
			this.expr(d.init, ctx);
			this.coerce(d.init, this.resolveTy(d.type, this.file), ctx);
			value = this.edits.take(this.src, d.init.start, d.init.end);
			this.edits.replace(d.type?.end ?? d.name.end, d.init.end, "");
		}
		const lineStart = this.src.lastIndexOf("\n", f.start - 1) + 1;
		this.fieldValues ??= { lines: [], after: f.end, indent: /^[ \t]*/.exec(this.src.slice(lineStart))![0] };
		this.fieldValues.lines.push(`this.${d.name.name} = ${value};`);
		this.fieldValues.after = f.end;
	}

	/**
	 * The method that gives a class's instance fields their values, on the lines after its last one, or at the end of
	 * the class when code follows that field on its line. `override` when a class above has one too.
	 */
	private fieldsMethod(cls: ClassInfo, values: { lines: string[]; after: number; indent: string }): void {
		const src = this.src;
		const eol = this.eol();
		const inner = values.indent + (values.indent.startsWith(" ") ? "    " : "\t");
		let override = false;
		const seen = new Set<ClassInfo>();
		for (let c = this.corpus.superclass(cls); c && !seen.has(c) && this.corpus.hasGameBase(c); c = this.corpus.superclass(c)) {
			seen.add(c);
			override ||= this.corpus.hasInstanceFields(c);
		}
		const body = values.lines.map((l) => inner + l + eol).join("");
		const method = `${override ? "override " : ""}[${this.useHelper("FIELDS")}]() {${eol}${body}${values.indent}}`;
		const nextLine = src.indexOf("\n", values.after);
		if (nextLine >= 0 && /^\s*(\/\/.*)?$/.test(src.slice(values.after, nextLine))) this.edits.insert(nextLine + 1, values.indent + method + eol);
		else this.edits.insert(cls.decl.bodyEnd, `${eol}${values.indent}${method}${eol}`);
	}

	/**
	 * `[Embed(source="../../res/a.png")] var a:Class;` gets the value
	 * `embed("res/a.png")`, which names the file by its path in the upstream
	 * checkout; see embed in src/as3/embed.ts. Null for forms upstream
	 * doesn't use, which stay reported: a source rooted at "/", one outside
	 * the checkout, or several variables or an initializer after the metadata.
	 */
	private embedded(f: A.FieldDef): string | null {
		const asset = embedOf(this.file, f);
		if (!asset) return null;
		const attrs = Object.entries(asset[1]);
		const rest = attrs.length ? `, { ${attrs.map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(", ")} }` : "";
		return `${this.useHelper("embed")}(${JSON.stringify(asset[0])}${rest})`;
	}

	private packageFunction(m: A.MethodDef, inPackage: boolean): void {
		this.attributes(m);
		this.edits.replace(m.modifiers[0]?.start ?? m.fn.keyword.start, m.fn.keyword.end, inPackage ? "export function" : "function");
		const ctx = this.ctx(null, true);
		this.signature(m.fn, ctx);
		if (m.fn.body) this.body(m.fn, ctx);
	}

	private packageVar(f: A.FieldDef, inPackage: boolean): void {
		this.attributes(f);
		const kw = f.decl.keyword;
		this.edits.replace(f.modifiers[0]?.start ?? kw.start, kw.end, `${inPackage ? "export " : ""}${kw.name}`);
		const ctx = this.ctx(null, true);
		for (const d of f.decl.decls) this.declarator(d, ctx);
	}

	/** Type, initializer and AS3 default value of one field or package variable. */
	private declarator(d: A.Declarator, ctx: Ctx): void {
		if (d.type) this.replaceType(d.type);
		if (d.init) {
			this.expr(d.init, ctx);
			this.coerce(d.init, this.resolveTy(d.type, this.file), ctx);
			return;
		}
		const dv = this.defaultValue(d.type);
		if (dv) this.edits.insert(d.end, ` = ${dv}`);
	}

	// ---- Functions ----

	/** A variable, parameter or nested function name being declared. */
	private binding(n: A.Name): void {
		if (STRICT_RESERVED.has(n.name)) this.edits.replace(n.start, n.end, n.name + "_");
	}

	private signature(fn: A.FunctionNode, ctx: Ctx, isSetter = false): void {
		for (const p of fn.params) {
			this.binding(p.name);
			if (p.type) this.replaceType(p.type);
			else if (!p.init) this.edits.insert(p.name.end, p.rest ? ":any[]" : ":any");
			if (p.init) this.expr(p.init, ctx);
		}
		if (fn.returnType && !isSetter) this.replaceType(fn.returnType);
	}

	private functionScope(fn: A.FunctionNode, parent: Scope | null): Scope {
		const vars = new Map<string, A.TypeRef | null>([["arguments", null]]);
		for (const p of fn.params) vars.set(p.name.name, p.type);
		if (fn.body) collectDeclarations(fn.body.body, vars);
		return { vars, parent };
	}

	/** `kind` says whose `this` the function body sees: a method's own, an arrow's (shared), or a nested function's (its own). */
	private body(fn: A.FunctionNode, outer: Ctx, kind: "method" | "arrow" | "nested" = "method"): void {
		const bodyStart = fn.body!.start + 1;
		const ctx: Ctx = { ...outer, scope: this.functionScope(fn, outer.scope), returnType: fn.returnType, bodyStart };
		if (kind === "method") ctx.methodStart = bodyStart;
		if (kind === "nested" && !outer.alias && outer.cls && !outer.isStatic && !outer.methodStart) {
			this.diag(fn.start, "Function inside a field initializer can't reach class members");
		}
		else if (kind === "nested" && !outer.alias && outer.cls && !outer.isStatic) {
			if (this.lookup(outer, "self")) this.diag(fn.start, "Nested function needs a `self` alias, but the method already declares `self`");
			const alias = this.aliases.get(outer.methodStart) ?? { at: outer.methodStart, used: false };
			this.aliases.set(outer.methodStart, alias);
			ctx.alias = alias;
		}
		for (const s of fn.body!.body) this.statement(s, ctx, false);
	}

	private lookup(ctx: Ctx, name: string): { type: A.TypeRef | null } | null {
		for (let s = ctx.scope; s; s = s.parent) if (s.vars.has(name)) return { type: s.vars.get(name)! };
		return null;
	}

	/**
	 * AS3 closures reach class members through the scope chain whatever their
	 * `this` is. An arrow function keeps the method's `this`, so it becomes one,
	 * unless it needs a `function` of its own: a name, or `arguments`.
	 */
	private functionExpr(e: A.FunctionExpr, ctx: Ctx, isOperand = false): void {
		const fn = e.fn;
		let usesArguments = false;
		walk(fn.body, (n) => {
			if (n.kind === "Ident" && n.name === "arguments") usesArguments = true;
		}, false);
		this.signature(fn, ctx);
		if (usesArguments || fn.name) {
			this.body(fn, ctx, "nested");
			return;
		}
		this.edits.replace(fn.keyword.start, this.skipSpace(fn.keyword.end), isOperand ? "(" : "");
		this.edits.insert(fn.returnType ? fn.returnType.end : fn.paramsEnd + 1, " =>");
		this.body(fn, ctx, "arrow");
		// An arrow function next to an operator needs parentheses: `a || (() => {...})`.
		if (isOperand) this.edits.insert(fn.end, ")");
	}

	/** An expression used as an operand, where a function expression turned arrow needs parentheses. */
	private operand(e: A.Expr, ctx: Ctx): void {
		if (e.kind === "Function") this.functionExpr(e, ctx, true);
		else this.expr(e, ctx);
	}

	/**
	 * A `function name() {}` inside a method stays a declaration, because AS3
	 * code often calls such helpers above the line that declares them, which
	 * only hoisting allows. Its members go through `self`.
	 */
	private nestedFunction(s: A.FunctionDecl, ctx: Ctx): void {
		if (s.fn.name) this.binding(s.fn.name);
		this.signature(s.fn, ctx);
		this.body(s.fn, ctx, "nested");
	}

	// ---- Statements ----

	private statement(s: A.Stmt, ctx: Ctx, inLoop: boolean): void {
		switch (s.kind) {
			case "Block":
				for (const child of s.body) this.statement(child, ctx, inLoop);
				return;
			case "Var":
				this.localVar(s, ctx, inLoop);
				return;
			case "FunctionDecl":
				this.nestedFunction(s, ctx);
				return;
			case "ExprStmt":
				if (!this.dictionaryWrite(s.expr, ctx, true)) this.expr(s.expr, ctx);
				return;
			case "Throw":
				this.expr(s.arg, ctx);
				return;
			case "If":
				this.expr(s.test, ctx);
				this.statement(s.then, ctx, inLoop);
				if (s.else) this.statement(s.else, ctx, inLoop);
				return;
			case "For":
				if (s.init?.kind === "Var") this.localVar(s.init, ctx, inLoop);
				else if (s.init) this.expr(s.init, ctx);
				if (s.test) this.expr(s.test, ctx);
				if (s.update) this.expr(s.update, ctx);
				this.statement(s.body, ctx, true);
				return;
			case "ForIn":
				this.forIn(s, ctx);
				return;
			case "While":
				this.expr(s.test, ctx);
				this.statement(s.body, ctx, true);
				return;
			case "DoWhile":
				this.statement(s.body, ctx, true);
				this.expr(s.test, ctx);
				return;
			case "Return":
				if (s.arg) {
					this.expr(s.arg, ctx);
					this.coerce(s.arg, this.resolveTy(ctx.returnType, this.file), ctx);
				}
				return;
			case "Try":
				this.statement(s.block, ctx, inLoop);
				// One clause typed narrower than Error must also let other errors through, as in Block's `catch (e:ArgumentError)`.
				// shortcut: `catch (e:Error)` stays plain, so it also catches a thrown non-Error, which AS3 lets through.
				// Upstream's only one is EnumValue's duplicate-value string; test for Error too if that changes.
				const narrow = (h: A.Catch) => h.type && h.type.name !== "*" && h.type.name !== "Error";
				if (s.handlers.length > 1 || s.handlers.some(narrow)) this.catches(s.handlers, ctx, inLoop);
				else for (const h of s.handlers) {
					this.binding(h.param);
					// TypeScript only allows `any` or `unknown` on a catch variable.
					if (h.type) this.edits.replace(h.param.end, h.type.end, "");
					this.statement(h.body, ctx, inLoop);
				}
				if (s.finalizer) this.statement(s.finalizer, ctx, inLoop);
				return;
			case "Switch":
				this.expr(s.disc, ctx);
				for (const c of s.cases) {
					if (c.test) this.expr(c.test, ctx);
					for (const child of c.body) this.statement(child, ctx, inLoop);
				}
				return;
			case "Labeled":
				this.statement(s.body, ctx, inLoop);
				return;
			case "ConfigBlock":
				// AS3 drops the block at compile time when the flag is off; here it's checked at runtime.
				if (s.ns !== "CONFIG") this.diag(s.start, `Conditional compilation ${s.ns}::${s.name} is not converted yet`);
				this.edits.replace(s.start, s.body.start, `if (${this.useHelper("CONFIG")}.${s.name}) `);
				this.statement(s.body, ctx, inLoop);
				return;
			case "Import":
			case "UseNamespace":
				this.removeLine(s);
				return;
			case "Break":
			case "Continue":
			case "Empty":
				return;
		}
	}

	/**
	 * AS3 runs the first catch clause whose type matches and rethrows when
	 * none does. JavaScript allows one, so `catch (a:RangeError) {A}
	 * catch (b:Error) {B}` becomes `catch (a) { if (isType(a, RangeError)) {A}
	 * else if (isType(a, Error)) { let b = a; B} else throw a; }`.
	 */
	private catches(handlers: A.Catch[], ctx: Ctx, inLoop: boolean): void {
		const caught = localName(handlers[0].param.name);
		handlers.forEach((h, i) => {
			const test = h.type && h.type.name !== "*" ? `${this.useHelper("isType")}(${caught}, ${this.typeValue(h.type)})` : "true";
			this.edits.replace(h.start, h.body.start, `${i ? "else " : `catch (${caught}) { `}if (${test}) `);
			const name = localName(h.param.name);
			if (name !== caught) this.edits.insert(h.body.start + 1, ` let ${name} = ${caught};`);
			this.statement(h.body, ctx, inLoop);
		});
		this.edits.insert(handlers[handlers.length - 1].end, ` else throw ${caught}; }`);
	}

	/** A type as a runtime value, as `is` needs it. */
	private typeValue(t: A.TypeRef): string {
		const def = this.corpus.resolve(t.name, this.file);
		if (def) {
			this.useDef(def, "value");
			return def.name;
		}
		if (AS3_GLOBAL_HELPERS.has(t.name)) return this.useHelper(t.name);
		if (!JS_GLOBALS.has(t.name)) this.diag(t.start, `Unknown name "${t.name}"`);
		return t.name;
	}

	private localVar(v: A.VarStmt, ctx: Ctx, inLoop: boolean): void {
		for (const d of v.decls) {
			this.binding(d.name);
			if (d.type) this.replaceType(d.type);
			if (d.init) {
				this.expr(d.init, ctx);
				this.coerce(d.init, this.resolveTy(d.type, this.file), ctx);
				continue;
			}
			const dv = this.defaultValue(d.type);
			if (!dv) continue;
			// AS3 sets a declared variable to its default once, when the function starts, and never again.
			// Doing it at the declaration is the same unless the declaration sits in a loop or the name is used earlier.
			const usedEarlier = new RegExp(`\\b${d.name.name}\\b`).test(this.src.slice(ctx.bodyStart, d.start));
			if (!ctx.bodyStart || (!inLoop && !usedEarlier)) this.edits.insert(d.end, ` = ${dv}`);
			else this.edits.insert(ctx.bodyStart, ` var ${localName(d.name.name)}${d.type ? ":" + this.mapType(d.type) : ""} = ${dv};`);
		}
	}

	private forIn(s: A.ForIn, ctx: Ctx): void {
		this.expr(s.right, ctx);
		let type: A.TypeRef | null = null;
		if (s.left.kind === "Var") {
			const d = s.left.decls[0];
			this.binding(d.name);
			type = d.type;
			// TypeScript doesn't allow a type annotation on a for-in or for-of variable.
			if (d.type) this.edits.replace(d.name.end, d.type.end, "");
		}
		else this.expr(s.left, ctx);
		if (s.each) {
			const left = this.edits.take(this.src, s.left.start, s.left.end);
			const right = this.edits.take(this.src, s.right.start, s.right.end);
			const typeArg = type ? `<${this.mapType(type)}>` : "";
			this.edits.replace(s.keyword.start, s.keyword.end, "for");
			this.edits.replace(s.head.start, s.head.end, `(${left} of ${this.useHelper("eachValue")}${typeArg}(${right}))`);
		}
		else if (this.isDictionary(s.right, ctx)) {
			// A Dictionary's keys keep their type, as in AS3, so int keys need no warning.
			const left = this.edits.take(this.src, s.left.start, s.left.end);
			const right = this.edits.take(this.src, s.right.start, s.right.end);
			this.edits.replace(s.head.start, s.head.end, `(${left} of ${isAtomic(s.right) ? right : `(${right})`}.keys())`);
		}
		else if (type && ["int", "uint", "Number"].includes(type.name)) {
			this.diag(s.start, `for-in variable typed ${type.name} gets string keys in JavaScript`);
		}
		this.statement(s.body, ctx, true);
	}

	// ---- Expressions ----

	private expr(e: A.Expr, ctx: Ctx): void {
		switch (e.kind) {
			case "Ident":
				this.ident(e, ctx);
				return;
			case "QName":
				// Conditional-compilation constants like CONFIG::debug are read at runtime.
				if (e.ns === "CONFIG") this.edits.replace(e.start, e.end, `${this.useHelper("CONFIG")}.${e.name}`);
				else this.diag(e.start, `${e.ns}::${e.name} is not converted yet`);
				return;
			case "Attr":
			case "Filter":
				this.diag(e.start, "E4X expressions are not converted yet");
				return;
			case "This":
				if (ctx.alias) this.diag(e.start, "`this` inside a nested function is not the instance in AS3 or TypeScript; check what it was meant to be");
				else if (this.isEarly(ctx, e)) this.edits.replace(e.start, e.end, "early");
				return;
			case "Super":
				return;
			case "Literal":
				// AS3 reads `010` as ten; strict-mode JavaScript rejects it as an old-style octal.
				if (e.type === "num" && /^0\d+$/.test(e.raw)) this.edits.replace(e.start, e.end, String(Number(e.raw)));
				return;
			case "Array":
				for (const el of e.elements) if (el) this.expr(el, ctx);
				return;
			case "Object":
				for (const p of e.props) this.expr(p.value, ctx);
				return;
			case "Function":
				this.functionExpr(e, ctx);
				return;
			case "Unary":
			case "Update":
				if (e.kind === "Update" || e.op === "delete") this.xmlWrite(e.arg, ctx);
				if (!this.dictionaryWrite(e, ctx, false)) this.operand(e.arg, ctx);
				return;
			case "Binary":
				if (e.op === "is" || e.op === "as") this.isAs(e, ctx);
				else if ((e.op === "==" || e.op === "!=") && (this.isXml(e.left, ctx) || this.isXml(e.right, ctx))) this.e4xEquals(e, ctx);
				else {
					this.operand(e.left, ctx);
					this.operand(e.right, ctx);
					if (e.op === "+" && this.isXml(e.left, ctx) && this.isXml(e.right, ctx)) this.diag(e.start, "Adding two XML values, which makes an XMLList in AS3, is not converted yet");
					if (e.op === "in" && this.isDictionary(e.right, ctx)) {
						const key = this.edits.take(this.src, e.left.start, e.left.end);
						const dict = this.edits.take(this.src, e.right.start, e.right.end);
						this.edits.replace(e.start, e.end, `${isAtomic(e.right) ? dict : `(${dict})`}.has(${key})`);
					}
				}
				return;
			case "Assign":
				this.xmlWrite(e.left, ctx);
				if (!this.dictionaryWrite(e, ctx, false)) this.assign(e, ctx);
				return;
			case "Cond":
				this.operand(e.test, ctx);
				this.expr(e.then, ctx);
				this.expr(e.else, ctx);
				return;
			case "Seq":
				for (const x of e.exprs) this.expr(x, ctx);
				return;
			case "Paren":
				this.expr(e.expr, ctx);
				return;
			case "Call":
				this.call(e, ctx);
				return;
			case "New":
				this.newExpr(e, ctx);
				return;
			case "Member":
				// AS3's Array.NUMERIC and the other options sortOn takes, which JavaScript's Array doesn't have.
				if (e.op === "." && e.object.kind === "Ident" && e.object.name === "Array" && !this.lookup(ctx, "Array") && /^[A-Z_]+$/.test(e.property.name)) {
					if (SORT_OPTIONS.has(e.property.name)) this.edits.replace(e.object.start, e.object.end, this.useHelper("SortOptions"));
					else this.diag(e.start, `Array.${e.property.name} is not converted yet`);
					return;
				}
				// A helper named with its package, as Enum names `flash.utils.describeType`.
				if (e.op === "." && AS3_GLOBAL_HELPERS.has(e.property.name) && e.object.kind === "Member" && e.object.property.name === "utils"
					&& e.object.object.kind === "Ident" && e.object.object.name === "flash" && !this.lookup(ctx, "flash")) {
					this.edits.replace(e.start, e.end, this.useHelper(e.property.name));
					return;
				}
				if (e.op === ".") this.reached.add(e.object);
				this.operand(e.object, ctx);
				if (e.op !== "." || e.property.name === "*" || this.isXml(e.object, ctx)) this.e4xMember(e);
				// AS3 reads `d.name` as the entry "name", as it does `d["name"]`. Writes and calls are handled before this.
				else if (this.isDictionary(e.object, ctx)) this.edits.replace(e.object.end, e.end, `.get(${JSON.stringify(e.property.name)})`);
				else this.platformMember(e, ctx);
				return;
			case "Index":
				this.operand(e.object, ctx);
				this.expr(e.index, ctx);
				// `x.@[k]` is `x.attribute(k)`, and on XML `x[k]` is the k-th item or the children named k.
				if (e.attribute || this.isXml(e.object, ctx)) {
					this.edits.replace(e.object.end, e.index.start, e.attribute ? ".attribute(" : ".get(");
					this.edits.replace(e.index.end, e.end, ")");
				}
				else if (this.isDictionary(e.object, ctx)) {
					this.edits.replace(e.object.end, e.index.start, ".get(");
					this.edits.replace(e.index.end, e.end, ")");
				}
				return;
			case "TypeArgs":
				this.diag(e.start, "Vector.<T> used as a value is not converted yet");
				return;
			case "VectorLit": {
				// `new <int>[1, 2]` is just an array.
				this.edits.replace(e.start, this.src.indexOf("[", e.type.end), "");
				for (const el of e.elements) this.expr(el, ctx);
				return;
			}
		}
	}

	/** Whether code before super() reaches the instance's stand-in there; see constructorStart. */
	private isEarly(ctx: Ctx, e: A.Span): boolean {
		return ctx.early.some((r) => e.start >= r.start && e.start < r.end);
	}

	/** Add `this.` or `ClassName.` where AS3 reaches a member without one, and import what the name refers to. */
	private ident(e: A.Ident, ctx: Ctx): void {
		const name = e.name;
		if (this.lookup(ctx, name)) {
			if (STRICT_RESERVED.has(name)) this.edits.replace(e.start, e.end, localName(name));
			return;
		}
		const cls = ctx.cls;
		const m = cls ? this.corpus.findMember(cls, name) : null;
		if (m && cls) {
			// A static is reached through its class, except from instance code in a subclass when the static
			// also has an instance version, which subclasses can override.
			if (m.static && (ctx.isStatic || m.owner === cls || !isForwarded(m))) {
				this.edits.insert(e.start, `${m.owner.name}.`);
				this.useDef(m.owner, "value");
				return;
			}
			if (!m.static && ctx.isStatic) {
				this.diag(e.start, `Instance member "${name}" used in a static context`);
				return;
			}
			if (ctx.alias) ctx.alias.used = true;
			this.edits.insert(e.start, ctx.alias ? "self." : this.isEarly(ctx, e) ? "early." : "this.");
			return;
		}
		const def = this.corpus.resolve(name, this.file);
		if (def) {
			this.useDef(def, "value");
			// AS3 runs a class's statics on any use of its name. A waiting class runs them on a read of a field that
			// waits, and here when it's used as a value, as StoryContext's `{SceneLib: SceneLib}`.
			// shortcut: `X.method()`, a constant's read and `new X` run them only if they read a field that waits, so they
			// may run later than in AS3. Wrap those too if a waiting class's statics do something that must come first.
			if (def.kind === "class" && !this.reached.has(e) && this.corpus.initializesOnFirstUse(def)) {
				this.edits.insert(e.start, `${this.useHelper("firstUse")}(`);
				this.edits.insert(e.end, ")");
			}
			return;
		}
		if (AS3_GLOBAL_HELPERS.has(name)) {
			this.useHelper(name);
			return;
		}
		if (JS_GLOBALS.has(name)) return;
		// shortcut: any function passes `is Class`, where AS3 rejects plain functions. The game's checks see only classes, from getDefinitionByName and BitmapDataSprite.bitmapClass; tell them apart if a plain function can reach one.
		if (name === "Class") {
			this.edits.replace(e.start, e.end, "Function");
			return;
		}
		this.diag(e.start, `Unknown name "${name}"`);
	}

	private isAs(e: A.Binary, ctx: Ctx): void {
		this.expr(e.left, ctx);
		this.expr(e.right, ctx);
		const left = this.edits.take(this.src, e.left.start, e.left.end);
		const right = this.edits.take(this.src, e.right.start, e.right.end);
		const helper = this.useHelper(e.op === "is" ? "isType" : "asType");
		this.edits.replace(e.start, e.end, `${helper}(${left}, ${right})`);
	}

	private assign(e: A.Assign, ctx: Ctx): void {
		this.expr(e.left, ctx);
		this.expr(e.right, ctx);
		const slot = this.typeOf(e.left, ctx);
		if (e.op === "=") {
			this.coerce(e.right, slot, ctx);
			return;
		}
		if (!isIntTy(slot) || !["+=", "-=", "*=", "/=", "%="].includes(e.op)) return;
		if (e.op !== "/=" && !needsIntCoercion(slot, this.typeOf(e.right, ctx))) return;
		if (!isSideEffectFree(e.left)) {
			this.diag(e.start, `Compound assignment to an ${slot} is not coerced`);
			return;
		}
		// `x /= 2` on an int becomes `x = int(x / (2))`.
		const left = this.edits.take(this.src, e.left.start, e.left.end);
		const right = this.edits.take(this.src, e.right.start, e.right.end);
		const r = isAtomic(e.right) ? right : `(${right})`;
		this.edits.replace(e.start, e.end, `${left} = ${this.useHelper(slot as string)}(${left} ${e.op.slice(0, -1)} ${r})`);
	}

	/**
	 * AS3 rejects a member its class doesn't declare, unless the class is dynamic. So on a value whose class is or extends a
	 * Flash class, an undeclared member means converter/platform/ lacks it, and the hand-written class may too.
	 */
	private platformMember(e: A.Member, ctx: Ctx): void {
		const cls = this.typeOf(e.object, ctx, true);
		if (!cls || typeof cls !== "object" || !this.corpus.isSealedPlatformClass(cls) || this.corpus.findMember(cls, e.property.name)) return;
		this.diag(e.property.start, `Unknown member "${e.property.name}" of ${cls.name}`);
	}

	private isDictionary(e: A.Expr, ctx: Ctx): boolean {
		return this.typeOf(e, ctx) === "Dictionary";
	}

	/**
	 * `d[k] = v`, `d[k]++`, `d[k] += v` and `delete d[k]` on a Dictionary become `d.set(k, v)`,
	 * `d.set(k, d.get(k) + 1)`, `d.set(k, d.get(k) + v)` and `d.delete(k)`. `d.name` is the
	 * entry "name". False if `e` is none of those, for the caller to convert as usual.
	 */
	private dictionaryWrite(e: A.Expr, ctx: Ctx, isStatement: boolean): boolean {
		const target = e.kind === "Assign" ? e.left : e.kind === "Update" || (e.kind === "Unary" && e.op === "delete") ? e.arg : null;
		if (!((target?.kind === "Index" && !target.attribute) || (target?.kind === "Member" && target.op === ".")) || !this.isDictionary(target.object, ctx)) return false;
		const object = target.object;
		const index = target.kind === "Index" ? target.index : null;
		const value = e.kind === "Assign" ? e.right : null;
		this.operand(object, ctx);
		if (index) this.expr(index, ctx);
		if (value) this.expr(value, ctx);
		// Map.set returns the map and Map.delete whether the key was there, so only a whole statement keeps AS3's result.
		// The write stays `d[k]`, which is still valid syntax.
		if (!isStatement) {
			this.diag(e.start, "A Dictionary write used as a value is not converted yet");
			return true;
		}
		const op = e.kind === "Update" ? e.op[0] : e.kind === "Assign" && e.op !== "=" ? e.op.slice(0, -1) : null;
		// `d[k] += v` reads the entry before writing it, so d and k appear twice.
		if (op && !(isSideEffectFree(object) && (!index || isSideEffectFree(index) || index.kind === "Literal"))) {
			this.diag(e.start, "Compound assignment to a Dictionary entry is not converted yet");
			return true;
		}
		const dict = this.edits.take(this.src, object.start, object.end);
		const key = target.kind === "Index" ? this.edits.take(this.src, target.index.start, target.index.end) : JSON.stringify(target.property.name);
		if (e.kind === "Unary") {
			this.edits.replace(e.start, e.end, `${dict}.delete(${key})`);
			return true;
		}
		let v = value ? this.edits.take(this.src, value.start, value.end) : "1";
		if (op) v = `${dict}.get(${key}) ${op} ${value && !isAtomic(value) ? `(${v})` : v}`;
		this.edits.replace(e.start, e.end, `${dict}.set(${key}, ${v})`);
		return true;
	}

	private call(e: A.Call, ctx: Ctx): void {
		const target = this.calleeFunction(e.callee, ctx);
		// Utils.values(d) lists entries with for-in and o[k], which a Map doesn't answer to; [...d.values()] lists the same.
		const reader = target?.file.path === UTILS_FILE && e.args.length === 1 && this.isDictionary(e.args[0], ctx) ? MAP_READERS.get(target.fn.name?.name ?? "") : undefined;
		if (reader) {
			this.operand(e.args[0], ctx);
			const dict = this.edits.take(this.src, e.args[0].start, e.args[0].end);
			this.edits.replace(e.start, e.end, `[...${isAtomic(e.args[0]) ? dict : `(${dict})`}.${reader}()]`);
			return;
		}
		// AS3 finds Object's own methods, such as hasOwnProperty, unless the Dictionary has an entry of that name.
		if (e.callee.kind === "Member" && e.callee.op === "." && this.isDictionary(e.callee.object, ctx)) this.diag(e.start, "Method call on a Dictionary is not converted yet");
		// AS3's array.sortOn(...), which JavaScript's arrays don't have, becomes sortOn(array, ...). No game class has a sortOn.
		if (e.callee.kind === "Member" && e.callee.op === "." && e.callee.property.name === "sortOn" && typeof (this.typeOf(e.callee.object, ctx) ?? "") === "string") {
			const array = e.callee.object;
			// Before the array is converted, so this comes before a `this.` it may start with.
			this.edits.insert(array.start, `${this.useHelper("sortOn")}(`);
			this.expr(array, ctx);
			this.edits.replace(array.end, e.args[0]?.start ?? this.src.indexOf("(", e.callee.end) + 1, e.args.length ? ", " : "");
			for (const a of e.args) this.expr(a, ctx);
			return;
		}
		// AS3's o.hasOwnProperty(k) also counts the members o's class declares, which JavaScript keeps on its prototype.
		// It becomes hasOwnProperty(o, k). No game class has a hasOwnProperty.
		if (e.callee.kind === "Member" && e.callee.op === "." && e.callee.property.name === "hasOwnProperty" && e.args.length === 1 && !this.isDictionary(e.callee.object, ctx)) {
			const object = e.callee.object;
			this.edits.insert(object.start, `${this.useHelper("hasOwnProperty")}(`);
			this.expr(object, ctx);
			this.edits.replace(object.end, e.args[0].start, ", ");
			this.expr(e.args[0], ctx);
			return;
		}
		// AS3's error.getStackTrace() is JavaScript's error.stack. No game class has a getStackTrace.
		if (e.callee.kind === "Member" && e.callee.op === "." && e.callee.property.name === "getStackTrace" && !e.args.length) {
			this.operand(e.callee.object, ctx);
			this.edits.replace(e.callee.object.end, e.end, ".stack");
			return;
		}
		if (e.callee.kind === "Member" && e.callee.op === "." && this.isXml(e.callee.object, ctx)) {
			// `x.text()` calls XML's method, where `x.text` would be the children named "text".
			this.operand(e.callee.object, ctx);
			if (!E4X_METHODS.has(e.callee.property.name)) this.diag(e.callee.property.start, `E4X method "${e.callee.property.name}" is not converted yet`);
		}
		else this.expr(e.callee, ctx);
		// AS3's conversion function XML(value).
		if (e.callee.kind === "Ident" && e.callee.name === "XML" && !this.lookup(ctx, "XML")) this.edits.insert(e.callee.end, ".from");
		for (const a of e.args) this.expr(a, ctx);
		// AS3's cast `Foo(x)` to a class or interface, which JavaScript can't call without `new`.
		if (e.callee.kind === "Ident" && e.args.length === 1 && this.isCastType(e.callee.name, ctx)) {
			const type = this.edits.take(this.src, e.callee.start, e.callee.end);
			const value = this.edits.take(this.src, e.args[0].start, e.args[0].end);
			this.edits.replace(e.start, e.end, `${this.useHelper("cast")}(${value}, ${type})`);
			return;
		}
		if (target) this.coerceArgs(e.args, target, ctx);
	}

	/** Whether `name`, as `ident` resolves it, is a class, an interface or a helper class. */
	private isCastType(name: string, ctx: Ctx): boolean {
		if (this.lookup(ctx, name) || (ctx.cls && this.corpus.findMember(ctx.cls, name))) return false;
		const def = this.corpus.resolve(name, this.file);
		return def ? def.kind === "class" : CAST_HELPERS.has(name);
	}

	private coerceArgs(args: A.Expr[], target: { fn: A.FunctionNode; file: SourceFile }, ctx: Ctx): void {
		args.forEach((arg, i) => {
			const p = target.fn.params[i];
			if (p && !p.rest) this.coerce(arg, this.resolveTy(p.type, target.file), ctx);
		});
	}

	private newExpr(e: A.New, ctx: Ctx): void {
		if (e.callee.kind === "TypeArgs") {
			// `new Vector.<int>()` is an empty array. `new Vector.<int>(n)` holds n default values.
			const args = e.args ?? [];
			if (args.length === 0) {
				this.edits.replace(e.start, e.end, "[]");
				return;
			}
			for (const a of args) this.expr(a, ctx);
			const length = this.edits.take(this.src, args[0].start, args[0].end);
			const dv = this.defaultValue(e.callee.args[0] ?? null) ?? "undefined";
			// An array can't be fixed-length, so a Vector that may be, whose code could count on a RangeError, is reported.
			const fixed = args[1];
			if (fixed && !(fixed.kind === "Literal" && fixed.raw === "false")) this.diag(fixed.start, "A fixed-length Vector is not converted yet");
			this.edits.replace(e.start, e.end, `new Array(${length}).fill(${dv === "NaN" ? "0" : dv})`);
			return;
		}
		if (e.callee.kind === "Ident" && e.callee.name === "Dictionary") {
			// Its one argument, weakKeys, only lets the garbage collector drop entries; a Map keeps them.
			this.edits.replace(e.start, e.end, "new Map()");
			return;
		}
		this.reached.add(e.callee);
		this.expr(e.callee, ctx);
		for (const a of e.args ?? []) this.expr(a, ctx);
		const cls = e.callee.kind === "Ident" && !this.lookup(ctx, e.callee.name) ? this.corpus.resolveClass(e.callee.name, this.file) : null;
		const ctor = cls?.decl.members.find((m): m is A.MethodDef => m.kind === "Method" && m.fn.name?.name === cls.name && !m.fn.accessor);
		if (ctor && e.args) this.coerceArgs(e.args, { fn: ctor.fn, file: cls!.file }, ctx);
	}

	/** Wrap `e` in the conversion AS3 does silently when storing it into a slot of type `slot`. */
	private coerce(e: A.Expr, slot: Ty, ctx: Ctx): void {
		// Code reading the slot may index it as an object, with for-in and o[k], which a Map doesn't answer to.
		if (slot !== "Dictionary" && this.isDictionary(e, ctx)) {
			this.diag(e.start, `Dictionary stored as "${typeof slot === "string" ? slot : slot?.name ?? "*"}" is not converted yet`);
		}
		const value = this.typeOf(e, ctx);
		let wrap: string | null = null;
		if (needsIntCoercion(slot, value)) wrap = this.useHelper(slot as string);
		// shortcut: String(x) turns a null XML into "null", where AS3 stores null; upstream stores only attributes and text, which are never null. Keep null if it stores an element that may be missing.
		else if ((slot === "String" || slot === "Number" || slot === "Boolean") && this.mayBeXml(e, ctx)) wrap = slot;
		// A one-item XMLList stored as XML is its item; AS3 throws for any other length, as XML.from does.
		else if (slot === "XML" && value === "XMLList") wrap = `${this.useHelper("XML")}.from`;
		if (!wrap) return;
		const inner = this.edits.take(this.src, e.start, e.end);
		this.edits.replace(e.start, e.end, `${wrap}(${inner})`);
	}

	private isXml(e: A.Expr, ctx: Ctx): boolean {
		return isE4X(this.typeOf(e, ctx));
	}

	/** Whether `e` may give an XML value, as `x.@a || ""` does. */
	private mayBeXml(e: A.Expr, ctx: Ctx): boolean {
		if (e.kind === "Paren") return this.mayBeXml(e.expr, ctx);
		if (e.kind === "Binary" && (e.op === "||" || e.op === "&&")) return this.mayBeXml(e.left, ctx) || this.mayBeXml(e.right, ctx);
		if (e.kind === "Cond") return this.mayBeXml(e.then, ctx) || this.mayBeXml(e.else, ctx);
		return this.isXml(e, ctx);
	}

	/** `x.@a`, `x..a`, `x.*` and, on a value typed XML or XMLList, `x.a`, as calls to the methods AS3 says they are. */
	private e4xMember(e: A.Member): void {
		const name = e.property.name;
		const arg = name === "*" ? "" : JSON.stringify(name);
		const method = e.op === ".@" ? (arg ? "attribute" : "attributes") : e.op === ".." ? "descendants" : e.op === "." ? (arg ? "child" : "children") : null;
		if (method) this.edits.replace(e.object.end, e.end, `.${method}(${arg})`);
		else this.diag(e.start, "E4X expressions are not converted yet");
	}

	/** AS3 can write to XML, as in `x.@id = 2`, but the runtime only reads it, so writes are reported. Upstream has none. */
	private xmlWrite(target: A.Expr, ctx: Ctx): void {
		const isXml = target.kind === "Member" ? target.op !== "." || target.property.name === "*" || this.isXml(target.object, ctx)
			: target.kind === "Index" && (target.attribute || this.isXml(target.object, ctx));
		if (isXml) this.diag(target.start, "Writing to XML is not converted yet");
	}

	/** AS3 compares XML by content, not identity: `x == y` becomes `x.equals(y)`. */
	private e4xEquals(e: A.Binary, ctx: Ctx): void {
		this.operand(e.left, ctx);
		this.operand(e.right, ctx);
		// Swapping the operands would change the order they run in.
		if (!this.isXml(e.left, ctx)) {
			this.diag(e.start, "Comparing with XML on the right is not converted yet");
			return;
		}
		const left = this.edits.take(this.src, e.left.start, e.left.end);
		const right = this.edits.take(this.src, e.right.start, e.right.end);
		this.edits.replace(e.start, e.end, `${e.op === "!=" ? "!" : ""}${isAtomic(e.left) ? left : `(${left})`}.equals(${right})`);
	}

	// ---- Static types, as far as declarations tell them ----

	private memberTy(cls: ClassInfo, name: string): Ty {
		const m = this.corpus.findMember(cls, name);
		if (!m) return null;
		if (m.kind === "method") return "Function";
		return this.resolveTy(m.type, m.owner.file);
	}

	/** `objTy` is the type of the callee's object, when the caller already has it. */
	private calleeFunction(callee: A.Expr, ctx: Ctx, objTy?: Ty): { fn: A.FunctionNode; file: SourceFile } | null {
		let cls: ClassInfo | null = null;
		let name: string;
		if (callee.kind === "Ident") {
			if (this.lookup(ctx, callee.name)) return null;
			cls = ctx.cls;
			name = callee.name;
		}
		else if (callee.kind === "Member" && callee.op === ".") {
			if (objTy === undefined) objTy = this.typeOf(callee.object, ctx, true);
			cls = typeof objTy === "object" ? objTy : null;
			name = callee.property.name;
		}
		else return null;
		const m = cls ? this.corpus.findMember(cls, name) : null;
		return m?.fn ? { fn: m.fn, file: m.owner.file } : null;
	}

	/**
	 * The declared type of an expression, where declarations make it clear.
	 * `asClass` returns the class itself for a class name, for static member lookups.
	 */
	private typeOf(e: A.Expr, ctx: Ctx, asClass = false): Ty {
		switch (e.kind) {
			case "Literal":
				if (e.type === "num") return /^(\d+|0[xX][0-9a-fA-F]+)$/.test(e.raw) ? "int" : "Number";
				if (e.type === "str") return "String";
				if (e.type === "bool") return "Boolean";
				return null;
			case "Paren":
				return this.typeOf(e.expr, ctx, asClass);
			case "This":
				return ctx.cls;
			case "Ident": {
				const local = this.lookup(ctx, e.name);
				if (local) return this.resolveTy(local.type, this.file);
				if (ctx.cls && this.corpus.findMember(ctx.cls, e.name)) return this.memberTy(ctx.cls, e.name);
				if (asClass) return this.corpus.resolveClass(e.name, this.file);
				return null;
			}
			case "Member": {
				if (e.op !== "." || e.property.name === "*") return "XMLList";
				const obj = this.typeOf(e.object, ctx, true);
				if (isE4X(obj)) return "XMLList";
				return typeof obj === "object" && obj ? this.memberTy(obj, e.property.name) : null;
			}
			case "Index": {
				if (e.attribute) return "XMLList";
				if (!this.isXml(e.object, ctx)) return null;
				// A number picks one item; a name, the children of that name.
				const key = this.typeOf(e.index, ctx);
				return key === "int" || key === "uint" || key === "Number" ? "XML" : key === "String" ? "XMLList" : null;
			}
			case "Call": {
				if (e.callee.kind === "Ident" && !this.lookup(ctx, e.callee.name)) {
					if (["int", "uint", "Number", "String", "Boolean", "XML"].includes(e.callee.name)) return e.callee.name;
				}
				if (e.callee.kind === "Member" && e.callee.object.kind === "Ident" && e.callee.object.name === "Math") return "Number";
				// Typed once and passed on: typing it twice per call doubles the work at each link of a call chain.
				const objTy = e.callee.kind === "Member" && e.callee.op === "." ? this.typeOf(e.callee.object, ctx, true) : undefined;
				if (objTy !== undefined && isE4X(objTy)) return E4X_METHODS.get((e.callee as A.Member).property.name) ?? null;
				const target = this.calleeFunction(e.callee, ctx, objTy);
				return target ? this.resolveTy(target.fn.returnType, target.file) : null;
			}
			case "New":
				if (e.callee.kind !== "Ident") return null;
				if (e.callee.name === "Dictionary" || e.callee.name === "XML") return e.callee.name;
				return this.corpus.resolveClass(e.callee.name, this.file);
			case "Unary":
				if (e.op === "!" || e.op === "delete") return "Boolean";
				if (e.op === "~") return "int";
				if (e.op === "typeof") return "String";
				if (e.op === "-" || e.op === "+") return this.typeOf(e.arg, ctx);
				return null;
			case "Update":
				return this.typeOf(e.arg, ctx);
			case "Binary": {
				const op = e.op;
				if (["==", "!=", "===", "!==", "<", ">", "<=", ">=", "in", "is", "instanceof"].includes(op)) return "Boolean";
				if (["&", "|", "^", "<<", ">>"].includes(op)) return "int";
				if (op === ">>>") return "uint";
				if (op === "as") return e.right.kind === "Ident" ? this.resolveTy({ name: e.right.name, args: [], start: 0, end: 0 }, this.file) : null;
				const l = this.typeOf(e.left, ctx);
				const r = this.typeOf(e.right, ctx);
				if (op === "+" && (l === "String" || r === "String")) return "String";
				// shortcut: int + int is treated as int, ignoring results past 2^31, which game values never reach. Revisit with the uint case above if a save editor allows them.
				if (["+", "-", "*", "%"].includes(op) && isIntTy(l) && isIntTy(r)) return "int";
				if (["+", "-", "*", "/", "%"].includes(op)) return "Number";
				return l === r ? l : null;
			}
			case "Cond": {
				const a = this.typeOf(e.then, ctx);
				return a === this.typeOf(e.else, ctx) ? a : null;
			}
			case "Assign":
				return this.typeOf(e.left, ctx);
			default:
				return null;
		}
	}
}

/** The name a local gets in TypeScript, where strict mode reserves a few more words than AS3. */
function localName(name: string): string {
	return STRICT_RESERVED.has(name) ? name + "_" : name;
}

/** Variables a function declares anywhere in its body. AS3 `var` is function-scoped, as in JavaScript. */
function collectDeclarations(stmts: A.Stmt[], vars: Map<string, A.TypeRef | null>): void {
	for (const s of stmts) {
		switch (s.kind) {
			case "Var":
				for (const d of s.decls) vars.set(d.name.name, d.type);
				break;
			case "FunctionDecl":
				if (s.fn.name) vars.set(s.fn.name.name, null);
				break;
			case "Block":
				collectDeclarations(s.body, vars);
				break;
			case "If":
				collectDeclarations(s.else ? [s.then, s.else] : [s.then], vars);
				break;
			case "For":
				if (s.init?.kind === "Var") collectDeclarations([s.init], vars);
				collectDeclarations([s.body], vars);
				break;
			case "ForIn":
				if (s.left.kind === "Var") collectDeclarations([s.left], vars);
				collectDeclarations([s.body], vars);
				break;
			case "While":
			case "DoWhile":
			case "Labeled":
				collectDeclarations([s.body], vars);
				break;
			case "Try":
				collectDeclarations([s.block], vars);
				for (const h of s.handlers) {
					vars.set(h.param.name, h.type);
					collectDeclarations([h.body], vars);
				}
				if (s.finalizer) collectDeclarations([s.finalizer], vars);
				break;
			case "Switch":
				for (const c of s.cases) collectDeclarations(c.body, vars);
				break;
			case "ConfigBlock":
				collectDeclarations([s.body], vars);
				break;
		}
	}
}

/** Targets that can be read twice without side effects: `x`, `this.x`, `a.b.c`. */
function isSideEffectFree(e: A.Expr): boolean {
	if (e.kind === "Ident" || e.kind === "This") return true;
	return e.kind === "Member" && e.op === "." && isSideEffectFree(e.object);
}

function isAtomic(e: A.Expr): boolean {
	return ["Ident", "Literal", "This", "Paren", "Call", "Member", "Index", "Array", "Object"].includes(e.kind);
}

/**
 * The text of all.ts, which re-exports every game definition in `files` in
 * load order. Every converted module imports game definitions from it, never
 * from their own files. With imports pointing straight at each other, the
 * cycles in upstream's imports (BaseContent → SceneLib → Camp → BaseContent)
 * let a subclass load before its base class and fail with "Cannot access
 * 'BaseContent' before initialization". Through this one module, the first
 * import of it loads everything in the order listed here.
 */
export function loadOrderModule(corpus: Corpus, files: Iterable<SourceFile>): string {
	const lines = [
		"// Generated by the AS3 converter (converter/emit.ts, loadOrderModule). Don't edit by hand.",
		"//",
		"// Every converted module imports game classes from here, so this list is the order",
		"// they load in: each file comes after its base class, the interfaces it implements, and",
		"// whatever its static initializers use while loading (Corpus.loadOrder in converter/corpus.ts).",
		"// The program's entry point must import this module before any other game module.",
	];
	const defsByFile = new Map<SourceFile, Def[]>();
	for (const d of corpus.defs.values()) defsByFile.set(d.file, [...(defsByFile.get(d.file) ?? []), d]);
	for (const file of corpus.loadOrder(files)) {
		const path = "./" + file.path.replace(/\.as$/, ".ts");
		const defs = defsByFile.get(file) ?? [];
		const list = defs.map((d) => (corpus.exportName(d) === d.name ? d.name : `${d.name} as ${corpus.exportName(d)}`)).join(", ");
		lines.push(defs.length ? `export { ${list} } from "${path}";` : `import "${path}";`);
	}
	return lines.join("\n") + "\n";
}

/** An `[Embed]` field's file, by its path in the upstream checkout, and the metadata's other attributes. */
function embedOf(file: SourceFile, f: A.FieldDef): [string, Record<string, string>] | null {
	const meta = f.metadata.find((m) => file.src.startsWith("[Embed", m.start));
	if (!meta || f.decl.decls.length !== 1 || f.decl.decls[0].init) return null;
	const attrs = new Map([...file.src.slice(meta.start, meta.end).matchAll(/(\w+)\s*=\s*(["'])(.*?)\2/g)].map((m) => [m[1], m[3]]));
	const source = attrs.get("source");
	// The AS3 source root is the checkout's classes/ folder, and the source is relative to the .as file.
	const path = source && posix.join("classes", posix.dirname(file.path), source);
	if (!path || source.startsWith("/") || path.startsWith("../")) return null;
	attrs.delete("source");
	return [path, Object.fromEntries(attrs)];
}

/**
 * The files the game's static `[Embed]` fields name, with their attributes, for a page to read with
 * loadEmbeddedFiles before it loads all.ts. A SWF has them built in, and CoCLoader creates assets while its class
 * loads. An instance field's asset is created only with its instance, as bit101's Component.Ronda is.
 */
export function embeddedFilesModule(corpus: Corpus, files: Iterable<SourceFile>): string {
	const wanted = new Set(files);
	const entries = new Set<string>();
	for (const d of corpus.defs.values()) {
		if (d.kind !== "class" || !wanted.has(d.file)) continue;
		for (const m of classMembers(d.decl)) {
			const asset = m.kind === "Field" && m.modifiers.some((x) => x.name === "static") ? embedOf(d.file, m) : null;
			if (asset) entries.add(`\t${JSON.stringify(asset)},`);
		}
	}
	return [
		"// Generated by the AS3 converter (converter/emit.ts, embeddedFilesModule). Don't edit by hand.",
		"export const EMBEDDED_FILES: [string, Record<string, string>][] = [",
		...[...entries].sort(),
		"];",
	].join("\n") + "\n";
}

function isInterface(def: Def): boolean {
	return def.kind === "class" && def.decl.interface;
}
