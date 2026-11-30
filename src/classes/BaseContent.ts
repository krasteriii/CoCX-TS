/**
 * TypeScript version of classes/BaseContent.as, the base class every scene extends.
 *
 * Two things differ from AS3, and a converter has to handle both:
 *
 * 1. AS3 scene code calls helpers without `this.` (`outputText(...)`,
 *    `flags[...]`). TypeScript requires `this.`, so the converter adds it,
 *    which means it must know which names are class members.
 * 2. AS3 declares `player`, `flags`, `model` and `explorer` as *static*
 *    getters and still reaches them unqualified. TypeScript can't do that, so
 *    they become instance getters with the same bodies.
 */
import { rand } from "../as3/random.ts";
import type { FlagDict } from "../as3/DefaultDict.ts";
import { CoC, type GameModel } from "./CoC.ts";
import { EngineCore, type AnyFunction, type CoCButton } from "./EngineCore.ts";
import type { Monster } from "./Monster.ts";
import type { Player } from "./Player.ts";
import { SceneLib } from "./Scenes/SceneLib.ts";
import type { Camp } from "./Scenes/Camp.ts";
import type { ExplorationEngine } from "./Scenes/API/ExplorationEngine.ts";

/** The prototype has no images; AS3 showImage() also returns "" when an image is missing. */
const noImages = { showImage: (_name: string): string => "" };

export class BaseContent {
	constructor() {
		bindAllMethods(this);
	}

	protected get player(): Player {
		return CoC.instance.player;
	}

	protected get flags(): FlagDict {
		return CoC.instance.flags;
	}

	protected get model(): GameModel {
		return CoC.instance.model;
	}

	protected get explorer(): ExplorationEngine {
		return SceneLib.explorationEngine;
	}

	protected get camp(): Camp {
		return SceneLib.camp;
	}

	protected get images(): typeof noImages {
		return noImages;
	}

	protected outputText(output: string): void {
		EngineCore.outputText(output);
	}

	protected clearOutput(): void {
		EngineCore.clearOutput();
	}

	protected menu(menuName: string = ""): void {
		EngineCore.menu(menuName);
	}

	protected addButton(
		pos: number,
		text: string = "",
		func1: AnyFunction | null = null,
		arg1: unknown = -9000,
		arg2: unknown = -9000,
		arg3: unknown = -9000,
		toolTipText: string = "",
		toolTipHeader: string = "",
	): CoCButton {
		return EngineCore.addButton(pos, text, func1, arg1, arg2, arg3, toolTipText, toolTipHeader);
	}

	protected doNext(func: AnyFunction, ...args: unknown[]): void {
		EngineCore.doNext(func, ...args);
	}

	protected doYesNo(eventYes: AnyFunction, eventNo: AnyFunction): void {
		EngineCore.doYesNo(eventYes, eventNo);
	}

	/** AS3 inherits rand() from Utils as a static; here it's the seeded generator. */
	protected rand(max: number): number {
		return rand(max);
	}

	/** The prototype has no sprites. */
	protected spriteSelect(_sprite: unknown): void {}

	protected startCombat(monster: Monster, _plotFight: boolean = false): void {
		SceneLib.combat.beginCombat(monster);
	}

	protected cleanupAfterCombat(nextFunc: AnyFunction | null = null): void {
		SceneLib.combat.cleanupAfterCombatImpl(nextFunc);
	}
}

/**
 * Make every method of `instance` remember `instance`, like AS3 method closures.
 *
 * In AS3, `addButton(1, "Enter", enterTheBazaar)` passes a function that stays
 * tied to its object. In JavaScript, `this.enterTheBazaar` passed as a value
 * loses `this`, so the first button click throws
 * "Cannot read properties of undefined (reading 'clearOutput')".
 * The codebase does this about 16,800 times, so it's solved once, here.
 *
 * How it works: walk up the prototype chain from the object's own class,
 * stopping before Object.prototype, and store a bound copy of each method as
 * an own property of the object.
 * - Getters such as `player` and `flags` also live on the prototype. Reading
 *   the property descriptor's `.value`, instead of `instance[name]`, means a
 *   getter is never run while binding.
 * - The walk meets the most-derived class first (Monster.outputText before
 *   BaseContent.outputText). A name that's already bound is skipped, so the
 *   override is the one that sticks.
 */
export function bindAllMethods(instance: object): void {
	const target = instance as Record<string, unknown>;
	for (let proto = Object.getPrototypeOf(instance); proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
		for (const name of Object.getOwnPropertyNames(proto)) {
			if (name === "constructor" || Object.hasOwn(target, name)) continue;
			const value = Object.getOwnPropertyDescriptor(proto, name)?.value;
			if (typeof value === "function") target[name] = value.bind(instance);
		}
	}
}
