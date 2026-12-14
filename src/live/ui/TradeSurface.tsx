import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, X } from 'lucide-react';

/** Move one mounted ticket between the desktop column and native mobile sheet. */
export function TradeSurface({ children, open, onOpenChange, reviewing, summary }: {
	children: ReactNode; open: boolean; onOpenChange: (open: boolean) => void; reviewing: boolean; summary: ReactNode;
}) {
	const [host, setHost] = useState<HTMLDivElement | null>(null);
	const [mobile, setMobile] = useState(false);
	const desktopRef = useRef<HTMLDivElement>(null);
	const mobileRef = useRef<HTMLDivElement>(null);
	const dialogRef = useRef<HTMLDialogElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const closeRef = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		const node = document.createElement('div'); node.className = 'live-ticket-host'; setHost(node);
		const media = window.matchMedia('(max-width: 940px)');
		const change = () => setMobile(media.matches);
		change(); media.addEventListener('change', change);
		return () => { media.removeEventListener('change', change); node.remove(); };
	}, []);
	useLayoutEffect(() => {
		if (!host) return;
		const focused = document.activeElement as HTMLElement | null;
		const focusedInTicket = !!focused && host.contains(focused);
		const destination = mobile ? mobileRef.current : desktopRef.current;
		if (destination && host.parentNode !== destination) destination.appendChild(host);
		const dialog = dialogRef.current;
		if (!dialog) return;
		if (mobile && open && !reviewing) {
			if (!dialog.open) { dialog.showModal(); closeRef.current?.focus(); }
		} else if (dialog.open) {
			dialog.close();
			if (mobile && !reviewing) triggerRef.current?.focus();
			else if (!reviewing && !focusedInTicket) host.querySelector<HTMLInputElement>('input')?.focus();
		}
		if (!mobile && !reviewing && focusedInTicket) focused?.focus();
	}, [host, mobile, open, reviewing]);
	useEffect(() => { if (reviewing && open) onOpenChange(false); }, [reviewing, open, onOpenChange]);
	return <>
		<aside className="live-trade-column" aria-label="Live trade ticket"><div ref={desktopRef} /></aside>
		<div className="mobile-tray live-mobile-tray"><div><span>Live market</span><strong>{summary}</strong></div><button ref={triggerRef} type="button" data-dialog-return onClick={() => onOpenChange(true)} aria-haspopup="dialog">Trade <ArrowRight size={17} /></button></div>
		<dialog ref={dialogRef} className="modal live-trade-sheet" aria-label="Live trade ticket" onCancel={event => { event.preventDefault(); onOpenChange(false); }} onClick={event => { if (event.target === event.currentTarget) onOpenChange(false); }}>
			<div className="live-sheet-heading"><span>Place an order</span><button ref={closeRef} type="button" className="icon-btn" aria-label="Close trade ticket" onClick={() => onOpenChange(false)}><X /></button></div>
			<div ref={mobileRef} />
		</dialog>
		{host && createPortal(children, host)}
	</>;
}
