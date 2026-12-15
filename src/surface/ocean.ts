import { lookLiteral } from './lookTuning.js'
import { CYCLONE_SLOTS } from './clouds.js'

/*
 * Ocean colour and light. The solid shader supplies the visible wet edge
 * for colour and reflections. Placement still uses the canonical height.
 *
 * Colour (PLANET_ORBIT_SEA): even deep water by temperature and nutrients, the
 * bottom through shallow water by depth and shelf breadth, silt plumes and
 * blooms where the baked sea-glow tile puts nutrients, and broken pack ice at
 * the edge of the canonical sea ice. Without it, the older look: depth bands
 * and plankton thresholded along the eddies.
 *
 * Light: the sun glint follows Cox and Munk's (1954) wave-slope statistics. Wind
 * comes from a zonal climatology (doldrums, trades, horse latitudes, westerlies),
 * gusts drifting with the weather and the weather's own cyclones. Wave slopes
 * are always sub-pixel from orbit, so the slope distribution is already the
 * filtered BRDF (the idea in Bruneton, Neyret and Holzschuch 2010) and the glint
 * never sparkles. Current slicks change only the roughness, so they appear only
 * inside the glint, as in astronaut photographs. Fresnel sky reflection
 * brightens toward the limb.
 *
 * Compiled into the solid program when PLANET_OCEAN is defined (see view.ts).
 */
export const oceanSampling = () => /* glsl */ `
#ifdef PLANET_OCEAN
#if PLANET_DETAIL_LAYERS >= 2
#define OCEAN_EDDY_OCTAVES 4
#else
#define OCEAN_EDDY_OCTAVES 2
#endif
struct Sea { vec3 upwind; vec2 mss; float speed; float eddy; };
Sea calmSea() { return Sea(vec3(1.0,0.0,0.0),vec2(0.02),0.0,0.0); }
/** Wind speed (m/s), upwind direction and Cox-Munk slope variances for water at n. */
Sea seaState(vec3 n, float footprint) {
  Sea sea;
  // The weather's drifting frame, where the cyclones live (see clouds.ts).
  vec3 w=vec3(n.x*uCloudDrift.x-n.z*uCloudDrift.y,n.y,n.x*uCloudDrift.y+n.z*uCloudDrift.x);
  vec3 east=vec3(n.z,0.0,-n.x);
  east=dot(east,east)>1e-8?normalize(east):vec3(1.0,0.0,0.0);
#ifdef PLANET_WEATHER
  vec3 wind=weatherWind(w);
  wind=vec3(wind.x*uCloudDrift.x+wind.z*uCloudDrift.y,wind.y,-wind.x*uCloudDrift.y+wind.z*uCloudDrift.x);
  wind-=n*dot(wind,n);
  float speed=clamp(length(wind)*40.0,1.5,28.0);
  vec3 upwind=length(wind)>0.001?normalize(wind):east;
#else
  float lat=abs(n.y);
  // Doldrums, trades near 15 degrees, calm horse latitudes, westerlies near 48.
  float speed=1.5+5.0*exp(-pow((lat-0.27)/0.12,2.0))+7.5*exp(-pow((lat-0.74)/0.14,2.0));
  float storm=0.0;
  vec3 swirl=east;
  for(int i=0;i<${CYCLONE_SLOTS};i++) {
    vec4 cyclone=uCyclones[i];
    float radius=abs(cyclone.w);
    if(radius<=0.0) continue;
    float distance2=2.0*max(0.0,1.0-dot(w,cyclone.xyz))/(radius*radius);
    if(distance2>9.0) continue;
    // Gales around the storm with a calmer eye.
    float gale=exp(-distance2*0.8)*(1.0-exp(-distance2*12.0));
    if(gale>storm) {
      storm=gale;
      swirl=cross(cyclone.xyz,w);
    }
  }
  swirl=vec3(swirl.x*uCloudDrift.x+swirl.z*uCloudDrift.y,swirl.y,-swirl.x*uCloudDrift.y+swirl.z*uCloudDrift.x);
  float gust=terrainNoise(w*4.0+uCloudSeed*0.5+uCloudEvolution*0.6);
  speed=speed*(0.2+1.6*gust*gust)+storm*16.0;
  vec3 upwind=normalize(mix(east,normalize(swirl+east*1e-4),smoothstep(0.0,0.4,storm)));
#endif
  // Gusty patches drift with the weather; wind rows streak along the zonal flow.
  float patches=terrainNoise(w*13.0-uCloudSeed*0.5+uCloudEvolution*0.3)-0.5;
  float rowFade=1.0-smoothstep(0.2,0.6,footprint*55.0);
  float rows=(terrainNoise(vec3(w.x*14.0,w.y*55.0,w.z*14.0)+uCloudSeed)-0.5)*rowFade;
  // Roughness texture: gusty patches and wind rows change the slope variance
  // by several times, which is what gives real glints their mottled streaks.
  float grain=exp(patches*0.8+rows*1.4);
  sea.upwind=normalize(upwind-n*dot(upwind,n));
  sea.speed=speed;
  // Current eddies: warped fBm shared by plankton, sediment and slicks.
  vec3 q=n*5.0+uCloudSeed*0.11;
  vec3 warp=vec3(terrainNoise(q*0.7+1.7),terrainNoise(q*0.7-4.4),terrainNoise(q*0.7+8.2))-0.5;
  q+=warp*2.6;
  sea.eddy=latticeFbm(q,2.0,OCEAN_EDDY_OCTAVES,0.55,footprint*12.0);
  // Cox and Munk: clean sea upwind/crosswind variances, and oil-slick values.
  vec2 clean=vec2(0.00316*speed+0.001,0.003+0.00192*speed);
  vec2 slick=vec2(0.005+0.00078*speed,0.003+0.00084*speed);
  // Surfactant slicks gather along the eddy fronts in thin filaments. The line
  // widens to a pixel and fades by coverage instead of aliasing.
  float pixel=footprint*45.0;
  float fronts=min(abs(sea.eddy-0.08),abs(sea.eddy+0.18)*1.4);
  float filament=1.0-smoothstep(0.0,0.06+pixel,fronts);
  float slicks=filament*min(1.0,0.1/(0.1+pixel))*0.8+smoothstep(0.25,0.55,sea.eddy)*0.35;
  // Scaled down a little: a tighter, brighter lobe reads as metal, not haze.
  sea.mss=mix(clean,slick,clamp(slicks,0.0,1.0))*grain*${lookLiteral('glintSize', '0.7')};
  return sea;
}
#ifdef PLANET_ORBIT_SEA
/**
 * Water colour as orbit shows it. Open water is one even, dark colour from the
 * authored ocean that shifts gently with temperature and nutrients and never
 * shows the depth past the shelf or a hard edge. Colour comes from causes the
 * surface worker baked into the sea-glow tile (seaGlow.ts): river plumes carried
 * along the coast are silty near the mouth and green further on, blooms grow
 * only where nutrients are, and bright banks need a broad shallow shelf. The
 * bottom shows through shallow water by depth along the view path.
 */
vec3 seaColour(vec3 n, vec2 uv, float below, float moisture, float footprint, Sea sea) {
  float lat=abs(n.y);
  float cold=smoothstep(0.45,0.85,lat+(0.95-uWarmth)*0.8);
  float bright=length(uOcean);
  // Glow (sqrt), its wide haze (sqrt), travel from the river mouth and shelf breadth.
  vec4 baked=sampleSeaGlow(uv);
  float fed=baked.r*baked.r,haze=baked.g*baked.g,young=1.0-smoothstep(0.03,0.3,baked.b),broad=smoothstep(0.03,0.4,baked.a);
  // Warm gyres hold the deepest, clearest blue; cold, upwelling and river-fed
  // water is greener and greyer. The eddies only nudge it.
  vec3 water=uOcean*vec3(0.15,0.2,0.34);
  float productive=clamp(cold*0.75+(1.0-smoothstep(0.0,0.12,lat))*0.2+haze*0.8+sea.eddy*0.12,0.0,1.0);
  vec3 green=mix(uOcean*vec3(0.12,0.24,0.26),vec3(dot(water,vec3(0.3333)))*vec3(0.85,1.1,1.0)*1.2,cold);
  water=mix(water,green,productive*0.5);
  // Shelf seas are lighter and greener than the ocean, broad ones far out.
  float shelfSea=exp(-below/(0.012+0.03*broad))*(0.5+0.5*broad);
  water=mix(water,mix(uOcean*vec3(0.42,0.66,0.74),PLANET_SHALLOWS*bright*0.8,0.3),shelfSea*0.75);
  // Blooms: only where nutrients are, in some regions at a time, as soft pale
  // swirls along the eddies. A filament widens to a pixel and fades by cover.
  float season=smoothstep(0.42,0.72,terrainNoise(n*2.3+uCloudSeed*0.37+3.0));
  float pixel=footprint*45.0;
  float swirl=(1.0-smoothstep(0.0,0.1+pixel,abs(sea.eddy-0.1)))*min(1.0,0.1/(0.1+pixel));
  float bloom=clamp(cold*smoothstep(0.35,0.65,lat)*0.7+fed*2.5,0.0,1.0)*season*(smoothstep(-0.15,0.45,sea.eddy)*0.5+swirl*0.5);
  vec3 milky=mix(uOcean*1.3,vec3(0.2,0.5,0.52)*bright*1.6,0.6);
  vec3 algae=mix(uOcean,vec3(0.1,0.42,0.3)*bright*1.4,0.6);
  water=mix(water,mix(milky,algae,cold),bloom*0.45);
  // Silt near the mouths, carried along the coast by the baked plume.
  float silt=smoothstep(0.02,0.45,fed)*young*smoothstep(0.25,0.6,moisture+fed)*(0.6+0.8*smoothstep(-0.3,0.4,sea.eddy));
  vec3 sediment=mix(vec3(0.26,0.18,0.055)*(0.6+0.4*min(bright*4.0,2.0)),uOcean,0.1);
  // The bottom through shallow water: broad shelves are sand and carbonate
  // banks that light up well offshore; steep coasts drop off within a texel.
  // Clear warm water shows the bottom deepest; silt and cold seas hide it.
  float resolved=1.0-smoothstep(0.15,0.5,footprint*240.0);
  float bars=resolved>0.0?latticeFbm(n+uCloudSeed*0.13,240.0,3,0.55,footprint)*resolved:0.0;
  float clarity=(1.0-cold*0.6)*(1.0-silt*0.7);
  float reach=mix(0.004,0.014,broad)*clarity*(0.75+0.5*terrainNoise(n*11.0+uCloudSeed*0.2));
  float muv=max(dot(n,toViewer),0.1);
  float depth=max(below*(1.0-bars*0.6),0.0);
  float seen=exp(-depth/max(reach,1e-4)*(0.5+0.5/muv));
  float sand=clamp(0.35+broad*0.8+(terrainNoise(n*23.0-uCloudSeed*0.4)-0.5)*0.7,0.0,1.0)*(1.0-cold*0.7);
  vec3 floorColour=mix(mix(uOcean*0.9,vec3(0.06,0.12,0.08)*bright*2.0,0.4),mix(uOcean*1.5,PLANET_SHALLOWS*bright*1.9,0.55),sand)*(1.0+bars*0.25);
  water=mix(water,floorColour,seen*0.85);
#if PLANET_DETAIL_LAYERS >= 2
  // Warm, clear shelves collect pale banks with darker channels cut
  // through them. Only the bottom colour varies, never the waterline.
  float shelf=clarity*broad*(1.0-smoothstep(0.008,0.048,below));
  if(shelf>0.0) {
    // Reuse the sand ripples and currents already sampled for the water.
    float shoal=(bars+sea.eddy)*0.55;
    float channel=abs(shoal+sea.eddy*0.42);
    float bank=smoothstep(0.045,0.38,channel+bars*0.35);
    float sandbar=exp(-abs(below-0.012+shoal*0.011)*85.0/muv);
    vec3 turquoise=mix(uOcean,PLANET_SHALLOWS*bright*2.0,0.76);
    water=mix(water,turquoise,shelf*sandbar*(0.14+bank*0.74));
    // Offshore carbonate rim. Gaps in the crest continue into the lagoon.
    float habitat=shelf*resolved*(1.0-uTar)*smoothstep(0.7,0.9,uWarmth)*(1.0-cold)
      *(1.0-smoothstep(0.03,0.24,fed+silt))*smoothstep(0.002,0.010,below);
    if(habitat>0.0) {
      float shoals=terrainNoise(n*84.0+uCloudSeed*0.31)-0.5;
      float fineReef=forgeOctaveFade(1580.0,footprint);
      float rubble=fineReef>0.0?(terrainNoise(FORGE_TURN*n*1580.0-uCloudSeed*0.19+bars*1.65)-0.5)*fineReef:0.0;
      float edge=below*48.0-0.90+shoals*0.90+sea.eddy*0.29+bars*0.33+rubble*0.136;
      float growth=smoothstep(-0.21,0.14,bars+rubble*0.40+shoals*0.36);
      float crest=1.0-smoothstep(0.01,0.111+footprint*80.0,abs(edge));
      float lagoon=1.0-smoothstep(0.05,0.46,abs(edge+0.20));
      vec3 coral=mix(turquoise*1.52,vec3(0.50,0.78,0.56)*bright*3.1,0.66);
      water=mix(water,uOcean*vec3(0.19,0.36,0.56),habitat*lagoon*(1.0-growth)*0.84);
      water=mix(water,turquoise*1.26,habitat*lagoon*growth*0.60);
      water=mix(water,coral,habitat*growth*crest*(0.77+0.45*rubble));
    }
  }
  // Follow the baked river plume back through small eddies. Each step
  // bends the flow along a contour on the sphere and caps the travel.
  float estuary=resolved*young*smoothstep(0.048,0.13,fed)*(1.0-cold)*(1.0-uTar);
  if(estuary>0.0) {
    vec3 tide=n;
    float frequency=180.0;
    for(int k=0;k<4;k++) {
      vec3 flow=cross(tide,noised(tide*frequency+uCloudSeed*0.19+float(k)*13.2).yzw);
      tide=normalize(tide+flow*(0.33/frequency)*inversesqrt(1.0+dot(flow,flow)*0.46));
      frequency*=0.54;
    }
    // The broad plume above is cubic. One bilinear tap suffices for the streaks.
    vec4 carried=landLightTile(sphereUv(tide),3.0);
    float load=carried.r*carried.r;
    float bands=latticeFbm(tide+uCloudSeed*0.3,70.0,3,0.55,footprint*3.0,1.86)+0.25*sea.eddy;
    float muddy=smoothstep(0.045,0.49,load*(1.0+bands))*(1.0-smoothstep(0.03,0.3,carried.b));
    float brackish=smoothstep(0.006,0.16,load)*(1.0-smoothstep(0.08,0.55,load));
    water=mix(water,PLANET_SHALLOWS*bright*1.35,estuary*brackish*clamp(0.11+bands*0.27,0.0,1.0));
    sediment*=mix(vec3(1.0),vec3(0.94,1.08,1.32)*(0.98+bands*0.58),estuary);
    silt=mix(silt,muddy,estuary*0.68);
  }
#endif
  water=mix(water,sediment,min(silt,1.0)*0.6*(1.0-cold*0.4));
  // Less of the light below gets out at grazing angles; the sky's reflection
  // takes over there (oceanLight).
  water*=1.0-pow(1.0-muv,5.0)*0.9;
  float foam=min(0.2,2.95e-6*pow(sea.speed,3.52));
  return mix(water,vec3(0.72,0.76,0.78),foam);
}
#else
/** Water colour by depth, temperature, sediment and plankton. */
vec3 seaColour(vec3 n, vec2 uv, float below, float moisture, float footprint, Sea sea) {
  float lat=abs(n.y);
  float cold=smoothstep(0.45,0.85,lat+(0.95-uWarmth)*0.8);
  float bright=length(uOcean);
  // Deep basins are near-black navy; open ocean keeps the authored colour.
  vec3 water=mix(uOcean*vec3(0.6,0.72,0.86),uOcean*vec3(0.09,0.13,0.24),smoothstep(0.01,0.15,${lookLiteral('seaDepth', 'below')}));
  // Polar seas: colder, greyer and greener.
  vec3 polar=vec3(dot(water,vec3(0.33)))*vec3(0.78,1.02,0.98)*1.1;
  water=mix(water,polar,cold*0.55);
  // Plankton follows nutrients: cold water and coastal upwelling.
  float coastal=1.0-smoothstep(0.0,0.06,below);
  float nutrients=0.35+cold*0.6+coastal*0.5;
  // Blooms trace the eddies in filaments, lighter and greener than open water.
  float filaments=smoothstep(0.45,0.9,1.0-abs(sea.eddy-0.05)*3.2);
  float bloom=clamp((filaments*0.75+smoothstep(0.0,0.4,sea.eddy)*0.35)*nutrients,0.0,1.0);
  vec3 plankton=mix(uOcean,vec3(0.08,0.5,0.38)*bright,0.65)*1.25;
  water=mix(water,plankton,bloom*0.6);
  // Milky turquoise coccolith blooms in the swirls of cool seas.
  float milky=smoothstep(0.32,0.6,sea.eddy)*smoothstep(0.15,0.5,cold)*(1.0-cold*0.6);
  water=mix(water,vec3(0.16,0.46,0.5)*bright*1.7,milky*0.6);
  // Shallows: sandy turquoise banks in warm seas, murky green shelves in cold.
  float shallow=1.0-smoothstep(0.0,0.022,below);
  // Reef texture only where the banks show.
  float reef=shallow>0.0?terrainNoise(n*90.0+uCloudSeed)*(1.0-smoothstep(0.2,0.6,footprint*90.0))-0.5:0.0;
  vec3 banks=mix(uOcean*1.5,PLANET_SHALLOWS*bright*1.9,0.55)*(1.0+reef*0.35);
  vec3 murk=mix(uOcean,vec3(0.14,0.24,0.18)*bright*1.6,0.6);
  water=mix(water,mix(banks,murk,cold),shallow*0.85);
  // Sediment plumes spread from wet coasts along the currents.
  float plume=(1.0-smoothstep(0.0,0.02+0.04*max(sea.eddy,0.0),below))*smoothstep(0.35,0.75,moisture);
  water=mix(water,vec3(0.24,0.22,0.13)*bright*1.6,plume*0.45*(1.0-cold*0.5));
  // Whitecap haze where the wind blows hard (Monahan's foam fraction).
  float foam=min(0.2,2.95e-6*pow(sea.speed,3.52));
  return mix(water,vec3(0.72,0.76,0.78),foam);
}
#endif
/** Open water at shading height h: its albedo and the sea state for its glint.
 * surf: the shore's surf line, 0 offshore. */
vec3 oceanWater(vec3 n, vec2 uv, float h, float moisture, float surf, float footprint, out Sea sea) {
  float below=max(uSea-h,0.0);
  sea=seaState(n,footprint);
  vec3 water=seaColour(n,uv,below,moisture,footprint,sea);
  // Breakers only where the wind drives them onto the shore.
  water=mix(water,vec3(0.75,0.8,0.82),surf*0.22*smoothstep(2.0,9.0,sea.speed)*(1.0-uTar));
  if(uTar>0.5) {
    // Tar pits: near-black bitumen, browner where it thins at the shore.
    water=mix(PLANET_TAR_DEEP,PLANET_TAR_SHORE,smoothstep(uSea-0.03,uSea,h));
    // Viscous tar damps the waves: a tight, glossy glint.
    sea.mss=vec2(0.004,0.003);
  }
  return water;
}
/** Ragged pack ice: the canonical sea-ice edge broken into floes and leads.
 * Leads only thin the ice, and the floes fade to the smooth edge before they
 * shrink to a few pixels. */
float seaIceCover(float ice, vec3 n, float footprint) {
  if(ice<=0.003||ice>=0.997) return ice;
  float floes=latticeFbm(n+uCloudSeed*0.2+5.0,110.0,2,0.55,footprint)*0.5+0.5;
  float resolved=1.0-smoothstep(0.12,0.35,110.0*footprint);
  float threshold=0.5+(floes-0.5)*1.7;
  return mix(ice,smoothstep(threshold-0.12,threshold+0.12,ice),resolved*0.55);
}
/** Smith masking for Gaussian slopes (Walter et al. 2007 rational fit). */
float seaMasking(float mu, float roughness) {
  float a=mu/(roughness*sqrt(max(1.0-mu*mu,1e-6)));
  return a<1.6?(1.0-1.259*a+0.396*a*a)/(3.535*a+2.181*a*a):0.0;
}
/** Sun glint radiance per unit irradiance: Cox-Munk slopes, Smith masking, Schlick Fresnel. */
float seaGlint(vec3 n, Sea sea, float f0) {
  float mus=dot(n,uSun);
  if(mus<=0.0) return 0.0;
  float muv=max(dot(n,toViewer),0.02);
  vec3 halfway=normalize(uSun+toViewer);
  float muh=max(dot(halfway,n),0.05);
  vec3 across=cross(n,sea.upwind);
  float zx=dot(halfway,sea.upwind)/muh,zy=dot(halfway,across)/muh;
  float slopes=exp(-0.5*(zx*zx/sea.mss.x+zy*zy/sea.mss.y))/(6.2831853*sqrt(sea.mss.x*sea.mss.y));
  float fresnel=f0+(1.0-f0)*pow(1.0-max(dot(toViewer,halfway),0.0),5.0);
  float roughness=sqrt(sea.mss.x+sea.mss.y);
  float masking=1.0/(1.0+seaMasking(muv,roughness)+seaMasking(mus,roughness));
  return fresnel*slopes*masking/(4.0*muv*muh*muh*muh*muh)*smoothstep(0.0,0.05,mus);
}
/** Light reflected by water: glint on open water and meltwater, and the sky on
 * open water. open and melt are coverages; lit carries ring/moon shadow. */
vec3 oceanLight(vec3 n, Sea sea, float sunDot, vec3 sunlight, float open, float melt, float lit, float cloud, float sunTransmission) {
  float muv=max(dot(n,toViewer),0.0);
  float glint=seaGlint(n,sea,mix(0.02,0.045,uTar));
  // Sunlight crosses the air twice: the glint warms toward limb and terminator.
  vec3 path=exp(-uAirDensity*uAirScatter*0.05*(1.0/max(sunDot,0.03)+1.0/max(muv,0.03)));
  vec3 sheen=mix(vec3(1.0),0.6+0.4*cos(6.2832*(pow(1.0-muv,3.0)*2.5+vec3(0.0,0.33,0.67))),0.5*uTar);
  // Cloud scatters the glint away rather than letting it glow through as a veil.
  float clear=(1.0-cloud)*(1.0-cloud);
  vec3 light=sheen*vec3(1.0,0.96,0.88)*glint*${lookLiteral('glintBrightness', '3.6')}*sunlight*path*(open+melt)*lit*clear*sunTransmission;
  // Open water reflects the sky, more strongly toward the limb, tinted by the air.
  float roughness=sqrt(sea.mss.x+sea.mss.y);
  float skyFresnel=0.02+0.98*pow(1.0-muv,5.0)/(1.0+roughness*6.0);
#if PLANET_DETAIL_LAYERS >= 3 && defined(PLANET_CLOUD_LIGHT)
  // Mirror the cloud deck on open water. A wind-roughened surface sees a
  // wider cone of sky, blurred further along a grazing reflection.
  vec3 ray=reflect(-toViewer,n);
  float travel=cloudShellDistance(n,ray,CLOUD_TOP);
  float blur=log2(1.0+roughness*travel*4.0/WEATHER_TEXEL);
  float reflected=weatherNear(weatherFrame(normalize(n+ray*travel)),blur);
  float deck=smoothstep(0.0,0.22,reflected-cloudThreshold())*smoothstep(0.0,0.08,uClouds)*uCloudAmount;
  light+=uCloudTint*sunlight*deck*max(sunDot,0.0)*skyFresnel*open*lit*(1.0-cloud)*(1.0-uTar);
#endif
  return light+uAirScatter*min(uAirDensity,1.2)*skyFresnel*0.16*smoothstep(-0.05,0.3,sunDot)*open*(1.0-cloud);
}
#endif
`
