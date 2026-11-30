/**
 * Draws EngineCore's state as HTML: the text pane and the 15-button grid.
 * This replaces coc/view (MainView, CoCButton) and the bit101 components.
 */
import { BUTTON_COUNT, type Snapshot } from "../classes/EngineCore.ts";

/**
 * Flash's htmlText is close to HTML already, so tags such as <b> and <i>
 * pass through. The difference is line breaks: Flash honours "\n" and "\r",
 * HTML doesn't.
 *
 * Note for a real port: tag values typed by the player, like [name], should be
 * escaped before they reach innerHTML. The prototype's name is fixed.
 */
export function flashHtmlToDom(text: string): string {
	return text.replace(/\r\n?|\n/g, "<br>");
}

export class DomView {
	#text: HTMLElement;
	#hint: HTMLElement;
	#buttons: HTMLButtonElement[] = [];
	#snapshot: Snapshot | null = null;

	constructor(doc: Document, onPress: (index: number) => void) {
		this.#text = doc.getElementById("text")!;
		this.#hint = doc.getElementById("hint")!;
		const grid = doc.getElementById("buttons")!;
		for (let i = 0; i < BUTTON_COUNT; i++) {
			const button = doc.createElement("button");
			button.type = "button";
			// Call with the position only; the click event must not reach scene code.
			button.addEventListener("click", () => onPress(i));
			button.addEventListener("mouseenter", () => this.#showHint(i));
			button.addEventListener("focus", () => this.#showHint(i));
			button.addEventListener("mouseleave", () => this.#hideHint());
			button.addEventListener("blur", () => this.#hideHint());
			grid.append(button);
			this.#buttons.push(button);
		}
	}

	render(snapshot: Snapshot): void {
		this.#snapshot = snapshot;
		this.#text.innerHTML = flashHtmlToDom(snapshot.text);
		this.#text.scrollTop = 0;
		snapshot.buttons.forEach((slot, i) => {
			const button = this.#buttons[i]!;
			button.textContent = slot?.label ?? "";
			button.disabled = slot == null;
			button.classList.toggle("empty", slot == null);
		});
		this.#hideHint();
	}

	#showHint(index: number): void {
		const slot = this.#snapshot?.buttons[index];
		if (!slot?.toolTipText) return;
		this.#hint.innerHTML = `<b>${slot.toolTipHeader}</b><br>${slot.toolTipText}`;
		this.#hint.hidden = false;
	}

	#hideHint(): void {
		this.#hint.hidden = true;
	}
}
