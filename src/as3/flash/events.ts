/**
 * flash.events: Event and the events upstream creates or listens for, and EventDispatcher, written from Flash's
 * documentation. Events run Flash's way, not the browser's: a display object's event passes its ancestors in the
 * display list in the capture phase, reaches its target, then passes them again if it bubbles, with `target`,
 * `currentTarget` and `eventPhase` set as in Flash. The constants are the ones the game names.
 */

/** The objects an event passes on its way to its target, outermost first; display objects give their ancestors. */
export const PROPAGATION_PATH: unique symbol = Symbol("propagation path");

export class EventPhase {
	static readonly CAPTURING_PHASE = 1;
	static readonly AT_TARGET = 2;
	static readonly BUBBLING_PHASE = 3;
}

/** What a dispatcher records on an event while dispatching it. */
const STOPPED = Symbol("stopped");

export class Event {
	static readonly ACTIVATE = "activate";
	static readonly ADDED = "added";
	static readonly ADDED_TO_STAGE = "addedToStage";
	static readonly CANCEL = "cancel";
	static readonly CHANGE = "change";
	static readonly CLOSE = "close";
	static readonly COMPLETE = "complete";
	static readonly DEACTIVATE = "deactivate";
	static readonly ENTER_FRAME = "enterFrame";
	static readonly INIT = "init";
	static readonly MOUSE_LEAVE = "mouseLeave";
	static readonly OPEN = "open";
	static readonly REMOVED = "removed";
	static readonly REMOVED_FROM_STAGE = "removedFromStage";
	static readonly RENDER = "render";
	static readonly RESIZE = "resize";
	static readonly SCROLL = "scroll";
	static readonly SELECT = "select";
	static readonly UNLOAD = "unload";

	readonly type: string;
	readonly bubbles: boolean;
	readonly cancelable: boolean;
	/** Set by the dispatcher: the object the event is for, and the one whose listeners are running. */
	target: any = null;
	currentTarget: any = null;
	/** AT_TARGET until dispatched, as in Flash. */
	eventPhase: number = EventPhase.AT_TARGET;
	#defaultPrevented = false;
	/** 0, or 1 after stopPropagation(), or 2 after stopImmediatePropagation(). */
	[STOPPED] = 0;

	constructor(type: string, bubbles = false, cancelable = false) {
		this.type = type;
		this.bubbles = bubbles;
		this.cancelable = cancelable;
	}

	/** A copy, which dispatchEvent makes for an event that was already dispatched. Subclasses override it, as in Flash. */
	clone(): Event {
		return new Event(this.type, this.bubbles, this.cancelable);
	}

	toString(): string {
		return this.formatToString("Event", "type", "bubbles", "cancelable", "eventPhase");
	}

	/** `[Class name="value" flag=true]`: the class name, then each named property, with strings in quotes. */
	formatToString(className: string, ...args: string[]): string {
		return `[${className}${args.map((name) => {
			const value = (this as any)[name];
			return typeof value === "string" ? ` ${name}="${value}"` : ` ${name}=${value}`;
		}).join("")}]`;
	}

	isDefaultPrevented(): boolean {
		return this.#defaultPrevented;
	}

	preventDefault(): void {
		if (this.cancelable) this.#defaultPrevented = true;
	}

	/** The listeners on the current object still run; no other object's do. */
	stopPropagation(): void {
		this[STOPPED] = Math.max(this[STOPPED], 1);
	}

	stopImmediatePropagation(): void {
		this[STOPPED] = 2;
	}
}

/** A link clicked in a text field, whose `href` was "event:" followed by `text`, or text typed into one. */
export class TextEvent extends Event {
	static readonly LINK = "link";
	static readonly TEXT_INPUT = "textInput";
	text: string;

	constructor(type: string, bubbles = false, cancelable = false, text = "") {
		super(type, bubbles, cancelable);
		this.text = text;
	}

	override clone(): TextEvent {
		return new TextEvent(this.type, this.bubbles, this.cancelable, this.text);
	}

	override toString(): string {
		return this.formatToString("TextEvent", "type", "bubbles", "cancelable", "eventPhase", "text");
	}
}

/** An error reported as an event, with its message in `text`. */
export class ErrorEvent extends TextEvent {
	static readonly ERROR = "error";
	readonly errorID: number;

	constructor(type: string, bubbles = false, cancelable = false, text = "", id = 0) {
		super(type, bubbles, cancelable, text);
		this.errorID = id;
	}

	override clone(): ErrorEvent {
		return new ErrorEvent(this.type, this.bubbles, this.cancelable, this.text, this.errorID);
	}

	override toString(): string {
		return this.formatToString("ErrorEvent", "type", "bubbles", "cancelable", "eventPhase", "text", "errorID");
	}
}

/** A file that couldn't be read. */
export class IOErrorEvent extends ErrorEvent {
	static readonly IO_ERROR = "ioError";

	override clone(): IOErrorEvent {
		return new IOErrorEvent(this.type, this.bubbles, this.cancelable, this.text, this.errorID);
	}

	override toString(): string {
		return this.formatToString("IOErrorEvent", "type", "bubbles", "cancelable", "eventPhase", "text", "errorID");
	}
}

/**
 * A mouse event. `localX` and `localY` are in the target's coordinates; `stageX` and `stageY`, in the stage's, are set
 * by whatever creates the event from the browser's, and NaN for one game code creates, as in Flash before dispatch.
 */
export class MouseEvent extends Event {
	static readonly CLICK = "click";
	static readonly DOUBLE_CLICK = "doubleClick";
	static readonly MOUSE_DOWN = "mouseDown";
	static readonly MOUSE_MOVE = "mouseMove";
	static readonly MOUSE_OUT = "mouseOut";
	static readonly MOUSE_OVER = "mouseOver";
	static readonly MOUSE_UP = "mouseUp";
	static readonly MOUSE_WHEEL = "mouseWheel";
	static readonly ROLL_OUT = "rollOut";
	static readonly ROLL_OVER = "rollOver";

	localX: number;
	localY: number;
	stageX = NaN;
	stageY = NaN;
	relatedObject: any;
	ctrlKey: boolean;
	altKey: boolean;
	shiftKey: boolean;
	buttonDown: boolean;
	delta: number;

	constructor(type: string, bubbles = true, cancelable = false, localX = NaN, localY = NaN, relatedObject: any = null, ctrlKey = false, altKey = false, shiftKey = false, buttonDown = false, delta = 0) {
		super(type, bubbles, cancelable);
		this.localX = localX;
		this.localY = localY;
		this.relatedObject = relatedObject;
		this.ctrlKey = ctrlKey;
		this.altKey = altKey;
		this.shiftKey = shiftKey;
		this.buttonDown = buttonDown;
		this.delta = delta;
	}

	override clone(): MouseEvent {
		const copy = new MouseEvent(this.type, this.bubbles, this.cancelable, this.localX, this.localY, this.relatedObject, this.ctrlKey, this.altKey, this.shiftKey, this.buttonDown, this.delta);
		copy.stageX = this.stageX;
		copy.stageY = this.stageY;
		return copy;
	}

	override toString(): string {
		return this.formatToString("MouseEvent", "type", "bubbles", "cancelable", "eventPhase", "localX", "localY", "stageX", "stageY", "relatedObject", "ctrlKey", "altKey", "shiftKey", "buttonDown", "delta");
	}

	/** Flash redraws the screen at once instead of at the next frame; the page already shows each change as it's made. */
	updateAfterEvent(): void {}
}

/** A key pressed or released, with Flash's key codes: see Keyboard in src/as3/builtins.ts. */
export class KeyboardEvent extends Event {
	static readonly KEY_DOWN = "keyDown";
	static readonly KEY_UP = "keyUp";

	charCode: number;
	keyCode: number;
	keyLocation: number;
	ctrlKey: boolean;
	altKey: boolean;
	shiftKey: boolean;

	constructor(type: string, bubbles = true, cancelable = false, charCodeValue = 0, keyCodeValue = 0, keyLocationValue = 0, ctrlKeyValue = false, altKeyValue = false, shiftKeyValue = false) {
		super(type, bubbles, cancelable);
		this.charCode = charCodeValue;
		this.keyCode = keyCodeValue;
		this.keyLocation = keyLocationValue;
		this.ctrlKey = ctrlKeyValue;
		this.altKey = altKeyValue;
		this.shiftKey = shiftKeyValue;
	}

	override clone(): KeyboardEvent {
		return new KeyboardEvent(this.type, this.bubbles, this.cancelable, this.charCode, this.keyCode, this.keyLocation, this.ctrlKey, this.altKey, this.shiftKey);
	}

	override toString(): string {
		return this.formatToString("KeyboardEvent", "type", "bubbles", "cancelable", "eventPhase", "charCode", "keyCode", "keyLocation", "ctrlKey", "altKey", "shiftKey");
	}

	updateAfterEvent(): void {}
}

/** A finger touching the screen. `stageX` and `stageY` work as on MouseEvent. */
export class TouchEvent extends Event {
	static readonly TOUCH_BEGIN = "touchBegin";
	static readonly TOUCH_END = "touchEnd";
	static readonly TOUCH_MOVE = "touchMove";
	static readonly TOUCH_TAP = "touchTap";

	touchPointID: number;
	isPrimaryTouchPoint: boolean;
	localX: number;
	localY: number;
	stageX = NaN;
	stageY = NaN;

	constructor(type: string, bubbles = true, cancelable = false, touchPointID = 0, isPrimaryTouchPoint = false, localX = NaN, localY = NaN) {
		super(type, bubbles, cancelable);
		this.touchPointID = touchPointID;
		this.isPrimaryTouchPoint = isPrimaryTouchPoint;
		this.localX = localX;
		this.localY = localY;
	}

	override clone(): TouchEvent {
		const copy = new TouchEvent(this.type, this.bubbles, this.cancelable, this.touchPointID, this.isPrimaryTouchPoint, this.localX, this.localY);
		copy.stageX = this.stageX;
		copy.stageY = this.stageY;
		return copy;
	}

	override toString(): string {
		return this.formatToString("TouchEvent", "type", "bubbles", "cancelable", "eventPhase", "touchPointID", "isPrimaryTouchPoint", "localX", "localY", "stageX", "stageY");
	}

	updateAfterEvent(): void {}
}

/** A Timer's tick, and its last one. */
export class TimerEvent extends Event {
	static readonly TIMER = "timer";
	static readonly TIMER_COMPLETE = "timerComplete";

	override clone(): TimerEvent {
		return new TimerEvent(this.type, this.bubbles, this.cancelable);
	}

	override toString(): string {
		return this.formatToString("TimerEvent", "type", "bubbles", "cancelable", "eventPhase");
	}

	updateAfterEvent(): void {}
}

interface Listener {
	fn: (event: any) => unknown;
	capture: boolean;
	priority: number;
}

/**
 * flash.events.EventDispatcher. Listeners run in priority order, highest first, then in the order they were added.
 * Adding the same listener twice for a type and phase does nothing, as in Flash. A listener added while an object's
 * listeners are running waits for the next event; one removed then still runs this time.
 * shortcut: useWeakReference is ignored, so a listener keeps its object alive; only memory use would notice, and
 * upstream never passes it. Honour it if game code does.
 */
export class EventDispatcher {
	readonly #listeners = new Map<string, Listener[]>();
	readonly #target: object;

	/** `target` is the object events from this dispatcher name as their target, for a class that wraps one. */
	constructor(target: object | null = null) {
		this.#target = target ?? this;
	}

	addEventListener(type: string, listener: (event: any) => unknown, useCapture = false, priority = 0, useWeakReference = false): void {
		void useWeakReference;
		if (typeof listener !== "function") throw new TypeError("Error #2007: Parameter listener must be non-null.");
		const list = this.#listeners.get(type) ?? [];
		if (list.some((l) => l.fn === listener && l.capture === useCapture)) return;
		const at = list.findIndex((l) => l.priority < priority);
		const entry = { fn: listener, capture: useCapture, priority };
		this.#listeners.set(type, at < 0 ? [...list, entry] : [...list.slice(0, at), entry, ...list.slice(at)]);
	}

	removeEventListener(type: string, listener: (event: any) => unknown, useCapture = false): void {
		const list = this.#listeners.get(type);
		if (!list) return;
		const rest = list.filter((l) => !(l.fn === listener && l.capture === useCapture));
		if (rest.length) this.#listeners.set(type, rest);
		else this.#listeners.delete(type);
	}

	hasEventListener(type: string): boolean {
		return this.#listeners.has(type);
	}

	/** Whether dispatching an event of this type here would run a listener, on this object or on an ancestor. */
	willTrigger(type: string): boolean {
		return this.hasEventListener(type) || this[PROPAGATION_PATH]().some((d) => d.hasEventListener(type));
	}

	/**
	 * Dispatch `event` to this object, through its ancestors first if it has any. Returns false if a listener
	 * cancelled it. An event that was dispatched before is copied first, so `target` changes only on the copy.
	 */
	dispatchEvent(event: Event): boolean {
		if (event.target !== null) event = event.clone();
		event.target = this.#target;
		const path = this[PROPAGATION_PATH]();
		for (const node of path) {
			if (!node.#invoke(event, EventPhase.CAPTURING_PHASE)) return !event.isDefaultPrevented();
		}
		if (this.#invoke(event, EventPhase.AT_TARGET) && event.bubbles) {
			for (let i = path.length - 1; i >= 0; i--) if (!path[i].#invoke(event, EventPhase.BUBBLING_PHASE)) break;
		}
		event.currentTarget = null;
		return !event.isDefaultPrevented();
	}

	/** Run this object's listeners for one phase. False if propagation was stopped. */
	#invoke(event: Event, phase: number): boolean {
		const list = this.#listeners.get(event.type);
		if (list) {
			event.eventPhase = phase;
			event.currentTarget = this.#target;
			for (const l of list) {
				if (l.capture !== (phase === EventPhase.CAPTURING_PHASE)) continue;
				l.fn.call(undefined, event);
				if (event[STOPPED] === 2) break;
			}
		}
		return event[STOPPED] === 0;
	}

	/** Ancestors in the display list, outermost first. Display objects override it. */
	[PROPAGATION_PATH](): EventDispatcher[] {
		return [];
	}
}
