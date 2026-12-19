// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
/*
 * Download/upload chart: download as a soft filled curve, upload as a quiet
 * grey line, gaps where the box had no reading, and a readout that follows
 * the pointer (or a tap on a phone). points: [ [ time s, down bit/s, up bit/s ] ],
 * step: seconds between points (a longer jump is drawn as a gap); avg:
 * seconds per drawn point, so 24 h of minutes reads as a calm line.
 */
import { h } from './ui.js';

const W = 600, H = 120;

/* bit/s, as speed tests and ISP plans say it */
export function mbps(b) {
	if (b == null) return '—';
	return b < 1e6 ? `${Math.round(b / 1e3)} kbps` : `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} Mbps`;
}

/* a round axis top: 1, 2, 5, 10, 20, 50 … Mbps */
function top(max) {
	for (let e = 1e6; ; e *= 10)
		for (const m of [ 1, 2, 5 ])
			if (m * e >= max) return m * e;
}

/* averages over avg-second buckets: [ time, down, up ] */
function bucket(points, avg) {
	if (!avg) return points;
	const out = new Map();
	for (const [ t, d, u ] of points) {
		const k = Math.floor(t / avg), b = out.get(k) || [ 0, 0, 0, 0 ];
		out.set(k, [ b[0] + t, b[1] + d, b[2] + u, b[3] + 1 ]);
	}
	return [ ...out.values() ].map(([ t, d, u, n ]) => [ t / n, d / n, u / n ]);
}

/* a smooth path through the points: straight to the first, then curves through midpoints */
function curve(xy) {
	if (xy.length < 3) return xy.map(([ x, y ], i) => `${i ? 'L' : 'M'}${x},${y}`).join('');
	let d = `M${xy[0][0]},${xy[0][1]}`;
	for (let i = 1; i < xy.length - 1; i++)
		d += `Q${xy[i][0]},${xy[i][1]} ${((xy[i][0] + xy[i + 1][0]) / 2).toFixed(1)},${((xy[i][1] + xy[i + 1][1]) / 2).toFixed(1)}`;
	return d + `L${xy.at(-1)[0]},${xy.at(-1)[1]}`;
}

export function trafficChart(raw, step, { from, to, avg } = {}) {
	const points = bucket(raw, avg), gap = Math.max(step, avg || 0) * 2.5;
	to ??= points.at(-1)?.[0] ?? Date.now() / 1000;
	from ??= points[0]?.[0] ?? to - step;
	const max = top(Math.max(1, ...points.map(p => Math.max(p[1] || 0, p[2] || 0)))), span = Math.max(to - from, step);
	const X = t => +((t - from) / span * W).toFixed(1), Y = v => +(H - (v || 0) / max * (H - 4)).toFixed(1);

	const runs = [];
	points.forEach((p, i) => {
		if (!i || p[0] - points[i - 1][0] > gap) runs.push([]);
		runs.at(-1).push(p);
	});
	const path = k => runs.map(r => curve(r.map(p => [ X(p[0]), Y(p[k]) ]))).join('');
	const area = runs.map(r => curve(r.map(p => [ X(p[0]), Y(p[1]) ])) + `L${X(r.at(-1)[0])},${H}L${X(r[0][0])},${H}Z`).join('');

	const box = h('div', { class: 'relative h-28 sm:h-32 touch-pan-y' });
	box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="absolute inset-0 w-full h-full overflow-visible" role="img" aria-label="Download and upload">` +
		`<line x1="0" x2="${W}" y1="${Y(max)}" y2="${Y(max)}" stroke="currentColor" stroke-opacity=".08" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>` +
		`<line x1="0" x2="${W}" y1="${H}" y2="${H}" stroke="currentColor" stroke-opacity=".15" vector-effect="non-scaling-stroke"/>` +
		`<path d="${area}" fill="var(--color-primary)" fill-opacity=".14"/>` +
		`<path d="${path(1)}" fill="none" stroke="var(--color-primary)" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>` +
		`<path d="${path(2)}" fill="none" stroke="currentColor" stroke-opacity=".45" stroke-width="1.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>` +
		`<line class="aw-cursor" y1="0" y2="${H}" stroke="currentColor" stroke-opacity=".35" vector-effect="non-scaling-stroke" visibility="hidden"/></svg>`;
	box.append(h('span', { class: 'absolute left-0 top-0 -translate-y-full pb-0.5 text-xs opacity-50 tabular-nums' }, mbps(max)));

	const tip = h('div', { class: 'absolute top-0 z-10 hidden rounded-box bg-base-100 border border-base-300 px-2.5 py-1.5 text-xs tabular-nums whitespace-nowrap pointer-events-none' });
	box.append(tip);
	const cursor = box.querySelector('.aw-cursor');
	const show = e => {
		if (!points.length) return;
		const r = box.getBoundingClientRect(), t = from + (e.clientX - r.left) / r.width * span;
		const p = points.reduce((a, b) => Math.abs(b[0] - t) < Math.abs(a[0] - t) ? b : a), x = X(p[0]);
		cursor.setAttribute('x1', x); cursor.setAttribute('x2', x); cursor.setAttribute('visibility', 'visible');
		tip.replaceChildren(h('div', { class: 'opacity-60' }, new Date(p[0] * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: span < 3600 ? '2-digit' : undefined })),
			h('div', {}, h('span', { class: 'text-primary' }, '↓ '), mbps(p[1])), h('div', { class: 'opacity-70' }, '↑ ', mbps(p[2])));
		tip.classList.remove('hidden');
		tip.style.cssText = x > W * 0.6 ? `right:${100 - x / W * 100}%;margin-right:8px` : `left:${x / W * 100}%;margin-left:8px`;
	};
	box.addEventListener('pointermove', show);
	box.addEventListener('pointerdown', show);
	box.addEventListener('pointerleave', () => { tip.classList.add('hidden'); cursor.setAttribute('visibility', 'hidden'); });

	const at = t => new Date(t * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
	return h('div', { class: 'pt-4' }, box,
		h('div', { class: 'flex justify-between text-xs opacity-50 tabular-nums mt-1' }, h('span', {}, at(from)), h('span', {}, 'now')));
}
