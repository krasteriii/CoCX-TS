/**
 * Placeholders for every scene class the Bazaar menu links to. Each keeps the
 * method names Bazaar.ts calls, so the ported code above reads like the AS3.
 * Methods that only add a line of description do nothing; methods that open a
 * scene show one "not part of this prototype" screen and go back.
 *
 * JinxFollower really lives in classes/Scenes/NPCs; it's here to keep the
 * placeholders together.
 */
import { BaseContent } from "../../../BaseContent.ts";
import type { AnyFunction } from "../../../EngineCore.ts";
import { SceneLib } from "../../SceneLib.ts";

export class NotPorted extends BaseContent {
	readonly what: string;

	constructor(what: string) {
		super();
		this.what = what;
	}

	show(): void {
		this.clearOutput();
		this.outputText(`<i>${this.what} isn't part of this prototype.</i>`);
		this.doNext(SceneLib.bazaar.enterTheBazaarAndMenu, false);
	}
}

export class Roxanne extends NotPorted {
	constructor() {
		super("Roxanne");
	}

	RoxanneAppearance(): void {}

	RoxanneChooseApproachOrRepeat(): void {
		this.show();
	}

	Roxanne1stApproach(): void {
		this.show();
	}
}

export class Benoit extends NotPorted {
	constructor() {
		super("Benoit's stall");
	}

	setBenoitShop(): void {}
}

export class FapArena extends NotPorted {
	constructor() {
		super("The tent");
	}

	fapAppearance(): void {}

	fapArenaGOOOO(): void {
		this.show();
	}
}

export class BlackCock extends NotPorted {
	constructor() {
		super("The food tent");
	}

	blackCockDescription(): void {}

	enterTheBlackCock(): void {
		this.show();
	}
}

export class Cinnabar extends NotPorted {
	constructor() {
		super("Cinnabar");
	}

	/** AS3 returns the function to run, and Bazaar hands it straight to a button. */
	cinnabarAppearance(_output: boolean = true): AnyFunction {
		return this.show;
	}
}

export class Lilium extends NotPorted {
	constructor() {
		super("Lilium");
	}

	/** AS3 returns null when Lilium isn't around; the placeholder is always around. */
	LiliumText(_output: boolean = false): AnyFunction | null {
		return this.show;
	}
}

export class JinxFollower extends NotPorted {
	constructor() {
		super("Jinx");
	}

	bazaarEncounters(): void {
		this.show();
	}
}
