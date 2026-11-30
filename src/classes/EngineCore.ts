/**
 * TypeScript version of classes/EngineCore.as: the text pane and the 15 buttons.
 *
 * The AS3 version writes straight into Flash display objects. This one only
 * keeps state (the current text and what each button does) and lets any view
 * read it with snapshot(). The DOM view and the headless tests both use it.
 */
import { Parser } from "./Parser/Parser.ts";

// Scene callbacks take whatever arguments their button was given.
export type AnyFunction = (...args: any[]) => unknown;

/** Positions 0-4, 5-9 and 10-14 are the three rows of bottom buttons. */
export const BUTTON_COUNT = 15;

/** addButton's "no argument given" marker in AS3. */
const NO_ARG = -9000;

interface ButtonSlot {
	label: string;
	callback: () => unknown;
	toolTipText: string;
	toolTipHeader: string;
}

export interface ButtonView {
	readonly index: number;
	readonly label: string;
	readonly toolTipText: string;
	readonly toolTipHeader: string;
}

export interface Snapshot {
	readonly text: string;
	readonly buttons: readonly (ButtonView | null)[];
}

/** What addButton returns, so scenes can chain `.hint(...)` like the AS3 CoCButton. */
export class CoCButton {
	readonly index: number;

	constructor(index: number) {
		this.index = index;
	}

	hint(toolTipText: string, toolTipHeader: string = ""): CoCButton {
		const slot = EngineCore.slot(this.index);
		if (slot) {
			slot.toolTipText = toolTipText;
			slot.toolTipHeader = toolTipHeader || slot.label;
		}
		return this;
	}
}

export class EngineCore {
	static currentText = "";
	static menuName = "";
	static #buttons: (ButtonSlot | null)[] = new Array(BUTTON_COUNT).fill(null);

	/** Clear the text on screen. */
	static clearOutput(): void {
		EngineCore.currentText = "";
	}

	/** Like outputText, but without the parser, so square brackets show as typed. */
	static rawOutputText(output: string, purgeText: boolean = false): void {
		if (purgeText) EngineCore.clearOutput();
		EngineCore.currentText += output;
	}

	/** Add text to the main pane, replacing [tags] first. */
	static outputText(output: string): void {
		EngineCore.currentText += Parser.recursiveParser(output);
	}

	/** Hide all bottom buttons so addButton can fill them again. */
	static menu(menuName: string = ""): void {
		EngineCore.menuName = menuName;
		EngineCore.#buttons.fill(null);
	}

	/**
	 * Same signature as AS3: the three optional arguments come before the tooltip,
	 * and existing content passes them by position, so the order can't change.
	 */
	static addButton(
		pos: number,
		text: string = "",
		func1: AnyFunction | null = null,
		arg1: unknown = NO_ARG,
		arg2: unknown = NO_ARG,
		arg3: unknown = NO_ARG,
		toolTipText: string = "",
		toolTipHeader: string = "",
	): CoCButton {
		if (func1 == null) {
			EngineCore.#buttons[pos] = null;
			return new CoCButton(pos);
		}
		EngineCore.#buttons[pos] = {
			label: text,
			callback: EngineCore.createCallBackFunction(func1, arg1, arg2, arg3),
			toolTipText,
			toolTipHeader: toolTipHeader || text,
		};
		return new CoCButton(pos);
	}

	/**
	 * AS3 rule, kept exactly: an argument counts as "not given" if it is -9000
	 * or null, and the callback receives only the arguments before the first gap.
	 * The click event is never forwarded, because scene functions such as
	 * ExplorationEngine.done(timePassedMinutes = -1) would receive it as data.
	 */
	static createCallBackFunction(func: AnyFunction, arg: unknown, arg2: unknown = null, arg3: unknown = null): () => unknown {
		const given = (a: unknown): boolean => !(a == NO_ARG || a == null);
		if (!given(arg)) return () => func();
		if (!given(arg2)) return () => func(arg);
		if (!given(arg3)) return () => func(arg, arg2);
		return () => func(arg, arg2, arg3);
	}

	/** Clear the buttons and offer Yes and No. */
	static doYesNo(eventYes: AnyFunction, eventNo: AnyFunction): void {
		EngineCore.menu();
		EngineCore.addButton(0, "Yes", eventYes);
		EngineCore.addButton(1, "No", eventNo);
	}

	/** Clear the buttons and offer Next. */
	static doNext(func: AnyFunction, ...args: unknown[]): void {
		// The AS3 version also refuses to replace a "Game Over" button; there is no game over here.
		const [arg1 = NO_ARG, arg2 = NO_ARG, arg3 = NO_ARG] = args;
		EngineCore.menu();
		EngineCore.addButton(0, "Next", func, arg1, arg2, arg3);
	}

	// ---- Not in the AS3 class: the seam between game logic and whatever draws it. ----

	static slot(index: number): ButtonSlot | null {
		return EngineCore.#buttons[index] ?? null;
	}

	/** Run the button at a position, as a click would. */
	static press(index: number): void {
		const slot = EngineCore.#buttons[index];
		if (!slot) throw new Error(`No button at position ${index}`);
		slot.callback();
	}

	static indexOfButtonWithLabel(label: string): number {
		return EngineCore.#buttons.findIndex((slot) => slot?.label === label);
	}

	static snapshot(): Snapshot {
		return {
			text: EngineCore.currentText,
			buttons: EngineCore.#buttons.map((slot, index) =>
				slot ? { index, label: slot.label, toolTipText: slot.toolTipText, toolTipHeader: slot.toolTipHeader } : null,
			),
		};
	}

	static reset(): void {
		EngineCore.currentText = "";
		EngineCore.menu();
	}
}
