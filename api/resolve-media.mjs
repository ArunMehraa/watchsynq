import { handleResolveMedia } from '../server/resolve-media-handler.mjs'

export default function handler(request, response) {
  return handleResolveMedia(request, response, process.env)
}
