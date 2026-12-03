/** `href` (resolved against `origin`) with `mute=1`. */
export function muted(href, origin) {
  const url = new URL(href, origin)
  url.searchParams.set('mute', '1')
  return url.href
}

/** A failed response worth reporting; Chrome's own favicon request is not. */
export const failedResponse = response => response.status() >= 400 && new URL(response.url()).pathname !== '/favicon.ico'

/** Collects uncaught page errors, console errors and failed responses (and,
 * when asked, request URLs) for a page; the review checks fail on any of them.
 * Console resource-load errors are reported through their responses instead,
 * which name the URL. */
export function watchPage(page, { errors = [], requests } = {}) {
  page.on('pageerror', error => errors.push(String(error)))
  page.on('console', message => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
  })
  page.on('response', response => {
    if (failedResponse(response)) errors.push(`${response.status()} ${response.url()}`)
  })
  if (requests) page.on('request', request => requests.push(request.url()))
  return errors
}

export function assertNoErrors(errors) {
  if (errors.length) throw new Error(`Page errors:\n${errors.join('\n')}`)
}

/** Mean absolute RGB difference of two PNG screenshots on a 0-255 scale,
 * computed in `page` so no image library is needed. */
export function imageDifference(page, first, second) {
  return page.evaluate(
    async ([a, b]) => {
      const pixels = async base64 => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob())
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
        const context = canvas.getContext('2d')
        context.drawImage(bitmap, 0, 0)
        return context.getImageData(0, 0, bitmap.width, bitmap.height).data
      }
      const [left, right] = await Promise.all([pixels(a), pixels(b)])
      if (left.length !== right.length) throw new Error('Screenshots differ in size')
      let sum = 0
      for (let index = 0; index < left.length; index += 4)
        sum +=
          Math.abs(left[index] - right[index]) + Math.abs(left[index + 1] - right[index + 1]) + Math.abs(left[index + 2] - right[index + 2])
      return sum / ((3 * left.length) / 4)
    },
    [first.toString('base64'), second.toString('base64')],
  )
}
