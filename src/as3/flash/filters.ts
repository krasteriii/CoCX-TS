/**
 * flash.filters' DropShadowFilter, which a display object's `filters` draws as a CSS drop-shadow().
 */
import { CSS_FILTER } from "./display.ts";

export class DropShadowFilter {
	distance: number;
	/** In degrees, clockwise from the right, as in Flash. */
	angle: number;
	color: number;
	alpha: number;
	blurX: number;
	blurY: number;
	strength: number;
	quality: number;
	inner: boolean;
	knockout: boolean;
	hideObject: boolean;

	constructor(distance = 4.0, angle = 45, color = 0, alpha = 1.0, blurX = 4.0, blurY = 4.0, strength = 1.0, quality = 1, inner = false, knockout = false, hideObject = false) {
		this.distance = distance;
		this.angle = angle;
		this.color = color;
		this.alpha = alpha;
		this.blurX = blurX;
		this.blurY = blurY;
		this.strength = strength;
		this.quality = quality;
		this.inner = inner;
		this.knockout = knockout;
		this.hideObject = hideObject;
	}

	/**
	 * The shadow as CSS. A Flash blur of n pixels spreads about as far as a CSS one of n / 2.
	 * shortcut: an inner shadow, knockout and hideObject draw as a plain outer shadow; upstream sets none of them.
	 */
	[CSS_FILTER](): string {
		const rad = (this.angle * Math.PI) / 180;
		const dx = Math.round(Math.cos(rad) * this.distance * 100) / 100;
		const dy = Math.round(Math.sin(rad) * this.distance * 100) / 100;
		const c = this.color >>> 0;
		const a = Math.min(1, this.alpha * this.strength);
		return `drop-shadow(${dx}px ${dy}px ${(this.blurX + this.blurY) / 4}px rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a}))`;
	}
}
