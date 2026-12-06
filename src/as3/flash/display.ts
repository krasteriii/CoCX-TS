/**
 * flash.display: the display list, written from Flash's documentation. Each display object keeps its state in
 * JavaScript, so positions, sizes, bounds and the display-list events work the same headless, in Node, as in a page.
 * In a page each one also has an element: a <div> placed with a CSS transform, holding an <svg> for its Graphics, a
 * <canvas> for a Bitmap's pixels, or the text of a TextField (see text.ts), and its children's elements in order.
 * Stage turns the browser's mouse, touch and keyboard events into Flash's, and runs ENTER_FRAME.
 */
import { ArgumentError, type URLRequest } from "../builtins.ts";
import { Event, EventDispatcher, IOErrorEvent, KeyboardEvent, MouseEvent, PROPAGATION_PATH, TouchEvent } from "./events.ts";
import { Matrix, Point, Rectangle } from "./geom.ts";
import { Multitouch, MultitouchInputMode } from "./ui.ts";

/** Whether there's a page to draw into. Checked when each object is created; Node has none. */
function hasPage(): boolean {
	return typeof document !== "undefined" && typeof HTMLElement !== "undefined";
}

const SVG = "http://www.w3.org/2000/svg";

/** The display object each element draws, for finding the object under the mouse. */
const owners = new WeakMap<Element, DisplayObject>();

function newElement(owner: DisplayObject, tag = "div"): HTMLElement {
	const el = document.createElement(tag);
	el.style.position = "absolute";
	el.style.left = "0";
	el.style.top = "0";
	el.style.transformOrigin = "0 0";
	el.style.pointerEvents = "none";
	owners.set(el, owner);
	return el;
}

/** Flash stores positions in twips, 1/20 of a pixel, so it rounds what it's given. */
function twips(value: number): number {
	return Math.round(value * 20) / 20;
}

/** The smallest axis-aligned rectangle holding `r` transformed by `m`. */
function transformRect(r: Rectangle, m: Matrix): Rectangle {
	if (r.width === 0 && r.height === 0 && r.x === 0 && r.y === 0) return new Rectangle(m.tx, m.ty, 0, 0);
	const corners = [m.transformPoint(new Point(r.x, r.y)), m.transformPoint(new Point(r.right, r.y)), m.transformPoint(new Point(r.x, r.bottom)), m.transformPoint(new Point(r.right, r.bottom))];
	const xs = corners.map((p) => p.x);
	const ys = corners.map((p) => p.y);
	const x = Math.min(...xs);
	const y = Math.min(...ys);
	return new Rectangle(x, y, Math.max(...xs) - x, Math.max(...ys) - y);
}

/** CSS for a 0xRRGGBB colour and an alpha. */
function cssColor(color: number, alpha = 1): string {
	return `rgba(${(color >> 16) & 255},${(color >> 8) & 255},${color & 255},${alpha})`;
}

/** Work that runs once after the current script, however often it's asked for, such as redrawing a changed Graphics. */
const pending = new Set<() => void>();
function later(task: () => void): void {
	if (!pending.size) queueMicrotask(() => {
		const tasks = [...pending];
		pending.clear();
		for (const t of tasks) t();
	});
	pending.add(task);
}

// ---- Internal hooks, kept off the names game code can use ----

/** An object's content bounds in its own coordinates, without children for a plain DisplayObject. */
export const LOCAL_BOUNDS: unique symbol = Symbol("local bounds");
/** The topmost visible object at a stage point, for drop targets. */
const HIT: unique symbol = Symbol("hit");
/** Sets `stage` on an object and its children, dispatching ADDED_TO_STAGE or REMOVED_FROM_STAGE. */
const SET_STAGE: unique symbol = Symbol("set stage");
/** Updates the CSS pointer-events of an object's own painted parts. */
export const CONTENT_POINTER: unique symbol = Symbol("content pointer");
/** Used by Sprite and Stage for dragging, and the last mouse position on the stage. */
const DRAG_TO: unique symbol = Symbol("drag to");
const DRAGGING: unique symbol = Symbol("dragging");
const MOUSE: unique symbol = Symbol("mouse");
/** A Bitmap's redraw, which its BitmapData asks for when its pixels change. */
const REDRAW: unique symbol = Symbol("redraw");
/** Moves the stage's pointer to a stage point, dragging what's being dragged: what the browser's pointer moves do, and tests. */
export const POINTER: unique symbol = Symbol("pointer");
/** A filter's CSS, such as DropShadowFilter's drop-shadow(). */
export const CSS_FILTER: unique symbol = Symbol("css filter");
/** An object's element, which its parent's element holds. */
export const ELEMENT: unique symbol = Symbol("element");
/** The rectangle an object's mask clips it to, in its own coordinates, or null without a mask. */
export const CLIP: unique symbol = Symbol("clip");
/** What Graphics calls when its owner's drawing changes. */
const DRAWN: unique symbol = Symbol("drawn");

interface DisplayState {
	x: number;
	y: number;
	scaleX: number;
	scaleY: number;
	rotation: number;
	alpha: number;
	visible: boolean;
	name: string;
	parent: DisplayObjectContainer | null;
	stage: Stage | null;
	filters: any[];
	mask: DisplayObject | null;
	/** The object this one masks. */
	masking: DisplayObject | null;
	/** The mask's bounds in this object's coordinates, as last worked out. */
	clip: Rectangle | null;
}

let instances = 0;
/** Set while the main class is created, which Flash puts on the stage before its constructor runs; see Stage.createRoot. */
let rootStage: Stage | null = null;
/** Display objects with ENTER_FRAME listeners, which Flash sends the event to whether or not they're on the stage. */
const frameListeners = new Set<DisplayObject>();
let frameTimer: ReturnType<typeof setTimeout> | null = null;
let frameRate = 24;

function scheduleFrame(): void {
	if (frameTimer || !frameListeners.size) return;
	frameTimer = setTimeout(() => {
		frameTimer = null;
		for (const d of [...frameListeners]) d.dispatchEvent(new Event(Event.ENTER_FRAME));
		scheduleFrame();
	}, 1000 / frameRate);
	// Headless, frames shouldn't keep Node running once everything else is done.
	if (!hasPage()) (frameTimer as { unref?: () => void }).unref?.();
}

export class DisplayObject extends EventDispatcher {
	readonly #s: DisplayState;
	/** In a page, the element that draws this object; null headless. */
	readonly [ELEMENT]: HTMLElement | null;

	constructor() {
		super();
		this.#s = {
			x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, alpha: 1, visible: true, name: `instance${++instances}`,
			parent: null, stage: null, filters: [], mask: null, masking: null, clip: null,
		};
		this[ELEMENT] = hasPage() ? newElement(this) : null;
	}

	get x(): number { return this.#s.x; }
	set x(value: number) {
		if (Number.isNaN(Number(value))) return;
		this.#s.x = twips(Number(value));
		this.#transformChanged();
	}

	get y(): number { return this.#s.y; }
	set y(value: number) {
		if (Number.isNaN(Number(value))) return;
		this.#s.y = twips(Number(value));
		this.#transformChanged();
	}

	get scaleX(): number { return this.#s.scaleX; }
	set scaleX(value: number) {
		this.#s.scaleX = Number(value);
		this.#transformChanged();
	}

	get scaleY(): number { return this.#s.scaleY; }
	set scaleY(value: number) {
		this.#s.scaleY = Number(value);
		this.#transformChanged();
	}

	/** In degrees, from -180 to 180, as Flash keeps it. */
	get rotation(): number { return this.#s.rotation; }
	set rotation(value: number) {
		let r = Number(value) % 360;
		if (r > 180) r -= 360;
		else if (r < -180) r += 360;
		this.#s.rotation = r;
		this.#transformChanged();
	}

	/**
	 * The width of the object's bounds in its parent's coordinates. Setting it scales the object to that width.
	 * shortcut: the setter ignores rotation; upstream sets width only on unrotated objects, since bit101's Knob, Meter and
	 * WheelMenu, which rotate theirs, aren't reached. Account for rotation if game code sizes a rotated object.
	 */
	get width(): number {
		return transformRect(this[LOCAL_BOUNDS](), this.#matrix(false)).width;
	}
	set width(value: number) {
		const w = this[LOCAL_BOUNDS]().width;
		if (w > 0) this.scaleX = Number(value) / w;
	}

	get height(): number {
		return transformRect(this[LOCAL_BOUNDS](), this.#matrix(false)).height;
	}
	set height(value: number) {
		const h = this[LOCAL_BOUNDS]().height;
		if (h > 0) this.scaleY = Number(value) / h;
	}

	get alpha(): number { return this.#s.alpha; }
	set alpha(value: number) {
		this.#s.alpha = Math.max(0, Math.min(1, Number(value)));
		if (this[ELEMENT]) this[ELEMENT].style.opacity = String(this.#s.alpha);
	}

	get visible(): boolean { return this.#s.visible; }
	set visible(value: boolean) {
		this.#s.visible = Boolean(value);
		this.#renderVisibility();
	}

	get name(): string { return this.#s.name; }
	set name(value: string) { this.#s.name = String(value); }

	get parent(): DisplayObjectContainer | null { return this.#s.parent; }
	get stage(): Stage | null { return this.#s.stage; }

	/** A copy of the list, as in Flash, so changing the array returned changes nothing until it's set again. */
	get filters(): any[] { return [...this.#s.filters]; }
	set filters(value: any[] | null) {
		this.#s.filters = value ? [...value] : [];
		const el = this[ELEMENT];
		if (el) el.style.filter = this.#s.filters.map((f) => f?.[CSS_FILTER]?.() ?? "").join(" ");
	}

	/**
	 * Only the part of this object inside the mask shows, and the mask itself doesn't. As in Flash, what shows follows
	 * the mask as it's drawn: bit101's Panel and StatOrbBar draw their masks after setting them, and redraw them to
	 * resize the pane and fill the orb. It follows either object moving too, as ScrollPane scrolls its content.
	 * shortcut: the visible part is the mask's bounds rather than its shape; upstream's masks are rectangles and
	 * the circles of StatOrbBar's orbs, whose bounds clip the same bar. Clip to the shape if a mask is anything else.
	 * shortcut: the clip doesn't follow the mask's children, or the masked object's ancestors moving apart from the
	 * mask's; upstream's masks have no children and are siblings of what they mask. Follow those too if a mask gets
	 * children or another parent.
	 */
	get mask(): DisplayObject | null { return this.#s.mask; }
	set mask(value: DisplayObject | null) {
		const old = this.#s.mask;
		if (old) {
			old.#s.masking = null;
			old.#renderVisibility();
		}
		this.#s.mask = value ?? null;
		if (value) {
			value.#s.masking = this;
			value.#renderVisibility();
		}
		this.#renderClip();
	}

	get mouseX(): number { return this.globalToLocal(this.#s.stage?.[MOUSE] ?? new Point()).x; }
	get mouseY(): number { return this.globalToLocal(this.#s.stage?.[MOUSE] ?? new Point()).y; }

	/** This object's bounds in `targetCoordinateSpace`'s coordinates, or in its own when that's null or itself. */
	getBounds(targetCoordinateSpace: DisplayObject | null): Rectangle {
		const local = this[LOCAL_BOUNDS]();
		if (!targetCoordinateSpace || targetCoordinateSpace === this) return local;
		if (targetCoordinateSpace === this.#s.parent) return transformRect(local, this.#matrix());
		const m = this.#concatenatedMatrix();
		const inverse = targetCoordinateSpace.#concatenatedMatrix();
		inverse.invert();
		m.concat(inverse);
		return transformRect(local, m);
	}

	/** Flash leaves strokes out of getRect; here strokes are thin enough that it's the same as getBounds. */
	getRect(targetCoordinateSpace: DisplayObject | null): Rectangle {
		return this.getBounds(targetCoordinateSpace);
	}

	localToGlobal(point: Point): Point {
		return this.#concatenatedMatrix().transformPoint(point);
	}

	globalToLocal(point: Point): Point {
		const m = this.#concatenatedMatrix();
		m.invert();
		return m.transformPoint(point);
	}

	override addEventListener(type: string, listener: (event: any) => unknown, useCapture = false, priority = 0, useWeakReference = false): void {
		super.addEventListener(type, listener, useCapture, priority, useWeakReference);
		if (type === Event.ENTER_FRAME) {
			frameListeners.add(this);
			scheduleFrame();
		}
	}

	override removeEventListener(type: string, listener: (event: any) => unknown, useCapture = false): void {
		super.removeEventListener(type, listener, useCapture);
		if (type === Event.ENTER_FRAME && !this.hasEventListener(type)) frameListeners.delete(this);
	}

	override [PROPAGATION_PATH](): EventDispatcher[] {
		const path: EventDispatcher[] = [];
		for (let p = this.#s.parent; p; p = p.#s.parent) path.unshift(p);
		return path;
	}

	/** The transform from this object's coordinates to its parent's, or without the move for a size, which adding x would round off. */
	#matrix(translate = true): Matrix {
		const m = new Matrix();
		m.createBox(this.#s.scaleX, this.#s.scaleY, (this.#s.rotation * Math.PI) / 180, translate ? this.#s.x : 0, translate ? this.#s.y : 0);
		return m;
	}

	/** The transform from this object's coordinates to the stage's, or to its topmost ancestor's when off the stage. */
	#concatenatedMatrix(): Matrix {
		const m = this.#matrix();
		for (let p = this.#s.parent; p; p = p.#s.parent) m.concat(p.#matrix());
		return m;
	}

	/** The matrix to draw this object with, from inside BitmapData.draw. */
	static matrixOf(d: DisplayObject): Matrix {
		return d.#matrix();
	}

	[LOCAL_BOUNDS](): Rectangle {
		return new Rectangle();
	}

	[HIT](stagePoint: Point, skip: DisplayObject | null): DisplayObject | null {
		if (!this.#s.visible || this === skip || this.#s.masking) return null;
		const local = this.globalToLocal(stagePoint);
		return this[LOCAL_BOUNDS]().containsPoint(local) ? this : null;
	}

	/** As in Flash, `stage` is set before ADDED_TO_STAGE and still set during REMOVED_FROM_STAGE, so listeners can use it. */
	[SET_STAGE](stage: Stage | null, notify = true): void {
		if (this.#s.stage === stage) return;
		if (stage) this.#s.stage = stage;
		if (notify) this.dispatchEvent(new Event(stage ? Event.ADDED_TO_STAGE : Event.REMOVED_FROM_STAGE));
		if (!stage) this.#s.stage = null;
	}

	/** For DisplayObjectContainer, which sets and clears parents. */
	static setParent(child: DisplayObject, parent: DisplayObjectContainer | null): void {
		child.#s.parent = parent;
	}

	#transformChanged(): void {
		const el = this[ELEMENT];
		if (el) {
			const m = this.#matrix();
			el.style.transform = `matrix(${m.a},${m.b},${m.c},${m.d},${m.tx},${m.ty})`;
		}
		// The clip is in the masked object's coordinates, so it moves when either object does.
		const masked = this.#s.masking;
		if (masked) masked.#renderClip();
		if (this.#s.mask) this.#renderClip();
	}

	/** What Graphics calls when this object's drawing changes, which changes what it clips if it's a mask. */
	[DRAWN](): void {
		const masked = this.#s.masking;
		if (masked) masked.#renderClip();
	}

	/** The rectangle this object's mask clips it to, in its own coordinates, or null without a mask. */
	get [CLIP](): Rectangle | null {
		return this.#s.clip?.clone() ?? null;
	}

	#renderVisibility(): void {
		const el = this[ELEMENT];
		if (el) el.style.visibility = this.#s.visible && !this.#s.masking ? "" : "hidden";
	}

	/** Works out the clip from the mask's bounds, in this object's coordinates, and in a page clips the element to it. */
	#renderClip(): void {
		const r = this.#s.mask?.getBounds(this) ?? null;
		this.#s.clip = r;
		const el = this[ELEMENT];
		if (el) el.style.clipPath = r ? `polygon(${r.x}px ${r.y}px, ${r.right}px ${r.y}px, ${r.right}px ${r.bottom}px, ${r.x}px ${r.bottom}px)` : "";
	}
}

export class InteractiveObject extends DisplayObject {
	#mouseEnabled = true;
	tabEnabled = false;

	/** Whether the mouse can target this object. Children of a container that can't still can. */
	get mouseEnabled(): boolean { return this.#mouseEnabled; }
	set mouseEnabled(value: boolean) {
		this.#mouseEnabled = Boolean(value);
		this[CONTENT_POINTER]();
	}

	/**
	 * Lets the painted parts of this object, but not its children, take the mouse when it's mouseEnabled, as a
	 * TextField's text does. A Sprite's drawing always takes it, for its nearest ancestor that's mouseEnabled.
	 */
	[CONTENT_POINTER](): void {}
}

export class DisplayObjectContainer extends InteractiveObject {
	readonly #children: DisplayObject[] = [];
	mouseChildren = true;

	constructor() {
		super();
		const stage = rootStage;
		if (stage) {
			// The main class, which is on the stage before its constructor runs.
			rootStage = null;
			stage.addChild(this);
		}
	}

	get numChildren(): number {
		return this.#children.length;
	}

	addChild(child: DisplayObject): DisplayObject {
		return this.addChildAt(child, child?.parent === this ? this.#children.length - 1 : this.#children.length);
	}

	/** As in Flash, a child already elsewhere is removed from there first, and REMOVED and ADDED are dispatched. */
	addChildAt(child: DisplayObject, index: number): DisplayObject {
		if (!child) throw new TypeError("Error #2007: Parameter child must be non-null.");
		if (child === this) throw new ArgumentError("Error #2024: An object cannot be added as a child of itself.");
		if (child instanceof DisplayObjectContainer && child.contains(this)) throw new ArgumentError("Error #2150: An object cannot be added as a child to one of it's children (or children's children, etc.).");
		if (child.parent === this) {
			this.removeChild(child);
			index = Math.min(index, this.#children.length);
		}
		else if (child.parent) child.parent.removeChild(child);
		if (index < 0 || index > this.#children.length) throw new RangeError("Error #2006: The supplied index is out of bounds.");
		this.#children.splice(index, 0, child);
		DisplayObject.setParent(child, this);
		const el = this[ELEMENT];
		const childEl = child[ELEMENT];
		if (el && childEl) el.insertBefore(childEl, this.#children[index + 1]?.[ELEMENT] ?? null);
		child.dispatchEvent(new Event(Event.ADDED, true));
		if (this.stage) child[SET_STAGE](this.stage);
		return child;
	}

	removeChild(child: DisplayObject): DisplayObject {
		const index = this.#children.indexOf(child);
		if (index < 0) throw new ArgumentError("Error #2025: The supplied DisplayObject must be a child of the caller.");
		return this.removeChildAt(index);
	}

	removeChildAt(index: number): DisplayObject {
		const child = this.#children[index];
		if (!child) throw new RangeError("Error #2006: The supplied index is out of bounds.");
		child.dispatchEvent(new Event(Event.REMOVED, true));
		if (child.stage) child[SET_STAGE](null);
		// A REMOVED listener may have moved it already.
		const at = this.#children.indexOf(child);
		if (at >= 0) {
			this.#children.splice(at, 1);
			DisplayObject.setParent(child, null);
			child[ELEMENT]?.remove();
		}
		return child;
	}

	removeChildren(beginIndex = 0, endIndex = 0x7fffffff): void {
		const end = Math.min(endIndex, this.#children.length - 1);
		if (beginIndex < 0 || (this.#children.length && beginIndex > end)) throw new RangeError("Error #2006: The supplied index is out of bounds.");
		for (let i = end; i >= beginIndex; i--) this.removeChildAt(i);
	}

	getChildAt(index: number): DisplayObject {
		const child = this.#children[index];
		if (!child) throw new RangeError("Error #2006: The supplied index is out of bounds.");
		return child;
	}

	getChildByName(name: string): DisplayObject | null {
		return this.#children.find((c) => c.name === name) ?? null;
	}

	getChildIndex(child: DisplayObject): number {
		const index = this.#children.indexOf(child);
		if (index < 0) throw new ArgumentError("Error #2025: The supplied DisplayObject must be a child of the caller.");
		return index;
	}

	/** Whether `child` is this container or inside it, however deep. */
	contains(child: DisplayObject | null): boolean {
		for (let d = child; d; d = d.parent) if (d === this) return true;
		return false;
	}

	override [LOCAL_BOUNDS](): Rectangle {
		let r = new Rectangle();
		for (const c of this.#children) r = r.union(transformRect(c[LOCAL_BOUNDS](), DisplayObject.matrixOf(c)));
		return r;
	}

	override [HIT](stagePoint: Point, skip: DisplayObject | null): DisplayObject | null {
		if (!this.visible || this === skip) return null;
		for (let i = this.#children.length - 1; i >= 0; i--) {
			const hit = this.#children[i][HIT](stagePoint, skip);
			if (hit) return hit;
		}
		return null;
	}

	/** Flash tells a container before its children, and the container keeps its stage until they've all been told. */
	override [SET_STAGE](stage: Stage | null, notify = true): void {
		if (this.stage === stage) return;
		if (stage) super[SET_STAGE](stage, notify);
		else if (notify) this.dispatchEvent(new Event(Event.REMOVED_FROM_STAGE));
		for (const c of [...this.#children]) c[SET_STAGE](stage, notify);
		if (!stage) super[SET_STAGE](null, false);
	}
}

// ---- Vector drawing ----

type Fill = { color: number; alpha: number } | { bitmap: BitmapData; matrix: Matrix | null; smooth: boolean };
interface LineStyle {
	thickness: number;
	color: number;
	alpha: number;
}
interface PathPart {
	d: string;
	fill: Fill | null;
	line: LineStyle | null;
}

/**
 * flash.display.Graphics: shapes drawn into a Sprite or Shape, beneath its children. Each fill or line style is a path
 * in an <svg>, filled even-odd as Flash fills. A bitmap fill tiles its BitmapData from the matrix given.
 */
export class Graphics {
	readonly #owner: DisplayObject;
	readonly #svg: SVGSVGElement | null;
	#parts: PathPart[] = [];
	#rects: { rect: Rectangle; color: number; alpha: number }[] = [];
	#d = "";
	#fill: Fill | null = null;
	#line: LineStyle | null = null;
	#bounds = new Rectangle();
	#hasBounds = false;
	/** The markup last put in the <svg>. */
	#markup = "";

	/** Created by Sprite and Shape, which pass themselves. */
	constructor(owner: DisplayObject) {
		this.#owner = owner;
		const el = owner[ELEMENT];
		if (el) {
			this.#svg = document.createElementNS(SVG, "svg");
			this.#svg.style.position = "absolute";
			this.#svg.style.overflow = "visible";
			this.#svg.setAttribute("width", "1");
			this.#svg.setAttribute("height", "1");
			owners.set(this.#svg, owner);
			el.prepend(this.#svg);
		}
		else this.#svg = null;
	}

	/** The SVG element, for setting which parts take the mouse. */
	get element(): SVGSVGElement | null {
		return this.#svg;
	}

	/** What's drawn, in the owner's coordinates. */
	get bounds(): Rectangle {
		return this.#hasBounds ? this.#bounds.clone() : new Rectangle();
	}

	/** The rectangles drawn with a solid fill, for BitmapData.draw. */
	get filledRects(): { rect: Rectangle; color: number; alpha: number }[] {
		return [...this.#rects];
	}

	clear(): void {
		this.#parts = [];
		this.#rects = [];
		this.#d = "";
		this.#fill = null;
		this.#line = null;
		this.#hasBounds = false;
		this.#bounds = new Rectangle();
		this.#changed();
	}

	beginFill(color: number, alpha = 1.0): void {
		this.#flush();
		this.#fill = { color: color >>> 0, alpha };
	}

	/**
	 * A bitmap scaled by the matrix is smoothed only with `smooth`, as BitmapDataSprite's stretched images ask by
	 * default, and is otherwise drawn with hard pixel edges.
	 * shortcut: the bitmap always tiles, where with `repeat` false Flash stretches its edge pixels; upstream's
	 * non-repeating fills draw only inside the bitmap. Clamp the edges if one draws past them.
	 */
	beginBitmapFill(bitmap: BitmapData, matrix: Matrix | null = null, repeat = true, smooth = false): void {
		this.#flush();
		this.#fill = { bitmap, matrix: matrix?.clone() ?? null, smooth: Boolean(smooth) };
	}

	endFill(): void {
		this.#flush();
		this.#fill = null;
	}

	/** With no thickness, lines aren't drawn. Thickness 0 is a hairline. */
	lineStyle(thickness = NaN, color = 0, alpha = 1.0, pixelHinting = false, scaleMode = "normal", caps: string | null = null, joints: string | null = null, miterLimit = 3): void {
		this.#flush();
		this.#line = Number.isNaN(Number(thickness)) ? null : { thickness: Number(thickness), color: color >>> 0, alpha };
	}

	moveTo(x: number, y: number): void {
		this.#d += `M${x} ${y}`;
		this.#include(x, y);
	}

	lineTo(x: number, y: number): void {
		if (!this.#d) this.#d = "M0 0";
		this.#d += `L${x} ${y}`;
		this.#include(x, y);
		this.#changed();
	}

	drawRect(x: number, y: number, width: number, height: number): void {
		this.#d += `M${x} ${y}h${width}v${height}h${-width}Z`;
		if (this.#fill && "color" in this.#fill) this.#rects.push({ rect: new Rectangle(x, y, width, height), color: this.#fill.color, alpha: this.#fill.alpha });
		this.#include(x, y);
		this.#include(x + width, y + height);
		this.#changed();
	}

	drawRoundRect(x: number, y: number, width: number, height: number, ellipseWidth: number, ellipseHeight = NaN): void {
		const rx = Math.min(Math.abs(width) / 2, ellipseWidth / 2);
		const ry = Math.min(Math.abs(height) / 2, (Number.isNaN(ellipseHeight) ? ellipseWidth : ellipseHeight) / 2);
		if (!(rx > 0 && ry > 0)) {
			this.drawRect(x, y, width, height);
			return;
		}
		const r = x + width;
		const b = y + height;
		this.#d += `M${x + rx} ${y}H${r - rx}A${rx} ${ry} 0 0 1 ${r} ${y + ry}V${b - ry}A${rx} ${ry} 0 0 1 ${r - rx} ${b}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${b - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`;
		this.#include(x, y);
		this.#include(r, b);
		this.#changed();
	}

	drawCircle(x: number, y: number, radius: number): void {
		this.#d += `M${x + radius} ${y}A${radius} ${radius} 0 1 1 ${x - radius} ${y}A${radius} ${radius} 0 1 1 ${x + radius} ${y}Z`;
		this.#include(x - radius, y - radius);
		this.#include(x + radius, y + radius);
		this.#changed();
	}

	#include(x: number, y: number): void {
		const pad = this.#line ? this.#line.thickness / 2 : 0;
		const r = new Rectangle(x - pad, y - pad, 2 * pad, 2 * pad);
		if (!this.#hasBounds) {
			this.#bounds = r;
			this.#hasBounds = true;
		}
		else {
			const left = Math.min(this.#bounds.x, r.x);
			const top = Math.min(this.#bounds.y, r.y);
			this.#bounds = new Rectangle(left, top, Math.max(this.#bounds.right, r.right) - left, Math.max(this.#bounds.bottom, r.bottom) - top);
		}
	}

	/** Ends the current path, keeping it with the fill and line style it was drawn with. */
	#flush(): void {
		if (this.#d && (this.#fill || this.#line)) this.#parts.push({ d: this.#d, fill: this.#fill, line: this.#line });
		this.#d = "";
		this.#changed();
	}

	#changed(): void {
		this.#owner[DRAWN]();
		if (this.#svg) later(this.#render);
	}

	readonly #render = (): void => {
		const svg = this.#svg!;
		const parts = this.#d && (this.#fill || this.#line) ? [...this.#parts, { d: this.#d, fill: this.#fill, line: this.#line }] : this.#parts;
		// Pattern ids are per document, so each Graphics gets its own.
		const id = `g${graphicsIds.get(this) ?? (graphicsIds.set(this, ++lastGraphicsId), lastGraphicsId)}`;
		const defs: string[] = [];
		const paths = parts.map((p, i) => {
			let fill = `fill="none"`;
			if (p.fill && "color" in p.fill) fill = `fill="${cssColor(p.fill.color)}" fill-opacity="${p.fill.alpha}"`;
			else if (p.fill) {
				const bd = p.fill.bitmap;
				const m = p.fill.matrix;
				const transform = m ? ` patternTransform="matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.tx} ${m.ty})"` : "";
				defs.push(`<pattern id="${id}f${i}" patternUnits="userSpaceOnUse" width="${bd.width}" height="${bd.height}"${transform}><image href="${bd.toDataURL()}" width="${bd.width}" height="${bd.height}" style="image-rendering:${p.fill.smooth ? "auto" : "pixelated"}"/></pattern>`);
				fill = `fill="url(#${id}f${i})"`;
			}
			const stroke = p.line ? ` stroke="${cssColor(p.line.color)}" stroke-opacity="${p.line.alpha}" stroke-width="${Math.max(p.line.thickness, 1)}"` : "";
			return `<path d="${p.d}" ${fill} fill-rule="evenodd"${stroke}/>`;
		});
		// Only numbers and data: URLs this class wrote go in, so there's no markup from elsewhere.
		const markup = (defs.length ? `<defs>${defs.join("")}</defs>` : "") + paths.join("");
		// Some of upstream's components redraw every frame without changing, as bit101's TextFieldVScroll does: its
		// draw() sets its height, which asks for another draw. Flash shows that as nothing; replacing the paths each
		// time makes them flicker and takes the pointer's hover and press off the element under it. So the paths are
		// replaced only when the drawing changes.
		if (markup === this.#markup) return;
		this.#markup = markup;
		svg.innerHTML = markup;
	};
}

const graphicsIds = new WeakMap<Graphics, number>();
let lastGraphicsId = 0;

export class Sprite extends DisplayObjectContainer {
	readonly #graphics: Graphics;
	#buttonMode = false;
	#useHandCursor = true;
	#drag: { offset: Point; bounds: Rectangle | null } | null = null;
	#dropTarget: DisplayObject | null = null;

	/**
	 * What a sprite draws takes the mouse even when mouseEnabled is false, and Stage.targetAt gives the event to its
	 * nearest ancestor that does, as Flash does: a press on bit101's PushButton, whose drawn back and face don't take
	 * the mouse, goes to the button. Its scroll bars' arrows are PushButtons.
	 * shortcut: Flash would give the press to a sibling beneath that takes the mouse ahead of the parent; here the
	 * drawing on top keeps it. Upstream's sprites that don't take the mouse are PushButton's back and face, which cover
	 * nothing else of the button's, Label and Panel's mask, which draw nothing, and disabled bit101 components, of which
	 * only ListItem draws, filling its own row. Walk document.elementsFromPoint in targetAt if one covers such a sibling.
	 */
	constructor() {
		super();
		this.#graphics = new Graphics(this);
		if (this.#graphics.element) this.#graphics.element.style.pointerEvents = "visiblePainted";
	}

	get graphics(): Graphics {
		return this.#graphics;
	}

	/** With useHandCursor, the mouse shows a hand over it, as over a button. */
	get buttonMode(): boolean { return this.#buttonMode; }
	set buttonMode(value: boolean) {
		this.#buttonMode = Boolean(value);
		this.#renderCursor();
	}

	get useHandCursor(): boolean { return this.#useHandCursor; }
	set useHandCursor(value: boolean) {
		this.#useHandCursor = Boolean(value);
		this.#renderCursor();
	}

	/** The object under the mouse when this sprite was dropped, or while it's dragged. */
	get dropTarget(): DisplayObject | null {
		return this.#dropTarget;
	}

	/** Makes the sprite follow the mouse, kept inside `bounds` in its parent's coordinates, until stopDrag. */
	startDrag(lockCenter = false, bounds: Rectangle | null = null): void {
		const stage = this.stage;
		if (!stage || !this.parent) return;
		const mouse = this.parent.globalToLocal(stage[MOUSE]);
		this.#drag = { offset: lockCenter ? new Point() : new Point(mouse.x - this.x, mouse.y - this.y), bounds: bounds?.clone() ?? null };
		stage[DRAGGING] = this;
	}

	stopDrag(): void {
		if (!this.#drag) return;
		this.#drag = null;
		const stage = this.stage;
		if (stage) {
			if (stage[DRAGGING] === this) stage[DRAGGING] = null;
			this.#dropTarget = stage[HIT](stage[MOUSE], this);
		}
	}

	/** Pointer events cover touches, so a touch drag is a drag. */
	startTouchDrag(touchPointID: number, lockCenter = false, bounds: Rectangle | null = null): void {
		this.startDrag(lockCenter, bounds);
	}

	stopTouchDrag(touchPointID: number): void {
		this.stopDrag();
	}

	/** Moves the sprite to follow the mouse; Stage calls it as the mouse moves. */
	[DRAG_TO](stagePoint: Point): void {
		const drag = this.#drag;
		if (!drag || !this.parent) return;
		const p = this.parent.globalToLocal(stagePoint);
		let x = p.x - drag.offset.x;
		let y = p.y - drag.offset.y;
		const b = drag.bounds;
		if (b) {
			x = Math.max(Math.min(b.x, b.right), Math.min(Math.max(b.x, b.right), x));
			y = Math.max(Math.min(b.y, b.bottom), Math.min(Math.max(b.y, b.bottom), y));
		}
		this.x = x;
		this.y = y;
		this.#dropTarget = this.stage?.[HIT](stagePoint, this) ?? null;
	}

	override [LOCAL_BOUNDS](): Rectangle {
		return this.#graphics.bounds.union(super[LOCAL_BOUNDS]());
	}

	override [HIT](stagePoint: Point, skip: DisplayObject | null): DisplayObject | null {
		const child = super[HIT](stagePoint, skip);
		if (child || !this.visible || this === skip) return child;
		return this.#graphics.bounds.containsPoint(this.globalToLocal(stagePoint)) ? this : null;
	}

	#renderCursor(): void {
		const el = this[ELEMENT];
		if (el) el.style.cursor = this.#buttonMode && this.#useHandCursor ? "pointer" : "";
	}
}

export class Shape extends DisplayObject {
	readonly #graphics: Graphics;

	constructor() {
		super();
		this.#graphics = new Graphics(this);
		if (this.#graphics.element) this.#graphics.element.style.pointerEvents = "visiblePainted";
	}

	get graphics(): Graphics {
		return this.#graphics;
	}

	override [LOCAL_BOUNDS](): Rectangle {
		return this.#graphics.bounds;
	}
}

/** A Sprite that code can set any property on, as on Flash's dynamic MovieClip. Upstream's have no timeline: one frame. */
export class MovieClip extends Sprite {
	#frameScript: Function | null = null;

	constructor() {
		super();
		// The playhead enters the one frame now, and Flash runs its script once the code creating the clip has finished.
		queueMicrotask(() => this.#frameScript?.call(this));
	}

	/** There's no timeline to stop. */
	stop(): void {}

	/**
	 * Flash's undocumented method that sets the function a frame, numbered from 0, runs when the playhead enters it,
	 * given as pairs of a frame and a function, or null to remove it. CoC's constructor sets `run`, which starts the
	 * game, for frame 0. The clip enters its one frame once, when it's created, so a script set after that frame's
	 * scripts ran, or set for another frame, never runs.
	 */
	addFrameScript(...pairs: unknown[]): void {
		for (let i = 0; i + 1 < pairs.length; i += 2) {
			if (pairs[i] === 0) this.#frameScript = typeof pairs[i + 1] === "function" ? pairs[i + 1] as Function : null;
		}
	}
}

export class StageAlign {
	static readonly TOP_LEFT = "TL";
}

export class StageScaleMode {
	static readonly NO_SCALE = "noScale";
}

/**
 * The stage: the root of the display list, sized as the game was designed. In a page it lives in a host element and
 * turns the browser's input into Flash's events: mouse events for the object under the pointer, with ROLL_OVER and
 * ROLL_OUT as the pointer crosses objects, touch events too when Multitouch.inputMode asks for them, and keyboard
 * events for `focus`, or for the stage itself. With scaleMode NO_SCALE it's drawn at its own size; otherwise, as with
 * Flash's default, it's scaled to fit the host, keeping its proportions.
 */
export class Stage extends DisplayObjectContainer {
	#width: number;
	#height: number;
	#focus: InteractiveObject | null = null;
	#scaleMode = "showAll";
	align = "";
	readonly #host: HTMLElement | null;
	[MOUSE] = new Point();
	[DRAGGING]: Sprite | null = null;
	#over: InteractiveObject | null = null;
	#down: InteractiveObject | null = null;

	constructor(width = 550, height = 400, host: HTMLElement | null = null) {
		super();
		this.#width = width;
		this.#height = height;
		this.#host = host;
		this[SET_STAGE](this);
		const el = this[ELEMENT];
		if (el && host) {
			el.style.position = "relative";
			el.style.overflow = "hidden";
			el.style.width = `${width}px`;
			el.style.height = `${height}px`;
			el.style.pointerEvents = "auto";
			host.append(el);
			this.#listen(el);
			this.#fit();
			globalThis.addEventListener?.("resize", () => {
				this.#fit();
				this.dispatchEvent(new Event(Event.RESIZE));
			});
		}
	}

	/**
	 * Creates the main class on this stage, as Flash does: it's the stage's child before its constructor runs, so the
	 * constructor can use `stage`.
	 */
	createRoot<T extends DisplayObjectContainer>(Main: new () => T): T {
		rootStage = this;
		try {
			return new Main();
		}
		finally {
			rootStage = null;
		}
	}

	get stageWidth(): number { return this.#width; }
	set stageWidth(value: number) {
		this.#width = value;
		this.#fit();
	}

	get stageHeight(): number { return this.#height; }
	set stageHeight(value: number) {
		this.#height = value;
		this.#fit();
	}

	get scaleMode(): string { return this.#scaleMode; }
	set scaleMode(value: string) {
		this.#scaleMode = value;
		this.#fit();
	}

	/** The object keyboard events go to. A TextField that takes input gets the browser's focus too. */
	get focus(): InteractiveObject | null { return this.#focus; }
	set focus(value: InteractiveObject | null) {
		this.#focus = value ?? null;
		if (!hasPage()) return;
		const el = value?.[ELEMENT]?.querySelector<HTMLElement>("input, textarea");
		if (el) el.focus();
		else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
	}

	/** The stage's frame rate, which ENTER_FRAME runs at. */
	get frameRate(): number { return frameRate; }
	set frameRate(value: number) { frameRate = Math.max(0.01, Math.min(1000, value)); }

	override [LOCAL_BOUNDS](): Rectangle {
		return new Rectangle(0, 0, this.#width, this.#height);
	}

	[POINTER](stagePoint: Point): void {
		this[MOUSE] = stagePoint;
		this[DRAGGING]?.[DRAG_TO](stagePoint);
	}

	#fit(): void {
		const el = this[ELEMENT];
		const host = this.#host;
		if (!el || !host) return;
		el.style.width = `${this.#width}px`;
		el.style.height = `${this.#height}px`;
		const scale = this.#scaleMode === StageScaleMode.NO_SCALE ? 1 : Math.min(host.clientWidth / this.#width, host.clientHeight / this.#height) || 1;
		el.style.transform = `scale(${scale})`;
	}

	/** The stage point under a browser event, undoing the stage's scaling. */
	#stagePoint(e: { clientX: number; clientY: number }): Point {
		const box = this[ELEMENT]!.getBoundingClientRect();
		return new Point(((e.clientX - box.left) * this.#width) / (box.width || this.#width), ((e.clientY - box.top) * this.#height) / (box.height || this.#height));
	}

	/**
	 * The object Flash would make an event's target: the InteractiveObject that drew what's under the pointer, or its
	 * nearest ancestor that takes the mouse, and above that the outermost ancestor with mouseChildren false.
	 */
	targetAt(node: Element | null): InteractiveObject {
		let d: DisplayObject | null = null;
		for (let n = node; n && !d; n = n.parentElement) d = owners.get(n) ?? null;
		let target: InteractiveObject | null = null;
		for (let o = d; o; o = o.parent) {
			if (!target && o instanceof InteractiveObject && o.mouseEnabled) target = o;
			if (target && o !== target && o instanceof DisplayObjectContainer && !o.mouseChildren) target = o;
		}
		return target && target.stage === this ? target : this;
	}

	#listen(el: HTMLElement): void {
		const mouse = (type: string, target: InteractiveObject, e: globalThis.MouseEvent, delta = 0): void => {
			const p = this.#stagePoint(e);
			const local = target.globalToLocal(p);
			const event = new MouseEvent(type, type !== MouseEvent.ROLL_OVER && type !== MouseEvent.ROLL_OUT, false, local.x, local.y, null, e.ctrlKey, e.altKey, e.shiftKey, (e.buttons & 1) !== 0, delta);
			event.stageX = p.x;
			event.stageY = p.y;
			target.dispatchEvent(event);
		};
		const touch = (type: string, target: InteractiveObject, e: PointerEvent): void => {
			if (e.pointerType !== "touch" || Multitouch.inputMode !== MultitouchInputMode.TOUCH_POINT) return;
			const p = this.#stagePoint(e);
			const local = target.globalToLocal(p);
			const event = new TouchEvent(type, true, false, e.pointerId, e.isPrimary, local.x, local.y);
			event.stageX = p.x;
			event.stageY = p.y;
			target.dispatchEvent(event);
		};
		el.addEventListener("pointermove", (e) => {
			this[POINTER](this.#stagePoint(e));
			const target = this.targetAt(e.target as Element);
			this.#moveOver(target, e);
			mouse(MouseEvent.MOUSE_MOVE, target, e);
			touch(TouchEvent.TOUCH_MOVE, target, e);
		});
		el.addEventListener("pointerdown", (e) => {
			this[MOUSE] = this.#stagePoint(e);
			const target = this.targetAt(e.target as Element);
			this.#down = target;
			// Clicking outside a text field that takes input moves the focus off it, to what was clicked if that takes focus.
			if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) this.focus = target !== this && target.tabEnabled ? target : null;
			mouse(MouseEvent.MOUSE_DOWN, target, e);
			touch(TouchEvent.TOUCH_BEGIN, target, e);
		});
		el.addEventListener("pointerup", (e) => {
			this[MOUSE] = this.#stagePoint(e);
			const target = this.targetAt(e.target as Element);
			mouse(MouseEvent.MOUSE_UP, target, e);
			touch(TouchEvent.TOUCH_END, target, e);
			// Flash clicks only when the button goes down and up on the same object.
			if (this.#down === target) {
				mouse(MouseEvent.CLICK, target, e);
				touch(TouchEvent.TOUCH_TAP, target, e);
			}
			this.#down = null;
		});
		el.addEventListener("pointerleave", (e) => this.#moveOver(null, e));
		el.addEventListener("wheel", (e) => {
			const target = this.targetAt(e.target as Element);
			// Flash gives 3 lines per notch on Windows, with up positive.
			mouse(MouseEvent.MOUSE_WHEEL, target, e, -Math.sign(e.deltaY) * 3);
		}, { passive: true });
		const key = (type: string) => (e: globalThis.KeyboardEvent): void => {
			const target = this.#focus?.stage === this ? this.#focus : this;
			const event = new KeyboardEvent(type, true, false, charCode(e), flashKeyCode(e), e.location, e.ctrlKey, e.altKey, e.shiftKey);
			if (!target.dispatchEvent(event)) e.preventDefault();
		};
		globalThis.addEventListener("keydown", key(KeyboardEvent.KEY_DOWN));
		globalThis.addEventListener("keyup", key(KeyboardEvent.KEY_UP));
	}

	/** MOUSE_OUT and MOUSE_OVER as the pointer moves from one object to another, and ROLL_OUT and ROLL_OVER for each object it leaves or enters. */
	#moveOver(target: InteractiveObject | null, e: globalThis.MouseEvent): void {
		const old = this.#over;
		if (old === target) return;
		this.#over = target;
		const chain = (d: DisplayObject | null): InteractiveObject[] => {
			const out: InteractiveObject[] = [];
			for (let o = d; o; o = o.parent) if (o instanceof InteractiveObject) out.push(o);
			return out;
		};
		const before = chain(old);
		const after = chain(target);
		const dispatch = (type: string, d: InteractiveObject, related: InteractiveObject | null, bubbles: boolean): void => {
			const p = this.#stagePoint(e);
			const local = d.globalToLocal(p);
			const event = new MouseEvent(type, bubbles, false, local.x, local.y, related, e.ctrlKey, e.altKey, e.shiftKey, (e.buttons & 1) !== 0);
			event.stageX = p.x;
			event.stageY = p.y;
			d.dispatchEvent(event);
		};
		if (old && old.stage === this) dispatch(MouseEvent.MOUSE_OUT, old, target, true);
		for (const d of before) if (!after.includes(d)) dispatch(MouseEvent.ROLL_OUT, d, target, false);
		for (const d of after.reverse()) if (!before.includes(d)) dispatch(MouseEvent.ROLL_OVER, d, old, false);
		if (target) dispatch(MouseEvent.MOUSE_OVER, target, old, true);
	}
}

/** Flash's key codes are the browser's, but for three keys Firefox numbers differently. */
function flashKeyCode(e: globalThis.KeyboardEvent): number {
	switch (e.keyCode) {
		case 59: return 186; // ;
		case 61: return 187; // =
		case 173: return 189; // -
		default: return e.keyCode;
	}
}

/** The character a key types, as Flash's charCode gives it: 0 for keys that type none, and Enter, Tab, Backspace and Escape's control characters. */
function charCode(e: globalThis.KeyboardEvent): number {
	if (e.key.length === 1) return e.key.charCodeAt(0);
	return ({ Enter: 13, Tab: 9, Backspace: 8, Escape: 27, Delete: 127 } as Record<string, number>)[e.key] ?? 0;
}

// ---- Bitmaps ----

/**
 * flash.display.BitmapData: a grid of 32-bit ARGB pixels, kept unpremultiplied as Flash's methods give them. An opaque
 * one keeps every pixel's alpha at 0xFF. A Bitmap showing it redraws when its pixels change.
 */
export class BitmapData {
	readonly #width: number;
	readonly #height: number;
	readonly #transparent: boolean;
	readonly #pixels: Uint32Array;
	readonly #views = new Set<Bitmap>();
	#dataUrl: string | null = null;

	constructor(width: number, height: number, transparent = true, fillColor = 0xffffffff) {
		width = Math.trunc(width);
		height = Math.trunc(height);
		if (!(width > 0 && height > 0) || width > 8191 || height > 8191) throw new ArgumentError("Error #2015: Invalid BitmapData.");
		this.#width = width;
		this.#height = height;
		this.#transparent = transparent;
		this.#pixels = new Uint32Array(width * height).fill(this.#opaque(fillColor >>> 0));
	}

	get width(): number { return this.#width; }
	get height(): number { return this.#height; }
	get rect(): Rectangle { return new Rectangle(0, 0, this.#width, this.#height); }

	/** The pixel's ARGB value, or 0 outside the bitmap. */
	getPixel32(x: number, y: number): number {
		x = Math.trunc(x);
		y = Math.trunc(y);
		if (x < 0 || y < 0 || x >= this.#width || y >= this.#height) return 0;
		return this.#pixels[y * this.#width + x];
	}

	setPixel32(x: number, y: number, color: number): void {
		x = Math.trunc(x);
		y = Math.trunc(y);
		if (x < 0 || y < 0 || x >= this.#width || y >= this.#height) return;
		this.#pixels[y * this.#width + x] = this.#opaque(color >>> 0);
		this.#changed();
	}

	/** Sets every pixel in `rect` to `color`, without blending. */
	fillRect(rect: Rectangle, color: number): void {
		const c = this.#opaque(color >>> 0);
		const r = rect.intersection(this.rect);
		for (let y = r.y; y < r.bottom; y++) this.#pixels.fill(c, y * this.#width + r.x, y * this.#width + r.right);
		this.#changed();
	}

	/**
	 * Copies `sourceRect` of `sourceBitmapData` to `destPoint`. With mergeAlpha the source is blended over what's
	 * there; without, its pixels replace them.
	 * shortcut: alphaBitmapData isn't supported; upstream passes none. Support it if game code passes one.
	 */
	copyPixels(sourceBitmapData: BitmapData, sourceRect: Rectangle, destPoint: Point, alphaBitmapData: BitmapData | null = null, alphaPoint: Point | null = null, mergeAlpha = false): void {
		if (alphaBitmapData) throw new ArgumentError("copyPixels with an alphaBitmapData is not supported");
		const src = sourceBitmapData;
		const sx0 = Math.trunc(sourceRect.x);
		const sy0 = Math.trunc(sourceRect.y);
		const dx0 = Math.trunc(destPoint.x);
		const dy0 = Math.trunc(destPoint.y);
		const w = Math.trunc(sourceRect.width);
		const h = Math.trunc(sourceRect.height);
		for (let j = 0; j < h; j++) {
			const sy = sy0 + j;
			const dy = dy0 + j;
			if (sy < 0 || sy >= src.#height || dy < 0 || dy >= this.#height) continue;
			for (let i = 0; i < w; i++) {
				const sx = sx0 + i;
				const dx = dx0 + i;
				if (sx < 0 || sx >= src.#width || dx < 0 || dx >= this.#width) continue;
				let c = src.#pixels[sy * src.#width + sx];
				if (!src.#transparent) c |= 0xff000000;
				const at = dy * this.#width + dx;
				this.#pixels[at] = this.#opaque(mergeAlpha ? blend(c >>> 0, this.#pixels[at]) : c >>> 0);
			}
		}
		this.#changed();
	}

	/**
	 * Draws `source` over this bitmap, through `matrix`: a BitmapData, or a display object as if it were alone at the
	 * origin, with its Bitmaps and the rectangles its Graphics fill.
	 * shortcut: pixels are sampled nearest-neighbour, so `smoothing` is ignored, and so are colorTransform and
	 * blendMode; Graphics shapes other than filled rectangles, and text, aren't drawn. Upstream draws only BitmapData,
	 * in CompositeLayer, with none of those. Draw the rest if game code draws a display object or passes them.
	 */
	draw(source: any, matrix: Matrix | null = null, colorTransform: unknown = null, blendMode: string | null = null, clipRect: Rectangle | null = null, smoothing = false): void {
		const clip = clipRect ? clipRect.intersection(this.rect) : this.rect;
		this.#drawSource(source, matrix?.clone() ?? new Matrix(), clip);
		this.#changed();
	}

	#drawSource(source: any, m: Matrix, clip: Rectangle): void {
		if (source instanceof BitmapData) this.#drawPixels(source, m, clip);
		else if (source instanceof Bitmap) {
			if (source.bitmapData) this.#drawPixels(source.bitmapData, m, clip);
		}
		else if (source instanceof DisplayObject) {
			const g: Graphics | undefined = (source as Sprite | Shape).graphics;
			for (const f of g?.filledRects ?? []) this.#fillTransformed(f.rect, m, clip, (Math.round(f.alpha * 255) << 24 | f.color) >>> 0);
			if (source instanceof DisplayObjectContainer) {
				for (let i = 0; i < source.numChildren; i++) {
					const child = source.getChildAt(i);
					if (!child.visible) continue;
					const cm = DisplayObject.matrixOf(child);
					cm.concat(m);
					this.#drawSource(child, cm, clip);
				}
			}
		}
		else throw new TypeError("Error #1034: Type Coercion failed: cannot convert the source to IBitmapDrawable.");
	}

	#drawPixels(src: BitmapData, m: Matrix, clip: Rectangle): void {
		const area = transformRect(src.rect, m).intersection(clip);
		const inv = m.clone();
		inv.invert();
		for (let y = Math.floor(area.y); y < Math.ceil(area.bottom); y++) {
			for (let x = Math.floor(area.x); x < Math.ceil(area.right); x++) {
				const sx = Math.floor(inv.a * (x + 0.5) + inv.c * (y + 0.5) + inv.tx);
				const sy = Math.floor(inv.b * (x + 0.5) + inv.d * (y + 0.5) + inv.ty);
				if (sx < 0 || sy < 0 || sx >= src.#width || sy >= src.#height) continue;
				let c = src.#pixels[sy * src.#width + sx];
				if (!src.#transparent) c |= 0xff000000;
				const at = y * this.#width + x;
				this.#pixels[at] = this.#opaque(blend(c >>> 0, this.#pixels[at]));
			}
		}
	}

	#fillTransformed(rect: Rectangle, m: Matrix, clip: Rectangle, color: number): void {
		const area = transformRect(rect, m).intersection(clip);
		for (let y = Math.floor(area.y); y < Math.ceil(area.bottom); y++) {
			for (let x = Math.floor(area.x); x < Math.ceil(area.right); x++) {
				const at = y * this.#width + x;
				this.#pixels[at] = this.#opaque(blend(color, this.#pixels[at]));
			}
		}
	}

	#opaque(c: number): number {
		return this.#transparent ? c : (c | 0xff000000) >>> 0;
	}

	#changed(): void {
		this.#dataUrl = null;
		for (const view of this.#views) later(view[REDRAW]);
	}

	/** Bitmap registers itself to redraw when the pixels change. */
	static watch(bd: BitmapData, view: Bitmap, watching: boolean): void {
		if (watching) bd.#views.add(view);
		else bd.#views.delete(view);
	}

	/** The pixels as the browser's ImageData. */
	toImageData(): ImageData {
		const bytes = new Uint8ClampedArray(this.#width * this.#height * 4);
		this.#pixels.forEach((c, i) => {
			bytes[i * 4] = (c >>> 16) & 255;
			bytes[i * 4 + 1] = (c >>> 8) & 255;
			bytes[i * 4 + 2] = c & 255;
			bytes[i * 4 + 3] = c >>> 24;
		});
		return new ImageData(bytes, this.#width, this.#height);
	}

	/** A PNG data: URL of the pixels, for a bitmap fill's <image>. */
	toDataURL(): string {
		if (!this.#dataUrl) {
			const canvas = document.createElement("canvas");
			canvas.width = this.#width;
			canvas.height = this.#height;
			canvas.getContext("2d")!.putImageData(this.toImageData(), 0, 0);
			this.#dataUrl = canvas.toDataURL();
		}
		return this.#dataUrl;
	}

	/** A BitmapData with the pixels of an RGBA byte array, as a decoded image gives them. */
	static fromRGBA(width: number, height: number, rgba: ArrayLike<number>): BitmapData {
		const bd = new BitmapData(width, height, true, 0);
		for (let i = 0; i < width * height; i++) bd.#pixels[i] = ((rgba[i * 4 + 3] << 24) | (rgba[i * 4] << 16) | (rgba[i * 4 + 1] << 8) | rgba[i * 4 + 2]) >>> 0;
		return bd;
	}
}

/** `src` drawn over `dst`, both unpremultiplied ARGB. */
function blend(src: number, dst: number): number {
	const sa = (src >>> 24) / 255;
	if (sa === 1) return src;
	if (sa === 0) return dst;
	const da = (dst >>> 24) / 255;
	const a = sa + da * (1 - sa);
	const ch = (shift: number): number => Math.round((((src >>> shift) & 255) * sa + ((dst >>> shift) & 255) * da * (1 - sa)) / a);
	return ((Math.round(a * 255) << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)) >>> 0;
}

/** flash.display.Bitmap: shows a BitmapData, in a <canvas> in a page. */
export class Bitmap extends DisplayObject {
	#bitmapData: BitmapData | null = null;
	readonly #canvas: HTMLCanvasElement | null;

	constructor(bitmapData: BitmapData | null = null, pixelSnapping = "auto", smoothing = false) {
		super();
		const el = this[ELEMENT];
		if (el) {
			this.#canvas = document.createElement("canvas");
			this.#canvas.style.position = "absolute";
			this.#canvas.style.pointerEvents = "auto";
			if (!smoothing) this.#canvas.style.imageRendering = "pixelated";
			owners.set(this.#canvas, this);
			el.append(this.#canvas);
		}
		else this.#canvas = null;
		this.bitmapData = bitmapData;
	}

	get bitmapData(): BitmapData | null { return this.#bitmapData; }
	set bitmapData(value: BitmapData | null) {
		if (this.#bitmapData) BitmapData.watch(this.#bitmapData, this, false);
		this.#bitmapData = value ?? null;
		if (this.#bitmapData && this.#canvas) BitmapData.watch(this.#bitmapData, this, true);
		this[REDRAW]();
	}

	override [LOCAL_BOUNDS](): Rectangle {
		return this.#bitmapData ? this.#bitmapData.rect : new Rectangle();
	}

	readonly [REDRAW] = (): void => {
		const canvas = this.#canvas;
		if (!canvas) return;
		const bd = this.#bitmapData;
		canvas.width = bd?.width ?? 0;
		canvas.height = bd?.height ?? 0;
		if (bd) canvas.getContext("2d")?.putImageData(bd.toImageData(), 0, 0);
	};
}

// ---- Loading ----

/** flash.display.LoaderInfo: what a Loader loaded, and the events that say when it has. */
export class LoaderInfo extends EventDispatcher {
	content: DisplayObject | null = null;
	url: string | null = null;
}

/**
 * flash.display.Loader: loads an image file, and shows it as a Bitmap once loaded. Its contentLoaderInfo dispatches
 * INIT and COMPLETE then, or IO_ERROR. Without a page to decode images in, as in Node, every load fails that way.
 */
export class Loader extends DisplayObjectContainer {
	readonly contentLoaderInfo = new LoaderInfo();

	load(request: URLRequest, context: unknown = null): void {
		const info = this.contentLoaderInfo;
		const url = request.url ?? "";
		info.url = url;
		const fail = (): void => {
			info.dispatchEvent(new IOErrorEvent(IOErrorEvent.IO_ERROR, false, false, `Error #2035: URL Not Found. URL: ${url}`, 2035));
		};
		if (!hasPage()) {
			setTimeout(fail, 0);
			return;
		}
		const image = new Image();
		image.onload = () => {
			const canvas = document.createElement("canvas");
			canvas.width = image.naturalWidth;
			canvas.height = image.naturalHeight;
			const context2d = canvas.getContext("2d")!;
			context2d.drawImage(image, 0, 0);
			const data = context2d.getImageData(0, 0, canvas.width, canvas.height);
			const content = new Bitmap(BitmapData.fromRGBA(canvas.width, canvas.height, data.data));
			while (this.numChildren) this.removeChildAt(0);
			this.addChild(content);
			info.content = content;
			info.dispatchEvent(new Event(Event.INIT));
			info.dispatchEvent(new Event(Event.COMPLETE));
		};
		image.onerror = fail;
		image.src = url;
	}
}
