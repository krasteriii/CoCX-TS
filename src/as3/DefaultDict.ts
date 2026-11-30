/**
 * Port of classes/DefaultDict.as, the type behind the game's `flags` table.
 *
 * Every key reads as the default value (0) until it is set, so content can
 * write `flags[kFLAGS.X]++` without initialising anything. Writing the default
 * back deletes the key, which keeps saves small. AS3 did this by extending
 * flash.utils.Proxy; JavaScript's built-in Proxy does the same job.
 */

/** Same limit as DefaultDict.MAX_FLAG_VALUE in AS3. The save code reads it through `.length`. */
export const MAX_FLAG_VALUE = 3500;

/** Indexable like an AS3 dynamic object: any key, any value. */
export type FlagDict = Record<number | string, any>;

export function createDefaultDict(defaultValue: unknown = 0, size: number = MAX_FLAG_VALUE): FlagDict {
	const store = new Map<string, unknown>();
	const handler: ProxyHandler<FlagDict> = {
		// AS3 hasProperty always answered true: every flag "exists".
		has: () => true,
		get(_target, key) {
			if (typeof key === "symbol") return undefined;
			if (key === "length") return size;
			return store.has(key) ? store.get(key) : defaultValue;
		},
		set(_target, key, value) {
			if (typeof key === "symbol") return false;
			// AS3 compared with loose `!=`, so keep it loose here too.
			if (value != defaultValue) store.set(key, value);
			else store.delete(key);
			return true;
		},
		deleteProperty(_target, key) {
			if (typeof key === "string") store.delete(key);
			return true;
		},
		// These two let JSON.stringify and Object.keys see only the flags that were set.
		ownKeys: () => [...store.keys()],
		getOwnPropertyDescriptor(_target, key) {
			if (typeof key !== "string" || !store.has(key)) return undefined;
			return { value: store.get(key), writable: true, enumerable: true, configurable: true };
		},
	};
	return new Proxy<FlagDict>({}, handler);
}
