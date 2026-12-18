// One nav for every page, so the three screens always read as one product and the current page is
// marked the same way everywhere.
import { NavLink } from 'react-router-dom'

const LINKS = [
  { to: '/', label: 'Control room', end: true },
  { to: '/drive', label: 'Driver screen', end: false },
  { to: '/story', label: 'Story', end: false },
] as const

export function SiteNav({ className = '' }: { className?: string }) {
  return (
    <nav aria-label="Pages" className={`site-nav ${className}`}>
      {LINKS.map((l) => (
        <NavLink key={l.to} to={l.to} end={l.end} viewTransition className={({ isActive }) => `site-nav__link${isActive ? ' is-current' : ''}`}>
          {l.label}
        </NavLink>
      ))}
    </nav>
  )
}
