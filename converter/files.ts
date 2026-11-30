import { readdirSync } from "node:fs";
import { join } from "node:path";

/** Every .as file under `dir`, sorted so runs are repeatable. */
export function listAs3Files(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) out.push(...listAs3Files(path));
		else if (entry.name.endsWith(".as")) out.push(path);
	}
	return out.sort();
}
