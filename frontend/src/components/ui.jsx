import { Dialog as Primitive, Slot } from 'radix-ui'
import { useState } from 'react'
import { X } from 'lucide-react'
import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { cva } from 'class-variance-authority'
const buttonStyles = cva('button', {
  variants: {
    variant: {
      primary: 'button-primary',
      outline: 'button-outline',
      ghost: 'button-ghost',
      danger: 'button-danger',
    },
  },
  defaultVariants: { variant: 'primary' },
})
export function Button({ asChild, className, variant, ...props }) {
  const Element = asChild ? Slot.Root : 'button'
  return (
    <Element
      type={asChild ? undefined : 'button'}
      className={twMerge(clsx(buttonStyles({ variant }), className))}
      {...props}
    />
  )
}
export function Dialog({ title, description, children, close, sensitive }) {
  const [opener] = useState(() => document.activeElement)
  return (
    <Primitive.Root
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <Primitive.Portal>
        <div className="dialog-overlay" aria-hidden="true" />
        <Primitive.Content
          className="dialog"
          data-sensitive={sensitive || undefined}
          onCloseAutoFocus={(event) => {
            if (opener instanceof HTMLElement && opener.isConnected) {
              event.preventDefault()
              opener.focus()
            }
          }}
        >
          <Primitive.Title>{title}</Primitive.Title>
          <Primitive.Description>{description}</Primitive.Description>
          <Primitive.Close asChild>
            <Button variant="ghost" className="dialog-close" aria-label="Close dialog">
              <X size={18} />
            </Button>
          </Primitive.Close>
          {children}
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  )
}
