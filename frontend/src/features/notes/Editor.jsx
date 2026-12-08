import { useRef, useState } from 'react'
import { Clipboard, Download, Eye, EyeOff, Sparkles, Upload } from 'lucide-react'
import { Button, Dialog } from '../../components/ui'
import { ErrorMessage, Field, Secret } from '../../components/Form'
import { fields, isNoteKind, noteKinds, plaintextSchema, templates } from './model'
import { copySecret } from './clipboard'
import { exportEnvFile, preserveLineEndings, readEnvFile } from './env-file'
import { categories, generatePassword } from '../generator/random'
export default function Editor({
  initial,
  busy,
  error,
  conflict,
  canDelete,
  close,
  save,
  remove,
  reload,
}) {
  const [kind, setKind] = useState(initial?.type ?? 'secure')
  const [title, setTitle] = useState(initial?.title ?? '')
  const [tags, setTags] = useState(initial?.tags.join(', ') ?? '')
  const [values, setValues] = useState(initial?.fields ?? {})
  const [shown, setShown] = useState({})
  const [formError, setFormError] = useState('')
  const [confirmation, setConfirmation] = useState()
  const fileInput = useRef(null)
  const dirty = useRef(false)
  const importVersion = useRef(0)
  const setField = (key, value) => {
    dirty.current = true
    setValues((before) => ({ ...before, [key]: value }))
  }
  function submit(event) {
    event.preventDefault()
    const result = plaintextSchema.safeParse({
      version: 1,
      type: kind,
      title,
      tags: [
        ...new Set(
          tags
            .split(',')
            .map((tag) => tag.trim())
            .filter(Boolean),
        ),
      ],
      fields: Object.fromEntries(fields(kind).map(({ key }) => [key, values[key] ?? ''])),
    })
    if (!result.success) {
      const key = result.error.issues[0]?.path.at(-1)
      const label = fields(kind).find((field) => field.key === key)?.label
      setFormError(
        label
          ? 'Check the ' + label.toLowerCase() + ' field.'
          : 'Enter a title up to 160 characters and up to 20 tags of 40 characters each.',
      )
      return
    }
    setFormError('')
    save(result.data)
  }
  async function importFile(file) {
    const version = ++importVersion.current
    try {
      const content = await readEnvFile(file)
      if (version === importVersion.current && fileInput.current) {
        setField('content', content)
        setFormError('')
      }
    } catch (cause) {
      if (version === importVersion.current && fileInput.current)
        setFormError(cause instanceof Error ? cause.message : 'The file could not be read.')
    }
  }
  return (
    <section className="panel note-editor" aria-label={initial ? 'Edit note' : 'New note'}>
      <div className="page-heading">
        <h2>{initial ? 'Edit note' : 'New note'}</h2>
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() => (dirty.current ? setConfirmation('discard') : close())}
        >
          Close editor
        </Button>
      </div>
      <form className="form-stack" autoComplete="off" onSubmit={(event) => submit(event)}>
        <fieldset disabled={busy} className="form-stack">
          <Field label="Note type">
            <select
              value={kind}
              disabled={busy || Boolean(initial)}
              onChange={(event) => {
                importVersion.current++
                dirty.current = true
                if (isNoteKind(event.target.value)) setKind(event.target.value)
                setValues({})
                setShown({})
              }}
            >
              {noteKinds.map((item) => (
                <option value={item} key={item}>
                  {templates[item].label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Title">
            <input
              required
              maxLength={160}
              value={title}
              onChange={(event) => {
                dirty.current = true
                setTitle(event.target.value)
              }}
            />
          </Field>
          <Field label="Tags (comma-separated)">
            <input
              value={tags}
              onChange={(event) => {
                dirty.current = true
                setTags(event.target.value)
              }}
            />
          </Field>
          {fields(kind).map(({ key, label, kind: fieldKind }) => {
            const value = values[key] ?? ''
            return (
              <div key={key} className="note-field">
                {fieldKind === 'secret' ? (
                  <Secret
                    label={label}
                    value={value}
                    onChange={(event) => setField(key, event.target.value)}
                  />
                ) : fieldKind === 'env' && !shown[key] ? (
                  <div className="field">
                    <span>{label}</span>
                    <div className="masked">{value ? '••••••••••••' : 'Empty'}</div>
                  </div>
                ) : (
                  <Field label={label}>
                    {fieldKind === 'area' || fieldKind === 'env' ? (
                      <textarea
                        rows={6}
                        spellCheck={false}
                        value={value}
                        onChange={(event) => {
                          if (kind === 'env' && key === 'content') importVersion.current++
                          setField(
                            key,
                            fieldKind === 'env'
                              ? preserveLineEndings(value, event.target.value)
                              : event.target.value,
                          )
                        }}
                      />
                    ) : (
                      <input
                        type={fieldKind === 'url' ? 'url' : 'text'}
                        spellCheck={false}
                        value={value}
                        onChange={(event) => setField(key, event.target.value)}
                      />
                    )}
                  </Field>
                )}
                <div className="actions">
                  {fieldKind === 'env' && (
                    <Button
                      variant="outline"
                      onClick={() => setShown({ ...shown, [key]: !shown[key] })}
                    >
                      {shown[key] ? <EyeOff size={14} /> : <Eye size={14} />}{' '}
                      {shown[key] ? 'Hide ' : 'Show '}
                      {label.toLowerCase()}
                    </Button>
                  )}
                  {value && (
                    <Button variant="outline" onClick={() => void copySecret(value)}>
                      <Clipboard size={14} /> Copy {label.toLowerCase()}
                    </Button>
                  )}
                  {fieldKind === 'secret' && ['password', 'passphrase'].includes(key) && (
                    <Button
                      variant="outline"
                      onClick={() => setField(key, generatePassword(24, categories, true))}
                    >
                      <Sparkles size={14} /> Generate and insert
                    </Button>
                  )}
                  {kind === 'env' && key === 'content' && (
                    <>
                      <input
                        type="file"
                        hidden
                        ref={fileInput}
                        aria-label="Import environment file"
                        onChange={(event) => {
                          const file = event.currentTarget.files?.[0]
                          event.currentTarget.value = ''
                          if (file) void importFile(file)
                        }}
                      />
                      <Button variant="outline" onClick={() => fileInput.current?.click()}>
                        <Upload size={14} /> Import file
                      </Button>
                      {value && (
                        <Button variant="outline" onClick={() => setConfirmation('export')}>
                          <Download size={14} /> Export file
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </div>
            )
          })}
          <ErrorMessage>{formError || error}</ErrorMessage>
          {conflict && (
            <div className="form-stack">
              <p>Review the latest version before applying your changes.</p>
              <Button variant="outline" onClick={reload} disabled={busy}>
                Discard draft and load latest
              </Button>
            </div>
          )}
          <div className="actions">
            <Button type="submit" disabled={busy || conflict}>
              {busy ? 'Working…' : 'Save note'}
            </Button>
            {canDelete && (
              <Button
                variant="danger"
                disabled={busy || conflict}
                onClick={() => setConfirmation('delete')}
              >
                Delete note
              </Button>
            )}
          </div>
        </fieldset>
      </form>
      {confirmation && (
        <Dialog
          sensitive
          title={
            confirmation === 'export'
              ? 'Export decrypted file?'
              : confirmation === 'delete'
                ? 'Delete note?'
                : 'Discard changes?'
          }
          description={
            confirmation === 'export'
              ? 'This download contains plaintext secrets. Anyone who can access the file can read it.'
              : confirmation === 'delete'
                ? 'This permanently deletes the encrypted note.'
                : 'Your unsaved changes will be lost.'
          }
          close={() => setConfirmation(undefined)}
        >
          <div className="actions">
            <Button
              variant={confirmation === 'export' ? 'primary' : 'danger'}
              onClick={() => {
                const action = confirmation
                setConfirmation(undefined)
                if (action === 'export') exportEnvFile(title, values.content ?? '')
                if (action === 'delete') remove()
                if (action === 'discard') close()
              }}
            >
              {confirmation === 'export'
                ? 'Download plaintext'
                : confirmation === 'delete'
                  ? 'Delete note'
                  : 'Discard changes'}
            </Button>
            <Button variant="outline" onClick={() => setConfirmation(undefined)}>
              Cancel
            </Button>
          </div>
        </Dialog>
      )}
    </section>
  )
}
