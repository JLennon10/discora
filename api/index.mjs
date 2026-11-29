import express from 'express'
import { createHash } from 'node:crypto'
import { supabaseRepository } from './repository.mjs'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function createApp(repository) {
  const app = express()
  app.disable('x-powered-by')

  const catalog = express.Router()

  function read(method) {
    return async (req, res) => {
      const data = await (repository ?? supabaseRepository())[method](req.params.key)
      if (!data) return res.status(404).json({ error: 'Entri katalog tidak ditemukan.' })
      res.set('Cache-Control', 'public, max-age=60').json(data)
    }
  }

  catalog.get('/artists', read('artists'))
  catalog.get('/artists/:key', read('artist'))
  catalog.get('/albums', read('albums'))
  catalog.get('/albums/:key', read('album'))
  catalog.get('/tracks/:key', read('track'))

  const comments = express.Router({ mergeParams: true })
  comments.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    const token = req.get('X-Discora-Comment-Token')
    if (token && !uuid.test(token)) return res.status(400).json({ error: 'Token komentar tidak valid.' })
    req.commentOwner = token ? createHash('sha256').update(token.toLowerCase()).digest('hex') : null
    next()
  })

  comments.get('/', async (req, res) => {
    const db = repository ?? supabaseRepository()
    const { key } = req.params
    if (!(await db.hasAlbum(key))) return res.status(404).json({ error: 'Album tidak ditemukan.' })
    res.json(await db.albumComments(key, req.commentOwner))
  })

  function writeComment(action) {
    return async (req, res) => {
      const { key, id } = req.params
      if (!req.commentOwner) return res.status(400).json({ error: 'Token komentar diperlukan.' })
      if (id && !uuid.test(id)) return res.status(404).json({ error: 'Komentar tidak ditemukan.' })

      const body = typeof req.body?.body === 'string' ? req.body.body.trim() : ''
      if (action !== 'delete' && (!body || [...body].length > 1000 || body.includes('\u0000'))) {
        return res.status(400).json({ error: 'Komentar harus berisi 1 sampai 1.000 karakter.' })
      }

      const db = repository ?? supabaseRepository()
      if (action === 'create' && !(await db.hasAlbum(key))) {
        return res.status(404).json({ error: 'Album tidak ditemukan.' })
      }
      const comment = await db.writeAlbumComment(action, key, id?.toLowerCase() ?? null, body, req.commentOwner)
      if (!comment) return res.status(404).json({ error: 'Komentar tidak ditemukan atau aksesnya sudah hilang.' })
      if (action === 'delete') return res.status(204).end()
      res.status(action === 'create' ? 201 : 200).json(comment)
    }
  }

  const commentJson = express.json({ limit: '32kb' })
  comments.post('/', commentJson, writeComment('create'))
  comments.patch('/:id', commentJson, writeComment('update'))
  comments.delete('/:id', writeComment('delete'))
  catalog.use('/albums/:key/comments', comments)
  app.use('/api', catalog)
  app.use((_req, res) => res.status(404).json({ error: 'Endpoint tidak ditemukan.' }))
  app.use((error, _req, res, _next) => {
    const status = [400, 413].includes(error.status) ? error.status : 503
    if (status === 503) console.error('Catalog request failed:', error.code ?? error.name)
    const message = { 400: 'Permintaan tidak valid.', 413: 'Ukuran komentar terlalu besar.', 503: 'Katalog sedang tidak tersedia.' }
    res.status(status).json({ error: message[status] })
  })
  return app
}

export default createApp()
