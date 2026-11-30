/**
 * Seedable stand-in for Math.random().
 *
 * The AS3 code calls Math.random() directly in about 94 places, which makes two
 * runs impossible to compare. Routing every roll through one seeded generator
 * lets a test replay the exact same playthrough.
 *
 * xorshift32 was picked because it uses only shifts and XOR on 32-bit
 * integers. Those behave bit-for-bit the same in AS3 and JavaScript, so the AS3
 * build can carry this same generator and both builds will roll the same
 * numbers for the same seed. Generators built on Math.imul can't be copied to
 * AS3 as easily, because AS3 has no 32-bit integer multiply.
 */
import { int, uint } from "./coerce.ts";

const FALLBACK_SEED = 0x9e3779b9;
let state = FALLBACK_SEED;

/** Restart the sequence. A seed of 0 would get stuck, so it is replaced. */
export function seedRandom(seed: number): void {
	state = uint(seed) || FALLBACK_SEED;
}

/** A number in [0, 1), like Math.random(). */
export function random(): number {
	let x = state;
	x ^= x << 13;
	x ^= x >>> 17;
	x ^= x << 5;
	state = x >>> 0;
	return state / 4294967296;
}

/** classes/internals/Utils.as rand(): an integer from 0 to max - 1. */
export function rand(max: number): number {
	return int(random() * max);
}
