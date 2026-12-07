import React from 'react'
import ReactDOM from 'react-dom/client'
import { ProgressPreviewApp } from './ProgressPreviewApp'
import './progress-preview.css'
import '../../styles/index.css'
const mount = document.getElementById('root')
if (!mount) throw new Error('No se encontró el contenedor de la vista previa')
ReactDOM.createRoot(mount).render(<React.StrictMode><ProgressPreviewApp /></React.StrictMode>)
