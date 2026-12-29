import { IMAGE_TYPES, type Image } from './protocol'

// The API scales down anything with a longer edge than this, so sending more only costs upload and storage.
const MAX_EDGE = 1568
// The API takes at most 5 MB per image, counted after base64 has grown it by a third.
const MAX_BYTES = 3_500_000

function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve((reader.result as string).split(',', 2)[1] ?? '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

/** Turns a pasted or picked file into an attachment, shrinking or re-encoding it if the API would not take it as is. Null if it is not a readable image. */
export async function readImage(file: Blob): Promise<Image | null> {
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
    if (scale === 1 && file.size <= MAX_BYTES && IMAGE_TYPES.includes(file.type)) {
      bitmap.close()
      return { type: file.type as Image['type'], data: await base64(file) }
    }
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')!
    // JPEG has no transparency; without this, see-through areas would turn black.
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9))
    return blob ? { type: 'image/jpeg', data: await base64(blob) } : null
  } catch {
    return null
  }
}

export const imageUrl = (image: Image) => `data:${image.type};base64,${image.data}`
