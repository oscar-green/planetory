import { createCelestialGlow } from '../dist/glow.js'
import { inspectFrame } from '../lab/viewer/frame.js'
import { compareCentre } from './centreSeam.js'

/** Capture the next real viewer draw and a fresh whole redraw before the scene can advance. */
export function captureZoomFrame() {
  const { renderer, system } = inspectFrame()
  const render = system.render,
    draw = renderer.render
  return new Promise((resolve, reject) => {
    system.render = (camera, target = null) => {
      let scale = 0,
        half = false,
        skyWidth = 0,
        skyHeight = 0
      renderer.render = (scene, view) => {
        const buffer = renderer.getRenderTarget()
        if (scene === system.scene && buffer?.samples === 4) {
          scale = buffer.texture.userData.pointScale
          half = buffer.scissorTest
          skyWidth = buffer.width
          skyHeight = buffer.height
        }
        draw.call(renderer, scene, view)
      }
      try {
        render.call(system, camera, target)
      } catch (error) {
        reject(error)
        throw error
      } finally {
        system.render = render
        renderer.render = draw
      }
      try {
        if (!scale || target !== null) throw new Error('Expected the reduced-density canvas sky')
        const canvas = document.createElement('canvas'),
          context = canvas.getContext('2d')!
        canvas.width = 480 * devicePixelRatio
        canvas.height = 400 * devicePixelRatio
        const capture = () => {
          const source = renderer.domElement
          context.drawImage(
            source,
            (source.width - canvas.width) / 2,
            (source.height - canvas.height) / 2,
            canvas.width,
            canvas.height,
            0,
            0,
            canvas.width,
            canvas.height,
          )
          return { png: canvas.toDataURL(), pixels: context.getImageData(0, 0, canvas.width, canvas.height) }
        }
        const actual = capture()
        // A new compositor has no half history. Match the *observed* sky density,
        // including the temporary zoom reduction, without updating scene/time.
        const nominalScale = 0.9 / renderer.getPixelRatio() // This check uses high quality.
        const whole = createCelestialGlow(renderer, { bloom: () => true, skyScale: () => nominalScale })
        let reference,
          referenceHalf = true,
          referenceWidth = 0,
          referenceHeight = 0
        renderer.render = (scene, view) => {
          const buffer = renderer.getRenderTarget()
          if (scene === system.scene && buffer?.samples === 4) {
            referenceHalf = buffer.scissorTest
            referenceWidth = buffer.width
            referenceHeight = buffer.height
          }
          draw.call(renderer, scene, view)
        }
        try {
          if (scale < nominalScale) {
            // Prime only the projection history, then draw the sampled projection
            // whole at its moving density. Bloom keeps its nominal density too.
            const previous = inspectFrame().camera.clone()
            previous.zoom *= 1.01
            previous.updateProjectionMatrix()
            whole.render(system.scene, previous, null)
          }
          whole.render(system.scene, camera, null)
          if (referenceHalf || referenceWidth !== skyWidth || referenceHeight !== skyHeight)
            throw new Error('Reference must redraw the whole sky at the sampled density')
          reference = capture()
        } finally {
          renderer.render = draw
          whole.dispose()
        }
        const { zoom, time } = inspectFrame()
        resolve({
          zoom,
          time,
          scale,
          half,
          skyWidth,
          skyHeight,
          ...compareCentre(actual.pixels, reference.pixels),
          actual: actual.png,
          reference: reference.png,
        })
      } catch (error) {
        reject(error)
      }
    }
  })
}
