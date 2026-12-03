import { generate } from './generate.mjs'
const { body, field, height } = generate()
console.log(JSON.stringify({ body, width: field.width, height: field.height, equatorHeight: height }, null, 2))
