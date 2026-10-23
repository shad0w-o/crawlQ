import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
    plugins: [react()],
    server: {
        // in dev, the server runs on :4000 and the browser only talks to Vite
        proxy: { '/api': 'http://localhost:4000' },
    },
})
