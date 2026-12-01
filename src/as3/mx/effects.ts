/**
 * Flex's mx.effects.Tween, written from Flex's documentation: SimpleTween animates the UI with it.
 */
import { getTimer } from "../flash/utils.ts";

/** Flex's default easing, a sine curve that starts and ends slowly. */
function defaultEasing(t: number, b: number, c: number, d: number): number {
	return (-c / 2) * (Math.cos((Math.PI * t) / d) - 1) + b;
}

/**
 * Animates a value from startValue to endValue over `duration` ms, starting at once. Every few milliseconds it calls
 * `updateFunction`, or else `listener.onTweenUpdate`, with easingFunction(elapsed, start, change, duration); at the end
 * it calls `endFunction`, or else `listener.onTweenEnd`, with the end value. Start and end values may be arrays of
 * numbers, eased one by one.
 */
export class Tween {
	listener: any;
	/** In milliseconds; Flex's default is 3 s. */
	duration = 3000;
	easingFunction: (t: number, b: number, c: number, d: number) => any = defaultEasing;
	readonly #start: any;
	readonly #end: any;
	readonly #update: Function | null;
	readonly #finish: Function | null;
	readonly #startTime = getTimer();
	#timer: ReturnType<typeof setInterval> | null;

	constructor(listener: any, startValue: any, endValue: any, duration = -1, minFps = -1, updateFunction: Function | null = null, endFunction: Function | null = null) {
		this.listener = listener;
		this.#start = startValue;
		this.#end = endValue;
		if (duration !== -1) this.duration = duration;
		this.#update = updateFunction;
		this.#finish = endFunction;
		// Flex ticks every 10 ms, or as often as minFps asks.
		this.#timer = setInterval(() => this.#tick(), minFps > 0 ? Math.min(10, 1000 / minFps) : 10);
	}

	/** Jumps to the end value and finishes, as if the time were up. */
	endTween(): void {
		if (!this.#timer) return;
		this.stop();
		const done = this.#finish ?? this.listener?.onTweenEnd;
		done?.call(this.#finish ? undefined : this.listener, this.#end);
	}

	/** Stops where it is, without calling the end function. */
	stop(): void {
		if (this.#timer) clearInterval(this.#timer);
		this.#timer = null;
	}

	#tick(): void {
		const elapsed = getTimer() - this.#startTime;
		if (elapsed >= this.duration) {
			this.endTween();
			return;
		}
		const ease = (from: number, to: number): any => this.easingFunction(elapsed, from, to - from, this.duration);
		const value = Array.isArray(this.#start) ? this.#start.map((from: number, i: number) => ease(from, this.#end[i])) : ease(this.#start, this.#end);
		const update = this.#update ?? this.listener?.onTweenUpdate;
		update?.call(this.#update ? undefined : this.listener, value);
	}
}
