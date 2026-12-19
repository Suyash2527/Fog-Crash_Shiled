import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { CountTo } from './CountTo'

export function Pill({ primary = false, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return <button type="button" className={`pill ${primary ? 'pill--primary' : ''} ${className}`} {...props} />
}

export function NumberStat({ value, unit, className = '', animate = true }: { value: string | number; unit?: string; className?: string; animate?: boolean }) {
  return <span className={`number-stat ${className}`}>
    {typeof value === 'number' && animate ? <CountTo value={value} /> : value}
    {unit && <span className="number-stat__unit">{unit}</span>}
  </span>
}

export function AlertIcon() {
  return <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3 22 21H2L12 3Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /><path d="M12 9v5m0 3v1" stroke="currentColor" strokeWidth="2" /></svg>
}

export function AlertItem({ children, lead = false }: { children: ReactNode; lead?: boolean }) {
  return <div className={`alert-item ${lead ? 'alert-item--lead' : ''}`}>{children}</div>
}

