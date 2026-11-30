/**
 * AS3 operators, loops and globals that JavaScript has no direct equivalent for.
 * The converter rewrites `x is T` to `isType(x, T)`, `x as T` to
 * `asType(x, T)`, `for each (v in o)` to `for (v of eachValue(o))`, and
 * `CONFIG::debug` to `CONFIG.debug`, and `[Embed]` fields to `embed(...)`.
 * Interfaces get a runtime value from `defineInterface`, and implementing
 * classes call `implementInterfaces`.
 */
import { int, uint } from "./coerce.ts";

/**
 * AS3 conditional-compilation flags. Upstream's build sets them per target
 * (debug or release SWF, Flash standalone or Adobe AIR); this build is
 * neither Flash target, and the code behind those two flags is
 * platform code that gets rewritten by hand.
 */
export const CONFIG = { debug: false, release: true, AIR: false, STANDALONE: false };

/**
 * An `[Embed]` asset. The Flex compiler builds the file into the SWF as a
 * class, and `new Asset()` returns its content: a Bitmap, a ByteArray or a
 * font. Here each asset is still a class of its own, so `new` works and
 * nothing that checks it against null changes, but the class only names the
 * file: its path in the upstream checkout, such as "res/sprites/aiko.png",
 * and the metadata's other attributes. Loading the file is platform code.
 */
export function embed(source: string, attributes: Readonly<Record<string, string>> = {}) {
	return class EmbeddedAsset {
		static readonly source = source;
		static readonly attributes = attributes;
	};
}

/** AS3 `trace(...)`: arguments joined by spaces, like the Flash debug log. */
export function trace(...args: unknown[]): void {
	console.log(args.map(String).join(" "));
}

type Constructor<T> = abstract new (...args: any[]) => T;

/**
 * An AS3 interface at runtime. TypeScript interfaces disappear when the types
 * are stripped, but AS3's `x is IFoo` and `x as IFoo` check them, so each
 * converted interface also exports one of these under its own name.
 */
class InterfaceType {
	readonly name: string;
	readonly bases: readonly InterfaceType[];
	/** Set on the prototype of each implementing class, so subclasses inherit it as in AS3. */
	readonly mark: symbol;

	constructor(name: string, bases: InterfaceType[]) {
		this.name = name;
		this.bases = bases;
		this.mark = Symbol(name);
	}
}

/** `export const IFoo = defineInterface("IFoo", IBase);`, next to `export interface IFoo extends IBase`. */
export function defineInterface(name: string, ...bases: InterfaceType[]): InterfaceType {
	return new InterfaceType(name, bases);
}

/** A class's `implements` list, from a static block in its body. Implementing an interface implements its bases too. */
export function implementInterfaces(cls: Function, ...interfaces: InterfaceType[]): void {
	for (const i of interfaces) {
		cls.prototype[i.mark] = true;
		implementInterfaces(cls, ...i.bases);
	}
}

/** AS3 `value is type`. Primitive types are checked the AS3 way, so 2.5 is a Number but not an int. */
export function isType(value: unknown, type: unknown): boolean {
	if (value === null || value === undefined) return false;
	switch (type) {
		case int: return typeof value === "number" && (value | 0) === value;
		case uint: return typeof value === "number" && value >>> 0 === value;
		case Number: return typeof value === "number";
		case String: return typeof value === "string";
		case Boolean: return typeof value === "boolean";
		case Array: return Array.isArray(value);
		case Function: return typeof value === "function";
		case Object: return true;
	}
	if (type instanceof InterfaceType) return (value as Record<symbol, unknown>)[type.mark] === true;
	return typeof type === "function" && value instanceof (type as Constructor<unknown>);
}

/** AS3 `value as type`: the value itself if it is of that type, otherwise null. */
export function asType<T>(value: unknown, type: Constructor<T>): T | null;
export function asType(value: unknown, type: unknown): any;
export function asType(value: unknown, type: unknown): unknown {
	return isType(value, type) ? value : null;
}

/**
 * What `for each (v in collection)` visits: an array's elements, a Map's
 * values, or an object's own enumerable property values. Null and
 * undefined visit nothing, as in AS3.
 */
export function eachValue<T = any>(collection: unknown): Iterable<T> {
	if (collection === null || collection === undefined) return [];
	if (Array.isArray(collection)) return collection;
	if (collection instanceof Map) return collection.values();
	return Object.values(collection as object);
}
