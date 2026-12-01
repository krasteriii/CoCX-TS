// The Flash and Flex declarations in converter/platform/ against the hand-written classes in src/as3/ that converted code imports.
import { test } from "node:test";
import assert from "node:assert/strict";
import { stripTypeScriptTypes } from "node:module";
import { Corpus, type ClassInfo } from "../corpus.ts";
import { convertFile } from "../emit.ts";

/** Constructor arguments for the declared classes that need some. */
const ARGS: Record<string, unknown[]> = {
	Event: ["x"], TextEvent: ["x"], ErrorEvent: ["x"], IOErrorEvent: ["x"], MouseEvent: ["x"], KeyboardEvent: ["x"], TouchEvent: ["x"], TimerEvent: ["x"],
	BitmapData: [1, 1], Timer: [1000], Tween: [null, 0, 1],
};

test("every class, member and function converter/platform/ declares exists in the hand-written module converted code imports it from", async () => {
	const corpus = new Corpus([]);
	const missing: string[] = [];
	let declared = 0;
	for (const def of corpus.defs.values()) {
		if (!def.file.platform) continue;
		const module = await import(`../../src/as3/${def.fqn.split(".").slice(0, -1).join("/")}.ts`);
		const value = module[def.name];
		if (value === undefined) {
			missing.push(def.fqn);
			continue;
		}
		if (def.kind !== "class") continue;
		const cls = def as ClassInfo;
		if (cls.decl.interface) continue;
		// Graphics belongs to a Sprite or Shape, which creates it.
		const instance = def.name === "Graphics" ? new (await import("../../src/as3/flash/display.ts")).Sprite().graphics : new value(...(ARGS[def.name] ?? []));
		for (const m of cls.members.values()) {
			declared++;
			if (!(m.name in (m.static ? value : instance))) missing.push(`${def.fqn}.${m.name}`);
		}
		instance.stop?.();
	}
	assert.deepEqual(missing, []);
	assert.ok(declared > 300, `${declared} members`);
});

test("a game class extending a Flash one reaches its inherited members through this, and its listeners keep their instance", async () => {
	const sources: [string, string][] = [["classes/view/Button.as", `package classes.view {
	import flash.display.MovieClip;
	import flash.display.Sprite;
	import flash.events.MouseEvent;
	import flash.text.TextField;

	public class Button extends Sprite {
		public var clicks:int;
		private var label:TextField = new TextField();

		public function Button() {
			graphics.beginFill(0x336699);
			graphics.drawRect(0, 0, 100, 20);
			graphics.endFill();
			label.text = "Click";
			addChild(label);
			addEventListener(MouseEvent.CLICK, onClick);
			buttonMode = true;
		}

		private function onClick(e:MouseEvent):void {
			clicks++;
			if (clicks == 2) removeEventListener(MouseEvent.CLICK, onClick);
		}

		public function get field():TextField { return label; }
		public function typo():void { label.txet = "x"; }
		public function free(clip:MovieClip):void { clip.anything = 1; }
	}
}`]];
	const corpus = new Corpus(sources);
	const button = convertFile(corpus, corpus.files.get("classes/view/Button.as")!);
	const has = (snippet: string) => assert.ok(button.code.includes(snippet), `expected the output to contain:\n  ${snippet}\n--- output ---\n${button.code}`);
	has(`import { type MovieClip, Sprite } from "../../as3/flash/display.ts";`);
	has(`import { MouseEvent } from "../../as3/flash/events.ts";`);
	has(`import { TextField } from "../../as3/flash/text.ts";`);
	has(`export class Button extends Sprite { static { registerClass(Button, "classes.view::Button"); } #bound = bindMethods(this, Button);`);
	has(`constructor() { super();`);
	has(`this.graphics.beginFill(uint(0x336699));`);
	has(`this.addChild(this.label);`);
	has(`this.addEventListener(MouseEvent.CLICK, this.onClick);`);
	// AS3 rejects a member a sealed class doesn't declare, so one missing from converter/platform/ is reported. MovieClip is dynamic.
	assert.deepEqual(button.diagnostics.map((d) => `${d.line}: ${d.message}`), ['27: Unknown member "txet" of TextField']);

	const js = stripTypeScriptTypes(button.code).replaceAll(`"../../as3/`, `"${new URL("../../src/as3/", import.meta.url).href}`);
	const { Button } = await import(`data:text/javascript,${encodeURIComponent(js)}`);
	const b = new Button();
	assert.equal(b.width, 100);
	const { MouseEvent } = await import("../../src/as3/flash/events.ts");
	// A click on the label bubbles to the button, whose listener runs with its instance and removes itself on the second.
	for (let i = 0; i < 3; i++) b.field.dispatchEvent(new MouseEvent(MouseEvent.CLICK));
	assert.equal(b.clicks, 2);
});
