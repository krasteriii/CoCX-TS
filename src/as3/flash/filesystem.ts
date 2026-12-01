/**
 * Adobe AIR's flash.filesystem classes, which Saves uses in the AIR build to keep save files in the player's documents
 * folder. A page has no file system, so these keep files in localStorage, each under "air:" and its path as base64;
 * headless, in memory. The documents folder is "/Documents".
 */
import { ByteArray } from "../builtins.ts";
import { Event, IOErrorEvent } from "./events.ts";
import { FileReference } from "./net.ts";

const memory = new Map<string, string>();
const FILE = "air:";
const DIRECTORY = "air-dir:";

const store = {
	get(key: string): string | null {
		return globalThis.localStorage ? localStorage.getItem(key) : memory.get(key) ?? null;
	},
	set(key: string, value: string): void {
		if (globalThis.localStorage) localStorage.setItem(key, value);
		else memory.set(key, value);
	},
	keys(): string[] {
		return globalThis.localStorage ? Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!) : [...memory.keys()];
	},
};

function readFile(path: string): number[] | null {
	const stored = store.get(FILE + path);
	return stored === null ? null : [...atob(stored)].map((c) => c.charCodeAt(0));
}

function writeFile(path: string, bytes: number[]): void {
	let binary = "";
	for (const b of bytes) binary += String.fromCharCode(b);
	store.set(FILE + path, btoa(binary));
}

function normalize(path: string): string {
	const parts: string[] = [];
	for (const part of path.split("/")) {
		if (part === "..") parts.pop();
		else if (part && part !== ".") parts.push(part);
	}
	return "/" + parts.join("/");
}

/** A file or folder. In AIR a File is a FileReference, so load() reads it into `data`. */
export class File extends FileReference {
	static documentsDirectory = new File("/Documents");
	readonly #path: string;

	constructor(path: string | null = null) {
		super();
		this.#path = normalize(path ?? "/");
	}

	get url(): string {
		return "file://" + encodeURI(this.#path);
	}

	override get name(): string {
		return this.#path.slice(this.#path.lastIndexOf("/") + 1);
	}

	resolvePath(path: string): File {
		return new File(path.startsWith("/") ? path : `${this.#path}/${path}`);
	}

	/** The files and folders directly inside this folder. */
	getDirectoryListing(): File[] {
		const prefix = this.#path === "/" ? "/" : this.#path + "/";
		const names = new Set<string>();
		for (const key of store.keys()) {
			const path = key.startsWith(FILE) ? key.slice(FILE.length) : key.startsWith(DIRECTORY) ? key.slice(DIRECTORY.length) : null;
			if (path?.startsWith(prefix) && path.length > prefix.length) names.add(path.slice(prefix.length).split("/")[0]);
		}
		return [...names].sort().map((n) => new File(prefix + n));
	}

	createDirectory(): void {
		store.set(DIRECTORY + this.#path, "");
	}

	/** Reads the file, dispatching COMPLETE, or IO_ERROR if there's none. */
	override load(): void {
		const bytes = readFile(this.#path);
		setTimeout(() => {
			if (!bytes) {
				this.dispatchEvent(new IOErrorEvent(IOErrorEvent.IO_ERROR, false, false, "Error #2038: File I/O Error.", 2038));
				return;
			}
			const data = new ByteArray();
			for (const b of bytes) data.writeByte(b);
			data.position = 0;
			this.data = data;
			this.dispatchEvent(new Event(Event.COMPLETE));
		}, 0);
	}

	/** The path, for FileStream. */
	static pathOf(file: File): string {
		return file.#path;
	}
}

export class FileMode {
	static readonly READ = "read";
	static readonly WRITE = "write";
}

/** Reads or writes a whole File: open() reads it, or empties it for writing, and close() stores what was written. */
export class FileStream {
	#bytes: number[] = [];
	#position = 0;
	#writing: string | null = null;

	open(file: File, fileMode: string): void {
		const path = File.pathOf(file);
		this.#position = 0;
		if (fileMode === FileMode.WRITE) {
			this.#bytes = [];
			this.#writing = path;
			return;
		}
		const bytes = readFile(path);
		if (!bytes) throw new Error(`Error #3003: File or directory does not exist. ${path}`);
		this.#bytes = bytes;
		this.#writing = null;
	}

	close(): void {
		if (this.#writing !== null) writeFile(this.#writing, this.#bytes);
		this.#writing = null;
	}

	/** Copies `length` bytes, or all that are left when it's 0, into `bytes` from `offset`, leaving its position. */
	readBytes(bytes: ByteArray, offset = 0, length = 0): void {
		const count = length || this.#bytes.length - this.#position;
		if (this.#position + count > this.#bytes.length) throw new Error("Error #2030: End of file was encountered.");
		const at = bytes.position;
		bytes.position = offset;
		for (let i = 0; i < count; i++) bytes.writeByte(this.#bytes[this.#position++]);
		bytes.position = at;
	}

	/** Writes `length` bytes of `bytes` from `offset`, or all of them from there when it's 0, leaving its position. */
	writeBytes(bytes: ByteArray, offset = 0, length = 0): void {
		const at = bytes.position;
		bytes.position = offset;
		const count = length || bytes.length - offset;
		for (let i = 0; i < count; i++) this.#bytes[this.#position++] = bytes.readUnsignedByte();
		bytes.position = at;
	}
}
