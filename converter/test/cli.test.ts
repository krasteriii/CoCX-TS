// What `npm run convert -- convert` writes, run on a small checkout of its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../cli.ts", import.meta.url));

/** A checkout whose CoC.as reaches Used.as, and an unfinished Summon.as nothing reaches, whose base class doesn't exist. */
const CHECKOUT: Record<string, string> = {
	"classes/classes/CoC.as": `package classes {
		public class CoC {
			public function CoC() { new Used(); }
		}
	}`,
	"classes/classes/Used.as": `package classes {
		public class Used {}
	}`,
	"classes/classes/Summons/Summon.as": `package classes.Summons {
		public class Summon extends MissingBase {}
	}`,
};

function convert(checkout: string, out: string, ...args: string[]): void {
	execFileSync(process.execPath, ["--disable-warning=ExperimentalWarning", CLI, "convert", checkout, "--out", out, ...args], { stdio: "pipe" });
}

test("convert --all writes the unused files but leaves them out of all.ts, so the game loads only what CoC.as reaches", () => {
	const dir = mkdtempSync(join(tmpdir(), "cocx-cli-"));
	try {
		for (const [path, src] of Object.entries(CHECKOUT)) {
			mkdirSync(dirname(join(dir, path)), { recursive: true });
			writeFileSync(join(dir, path), src);
		}
		convert(dir, join(dir, "all"), "--all");
		convert(dir, join(dir, "game"));
		assert.ok(existsSync(join(dir, "all", "classes", "Summons", "Summon.ts")), "--all converts the unused file");
		const order = readFileSync(join(dir, "all", "all.ts"), "utf8");
		assert.match(order, /CoC\.ts/);
		assert.match(order, /Used\.ts/);
		assert.doesNotMatch(order, /Summon\.ts/, "loading Summon.ts would throw: MissingBase is not defined");
		assert.equal(order, readFileSync(join(dir, "game", "all.ts"), "utf8"), "all.ts is the same with or without --all");
	}
	finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
