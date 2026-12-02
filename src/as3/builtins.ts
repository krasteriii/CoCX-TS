/**
 * AS3 operators, loops and globals that JavaScript has no direct equivalent for.
 * The converter rewrites `x is T` to `isType(x, T)`, `x as T` to
 * `asType(x, T)`, `for each (v in o)` to `for (v of eachValue(o))`, and
 * `CONFIG::debug` to `CONFIG.debug`. `[Embed]` fields become `embed(...)`, from embed.ts.
 * Interfaces get a runtime value from `defineInterface`, and implementing
 * classes call `implementInterfaces`. Every class calls `registerClass` with
 * its AS3 name, for `getQualifiedClassName` and `getDefinitionByName`.
 * It also stands in for the few Flash and Flex library classes game logic
 * uses: `IllegalOperationError`, `NumberFormatter`, mx.logging's `Log`,
 * `TraceTarget` and `LogEventLevel`, and `Proxy`, which DefaultDict extends,
 * the types of the `IExternalizable` interface that Enum implements,
 * `Keyboard`'s key codes, `SharedObject`, the local storage saves use,
 * `navigateToURL` with its `URLRequest`, `ByteArray`, whose AMF3 save
 * files are written in, and `registerClassAlias`, which names the classes AMF3
 * stores. The display list and the other platform classes are in src/as3/flash/.
 */
import { int, uint } from "./coerce.ts";
import { escape as escapeXml, XML, XMLList } from "./xml.ts";

/**
 * AS3 conditional-compilation flags. Upstream's build sets them per target
 * (debug or release SWF, Flash standalone or Adobe AIR), always with one of the last two on. A page is the
 * standalone target: only Saves reads STANDALONE, to save a file with FileReference and load one the player
 * picks. AIR would also turn on the mobile build's settings and DragButton's touch code.
 */
export const CONFIG = { debug: false, release: true, AIR: false, STANDALONE: true };

/** Each class's AS3 name, such as "classes.Scenes.NPCs::CelessScene", and each class by its dotted name. */
const classNames = new Map<unknown, string>([[Map, "flash.utils::Dictionary"]]);
const classesByName = new Map<string, Function>([["flash.utils.Dictionary", Map]]);

/**
 * `static { registerClass(Foo, "pkg::Foo"); }`, first in each converted class
 * body, so the name exists before the class's own static initializers run:
 * Enum's constructor asks for it while an enum's constants are created.
 */
export function registerClass(cls: Function, name: string): void {
	classNames.set(cls, name);
	classesByName.set(name.replace("::", "."), cls);
}

/**
 * flash.utils.getQualifiedClassName: the AS3 name of a value's class, or of a
 * class. Saves store some NPCs by it, and getDefinitionByName finds them again.
 * shortcut: an unregistered class or function gives its JavaScript name, where AS3 gives a file-private
 * class a compiler-numbered name and a plain function "Function". Upstream asks only for package classes, but for
 * MainViewManager's debug dump, where a Flash display object reads as "Sprite" for "flash.display::Sprite".
 * Register the Flash classes if game code compares their names.
 */
export function getQualifiedClassName(value: unknown): string {
	if (value === null) return "null";
	if (value === undefined) return "void";
	if (typeof value === "number") return isType(value, int) ? "int" : "Number";
	const cls = typeof value === "function" ? value : Object.getPrototypeOf(Object(value))?.constructor;
	return classNames.get(cls) ?? cls?.name ?? "Object";
}

/** flash.utils.getDefinitionByName, for registered classes. Takes "pkg.Foo" or "pkg::Foo", and throws AS3's error for any other name. */
export function getDefinitionByName(name: string): any {
	const cls = classesByName.get(name.replace("::", "."));
	if (!cls) throw new ReferenceError(`Error #1065: Variable ${name} is not defined.`);
	return cls;
}

/**
 * flash.utils.describeType: XML listing a class's static members, or an
 * instance's members including inherited ones. Upstream reads the names:
 * Enum.initEnum names each enum value from its class's `constant` children,
 * while loading. Utils.keys(o, true) lists `variable`, `constant` and
 * `method`, and EngineCore and DebugMenu list a scene's methods and variables.
 * Members are read from the JavaScript object without running a getter.
 * Methods and accessors come from the prototype chain first, so a method that
 * bindAllMethods copied onto the instance stays a method. Fields come from own
 * enumerable properties. A field's `type` is its value's class, where AS3
 * gives the declared one.
 * shortcut: stripped types can't tell const from var or public from private, so a class's fields all read as
 * `constant`, an instance's as `variable`, and private members are listed too. Exact for what upstream
 * describes: kFLAGS, CockTypesEnum and Keyboard have only public static consts. The rest is for debugging:
 * EngineCore names functions for its call log, also reading `metadata` and declared types, and Utils.keys lists
 * members for the gamedata exporter and debug menu. `factory`, `extendsClass` and `metadata` children are left
 * out. Make them exact if game code outside debugging reads them.
 */
export function describeType(value: unknown): XML {
	const isClass = typeof value === "function";
	const owners: object[] = [];
	if (isClass) owners.push(value);
	else if (value !== null && value !== undefined) {
		for (let p = Object.getPrototypeOf(Object(value)); p && p !== Object.prototype; p = Object.getPrototypeOf(p)) owners.push(p);
		owners.push(Object(value));
	}
	const attr = (s: string): string => `"${escapeXml(s, true)}"`;
	const typeOf = (v: unknown): string => v === null || v === undefined ? "*" : typeof v === "function" ? (classNames.has(v) ? "Class" : "Function") : getQualifiedClassName(v);
	const seen = new Set(["constructor"]);
	let markup = `<type name=${attr(getQualifiedClassName(value))}>`;
	for (const owner of owners) {
		for (const name of Object.getOwnPropertyNames(owner)) {
			if (seen.has(name)) continue;
			seen.add(name);
			const d = Object.getOwnPropertyDescriptor(owner, name)!;
			// Enumerable: a field, including a static that initOnFirstUse turned into an accessor. A class's own length, name and prototype aren't.
			if (d.enumerable) markup += `<${isClass ? "constant" : "variable"} name=${attr(name)} type=${attr("value" in d ? typeOf(d.value) : "*")}/>`;
			else if (d.get || d.set) markup += `<accessor name=${attr(name)} access="${d.get && d.set ? "readwrite" : d.get ? "readonly" : "writeonly"}"/>`;
			else if (typeof d.value === "function") markup += `<method name=${attr(name)}/>`;
		}
	}
	return XML.from(`${markup}</type>`);
}

/**
 * AS3 binds a method to its instance whenever code takes the method as a value, as in
 * `addEventListener(MouseEvent.CLICK, onClick)` or `addButton(0, "Next", camp.returnToCamp)`, and the same method of the
 * same instance is the same closure each time, so removeEventListener finds it. JavaScript doesn't bind a method read
 * off an object. So the class at the root of each game class hierarchy gets the field `#bound = bindMethods(this, Root)`,
 * first in its body, which stores a bound copy of every method of the instance's classes, from its own class up to Root,
 * on the instance. The override is the one bound. The copies aren't enumerable, so for-in, Object.keys and saves see
 * only fields, and describeType still lists them as methods. Methods of the Flash classes in src/as3/flash/ aren't copied.
 */
export function bindMethods(instance: object, root: Function): true {
	for (let proto = Object.getPrototypeOf(instance); proto; proto = Object.getPrototypeOf(proto)) {
		for (const name of Object.getOwnPropertyNames(proto)) {
			if (name === "constructor" || Object.hasOwn(instance, name)) continue;
			// The descriptor's value, so no getter runs.
			const value = Object.getOwnPropertyDescriptor(proto, name)!.value;
			if (typeof value === "function") Object.defineProperty(instance, name, { value: value.bind(instance), writable: true, configurable: true });
		}
		if (proto === root.prototype) break;
	}
	return true;
}

/** The options AS3's Array.sortOn takes that upstream uses. Converted code reads `Array.NUMERIC` as `SortOptions.NUMERIC`. */
export class SortOptions {
	static readonly CASEINSENSITIVE = 1;
	static readonly DESCENDING = 2;
	static readonly NUMERIC = 16;
}

/**
 * AS3's `array.sortOn(names, options)`, which JavaScript's arrays don't have; converted code calls it as
 * `sortOn(array, names, options)`. It sorts the array in place by a field of each element, or by several, each next
 * one breaking ties, and returns it. Fields compare as strings, by character code, unless NUMERIC; CASEINSENSITIVE
 * ignores case, and DESCENDING reverses the order. `options` is one number for every field, or one per field. A field
 * named "@name" is that attribute of an XML element, as E4X reads it: DebugMenu sorts describeType's entries so.
 * Elements whose fields are all equal keep their order, where Flash's sort, which isn't stable, may swap them.
 */
export function sortOn<T>(array: T[], names: string | string[], options: number | number[] = 0): T[] {
	const fields = (typeof names === "string" ? [names] : names).map((name, i) => ({ name, flags: typeof options === "number" ? options : options[i] ?? 0 }));
	const key = (item: any, name: string, flags: number): number | string => {
		const value = name.startsWith("@") && typeof item?.attribute === "function" ? item.attribute(name.slice(1)) : item?.[name];
		if (flags & SortOptions.NUMERIC) return Number(value);
		return flags & SortOptions.CASEINSENSITIVE ? String(value).toLowerCase() : String(value);
	};
	return array.sort((a, b) => {
		for (const { name, flags } of fields) {
			const [x, y] = [key(a, name, flags), key(b, name, flags)];
			const order = x < y ? -1 : x > y ? 1 : 0;
			if (order) return flags & SortOptions.DESCENDING ? -order : order;
		}
		return 0;
	});
}

/**
 * AS3's `o.hasOwnProperty(name)`; converted code calls it as `hasOwnProperty(o, name)`. On an instance, AS3 also counts
 * the members its class declares or inherits, methods, getters and setters included, which JavaScript keeps on the
 * class's prototype. `Utils.validateNonNegativeNumberFields` checks `Cock`'s getters so, and the parser finds a tag's
 * aspect, as in `[monster.short]`, so. Statics and `constructor` don't count, as in AS3, nor do Array's methods. A
 * class's own statics count on the class, but not those of the class above, which AS3 doesn't inherit.
 */
export function hasOwnProperty(o: object, name: unknown): boolean {
	const key = String(name);
	// Throws on null, as AS3 does.
	if (Object.prototype.hasOwnProperty.call(o, key)) return true;
	if (typeof o !== "object") return false;
	for (let p = Object.getPrototypeOf(o); p && p !== Object.prototype && p !== Array.prototype; p = Object.getPrototypeOf(p))
		if (key !== "constructor" && Object.prototype.hasOwnProperty.call(p, key)) return true;
	return false;
}

/** AS3 `trace(...)`: arguments joined by spaces, like the Flash debug log. */
export function trace(...args: unknown[]): void {
	console.log(args.map(String).join(" "));
}

/** flash.errors.IllegalOperationError, which Creature and LoggerFactory throw. A class of its own, so `is` and `catch` can tell it apart. */
export class IllegalOperationError extends Error {
	override name = "IllegalOperationError";
}

/** AS3's top-level ArgumentError, which JavaScript lacks. MainView throws it, and Block catches the one Flash's display list throws. */
export class ArgumentError extends Error {
	override name = "ArgumentError";
}

/**
 * mx.formatters.NumberFormatter with Flex's en_US defaults, for Utils.formatNumber:
 * every digit kept, unrounded, with "," between thousands. As in Flex, a value
 * between -1 and 1 has no leading zero (0.5 gives ".5"), and NaN gives "".
 * shortcut: Flex also parses a string such as "1,234"; upstream formats only Numbers, which Utils.formatNumber's
 * parameter type makes them. Parse strings if game code passes one.
 */
export class NumberFormatter {
	format(value: number): string {
		if (Number.isNaN(value)) return "";
		let digits = String(Math.abs(value));
		// Flex writes out what toString puts in exponent form: from 1e21 up, and under 1e-6.
		const exp = /^(\d)\.?(\d*)e([-+]\d+)$/.exec(digits);
		if (exp) {
			const power = Number(exp[3]);
			digits = power < 0 ? `0.${"0".repeat(-power - 1)}${exp[1]}${exp[2]}` : (exp[1] + exp[2]).padEnd(power + 1, "0");
		}
		const [whole, fraction] = digits.split(".");
		const text = (Math.abs(value) >= 1 ? whole.replace(/\B(?=(\d{3})+$)/g, ",") : value === 0 ? "0" : "") + (fraction ? `.${fraction}` : "");
		return value < 0 ? `-${text}` : text;
	}
}

/** The part of mx.logging's ILogger that upstream calls. Extra arguments fill the message's `{0}`, `{1}` and on. */
export interface ILogger {
	readonly category: string;
	debug(message: string, ...rest: unknown[]): void;
	info(message: string, ...rest: unknown[]): void;
	warn(message: string, ...rest: unknown[]): void;
}

/**
 * flash.utils.IExternalizable, which Enum implements. ByteArray calls these to
 * store an enum value as its index alone, as Flash's AMF serializer does. It's a
 * type only: upstream never checks `is IExternalizable`, so ByteArray treats an
 * instance of a class registered with registerClassAlias as externalizable when
 * it has writeExternal.
 */
export interface IExternalizable {
	writeExternal(output: IDataOutput): void;
	readExternal(input: IDataInput): void;
}

/** The part of flash.utils.IDataInput that upstream calls. */
export interface IDataInput {
	readInt(): int;
}

/** The part of flash.utils.IDataOutput that upstream calls. */
export interface IDataOutput {
	writeInt(value: int): void;
}

/** The classes registerClassAlias has named, both ways. */
const aliasOfClass = new Map<Function, string>();
const classOfAlias = new Map<string, new () => any>();

/**
 * flash.net.registerClassAlias. CoC registers 12 classes with it, so that AMF3 stores their instances under that name
 * and reads them back as instances. The one kind a save holds is an enum value: LatexGirl keeps a CockTypesEnum in
 * flags[GOO_DICK_TYPE], and saveGameObject stores the flags as they are. Enums are externalizable, so ByteArray writes
 * one as its alias and what writeExternal writes, its index. It reads one back as Flash does: it creates the class with
 * no arguments and calls readExternal, so the copy has the index but isn't the constant itself.
 * shortcut: an instance of a registered class that isn't externalizable is still written without its name and read as a
 * plain object, since saves copy everything else into plain objects. Write and read it as its class if game code stores one.
 */
export function registerClassAlias(aliasName: string, classObject: new () => any): void {
	aliasOfClass.set(classObject, aliasName);
	classOfAlias.set(aliasName, classObject);
}

/** A property as AS3 sets one, so a "__proto__" key read from a file is a property and doesn't change the object's prototype. */
const define = (object: object, key: string, value: unknown) =>
	Object.defineProperty(object, key, { value, writable: true, enumerable: true, configurable: true });

/**
 * flash.utils.ByteArray, with AMF3, the format Flash stores objects in. Saves writes a save file with writeObject and
 * reads one with readObject, EngineCore.clone copies an object through one, and GamedataExporter writes its export
 * with writeUTFBytes. As in Flash, each call writes or reads at `position` and moves it on, and reading past the end
 * throws. FileReference (src/as3/flash/net.ts) saves one as a file and loads one, putting the bytes in with writeByte.
 * shortcut: writeObject writes plain data, which is what saves hold: undefined, null, booleans, numbers, strings,
 * arrays with their named properties, objects, and enum values (see registerClassAlias). An object is written as its
 * own enumerable properties with no class name, as Flash writes a class it has no alias for, and a function as
 * undefined. A Date, Map, XML or other built-in throws. readObject reads an object of a named class as a plain object,
 * and throws on an externalizable one whose class has no alias, since only its class knows its format, and on the types
 * writeObject throws on. Write the others if game code stores them.
 */
export class ByteArray {
	position: uint = 0;
	readonly #bytes: number[] = [];

	get length(): uint {
		return this.#bytes.length;
	}

	writeByte(value: int): void {
		this.#bytes[this.position++] = value & 0xff;
	}

	readUnsignedByte(): uint {
		return this.#take(1)[0];
	}

	/** The next `count` bytes. Checked first, so a length read from a broken file can't make it allocate. */
	#take(count: number): number[] {
		if (this.position + count > this.#bytes.length) throw new Error("Error #2030: End of file was encountered.");
		return this.#bytes.slice(this.position, this.position += count);
	}

	/** A 32-bit signed integer, big-endian as Flash's default. Enum.writeExternal stores an enum value's index with it. */
	writeInt(value: int): void {
		for (let shift = 24; shift >= 0; shift -= 8) this.writeByte(value >> shift);
	}

	readInt(): int {
		const [a, b, c, d] = this.#take(4);
		return a << 24 | b << 16 | c << 8 | d;
	}

	writeUTFBytes(value: string): void {
		for (const b of new TextEncoder().encode(value)) this.writeByte(b);
	}

	/** The bytes as UTF-8 text, without a byte order mark, as Flash converts one: CoCLoader reads embedded XML this way. */
	toString(): string {
		return new TextDecoder().decode(new Uint8Array(this.#bytes));
	}

	writeObject(object: any): void {
		// Each call has its own reference tables, as in Flash.
		const strings = new Map<string, number>();
		const objects = new Map<object, number>();
		// Each class name's traits, by their index: written with the first object of that class, and referred to after.
		const traits = new Map<string, number>();
		// AMF3's variable-length 29-bit unsigned integer: 7 bits a byte with the high bit set when more follow, 8 in a 4th.
		const u29 = (n: number) => {
			if (n >= 0x200000) {
				this.writeByte(n >> 22 | 0x80), this.writeByte(n >> 15 | 0x80), this.writeByte(n >> 8 | 0x80), this.writeByte(n);
				return;
			}
			if (n >= 0x4000) this.writeByte(n >> 14 | 0x80);
			if (n >= 0x80) this.writeByte(n >> 7 | 0x80);
			this.writeByte(n & 0x7f);
		};
		const string = (s: string) => {
			const ref = strings.get(s);
			if (ref !== undefined) return u29(ref << 1);
			if (s) strings.set(s, strings.size);
			const utf8 = new TextEncoder().encode(s);
			u29(utf8.length << 1 | 1);
			for (const b of utf8) this.writeByte(b);
		};
		const properties = (value: any, keys: string[]) => {
			for (const key of keys) string(key), write(value[key]);
			string("");
		};
		const writeTraits = (className: string, header: number) => {
			const ref = traits.get(className);
			if (ref !== undefined) return u29(ref << 2 | 1);
			traits.set(className, traits.size);
			u29(header), string(className);
		};
		const write = (value: any): void => {
			if (value === undefined || typeof value === "function") return this.writeByte(0x00);
			if (value === null) return this.writeByte(0x01);
			if (typeof value === "boolean") return this.writeByte(value ? 0x03 : 0x02);
			if (typeof value === "number") {
				if (Number.isInteger(value) && value >= -0x10000000 && value < 0x10000000 && !Object.is(value, -0)) {
					this.writeByte(0x04);
					return u29(value & 0x1fffffff);
				}
				this.writeByte(0x05);
				const double = new DataView(new ArrayBuffer(8));
				double.setFloat64(0, value);
				for (let i = 0; i < 8; i++) this.writeByte(double.getUint8(i));
				return;
			}
			if (typeof value === "string") {
				this.writeByte(0x06);
				return string(value);
			}
			const isArray = Array.isArray(value);
			const tag = value instanceof XML || value instanceof XMLList ? "XML" : Object.prototype.toString.call(value);
			if (!isArray && tag !== "[object Object]") throw new TypeError(`Writing ${tag} as AMF3 isn't implemented`);
			this.writeByte(isArray ? 0x09 : 0x0a);
			const ref = objects.get(value);
			if (ref !== undefined) return u29(ref << 1);
			objects.set(value, objects.size);
			const keys = Object.keys(value);
			if (!isArray) {
				const alias = aliasOfClass.get(value.constructor);
				if (alias !== undefined && typeof value.writeExternal === "function") {
					// Externalizable: its class name, then whatever writeExternal writes.
					writeTraits(alias, 0x07);
					return value.writeExternal(this);
				}
				// No class name, no sealed members, dynamic.
				writeTraits("", 0x0b);
				return properties(value, keys);
			}
			// The dense part runs up to the first hole. Object.keys lists indices first, in order, so they're its first keys.
			let dense = 0;
			while (dense < value.length && dense in value) dense++;
			u29(dense << 1 | 1);
			properties(value, keys.slice(dense));
			for (let i = 0; i < dense; i++) write(value[i]);
		};
		write(object);
	}

	readObject(): any {
		const strings: string[] = [];
		const objects: object[] = [];
		const traits: { className: string; externalizable: boolean; names: string[]; dynamic: boolean }[] = [];
		const byte = () => this.readUnsignedByte();
		// A save file comes from the player, so a broken one throws rather than reading as something else.
		const ref = <T>(table: T[], index: number): T => {
			if (index >= table.length) throw new RangeError("Error #2006: The supplied index is out of bounds.");
			return table[index];
		};
		const u29 = () => {
			let n = 0;
			for (let i = 0; i < 3; i++) {
				const b = byte();
				if (b < 0x80) return n << 7 | b;
				n = n << 7 | b & 0x7f;
			}
			return n << 8 | byte();
		};
		const string = () => {
			const u = u29();
			if (!(u & 1)) return ref(strings, u >> 1);
			const s = new TextDecoder().decode(new Uint8Array(this.#take(u >> 1)));
			if (s) strings.push(s);
			return s;
		};
		const properties = (object: object) => {
			for (let key = string(); key; key = string()) define(object, key, read());
		};
		const read = (): any => {
			const marker = byte();
			switch (marker) {
				case 0x00: return undefined;
				case 0x01: return null;
				case 0x02: return false;
				case 0x03: return true;
				case 0x04: {
					const n = u29();
					return n & 0x10000000 ? n - 0x20000000 : n;
				}
				case 0x05: return new DataView(new Uint8Array(this.#take(8)).buffer).getFloat64(0);
				case 0x06: return string();
				case 0x09: {
					const u = u29();
					if (!(u & 1)) return ref(objects, u >> 1);
					const array: any[] = [];
					objects.push(array);
					properties(array);
					for (let i = 0; i < u >> 1; i++) array[i] = read();
					return array;
				}
				case 0x0a: {
					const u = u29();
					if (!(u & 1)) return ref(objects, u >> 1);
					let type;
					if (!(u & 2)) type = ref(traits, u >> 2);
					else {
						type = { className: string(), externalizable: (u & 4) !== 0, dynamic: (u & 8) !== 0, names: [] as string[] };
						// One at a time, so a count read from a broken file runs out of bytes before it allocates.
						if (!type.externalizable) for (let i = u >> 4; i > 0; i--) type.names.push(string());
						traits.push(type);
					}
					if (type.externalizable) {
						const cls = classOfAlias.get(type.className);
						if (!cls) throw new TypeError(`Reading the externalizable class "${type.className}" from AMF3 needs registerClassAlias for it`);
						const object = new cls();
						objects.push(object);
						object.readExternal(this);
						return object;
					}
					const object = {};
					objects.push(object);
					for (const name of type.names) define(object, name, read());
					if (type.dynamic) properties(object);
					return object;
				}
				default: throw new TypeError(`Reading AMF3 type ${marker} isn't implemented`);
			}
		};
		return read();
	}
}

/**
 * flash.ui.Keyboard's key codes, the `keyCode` of Flash's KeyboardEvent. ControlBindings binds keys and reads the debug
 * cheat with them, and BindingPane names keys for the hotkey labels on buttons from `describeType(Keyboard)`. That's
 * why it's a class: describeType lists a class's statics as constants, and a plain object's as variables.
 * shortcut: only the keys a computer keyboard sends. Flash also lists TV-remote codes (RED, PLAY, ...) and the
 * KEYNAME_ and STRING_ texts, which no keyCode a keyboard sends matches. Add them if game code names one.
 */
export const Keyboard = Object.assign(class Keyboard {}, {
	BACKSPACE: 8, TAB: 9, ENTER: 13, COMMAND: 15, SHIFT: 16, CONTROL: 17, ALTERNATE: 18, CAPS_LOCK: 20, NUMPAD: 21, ESCAPE: 27,
	SPACE: 32, PAGE_UP: 33, PAGE_DOWN: 34, END: 35, HOME: 36, LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, INSERT: 45, DELETE: 46,
	NUMBER_0: 48, NUMBER_1: 49, NUMBER_2: 50, NUMBER_3: 51, NUMBER_4: 52, NUMBER_5: 53, NUMBER_6: 54, NUMBER_7: 55, NUMBER_8: 56, NUMBER_9: 57,
	A: 65, B: 66, C: 67, D: 68, E: 69, F: 70, G: 71, H: 72, I: 73, J: 74, K: 75, L: 76, M: 77,
	N: 78, O: 79, P: 80, Q: 81, R: 82, S: 83, T: 84, U: 85, V: 86, W: 87, X: 88, Y: 89, Z: 90,
	NUMPAD_0: 96, NUMPAD_1: 97, NUMPAD_2: 98, NUMPAD_3: 99, NUMPAD_4: 100, NUMPAD_5: 101, NUMPAD_6: 102, NUMPAD_7: 103, NUMPAD_8: 104, NUMPAD_9: 105,
	NUMPAD_MULTIPLY: 106, NUMPAD_ADD: 107, NUMPAD_ENTER: 108, NUMPAD_SUBTRACT: 109, NUMPAD_DECIMAL: 110, NUMPAD_DIVIDE: 111,
	F1: 112, F2: 113, F3: 114, F4: 115, F5: 116, F6: 117, F7: 118, F8: 119, F9: 120, F10: 121, F11: 122, F12: 123, F13: 124, F14: 125, F15: 126,
	SEMICOLON: 186, EQUAL: 187, COMMA: 188, MINUS: 189, PERIOD: 190, SLASH: 191, BACKQUOTE: 192,
	LEFTBRACKET: 219, BACKSLASH: 220, RIGHTBRACKET: 221, QUOTE: 222,
} as const);

/** Each shared object getLocal has given out this session, by its storage key. */
const sharedObjects = new Map<string, SharedObject>();

/**
 * flash.net.SharedObject, Flash's local storage. Saves keeps the save slots and CoC_Main (achievements, settings and
 * global flags) in it, and ControlBindings' quick-load hotkeys check that a slot exists. As in Flash, getLocal gives
 * the same object for a name and path for the rest of the session, `data` holds its values, flush() stores them, and
 * clear() deletes them and the stored copy. They're stored in the browser's localStorage as AMF3, as Flash stores them,
 * with ByteArray's writeObject, so what it keeps comes back: an array's named properties, as Saves stores each item
 * slot, NaN, undefined, array holes and enum values.
 * shortcut: without localStorage, as in Node, nothing is stored, so a shared object lasts until the process exits.
 * Only tests run there; write a file if a Node run's saves must outlast it.
 */
export class SharedObject {
	readonly data: any;
	readonly #key: string;

	private constructor(key: string, data: object) {
		this.#key = key;
		this.data = data;
	}

	/** Upstream always passes localPath "/", which shares the object across the site. Flash's default, null, is the SWF's own path. */
	static getLocal(name: string, localPath: string | null = null): SharedObject {
		const key = JSON.stringify([localPath, name]);
		let so = sharedObjects.get(key);
		if (!so) {
			// Read before it's kept, so a stored copy that doesn't read throws every time and is never written over.
			const stored = globalThis.localStorage?.getItem(key) ?? null;
			let data = {};
			// Copies stored as JSON, before shared objects were stored as AMF3, still read.
			if (stored?.startsWith("{")) data = JSON.parse(stored);
			else if (stored !== null) {
				const bytes = new ByteArray();
				for (let i = 0; i < stored.length; i++) bytes.writeByte(stored.charCodeAt(i));
				bytes.position = 0;
				data = bytes.readObject();
			}
			so = new SharedObject(key, data);
			sharedObjects.set(key, so);
		}
		return so;
	}

	/**
	 * Stores `data` as AMF3, as Flash does, one character per byte, since localStorage holds text. A full localStorage
	 * throws here, where Flash would ask the player for more space, so a failed save is never reported as saved.
	 */
	flush(): string {
		const bytes = new ByteArray();
		bytes.writeObject(this.data);
		bytes.position = 0;
		let text = "";
		for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes.readUnsignedByte());
		globalThis.localStorage?.setItem(this.#key, text);
		return "flushed";
	}

	clear(): void {
		for (const name of Object.keys(this.data)) delete this.data[name];
		globalThis.localStorage?.removeItem(this.#key);
	}
}

// Flash also stores every shared object when the game closes, and savePermObject relies on it: it never flushes CoC_Main.
// A hidden page is the last moment a browser reliably lets a page run.
globalThis.document?.addEventListener("visibilitychange", () => {
	if (document.visibilityState !== "hidden") return;
	for (const so of sharedObjects.values()) {
		// One that doesn't fit in what's left of localStorage doesn't stop the rest.
		try {
			so.flush();
		}
		catch (error) {
			console.error(error);
		}
	}
});

/** flash.net.URLRequest. Upstream only builds one from a URL and passes it to navigateToURL or a loader. */
export class URLRequest {
	url: string | null;

	constructor(url: string | null = null) {
		this.url = url;
	}
}

/**
 * flash.net.navigateToURL, which EngineCore.openURL calls for the main menu's "Mod Thread" button. As in Flash, it opens
 * `request.url` in a new browser window unless `window` names another, such as "_self". Without `open`, as in Node, it
 * does nothing.
 */
export function navigateToURL(request: URLRequest, window: string | null = null): void {
	const opened = globalThis.open?.(request.url ?? undefined, window ?? "_blank");
	// The opened page can't reach back into the game through window.opener, as it couldn't reach a SWF.
	if (opened) opened.opener = null;
}

/**
 * flash.system.Security, for the security sandbox the game runs in. DebugInfo prints `sandboxType`, and ImageManager
 * lists the image pack's files only when it isn't REMOTE: a SWF on a web server couldn't read the player's img/ folder,
 * and checking every image name with every extension would send thousands of requests to the server.
 * A page opened from a file is LOCAL_WITH_FILE, as a SWF opened from one was, and any other is REMOTE. So is Node, where
 * no page shows images, so headless runs don't check for them. Upstream names no other sandbox, so they're left out.
 */
export class Security {
	static readonly REMOTE = "remote";
	static readonly LOCAL_WITH_FILE = "localWithFile";

	static get sandboxType(): string {
		return globalThis.location?.protocol === "file:" ? Security.LOCAL_WITH_FILE : Security.REMOTE;
	}
}

/** mx.logging.LogEventLevel. A target logs the messages at its level and above. */
export const LogEventLevel = { ALL: 0, DEBUG: 2, INFO: 4, WARN: 6, ERROR: 8, FATAL: 1000 } as const;

/**
 * mx.logging.targets.TraceTarget, which CoC.setUpLogging sets to WARN, or to
 * DEBUG in debug builds, and adds to Log. As in Flex, it traces each message
 * at its level and up, after the parts its `include` flags turn on:
 * "11/30/2026 09:05:07.042 [WARN] category message" with all four.
 */
export class TraceTarget {
	level: number = LogEventLevel.ALL;
	fieldSeparator = " ";
	includeDate = false;
	includeTime = false;
	includeCategory = false;
	includeLevel = false;
	#filters: string[] = ["*"];

	/** The categories this target logs: whole names, or prefixes ending in `*`. As in Flex, null or [] means all. */
	get filters(): string[] { return this.#filters; }
	set filters(value: string[] | null) { this.#filters = value?.length ? value : ["*"]; }

	logEvent(category: string, level: keyof typeof LogEventLevel, message: string): void {
		const d = new Date();
		const pad = (n: number, width = 2): string => String(n).padStart(width, "0");
		const sep = this.fieldSeparator;
		trace((this.includeDate ? `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}${sep}` : "")
			+ (this.includeTime ? `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}${sep}` : "")
			+ (this.includeLevel ? `[${level}]${sep}` : "")
			+ (this.includeCategory ? category + sep : "")
			+ message);
	}
}

const logTargets: TraceTarget[] = [];
const loggers = new Map<string, ILogger>();

/**
 * Flex's Log.categoryMatchInFilterList, quirks kept: a filter with `*` compares the category up to the character before
 * it, so "a.b*" takes "a.x" too, and one without matches every category it starts with, such as "a" for "a.b".
 */
function inFilters(category: string, filters: string[]): boolean {
	return filters.some((filter) => {
		const star = filter.indexOf("*");
		if (star === 0) return true;
		const n = star < 0 ? category.length : star - 1;
		return category.substring(0, n) === filter.substring(0, n);
	});
}

/**
 * mx.logging.Log, for LoggerFactory. As in Flex, getLogger gives one logger per category, which LoggerFactory's
 * comment counts on. A logger writes nothing until a target is added, and then passes each message to every target
 * whose level it reaches and whose filters take its category. Both are read per message, so setting them later works
 * too. Extra arguments fill the message's `{0}`, `{1}` and on, as Flex's replace() does, `$` patterns included.
 * shortcut: no InvalidCategoryError or InvalidFilterError for an empty category, or one or a filter with a character
 * Flex rejects. LoggerFactory strips `::` from class names, so upstream's pass. Check them if game code builds one from
 * other text.
 */
export const Log = {
	addTarget(target: TraceTarget): void {
		logTargets.push(target);
	},
	removeTarget(target: TraceTarget): void {
		for (let i = logTargets.indexOf(target); i >= 0; i = logTargets.indexOf(target)) logTargets.splice(i, 1);
	},
	getLogger(category: string): ILogger {
		let logger = loggers.get(category);
		if (logger) return logger;
		const at = (level: "DEBUG" | "INFO" | "WARN") => (message: string, ...rest: unknown[]): void => {
			const targets = logTargets.filter((t) => LogEventLevel[level] >= t.level && inFilters(category, t.filters));
			if (!targets.length) return;
			// A function argument is called for each match, as AS3's replace() calls one.
			rest.forEach((value, i) => { message = message.replace(new RegExp(`\\{${i}\\}`, "g"), value as string); });
			for (const target of targets) target.logEvent(category, level, message);
		};
		logger = { category, debug: at("DEBUG"), info: at("INFO"), warn: at("WARN") };
		loggers.set(category, logger);
		return logger;
	},
};

/**
 * flash.utils.Proxy, which DefaultDict extends so the flags and achievements
 * tables read every unset entry as 0. As in AS3, reading, writing, `in` and
 * `delete` on a name the class doesn't declare go to the subclass's
 * getProperty, setProperty, hasProperty and deleteProperty, and its declared
 * fields and methods are reached directly. The constructor returns a
 * JavaScript Proxy around the instance to do that, so `this` in a subclass's
 * constructor and methods is the proxy, as AS3's `this` is.
 * shortcut: callProperty and for-in's nextNameIndex, nextName and nextValue are never called. JavaScript can't
 * tell `p.f()` from reading `p.f`, and upstream only reads, writes and counts flags. Add an ownKeys trap if game code loops over one.
 */
export class Proxy {
	constructor() {
		// Field initializers of the subclass define their fields through the proxy, which passes them to the instance.
		return new globalThis.Proxy(this, proxyTraps);
	}

	// AS3's defaults, for a handler a subclass doesn't override.
	getProperty(_name: any): any { throw notImplemented("getProperty"); }
	setProperty(_name: any, _value: any): void { throw notImplemented("setProperty"); }
	hasProperty(_name: any): boolean { throw notImplemented("hasProperty"); }
	deleteProperty(_name: any): boolean { throw notImplemented("deleteProperty"); }
	callProperty(_name: any, ..._args: any[]): any { throw notImplemented("callProperty"); }
	nextNameIndex(_index: number): number { throw notImplemented("nextNameIndex"); }
	nextName(_index: number): string { throw notImplemented("nextName"); }
	nextValue(_index: number): any { throw notImplemented("nextValue"); }
}

function notImplemented(handler: string): IllegalOperationError {
	return new IllegalOperationError(`Error #2088: The Proxy class does not implement ${handler}. It must be overridden by a subclass.`);
}

/** Symbols and the names the instance has, its fields and methods, are its own. Every other name goes to its handlers. */
const own = (target: object, key: string | symbol): boolean => typeof key === "symbol" || key in target;
const proxyTraps: ProxyHandler<Proxy> = {
	get: (target, key, receiver) => own(target, key) ? Reflect.get(target, key, receiver) : target.getProperty(key),
	set: (target, key, value, receiver) => own(target, key) ? Reflect.set(target, key, value, receiver) : (target.setProperty(key, value), true),
	has: (target, key) => own(target, key) ? Reflect.has(target, key) : target.hasProperty(key),
	deleteProperty: (target, key) => own(target, key) ? Reflect.deleteProperty(target, key) : target.deleteProperty(key),
};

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

/** AS3 `Type(value)` for a class or interface: null stays null, a value of that type is itself, and anything else throws. */
export function cast<T>(value: unknown, type: Constructor<T>): T | null;
export function cast(value: unknown, type: unknown): any;
export function cast(value: unknown, type: unknown): unknown {
	if (value === null || value === undefined || isType(value, type)) return value ?? null;
	throw new TypeError(`Error #1034: Type Coercion failed: cannot convert ${String(value)} to ${(type as { name: string }).name}.`);
}

/**
 * What `for each (v in collection)` visits: an array's elements, a Map's
 * values, an XMLList's items, an XML node itself, or an object's own
 * enumerable property values. Null and undefined visit nothing, as in AS3.
 */
export function eachValue<T = any>(collection: unknown): Iterable<T> {
	if (collection === null || collection === undefined) return [];
	if (Array.isArray(collection)) return collection;
	if (collection instanceof Map) return collection.values();
	if (collection instanceof XMLList) return collection as Iterable<T>;
	if (collection instanceof XML) return [collection as T];
	return Object.values(collection as object);
}
