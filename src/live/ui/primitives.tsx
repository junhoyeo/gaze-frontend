import { useEffect, useRef, type ReactNode } from 'react';
import { X, ArrowUpRight, LoaderCircle } from 'lucide-react';
import { formatUnits } from '../core/amounts';

export function amount(raw: bigint | null | undefined, suffix = ''): string {
	return raw == null ? 'Unavailable' : `${formatUnits(raw)}${suffix ? ` ${suffix}` : ''}`;
}
export function short(value: string, edge = 7): string {
	return value.length <= edge * 2 + 3 ? value : `${value.slice(0, edge)}…${value.slice(-edge)}`;
}
export function timestamp(seconds: bigint): string {
	if (seconds <= 0n) return 'No lock';
	if (seconds > 8_640_000_000_000n) return seconds.toString() + ' (Unix seconds)';
	return new Date(Number(seconds) * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
export function errorText(error: unknown): string { return error instanceof Error ? error.message : String(error); }

export function Panel({ title, eyebrow, children, className = '' }: { title?: string; eyebrow?: string; children: ReactNode; className?: string }) {
	return <section className={'live-panel ' + className}>{(title || eyebrow) && <header>{eyebrow && <p className="eyebrow">{eyebrow}</p>}{title && <h2>{title}</h2>}</header>}{children}</section>;
}
export function Empty({ title, children, icon }: { title: string; children: ReactNode; icon?: ReactNode }) {
	return <div className="live-empty">{icon && <span className="live-empty-icon">{icon}</span>}<h2>{title}</h2><div>{children}</div></div>;
}
export function Busy({ children = 'Reading the chain…' }: { children?: ReactNode }) {
	return <p className="live-loading" role="status"><LoaderCircle size={18} className="live-spin" />{children}</p>;
}
export function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
	return <div className={'live-notice ' + (error ? 'live-error' : '')} role={error ? 'alert' : 'status'}>{children}</div>;
}
export function Metric({ label, value, detail }: { label: string; value: ReactNode; detail?: ReactNode }) {
	return <div className="live-metric"><dt>{label}</dt><dd>{value}{detail && <small>{detail}</small>}</dd></div>;
}
export function External({ href, children }: { href: string; children: ReactNode }) {
	return <a href={href} target="_blank" rel="noreferrer" className="live-external">{children}<ArrowUpRight size={14} aria-hidden="true" /></a>;
}
export function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
	const ref = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		const prior = document.activeElement as HTMLElement | null;
		ref.current?.showModal();
		return () => { ref.current?.close(); prior?.focus(); };
	}, []);
	return <dialog className="live-dialog" ref={ref} aria-label={title} onCancel={close} onClick={e => { if (e.target === e.currentTarget) close(); }}>
		<div className="live-dialog-body"><header><h2>{title}</h2><button className="icon-btn" type="button" onClick={close} aria-label="Close dialog"><X /></button></header>{children}</div>
	</dialog>;
}
