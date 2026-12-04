import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

// objects.json lives only in backend/app/data (single source of truth).
// The "@data" alias lets the page import that same file instead of a copy.
const dataDir = fileURLToPath(new URL('../backend/app/data', import.meta.url))

// During `npm run dev`, /api/chat runs the same function Vercel runs (api/chat.mjs), with the
// language-model key from the project's .env. Only GROQ_* is read, on the dev server, never sent to the page.
function chatFunctionInDev() {
  return {
    name: 'astrolens-chat-function',
    configureServer(server) {
      const env = loadEnv('development', fileURLToPath(new URL('..', import.meta.url)), 'GROQ_')
      for (const [k, v] of Object.entries(env)) process.env[k] ??= v
      server.middlewares.use('/api/chat', async (req, res) => {
        const body = []
        for await (const chunk of req) body.push(chunk)
        let response
        if (req.method === 'POST') {
          const { POST } = await server.ssrLoadModule('/api/chat.mjs')
          response = await POST(new Request(`http://${req.headers.host}/api/chat`, { method: 'POST', headers: req.headers, body: Buffer.concat(body) }))
        } else response = new Response('Method not allowed', { status: 405 })
        res.statusCode = response.status
        response.headers.forEach((v, k) => res.setHeader(k, v))
        res.end(Buffer.from(await response.arrayBuffer()))
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), chatFunctionInDev()],
  resolve: { alias: { '@data': dataDir } },
  server: { fs: { allow: ['..'] } },
})
