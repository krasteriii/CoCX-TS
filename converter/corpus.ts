/**
 * The whole upstream source tree, parsed, with an index of every definition
 * and every class's members. Converting one file needs this, because AS3 lets
 * code use inherited members and imported classes without saying where they
 * come from.
 */
import { readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type * as A from "./ast.ts";
import { listAs3Files } from "./files.ts";
import { AS3SyntaxError } from "./lexer.ts";
import { parse } from "./parser.ts";

export interface SourceFile {
	/** Path under the AS3 source root with forward slashes, such as "classes/Player.as". */
	path: string;
	src: string;
	program: A.Program;
	pkg: string;
	/** Every `import` in the file, dotted, possibly ending in ".*". */
	imports: string[];
	/** Definitions written outside the package block, visible only in this file. */
	privateDefs: Map<string, Def>;
	/**
	 * Set for the declarations of the Flash and Flex classes in converter/platform/, which aren't converted:
	 * each package's classes are hand-written in src/as3/, as flash.display's are in src/as3/flash/display.ts.
	 */
	platform?: true;
}

export type Def = ClassInfo | PackageDef;

/** A package-level function, variable or constant. */
export interface PackageDef {
	kind: "function" | "var" | "const";
	name: string;
	fqn: string;
	file: SourceFile;
	type: A.TypeRef | null;
}

export interface ClassInfo {
	kind: "class";
	name: string;
	fqn: string;
	file: SourceFile;
	decl: A.ClassDecl;
	members: Map<string, MemberInfo>;
}

export interface MemberInfo {
	name: string;
	static: boolean;
	private: boolean;
	kind: "method" | "field" | "const" | "accessor";
	/** Field type, getter return type, or setter parameter type. */
	type: A.TypeRef | null;
	/** Set for methods, used to find parameter and return types. */
	fn: A.FunctionNode | null;
	owner: ClassInfo;
}

export class Corpus {
	readonly files = new Map<string, SourceFile>();
	/** Public definitions by fully qualified name, such as "classes.Scenes.Places.Bazaar". */
	readonly defs = new Map<string, Def>();
	readonly parseErrors: { path: string; message: string }[] = [];

	/**
	 * `sources` maps paths under the AS3 source root ("classes/Player.as") to file contents.
	 * The Flash and Flex platform declarations are loaded too, but they aren't in `files`.
	 */
	constructor(sources: Iterable<[string, string]>) {
		for (const { path, src, program } of platformPrograms()) this.add({ path, src, program, pkg: "", imports: [], privateDefs: new Map(), platform: true });
		for (const [path, src] of sources) this.load(path, src);
	}

	private load(path: string, src: string): void {
		let program: A.Program;
		try {
			program = parse(src);
		}
		catch (error) {
			if (!(error instanceof AS3SyntaxError)) throw error;
			this.parseErrors.push({ path, message: error.message });
			return;
		}
		const file: SourceFile = { path, src, program, pkg: "", imports: [], privateDefs: new Map() };
		this.files.set(path, file);
		this.add(file);
	}

	private add(file: SourceFile): void {
		const program = file.program;
		for (const item of program.items) {
			if (item.kind === "Package") {
				file.pkg = item.name;
				for (const def of item.body) this.register(def, file, true);
			}
			else this.register(item, file, false);
		}
	}

	private register(item: A.Definition, file: SourceFile, inPackage: boolean): void {
		if (item.kind === "Import") {
			file.imports.push(item.name);
			return;
		}
		if (item.kind === "ConfigMembers") {
			for (const m of item.members) this.register(m, file, inPackage);
			return;
		}
		const defs: Def[] = [];
		if (item.kind === "Class") {
			const cls: ClassInfo = { kind: "class", name: item.name.name, fqn: "", file, decl: item, members: new Map() };
			for (const m of item.members) {
				if (m.kind === "Import") file.imports.push(m.name);
				else addMembers(cls, m);
			}
			defs.push(cls);
		}
		else if (item.kind === "Method" && item.fn.name) {
			defs.push({ kind: "function", name: item.fn.name.name, fqn: "", file, type: item.fn.returnType });
		}
		else if (item.kind === "Field") {
			const kind = item.decl.keyword.name === "const" ? "const" : "var";
			for (const d of item.decl.decls) defs.push({ kind, name: d.name.name, fqn: "", file, type: d.type });
		}
		for (const def of defs) {
			if (!inPackage) {
				file.privateDefs.set(def.name, def);
				continue;
			}
			def.fqn = file.pkg ? `${file.pkg}.${def.name}` : def.name;
			this.defs.set(def.fqn, def);
		}
	}

	/**
	 * AS3 name lookup for a definition used without qualification: this file's
	 * private definitions, then explicit imports, the same package, `.*`
	 * imports, and finally the top-level package.
	 */
	resolve(name: string, file: SourceFile): Def | null {
		const local = file.privateDefs.get(name);
		if (local) return local;
		if (name.includes(".")) return this.defs.get(name) ?? null;
		for (const imp of file.imports) {
			if (imp.endsWith("." + name)) {
				const def = this.defs.get(imp);
				if (def) return def;
			}
		}
		const samePackage = this.defs.get(file.pkg ? `${file.pkg}.${name}` : name);
		if (samePackage) return samePackage;
		for (const imp of file.imports) {
			if (imp.endsWith(".*")) {
				const def = this.defs.get(`${imp.slice(0, -2)}.${name}`);
				if (def) return def;
			}
		}
		return this.defs.get(name) ?? null;
	}

	resolveClass(type: A.TypeRef | string, file: SourceFile): ClassInfo | null {
		const def = this.resolve(typeof type === "string" ? type : type.name, file);
		return def?.kind === "class" ? def : null;
	}

	superclass(cls: ClassInfo): ClassInfo | null {
		if (cls.decl.interface || cls.decl.extends.length === 0) return null;
		return this.resolveClass(cls.decl.extends[0], cls.file);
	}

	/** Whether a class is or extends a Flash or Flex class, and neither it nor an ancestor is dynamic, as MovieClip is. */
	isSealedPlatformClass(cls: ClassInfo): boolean {
		let platform = false;
		const seen = new Set<ClassInfo>();
		for (let c: ClassInfo | null = cls; c && !seen.has(c); c = this.superclass(c)) {
			seen.add(c);
			if (c.decl.modifiers.some((m) => m.name === "dynamic")) return false;
			platform ||= c.file.platform === true;
		}
		return platform;
	}

	/** Find a member on a class or its ancestors, nearest class first. */
	findMember(cls: ClassInfo, name: string): MemberInfo | null {
		const seen = new Set<ClassInfo>();
		for (let c: ClassInfo | null = cls; c && !seen.has(c); c = this.superclass(c)) {
			seen.add(c);
			const m = c.members.get(name);
			if (m) return m;
		}
		return null;
	}

	/**
	 * The other files `file` refers to: through names in code, type annotations,
	 * base classes and interfaces, and single-class imports. Wildcard imports
	 * don't count. Local variables aren't told apart from definitions, so a
	 * local that shares a class's name over-counts, which only ever adds files.
	 */
	dependencies(file: SourceFile): Set<SourceFile> {
		const deps = new Set<SourceFile>();
		const add = (name: string): void => {
			const def = this.resolve(name, file);
			if (def && def.file !== file && !def.file.platform) deps.add(def.file);
		};
		forEachNode(file.program, (n) => {
			if (n.kind === "Ident") add(n.name);
			else if (n.kind === "Import" && !n.name.endsWith(".*")) add(n.name);
			// Type references are the only nodes with a name and type arguments.
			else if (n.kind === undefined && typeof n.name === "string" && Array.isArray(n.args)) add(n.name);
		});
		return deps;
	}

	/**
	 * Files reachable from `entry` by following dependencies. The Flex
	 * compiler builds only classes reachable from the main class, so these are
	 * the files the game is made of; the rest is unused, and some of it doesn't
	 * even compile.
	 */
	reachableFrom(entry: string): Set<SourceFile> {
		const start = this.files.get(entry);
		if (!start) throw new Error(`No parsed file ${entry}`);
		const seen = new Set<SourceFile>([start]);
		const queue = [start];
		while (queue.length) {
			for (const dep of this.dependencies(queue.pop()!)) {
				if (seen.has(dep)) continue;
				seen.add(dep);
				queue.push(dep);
			}
		}
		return seen;
	}

	// ---- Load order ----

	private exportNames: Map<Def, string> | undefined;

	/** A definition's name in all.ts: its own, or, for the few names several definitions share, a unique alias. */
	exportName(def: Def): string {
		if (!this.exportNames) {
			const count = new Map<string, number>();
			for (const d of this.defs.values()) if (!d.file.platform) count.set(d.name, (count.get(d.name) ?? 0) + 1);
			this.exportNames = new Map([...this.defs.values()].map((d) => [d, count.get(d.name)! > 1 ? `${d.name}$${d.fqn.split(".").slice(0, -1).join("_")}` : d.name]));
		}
		return this.exportNames.get(def) ?? def.name;
	}

	private firstUse: Set<ClassInfo> | undefined;

	/**
	 * Whether a class's statics must wait for the class's first use, as AS3
	 * runs them, rather than run at load time: true when its static
	 * initializers, followed into everything they run, read the running game
	 * (`CoC.instance`), which doesn't exist until the game has started, or
	 * create an `[Embed]` asset, whose file is read once the classes have
	 * loaded. Also true when they read a static of a class that waits, since
	 * that would run its initializers at load time after all.
	 */
	initializesOnFirstUse(cls: ClassInfo): boolean {
		if (!this.firstUse) {
			const waiting = new Set<ClassInfo>();
			const readers = new Map<ClassInfo, ClassInfo[]>();
			for (const c of this.allClasses()) {
				if (c.fqn === GAME_STATE) continue;
				const reads = this.readsAtLoad(c);
				if (reads.game) waiting.add(c);
				for (const other of reads.statics) if (other !== c) readers.set(other, [...(readers.get(other) ?? []), c]);
			}
			const queue = [...waiting];
			while (queue.length) {
				for (const reader of readers.get(queue.pop()!) ?? []) {
					if (!waiting.has(reader)) {
						waiting.add(reader);
						queue.push(reader);
					}
				}
			}
			this.firstUse = waiting;
		}
		return this.firstUse.has(cls);
	}

	/**
	 * Whether a static statement of a class that waits for first use can still
	 * run while loading, as the converted class runs it: when what it runs
	 * reads neither the running game nor a static that waits.
	 */
	runsAtLoad(cls: ClassInfo, stmt: A.StaticInit): boolean {
		const reads = this.readsAtLoad(cls, [stmt]);
		return !reads.game && ![...reads.statics].some((c) => this.initializesOnFirstUse(c));
	}

	/**
	 * What a class's static initializers, or `code` of it, read while loading,
	 * followed into everything they run: whether they read the running game
	 * or create an asset, and the classes whose static fields they read that
	 * would wait with their class: those initialized with more than a
	 * constant. `CoC.instance` is null while loading, so code that runs only
	 * once it is set is skipped, as in `if (CoC.instance && CoC.instance.mainView) ...`.
	 */
	private readsAtLoad(cls: ClassInfo, code: unknown[] = staticInitializers(cls.decl)): { game: boolean; statics: Set<ClassInfo> } {
		const statics = new Set<ClassInfo>();
		let game = false;
		const work: LoadTimeCode[] = code.map((c) => ({ code: c, file: cls.file, cls }));
		const seen = new Set<unknown>();
		while (work.length && !game) {
			const at = work.pop()!;
			if (seen.has(at.code)) continue;
			seen.add(at.code);
			forEachNodeWhileLoading(at.code, (e) => this.isGameInstance(e, at.file), (n) => {
				if (this.isGameInstance(n, at.file) || this.createsAsset(n, at)) game = true;
				const field = this.staticFieldRead(n, at);
				const init = field && this.fieldDecl(field)?.d.init;
				if (init && !isConstantInit(init)) statics.add(field.owner);
				work.push(...this.codeRunBy(n, at), ...this.instanceCodeRunBy(n, at));
			});
		}
		return { game, statics };
	}

	/** Whether `e` is `CoC.instance`, the running game. */
	private isGameInstance(e: any, file: SourceFile): boolean {
		return e.kind === "Member" && e.op === "." && e.property.name === "instance" && e.object.kind === "Ident" && this.resolve(e.object.name, file)?.fqn === GAME_STATE;
	}

	/** Whether `n` creates an `[Embed]` asset, as `new Asset()`: the converted game reads assets' files only once its classes have loaded. */
	private createsAsset(n: any, at: LoadTimeCode): boolean {
		const m = n.kind === "New" ? this.staticFieldRead(n.callee, at) : null;
		return !!m && !!this.fieldDecl(m)?.field.metadata.some((s) => m.owner.file.src.startsWith("[Embed", s.start));
	}

	/** A field member's declaration, and its declarator in it. */
	private fieldDecl(m: MemberInfo): { field: A.FieldDef; d: A.Declarator } | null {
		for (const field of classMembers(m.owner.decl)) {
			if (field.kind === "Field") for (const d of field.decl.decls) if (d.name.name === m.name) return { field, d };
		}
		return null;
	}

	/** The static field node `n` reads, as `Cls.field` or a bare `field` in its class's code. */
	private staticFieldRead(n: any, at: LoadTimeCode): MemberInfo | null {
		let m: MemberInfo | null = null;
		if (n.kind === "Member" && n.object.kind === "Ident" && !this.localsOf(at.fn).has(n.object.name)) {
			const owner = this.resolveClass(n.object.name, at.file);
			m = owner && this.findMember(owner, n.property.name);
		}
		else if (n.kind === "Ident" && at.cls && !this.localsOf(at.fn).has(n.name)) m = this.findMember(at.cls, n.name);
		return m?.static && (m.kind === "field" || m.kind === "const") ? m : null;
	}

	private locals = new WeakMap<A.FunctionNode, Map<string, A.TypeRef | null>>();

	/** A function's parameters and local variables, with their declared types. */
	private localsOf(fn: A.FunctionNode | undefined): Map<string, A.TypeRef | null> {
		if (!fn) return new Map();
		let out = this.locals.get(fn);
		if (!out) {
			const found = new Map(fn.params.map((p) => [p.name.name, p.type]));
			forEachLoadTimeNode(fn.body, (n) => {
				if (n.kind === "Var") for (const d of n.decls) found.set(d.name.name, d.type);
			});
			out = found;
			this.locals.set(fn, out);
		}
		return out;
	}

	private instanceMembers: Map<string, (LoadTimeCode & { cls: ClassInfo; accessor: "get" | "set" | null })[]> | undefined;

	/**
	 * The instance methods and accessors node `n` may run: a call `x.m()` or
	 * `m()`, or a read or write of `x.p` or `p`. The receiver's declared type
	 * picks the member, and overrides in subclasses count too. A receiver of
	 * unknown type could be anything, so every class's member of that name
	 * counts, unless `knownOnly` leaves those out.
	 */
	private instanceCodeRunBy(n: any, at: LoadTimeCode, knownOnly = false): LoadTimeCode[] {
		const call = n.kind === "Call";
		const target = call ? n.callee : n;
		let name: string;
		let owner: ClassInfo | "any" | null;
		if (target.kind === "Ident") {
			name = target.name;
			owner = this.localsOf(at.fn).has(name) ? null : at.cls;
		}
		else if (target.kind === "Member" && target.op === ".") {
			name = target.property.name;
			owner = this.receiverClass(target.object, at);
		}
		else return [];
		if (knownOnly && owner === "any") return [];
		const m = owner && owner !== "any" ? this.findMember(owner, name) : null;
		if (owner !== "any" && (!m || m.static || m.kind === "field" || m.kind === "const" || (m.kind === "method" && !call))) return [];
		if (!this.instanceMembers) {
			this.instanceMembers = new Map();
			for (const k of this.allClasses()) {
				for (const d of classMembers(k.decl)) {
					if (d.kind !== "Method" || !d.fn.body || !d.fn.name || d.fn.name.name === k.name || d.modifiers.some((x) => x.name === "static")) continue;
					const list = this.instanceMembers.get(d.fn.name.name) ?? [];
					list.push({ code: d.fn.body, file: k.file, cls: k, fn: d.fn, accessor: d.fn.accessor });
					this.instanceMembers.set(d.fn.name.name, list);
				}
			}
		}
		return (this.instanceMembers.get(name) ?? []).filter((x) => (call || x.accessor) && (!m || this.inherits(x.cls, m.owner)));
	}

	/** The class a member access's receiver is an instance of: "any" when its type is unknown, null when it's none of the game's classes. */
	private receiverClass(e: A.Expr, at: LoadTimeCode): ClassInfo | "any" | null {
		while (e.kind === "Paren") e = e.expr;
		if (e.kind === "This") return at.cls;
		if (e.kind === "Super") return at.cls && this.superclass(at.cls);
		if (e.kind === "New") return e.callee.kind === "Ident" ? this.resolveClass(e.callee.name, at.file) : "any";
		if (e.kind === "Call") return this.returnClass(e.callee, at);
		if (e.kind !== "Ident") return "any";
		const locals = this.localsOf(at.fn);
		if (locals.has(e.name)) return this.typeClass(locals.get(e.name)!, at.file);
		const def = this.resolve(e.name, at.file);
		// A class name: its statics, which codeRunBy follows.
		if (def?.kind === "class") return null;
		if (def) return this.typeClass(def.type, def.file);
		const field = at.cls && this.findMember(at.cls, e.name);
		// Otherwise a global the game doesn't define, such as Math or stage.
		return field ? this.typeClass(field.type, field.owner.file) : null;
	}

	/** The class a call returns: what its method or function declares, or the class of a cast such as `PerkType(x)`. */
	private returnClass(callee: A.Expr, at: LoadTimeCode): ClassInfo | "any" | null {
		const locals = this.localsOf(at.fn);
		let fn: MemberInfo | Def | null = null;
		if (callee.kind === "Ident" && !locals.has(callee.name)) {
			fn = (at.cls && this.findMember(at.cls, callee.name)) ?? this.resolve(callee.name, at.file);
			if (fn?.kind === "class") return fn;
		}
		else if (callee.kind === "Member" && callee.op === ".") {
			const o = callee.object;
			const owner = (o.kind === "Ident" && !locals.has(o.name) && this.resolveClass(o.name, at.file)) || this.receiverClass(o, at);
			fn = owner && owner !== "any" ? this.findMember(owner, callee.property.name) : null;
		}
		if (fn?.kind === "method") return this.typeClass(fn.type, fn.owner.file);
		return fn?.kind === "function" ? this.typeClass(fn.type, fn.file) : "any";
	}

	private typeClass(type: A.TypeRef | null, file: SourceFile): ClassInfo | "any" | null {
		if (!type || type.name === "*") return "any";
		// shortcut: a value declared `Object` is taken as plain data, as upstream uses it (option bags, saves),
		// so `params.description` runs no getter. Make it "any" if a class instance turns up behind one.
		if (type.name === "Object") return null;
		const cls = this.resolveClass(type, file);
		// Implementing an interface doesn't make a class its subclass, so its implementations are found by name.
		return cls?.decl.interface ? "any" : cls;
	}

	private subclasses: Map<ClassInfo, ClassInfo[]> | undefined;

	/** Whether `test` holds for a class or a class extending it. */
	private inHierarchy(cls: ClassInfo, test: (c: ClassInfo) => boolean): boolean {
		if (!this.subclasses) {
			this.subclasses = new Map();
			for (const c of this.allClasses()) {
				const base = this.superclass(c);
				if (base) this.subclasses.set(base, [...(this.subclasses.get(base) ?? []), c]);
			}
		}
		const seen = new Set<ClassInfo>();
		const work = [cls];
		while (work.length) {
			const c = work.pop()!;
			if (seen.has(c)) continue;
			seen.add(c);
			if (test(c)) return true;
			work.push(...(this.subclasses.get(c) ?? []));
		}
		return false;
	}

	/** Whether instances of a class, or of a class extending it, have methods to bind; see bindMethods in src/as3/builtins.ts. */
	hasInstanceMethods(cls: ClassInfo): boolean {
		return this.inHierarchy(cls, (c) => [...c.members.values()].some((m) => m.kind === "method" && !m.static));
	}

	/** Whether a class has a game class above it, rather than none, a Flash one, or one the converter can't find. */
	hasGameBase(cls: ClassInfo): boolean {
		const base = this.superclass(cls);
		return base !== null && !base.file.platform;
	}

	/**
	 * Whether a class sets its fields or runs constructor code before its base class's constructor, as AS3 does and
	 * JavaScript can't: one with a game class above it that has instance fields or statements before super(). Its
	 * root's initFields does it; see src/as3/construct.ts.
	 */
	initializesEarly(cls: ClassInfo): boolean {
		if (!this.hasGameBase(cls)) return false;
		if (this.hasInstanceFields(cls)) return true;
		const ctor = cls.decl.members.find((m): m is A.MethodDef => m.kind === "Method" && m.fn.name?.name === cls.name && !m.fn.accessor);
		return (ctor?.fn.body?.body.findIndex(isSuperCall) ?? 0) > 0;
	}

	/** Whether a class itself declares the getter or the setter of an instance property. */
	hasAccessor(cls: ClassInfo, name: string, half: "get" | "set"): boolean {
		return classMembers(cls.decl).some((d) => d.kind === "Method" && d.fn.name?.name === name && d.fn.accessor === half && !d.modifiers.some((x) => x.name === "static"));
	}

	/**
	 * Whether a class above this one has the getter or the setter of an instance property: as an accessor, or as a
	 * variable, which only a Flash class can have there and its hand-written class has as both. A constant is only read.
	 */
	inheritsAccessor(cls: ClassInfo, name: string, half: "get" | "set"): boolean {
		const seen = new Set<ClassInfo>();
		for (let c = this.superclass(cls); c && !seen.has(c); c = this.superclass(c)) {
			seen.add(c);
			const m = c.members.get(name);
			if (!m || m.static) continue;
			if (m.kind === "field") return true;
			if (m.kind === "const") return half === "get";
			if (m.kind !== "accessor") return false;
			if (this.hasAccessor(c, name, half)) return true;
		}
		return false;
	}

	/** Whether a class declares instance fields, not counting its ancestors'. */
	hasInstanceFields(cls: ClassInfo): boolean {
		return [...cls.members.values()].some((m) => (m.kind === "field" || m.kind === "const") && !m.static);
	}

	/** Whether a class extending this one initializes early, so this one, at the root, calls initFields. */
	hasEarlySubclass(cls: ClassInfo): boolean {
		return this.inHierarchy(cls, (c) => c !== cls && this.initializesEarly(c));
	}

	/** Every class, file-private ones included. */
	private allClasses(): ClassInfo[] {
		return [...this.files.values()].flatMap((file) => fileItems(file).flatMap((item) => (item.kind === "Class" ? this.classInfo(file, item) ?? [] : [])));
	}

	private inherits(cls: ClassInfo, base: ClassInfo): boolean {
		const seen = new Set<ClassInfo>();
		for (let c: ClassInfo | null = cls; c && !seen.has(c); c = this.superclass(c)) {
			if (c === base) return true;
			seen.add(c);
		}
		return false;
	}

	/**
	 * The other files that must finish loading before `file` can: the base
	 * classes and interfaces it extends or implements, and whatever its load-time code uses, followed into
	 * the constructors, static methods and static getters that code calls, and the instance methods and
	 * accessors it calls on a receiver whose class is known, as `initRaceMemory()` in a constructor.
	 * Receivers of unknown type are left out: every class's method of the name would make cycles.
	 * Load-time code is static initializers, static statements and file-level
	 * code, except the initializers of classes that initialize on first use.
	 */
	loadDependencies(file: SourceFile): Set<SourceFile> {
		const deps = new Set<SourceFile>();
		const work: LoadTimeCode[] = [];
		for (const item of fileItems(file)) {
			if (item.kind !== "Class") {
				if (item.kind === "Field") for (const d of item.decl.decls) if (d.init) work.push({ code: d.init, file, cls: null });
				if (item.kind === "StaticInit") work.push({ code: item.stmt, file, cls: null });
				continue;
			}
			const cls = this.classInfo(file, item);
			if (!cls) continue;
			// Interfaces too: defineInterface and implementInterfaces read them while loading.
			for (const t of [...item.extends, ...item.implements]) {
				const base = this.resolve(t.name, file);
				if (base) deps.add(base.file);
			}
			const firstUse = this.initializesOnFirstUse(cls);
			for (const init of staticInitializers(item)) {
				if (firstUse && init.kind !== "StaticInit" && !isConstantInit(init)) continue;
				work.push({ code: init, file, cls });
			}
		}
		const seen = new Set<unknown>();
		while (work.length) {
			const at = work.pop()!;
			if (seen.has(at.code)) continue;
			seen.add(at.code);
			forEachLoadTimeNode(at.code, (n) => {
				if (n.kind === "Ident") {
					const def = this.resolve(n.name, at.file);
					if (def) deps.add(def.file);
				}
				work.push(...this.codeRunBy(n, at), ...this.instanceCodeRunBy(n, at, true));
			});
		}
		deps.delete(file);
		return deps;
	}

	/**
	 * The code node `n` runs besides its own: the constructors of a class it
	 * creates, and the static methods and getters it calls or reads.
	 */
	private codeRunBy(n: any, at: LoadTimeCode): LoadTimeCode[] {
		const out: LoadTimeCode[] = [];
		if (n.kind === "New" && n.callee.kind === "Ident") {
			// Constructing runs the constructors and instance field initializers of the class and its ancestors.
			for (let k = this.resolveClass(n.callee.name, at.file); k; k = this.superclass(k)) {
				for (const m of classMembers(k.decl)) {
					const isStatic = (m.kind === "Method" || m.kind === "Field") && m.modifiers.some((x) => x.name === "static");
					if (m.kind === "Method" && m.fn.name?.name === k.name && !m.fn.accessor && m.fn.body) out.push({ code: m.fn.body, file: k.file, cls: k, fn: m.fn });
					if (m.kind === "Field" && !isStatic) for (const d of m.decl.decls) if (d.init) out.push({ code: d.init, file: k.file, cls: k });
				}
			}
		}
		else if (n.kind === "Call" || n.kind === "Member" || n.kind === "Ident") {
			// A static method call or getter read, as `Cls.m()` or `Cls.p`, or bare in its class's code, inherited ones included.
			const target = n.kind === "Call" ? n.callee : n;
			let owner: ClassInfo | null = null;
			let name: string | null = null;
			if (target.kind === "Member" && target.object.kind === "Ident") {
				owner = this.resolveClass(target.object.name, at.file);
				name = target.property.name;
			}
			else if (target.kind === "Ident" && at.cls && !this.localsOf(at.fn).has(target.name)) {
				owner = at.cls;
				name = target.name;
			}
			const m = owner && name ? this.findMember(owner, name) : null;
			if (m?.static) {
				for (const def of classMembers(m.owner.decl)) {
					if (def.kind === "Method" && def.fn.name?.name === m.name && def.fn.body && (def.fn.accessor === "get" || (n.kind === "Call" && !def.fn.accessor))) {
						out.push({ code: def.fn.body, file: m.owner.file, cls: m.owner, fn: def.fn });
					}
				}
			}
		}
		return out;
	}

	/**
	 * `files` in an order where each comes after its load dependencies, ties
	 * broken by path so the order is stable. Every converted module imports
	 * game classes through all.ts, which lists them in this order, so this is
	 * the order they load in.
	 */
	loadOrder(files: Iterable<SourceFile>): SourceFile[] {
		const list = [...files].sort((a, b) => a.path.localeCompare(b.path));
		const included = new Set(list);
		const waitingOn = new Map<SourceFile, Set<SourceFile>>();
		const dependents = new Map<SourceFile, SourceFile[]>();
		for (const f of list) {
			const deps = new Set([...this.loadDependencies(f)].filter((d) => included.has(d)));
			waitingOn.set(f, deps);
			for (const d of deps) dependents.set(d, [...(dependents.get(d) ?? []), f]);
		}
		const order: SourceFile[] = [];
		const ready = list.filter((f) => waitingOn.get(f)!.size === 0);
		while (ready.length) {
			const f = ready.shift()!;
			order.push(f);
			for (const d of dependents.get(f) ?? []) {
				const deps = waitingOn.get(d)!;
				deps.delete(f);
				if (deps.size === 0) {
					const at = ready.findIndex((r) => r.path.localeCompare(d.path) > 0);
					ready.splice(at < 0 ? ready.length : at, 0, d);
				}
			}
		}
		if (order.length < list.length) {
			const stuck = list.filter((f) => waitingOn.get(f)!.size > 0);
			throw new Error(`Load-order cycle among: ${stuck.slice(0, 10).map((f) => f.path).join(", ")}${stuck.length > 10 ? ", ..." : ""}`);
		}
		return order;
	}

	private classInfo(file: SourceFile, decl: A.ClassDecl): ClassInfo | null {
		const def = file.privateDefs.get(decl.name.name) ?? this.defs.get(file.pkg ? `${file.pkg}.${decl.name.name}` : decl.name.name);
		return def?.kind === "class" ? def : null;
	}
}

/** The class whose instance holds the game's state, which doesn't exist until the game starts. */
const GAME_STATE = "classes.CoC";

/** The game's entry point: the document class upstream's build compiles. */
export const ENTRY_POINT = "classes/CoC.as";

/** A statement that calls the base class's constructor, `super(...)`. */
export function isSuperCall(s: A.Stmt): s is A.ExprStmt & { expr: A.Call } {
	return s.kind === "ExprStmt" && s.expr.kind === "Call" && s.expr.callee.kind === "Super";
}

/**
 * A static initializer that can't have side effects or read anything: only
 * literals and operators over them. Anything else may call into other
 * classes, so its timing matters.
 */
export function isConstantInit(e: A.Expr): boolean {
	switch (e.kind) {
		case "Literal":
			return true;
		case "Unary":
			return isConstantInit(e.arg);
		case "Binary":
			return isConstantInit(e.left) && isConstantInit(e.right);
		case "Paren":
			return isConstantInit(e.expr);
		case "Cond":
			return isConstantInit(e.test) && isConstantInit(e.then) && isConstantInit(e.else);
		case "Array":
			return e.elements.every((x) => !x || isConstantInit(x));
		case "Object":
			return e.props.every((p) => isConstantInit(p.value));
		default:
			return false;
	}
}

/** A class's members, with CONFIG:: blocks flattened. */
export function classMembers(decl: A.ClassDecl): A.Definition[] {
	const out: A.Definition[] = [];
	const add = (ms: A.Definition[]): void => {
		for (const m of ms) {
			if (m.kind === "ConfigMembers") add(m.members);
			else out.push(m);
		}
	};
	add(decl.members);
	return out;
}

/** A class's static field initializers and static statements, in declaration order. */
function staticInitializers(decl: A.ClassDecl): (A.Expr | A.StaticInit)[] {
	const out: (A.Expr | A.StaticInit)[] = [];
	for (const m of classMembers(decl)) {
		if (m.kind === "Field" && m.modifiers.some((x) => x.name === "static")) for (const d of m.decl.decls) if (d.init) out.push(d.init);
		if (m.kind === "StaticInit") out.push(m);
	}
	return out;
}

/** The definitions in a file, inside and outside its package block. */
function fileItems(file: SourceFile): A.Definition[] {
	return file.program.items.flatMap((item) => (item.kind === "Package" ? item.body : [item]));
}

/** Like forEachNode, but skipping function bodies, which don't run when the code around them does. */
function forEachLoadTimeNode(node: unknown, visit: (n: any) => void): void {
	if (Array.isArray(node)) {
		for (const child of node) forEachLoadTimeNode(child, visit);
		return;
	}
	if (!node || typeof node !== "object") return;
	const n = node as { kind?: string };
	if (n.kind === "Function" || n.kind === "FunctionDecl") return;
	visit(n);
	for (const value of Object.values(n)) if (value && typeof value === "object") forEachLoadTimeNode(value, visit);
}

/**
 * Like forEachLoadTimeNode, but skipping code that `isNull` keeps from
 * running: in `a && b`, `if (a && b) ...` and `a && b ? ... : ...`, the code
 * after an operand that is null. The null operand itself isn't visited either.
 */
function forEachNodeWhileLoading(node: unknown, isNull: (e: A.Expr) => boolean, visit: (n: any) => void): void {
	const walk = (x: unknown): void => forEachNodeWhileLoading(x, isNull, visit);
	const conjuncts = (e: A.Expr): A.Expr[] => (e.kind === "Paren" ? conjuncts(e.expr) : e.kind === "Binary" && e.op === "&&" ? [...conjuncts(e.left), ...conjuncts(e.right)] : [e]);
	// Visits the operands up to the first null one.
	const until = (test: A.Expr): void => {
		for (const e of conjuncts(test)) {
			if (isNull(e)) return;
			walk(e);
		}
	};
	if (Array.isArray(node)) {
		for (const child of node) walk(child);
		return;
	}
	if (!node || typeof node !== "object") return;
	const n = node as A.Expr | A.Stmt;
	if (n.kind === "Binary" && n.op === "&&") {
		until(n);
		return;
	}
	if ((n.kind === "If" || n.kind === "Cond") && conjuncts(n.test).some(isNull)) {
		until(n.test);
		walk(n.else);
		return;
	}
	if (n.kind === "Function" || n.kind === "FunctionDecl") return;
	visit(n);
	for (const value of Object.values(n)) if (value && typeof value === "object") walk(value);
}

/** Code that runs at load time, with what its names mean: its file, its class, and the function it's the body of. */
interface LoadTimeCode {
	code: unknown;
	file: SourceFile;
	cls: ClassInfo | null;
	fn?: A.FunctionNode;
}

/** Call `visit` on every object in the syntax tree below `node`, typed loosely since it sees every node kind. */
function forEachNode(node: unknown, visit: (n: any) => void): void {
	if (Array.isArray(node)) {
		for (const child of node) forEachNode(child, visit);
		return;
	}
	if (!node || typeof node !== "object") return;
	visit(node);
	for (const value of Object.values(node)) if (value && typeof value === "object") forEachNode(value, visit);
}

function addMembers(cls: ClassInfo, m: A.Definition): void {
	if (m.kind === "ConfigMembers") {
		for (const inner of m.members) addMembers(cls, inner);
		return;
	}
	if (m.kind !== "Method" && m.kind !== "Field") return;
	const isStatic = m.modifiers.some((x) => x.name === "static");
	const isPrivate = m.modifiers.some((x) => x.name === "private");
	if (m.kind === "Method") {
		const fn = m.fn;
		if (!fn.name || fn.name.name === cls.name) return;
		const type = fn.accessor === "set" ? fn.params[0]?.type ?? null : fn.returnType;
		const existing = cls.members.get(fn.name.name);
		// A getter and setter pair is one member; keep the getter's type if both exist.
		if (existing && existing.kind === "accessor" && fn.accessor) return;
		cls.members.set(fn.name.name, {
			name: fn.name.name, static: isStatic, private: isPrivate, kind: fn.accessor ? "accessor" : "method", type, fn: fn.accessor ? null : fn, owner: cls,
		});
		return;
	}
	const kind = m.decl.keyword.name === "const" ? "const" : "field";
	for (const d of m.decl.decls) {
		cls.members.set(d.name.name, { name: d.name.name, static: isStatic, private: isPrivate, kind, type: d.type, fn: null, owner: cls });
	}
}

const PLATFORM_DIR = fileURLToPath(new URL("platform/", import.meta.url));
let platformParsed: { path: string; src: string; program: A.Program }[] | undefined;

/**
 * The declarations of the Flash and Flex classes upstream uses, from converter/platform/, parsed once: like Flash's own
 * playerglobal.swc, they give the converter each class's members and their types. A file there declares one package.
 */
function platformPrograms(): { path: string; src: string; program: A.Program }[] {
	platformParsed ??= listAs3Files(PLATFORM_DIR).map((abs) => {
		const src = readFileSync(abs, "utf8");
		return { path: `platform/${relative(PLATFORM_DIR, abs).split(sep).join("/")}`, src, program: parse(src) };
	});
	return platformParsed;
}

/** Load every .as file from the `classes` folder of an upstream CoCX checkout. */
export function loadUpstream(checkout: string): Corpus {
	const root = join(checkout, "classes");
	return new Corpus(listAs3Files(root).map((abs) => [relative(root, abs).split(sep).join("/"), readFileSync(abs, "utf8")]));
}
