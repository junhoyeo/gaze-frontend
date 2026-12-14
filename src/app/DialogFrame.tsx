import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

/** One focus-trapped native dialog surface for both execution modes. */
export function DialogFrame({ title, close, children, className = '', closeLabel = 'Close' }: {
	title: string; close: () => void; children: ReactNode; className?: string; closeLabel?: string;
}) {
	const ref = useRef<HTMLDialogElement>(null);
	useLayoutEffect(() => {
		const el = ref.current!;
		const prior = document.activeElement as HTMLElement | null;
		el.showModal();
		el.querySelector<HTMLInputElement>('[data-focus]')?.focus();
		return () => {
			el.close();
			const visible = (node: HTMLElement | null): node is HTMLElement => !!node?.isConnected && node.getClientRects().length > 0 && !node.closest('dialog:not([open])');
			if (visible(prior)) prior.focus();
			else Array.from(document.querySelectorAll<HTMLElement>('[data-dialog-return]')).find(visible)?.focus();
		};
	}, []);
	return <dialog ref={ref} aria-label={title} className={`modal ${className}`} onCancel={event => { event.preventDefault(); close(); }} onClick={event => { if (event.target === event.currentTarget) close(); }}>
		<div className="modal-body"><div className="modal-head"><h2>{title}</h2><button type="button" className="icon-btn" aria-label={closeLabel} onClick={close}><X /></button></div>{children}</div>
	</dialog>;
}
