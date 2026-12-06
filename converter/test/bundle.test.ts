// What `npm run bundle` writes: modules a static host can serve as they are, and the upstream files next to them.
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { bundle, rewriteImports, type BundleSources } from "../bundle.ts";

describe("rewriteImports", () => {
	test("changes each kind of relative .ts import to .js and lists it from the site's top", () => {
		const code = [
			`import { A } from "./A.ts";`,
			`import {`,
			`	B,`,
			`} from '../as3/builtins.ts';`,
			`export { C } from "./sub/C.ts";`,
			`export * from "./D.ts";`,
			`import "./effects.ts";`,
			`const { E } = await import( "../E.ts" );`,
		].join("\n");
		const { code: rewritten, imports } = rewriteImports(code, "build/converted/classes/Main.ts");
		assert.equal(rewritten, [
			`import { A } from "./A.js";`,
			`import {`,
			`	B,`,
			`} from '../as3/builtins.js';`,
			`export { C } from "./sub/C.js";`,
			`export * from "./D.js";`,
			`import "./effects.js";`,
			`const { E } = await import( "../E.js" );`,
		].join("\n"));
		assert.deepEqual(imports, [
			"build/converted/classes/A.ts",
			"build/converted/as3/builtins.ts",
			"build/converted/classes/sub/C.ts",
			"build/converted/classes/D.ts",
			"build/converted/classes/effects.ts",
			"build/converted/E.ts",
		]);
	});

	test("leaves strings that aren't relative .ts imports alone", () => {
		const code = `say("You came from the forest.ts"); const url = "res/a.ts"; import { x } from "pkg/x.ts"; // from embed.ts`;
		assert.deepEqual(rewriteImports(code, "index.html"), { code, imports: [] });
	});

	test("resolves the page's imports from the top", () => {
		const { imports } = rewriteImports(`await import("./build/converted/all.ts");`, "index.html");
		assert.deepEqual(imports, ["build/converted/all.ts"]);
	});

	test("refuses an import from outside the site", () => {
		assert.throws(() => rewriteImports(`import "../../x.ts";`, "build/a.ts"), /outside the site/);
	});
});

describe("bundle", () => {
	const dir = mkdtempSync(join(tmpdir(), "cocx-bundle-"));
	after(() => rmSync(dir, { recursive: true, force: true }));

	function write(path: string, text: string) {
		mkdirSync(dirname(join(dir, path)), { recursive: true });
		writeFileSync(join(dir, path), text);
	}

	write("game.html", [
		`<script type="module">`,
		`import { EMBEDDED_FILES } from "./build/converted/embedded.ts";`,
		`const { Main } = await import("./build/converted/all.ts");`,
		`</script>`,
	].join("\n"));
	write("converted/embedded.ts", `export const EMBEDDED_FILES: [string, Record<string, string>][] = [["res/a.png", {}], ["img/images.xml", {}]];\n`);
	write("converted/all.ts", `export { Main } from "./classes/Main.ts";\n`);
	write("converted/classes/Main.ts", [
		`import { int } from "../as3/coerce.ts";`,
		`import type { Unused } from "./Types.ts";`,
		`export class Main { size: number = int(1.5); }`,
	].join("\n"));
	write("converted/classes/Stale.ts", `export const left = "by an earlier convert";\n`);
	write("as3/coerce.ts", `export function int(value: unknown): number { return Number(value) | 0; }\n`);
	write("upstream/res/a.png", "png");
	write("upstream/res/unembedded.png", "png");
	write("upstream/img/images.xml", "<images/>");
	write("upstream/img/not-embedded.png", "png");
	write("upstream/content/coc.xml", "<coc/>");
	write("upstream/classes/Main.as", "package {}");
	write("extras/README.txt", "Play it.");
	write("NOTICE", "Theirs.");

	const sources: BundleSources = {
		page: join(dir, "game.html"),
		converted: join(dir, "converted"),
		as3: join(dir, "as3"),
		upstream: join(dir, "upstream"),
		extras: [join(dir, "extras"), join(dir, "NOTICE")],
	};
	const out = join(dir, "out");
	const read = (path: string) => readFileSync(join(out, path), "utf8");

	test("writes the page's modules and what they import, as .js without types", async () => {
		const result = await bundle(sources, out);
		assert.equal(result.modules, 4);
		assert.equal(result.embedded, 2);
		assert.match(read("index.html"), /from "\.\/build\/converted\/embedded\.js";\nconst \{ Main \} = await import\("\.\/build\/converted\/all\.js"\)/);
		assert.equal(read("build/converted/all.js"), `export { Main } from "./classes/Main.js";\n`);
		const main = read("build/converted/classes/Main.js");
		assert.match(main, /^import \{ int \} from "\.\.\/as3\/coerce\.js";$/m);
		assert.doesNotMatch(main, /Unused|: number/);
		// From src/as3/, at the URL the converted files import it from.
		assert.match(read("build/converted/as3/coerce.js"), /^export function int\(value\s*\)\s*\{/);
		assert.ok(existsSync(join(out, "build/converted/embedded.js")));
		assert.ok(!existsSync(join(out, "build/converted/classes/Stale.js")), "a module nothing imports stays out");
		assert.ok(!existsSync(join(out, "build/converted/classes/Main.ts")));
	});

	test("puts the embedded files under upstream/, and content/, res/ and the extras at the top", () => {
		assert.equal(read("upstream/res/a.png"), "png");
		assert.equal(read("upstream/img/images.xml"), "<images/>");
		assert.ok(!existsSync(join(out, "upstream/img/not-embedded.png")));
		assert.ok(!existsSync(join(out, "upstream/classes")));
		assert.equal(read("content/coc.xml"), "<coc/>");
		assert.equal(read("res/unembedded.png"), "png");
		assert.ok(!existsSync(join(out, "img")));
		assert.equal(read("README.txt"), "Play it.");
		assert.equal(read("NOTICE"), "Theirs.");
	});

	test("starts from an empty folder", async () => {
		writeFileSync(join(out, "leftover.js"), "");
		await bundle(sources, out);
		assert.ok(!existsSync(join(out, "leftover.js")));
	});

	test("names the module whose import doesn't exist", async () => {
		write("converted/classes/Main.ts", `import { Gone } from "./Gone.ts";\n`);
		await assert.rejects(bundle(sources, join(dir, "broken")),
			/build\/converted\/classes\/Main\.ts imports build\/converted\/classes\/Gone\.ts, but .*Gone\.ts doesn't exist/);
	});

	test("says to convert first when nothing is converted", async () => {
		await assert.rejects(bundle({ ...sources, converted: join(dir, "nothing") }, join(dir, "empty")), /Convert the game first/);
	});
});
