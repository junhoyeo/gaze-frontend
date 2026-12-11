/*
 * Figma-style glass for HTML elements: an SVG filter fed by displacement, specular
 * and inner light maps that are drawn on a canvas from a rounded-rectangle SDF.
 *
 * Ported from Holybasil/figma-glass-effect by Holybasil (Yvaine):
 *   https://github.com/Holybasil/figma-glass-effect (main, commit 3a04533)
 *   src/components/GlassCardWithSvgInnerShadow/GlassFilterSvgWithInnerShadow.tsx
 *   src/components/GlassCardWithSvgInnerShadow/index.tsx
 * Write-up: https://yvainee.com/blog/implementing-figmas-glass-effect-with-svg-filters
 * The repository has no license file. Keep this attribution.
 *
 * The map generators, the refraction model and the filter graph are the library's.
 * The React wrapper (useId, useMemo, useLayoutEffect) became mountGlass() below, and
 * two things were added:
 * - Length parameters are multiplied by the element's --glass-unit, so the glass
 *   keeps its look when the page scales the element down.
 * - Only Chromium applies an SVG filter in backdrop-filter. WebKit drops the whole
 *   property (https://bugs.webkit.org/show_bug.cgi?id=245510) and so does Gecko for
 *   filters that use feImage or feDisplacementMap
 *   (https://bugzilla.mozilla.org/show_bug.cgi?id=1961378). There the same filter
 *   runs as a plain filter on a copy of the backdrop: the page background colour
 *   and the image named by data-glass-backdrop, drawn where they sit on the page.
 */

export interface GlassParams {
	/** Light direction in degrees, in the library's convention. */
	lightAngle: number;
	/** Opacity of the specular highlight, 0 to 1. */
	lightIntensity: number;
	/** 0 to 100; maps to an index of refraction of 1 to 5 and a glass thickness of 10 to 200 px. */
	refraction: number;
	/** Width of the refracting bezel in px. */
	depth: number;
	/** Background blur (feGaussianBlur stdDeviation) in px. */
	frost: number;
	/** 0 to 100; how far the red and blue channels split at the bezel. */
	dispersion: number;
}

const SURFACE_FN = (x: number) => Math.pow(1 - Math.pow(1 - x, 4), 0.25);

function calculateRefractionProfile(glassThickness: number, depth: number, ior: number, samples = 128): Float64Array {
	const eta = 1 / ior;
	function refract(nx: number, ny: number): [number, number] | null {
		const dot = ny;
		const k = 1 - eta * eta * (1 - dot * dot);
		if (k < 0) return null;
		const sq = Math.sqrt(k);
		return [-(eta * dot + sq) * nx, eta - (eta * dot + sq) * ny];
	}
	const profile = new Float64Array(samples);
	for (let i = 0; i < samples; i++) {
		const x = i / samples;
		const y = SURFACE_FN(x);
		const dx = x < 1 ? 0.0001 : -0.0001;
		const y2 = SURFACE_FN(x + dx);
		const deriv = (y2 - y) / dx;
		const mag = Math.sqrt(deriv * deriv + 1);
		const ref = refract(-deriv / mag, -1 / mag);
		if (!ref) {
			profile[i] = 0;
			continue;
		}
		profile[i] = ref[0] * ((y * depth + glassThickness) / ref[1]);
	}
	return profile;
}

// Refractive: full-perimeter displacement using roundedRectSDF
function generateDisplacementMap(
	w: number,
	h: number,
	radius: number,
	depth: number,
	profile: Float64Array,
	maxDisp: number,
): string {
	const c = document.createElement('canvas');
	c.width = w;
	c.height = h;
	const ctx = c.getContext('2d')!;
	const img = ctx.createImageData(w, h);
	const d = img.data;
	for (let i = 0; i < d.length; i += 4) {
		d[i] = 128;
		d[i + 1] = 128;
		d[i + 2] = 0;
		d[i + 3] = 255;
	}
	const S = profile.length;
	for (let y1 = 0; y1 < h; y1++) {
		for (let x1 = 0; x1 < w; x1++) {
			const { dist, nx, ny } = roundedRectSDF(x1, y1, w, h, radius);

			// Outside the shape
			if (dist > 1) continue;

			const fromEdge = -dist;
			if (fromEdge >= depth) continue;

			// Anti-aliasing at outer edge (1px feather)
			const op = dist > 0 ? 1 - dist : 1;

			if (fromEdge <= 0 && op <= 0) continue;

			const bi = Math.min(((Math.max(0, fromEdge) / depth) * S) | 0, S - 1);
			const disp = profile[bi] || 0;
			const dX = (-nx * disp) / maxDisp;
			const dY = (-ny * disp) / maxDisp;
			const idx = (y1 * w + x1) * 4;
			d[idx] = (128 + dX * 127 * op + 0.5) | 0;
			d[idx + 1] = (128 + dY * 127 * op + 0.5) | 0;
		}
	}
	ctx.putImageData(img, 0, 0);
	return c.toDataURL();
}

// Highlight: full-perimeter specular using roundedRectSDF
function generateSpecularMap(w: number, h: number, radius: number, depth: number, angle = -Math.PI / 4): string {
	const c = document.createElement('canvas');
	c.width = w;
	c.height = h;
	const ctx = c.getContext('2d')!;
	const img = ctx.createImageData(w, h);
	const d = img.data;
	d.fill(0);
	const sv = [Math.cos(angle), Math.sin(angle)];
	for (let y1 = 0; y1 < h; y1++) {
		for (let x1 = 0; x1 < w; x1++) {
			const { dist, nx, ny } = roundedRectSDF(x1, y1, w, h, radius);

			if (dist > 1) continue;

			const fromEdge = -dist;
			if (fromEdge >= depth) continue;

			const op = dist > 0 ? 1 - dist : 1;
			if (op <= 0) continue;

			// Flip ny for screen-to-math Y convention
			const dot = Math.abs(nx * sv[0] + -ny * sv[1]);
			const edge = Math.sqrt(Math.max(0, 1 - (1 - Math.max(0, fromEdge)) ** 2));
			const coeff = dot * edge;
			const alpha = (255 * Math.pow(coeff, 1.5) * op) | 0;
			const idx = (y1 * w + x1) * 4;
			d[idx] = 255;
			d[idx + 1] = 255;
			d[idx + 2] = 255;
			d[idx + 3] = alpha;
		}
	}
	ctx.putImageData(img, 0, 0);
	return c.toDataURL();
}

// Rounded rect SDF: returns distance to boundary (negative = inside)
// and outward-pointing normal at the closest boundary point
function roundedRectSDF(px: number, py: number, w: number, h: number, r: number): { dist: number; nx: number; ny: number } {
	const x = px - w / 2;
	const y = py - h / 2;
	const bx = w / 2 - r;
	const by = h / 2 - r;
	const dx = Math.abs(x) - bx;
	const dy = Math.abs(y) - by;

	if (dx <= 0 && dy <= 0) {
		// Inside inner rect: closest point is on a straight side
		if (-dx < -dy) {
			return { dist: dx - r, nx: x > 0 ? 1 : -1, ny: 0 };
		}
		return { dist: dy - r, nx: 0, ny: y > 0 ? 1 : -1 };
	}
	if (dx > 0 && dy > 0) {
		// Corner region
		const cd = Math.sqrt(dx * dx + dy * dy);
		const inv = cd > 0 ? 1 / cd : 0;
		return {
			dist: cd - r,
			nx: dx * inv * Math.sign(x),
			ny: dy * inv * Math.sign(y),
		};
	}
	// Along a straight side outside inner rect in one axis
	if (dx > dy) {
		return { dist: dx - r, nx: x > 0 ? 1 : -1, ny: 0 };
	}
	return { dist: dy - r, nx: 0, ny: y > 0 ? 1 : -1 };
}

// refraction 0-100 -> IOR [1,5] + glassThickness [10,200]
function refractionToParams(refraction: number): { ior: number; glassThickness: number } {
	const t = refraction / 100;
	return { ior: 1 + t * 4, glassThickness: 10 + t * 190 };
}

// Inner shadow (top-left dark) + inner highlight (bottom-right bright)
function generateInnerLightMap(
	w: number,
	h: number,
	radius: number,
	angle = (-3 * Math.PI) / 4,
): { shadowUrl: string; highlightUrl: string } {
	const sCvs = document.createElement('canvas');
	sCvs.width = w;
	sCvs.height = h;
	const sCtx = sCvs.getContext('2d')!;
	const sImg = sCtx.createImageData(w, h);
	const sd = sImg.data;
	sd.fill(0);

	const hCvs = document.createElement('canvas');
	hCvs.width = w;
	hCvs.height = h;
	const hCtx = hCvs.getContext('2d')!;
	const hImg = hCtx.createImageData(w, h);
	const hd = hImg.data;
	hd.fill(0);

	// Convert angle from math y-up convention (same as generateSpecularMap) to
	// screen y-down convention used by roundedRectSDF normals: negate sin component
	const lightDir = [Math.cos(angle), -Math.sin(angle)];
	const band = 20;

	for (let y1 = 0; y1 < h; y1++) {
		for (let x1 = 0; x1 < w; x1++) {
			const { dist, nx, ny } = roundedRectSDF(x1, y1, w, h, radius);

			// Outside the shape
			if (dist > 0) continue;

			// Distance from boundary inward
			const fromEdge = -dist;
			if (fromEdge >= band) continue;

			const fade = 1 - fromEdge / band;

			// dot < 0: normal opposes light travel -> edge faces the light source -> shadow
			// dot > 0: normal aligns with light travel -> edge faces away -> highlight
			const dot = nx * lightDir[0] + ny * lightDir[1];

			const idx = (y1 * w + x1) * 4;

			if (dot < 0) {
				// Faces light (top-left edges) -> dark inner shadow
				const alpha = Math.min(255, (255 * -dot * fade * fade * 0.1) | 0);
				sd[idx + 3] = alpha; // black pixel
			} else if (dot > 0) {
				// Faces away (bottom-right edges) -> bright highlight
				const alpha = Math.min(255, (255 * dot * fade * fade * 0.2) | 0);
				hd[idx] = 255;
				hd[idx + 1] = 255;
				hd[idx + 2] = 255;
				hd[idx + 3] = alpha; // white pixel
			}
		}
	}

	sCtx.putImageData(sImg, 0, 0);
	hCtx.putImageData(hImg, 0, 0);
	return { shadowUrl: sCvs.toDataURL(), highlightUrl: hCvs.toDataURL() };
}

const SPEC_SAT = 4;

/**
 * The library's GlassFilterSvgWithInnerShadow (with overLight off) as SVG markup.
 * `unit` is the element's --glass-unit in px; depth, frost and the glass thickness
 * are multiplied by it.
 */
function glassFilterMarkup(
	filterId: string,
	width: number,
	height: number,
	borderRadius: number,
	p: GlassParams,
	unit: number,
): string {
	const lightAngle = (p.lightAngle * Math.PI) / 180;
	const { ior, glassThickness } = refractionToParams(p.refraction);
	const clampedDepth = Math.min(p.depth * unit, Math.min(width, height) / 2 - 1);
	const profile = calculateRefractionProfile(glassThickness * unit, clampedDepth, ior, 128);
	const maxDisp = Math.max(...Array.from(profile).map(Math.abs)) || 1;
	const dispUrl = generateDisplacementMap(width, height, borderRadius, clampedDepth, profile, maxDisp);
	const specUrl = generateSpecularMap(width, height, borderRadius, clampedDepth * 2.5, lightAngle);
	const { shadowUrl, highlightUrl } = generateInnerLightMap(width, height, borderRadius, lightAngle);
	const scale = maxDisp;
	const image = (href: string, result: string) =>
		`<feImage href="${href}" x="0" y="0" width="${width}" height="${height}" result="${result}"/>`;
	const displacement =
		p.dispersion > 0
			? `
				<feColorMatrix in="blurred_source" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="src_r"/>
				<feColorMatrix in="blurred_source" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="src_g"/>
				<feColorMatrix in="blurred_source" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="src_b"/>
				<feDisplacementMap in="src_r" in2="disp_map" scale="${scale * (1 + (p.dispersion / 100) * 0.15)}" xChannelSelector="R" yChannelSelector="G" result="disp_r"/>
				<feDisplacementMap in="src_g" in2="disp_map" scale="${scale}" xChannelSelector="R" yChannelSelector="G" result="disp_g"/>
				<feDisplacementMap in="src_b" in2="disp_map" scale="${scale * (1 - (p.dispersion / 100) * 0.15)}" xChannelSelector="R" yChannelSelector="G" result="disp_b"/>
				<feBlend in="disp_r" in2="disp_g" mode="screen" result="disp_rg"/>
				<feBlend in="disp_rg" in2="disp_b" mode="screen" result="displaced"/>`
			: `
				<feDisplacementMap in="blurred_source" in2="disp_map" scale="${scale}" xChannelSelector="R" yChannelSelector="G" result="displaced"/>`;
	return `
		<filter id="${filterId}" x="0%" y="0%" width="100%" height="100%">
			<feGaussianBlur in="SourceGraphic" stdDeviation="${p.frost * unit}" result="blurred_source"/>
			${image(dispUrl, 'disp_map')}
			${displacement}
			<feColorMatrix in="displaced" type="saturate" values="${SPEC_SAT}" result="displaced_sat"/>
			${image(specUrl, 'spec_layer')}
			<feComposite in="displaced_sat" in2="spec_layer" operator="in" result="spec_masked"/>
			<feComponentTransfer in="spec_layer" result="spec_faded">
				<feFuncA type="linear" slope="${p.lightIntensity}"/>
			</feComponentTransfer>
			<feBlend in="spec_masked" in2="displaced" mode="normal" result="with_sat"/>
			<feBlend in="spec_faded" in2="with_sat" mode="screen" result="glass_base"/>
			${image(shadowUrl, 'inner_shadow')}
			<feComponentTransfer in="inner_shadow" result="inner_shadow_faded">
				<feFuncA type="linear" slope="0.3"/>
			</feComponentTransfer>
			<feBlend in="inner_shadow_faded" in2="glass_base" mode="normal" result="with_shadow"/>
			${image(highlightUrl, 'inner_highlight')}
			<feComponentTransfer in="inner_highlight" result="inner_highlight_faded">
				<feFuncA type="linear" slope="0.25"/>
			</feComponentTransfer>
			<feBlend in="inner_highlight_faded" in2="with_shadow" mode="screen"/>
		</filter>`;
}

type UserAgentDataNavigator = Navigator & { userAgentData?: { brands: { brand: string }[] } };

const backdropFilterWorks =
	(navigator as UserAgentDataNavigator).userAgentData?.brands.some(({ brand }) => brand === 'Chromium') ?? false;

let filterCount = 0;

/**
 * Gives `el` its own glass filter and regenerates it whenever the element's size
 * changes, like the library's GlassCardWithSvgInnerShadow. Glass.astro styles the
 * element: the filter goes on its ::after layer, the tint on its ::before layer.
 */
export function mountGlass(el: HTMLElement, params: GlassParams) {
	const filterId = `figma-glass-${++filterCount}`;
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	svg.setAttribute('width', '0');
	svg.setAttribute('height', '0');
	svg.setAttribute('aria-hidden', 'true');
	svg.setAttribute('color-interpolation-filters', 'sRGB');
	svg.style.position = 'absolute';
	svg.style.overflow = 'hidden';
	el.append(svg);
	el.style.setProperty('--glass-filter', `url(#${filterId})`);
	el.dataset.glassMode = backdropFilterWorks ? 'backdrop' : 'copy';

	const backdrop = el.dataset.glassBackdrop ? document.querySelector<HTMLImageElement>(el.dataset.glassBackdrop) : null;
	let renderedSize = '';

	const render = () => {
		const box = el.getBoundingClientRect();
		const style = getComputedStyle(el);
		const width = Math.round(box.width);
		const height = Math.round(box.height);
		const borderRadius = Math.round(parseFloat(style.borderRadius) || 0);
		const unit = parseFloat(style.getPropertyValue('--glass-unit')) || 1;
		if (width === 0 || height === 0) return;

		const size = `${width} ${height} ${borderRadius} ${unit}`;
		if (size !== renderedSize) {
			renderedSize = size;
			svg.innerHTML = glassFilterMarkup(filterId, width, height, borderRadius, params, unit);
		}

		if (!backdropFilterWorks && backdrop?.currentSrc) {
			const image = backdrop.getBoundingClientRect();
			const page = getComputedStyle(document.body).backgroundColor;
			el.style.setProperty(
				'--glass-backdrop',
				`url("${backdrop.currentSrc}") ${image.left - box.left}px ${image.top - box.top}px / ${image.width}px ${image.height}px no-repeat ${page}`,
			);
		}
	};

	new ResizeObserver(render).observe(el);
	backdrop?.addEventListener('load', render);
}
