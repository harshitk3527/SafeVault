// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { Public } from '../src/components/Public'
import { usePreferences } from '../src/features/preferences'
afterEach(cleanup)
test('shows the accessible Google sign-in link with the upstream URL', () => {
  render(
    <MemoryRouter initialEntries={['/login']}>
      <Public loginUrl="https://api.example.test/api/v1/auth/google" />
    </MemoryRouter>,
  )
  expect(screen.getByRole('link', { name: 'Continue with Google' }).getAttribute('href')).toBe(
    'https://api.example.test/api/v1/auth/google',
  )
})
test('applies the theme preference from the public navigation', () => {
  usePreferences.getState().setTheme('dark')
  render(
    <MemoryRouter>
      <Public />
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Switch to light theme' }))
  expect(usePreferences.getState().theme).toBe('light')
})
