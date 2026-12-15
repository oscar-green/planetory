# Low-cloud circulation

## Earth relative to the ground

**Cloud tracks.** [Lonitz & Horváth, Figs. 2–3](https://www-cdn.eumetsat.int/files/2020-04/pdf_conf_p57_s1_02_lonitz_v.pdf#page=5)
found westward tropical trades and eastward midlatitude winds in both
hemispheres. Most east–west components fell within ±10 m/s. Their 2008
MISR/Meteosat-9 sample favoured low clouds over water and covered only the
Meteosat disk. Individual clouds can move faster.

**Belt positions.** These estimates use [NOAA’s 1991–2020 NCEP/NCAR winds](https://psl.noaa.gov/thredds/dodsC/Datasets/ncep.reanalysis.derived/pressure/uwnd.mon.ltm.1991-2020.nc.html)
at 850 hPa. Each latitude averages the eastward component (`uwnd`) equally
over 144 longitudes and 12 monthly means. This reanalysis approximates
low-level flow and includes clear skies.

- The mean changes sign near 27–28° in both hemispheres. At 15° it is
  −3.8 m/s north and −4.5 m/s south. At 45° it is +4.9 and +11.1 m/s.
- At 70° it is +1.2 m/s north and −2.2 m/s south. A symmetric reversal at
  60° would be a simplification. The 850 hPa level can lie below high terrain.

**Drift per rotation.** On a sphere, zonal wind `u` adds `360° × u / (ΩR cos φ)`
of longitude per prograde turn at latitude `φ`. [IERS Earth constants](https://hpiers.obspm.fr/eop-pc/index.php?index=constants&lang=en)
give equatorial speed `ΩR ≈ 465 m/s`. The means above imply about 3–4° west
at 15° and 5–12° east at 45°, roughly 1–3.4% of a turn. Apply this drift
once in the rotating frame. Longitude is undefined at the poles.

## Planetory’s wind profile

[weatherSim.ts](../src/surface/weatherSim.ts) uses one symmetric profile for
solid worlds. To reproduce the fit, take NOAA’s [850 hPa subset](https://psl.noaa.gov/thredds/dodsC/Datasets/ncep.reanalysis.derived/pressure/uwnd.mon.ltm.1991-2020.nc.ascii?uwnd%5B0:1:11%5D%5B2:1:2%5D%5B0:1:72%5D%5B0:1:143%5D)
and average the two hemispheres after the longitude and month averages above.
At 0°, 15° and 50° the means are −3.44, −4.18 and +8.59 m/s.
Use an Earth-sized sphere and treat one default 2,400-second turn as 24 hours.
A 1,800-second advection cycle then represents 64,800 Earth seconds.
Multiply each mean by `64800 / (6371000 × cos φ)` to get radians per cycle.
The three samples round to −0.035, −0.044 and +0.136.

Smooth transitions approximate the profile. A weak polar easterly avoids
dividing by a vanishing cosine near the poles. For visibility the renderer
multiplies these rates by nine at 1× Wind speed. That gives about 30° west
per default day at 15° and 94° east at 50°, before eddies or storms. These are visual choices.
Storm lifetimes and paths are stylised independently of the wind fit.

The surface already rotates. Both broad weather and fine detail sample the
wind in surface coordinates. The detail uses two short, overlapping traces
to avoid indefinite stretching. Changing Spin speed leaves the wind clock
alone, so you can stop the planet and watch the clouds.

## Limits of extrapolation

- **Retrograde.** With east held fixed, reversing the zonal belts matches
  [Mikolajewicz et al., Figs. 2 and 4](https://esd.copernicus.org/articles/9/1191/2018/)
  to first order. Their model reversed Coriolis and the Sun’s daily path.
  Storm tracks also shifted geographically, so simply playing weather
  backwards misses regional changes.
- **Slow rotation.** [Kaspi & Showman, Fig. 5](https://arxiv.org/pdf/1407.6349#page=6)
  found wider Hadley cells and fewer jets as spin slowed on a seasonless
  aquaplanet without clouds. In [Haqq-Misra et al., Fig. 7](https://arxiv.org/abs/1710.00435),
  slow synchronously rotating worlds had surface flow toward the point under
  the star. Fixed Earth belts and a constant wind-to-spin ratio are rendering
  choices outside Earth conditions. At zero spin, use drift per unit time.
