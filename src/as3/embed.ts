/**
 * `[Embed]` assets. The converter turns `[Embed(source="../../res/a.png")] var a:Class;` into `embed("res/a.png")`,
 * naming the file by its path in the upstream checkout.
 */
import { ByteArray } from "./builtins.ts";
import { Bitmap, BitmapData } from "./flash/display.ts";
import { Font } from "./flash/text.ts";

/** The files `[Embed]` names, by their path in the upstream checkout, once loadEmbeddedFiles has read them. */
const embeddedFiles = new Map<string, BitmapData | Uint8Array>();
const embeddedSources = new Map<string, Readonly<Record<string, string>>>();

type EmbedKind = "image" | "font" | "bytes" | "other";

function embedKind(source: string, attributes: Readonly<Record<string, string>>): EmbedKind {
	const mime = attributes.mimeType ?? "";
	if (mime.startsWith("image/") || (!mime && /\.(png|jpe?g|gif)$/i.test(source))) return "image";
	if (mime === "application/x-font" || /\.(ttf|otf)$/i.test(source)) return "font";
	return mime === "application/octet-stream" ? "bytes" : "other";
}

/**
 * An `[Embed]` asset. The Flex compiler builds the file into the SWF as a class, and `new Asset()` returns its content
 * as Flex's asset classes do: a Bitmap for an image, a ByteArray for a file embedded as application/octet-stream, and a
 * Font, named by the metadata's fontName, for a font. Here too each asset is a class of its own, which names the file
 * by its path in the upstream checkout, such as "res/sprites/aiko.png", with the metadata's other attributes. The
 * content is whatever loadEmbeddedFiles read for that path: until then, an image's Bitmap has no bitmapData and a
 * ByteArray is empty, as headless runs leave them.
 */
export function embed(source: string, attributes: Readonly<Record<string, string>> = {}) {
	embeddedSources.set(source, attributes);
	switch (embedKind(source, attributes)) {
		case "image":
			return class EmbeddedBitmap extends Bitmap {
				static readonly source = source;
				static readonly attributes = attributes;

				constructor() {
					const content = embeddedFiles.get(source);
					super(content instanceof BitmapData ? content : null);
				}
			};
		case "bytes":
			return class EmbeddedBytes extends ByteArray {
				static readonly source = source;
				static readonly attributes = attributes;

				constructor() {
					super();
					const content = embeddedFiles.get(source);
					if (content instanceof Uint8Array) for (const b of content) this.writeByte(b);
					this.position = 0;
				}
			};
		case "font":
			return class EmbeddedFont extends Font {
				static readonly source = source;
				static readonly attributes = attributes;

				constructor() {
					super();
					this.fontName = attributes.fontName ?? null;
				}
			};
		default:
			return class EmbeddedAsset {
				static readonly source = source;
				static readonly attributes = attributes;
			};
	}
}

/**
 * Reads the files `[Embed]` names, as the SWF had them built in, so the game must call it before it creates any asset:
 * by default those of the classes loaded so far, or `files`, the list `convert` writes to embedded.ts, before the
 * classes load, as CoCLoader creates assets while its class loads. `read` gets a path in the upstream checkout and
 * returns the file's bytes; images are decoded by the browser, and fonts are given to it under their fontName for text
 * fields to use. Without a browser to decode them, `read` can return an image's BitmapData instead, which is used as is.
 */
export async function loadEmbeddedFiles(read: (path: string) => Promise<Uint8Array<ArrayBuffer> | BitmapData>,
	files: Iterable<[string, Readonly<Record<string, string>>]> = embeddedSources): Promise<void> {
	await Promise.all([...files].map(async ([source, attributes]) => {
		const bytes = await read(source);
		if (bytes instanceof BitmapData) {
			embeddedFiles.set(source, bytes);
			return;
		}
		const kind = embedKind(source, attributes);
		if (kind === "image") {
			const image = await createImageBitmap(new Blob([bytes]));
			const canvas = document.createElement("canvas");
			canvas.width = image.width;
			canvas.height = image.height;
			const context = canvas.getContext("2d")!;
			context.drawImage(image, 0, 0);
			embeddedFiles.set(source, BitmapData.fromRGBA(image.width, image.height, context.getImageData(0, 0, image.width, image.height).data));
		}
		else if (kind === "font" && attributes.fontName) {
			// A font the browser's sanitizer still rejects is left out, so its text falls back to another font.
			try {
				repairCmap(bytes);
				document.fonts.add(await new FontFace(attributes.fontName, bytes).load());
			}
			catch (error) {
				console.warn(`${source}: the browser rejected the font, so ${attributes.fontName} falls back to another`, error);
			}
		}
		else embeddedFiles.set(source, bytes);
	}));
}

/**
 * Repairs, in place, what Chrome's font sanitizer rejects in upstream's Shrewsbury-Titling_Bold.ttf and Flash didn't
 * check. Each format 4 cmap subtable gets the searchRange, entrySelector and rangeShift its segment count implies; the
 * file has searchRange 2 for 2 segments. Its last segment, which maps only 0xFFFF, gets the specification's idDelta 1
 * and idRangeOffset 0, mapping that non-character to the missing glyph; the file has the bytes "ngol" there. A font
 * whose tables lie outside its bytes throws a RangeError.
 */
export function repairCmap(font: Uint8Array): void {
	const v = new DataView(font.buffer, font.byteOffset, font.byteLength);
	for (let i = 0; i < v.getUint16(4); i++) {
		if (v.getUint32(12 + i * 16) !== 0x636d6170) continue; // "cmap"
		const cmap = v.getUint32(12 + i * 16 + 8);
		for (let j = 0; j < v.getUint16(cmap + 2); j++) {
			const sub = cmap + v.getUint32(cmap + 8 + j * 8);
			const segX2 = v.getUint16(sub + 6);
			if (v.getUint16(sub) !== 4 || segX2 < 2) continue;
			const searchRange = 2 ** (Math.floor(Math.log2(segX2 / 2)) + 1);
			v.setUint16(sub + 8, searchRange);
			v.setUint16(sub + 10, Math.log2(searchRange / 2));
			v.setUint16(sub + 12, segX2 - searchRange);
			// endCode, a pad, startCode, idDelta and idRangeOffset follow, segX2 bytes each but the pad.
			if (v.getUint16(sub + 14 + segX2 + segX2) !== 0xffff) continue; // the last startCode
			v.setInt16(sub + 14 + 3 * segX2, 1);
			v.setUint16(sub + 14 + 4 * segX2, 0);
		}
	}
}
