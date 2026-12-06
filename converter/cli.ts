/**
 * Converter command line. <upstream> is a checkout of
 * https://github.com/Ormael13/CoCX; the AS3 sources are read from its
 * classes/ folder.
 *
 *   node converter/cli.ts parse <upstream>
 *       Parse every .as file and list the ones that fail.
 *
 *   node converter/cli.ts convert <upstream> [--out <dir>] [--all] [<file.as> ...]
 *       Convert the given files (paths under classes/, such as
 *       classes/Scenes/Places/Bazaar.as) into <dir> (default build/converted)
 *       and summarize what couldn't be converted. With no files given, it
 *       converts the files the game builds: those reachable from CoC.as.
 *       --all converts the unused files as well, but leaves them out of
 *       all.ts, so the game still loads only what CoC.as reaches. A full
 *       convert also records <upstream> in <dir>/upstream.json, where
 *       serve.mjs finds the checkout to read [Embed] files from.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join, resolve } from "node:path";
import { ENTRY_POINT, loadUpstream } from "./corpus.ts";
import { convertFile, EMBEDDED_FILES_MODULE, embeddedFilesModule, LOAD_ORDER_MODULE, loadOrderModule, type Converted } from "./emit.ts";

/** Written next to the load order module: {"path": <absolute upstream checkout>}. serve.mjs reads it. */
const UPSTREAM_RECORD = "upstream.json";

function parseCommand(upstream: string): number {
	const started = performance.now();
	const corpus = loadUpstream(upstream);
	const total = corpus.files.size + corpus.parseErrors.length;
	const ms = Math.round(performance.now() - started);
	console.log(`Parsed ${corpus.files.size} of ${total} files in ${ms} ms`);
	for (const e of corpus.parseErrors) console.log(`  ${e.path}: ${e.message}`);
	return corpus.parseErrors.length ? 1 : 0;
}

function convertCommand(upstream: string, args: string[]): number {
	let out = "build/converted";
	let all = false;
	const only: string[] = [];
	for (let i = 0; i < args.length; i++) {
		if (args[i] === "--out") out = args[++i];
		else if (args[i] === "--all") all = true;
		else only.push(args[i].replaceAll("\\", "/"));
	}
	// An empty --out would write converted files over the working directory.
	if (!out) fail("--out needs a folder");
	const corpus = loadUpstream(upstream);
	let files = [...corpus.files.values()];
	if (only.length) files = only.map((p) => corpus.files.get(p) ?? fail(`No parsed file ${p}`));
	else {
		// The game is what CoC.as reaches, as in a SWF, with --all too. The files it doesn't reach include unfinished
		// ones the Flex compiler never sees, such as the MonsterSummons package, whose base class doesn't parse.
		// Loading them would stop the game before it starts.
		const game = corpus.reachableFrom(ENTRY_POINT);
		const unused = files.length - game.size;
		console.log(`${game.size} of ${files.length} parsed files are reachable from ${ENTRY_POINT}; the other ${unused} are unused (${all ? "converted too, but the game doesn't load them" : "--all converts them too"})`);
		if (!all) files = files.filter((f) => game.has(f));
		// Converted files import every game class through this module, which sets the load order.
		mkdirSync(out, { recursive: true });
		writeFileSync(join(out, LOAD_ORDER_MODULE), loadOrderModule(corpus, game));
		console.log(`Wrote ${join(out, LOAD_ORDER_MODULE)}, listing ${game.size} files in load order`);
		// The files [Embed] names, which a page reads before it loads the game; see game.html.
		writeFileSync(join(out, EMBEDDED_FILES_MODULE), embeddedFilesModule(corpus, game));
		// The checkout these files came from, so serve.mjs reads the [Embed] files from it without being told again.
		writeFileSync(join(out, UPSTREAM_RECORD), `${JSON.stringify({ path: resolve(upstream) }, null, "\t")}\n`);
	}
	const results: Converted[] = [];
	const invalid: string[] = [];
	for (const file of files) {
		const result = convertFile(corpus, file);
		results.push(result);
		const target = join(out, result.path);
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, result.code);
		try {
			stripTypeScriptTypes(result.code);
		}
		catch (error) {
			invalid.push(`${result.path}: ${(error as Error).message.split("\n")[0]}`);
		}
	}
	const clean = results.filter((r) => r.diagnostics.length === 0).length;
	console.log(`Converted ${results.length} files into ${out}`);
	console.log(`  ${clean} (${((100 * clean) / results.length).toFixed(1)}%) with nothing left to convert by hand`);
	console.log(`  ${results.length - invalid.length} are valid TypeScript syntax`);
	for (const line of invalid.slice(0, 10)) console.log(`    not valid: ${line}`);
	const byKind = new Map<string, number>();
	const names = new Map<string, number>();
	for (const r of results) {
		for (const d of r.diagnostics) {
			const kind = d.message.replace(/"[^"]*"/g, "\"…\"");
			byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
			const quoted = /^Unknown (?:name|type) "([^"]*)"/.exec(d.message);
			if (quoted) names.set(quoted[1], (names.get(quoted[1]) ?? 0) + 1);
		}
		if (only.length) for (const d of r.diagnostics) console.log(`  ${r.path}:${d.line}:${d.col} ${d.message}`);
	}
	if (byKind.size) console.log("Not converted yet, by kind:");
	for (const [kind, n] of [...byKind].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`  ${String(n).padStart(6)}  ${kind}`);
	if (names.size) console.log(`Most common unknown names: ${[...names].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([n, c]) => `${n} (${c})`).join(", ")}`);
	return invalid.length ? 1 : 0;
}

function fail(message: string): never {
	console.error(message);
	process.exit(2);
}

const [command, upstream, ...rest] = process.argv.slice(2);
if (command === "parse" && upstream) process.exitCode = parseCommand(upstream);
else if (command === "convert" && upstream) process.exitCode = convertCommand(upstream, rest);
else fail("Usage: node converter/cli.ts parse|convert <upstream checkout> [--out <dir>] [<file.as> ...]");
