// The browser path from a click to scene code: DomView's listener, then EngineCore.press, then the callback.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EngineCore } from "../src/classes/EngineCore.ts";
import { DomView } from "../src/ui/DomView.ts";

type Listener = (event: unknown) => void;

/** Build a DomView on just enough of a document for its constructor, and return each button's click listener. */
function clickListeners(): Listener[] {
	const clicks: Listener[] = [];
	const element = () => ({
		append() {},
		addEventListener(type: string, listener: Listener) {
			if (type === "click") clicks.push(listener);
		},
	});
	const doc = { getElementById: element, createElement: element } as unknown as Document;
	new DomView(doc, (index) => EngineCore.press(index)); // as in src/main.ts
	return clicks;
}

test("a click runs the callback with its button's arguments only, never the event", () => {
	// Like CoCButton.click in AS3, which calls _callback() bare. A rest parameter sees anything
	// passed, as Utils.curry does, and appearance(debug = false) would read an event as debug.
	const calls: unknown[][] = [];
	const scene = (...args: unknown[]) => void calls.push(args);
	const clicks = clickListeners();
	EngineCore.menu();
	EngineCore.addButton(0, "Leave", scene);
	EngineCore.addButton(1, "Clit", scene, -1);

	const event = { type: "click" };
	clicks[0]!(event);
	clicks[1]!(event);
	assert.deepEqual(calls, [[], [-1]]);
});
