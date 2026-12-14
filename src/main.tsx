import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Keep the static boot screen visible until the first rendered app frame.
requestAnimationFrame(() => {
  document.getElementById('boot-screen')?.remove()
})
