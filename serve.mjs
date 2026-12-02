// Dev server for the prototype. Serves this folder and strips TypeScript types
// from .ts files as they're requested, so the browser runs src/*.ts directly
// with no build step and no dependencies beyond Node itself.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const port = Number(process.env.PORT ?? 5173);
// URL prefix → folder, first match wins. Converted files import the AS3 helpers from build/converted/as3/, which are
// src/as3/; upstream/ is the CoCX checkout the game was converted from, where game.html reads the files [Embed] names.
// CoCLoader reads content/ and res/ next to the game before its embedded copies, so a mod can replace them; they're
// upstream's, as for a SWF built in the checkout.
const upstream = resolve(process.env.COCX_UPSTREAM ?? join(root, "upstream")) + sep;
const mounts = [
	["build/converted/as3/", join(root, "src", "as3") + sep],
	["upstream/", upstream],
	["content/", join(upstream, "content") + sep],
	["res/", join(upstream, "res") + sep],
	["", root],
];
const contentTypes = {
	".html": "text/html; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".ts": "text/javascript; charset=utf-8",
	".png": "image/png",
	".svg": "image/svg+xml",
};

createServer(async (request, response) => {
	const url = new URL(request.url ?? "/", "http://localhost");
	const relative = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname).replace(/^\/+/, "");
	const [prefix, base] = mounts.find(([p]) => relative.startsWith(p));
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
}).listen(port, "127.0.0.1", () => {
	console.log(`CoCX TypeScript prototype running at http://localhost:${port}/`);
});
