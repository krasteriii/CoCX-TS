/**
 * Flex's mx.effects.easing functions that upstream uses. Each takes the time elapsed, the start value, the change and
 * the duration, and gives the value at that time: the standard exponential and elastic easing curves.
 */

export class Exponential {
	/** Starts slowly, doubling its speed every tenth of the duration. */
	static easeIn(t: number, b: number, c: number, d: number): number {
		return t === 0 ? b : c * 2 ** (10 * (t / d - 1)) + b;
	}

	/** The mirror image of easeIn: fast at first, slowing to a stop. */
	static easeOut(t: number, b: number, c: number, d: number): number {
		return t === d ? b + c : c * (1 - 2 ** ((-10 * t) / d)) + b;
	}

	/** easeIn for the first half, easeOut for the second. */
	static easeInOut(t: number, b: number, c: number, d: number): number {
		if (t === 0) return b;
		if (t === d) return b + c;
		const half = t / (d / 2);
		return half < 1 ? (c / 2) * 2 ** (10 * (half - 1)) + b : (c / 2) * (2 - 2 ** (-10 * (half - 1))) + b;
	}
}

export class Elastic {
	/**
	 * Overshoots the end value and springs back, the swings shrinking until it settles. `a` is the swing's amplitude, at
	 * least the change, and `p` its period, 30% of the duration unless given.
	 */
	static easeOut(t: number, b: number, c: number, d: number, a = 0, p = 0): number {
		if (t === 0) return b;
		const x = t / d;
		if (x === 1) return b + c;
		const period = p || d * 0.3;
		let shift: number;
		if (!a || a < Math.abs(c)) {
			a = c;
			shift = period / 4;
		}
		else shift = (period / (2 * Math.PI)) * Math.asin(c / a);
		return a * 2 ** (-10 * x) * Math.sin(((x * d - shift) * 2 * Math.PI) / period) + c + b;
	}
}
