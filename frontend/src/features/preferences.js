import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
export const appName = import.meta.env.VITE_APP_NAME?.trim().slice(0, 32) || 'SafeVault'
export const usePreferences = create()(
  persist(
    (set) => ({
      theme: 'dark',
      layout: 'grid',
      clearClipboard: false,
      setTheme: (theme) => set({ theme }),
      setLayout: (layout) => set({ layout }),
      setClearClipboard: (clearClipboard) => set({ clearClipboard }),
    }),
    {
      name: 'safevault-preferences',
      storage: createJSONStorage(() => ({
        getItem: (key) => {
          try {
            return window.localStorage.getItem(key)
          } catch {
            return null
          }
        },
        setItem: (key, value) => {
          try {
            window.localStorage.setItem(key, value)
          } catch {
            /* storage disabled */
          }
        },
        removeItem: (key) => {
          try {
            window.localStorage.removeItem(key)
          } catch {
            /* storage disabled */
          }
        },
      })),
      partialize: ({ theme, layout, clearClipboard }) => ({ theme, layout, clearClipboard }),
    },
  ),
)
