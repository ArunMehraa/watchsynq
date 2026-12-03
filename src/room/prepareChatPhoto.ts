import { chatImageTypes, maxChatImageBytes } from './roomChatCrypto'

export async function prepareChatPhoto(file: Blob) {
  if (chatImageTypes.has(file.type) && file.size > 0 && file.size <= maxChatImageBytes) return file

  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const { naturalWidth: width, naturalHeight: height } = image
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context || !width || !height) throw new Error()
    const longestEdge = Math.max(width, height)
    for (let edge = Math.min(2048, longestEdge); edge > 0; edge = Math.floor(edge * 0.75)) {
      canvas.width = Math.max(1, Math.round(width * edge / longestEdge))
      canvas.height = Math.max(1, Math.round(height * edge / longestEdge))
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      for (const quality of [0.88, 0.72]) {
        const photo = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', quality))
        if (photo?.size && photo.size <= maxChatImageBytes && chatImageTypes.has(photo.type)) return photo
        if (photo?.type === 'image/png') break
      }
    }
    throw new Error()
  } catch {
    throw new Error('Could not prepare this photo. Try exporting it as JPEG, PNG, or WebP.')
  } finally {
    URL.revokeObjectURL(url)
  }
}
