// The hand-written Flash classes in src/as3/flash/ and src/as3/mx/, headless. What they draw in a page is checked by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ArgumentError, bindMethods, ByteArray, URLRequest } from "../src/as3/builtins.ts";
import { embed, loadEmbeddedFiles } from "../src/as3/embed.ts";
import { Bitmap, BitmapData, CLIP, CSS_FILTER, DisplayObjectContainer, MovieClip, POINTER, Shape, Sprite, Stage } from "../src/as3/flash/display.ts";
import { Event, EventDispatcher, EventPhase, IOErrorEvent, MouseEvent, TimerEvent } from "../src/as3/flash/events.ts";
import { File, FileMode, FileStream } from "../src/as3/flash/filesystem.ts";
import { DropShadowFilter } from "../src/as3/flash/filters.ts";
import { Matrix, Point, Rectangle } from "../src/as3/flash/geom.ts";
import { FileReference, URLLoader, URLLoaderDataFormat } from "../src/as3/flash/net.ts";
import { Font, TextField, TextFieldAutoSize, TextFormat } from "../src/as3/flash/text.ts";
import { Timer } from "../src/as3/flash/utils.ts";
import { Tween } from "../src/as3/mx/effects.ts";
import { Elastic, Exponential } from "../src/as3/mx/effects/easing.ts";

test("the display list dispatches ADDED and ADDED_TO_STAGE, REMOVED and REMOVED_FROM_STAGE as Flash does", () => {
	const stage = new Stage(800, 600);
	const panel = new Sprite();
	const label = new TextField();
	panel.addChild(label);
	const log: string[] = [];
	for (const d of [panel, label]) {
		for (const type of [Event.ADDED, Event.ADDED_TO_STAGE, Event.REMOVED, Event.REMOVED_FROM_STAGE]) {
			d.addEventListener(type, (e: Event) => log.push(`${d === panel ? "panel" : "label"} ${e.type} ${e.target === d ? "self" : "child"}`));
		}
	}
	stage.addChild(panel);
	assert.deepEqual(log, ["panel added self", "panel addedToStage self", "label addedToStage self"], "the container hears before its children");
	assert.equal(label.stage, stage);
	assert.equal(panel.parent, stage);
	log.length = 0;
	stage.removeChild(panel);
	assert.deepEqual(log, ["panel removed self", "panel removedFromStage self", "label removedFromStage self"]);
	assert.equal(label.stage, null);
	assert.equal(panel.parent, null);

	const other = new Sprite();
	other.addChild(label);
	assert.equal(panel.numChildren, 0, "adding a child elsewhere takes it from its old parent");
	assert.equal(label.parent, other);
	assert.throws(() => other.addChild(other), { name: "ArgumentError", message: /#2024/ });
	panel.addChild(other);
	assert.throws(() => other.addChild(panel), ArgumentError, "a container can't go inside its own child");
	assert.throws(() => panel.removeChild(label), { message: /#2025/ });
	assert.throws(() => panel.getChildAt(5), RangeError);
	assert.ok(panel.contains(label) && !other.contains(panel));
});

test("children keep their order, and addChild moves one already there to the top", () => {
	const box = new Sprite();
	const [a, b, c] = [new Shape(), new Shape(), new Shape()];
	a.name = "a";
	box.addChild(a);
	box.addChild(b);
	box.addChildAt(c, 0);
	assert.deepEqual([0, 1, 2].map((i) => box.getChildAt(i)), [c, a, b]);
	box.addChild(c);
	assert.deepEqual([0, 1, 2].map((i) => box.getChildAt(i)), [a, b, c]);
	assert.equal(box.getChildIndex(b), 1);
	assert.equal(box.getChildByName("a"), a);
	box.removeChildren();
	assert.equal(box.numChildren, 0);
});

test("events pass the target's ancestors in the capture phase, reach it, then bubble back up", () => {
	const root = new Sprite();
	const middle = new Sprite();
	const leaf = new Sprite();
	root.addChild(middle);
	middle.addChild(leaf);
	const log: string[] = [];
	const name = (d: unknown) => (d === root ? "root" : d === middle ? "middle" : "leaf");
	for (const d of [root, middle, leaf]) {
		d.addEventListener(MouseEvent.CLICK, (e: MouseEvent) => log.push(`capture ${name(e.currentTarget)} ${e.eventPhase}`), true);
		d.addEventListener(MouseEvent.CLICK, (e: MouseEvent) => log.push(`${name(e.currentTarget)} ${e.eventPhase} target=${name(e.target)}`));
	}
	leaf.dispatchEvent(new MouseEvent(MouseEvent.CLICK));
	assert.deepEqual(log, [
		`capture root ${EventPhase.CAPTURING_PHASE}`, `capture middle ${EventPhase.CAPTURING_PHASE}`,
		`leaf ${EventPhase.AT_TARGET} target=leaf`, `middle ${EventPhase.BUBBLING_PHASE} target=leaf`, `root ${EventPhase.BUBBLING_PHASE} target=leaf`,
	]);

	log.length = 0;
	middle.addEventListener(MouseEvent.CLICK, (e: MouseEvent) => e.stopPropagation(), false, 10);
	leaf.dispatchEvent(new MouseEvent(MouseEvent.CLICK));
	assert.ok(log.includes(`middle ${EventPhase.BUBBLING_PHASE} target=leaf`), "stopPropagation lets the object's other listeners run");
	assert.ok(!log.some((l) => l.startsWith("root 3")), "but not its ancestors'");
	assert.equal(leaf.dispatchEvent(new Event(Event.CHANGE)), true);
});

test("listeners run by priority, a listener added twice runs once, and one removed during dispatch still runs", () => {
	const d = new EventDispatcher();
	const log: string[] = [];
	const late = () => log.push("late");
	const once = () => log.push("once");
	d.addEventListener("x", late, false, -1);
	d.addEventListener("x", once);
	d.addEventListener("x", once);
	d.addEventListener("x", () => {
		log.push("first");
		d.removeEventListener("x", late);
	}, false, 5);
	d.addEventListener("x", (e: Event) => e.stopImmediatePropagation(), false, -2);
	d.addEventListener("x", () => log.push("never"), false, -3);
	d.dispatchEvent(new Event("x"));
	assert.deepEqual(log, ["first", "once", "late"]);
	assert.ok(d.hasEventListener("x") && !d.hasEventListener("y"));

	const sent = new Event("y");
	let received: Event | null = null;
	d.addEventListener("y", (e: Event) => (received = e));
	d.dispatchEvent(sent);
	d.dispatchEvent(sent);
	assert.notEqual(received, sent, "an event that was dispatched before is copied, as in Flash");
	assert.equal(received!.type, "y");
});

test("positions, sizes and bounds come from what's drawn and the transforms above it", () => {
	const stage = new Stage(800, 600);
	const panel = new Sprite();
	stage.addChild(panel);
	panel.x = 100.123;
	panel.y = 50;
	assert.equal(panel.x, 100.1, "Flash keeps positions in twips");
	panel.graphics.beginFill(0xff0000);
	panel.graphics.drawRect(0, 0, 200, 100);
	panel.graphics.endFill();
	const icon = new Shape();
	icon.graphics.lineStyle(2, 0);
	icon.graphics.drawCircle(10, 10, 10);
	icon.x = 190;
	panel.addChild(icon);
	assert.deepEqual(panel.getBounds(panel), new Rectangle(0, -1, 211, 101), "the circle's stroke reaches past the fill");
	assert.equal(panel.width, 211);
	panel.width = 422;
	assert.equal(panel.scaleX, 2, "setting width scales");
	const round = (r: { x: number; y: number }) => ({ ...r, x: Math.round(r.x * 1000) / 1000, y: Math.round(r.y * 1000) / 1000 });
	assert.deepEqual(round(icon.localToGlobal(new Point(10, 10))), { x: 500.1, y: 60 });
	assert.deepEqual(round(icon.globalToLocal(new Point(500.1, 60))), { x: 10, y: 10 });
	assert.deepEqual(round(icon.getBounds(stage)), { x: 478.1, y: 49, width: 44, height: 22 });

	const bmp = new Bitmap(new BitmapData(30, 20));
	bmp.scaleY = 0.5;
	assert.deepEqual([bmp.width, bmp.height], [30, 10]);
	assert.deepEqual(new MovieClip().getBounds(null), new Rectangle());
});

test("a mask clips to what it's drawn, as it's redrawn and as either object moves", () => {
	// bit101's Panel sets its content's mask before drawing it, then redraws it when the panel resizes.
	const panel = new Sprite();
	const mask = new Sprite();
	const content = new Sprite();
	panel.addChild(mask);
	panel.addChild(content);
	content.mask = mask;
	assert.deepEqual(content[CLIP], new Rectangle(), "a mask with nothing drawn shows nothing");
	const draw = (height: number) => {
		mask.graphics.clear();
		mask.graphics.beginFill(0xff0000);
		mask.graphics.drawRect(0, 0, 200, height);
		mask.graphics.endFill();
	};
	draw(100);
	assert.deepEqual(content[CLIP], new Rectangle(0, 0, 200, 100), "the clip follows the mask's drawing");
	draw(300);
	assert.deepEqual(content[CLIP], new Rectangle(0, 0, 200, 300));
	// ScrollPane scrolls by moving its content, which moves the clip the other way in the content's coordinates.
	content.y = -40;
	assert.deepEqual(content[CLIP], new Rectangle(0, 40, 200, 300));
	mask.x = 10;
	assert.deepEqual(content[CLIP], new Rectangle(10, 40, 200, 300));
	content.mask = null;
	assert.equal(content[CLIP], null);
});

test("Stage.createRoot puts the main class on the stage before its constructor runs, as Flash does", () => {
	const stage = new Stage(1000, 800);
	let seen: Stage | null = null;
	class Main extends MovieClip {
		constructor() {
			super();
			seen = this.stage;
		}
	}
	const main = stage.createRoot(Main);
	assert.equal(seen, stage);
	assert.equal(main.parent, stage);
	assert.deepEqual([stage.stageWidth, stage.stageHeight], [1000, 800]);
	(main as any).anything = 1;
	assert.equal((main as any).anything, 1, "a MovieClip takes any property");
});

test("addFrameScript's frame 0 script runs once the code creating the clip has finished, as Flash runs a one-frame clip's", async () => {
	const ran: string[] = [];
	// As CoC's constructor sets run(), which starts the game.
	class Main extends MovieClip {
		constructor() {
			super();
			this.addFrameScript(0, () => ran.push("run"), 1, () => ran.push("frame 1"));
			ran.push("constructed");
		}
	}
	new Main();
	const removed = new MovieClip();
	removed.addFrameScript(0, () => ran.push("removed"));
	removed.addFrameScript(0, null);
	ran.push("created");
	await Promise.resolve();
	assert.deepEqual(ran, ["constructed", "created", "run"]);
	const late = new MovieClip();
	await Promise.resolve();
	late.addFrameScript(0, () => ran.push("late"));
	await new Promise((resolve) => setTimeout(resolve, 10));
	assert.deepEqual(ran, ["constructed", "created", "run"], "the clip doesn't enter its frame again");
});

test("a dragged sprite follows the pointer inside its bounds, and dropTarget is what's under the pointer", () => {
	const stage = new Stage(800, 600);
	const target = new Sprite();
	target.graphics.beginFill(0);
	target.graphics.drawRect(300, 0, 100, 100);
	stage.addChild(target);
	const drag = new Sprite();
	drag.graphics.beginFill(0);
	drag.graphics.drawRect(0, 0, 20, 20);
	stage.addChild(drag);
	stage[POINTER](new Point(5, 5));
	drag.startDrag(false, new Rectangle(0, 0, 400, 50));
	stage[POINTER](new Point(355, 205));
	assert.deepEqual([drag.x, drag.y], [350, 50], "kept inside the bounds");
	drag.stopDrag();
	stage[POINTER](new Point(5, 5));
	assert.equal(drag.x, 350, "it stops following");
	assert.equal(drag.dropTarget, null, "nothing was under the pointer at (355, 205)");
	drag.startDrag(true);
	stage[POINTER](new Point(350, 40));
	drag.stopDrag();
	assert.equal(drag.dropTarget, target);
	assert.equal(stage.mouseX, 350);
});

test("a TextField keeps its text as formatted runs, reading Flash's HTML", () => {
	const tf = new TextField();
	tf.text = "one\ntwo";
	assert.equal(tf.text, "one\rtwo", "Flash keeps line breaks as \\r");
	tf.htmlText = `<b>Bold</b> &amp; <font color="#FF0000" size="20" face="Arial">red</font><br><p align="center">x</p>&lt;y&gt;`;
	assert.equal(tf.text, "Bold & red\rx\r<y>");
	assert.equal(tf.htmlText, `<b>Bold</b> &amp; <font color="#FF0000" size="20" face="Arial">red</font><br><p align="center">x</p>&lt;y&gt;`, "what was set comes back");
	tf.htmlText += "<i>more</i>";
	assert.equal(tf.text, "Bold & red\rx\r<y>more");

	// MainView.setOutputText finds an unclosed tag this way: the format still open at the end becomes the default.
	tf.htmlText = "plain <b>bold";
	assert.equal(tf.defaultTextFormat.bold, true);
	tf.defaultTextFormat = new TextFormat(null, null, null, false);
	tf.htmlText = "plain <b>bold</b>";
	assert.equal(tf.defaultTextFormat.bold, false);

	tf.text = "Strength";
	tf.setTextFormat(new TextFormat(null, null, 0x00ff00), 0, 3);
	assert.equal(tf.htmlText, `<FONT FACE="Times New Roman" SIZE="12" COLOR="#00FF00">Str</FONT><FONT FACE="Times New Roman" SIZE="12" COLOR="#000000">ength</FONT>`);
	const copy = new TextField();
	copy.htmlText = tf.htmlText;
	copy.setTextFormat(new TextFormat());
	assert.equal(copy.htmlText, tf.htmlText, "Flash's HTML reads back as the same runs");
	tf.textColor = 0x123456;
	assert.equal(tf.textColor, 0x123456);
	assert.equal(new TextFormat().bold, null, "a new TextFormat sets nothing");
});

test("an <li> is a bulleted paragraph, its bullet drawn but not part of the text", () => {
	const tf = new TextField();
	// PerkMenu lists a perk's requirements this way.
	tf.htmlText = "Desc<ul><li>Requires level 6</li></ul>next";
	assert.equal(tf.text, "Desc\rRequires level 6\rnext");
	assert.equal(tf.defaultTextFormat.bullet, false, "a closed <li> leaves the default as it was");
	tf.htmlText = "<li>open";
	assert.equal(tf.defaultTextFormat.bullet, true, "an unclosed one stays open, as an unclosed <b> does");
});

test("autoSize fits a TextField to its text, keeping the side it names in place", () => {
	const tf = new TextField();
	tf.x = 100;
	tf.width = 50;
	tf.autoSize = TextFieldAutoSize.RIGHT;
	tf.text = "0123456789";
	// Headless, a character is estimated at half the font size: 10 * 6 = 60 pixels, with a 2-pixel gutter each side.
	assert.equal(tf.width, 64);
	assert.equal(tf.x, 86, "the right edge stays where it was");
	tf.autoSize = TextFieldAutoSize.CENTER;
	tf.text = "01234567890123456789";
	assert.equal(tf.width, 124);
	assert.equal(tf.x, 56);
	assert.equal(tf.height, 14 + 4);
});

test("scrollV runs from 1 to maxScrollV, the line that puts the last one at the bottom, and dispatches SCROLL", () => {
	const tf = new TextField();
	tf.height = 4 + 14 * 3;
	tf.text = Array.from({ length: 10 }, (_, i) => `line ${i}`).join("\n");
	assert.equal(tf.numLines, 10);
	assert.equal(tf.maxScrollV, 8, "three lines show at once");
	let scrolled = 0;
	tf.addEventListener(Event.SCROLL, () => scrolled++);
	tf.scrollV = 50;
	assert.equal(tf.scrollV, 8);
	tf.dispatchEvent(new MouseEvent(MouseEvent.MOUSE_WHEEL, true, false, 0, 0, null, false, false, false, false, 3));
	assert.equal(tf.scrollV, 5, "the wheel scrolls it, up by 3 lines a notch");
	assert.equal(scrolled, 2);
	tf.wordWrap = true;
	tf.width = 4 + 30;
	tf.text = "0123456789";
	assert.equal(tf.numLines, 2, "wrapped, 10 characters of about 6 pixels take two 30-pixel lines");
});

test("border and background exist, so UIUtils.setProperties sets them, and any value counts by its truth", () => {
	const tf = new TextField();
	assert.ok("border" in tf && "background" in tf, "setProperties skips a key the field doesn't have");
	assert.equal(tf.border, false);
	(tf as any).background = 0xffffff;
	(tf as any).border = "true";
	assert.equal(tf.background, true, "MainView's name box sets a colour, as AS3 coerces to true");
	assert.equal(tf.border, true);
	tf.background = false;
	assert.equal(tf.background, false);
});

test("borderColor and backgroundColor are RGB, black and white by default, and kept while the border and fill are off", () => {
	const tf = new TextField();
	assert.deepEqual([tf.borderColor, tf.backgroundColor], [0x000000, 0xffffff]);
	tf.borderColor = 0xa37c17;
	tf.backgroundColor = 0xff222222;
	assert.deepEqual([tf.border, tf.background], [false, false]);
	assert.deepEqual([tf.borderColor, tf.backgroundColor], [0xa37c17, 0x222222], "an alpha byte is dropped");
});

test("BitmapData keeps ARGB pixels, and copies, fills and draws as Flash does", () => {
	const opaque = new BitmapData(4, 4, false, 0x80ff0000);
	assert.equal(opaque.getPixel32(0, 0), 0xffff0000, "an opaque bitmap's alpha is always 0xFF");
	assert.equal(opaque.getPixel32(9, 9), 0, "outside the bitmap");
	const bd = new BitmapData(4, 4, true, 0);
	bd.setPixel32(1, 1, 0x80112233);
	assert.equal(bd.getPixel32(1, 1), 0x80112233);
	bd.fillRect(new Rectangle(2, 0, 10, 2), 0xff00ff00);
	assert.equal(bd.getPixel32(3, 1), 0xff00ff00);
	assert.equal(bd.getPixel32(1, 0), 0);

	// UIUtils.subsprite copies part of a sheet; CompositeImage copies layers over each other with mergeAlpha.
	const out = new BitmapData(2, 2, true, 0xff0000ff);
	out.copyPixels(bd, new Rectangle(1, 1, 2, 2), new Point(0, 0));
	assert.equal(out.getPixel32(0, 0), 0x80112233, "without mergeAlpha the pixels replace what's there");
	const merged = new BitmapData(2, 2, true, 0xff0000ff);
	merged.copyPixels(bd, new Rectangle(1, 1, 1, 1), new Point(0, 0), null, null, true);
	assert.equal(merged.getPixel32(0, 0), 0xff091199, "with mergeAlpha a half-transparent pixel blends over");

	// CompositeLayer draws its source into a fresh bitmap.
	const src = new BitmapData(2, 1, true, 0);
	src.setPixel32(0, 0, 0xffaa0000);
	src.setPixel32(1, 0, 0xff00aa00);
	const dst = new BitmapData(4, 2, true, 0);
	const m = new Matrix();
	m.scale(2, 2);
	dst.draw(src, m);
	assert.deepEqual([0, 1, 2, 3].map((x) => dst.getPixel32(x, 1)), [0xffaa0000, 0xffaa0000, 0xff00aa00, 0xff00aa00]);
	const sprite = new Sprite();
	sprite.graphics.beginFill(0x0000ff);
	sprite.graphics.drawRect(0, 0, 1, 1);
	const bitmap = new Bitmap(src);
	bitmap.x = 2;
	sprite.addChild(bitmap);
	const canvas = new BitmapData(4, 1, true, 0);
	canvas.draw(sprite);
	assert.deepEqual([0, 1, 2, 3].map((x) => canvas.getPixel32(x, 0)), [0xff0000ff, 0, 0xffaa0000, 0xff00aa00]);
	assert.throws(() => new BitmapData(0, 5), { message: /#2015/ });
});

test("a Timer ticks every delay and completes after repeatCount ticks", (t) => {
	t.mock.timers.enable({ apis: ["setInterval"] });
	const timer = new Timer(100, 3);
	const log: string[] = [];
	timer.addEventListener(TimerEvent.TIMER, () => log.push(`tick ${timer.currentCount}`));
	timer.addEventListener(TimerEvent.TIMER_COMPLETE, () => log.push("done"));
	timer.start();
	assert.ok(timer.running);
	t.mock.timers.tick(250);
	assert.deepEqual(log, ["tick 1", "tick 2"]);
	t.mock.timers.tick(500);
	assert.deepEqual(log, ["tick 1", "tick 2", "tick 3", "done"]);
	assert.ok(!timer.running);
	timer.reset();
	assert.equal(timer.currentCount, 0);
});

test("ENTER_FRAME reaches every display object listening for it, on the stage or not", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const offStage = new Sprite();
	let frames = 0;
	const onFrame = () => frames++;
	offStage.addEventListener(Event.ENTER_FRAME, onFrame);
	t.mock.timers.tick(1000 / 24);
	t.mock.timers.tick(1000 / 24);
	assert.equal(frames, 2);
	offStage.removeEventListener(Event.ENTER_FRAME, onFrame);
	t.mock.timers.tick(1000);
	assert.equal(frames, 2);
});

test("Flex's Tween eases from start to end and calls its listener, and the easing curves meet their ends", (t) => {
	t.mock.timers.enable({ apis: ["setInterval"] });
	const seen: unknown[] = [];
	const listener = { onTweenUpdate: (v: unknown) => seen.push(v), onTweenEnd: (v: unknown) => seen.push(`end ${v}`) };
	const tween = new Tween(listener, 0, 10, 1000);
	tween.easingFunction = (_time: number, start: number, change: number) => start + change / 2;
	t.mock.timers.tick(10);
	assert.deepEqual(seen, [5]);
	tween.endTween();
	assert.deepEqual(seen, [5, "end 10"]);
	t.mock.timers.tick(100);
	assert.deepEqual(seen, [5, "end 10"], "an ended tween stops");

	for (const ease of [Exponential.easeIn, Exponential.easeOut, Exponential.easeInOut, Elastic.easeOut]) {
		assert.equal(ease(0, 10, 5, 100), 10);
		assert.equal(ease(100, 10, 5, 100), 15);
	}
	assert.ok(Exponential.easeIn(50, 0, 1, 100) < 0.05 && Exponential.easeOut(50, 0, 1, 100) > 0.95);
	assert.equal(Exponential.easeInOut(50, 0, 1, 100), 0.5);
	assert.ok(Elastic.easeOut(20, 0, 1, 100) > 1, "the elastic curve overshoots");
});

test("AIR's File and FileStream keep files headless, as the AIR build's saves need", async () => {
	const dir = File.documentsDirectory.resolvePath("CoC/saves");
	dir.createDirectory();
	const save = dir.resolvePath("slot1.coc");
	const bytes = new ByteArray();
	bytes.writeObject({ short: "Jay" });
	const out = new FileStream();
	out.open(save, FileMode.WRITE);
	out.writeBytes(bytes);
	out.close();
	assert.deepEqual(dir.getDirectoryListing().map((f) => f.url), ["file:///Documents/CoC/saves/slot1.coc"]);
	// Saves.getGameObjectFromFile.
	const read = new ByteArray();
	const stream = new FileStream();
	stream.open(save, FileMode.READ);
	stream.readBytes(read);
	stream.close();
	assert.deepEqual(read.readObject(), { short: "Jay" });
	assert.throws(() => new FileStream().open(dir.resolvePath("none.coc"), FileMode.READ), /#3003/);

	const loaded = await new Promise<Event>((resolve) => {
		save.addEventListener(Event.COMPLETE, resolve);
		save.load();
	});
	assert.equal(loaded.target, save);
	assert.deepEqual(save.data!.readObject(), { short: "Jay" });
	assert.equal(save.name, "slot1.coc");
});

test("URLLoader reports a file it can't fetch as IO_ERROR", async () => {
	const loader = new URLLoader();
	const error = await new Promise<IOErrorEvent>((resolve) => {
		loader.addEventListener(IOErrorEvent.IO_ERROR, resolve);
		loader.load(new URLRequest("no-such-scheme:file.txt"));
	});
	assert.equal(error.errorID, 2032);
});

test("Saves' Load File: a URLLoader asking for the picked file's name, once FileReference has loaded it, gets that file", async () => {
	// What the player picks in the browser's file dialog: a save the Flash game wrote.
	const input = Object.assign(new EventTarget(), {
		files: [new globalThis.File([readFileSync(new URL("saves/Jay.coc", import.meta.url))], "Jay.coc")],
		click() { input.dispatchEvent(new globalThis.Event("change")); },
	});
	(globalThis as any).document = { createElement: () => input };
	try {
		// Saves.onLoadFromFileClick, onFileSelected and onFileLoaded, in the STANDALONE build.
		const file = new FileReference();
		await new Promise((resolve) => {
			file.addEventListener(Event.SELECT, resolve);
			file.browse();
		});
		await new Promise((resolve) => {
			file.addEventListener(Event.COMPLETE, resolve);
			file.load();
		});
		const loader = new URLLoader();
		loader.dataFormat = URLLoaderDataFormat.BINARY;
		await new Promise((resolve, reject) => {
			loader.addEventListener(Event.COMPLETE, resolve);
			loader.addEventListener(IOErrorEvent.IO_ERROR, reject);
			loader.load(new URLRequest(file.name));
		});
		assert.equal(loader.data.readObject().data.short, "Jay");

		const again = new URLLoader();
		const error = await new Promise<IOErrorEvent>((resolve) => {
			again.addEventListener(IOErrorEvent.IO_ERROR, resolve);
			again.load(new URLRequest("Jay.coc"));
		});
		assert.equal(error.errorID, 2032, "only the first request gets the picked file; the next goes to the server");
	}
	finally {
		delete (globalThis as any).document;
	}
});

test("Saves' Save to File asks where to save, as Flash's dialog did: with showSaveFilePicker where the browser has it, with prompt() where it doesn't", async (t) => {
	// Saves.saveGameObject's STANDALONE code writes the save and calls save(bytes, null).
	const bytes = new ByteArray();
	bytes.writeObject({ data: { short: "Jay" } });
	const downloads: string[] = [];
	(globalThis as any).document = { createElement: () => ({ click() { downloads.push((this as any).download); } }) };
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const asked: (string | undefined)[] = [];
	const written: Blob[] = [];
	let closed = 0;
	let refusal: DOMException | null = null;
	(globalThis as any).showSaveFilePicker = async (options: { suggestedName?: string }) => {
		asked.push(options.suggestedName);
		if (refusal) throw refusal;
		return { createWritable: async () => ({ write: async (b: Blob) => { written.push(b); }, close: async () => { closed++; } }) };
	};
	const settled = () => new Promise((resolve) => setImmediate(resolve));
	try {
		new FileReference().save(bytes, null);
		await settled();
		assert.deepEqual(asked, ["Jay.coc"], "named after the character, with .coc, as the AIR build names it");
		assert.equal(bytes.position, bytes.length, "reading the name leaves the ByteArray where it was");
		const copy = new ByteArray();
		for (const b of new Uint8Array(await written[0].arrayBuffer())) copy.writeByte(b);
		copy.position = 0;
		assert.equal(copy.readObject().data.short, "Jay");
		assert.equal(closed, 1, "closing the file is what writes it");

		// GamedataExporter's export, which names its file.
		new FileReference().save("let ExportedGamedata={}", "gamedata.js");
		await settled();
		assert.equal(asked[1], "gamedata.js");
		assert.equal(await written[1].text(), "let ExportedGamedata={}");
		assert.deepEqual(downloads, []);

		refusal = new DOMException("The user aborted a request.", "AbortError");
		new FileReference().save(bytes, null);
		await settled();
		assert.deepEqual(downloads, [], "closing the dialog saves nothing");

		refusal = new DOMException("Must be handling a user gesture to show a file picker.", "SecurityError");
		new FileReference().save(bytes, null);
		await settled();
		assert.deepEqual(downloads, ["Jay.coc"], "a dialog that can't open downloads the file, under the character's name");

		// Firefox and Safari, which have no picker, ask for the name with prompt().
		delete (globalThis as any).showSaveFilePicker;
		let typed: string | null = null;
		(globalThis as any).prompt = () => typed;
		new FileReference().save(bytes, null);
		assert.deepEqual(downloads, ["Jay.coc"], "Cancel saves nothing");
		typed = "";
		new FileReference().save(bytes, null);
		assert.deepEqual(downloads.slice(1), ["Jay.coc"], "OK with no name still downloads, under the character's name");
		typed = "Jay before the lake";
		new FileReference().save(bytes, null);
		assert.equal(downloads[2], "Jay before the lake.coc", "a name typed without an extension gets .coc");
		typed = "jay.sav";
		new FileReference().save(bytes, null);
		assert.equal(downloads[3], "jay.sav", "one typed with an extension keeps it");
		new FileReference().save("let ExportedGamedata={}", null);
		assert.equal(downloads[4], "jay.sav", "text isn't a save, so it gets no .coc");
		const nameless = new ByteArray();
		nameless.writeObject({ data: {} });
		typed = "";
		new FileReference().save(nameless, null);
		assert.equal(downloads[5], "CoC.coc", "a save with no character name is CoC.coc");
	}
	finally {
		delete (globalThis as any).document;
		delete (globalThis as any).showSaveFilePicker;
		delete (globalThis as any).prompt;
	}
});

test("[Embed] assets are Flex's asset classes: a Font for a font, a Bitmap for an image, a ByteArray for a file", async () => {
	// Embedded files are registered as their classes load; this one loads alone, since decoding images and fonts takes a page.
	const Model = embed("res/model.xml", { mimeType: "application/octet-stream" });
	assert.equal(String(new Model()), "", "an empty ByteArray until loaded");
	await loadEmbeddedFiles(async () => new TextEncoder().encode("\ufeff<model/>"));
	assert.ok(new Model() instanceof ByteArray);
	assert.equal(String(new Model()), "<model/>", "ByteArray's toString reads UTF-8 without its byte order mark, as Flash does");

	const Ronda = embed("res/ui/Shrewsbury-Titling_Bold.ttf", { fontName: "PF Ronda Seven", mimeType: "application/x-font" });
	const Aiko = embed("res/sprites/aiko.png");
	// CoCButton reads its font's name while loading, as `(new ButtonLabelFont() as Font).fontName`.
	assert.ok(new Ronda() instanceof Font);
	assert.equal((new Ronda() as Font).fontName, "PF Ronda Seven");
	assert.ok(new Aiko() instanceof Bitmap);
	assert.equal((new Aiko() as Bitmap).bitmapData, null, "until loaded, as headless runs leave it");
	assert.equal(Aiko.source, "res/sprites/aiko.png");

	// A page reads the list embedded.ts gives before the classes load, so an asset created while its class loads, as
	// CoCLoader's are, has its file.
	await loadEmbeddedFiles(async () => new TextEncoder().encode("<coc/>"), [["content/coc.xml", { mimeType: "application/octet-stream" }]]);
	const Coc = embed("content/coc.xml", { mimeType: "application/octet-stream" });
	assert.equal(String(new Coc()), "<coc/>");
});

test("bindMethods keeps each method's instance, once per instance, as AS3's method closures do", () => {
	class Base {
		#bound = bindMethods(this, Base);
		name = "base";
		greet() { return `hi from ${this.name}`; }
	}
	class Child extends Base {
		override name = "child";
		override greet() { return `hello from ${this.name}`; }
	}
	const child = new Child();
	const { greet } = child;
	assert.equal(greet(), "hello from child", "the override is bound");
	assert.equal(child.greet, greet, "the same closure each time, so removeEventListener finds it");
	assert.deepEqual(Object.keys(child), ["name"], "the copies aren't enumerable, so saves and for-in don't see them");
	assert.deepEqual(JSON.parse(JSON.stringify(child)), { name: "child" });
	class Button extends Sprite {
		#bound = bindMethods(this, Button);
		onClick() { return this; }
	}
	const button = new Button();
	assert.ok(Object.hasOwn(button, "onClick") && !Object.hasOwn(button, "startDrag"), "the Flash classes' own methods aren't copied");
	const { onClick } = button;
	assert.equal(onClick(), button);
});

test("a DropShadowFilter draws as a CSS drop-shadow", () => {
	const filter = new DropShadowFilter(4, 90, 0x000000, 0.5, 8, 8);
	assert.equal(filter[CSS_FILTER](), "drop-shadow(0px 4px 4px rgba(0,0,0,0.5))");
	// bit101's getShadow(2, true), which its scroll bar's track and buttons draw with.
	const inner = new DropShadowFilter(2, 45, 0x000000, 1, 2, 2, 0.3, 1, true);
	assert.equal(inner[CSS_FILTER](), "url(#as3-inner-shadow_1p41_1p41_0p5_0_0p3)", "CSS has no inset drop-shadow(), so an inner shadow is an SVG filter, named by its values");
	const box = new DisplayObjectContainer();
	box.filters = [filter];
	assert.equal(box.filters[0], filter);
	assert.notEqual(box.filters, box.filters, "filters gives a copy of its list");
});
