import { randomUUID } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { artists, albums, tracks } from './catalog.mjs'

export function fixtureRepository() {
  const comments = new Map()

  function formatComment({ owner, ...comment }, viewer) {
    return { ...comment, can_edit: owner === viewer }
  }

  return {
    artists: () => artists.map(artist => ({
      ...artist,
      albums: albums.filter(album => album.artist_slug === artist.slug).map(({ title }) => ({ title })),
    })),
    albums: () => albums,
    artist: slug => {
      const artist = artists.find(item => item.slug === slug)
      if (!artist) return null
      return {
        ...artist,
        members: artist.kind === 'group' ? artists.filter(item => item.kind === 'solo') : [],
        albums: albums.filter(album => album.artist_slug === slug),
      }
    },
    album: slug => {
      const album = albums.find(item => item.slug === slug)
      return album && { ...album, tracks: tracks.filter(track => track.album_slug === slug) }
    },
    track: id => {
      const track = tracks.find(item => item.id === id)
      return track && { ...track, album: albums.find(album => album.slug === track.album_slug) }
    },
    hasAlbum: slug => albums.some(album => album.slug === slug),
    albumComments: (slug, viewer) => Array.from(comments.values())
      .reverse()
      .filter(comment => comment.album_slug === slug)
      .map(comment => formatComment(comment, viewer)),
    writeAlbumComment(action, slug, id, body, owner) {
      if (action === 'create') {
        const comment = {
          id: randomUUID(), album_slug: slug, body, owner,
          created_at: new Date().toISOString(), updated_at: null,
        }
        comments.set(comment.id, comment)
        return formatComment(comment, owner)
      }
      const comment = comments.get(id)
      if (!comment || comment.album_slug !== slug || comment.owner !== owner) return null
      if (action === 'delete') {
        comments.delete(id)
      } else {
        comment.body = body
        comment.updated_at = new Date().toISOString()
      }
      return formatComment(comment, owner)
    },
  }
}

let repository

export function supabaseRepository() {
  if (repository) return repository
  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_PUBLISHABLE_KEY
  if (!url || !key) throw new Error('Configure SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY')
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })

  async function unwrap(query) {
    const { data, error } = await query
    if (error) throw error
    return data
  }

  const list = table => db.from(table).select('*').order('rank')
  const find = (table, column, value) => unwrap(db.from(table).select('*').eq(column, value).maybeSingle())

  repository = {
    artists: () => unwrap(db.from('artists').select('*, albums(title)').order('rank')),
    albums: () => unwrap(list('albums')),
    async artist(slug) {
      const artist = await find('artists', 'slug', slug)
      if (!artist) return null
      const [members, albums] = await Promise.all([
        artist.kind === 'group' ? unwrap(list('artists').eq('kind', 'solo')) : [],
        unwrap(list('albums').eq('artist_slug', slug)),
      ])
      return { ...artist, members, albums }
    },
    async album(slug) {
      const album = await find('albums', 'slug', slug)
      if (!album) return null
      const tracks = await unwrap(db.from('tracks').select('*').eq('album_slug', slug).order('position'))
      return { ...album, tracks }
    },
    async track(id) {
      const track = await find('tracks', 'id', id)
      if (!track) return null
      return { ...track, album: await find('albums', 'slug', track.album_slug) }
    },
    async hasAlbum(slug) {
      return Boolean(await unwrap(db.from('albums').select('slug').eq('slug', slug).maybeSingle()))
    },
    albumComments: (slug, owner) => unwrap(db.rpc('list_album_comments', {
      target_album: slug, viewer: owner,
    })),
    writeAlbumComment: (action, slug, id, body, owner) => unwrap(db.rpc('write_album_comment', {
      action, target_album: slug, comment_id: id, comment_body: body, viewer: owner,
    })),
  }
  return repository
}
