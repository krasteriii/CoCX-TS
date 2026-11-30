/**
 * Headless play: press buttons by label and record what the screen shows.
 *
 * This is the "golden master" idea from the migration plan. In a real port,
 * the AS3 build would run the same button script with the same seed and save
 * its transcript, and the TypeScript build would have to match it line for line.
 */
import { boot } from "../src/boot.ts";
import { EngineCore } from "../src/classes/EngineCore.ts";

export { boot };

export function labels(): string[] {
	return EngineCore.snapshot().buttons.filter((b) => b != null).map((b) => b.label);
}

export function screen(): string {
	return EngineCore.currentText;
}

export function press(label: string): void {
	const index = EngineCore.indexOfButtonWithLabel(label);
	if (index < 0) throw new Error(`No "${label}" button. Buttons showing: ${labels().join(", ") || "none"}`);
	EngineCore.press(index);
}

/** Same layout as CoC.textHistory: the button pressed, then the screen it led to. */
function describeScreen(): string {
	const buttons = EngineCore.snapshot().buttons
		.map((b, i) => (b ? `${i}:${b.label}` : null))
		.filter((b) => b != null)
		.join(" | ");
	return `${screen()}\n{buttons: ${buttons}}\n`;
}

export function record(seed: number, steps: readonly string[]): string {
	boot(seed);
	let transcript = `== start (seed ${seed})\n${describeScreen()}`;
	for (const step of steps) {
		press(step);
		transcript += `\n== [${step}]\n${describeScreen()}`;
	}
	return transcript;
}
