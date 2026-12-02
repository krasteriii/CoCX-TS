/**
 * flash.filters' DropShadowFilter, which a display object's `filters` draws as a CSS drop-shadow(), or an inner one
 * as an SVG filter.
 */
import { CSS_FILTER } from "./display.ts";

const SVG = "http://www.w3.org/2000/svg";
/** The hidden <svg> in the page that holds the inner shadows' filters. */
let filterHolder: SVGSVGElement | null = null;

/**
 * An inner shadow as an SVG filter, since CSS has no inset drop-shadow(): the shape, moved by the offset and blurred,
 * cut out of itself leaves the edges the shadow falls on, which take its colour over the shape. It needs nothing
 * outside the shape, so the filter's default region, the shape's bounds, holds it. Each look is added to the page
 * once, under a name made of its values, which this returns.
 */
function innerShadow(dx: number, dy: number, deviation: number, color: number, alpha: number): string {
	const id = "as3-inner-shadow_" + [dx, dy, deviation, color, alpha].join("_").replace(/\./g, "p");
	if (typeof document !== "undefined" && !document.getElementById(id)) {
		if (!filterHolder?.isConnected) {
			filterHolder = document.createElementNS(SVG, "svg");
			filterHolder.setAttribute("width", "0");
			filterHolder.setAttribute("height", "0");
			filterHolder.style.position = "absolute";
			document.body.append(filterHolder);
		}
		const rgb = `rgb(${(color >> 16) & 255},${(color >> 8) & 255},${color & 255})`;
		filterHolder.insertAdjacentHTML("beforeend", `<filter id="${id}" color-interpolation-filters="sRGB">`
			+ `<feOffset in="SourceAlpha" dx="${dx}" dy="${dy}"/><feGaussianBlur stdDeviation="${deviation}" result="moved"/>`
			+ `<feComposite in="SourceAlpha" in2="moved" operator="out" result="edge"/>`
			+ `<feFlood flood-color="${rgb}" flood-opacity="${alpha}"/><feComposite in2="edge" operator="in"/>`
			+ `<feMerge><feMergeNode in="SourceGraphic"/><feMergeNode/></feMerge></filter>`);
	}
	return id;
}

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
	 * The shadow as CSS. A Flash blur of n pixels spreads about as far as a CSS one of n / 2, which spreads as far as
	 * an SVG blur's stdDeviation of n / 4. bit101's components draw their backs sunken with an inner shadow: its
	 * getShadow(dist, true) passes `true` as `inner`, though it names the parameter knockout.
	 * shortcut: knockout and hideObject draw as a plain shadow, since upstream sets neither; draw them if game code does.
	 */
	[CSS_FILTER](): string {
		const rad = (this.angle * Math.PI) / 180;
		const dx = Math.round(Math.cos(rad) * this.distance * 100) / 100;
		const dy = Math.round(Math.sin(rad) * this.distance * 100) / 100;
		const c = this.color >>> 0;
		const a = Math.min(1, this.alpha * this.strength);
		const blur = (this.blurX + this.blurY) / 4;
		if (this.inner) return `url(#${innerShadow(dx, dy, blur / 2, c, a)})`;
		return `drop-shadow(${dx}px ${dy}px ${blur}px rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a}))`;
	}
}
