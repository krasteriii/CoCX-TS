/**
 * AS3 runs a class's static initializers the first time the class is used.
 * Converted classes mostly initialize at load time instead, in an order
 * where everything they need has loaded first (see all.ts). A class whose
 * static initializers read game state that doesn't exist at load time, such
 * as `CoC.instance`, keeps AS3's timing with these two helpers:
 *
 *   static camp:Camp = lazy(() => new Camp());
 *   static inventory:Inventory = lazy(() => new Inventory(CoC.instance.saves));
 *   static { initOnFirstUse(SceneLib); }
 *
 * The first read or write of any of those fields runs all their
 * initializers, in declaration order, once.
 */

const INIT = Symbol("static initializer");

interface Pending {
	[INIT]: () => unknown;
}

function isPending(value: unknown): value is Pending {
	return typeof value === "object" && value !== null && INIT in value;
}

/** Marks a static field initializer to run on the class's first use. The field's type is what `init` returns. */
export function lazy<T>(init: () => T): T {
	const pending: Pending = { [INIT]: init };
	return pending as T;
}

/** Each waiting class's initializers, for firstUse. */
const runs = new WeakMap<object, () => void>();

/**
 * A waiting class used as a value, as StoryContext's `{SceneLib: SceneLib}`: AS3 runs its static initializers on any
 * use of its name, and only a read of a field `lazy` marked runs them here.
 */
export function firstUse<T extends object>(cls: T): T {
	runs.get(cls)?.();
	return cls;
}

/** Call at the end of the class body, after the fields `lazy` marked. */
export function initOnFirstUse(cls: object): void {
	const target = cls as Record<string, unknown>;
	const fields = Object.getOwnPropertyNames(cls).filter((name) => isPending(Object.getOwnPropertyDescriptor(cls, name)?.value));
	const inits = fields.map((name) => (target[name] as Pending)[INIT]);
	let started = false;
	const run = (): void => {
		if (started) return;
		started = true;
		// shortcut: a field read while the initializers are still running is undefined, where AS3 gives its
		// type's default (0, false or null). Only an initializer reading a later sibling would notice, and none of
		// upstream's does. Give each field its default first if one does.
		for (const name of fields) Object.defineProperty(cls, name, { value: undefined, writable: true, configurable: true, enumerable: true });
		fields.forEach((name, i) => {
			target[name] = inits[i]();
		});
	};
	runs.set(cls, run);
	for (const name of fields) {
		Object.defineProperty(cls, name, {
			get() {
				run();
				return target[name];
			},
			set(value: unknown) {
				run();
				target[name] = value;
			},
			configurable: true,
			enumerable: true,
		});
	}
}
