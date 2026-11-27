import './index.css'
import App from './App.jsx'
import { initI18n } from './lib/i18n'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

initI18n().finally(() => {
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
})

