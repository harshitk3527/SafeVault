import { useEffect, useRef, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Button, Dialog } from '../../components/ui'
import { ErrorMessage, Field, Secret, cryptoMessage } from '../../components/Form'
import { metadataSchema } from '../../lib/api/schemas'
import { ApiError, errorText } from '../../lib/api/client'
import { cryptoWorker } from '../../crypto/worker-client'
import { vaultApi } from '../../lib/api/vault'
const notebookForm = metadataSchema.safeExtend({
  password: z.string(),
  confirm: z.string(),
  acknowledged: z.boolean(),
})
export const iconOptions = ['book', 'code', 'key', 'folder']
export const colorOptions = ['mint', 'violet', 'amber', 'blue']
export default function NotebookForm({ user, notebook, close, complete }) {
  const [feedback, setError] = useState('')
  const inFlight = useRef(undefined)
  const form = useForm({
    resolver: zodResolver(notebookForm),
    defaultValues: {
      name: notebook?.name ?? '',
      description: notebook?.description ?? '',
      icon: notebook?.icon || 'book',
      color: notebook?.color || 'mint',
      password: '',
      confirm: '',
      acknowledged: false,
    },
  })
  const passwordPreview = useWatch({ control: form.control, name: 'password' })
  useEffect(
    () => () => {
      inFlight.current?.controller.abort()
      inFlight.current?.worker?.close()
    },
    [],
  )
  async function submit({ password, confirm, acknowledged, ...metadata }) {
    setError('')
    if (!notebook && (password.length < 12 || password !== confirm || !acknowledged)) {
      setError(
        'Use at least 12 characters, confirm the password, and acknowledge the recovery policy.',
      )
      return
    }
    const operation = {
      controller: new AbortController(),
      worker: undefined,
    }
    inFlight.current = operation
    try {
      const signal = operation.controller.signal
      if (notebook) {
        const saved = await vaultApi.patch(user, notebook.id, notebook.revision, metadata, signal)
        if (!signal.aborted) complete(saved.id)
      } else {
        const id = crypto.randomUUID()
        operation.worker = cryptoWorker()
        const wrapped = operation.worker.run('create', {
          context: { user, notebook: id },
          password,
        })
        form.resetField('password')
        form.resetField('confirm')
        const envelope = await wrapped
        signal.throwIfAborted()
        const saved = await vaultApi.create(user, id, metadata, envelope, signal)
        if (!signal.aborted) complete(saved.id)
      }
    } catch (error) {
      if (!operation.controller.signal.aborted)
        setError(error instanceof ApiError ? errorText(error) : cryptoMessage(error))
    } finally {
      operation.worker?.close()
      operation.worker = undefined
    }
  }
  return (
    <Dialog
      title={notebook ? 'Edit notebook details' : 'Create a notebook'}
      close={close}
      description="Notebook names, descriptions, icons, and colors are visible to SafeVault. Keep secrets in encrypted notes."
    >
      <form
        className="form-stack"
        onSubmit={(event) => void form.handleSubmit(submit)(event)}
        autoComplete="off"
      >
        <Field label="Notebook name">
          <input required {...form.register('name')} />
        </Field>
        <Field label="Description">
          <textarea rows={2} {...form.register('description')} />
        </Field>
        <div className="form-columns">
          <Field label="Icon">
            <select {...form.register('icon')}>
              {[...new Set([...iconOptions, notebook?.icon].filter(Boolean))].map((icon) => (
                <option key={icon}>{icon}</option>
              ))}
            </select>
          </Field>
          <Field label="Color">
            <select {...form.register('color')}>
              {[...new Set([...colorOptions, notebook?.color].filter(Boolean))].map((color) => (
                <option key={color}>{color}</option>
              ))}
            </select>
          </Field>
        </div>
        {!notebook && (
          <>
            <Secret
              label="Notebook password"
              required
              {...form.register('password')}
              autoComplete="new-password"
            />
            <div className="password-meter">
              <meter
                min={0}
                max={3}
                value={
                  passwordPreview.length >= 24
                    ? 3
                    : passwordPreview.length >= 16
                      ? 2
                      : passwordPreview.length >= 12
                        ? 1
                        : 0
                }
                aria-label="Password length guidance"
              />
              <small>Use a long, unique passphrase. This meter measures length.</small>
            </div>
            <Secret
              label="Confirm password"
              required
              {...form.register('confirm')}
              autoComplete="new-password"
            />
            <label className="checkbox">
              <input type="checkbox" {...form.register('acknowledged')} /> I understand that Google
              cannot recover this password.
            </label>
          </>
        )}
        <ErrorMessage>
          {feedback ||
            Object.values(form.formState.errors)[0]?.message ||
            (form.formState.errors.root && 'Check the metadata fields.')}
        </ErrorMessage>
        <div className="actions">
          <Button type="submit" disabled={form.formState.isSubmitting}>
            {form.formState.isSubmitting
              ? 'Saving…'
              : notebook
                ? 'Save details'
                : 'Create notebook'}
          </Button>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
