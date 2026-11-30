/**
 * AS3 number coercions that JavaScript doesn't do on its own.
 *
 * In AS3, assigning to an `:int` slot (a variable, a parameter, a return value)
 * silently converts the value. JavaScript has only one number type, so
 * `var half:int = 7 / 2` would hold 3.5 instead of 3. A converter wraps every
 * such assignment in `int(...)` or `uint(...)`.
 */

/** Converted code keeps AS3's `:int` and `:uint` annotations; at runtime both are plain numbers. */
export type int = number;
export type uint = number;

/** AS3 `int(x)`: ECMAScript ToInt32. Truncates toward zero, NaN becomes 0, wraps at 2^31. */
export function int(x: number): number {
	return x | 0;
}

/** AS3 `uint(x)`: ECMAScript ToUint32. */
export function uint(x: number): number {
	return x >>> 0;
}
