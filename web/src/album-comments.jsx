import { useEffect, useState } from 'react'
import { MessageCircle, Pencil, Send, Trash2 } from 'lucide-react'

const tokenKey = 'discora.comment-token.v1'
const maxLength = 1000
const dateFormat = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' })

function commentToken(create) {
  try {
    const stored = localStorage.getItem(tokenKey)
    if (stored || !create) return stored
    const token = crypto.randomUUID()
    localStorage.setItem(tokenKey, token)
    return token
  } catch {
    if (!create) return null
    throw new Error('Aktifkan penyimpanan browser untuk mengirim atau mengubah komentar.')
  }
}

async function request(endpoint, { method = 'GET', body, signal } = {}) {
  const token = commentToken(method !== 'GET')
  const headers = {}
  if (token) headers['X-Discora-Comment-Token'] = token
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(endpoint, {
    method, headers, signal, cache: 'no-store',
    body: body === undefined ? undefined : JSON.stringify({ body }),
  }).catch(error => {
    if (error.name === 'AbortError') throw error
    throw new Error('Komentar sedang tidak tersedia. Coba lagi.')
  })
  if (response.status === 204) return
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) throw new Error(data?.error ?? 'Komentar sedang tidak tersedia. Coba lagi.')
  return data
}

function CommentForm({ value, onChange, onSubmit, onCancel, busy, id, label }) {
  const tooLong = [...value.trim()].length > maxLength
  return <form className="comment-form" onSubmit={onSubmit}>
    <label htmlFor={id}>{label}</label>
    <textarea id={id} value={value} onChange={event => onChange(event.target.value)}
      rows={3} maxLength={maxLength * 2} required disabled={busy}
      aria-invalid={tooLong} aria-describedby={tooLong ? id + '-batas' : undefined} />
    {tooLong && <p id={id + '-batas'}>Maksimal 1.000 karakter.</p>}
    <div className="comment-actions">
      <button className="button" type="submit" disabled={busy || !value.trim() || tooLong}>
        {onCancel ? 'Simpan perubahan' : <><Send size={15} aria-hidden="true" /> Kirim komentar</>}
      </button>
      {onCancel && <button className="button subtle" type="button" disabled={busy} onClick={onCancel}>Batal</button>}
    </div>
  </form>
}

export function AlbumComments({ slug }) {
  const endpoint = '/api/albums/' + encodeURIComponent(slug) + '/comments'
  const [comments, setComments] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState(null)
  const [deletingId, setDeletingId] = useState(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    request(endpoint, { signal: controller.signal })
      .then(data => {
        if (!controller.signal.aborted) setComments(data)
      })
      .catch(error => {
        if (!controller.signal.aborted) setLoadError(error.message)
      })
    return () => controller.abort()
  }, [endpoint, attempt])

  async function mutate(method, id, body) {
    setPending(true)
    setError('')
    setNotice('')
    try {
      const saved = await request(id ? endpoint + '/' + id : endpoint, { method, body })
      if (method === 'POST') {
        setComments(current => [saved, ...current])
        setDraft('')
        setNotice('Komentar terkirim.')
      } else if (method === 'PATCH') {
        setComments(current => current.map(comment => comment.id === id ? saved : comment))
        setEditing(null)
        setNotice('Komentar diperbarui.')
      } else {
        setComments(current => current.filter(comment => comment.id !== id))
        setDeletingId(null)
        setNotice('Komentar dihapus.')
      }
    } catch (error) {
      setError(error.message)
    } finally {
      setPending(false)
    }
  }

  return <section className="album-comments" id="komentar-album" tabIndex={-1} aria-labelledby="komentar-album-title">
    <div className="section-bar">
      <h2 id="komentar-album-title"><MessageCircle size={18} aria-hidden="true" /> Komentar Album</h2>
    </div>
    <div className="panel comments-panel">
      {loadError ? <>
        <p role="alert">{loadError}</p>
        <button type="button" className="button subtle" onClick={() => {
          setLoadError('')
          setAttempt(current => current + 1)
        }}>Coba lagi</button>
      </> : comments === null ? <p role="status">Memuat komentar…</p> : <>
        <CommentForm id="komentar-baru" label="Tulis komentar" value={draft} onChange={setDraft} busy={pending}
          onSubmit={event => { event.preventDefault(); mutate('POST', null, draft) }} />
        {error && <p className="comment-error" role="alert">{error}</p>}
        <div className="comment-status" role="status">{notice}</div>
        {comments.length === 0 ? <p>Belum ada komentar.</p> : <ul className="comment-list">
          {comments.map(comment => <li key={comment.id}>
            <div className="comment-meta">
              <time dateTime={comment.created_at}>{dateFormat.format(new Date(comment.created_at))}</time>
              {comment.updated_at && <span>· Diedit</span>}
              {comment.can_edit && <span>· Komentar kamu</span>}
            </div>
            {editing?.id === comment.id ?
              <CommentForm id="edit-komentar" label="Edit komentar" value={editing.body} busy={pending}
                onChange={body => setEditing({ ...editing, body })} onCancel={() => setEditing(null)}
                onSubmit={event => { event.preventDefault(); mutate('PATCH', comment.id, editing.body) }} />
              : <>
                <p className="comment-body">{comment.body}</p>
                {comment.can_edit && <div className="comment-actions">
                  <button type="button" className="button subtle" disabled={pending}
                    onClick={() => {
                      setDeletingId(null)
                      setEditing({ id: comment.id, body: comment.body })
                    }}>
                    <Pencil size={14} aria-hidden="true" /> Edit
                  </button>
                  <button type="button" className="button subtle" disabled={pending}
                    aria-expanded={deletingId === comment.id}
                    onClick={() => setDeletingId(current => current === comment.id ? null : comment.id)}>
                    <Trash2 size={14} aria-hidden="true" /> Hapus
                  </button>
                </div>}
                {deletingId === comment.id && <div className="comment-delete-confirmation">
                  <p>Hapus komentar ini?</p>
                  <div className="comment-actions">
                    <button type="button" className="button" disabled={pending}
                      onClick={() => mutate('DELETE', comment.id)}>Hapus komentar</button>
                    <button type="button" className="button subtle" disabled={pending}
                      onClick={() => setDeletingId(null)}>Batal</button>
                  </div>
                </div>}
              </>}
          </li>)}
        </ul>}
      </>}
    </div>
  </section>
}
