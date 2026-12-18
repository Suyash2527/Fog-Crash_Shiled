import { type Photo, unsplashLink, userLink } from './photos'

export function PhotoCredit({ p, className = '' }: { p: Photo; className?: string }) {
  return (
    <p className={`credit num ${className}`}>
      Photo: <a href={userLink(p)} target="_blank" rel="noreferrer">{p.name}</a> on{' '}
      <a href={unsplashLink} target="_blank" rel="noreferrer">Unsplash</a>
    </p>
  )
}
