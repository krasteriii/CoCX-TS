/**
 * AS3's order of building an object, which JavaScript's differs from in two ways:
 *
 * - AS3 gives a class's fields their values before its constructor runs, so before its base class's constructor.
 *   JavaScript sets them after super() returns. bit101's Component constructor calls init(), which a ScrollBar
 *   overrides to create its buttons, and JavaScript then set ScrollBar's fields, buttons included, back to null.
 * - An AS3 constructor can use `this` before it calls super(), as TextFieldVScroll sets the scrollTarget its init()
 *   reads. JavaScript throws.
 *
 * So a class with a game class above it declares its fields for TypeScript only and gives their values in a
 * `[FIELDS]()` method. The class at the root of the hierarchy calls initFields first in its body, right after the
 * Flash class it extends is built and before any game constructor's body runs. For each class from the instance's own
 * up, as AS3 does, it sets the fields, then runs the code that class's constructor had before super().
 */

/** The method a class gives its fields' values in; see initFields. */
export const FIELDS = Symbol("fields");

type Early = ((this: object) => void) | object;
/** The code each class's constructor has before super(), until initFields runs it: a function, or a stand-in object. */
const pending = new Map<Function, Early[]>();

function setFields(target: object, proto: object): void {
	if (Object.hasOwn(proto, FIELDS)) (proto as { [FIELDS](): void })[FIELDS].call(target);
}

/**
 * Sets the fields of each class below `root`, from the instance's own class up, and runs the code each one's
 * constructor had before super(). `root` calls it first in its body, as `#fields = initFields(this, Root)`.
 */
export function initFields(instance: object, root: Function): true {
	for (let proto = Object.getPrototypeOf(instance); proto && proto !== root.prototype; proto = Object.getPrototypeOf(proto)) {
		// A constructor that runs another of its own class's while computing super()'s arguments has pushed its entry
		// first, so the inner construction takes the last one.
		// shortcut: a constructor that throws before super() leaves its entry for the next construction of its class; upstream's don't throw there. Drop the entry on a throw if one can.
		const early = pending.get(proto.constructor)?.pop();
		if (typeof early === "object") Object.assign(instance, early);
		else {
			setFields(instance, proto);
			early?.call(instance);
		}
	}
	return true;
}

/** A constructor's statements before super() that only act on the instance: initFields runs them, as AS3 did then. */
export function beforeSuper<T extends object>(cls: abstract new (...args: any[]) => T, code: (this: T) => void): void {
	push(cls, code as (this: object) => void);
}

/**
 * What a constructor uses as `this` before super() when that code computes super()'s arguments, which must exist
 * before the instance does: an object of the class with its fields set. initFields copies what it holds onto the
 * instance. A method called on it runs with it as `this`, so one that reaches a Flash class's state throws: only the
 * instance has that. Upstream's four such constructors read and write fields only.
 */
export function standIn<T extends object>(cls: abstract new (...args: any[]) => T): T {
	const self = Object.create(cls.prototype) as T;
	setFields(self, cls.prototype);
	push(cls, self);
	return self;
}

function push(cls: Function, early: Early): void {
	const list = pending.get(cls) ?? [];
	list.push(early);
	pending.set(cls, list);
}
