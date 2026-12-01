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
 * Reads every file `[Embed]` names, as the SWF had them built in, so the game must call it once its classes have loaded
 * and before it creates any asset. `read` gets a path in the upstream checkout and returns the file's bytes; images
 * are decoded by the browser, and fonts are given to it under their fontName for text fields to use.
 */
export async function loadEmbeddedFiles(read: (path: string) => Promise<Uint8Array<ArrayBuffer>>): Promise<void> {
	await Promise.all([...embeddedSources].map(async ([source, attributes]) => {
		const bytes = await read(source);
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
			// shortcut: a font the browser's sanitizer rejects is left out, so its text falls back to another font.
			// Upstream's Shrewsbury-Titling_Bold.ttf is, for its cmap's searchRange; repairing that table would let it load.
			try {
				document.fonts.add(await new FontFace(attributes.fontName, bytes).load());
			}
			catch (error) {
				console.warn(`${source}: the browser rejected the font, so ${attributes.fontName} falls back to another`, error);
			}
		}
		else embeddedFiles.set(source, bytes);
	}));
}
