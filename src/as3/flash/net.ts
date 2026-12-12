/**
 * The flash.net classes that src/as3/builtins.ts lacks: URLLoader, which reads a file from the server, and
 * FileReference, which saves a file or reads one the player picks. Written from Flash's documentation.
 */
import { ByteArray, IllegalOperationError, type URLRequest } from "../builtins.ts";
import { Event, EventDispatcher, IOErrorEvent } from "./events.ts";

export class URLLoaderDataFormat {
	static readonly BINARY = "binary";
	static readonly TEXT = "text";
}

function toByteArray(bytes: Uint8Array): ByteArray {
	const out = new ByteArray();
	for (const b of bytes) out.writeByte(b);
	out.position = 0;
	return out;
}

/** The file FileReference.load() last read, until a URLLoader asks for it by name. */
let loadedFile: File | null = null;

/**
 * flash.net.URLLoader: fetches `request.url` and dispatches COMPLETE with the file in `data`, as text or, with
 * dataFormat BINARY, as a ByteArray; or IO_ERROR if it can't. CoCLoader reads text this way. Saves' "Load File" reads
 * the file the player picked again, by its bare name, which Flash found next to the SWF. A page can't read the
 * player's disk by name, so the first request for exactly the name of the file FileReference.load() last read gets
 * that file.
 */
export class URLLoader extends EventDispatcher {
	data: any = undefined;
	dataFormat: string = URLLoaderDataFormat.TEXT;

	constructor(request: URLRequest | null = null) {
		super();
		if (request) this.load(request);
	}

	load(request: URLRequest): void {
		const url = request.url ?? "";
		const binary = this.dataFormat === URLLoaderDataFormat.BINARY;
		const picked = loadedFile?.name === url ? loadedFile : null;
		if (picked) loadedFile = null;
		(picked ? Promise.resolve(new Response(picked)) : fetch(url)).then(async (response) => {
			if (!response.ok) throw new Error(String(response.status));
			this.data = binary ? toByteArray(new Uint8Array(await response.arrayBuffer())) : await response.text();
			this.dispatchEvent(new Event(Event.COMPLETE));
		}).catch(() => {
			this.dispatchEvent(new IOErrorEvent(IOErrorEvent.IO_ERROR, false, false, `Error #2032: Stream Error. URL: ${url}`, 2032));
		});
	}
}

type SaveFilePickerOptions = { suggestedName?: string; types?: { description: string; accept: Record<string, string[]> }[] };

/** "Jay.coc" for a save of Jay, read from the save itself; "CoC.coc" if it has no name. */
function saveFileName(data: ByteArray): string {
	const at = data.position;
	let name: unknown;
	try {
		data.position = 0;
		name = data.readObject()?.data?.short;
	}
	catch {
		// Not a save the game wrote: fall back to the default name.
	}
	finally {
		data.position = at;
	}
	// Strip the characters Windows doesn't allow in a file name.
	const safe = typeof name === "string" ? name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "").trim() : "";
	return `${safe || "CoC"}.coc`;
}

/**
 * flash.net.FileReference. save() hands the player a file: GamedataExporter saves its export as gamedata.js this way,
 * and Saves' "Save to File" a save. As in Flash, a dialog asks the player where to save it, offering the name the call
 * gives: showSaveFilePicker's, in browsers that have it. In those that don't (Firefox, Safari), prompt() asks for the
 * name, and the file downloads under it. If the player cancels either, nothing is saved. If the picker can't open,
 * the file downloads under the call's name, or one the browser picks if it gives none. Saves passes a ByteArray and
 * no name, so it is offered as "<character>.coc", as the AIR build names it, and a name the player
 * types without an extension gets .coc, so the editor and Load File's filters find it. A ByteArray is saved as its
 * bytes, whatever its position, and anything else as UTF-8 text. browse() lets the player pick a file, dispatching
 * SELECT, or CANCEL if they don't, and load() then reads it into `data`, dispatching COMPLETE: Saves' "Load File" does
 * this, then reads it again through a URLLoader. Without a page, as in Node, nothing is saved and browse() picks
 * nothing.
 * shortcut: save() dispatches no events and browse() ignores its file type filters. Upstream doesn't listen for the
 * one or pass the other. Add them if game code does.
 */
export class FileReference extends EventDispatcher {
	#file: File | null = null;
	data: ByteArray | null = null;

	/** The picked file's name, or null before browse() picks one. */
	get name(): string | null {
		return this.#file?.name ?? null;
	}

	browse(typeFilter: unknown[] | null = null): boolean {
		if (typeof document === "undefined") return false;
		const input = document.createElement("input");
		input.type = "file";
		input.addEventListener("change", () => {
			const file = input.files?.[0];
			if (!file) return;
			this.#file = file;
			this.data = null;
			this.dispatchEvent(new Event(Event.SELECT));
		});
		input.addEventListener("cancel", () => this.dispatchEvent(new Event(Event.CANCEL)));
		input.click();
		return true;
	}

	/** Reads the file browse() picked. Flash throws if there's none yet, as here. */
	load(): void {
		const file = this.#file;
		if (!file) throw new IllegalOperationError("Error #2037: Functions called in incorrect sequence, or earlier call was unsuccessful.");
		file.arrayBuffer().then((buffer) => {
			this.data = toByteArray(new Uint8Array(buffer));
			loadedFile = file;
			this.dispatchEvent(new Event(Event.COMPLETE));
		}, () => {
			this.dispatchEvent(new IOErrorEvent(IOErrorEvent.IO_ERROR, false, false, "Error #2038: File I/O Error.", 2038));
		});
	}

	save(data: any, defaultFileName: string | null = null): void {
		if (typeof document === "undefined") return;
		let bytes: Uint8Array<ArrayBuffer>;
		// Saves' Save to File saves a ByteArray and passes no name, so Flash's dialog left the player to type one, often
		// without an extension. Name it as the AIR build does, after the character, with .coc. GamedataExporter also saves
		// a ByteArray, but names it.
		const isSave = data instanceof ByteArray && !defaultFileName;
		if (data instanceof ByteArray) {
			const at = data.position;
			data.position = 0;
			bytes = Uint8Array.from({ length: data.length }, () => data.readUnsignedByte());
			data.position = at;
		}
		else bytes = new TextEncoder().encode(String(data));
		const blob = new Blob([bytes]);
		const suggested = isSave ? saveFileName(data) : defaultFileName;
		const withExtension = (name: string) => isSave && !/\.[^.\\/]+$/.test(name) ? `${name}.coc` : name;
		const download = (name: string) => {
			const link = document.createElement("a");
			link.href = URL.createObjectURL(blob);
			link.download = name;
			link.click();
			// Revoking the URL before the download has read it cancels the download in some browsers; FileSaver.js waits 40 s.
			setTimeout(() => URL.revokeObjectURL(link.href), 40_000);
		};
		const page = globalThis as { showSaveFilePicker?: (options: SaveFilePickerOptions) => Promise<FileSystemFileHandle> };
		if (!page.showSaveFilePicker) {
			// null is Cancel. An empty name still saves, under the suggested one, so the save isn't lost.
			const name = prompt("Save as:", suggested ?? "");
			if (name != null) download(name ? withExtension(name) : suggested ?? "");
			return;
		}
		// With a .coc type the picker adds the extension when the player types a name without one.
		const types = isSave ? [{ description: "CoC save", accept: { "application/octet-stream": [".coc"] } }] : undefined;
		page.showSaveFilePicker({ suggestedName: suggested ?? undefined, types }).then(async (handle) => {
			const out = await handle.createWritable();
			await out.write(blob);
			await out.close();
		}).catch((e) => {
			// AbortError: the player closed the dialog. Anything else, such as a click too long ago to open one, downloads.
			if (e?.name !== "AbortError") download(suggested ?? "");
		});
	}
}
