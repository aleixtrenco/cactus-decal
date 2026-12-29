// Customers' original uploaded files (logos, photos up to 8 MB) for
// production. The browser uploads them straight to Blob storage at checkout
// (they are too big for a normal request); this only hands out upload tokens
// for the "originals/" folder, JPG, PNG and SVG only.

import { handleUpload, type HandleUploadBody } from '@vercel/blob/client'
import type { VercelRequest, VercelResponse } from '@vercel/node'
import { body } from './_lib.js'

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  try {
    const result = await handleUpload({
      body: body<HandleUploadBody>(req),
      request: req as never,
      onBeforeGenerateToken: async (pathname) => {
        if (!/^originals\/[\w.-]+$/.test(pathname)) throw new Error('Not allowed')
        return {
          allowedContentTypes: ['image/png', 'image/jpeg', 'image/svg+xml'],
          maximumSizeInBytes: 8 * 1024 * 1024,
          addRandomSuffix: true,
        }
      },
      onUploadCompleted: async () => {},
    })
    return res.status(200).json(result)
  } catch (e) {
    return res.status(400).json({ error: e instanceof Error ? e.message : 'Upload refused' })
  }
}
