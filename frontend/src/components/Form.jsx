import { cloneElement, useId, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Button } from './ui'
export function Field({ label, children }) {
  const generatedId = useId()
  const id = children.props.id ?? generatedId
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {cloneElement(children, { id })}
    </div>
  )
}
export function Secret({ label, ...props }) {
  const [visible, show] = useState(false)
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="secret-field">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          autoComplete="off"
          spellCheck={false}
          {...props}
        />
        <Button
          className="icon-button"
          variant="ghost"
          aria-label={(visible ? 'Hide ' : 'Show ') + label.toLowerCase()}
          onClick={() => show(!visible)}
        >
          {visible ? <EyeOff size={16} /> : <Eye size={16} />}
        </Button>
      </div>
    </div>
  )
}
export function ErrorMessage({ children }) {
  return children ? (
    <p className="error" role="alert">
      {children}
    </p>
  ) : null
}
export function dateLabel(value) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value))
}
export function cryptoMessage(error) {
  return error instanceof Error &&
    ['Error', 'AbortError'].includes(error.name) &&
    error.message.length < 150
    ? error.message
    : 'The encrypted payload could not be processed.'
}
