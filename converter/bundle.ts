/**
 * `npm run bundle [-- <upstream>]`: the converted game as a static site in build/bundle/, for testers. Any web server
 * can serve the folder as it is, so playing it needs no Node, no CoCX checkout and no `npm run convert`.
 *
 * serve.mjs strips each .ts file's types when the browser asks for it, and serves the upstream checkout's assets next
 * to the page. The bundle does both ahead of time, at the URLs serve.mjs serves them at:
 *
 *   index.html               game.html
 *   build/converted/**.js    the modules the page loads, read from build/converted/, or from src/as3/ for
 *                            build/converted/as3/, with their types stripped and their .ts imports changed to .js:
 *                            static hosts serve .ts files as video/mp2t, which browsers won't run as a script
 *   upstream/                the files [Embed] names (build/converted/embedded.ts), which the page reads first
 *   content/, res/           upstream's, which CoCLoader reads before falling back to its embedded copies
 *
 * and, at the top, the files in bundle/ (how to play, and play.cmd, a web server that comes with Windows), LICENSE,
 * NOTICE, and version.txt, which says what the bundle was built from.
 *
 * Only the modules the page imports, and those they import in turn, are bundled: files an earlier convert left in
 * build/converted/ stay out, and an import of a file that doesn't exist fails here rather than in a tester's browser.
 *
 * The upstream checkout is the argument, else COCX_UPSTREAM, else the one build/converted/upstream.json names, else
 * the repository's own upstream/ folder, as for serve.mjs. It should be the checkout the game was converted from.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { basename, dirname, join, posix, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { EMBEDDED_FILES_MODULE, LOAD_ORDER_MODULE } from "./emit.ts";

export interface BundleSources {
	/** The page that starts the game: game.html. */
	page: string;
	/** What `convert` wrote: build/converted/. */
	converted: string;
	/** The AS3 helpers the converted files import from build/converted/as3/: src/as3/. */
	as3: string;
	/** The upstream CoCX checkout the game was converted from. */
	upstream: string;
	/** Files and folders copied to the top of the bundle as they are. */
	extras: string[];
}

export interface Bundled {
	modules: number;
	embedded: number;
	bytes: number;
}

/** The page's URL in the bundle, which its imports are relative to. */
const PAGE = "index.html";
/** Where the page and the converted files expect the converted modules: serve.mjs serves them there too. */
const CONVERTED_URL = "build/converted/";
const AS3_URL = `${CONVERTED_URL}as3/`;
/** Folders of the upstream checkout that CoCLoader reads next to the page; see serve.mjs. */
const UPSTREAM_FOLDERS = ["content", "res"];

/**
 * A relative import of a .ts file, in what module code can say: `from "./a.ts"` (import and export), `import "./a.ts"`
 * and `import("./a.ts")`. Only relative ones, as converted files and src/as3/ import nothing else.
 */
const TS_IMPORT = /(\bfrom\s*|\bimport\s*\(?\s*)(["'])(\.{1,2}\/[^"'\r\n]*)\.ts\2/g;

/**
 * Changes a module's relative imports of .ts files to .js, the names the bundle gives those files, and lists what it
 * imports as paths from the site's top. `path` is the module's own path from there, which its imports are relative to.
 */
export function rewriteImports(code: string, path: string): { code: string; imports: string[] } {
	const imports: string[] = [];
	const rewritten = code.replace(TS_IMPORT, (_, before: string, quote: string, specifier: string) => {
		const target = posix.normalize(posix.join(posix.dirname(path), `${specifier}.ts`));
		if (target.startsWith("../")) throw new Error(`${path} imports ${specifier}.ts, which is outside the site`);
		imports.push(target);
		return `${before}${quote}${specifier}.js${quote}`;
	});
	return { code: rewritten, imports };
}

/** Writes the bundle into `out`, which it empties first. */
export async function bundle(sources: BundleSources, out: string): Promise<Bundled> {
	for (const file of [sources.page, join(sources.converted, LOAD_ORDER_MODULE), join(sources.converted, EMBEDDED_FILES_MODULE)]) {
		if (!existsSync(file)) throw new Error(`${file} doesn't exist. Convert the game first: npm run convert -- convert <upstream>`);
	}
	for (const folder of UPSTREAM_FOLDERS) {
		if (!existsSync(join(sources.upstream, folder))) {
			throw new Error(`${join(sources.upstream, folder)} doesn't exist. Is ${sources.upstream} a checkout of CoCX?`);
		}
	}
	rmSync(out, { recursive: true, force: true });
	mkdirSync(out, { recursive: true });

	const page = rewriteImports(readFileSync(sources.page, "utf8"), PAGE);
	if (!page.imports.length) throw new Error(`${sources.page} imports no .ts modules, so there's nothing to bundle`);
	writeFileSync(join(out, PAGE), page.code);
	const modules = bundleModules(page.imports, sources, out);

	// The [Embed] files, under upstream/ as the page reads them.
	const { EMBEDDED_FILES } = await import(pathToFileURL(join(sources.converted, EMBEDDED_FILES_MODULE)).href) as
		{ EMBEDDED_FILES: [string, Record<string, string>][] };
	for (const [path] of EMBEDDED_FILES) {
		const from = join(sources.upstream, path);
		if (!existsSync(from)) throw new Error(`${from} doesn't exist, but the game embeds it. Is ${sources.upstream} the checkout it was converted from?`);
		cpSync(from, join(out, "upstream", path));
	}
	for (const folder of UPSTREAM_FOLDERS) cpSync(join(sources.upstream, folder), join(out, folder), { recursive: true });
	for (const extra of sources.extras) {
		const isFolder = statSync(extra).isDirectory();
		cpSync(extra, isFolder ? out : join(out, basename(extra)), { recursive: true });
	}
	return { modules, embedded: EMBEDDED_FILES.length, bytes: folderSize(out) };
}

/**
 * Strips the types from the modules `entries` names and every module they import in turn, changes their imports to
 * .js, and writes them to `out` as .js files. Returns how many there were.
 */
function bundleModules(entries: string[], sources: BundleSources, out: string): number {
	// What each module is first imported by, for the error when it doesn't exist.
	const importedBy = new Map<string, string>(entries.map((path) => [path, PAGE]));
	const queue = [...entries];
	while (queue.length) {
		const path = queue.pop()!;
		const source = sourceOf(path, sources);
		if (!source) throw new Error(`${importedBy.get(path)} imports ${path}, which isn't under ${CONVERTED_URL}`);
		if (!existsSync(source)) throw new Error(`${importedBy.get(path)} imports ${path}, but ${source} doesn't exist`);
		let code: string;
		let imports: string[];
		try {
			({ code, imports } = rewriteImports(stripTypeScriptTypes(readFileSync(source, "utf8")), path));
		}
		catch (error) {
			throw new Error(`${source}: ${(error as Error).message}`, { cause: error });
		}
		const target = join(out, path.replace(/\.ts$/, ".js"));
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, code);
		for (const imported of imports) {
			if (importedBy.has(imported)) continue;
			importedBy.set(imported, path);
			queue.push(imported);
		}
	}
	return importedBy.size;
}

/** The file a module's URL path is read from, as serve.mjs maps it; undefined for a path outside the converted game. */
function sourceOf(path: string, sources: BundleSources): string | undefined {
	if (path.startsWith(AS3_URL)) return join(sources.as3, path.slice(AS3_URL.length));
	if (path.startsWith(CONVERTED_URL)) return join(sources.converted, path.slice(CONVERTED_URL.length));
	return undefined;
}

function folderSize(folder: string): number {
	let bytes = 0;
	for (const entry of readdirSync(folder, { withFileTypes: true, recursive: true })) {
		if (entry.isFile()) bytes += statSync(join(entry.parentPath, entry.name)).size;
	}
	return bytes;
}

/** The checkout serve.mjs would use, unless the command line names one. */
function findUpstream(root: string, converted: string, named: string | undefined): string {
	if (named) return resolve(named);
	if (process.env.COCX_UPSTREAM) return resolve(process.env.COCX_UPSTREAM);
	const record = join(converted, "upstream.json");
	if (existsSync(record)) {
		const path = (JSON.parse(readFileSync(record, "utf8")) as { path?: unknown }).path;
		if (typeof path === "string") return path;
	}
	return join(root, "upstream");
}

/** The commit `folder` has checked out, or why there's none to tell. */
function commitOf(folder: string): string {
	try {
		return execFileSync("git", ["-C", folder, "rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
	}
	catch {
		return "unknown (not a git checkout)";
	}
}

async function main(args: string[]): Promise<number> {
	if (args.length > 1 || args[0]?.startsWith("-")) {
		console.error("Usage: npm run bundle [-- <upstream checkout>]");
		return 2;
	}
	const root = resolve(import.meta.dirname, "..");
	const converted = join(root, "build", "converted");
	const upstream = findUpstream(root, converted, args[0]);
	const out = join(root, "build", "bundle");
	const started = performance.now();
	try {
		const result = await bundle({
			page: join(root, "game.html"),
			converted,
			as3: join(root, "src", "as3"),
			upstream,
			extras: [join(root, "bundle"), join(root, "LICENSE"), join(root, "NOTICE")],
		}, out);
		writeFileSync(join(out, "version.txt"), [
			`CoCX-TS ${commitOf(root)}`,
			`CoCX    ${commitOf(upstream)}`,
			`Built   ${new Date().toISOString()}`,
			"",
		].join("\n"));
		const seconds = ((performance.now() - started) / 1000).toFixed(1);
		const megabytes = (result.bytes / 2 ** 20).toFixed(1);
		console.log(`Bundled ${result.modules} modules and ${result.embedded} embedded files from ${upstream} into ${relative(root, out)} (${megabytes} MB) in ${seconds} s`);
		console.log(`Serve that folder with any web server, or see ${relative(root, join(out, "README.txt"))}`);
		return 0;
	}
	catch (error) {
		console.error(`Couldn't bundle the game: ${(error as Error).message}`);
		return 1;
	}
}

// Run as `node converter/bundle.ts`, not when a test imports it. import.meta.main is new in Node 24.2.
if (import.meta.main ?? resolve(process.argv[1] ?? "") === import.meta.filename) process.exitCode = await main(process.argv.slice(2));
