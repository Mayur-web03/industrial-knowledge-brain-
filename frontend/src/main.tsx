import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import './styles/index.css'

// Clean up credentials and profile metadata from pre-cookie builds.
for (const key of ["ikb-token", "ikb-user-email", "ikb-industry-code", "ikb-industry-name"]) {
  localStorage.removeItem(key)
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)