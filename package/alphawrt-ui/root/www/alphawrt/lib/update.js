// SPDX-License-Identifier: GPL-2.0-only
// Copyright (C) 2026 Razman Zaidi
/*
 * Is a newer release out? This browser asks GitHub (the box doesn't), once a
 * day at most, for the latest release of the repository in the build's
 * HOME_URL. A build without one is never told about another model's release.
 */
import { call, limit } from './rpc.js';

const KEY = 'alphawrt-latest', DAY = 86400e3;
const parse = v => /(\d+)\.(\d+)\.(\d+)(-\S+)?$/.exec(v || '');

/* 0.7.0-test8 is older than 0.7.0, which is older than 0.7.1 */
export function newer(tag, have) {
	const a = parse(tag), b = parse(have);
	if (!a || !b) return false;
	for (let i = 1; i < 4; i++)
		if (+a[i] != +b[i]) return +a[i] > +b[i];
	return !a[4] && !!b[4];
}

/* { version, url } of a release newer than have, or null */
export async function update(have) {
	const os = (await call('file', 'read', { path: '/etc/os-release' }).catch(() => ({}))).data || '';
	const repo = /^HOME_URL="https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)\/?"$/m.exec(os)?.[1];
	if (!repo) return null;
	let r = null;
	try { r = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
	if (r?.repo != repo || !(Math.abs(Date.now() - r.at) < DAY)) {
		const tag = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { signal: limit(8000) })
			.then(x => x.json()).then(j => parse(j.tag_name) ? j.tag_name : null, () => {});
		/* null: no release yet. undefined: no answer, ask again in an hour */
		r = { repo, at: Date.now() - (tag === undefined ? DAY - 3600e3 : 0), tag: tag || (r?.repo == repo ? r.tag : null) };
		try { localStorage.setItem(KEY, JSON.stringify(r)); } catch (e) {}
	}
	return newer(r.tag, have) ? { version: r.tag.replace(/^v/, ''), url: `https://github.com/${repo}/releases/latest` } : null;
}
