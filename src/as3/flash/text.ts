/**
 * flash.text: TextField and its formats, written from Flash's documentation. A text field keeps its text as runs, each
 * with a full format, so `text`, `htmlText`, `setTextFormat` and `defaultTextFormat` work as in Flash headless too. In
 * a page it shows the runs as styled HTML, measured by the browser; headless, sizes are estimated from the font size.
 */
import { navigateToURL, URLRequest } from "../builtins.ts";
import { CONTENT_POINTER, ELEMENT, InteractiveObject, LOCAL_BOUNDS } from "./display.ts";
import { Event, MouseEvent, TextEvent } from "./events.ts";
import { Rectangle } from "./geom.ts";

export class TextFormat {
	font: string | null;
	size: any;
	color: any;
	bold: any;
	italic: any;
	underline: any;
	url: string | null;
	target: string | null;
	align: string | null;
	leftMargin: any;
	rightMargin: any;
	indent: any;
	leading: any;
	/** Whether the paragraph is a list item, drawn with a bullet. Flash's constructor doesn't take it. */
	bullet: any = null;

	constructor(font: string | null = null, size: any = null, color: any = null, bold: any = null, italic: any = null, underline: any = null, url: string | null = null, target: string | null = null, align: string | null = null, leftMargin: any = null, rightMargin: any = null, indent: any = null, leading: any = null) {
		this.font = font;
		this.size = size;
		this.color = color;
		this.bold = bold;
		this.italic = italic;
		this.underline = underline;
		this.url = url;
		this.target = target;
		this.align = align;
		this.leftMargin = leftMargin;
		this.rightMargin = rightMargin;
		this.indent = indent;
		this.leading = leading;
	}
}

export class TextFieldAutoSize {
	static readonly NONE = "none";
	static readonly LEFT = "left";
	static readonly RIGHT = "right";
	static readonly CENTER = "center";
}

export class TextFieldType {
	static readonly DYNAMIC = "dynamic";
	static readonly INPUT = "input";
}

export class TextFormatAlign {
	static readonly LEFT = "left";
	static readonly RIGHT = "right";
	static readonly CENTER = "center";
	static readonly JUSTIFY = "justify";
}

export class AntiAliasType {
	static readonly NORMAL = "normal";
	static readonly ADVANCED = "advanced";
}

/** flash.text.Font. An embedded font's class extends it and sets the name; see embed in src/as3/embed.ts. */
export class Font {
	fontName: string | null = null;
}

/** A TextFormat with every field set, as each run of text has. */
interface Format {
	font: string;
	size: number;
	color: number;
	bold: boolean;
	italic: boolean;
	underline: boolean;
	url: string;
	target: string;
	align: string;
	leftMargin: number;
	rightMargin: number;
	indent: number;
	leading: number;
	bullet: boolean;
}

/** Flash's format for a new text field. */
const DEFAULT_FORMAT: Format = {
	font: "Times New Roman", size: 12, color: 0, bold: false, italic: false, underline: false, url: "", target: "",
	align: "left", leftMargin: 0, rightMargin: 0, indent: 0, leading: 0, bullet: false,
};

/** `base` with the fields `tf` sets. */
function applyFormat(base: Format, tf: TextFormat): Format {
	const f = { ...base };
	if (tf.font != null) f.font = String(tf.font);
	if (tf.size != null) f.size = Number(tf.size);
	if (tf.color != null) f.color = Number(tf.color) >>> 0;
	if (tf.bold != null) f.bold = Boolean(tf.bold);
	if (tf.italic != null) f.italic = Boolean(tf.italic);
	if (tf.underline != null) f.underline = Boolean(tf.underline);
	if (tf.url != null) f.url = String(tf.url);
	if (tf.target != null) f.target = String(tf.target);
	if (tf.align != null) f.align = alignment(String(tf.align));
	if (tf.leftMargin != null) f.leftMargin = Number(tf.leftMargin);
	if (tf.rightMargin != null) f.rightMargin = Number(tf.rightMargin);
	if (tf.indent != null) f.indent = Number(tf.indent);
	if (tf.leading != null) f.leading = Number(tf.leading);
	if (tf.bullet != null) f.bullet = Boolean(tf.bullet);
	return f;
}

function toTextFormat(f: Format): TextFormat {
	const tf = new TextFormat(f.font, f.size, f.color, f.bold, f.italic, f.underline, f.url, f.target, f.align, f.leftMargin, f.rightMargin, f.indent, f.leading);
	tf.bullet = f.bullet;
	return tf;
}

interface Run {
	text: string;
	f: Format;
}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: "\"", apos: "'", nbsp: "\u00a0" };

function attributes(text: string): Map<string, string> {
	return new Map([...text.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)].map((m) => [m[1].toLowerCase(), m[2] ?? m[3] ?? m[4]]));
}

/**
 * Flash's HTML: <b>, <i>, <u>, <font face size color>, <a href target>, <p align>, <br>, <textformat> and <li>, with
 * &lt; and the other entities. Line breaks, \r or \n, are kept. Other tags are dropped, as Flash drops them. Returns
 * the runs, and the format still open at the end, which Flash makes the default format: MainView.setOutputText checks
 * it to find an unclosed tag. An <li> paragraph gets a bullet, as PerkMenu's perk requirements show.
 * shortcut: <img> is dropped. Only ImageManager writes one, and only outside the REMOTE sandbox a served page is in; draw it if the game runs from a file.
 */
export function parseHtml(html: string, base: Format): { runs: Run[]; end: Format } {
	const runs: Run[] = [];
	const stack: { tag: string; f: Format }[] = [];
	let f = base;
	const emit = (text: string): void => {
		if (!text) return;
		const last = runs[runs.length - 1];
		if (last && sameFormat(last.f, f)) last.text += text;
		else runs.push({ text, f });
	};
	const endsLine = (): boolean => {
		const last = runs[runs.length - 1];
		return !last || last.text.endsWith("\r");
	};
	for (const m of html.matchAll(/<(\/?)([a-zA-Z]+)([^>]*)>|&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);|\r\n|[\r\n]|[^<&\r\n]+|[<&]/g)) {
		const [whole, closing, rawTag, attrText, entity] = m;
		if (rawTag) {
			const tag = rawTag.toLowerCase();
			if (closing) {
				const at = stack.map((s) => s.tag).lastIndexOf(tag);
				if (at >= 0) {
					f = stack[at].f;
					stack.length = at;
				}
				if (tag === "p" || tag === "li") emit("\r");
				continue;
			}
			if (tag === "br") {
				emit("\r");
				continue;
			}
			const a = attributes(attrText);
			const next = { ...f };
			switch (tag) {
				case "b": next.bold = true; break;
				case "i": next.italic = true; break;
				case "u": next.underline = true; break;
				case "font": {
					if (a.has("face")) next.font = a.get("face")!;
					const size = a.get("size");
					if (size) next.size = /^[+-]/.test(size) ? f.size + Number(size) : Number(size);
					const color = a.get("color");
					if (color) next.color = parseInt(color.replace(/^#/, ""), 16) >>> 0;
					break;
				}
				case "a":
					next.url = a.get("href") ?? "";
					next.target = a.get("target") ?? "";
					break;
				case "p":
				case "li":
					if (!endsLine()) emit("\r");
					if (a.has("align")) next.align = alignment(a.get("align")!);
					if (tag === "li") next.bullet = true;
					break;
				case "textformat":
					if (a.has("leading")) next.leading = Number(a.get("leading"));
					if (a.has("indent")) next.indent = Number(a.get("indent"));
					if (a.has("leftmargin")) next.leftMargin = Number(a.get("leftmargin"));
					if (a.has("rightmargin")) next.rightMargin = Number(a.get("rightmargin"));
					break;
				default:
					continue;
			}
			stack.push({ tag, f });
			f = next;
		}
		else if (entity) {
			const name = entity.toLowerCase();
			if (name.startsWith("#")) emit(String.fromCodePoint(name[1] === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1))));
			else emit(ENTITIES[name] ?? whole);
		}
		else if (whole === "\r\n" || whole === "\n" || whole === "\r") emit("\r");
		else emit(whole);
	}
	return { runs, end: f };
}

/** One of TextFormatAlign's values, as CSS's text-align takes them; Flash ignores any other. */
function alignment(value: string): string {
	const v = value.toLowerCase();
	return ["left", "right", "center", "justify"].includes(v) ? v : "left";
}

/** A font name for a CSS string inside a style attribute. */
function cssFont(name: string): string {
	return escapeHtml(name.replace(/['\\]/g, ""));
}

function sameFormat(a: Format, b: Format): boolean {
	return (Object.keys(a) as (keyof Format)[]).every((k) => a[k] === b[k]);
}

function escapeHtml(text: string): string {
	return text.replace(/[&<>"]/g, (c) => `&${({ "&": "amp", "<": "lt", ">": "gt", "\"": "quot" } as Record<string, string>)[c]};`);
}

function hex(color: number): string {
	return "#" + color.toString(16).padStart(6, "0").toUpperCase();
}

/** Runs as Flash's HTML, which parseHtml reads back the same. */
function toFlashHtml(runs: Run[]): string {
	return runs.map((r) => {
		let html = escapeHtml(r.text).replace(/\r/g, "\n");
		if (r.f.underline) html = `<U>${html}</U>`;
		if (r.f.italic) html = `<I>${html}</I>`;
		if (r.f.bold) html = `<B>${html}</B>`;
		if (r.f.url) html = `<A HREF="${escapeHtml(r.f.url)}" TARGET="${escapeHtml(r.f.target)}">${html}</A>`;
		return `<FONT FACE="${escapeHtml(r.f.font)}" SIZE="${r.f.size}" COLOR="${hex(r.f.color)}">${html}</FONT>`;
	}).join("");
}

/** Flash's TextField leaves a 2-pixel gutter on each side of the text. */
const GUTTER = 2;

function lineHeight(f: Format): number {
	return Math.round(f.size * 1.15) + f.leading;
}

/** Runs split into paragraphs at each "\r", for laying out and drawing. */
function paragraphs(runs: Run[], fallback: Format): Run[][] {
	const out: Run[][] = [[]];
	for (const r of runs) {
		r.text.split("\r").forEach((part, i) => {
			if (i > 0) out.push([]);
			if (part) out[out.length - 1].push({ text: part, f: r.f });
		});
	}
	return out.map((p) => (p.length ? p : [{ text: "", f: fallback }]));
}

/** A paragraph's runs as styled DOM HTML. Links carry their href in a data attribute, which a click reads. */
function domHtml(paras: Run[][]): string {
	return paras.map((p) => {
		const first = p[0].f;
		// Flash doesn't document its bullet's indent; one em clears the marker, which takes the text's size and colour.
		const bullet = first.bullet ? `;display:list-item;list-style:disc outside;margin-left:${first.size}px;font-size:${first.size}px;color:${hex(first.color)}` : "";
		const style = `text-align:${first.align};padding-left:${first.leftMargin}px;padding-right:${first.rightMargin}px;text-indent:${first.indent}px;line-height:${lineHeight(first)}px;min-height:${lineHeight(first)}px${bullet}`;
		const spans = p.map((r) => {
			const css = `font-family:'${cssFont(r.f.font)}';font-size:${r.f.size}px;color:${hex(r.f.color)};font-weight:${r.f.bold ? "bold" : "normal"};font-style:${r.f.italic ? "italic" : "normal"};text-decoration:${r.f.underline ? "underline" : "none"}`;
			const text = escapeHtml(r.text);
			return r.f.url ? `<a data-href="${escapeHtml(r.f.url)}" data-target="${escapeHtml(r.f.target)}" style="${css};cursor:pointer">${text}</a>` : `<span style="${css}">${text}</span>`;
		}).join("");
		return `<div style="${style}">${spans}</div>`;
	}).join("");
}

let measurer: HTMLElement | null = null;

/**
 * flash.text.TextField. Its box is `width` by `height`, 100 by 100 to begin with, and setting either resizes the box
 * rather than scaling the text. With autoSize, the box fits the text after each change, keeping its left edge, right
 * edge or centre in place. scrollV is the first line shown; Event.SCROLL tells when it changes, and the mouse wheel
 * scrolls it as in Flash. A field of type INPUT takes typing, in an <input> or, when multiline, a <textarea>.
 */
export class TextField extends InteractiveObject {
	#runs: Run[] = [];
	/** What htmlText was set to, which the getter gives back until the text or its formats change another way. */
	#html: string | null = null;
	#default: Format = { ...DEFAULT_FORMAT };
	#width = 100;
	#height = 100;
	#autoSize = "none";
	#wordWrap = false;
	#multiline = false;
	#selectable = true;
	#type = "dynamic";
	#scrollV = 1;
	#maxChars = 0;
	#restrict: string | null = null;
	#password = false;
	#border = false;
	#background = false;
	#borderColor = 0x000000;
	#backgroundColor = 0xFFFFFF;
	embedFonts = false;
	antiAliasType = "normal";
	#metrics: { width: number; height: number; lines: number } | null = null;
	/** In a page: the box, which clips the text, and the text or the input element inside it. */
	readonly #box: HTMLElement | null;
	#content: HTMLElement | null = null;

	constructor() {
		super();
		const el = this[ELEMENT];
		if (el) {
			this.#box = document.createElement("div");
			this.#box.style.position = "absolute";
			this.#box.style.overflow = "hidden";
			this.#box.style.pointerEvents = "auto";
			el.append(this.#box);
			this.#box.addEventListener("click", (e) => this.#clickLink(e));
		}
		else this.#box = null;
		this.addEventListener(MouseEvent.MOUSE_WHEEL, (e: MouseEvent) => {
			if (e.target === this) this.scrollV -= e.delta;
		});
		this.#render();
	}

	get text(): string {
		return this.#runs.map((r) => r.text).join("");
	}
	set text(value: string) {
		const text = String(value ?? "").replace(/\r\n|\n/g, "\r");
		this.#runs = text ? [{ text, f: { ...this.#default } }] : [];
		this.#html = null;
		this.#changed();
	}

	get htmlText(): string {
		return this.#html ?? toFlashHtml(this.#runs);
	}
	set htmlText(value: string) {
		const html = String(value ?? "");
		const parsed = parseHtml(html, this.#default);
		this.#runs = parsed.runs;
		this.#default = parsed.end;
		this.#html = html;
		this.#changed();
	}

	/** The colour of all the text, and of text set later. */
	get textColor(): number {
		return this.#runs[0]?.f.color ?? this.#default.color;
	}
	set textColor(value: number) {
		const color = Number(value) >>> 0;
		for (const r of this.#runs) r.f = { ...r.f, color };
		this.#default = { ...this.#default, color };
		this.#html = null;
		this.#changed();
	}

	/** A copy of the format text set later gets, as in Flash: changing the copy changes nothing until it's set again. */
	get defaultTextFormat(): TextFormat {
		return toTextFormat(this.#default);
	}
	set defaultTextFormat(value: TextFormat) {
		this.#default = applyFormat(this.#default, value);
		this.#changed();
	}

	/** Applies the fields `format` sets to the text from beginIndex up to endIndex, or to all of it. */
	setTextFormat(format: TextFormat, beginIndex = -1, endIndex = -1): void {
		const length = this.text.length;
		const begin = beginIndex < 0 ? 0 : beginIndex;
		const end = endIndex < 0 ? (beginIndex < 0 ? length : begin + 1) : Math.min(endIndex, length);
		if (begin > length || begin > end) throw new RangeError("Error #2006: The supplied index is out of bounds.");
		const out: Run[] = [];
		let at = 0;
		for (const r of this.#runs) {
			const start = at;
			at += r.text.length;
			const cuts = [start, Math.max(start, Math.min(at, begin)), Math.max(start, Math.min(at, end)), at];
			for (let i = 0; i < 3; i++) {
				const piece = r.text.slice(cuts[i] - start, cuts[i + 1] - start);
				if (piece) out.push({ text: piece, f: i === 1 ? applyFormat(r.f, format) : r.f });
			}
		}
		this.#runs = out;
		this.#html = null;
		this.#changed();
	}

	override get width(): number { return this.#width * this.scaleX; }
	override set width(value: number) {
		this.#width = Math.max(0, Number(value));
		this.#changed();
	}

	override get height(): number { return this.#height * this.scaleY; }
	override set height(value: number) {
		this.#height = Math.max(0, Number(value));
		this.#changed();
	}

	get autoSize(): string { return this.#autoSize; }
	set autoSize(value: string) {
		this.#autoSize = value;
		this.#changed();
	}

	get wordWrap(): boolean { return this.#wordWrap; }
	set wordWrap(value: boolean) {
		this.#wordWrap = Boolean(value);
		this.#changed();
	}

	/** Whether Enter types a new line in a field that takes input, which then uses a <textarea>. */
	get multiline(): boolean { return this.#multiline; }
	set multiline(value: boolean) {
		this.#multiline = Boolean(value);
		this.#changed();
	}

	get selectable(): boolean { return this.#selectable; }
	set selectable(value: boolean) {
		this.#selectable = Boolean(value);
		this.#render();
	}

	get type(): string { return this.#type; }
	set type(value: string) {
		this.#type = value === TextFieldType.INPUT ? TextFieldType.INPUT : TextFieldType.DYNAMIC;
		this.#changed();
	}

	get maxChars(): number { return this.#maxChars; }
	set maxChars(value: number) {
		this.#maxChars = Math.max(0, Math.trunc(value));
		this.#render();
	}

	/** The characters typing may add: ranges such as "A-Za-z", or with a leading "^" the ones it may not; null for any. */
	get restrict(): string | null { return this.#restrict; }
	set restrict(value: string | null) { this.#restrict = value || null; }

	get displayAsPassword(): boolean { return this.#password; }
	set displayAsPassword(value: boolean) {
		this.#password = Boolean(value);
		this.#changed();
	}

	/**
	 * Whether a 1-pixel border and a fill are drawn, in borderColor and backgroundColor. As in AS3 any value counts by
	 * its truth: MainView sets `background` to a colour, which turns on the white its name box shows.
	 */
	get border(): boolean { return this.#border; }
	set border(value: boolean) {
		this.#border = Boolean(value);
		this.#render();
	}

	get background(): boolean { return this.#background; }
	set background(value: boolean) {
		this.#background = Boolean(value);
		this.#render();
	}

	/** The border's and fill's RGB colours, black and white by default, as in Flash, which keeps them while they're off. */
	get borderColor(): number { return this.#borderColor; }
	set borderColor(value: number) {
		this.#borderColor = Number(value) & 0xFFFFFF;
		this.#render();
	}

	get backgroundColor(): number { return this.#backgroundColor; }
	set backgroundColor(value: number) {
		this.#backgroundColor = Number(value) & 0xFFFFFF;
		this.#render();
	}

	get textWidth(): number { return this.#measure().width; }
	get textHeight(): number { return this.#measure().height; }
	get numLines(): number { return this.#measure().lines; }

	/** The last line scrollV can show at the top: the one that puts the last line at the bottom. */
	get maxScrollV(): number {
		return Math.max(1, this.numLines - this.#visibleLines() + 1);
	}

	get scrollV(): number { return Math.min(this.#scrollV, this.maxScrollV); }
	set scrollV(value: number) {
		const v = Math.max(1, Math.min(Math.trunc(Number(value)) || 1, this.maxScrollV));
		if (v === this.#scrollV) return;
		this.#scrollV = v;
		this.#renderScroll();
		this.dispatchEvent(new Event(Event.SCROLL, false, false));
	}

	override [LOCAL_BOUNDS](): Rectangle {
		return new Rectangle(0, 0, this.#width, this.#height);
	}

	override [CONTENT_POINTER](): void {
		if (this.#box) this.#box.style.pointerEvents = this.mouseEnabled ? "auto" : "none";
	}

	#visibleLines(): number {
		return Math.max(1, Math.floor((this.#height - 2 * GUTTER) / lineHeight(this.#default)));
	}

	#changed(): void {
		this.#metrics = null;
		if (this.#autoSize !== TextFieldAutoSize.NONE) {
			const m = this.#measure();
			const w = this.#wordWrap ? this.#width : m.width + 2 * GUTTER;
			const h = m.height + 2 * GUTTER;
			if (!this.#wordWrap && this.#autoSize === TextFieldAutoSize.RIGHT) this.x += this.#width - w;
			else if (!this.#wordWrap && this.#autoSize === TextFieldAutoSize.CENTER) this.x += (this.#width - w) / 2;
			this.#width = w;
			this.#height = h;
		}
		this.#render();
	}

	/** The text's size: measured by the browser in a page, estimated from the font size headless. */
	#measure(): { width: number; height: number; lines: number } {
		if (this.#metrics) return this.#metrics;
		const paras = paragraphs(this.#runs, this.#default);
		const wrapWidth = Math.max(1, this.#width - 2 * GUTTER);
		if (this.#box) {
			measurer ??= document.body.appendChild(document.createElement("div"));
			measurer.style.cssText = `position:absolute;left:-100000px;top:0;visibility:hidden;display:inline-block;white-space:${this.#wordWrap ? "pre-wrap" : "pre"};${this.#wordWrap ? `max-width:${wrapWidth}px;overflow-wrap:break-word` : ""}`;
			measurer.innerHTML = domHtml(paras);
			const height = this.#runs.length ? measurer.offsetHeight : 0;
			this.#metrics = { width: this.#runs.length ? measurer.offsetWidth : 0, height, lines: Math.max(1, Math.round(height / lineHeight(this.#default))) };
		}
		else {
			let width = 0;
			let height = 0;
			let lines = 0;
			for (const p of paras) {
				const w = p.reduce((sum, r) => sum + r.text.length * r.f.size * 0.5, 0);
				const n = this.#wordWrap ? Math.max(1, Math.ceil(w / wrapWidth)) : 1;
				width = Math.max(width, this.#wordWrap ? Math.min(w, wrapWidth) : w);
				height += n * lineHeight(p[0].f);
				lines += n;
			}
			this.#metrics = this.#runs.length ? { width, height, lines } : { width: 0, height: 0, lines: 1 };
		}
		return this.#metrics;
	}

	#render(): void {
		const box = this.#box;
		if (!box) return;
		box.style.width = `${this.#width}px`;
		box.style.height = `${this.#height}px`;
		box.style.pointerEvents = this.mouseEnabled ? "auto" : "none";
		box.style.userSelect = this.#selectable ? "text" : "none";
		box.style.background = this.#background ? hex(this.#backgroundColor) : "";
		// An outline drawn inside the box, so the border doesn't move the text or grow the box.
		box.style.outline = this.#border ? `1px solid ${hex(this.#borderColor)}` : "";
		box.style.outlineOffset = "-1px";
		if (this.#type === TextFieldType.INPUT) this.#renderInput(box);
		else {
			if (!this.#content || this.#content instanceof HTMLInputElement || this.#content instanceof HTMLTextAreaElement) {
				this.#content?.remove();
				this.#content = document.createElement("div");
				box.append(this.#content);
			}
			const c = this.#content;
			c.style.cssText = `position:absolute;left:${GUTTER}px;top:${GUTTER}px;right:${GUTTER}px;bottom:${GUTTER}px;overflow:hidden;white-space:${this.#wordWrap ? "pre-wrap" : "pre"};overflow-wrap:${this.#wordWrap ? "break-word" : "normal"}`;
			// Every run's text is escaped, and only styles this class writes go in.
			c.innerHTML = domHtml(paragraphs(this.#runs, this.#default));
		}
		this.#renderScroll();
	}

	#renderInput(box: HTMLElement): void {
		const tag = this.#multiline ? "TEXTAREA" : "INPUT";
		let input = this.#content as HTMLInputElement | HTMLTextAreaElement | null;
		if (!input || input.tagName !== tag) {
			this.#content?.remove();
			input = document.createElement(tag.toLowerCase()) as HTMLInputElement | HTMLTextAreaElement;
			input.addEventListener("input", () => {
				// As in Flash, characters `restrict` doesn't allow are dropped, whether typed or pasted.
				if (this.#restrict) {
					const allowed = [...input!.value].filter((ch) => this.#allows(ch)).join("");
					if (allowed !== input!.value) input!.value = allowed;
				}
				const text = input!.value.replace(/\r\n|\n/g, "\r");
				this.#runs = text ? [{ text, f: { ...this.#default } }] : [];
				this.#html = null;
				this.#metrics = null;
				this.dispatchEvent(new Event(Event.CHANGE, true, false));
			});
			input.addEventListener("focus", () => {
				if (this.stage && this.stage.focus !== this) this.stage.focus = this;
			});
			box.append(input);
			this.#content = input;
		}
		const f = this.#default;
		input.style.cssText = `position:absolute;inset:0;box-sizing:border-box;padding:${GUTTER}px;border:0;margin:0;background:transparent;outline:none;resize:none;font-family:'${cssFont(f.font)}';font-size:${f.size}px;color:${hex(f.color)};font-weight:${f.bold ? "bold" : "normal"};font-style:${f.italic ? "italic" : "normal"};text-align:${f.align}`;
		if (input instanceof HTMLInputElement) input.type = this.#password ? "password" : "text";
		if (this.#maxChars) input.maxLength = this.#maxChars;
		else input.removeAttribute("maxlength");
		const text = this.text.replace(/\r/g, "\n");
		if (input.value !== text) input.value = text;
	}

	/** Whether `restrict` lets typing add `ch`. */
	#allows(ch: string): boolean {
		let set = this.#restrict!;
		const negate = set.startsWith("^");
		if (negate) set = set.slice(1);
		let inSet = false;
		for (let i = 0; i < set.length; i++) {
			let lo = set[i];
			if (lo === "\\" && i + 1 < set.length) lo = set[++i];
			let hi = lo;
			if (set[i + 1] === "-" && i + 2 < set.length) {
				hi = set[i + 2] === "\\" && i + 3 < set.length ? set[i += 3] : set[i += 2];
			}
			if (ch >= lo && ch <= hi) inSet = true;
		}
		return negate ? !inSet : inSet;
	}

	#renderScroll(): void {
		if (this.#content && !(this.#content instanceof HTMLInputElement)) this.#content.scrollTop = (this.scrollV - 1) * lineHeight(this.#default);
	}

	/**
	 * A click on a link: "event:" links dispatch TextEvent.LINK with the rest of the href, and web and mail links open in
	 * the browser. Others, such as javascript: ones, do nothing, since text the player typed can end up in a field.
	 */
	#clickLink(e: globalThis.MouseEvent): void {
		const link = (e.target as Element | null)?.closest?.("a[data-href]");
		if (!link) return;
		const href = link.getAttribute("data-href")!;
		if (href.startsWith("event:")) this.dispatchEvent(new TextEvent(TextEvent.LINK, true, false, href.slice(6)));
		else if (/^(https?|mailto):/i.test(href)) navigateToURL(new URLRequest(href), link.getAttribute("data-target") || null);
	}
}
