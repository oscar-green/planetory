/*
 * How the planet's picture reaches its destination.
 *
 * The picture is composed for a screen: ground and clouds go through a tone
 * curve and sRGB encoding, then city lights and air are added the way a screen
 * adds light. The colours are authored for the ACES filmic curve. Where the
 * picture is drawn decides the rest:
 *
 * - The renderer tone-maps this draw (a canvas with `renderer.toneMapping`
 *   set): the renderer's own curve and exposure are used, and the composed
 *   colour is the output.
 * - Nothing tone-maps it and the destination shows display colour (a canvas
 *   whose renderer has no tone mapping): the planet applies ACES itself, so
 *   it looks as authored without any renderer setting.
 * - The destination holds linear light (a render target in a post-processing
 *   chain, tone-mapped by a later pass): the planet composes with ACES, then
 *   hands over the scene light that ACES shows as that colour. Display colours
 *   brighter and purer than ACES can produce come out a little whiter.
 *
 * The curve is three.js's ACESFilmicToneMapping at exposure 1.
 */
export const planetOutput = /* glsl */ `
const mat3 PLANET_ACES_IN=mat3(vec3(0.59719,0.07600,0.02840),vec3(0.35458,0.90834,0.13383),vec3(0.04823,0.01566,0.83777));
const mat3 PLANET_ACES_OUT=mat3(vec3(1.60475,-0.10208,-0.00327),vec3(-0.53108,1.10813,-0.07276),vec3(-0.07367,-0.00605,1.07602));
const mat3 PLANET_ACES_IN_INVERSE=mat3(vec3(1.7647410,-0.1470279,-0.0363368),vec3(-0.6757777,1.1602515,-0.1624364),vec3(-0.0889633,-0.0132237,1.1987733));
const mat3 PLANET_ACES_OUT_INVERSE=mat3(vec3(0.6430382,0.0592687,0.0059619),vec3(0.3111868,0.9314365,0.0639290),vec3(0.0457755,0.0092949,0.9301184));
/** Whether the destination holds linear light rather than display colour. */
bool planetLinearOutput() { return linearToOutputTexel(vec4(0.5,0.5,0.5,1.0)).r<0.6; }
/** Scene light through the ACES filmic curve: what a screen should emit, before encoding. */
vec3 planetAces(vec3 light) {
  vec3 v=PLANET_ACES_IN*(light/0.6);
  return clamp(PLANET_ACES_OUT*((v*(v+0.0245786)-0.000090537)/(v*(0.983729*v+0.4329510)+0.238081)),0.0,1.0);
}
/** Scene light to the display colour the picture is composed in. */
vec3 planetDisplay(vec3 light) {
#ifdef TONE_MAPPING
  return linearToOutputTexel(vec4(toneMapping(light),1.0)).rgb;
#else
  vec3 c=planetAces(light);
  return mix(pow(c,vec3(0.41666))*1.055-0.055,c*12.92,vec3(lessThanEqual(c,vec3(0.0031308))));
#endif
}
/** The inverse of the ACES path: the scene light that it shows as this display colour. */
vec3 planetSceneLight(vec3 display) {
  vec3 c=clamp(display,0.0,1.0);
  c=mix(pow(c*0.9478672986+0.0521327014,vec3(2.4)),c*0.0773993808,vec3(lessThanEqual(c,vec3(0.04045))));
  vec3 y=clamp(PLANET_ACES_OUT_INVERSE*c,0.0,1.0);
  vec3 a=0.983729*y-1.0,b=0.432951*y-0.0245786,k=0.238081*y+0.000090537;
  vec3 v=(-b-sqrt(b*b-4.0*a*k))/(2.0*a);
  // The curve shows a little light as black; hand black over as no light at all.
  v=max(v-0.0032513*exp(-y*400.0),0.0);
  return max(PLANET_ACES_IN_INVERSE*v,0.0)*0.6;
}
`

/** The last step of a surface shader: gl_FragColor holds the composed display colour. */
export const planetSurfaceOutput = /* glsl */ `
#ifndef TONE_MAPPING
  if(planetLinearOutput()) gl_FragColor.rgb=planetSceneLight(gl_FragColor.rgb);
#endif
`

/**
 * The last step of the air beside the planet: premultiplied display light that
 * may pass 1 to reach the glow. Its material is never tone-mapped.
 */
export const planetAirOutput = /* glsl */ `
  if(planetLinearOutput()) gl_FragColor.rgb=planetSceneLight(gl_FragColor.rgb);
`

/**
 * In place of a standard material's tone mapping, for moons and rings: the
 * renderer's own curve when it tone-maps, scene light as it is for a linear
 * destination, and the planet's ACES where nothing else would tone-map.
 */
export const planetToneMapping = /* glsl */ `
#ifdef TONE_MAPPING
  gl_FragColor.rgb=toneMapping(gl_FragColor.rgb);
#else
  if(!planetLinearOutput()) gl_FragColor.rgb=planetAces(gl_FragColor.rgb);
#endif
`
