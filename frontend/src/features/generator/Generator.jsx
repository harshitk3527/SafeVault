import { useEffect, useRef, useState } from 'react'
import { Clipboard, Dices, Eye, EyeOff } from 'lucide-react'
import { Button } from '../../components/ui'
import { ErrorMessage, Field } from '../../components/Form'
import { copySecret } from '../notes/clipboard'
import { categories, generatePassphrase, generatePassword } from './random'
export default function Generator() {
  const [mode, setMode] = useState('password')
  const [length, setLength] = useState(24)
  const [words, setWords] = useState(6)
  const [selected, setSelected] = useState(categories)
  const [exclude, setExclude] = useState(true)
  const [value, setValue] = useState('')
  const [shown, setShown] = useState(false)
  const [error, setError] = useState('')
  const generation = useRef(0)
  useEffect(() => {
    const invalidate = () => {
      generation.current++
    }
    const clear = () => {
      if (document.hidden) {
        generation.current++
        setValue('')
        setShown(false)
      }
    }
    document.addEventListener('visibilitychange', clear)
    return () => {
      invalidate()
      document.removeEventListener('visibilitychange', clear)
    }
  }, [])
  async function generate() {
    setError('')
    const request = ++generation.current
    try {
      const result =
        mode === 'password'
          ? generatePassword(length, selected, exclude)
          : await generatePassphrase(words)
      if (request === generation.current) setValue(result)
    } catch (cause) {
      if (request === generation.current)
        setError(cause instanceof Error ? cause.message : 'Password generation failed.')
    }
  }
  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <h1>Password generator</h1>
          <p>Create a password or passphrase on this device.</p>
        </div>
      </div>
      <section className="panel form-stack generator">
        <Field label="Generate">
          <select
            value={mode}
            onChange={(event) => {
              generation.current++
              setValue('')
              setError('')
              setMode(event.target.value === 'phrase' ? 'phrase' : 'password')
            }}
          >
            <option value="password">Random password</option>
            <option value="phrase">Random passphrase</option>
          </select>
        </Field>
        {mode === 'password' ? (
          <>
            <Field label="Password length">
              <input
                type="number"
                min={8}
                max={128}
                value={length}
                onChange={(event) => setLength(Number(event.target.value))}
              />
            </Field>
            <fieldset className="form-stack">
              <legend>Character sets</legend>
              {categories.map((category) => (
                <label className="checkbox" key={category}>
                  <input
                    type="checkbox"
                    checked={selected.includes(category)}
                    onChange={(event) =>
                      setSelected(
                        event.target.checked
                          ? [...selected, category]
                          : selected.filter((item) => item !== category),
                      )
                    }
                  />
                  {category}
                </label>
              ))}
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={exclude}
                  onChange={(event) => setExclude(event.target.checked)}
                />{' '}
                Exclude ambiguous characters
              </label>
            </fieldset>
          </>
        ) : (
          <Field label="Word count">
            <input
              type="number"
              min={6}
              max={12}
              value={words}
              onChange={(event) => setWords(Number(event.target.value))}
            />
          </Field>
        )}
        <ErrorMessage>{error}</ErrorMessage>
        {value && (
          <Field label="Generated result">
            <input
              type={shown ? 'text' : 'password'}
              value={value}
              readOnly
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
        )}
        <div className="actions">
          <Button onClick={() => void generate()}>
            <Dices size={17} /> Generate
          </Button>
          {value && (
            <>
              <Button variant="outline" onClick={() => setShown(!shown)}>
                {shown ? <EyeOff size={16} /> : <Eye size={16} />} {shown ? 'Hide' : 'Show'}
              </Button>
              <Button variant="outline" onClick={() => void copySecret(value)}>
                <Clipboard size={16} /> Copy
              </Button>
            </>
          )}
        </div>
      </section>
    </div>
  )
}
