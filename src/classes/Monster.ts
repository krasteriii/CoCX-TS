/**
 * Stand-in for classes/Monster.as. Real monsters extend it and override
 * defeated() (the player won) and won() (the player lost).
 */
import { BaseContent } from "./BaseContent.ts";

export class Monster extends BaseContent {
	short = "monster";

	defeated(_hpVictory: boolean): void {}

	won(_hpVictory: boolean, _pcCameWorms: boolean): void {}

	/**
	 * Monster code calls outputText(text, true) to replace the screen.
	 * AS3 allowed a subclass to add that parameter; in TypeScript it's an
	 * override with the extra parameter made optional.
	 */
	protected override outputText(output: string, purgeText: boolean = false): void {
		if (purgeText) this.clearOutput();
		super.outputText(output);
	}
}
