/**
 * The whole upstream source tree, parsed, with an index of every definition
 * and every class's members. Converting one file needs this, because AS3 lets
 * code use inherited members and imported classes without saying where they
 * come from.
 */
import { readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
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

	/** `sources` maps paths under the AS3 source root ("classes/Player.as") to file contents. */
	constructor(sources: Iterable<[string, string]>) {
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
			if (def && def.file !== file) deps.add(def.file);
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
}

/** The game's entry point: the document class upstream's build compiles. */
export const ENTRY_POINT = "classes/CoC.as";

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

/** Load every .as file from the `classes` folder of an upstream CoCX checkout. */
export function loadUpstream(checkout: string): Corpus {
	const root = join(checkout, "classes");
	return new Corpus(listAs3Files(root).map((abs) => [relative(root, abs).split(sep).join("/"), readFileSync(abs, "utf8")]));
}
