/**
 * The flash.utils members that src/as3/builtins.ts lacks: Timer and getTimer, written from Flash's documentation.
 */
import { EventDispatcher, TimerEvent } from "./events.ts";

const started = performance.now();

/** Milliseconds since the game started. */
export function getTimer(): number {
	return Math.trunc(performance.now() - started);
}

/**
 * flash.utils.Timer: dispatches TimerEvent.TIMER every `delay` ms once started, and TIMER_COMPLETE after the
 * repeatCount-th tick, when it stops; a repeatCount of 0 runs until stopped. As in Flash, a delay under 16 ms is
 * raised to 16.
 */
export class Timer extends EventDispatcher {
	#delay: number;
	#repeatCount: number;
	#currentCount = 0;
	#handle: ReturnType<typeof setInterval> | null = null;

	constructor(delay: number, repeatCount = 0) {
		super();
		if (!(delay >= 0) || !Number.isFinite(delay)) throw new RangeError("Error #2066: The Timer delay specified is out of range.");
		this.#delay = delay;
		this.#repeatCount = Math.trunc(repeatCount);
	}

	get delay(): number { return this.#delay; }
	set delay(value: number) {
		if (!(value >= 0) || !Number.isFinite(value)) throw new RangeError("Error #2066: The Timer delay specified is out of range.");
		this.#delay = value;
		if (this.running) {
			this.stop();
			this.start();
		}
	}

	get repeatCount(): number { return this.#repeatCount; }
	set repeatCount(value: number) {
		this.#repeatCount = Math.trunc(value);
		if (this.#repeatCount > 0 && this.#currentCount >= this.#repeatCount) this.stop();
	}

	get currentCount(): number { return this.#currentCount; }
	get running(): boolean { return this.#handle !== null; }

	start(): void {
		if (this.#handle) return;
		this.#handle = setInterval(() => this.#tick(), Math.max(16, this.#delay));
	}

	stop(): void {
		if (this.#handle) clearInterval(this.#handle);
		this.#handle = null;
	}

	/** Stops the timer and sets currentCount back to 0. */
	reset(): void {
		this.stop();
		this.#currentCount = 0;
	}

	#tick(): void {
		this.#currentCount++;
		const last = this.#repeatCount > 0 && this.#currentCount >= this.#repeatCount;
		if (last) this.stop();
		this.dispatchEvent(new TimerEvent(TimerEvent.TIMER));
		if (last) this.dispatchEvent(new TimerEvent(TimerEvent.TIMER_COMPLETE));
	}
}
