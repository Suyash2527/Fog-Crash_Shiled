// Photographs from Unsplash, hotlinked from images.unsplash.com as the Unsplash API guidelines ask,
// with each photographer credited and linked where the photo appears and in the footer.
// Downloads were registered through the Unsplash API when these were chosen.
const UTM = 'utm_source=fog_crash_shield&utm_medium=referral'

export type Photo = { base: string; name: string; user: string; page: string; alt: string }

const photo = (id: string, ixid: string, name: string, user: string, slug: string, alt: string): Photo => ({
  base: `https://images.unsplash.com/${id}?ixid=${ixid}&ixlib=rb-4.1.0`,
  name,
  user,
  page: `https://unsplash.com/photos/${slug}`,
  alt,
})

export const PHOTOS = {
  highway: photo(
    'photo-1707258686278-41b258d7015b',
    'M3wxMDE3MjIwfDB8MXxzZWFyY2h8MXx8Zm9nZ3klMjBoaWdod2F5JTIwYXQlMjBuaWdodHxlbnwwfDB8fHwxNzk3NTI4NDgzfDI',
    'Sergei Gussev',
    'sergei_gussev',
    'ILIb02NIWJc',
    'A highway at night in thick fog, street lights fading into the haze',
  ),
  truck: photo(
    'photo-1760127831098-6a75c69ee79c',
    'M3wxMDE3MjIwfDB8MXxzZWFyY2h8N3x8Zm9nZ3klMjBoaWdod2F5JTIwYXQlMjBuaWdodHxlbnwwfDB8fHwxNzk3NTI4NDgzfDI',
    'paws and prints',
    'paws_and_prints',
    'lz0guF9OVxU',
    'The headlights of a truck at night',
  ),
  street: photo(
    'photo-1634461909815-fbfe910c162c',
    'M3wxMDE3MjIwfDB8MXxzZWFyY2h8Mnx8Zm9nZ3klMjBoaWdod2F5JTIwYXQlMjBuaWdodHxlbnwwfDB8fHwxNzk3NTI4NDgzfDI',
    'Daniil Onischenko',
    'flyvk',
    '3C6DIGvZfEw',
    'A road at night where fog swallows the street lights',
  ),
} as const

export const src = (p: Photo, w: number, q = 72) => `${p.base}&w=${w}&q=${q}&fm=jpg&fit=crop&auto=format`
export const srcSet = (p: Photo, widths = [640, 1080, 1600, 2400]) => widths.map((w) => `${src(p, w)} ${w}w`).join(', ')
export const userLink = (p: Photo) => `https://unsplash.com/@${p.user}?${UTM}`
export const unsplashLink = `https://unsplash.com/?${UTM}`

