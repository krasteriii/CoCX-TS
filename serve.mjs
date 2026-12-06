// Dev server for the converted game. Serves this folder and strips TypeScript types
// from .ts files as they're requested, so the browser runs them directly
// with no build step and no dependencies beyond Node itself.
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import * as nodeModule from "node:module";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

// Imported this way, an older Node reaches this message instead of failing on the import.
const { stripTypeScriptTypes } = nodeModule;
if (typeof stripTypeScriptTypes !== "function") {
	console.error(`The dev server needs Node.js 23.6 or newer; this is ${process.version}. Install a newer Node from https://nodejs.org.`);
	process.exit(1);
}

const root = fileURLToPath(new URL(".", import.meta.url));
const port = Number(process.env.PORT ?? 5173);
const converted = join(root, "build", "converted");

/**
 * The CoCX checkout the page reads the files [Embed] names from: COCX_UPSTREAM if it's set, else the one the game was
 * converted from, which `convert` records in build/converted/upstream.json, else the repository's own upstream/ folder.
 * Looked up on each request, so converting again while the server runs needs no restart.
 */
function findUpstream() {
	if (process.env.COCX_UPSTREAM) return { path: resolve(process.env.COCX_UPSTREAM), from: "COCX_UPSTREAM" };
	try {
		const recorded = JSON.parse(readFileSync(join(converted, "upstream.json"), "utf8")).path;
		if (typeof recorded === "string") return { path: resolve(recorded), from: "convert" };
	}
	catch {
		// Not converted yet, or converted before convert recorded the checkout.
	}
	return { path: join(root, "upstream"), from: "default" };
}

/** What would keep the game from starting, each with how to fix it. game.html shows these when it can't start. */
function checkSetup() {
	const upstream = findUpstream();
	const problems = [];
	const convertCommand = "npm run convert -- convert <path to your CoCX checkout>";
	const isConverted = existsSync(join(converted, "all.ts"));
	if (!isConverted) {
		problems.push(`The game hasn't been converted yet. Run: ${convertCommand}`);
	}
	// Unconverted with no checkout named, converting is the one fix: it records the checkout too.
	if ((isConverted || upstream.from !== "default") && !existsSync(join(upstream.path, "content", "coc.xml"))) {
		problems.push({
			COCX_UPSTREAM: `COCX_UPSTREAM is ${upstream.path}, which isn't a CoCX checkout: it has no content/coc.xml. Point it at the folder that holds classes/ and content/.`,
			convert: `The game was converted from ${upstream.path}, which has no content/coc.xml any more. Convert again from where the checkout is now: ${convertCommand}`,
			default: `The server doesn't know where your CoCX checkout is. Convert again, which records it: ${convertCommand}. Or set COCX_UPSTREAM to it.`,
		}[upstream.from]);
	}
	return { upstream: upstream.path, upstreamFrom: upstream.from, problems };
}

/** URL prefix → folder for a request, first match wins. */
function mountsFor(upstream) {
	// Converted files import the AS3 helpers from build/converted/as3/, which are src/as3/; upstream/ is the CoCX
	// checkout the game was converted from, where game.html reads the files [Embed] names. CoCLoader reads content/ and
	// res/ next to the game before its embedded copies, so a mod can replace them; they're upstream's, as for a SWF
	// built in the checkout.
	return [
		["build/converted/as3/", join(root, "src", "as3") + sep],
		["upstream/", upstream + sep],
		["content/", join(upstream, "content") + sep],
		["res/", join(upstream, "res") + sep],
		["", root],
	];
}

const contentTypes = {
	".html": "text/html; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".ts": "text/javascript; charset=utf-8",
	".png": "image/png",
	".svg": "image/svg+xml",
};

const server = createServer(async (request, response) => {
	const url = new URL(request.url ?? "/", "http://localhost");
	if (url.pathname === "/__setup.json") {
		response.writeHead(200, { "content-type": contentTypes[".json"], "cache-control": "no-store" });
		response.end(JSON.stringify(checkSetup()));
		return;
	}
	const relative = url.pathname === "/" ? "game.html" : decodeURIComponent(url.pathname).replace(/^\/+/, "");
	const [prefix, base] = mountsFor(findUpstream().path).find(([p]) => relative.startsWith(p));
	const file = normalize(join(base, relative.slice(prefix.length)));
	if (!file.startsWith(base) || relative.includes("node_modules")) {
		response.writeHead(403).end("Forbidden");
		return;
	}
	try {
		const extension = extname(file);
		let body = await readFile(file);
		if (extension === ".ts") body = stripTypeScriptTypes(body.toString("utf8"), { sourceUrl: url.pathname });
		response.writeHead(200, {
			"content-type": contentTypes[extension] ?? "application/octet-stream",
			"cache-control": "no-store",
		});
		response.end(body);
	}
	catch (error) {
		const missing = error?.code === "ENOENT" || error?.code === "EISDIR";
		response.writeHead(missing ? 404 : 500).end(missing ? "Not found" : String(error));
		if (!missing) console.error(error);
	}
});

server.on("error", (error) => {
	if (error.code !== "EADDRINUSE") throw error;
	console.error(`Port ${port} is in use. If the game is already running, open http://localhost:${port}/; otherwise pick another port with the PORT environment variable.`);
	process.exit(1);
});

server.listen(port, "127.0.0.1", () => {
	const setup = checkSetup();
	console.log(`CoCX running at http://localhost:${port}/`);
	console.log(`  CoCX checkout: ${setup.upstream} (${{ COCX_UPSTREAM: "from COCX_UPSTREAM", convert: "the one the game was converted from", default: "default" }[setup.upstreamFrom]})`);
	for (const problem of setup.problems) console.warn(`  Won't start yet: ${problem}`);
});
