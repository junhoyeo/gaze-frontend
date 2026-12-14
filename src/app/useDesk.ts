import { useCallback, useEffect, useState } from 'react';
import { markets, contracts } from './catalog';
import { loadAccount, newAccount, type Account } from './trading';

const key = 'gaze.practice.v1';
interface Profile {
	account: Account;
	saved: string[];
}
const initial = (): Profile => ({ account: newAccount(), saved: [] });

function read(): Profile {
	const text = localStorage.getItem(key);
	if (!text) return initial();
	let stored;
	try {
		stored = JSON.parse(text);
	} catch {
		return initial();
	}
	return {
		account: loadAccount(JSON.stringify(stored?.account) ?? null, contracts),
		saved: markets.filter((m) => Array.isArray(stored?.saved) && stored.saved.includes(m.slug)).map((m) => m.slug),
	};
}

export function useDesk() {
	const [profile, setProfile] = useState<Profile>(initial);
	const [ready, setReady] = useState(false);
	const [unsaved, setUnsaved] = useState(false);
	const [toast, setToast] = useState('');
	const notify = useCallback((message: string) => setToast(message), []);
	useEffect(() => {
		if (!toast) return;
		const id = window.setTimeout(() => setToast(''), 3000);
		return () => clearTimeout(id);
	}, [toast]);
	useEffect(() => {
		function refresh() {
			try {
				setProfile(read());
			} catch {
				setUnsaved(true);
			}
		}
		refresh();
		setReady(true);
		function onStorage(e: StorageEvent) {
			if (e.key === key || e.key === null) refresh();
		}
		function onShow(event: PageTransitionEvent) {
			if (event.persisted) refresh();
		}
		window.addEventListener('storage', onStorage);
		window.addEventListener('pageshow', onShow);
		return () => {
			window.removeEventListener('storage', onStorage);
			window.removeEventListener('pageshow', onShow);
		};
	}, []);

	function update(apply: (latest: Profile) => Profile) {
		let latest = profile;
		try {
			if (!unsaved) latest = read();
		} catch {
			setUnsaved(true);
		}
		const next = apply(latest);
		try {
			localStorage.setItem(key, JSON.stringify(next));
			setUnsaved(false);
		} catch {
			setUnsaved(true);
		}
		setProfile(next);
	}
	function changeAccount(action: (latest: Account) => Account) {
		update((p) => ({ ...p, account: action(p.account) }));
	}
	function toggleSaved(slug: string) {
		update((p) => {
			const removing = p.saved.includes(slug);
			notify(removing ? 'Removed from watchlist' : 'Added to watchlist');
			return { ...p, saved: removing ? p.saved.filter((id) => id !== slug) : [...p.saved, slug] };
		});
	}
	return { ...profile, ready, unsaved, toast, notify, changeAccount, toggleSaved };
}

export type Desk = ReturnType<typeof useDesk>;
