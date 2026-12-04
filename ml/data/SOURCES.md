# Sources

Every fact, coordinate and dataset used by AstroLens, with where it came from and its licence.

## Object facts (`backend/app/data/objects.json`)

Retrieved Nov 16, 2026. Raw downloads are kept locally in `ml/data/raw/reference/` (not committed).

| What | Source | Licence |
| --- | --- | --- |
| Sky coordinates (RA, Dec) of the 10 deep-space objects | SIMBAD via the CDS Sesame name resolver, `https://cds.unistra.fr/cgi-bin/nph-sesame/-oxp/S?<name>` (queried as M42, M1, M57, M16, NGC3372, Barnard33, M45, M44, M13, NGC5139) | SIMBAD data, free for research and education; cite Wenger et al. 2000, A&AS 143, 9 |
| Distances, sizes, ages, brightness, constellations of deep-space objects | Wikipedia infobox of each object's article (link in that object's `sources`) | CC BY-SA 4.0 |
| Spin axes and rotation (`pole_ra_deg`, `pole_dec_deg`, `rotation_hours` of the Sun and planets; `tidally_locked` moons), added Dec 5, 2026 | IAU Working Group on Cartographic Coordinates and Rotational Elements, 2015 report: Archinal et al. (2018), *Celestial Mechanics and Dynamical Astronomy* 130:22, https://doi.org/10.1007/s10569-017-9805-5 (J2000 pole directions; periods from the prime-meridian rates, negative = retrograde). Checked against the axial tilts in NASA's planetary fact sheets, https://nssdc.gsfc.nasa.gov/planetary/factsheet/ (`tests/test_objects.py`) | Facts (published values) |
| Uranus's rings (`rings`: radius and width of its 11 inner rings, ζ to ε), added Dec 5, 2026 | Wikipedia, [Rings of Uranus](https://en.wikipedia.org/wiki/Rings_of_Uranus), table of ring properties (widths: middle of the stated range). The faint outer ν and μ rings are left out. Drawn in the scene from these sizes, but 4x wider (at least 120 km) and mid-grey instead of coal-dark, so they show on screen (display choices; `drawnRings` in `frontend/src/scene/SolarSystem.jsx`) | CC BY-SA 4.0 |
| `radius_ly` of deep-space objects (added Nov 17, 2026, for the true-distance view) | Wikipedia infobox `radius_ly` / `radius_pc` (Orion 13, Ring 0.1 pc = 0.33, Carina 230, Horsehead 3.5, Pleiades 20.34, Beehive 11.42, M13 84; Eagle half of its 70 × 55 ly); the Crab from its article text ("about 13 light-years across"); Omega Centauri half of the card's "roughly 150 light-years" diameter | CC BY-SA 4.0 |
| Planet radius, orbit, day length, temperature, moons; Sun and Moon data | Wikipedia infobox of each body's article (link in `sources`), which cites NASA/JPL fact sheets | CC BY-SA 4.0 |
| 16 further moons (added Nov 17, 2026): radius, distance from the planet, orbital period, discovery | Wikipedia infobox of each moon's article, read Nov 17, 2026 (Io's distance from the article text; Europa's as the mean of its periapsis and apoapsis; Rhea's radius 764 km as used in its infobox and on NASA's page) | CC BY-SA 4.0 |
| Moon summaries | Paraphrased from each moon's NASA Science page (`science.nasa.gov/<planet>/moons/<moon>/`, linked in `sources`) | Public domain (NASA) |
| Background reading linked on each card | NASA Science pages (`science.nasa.gov`), checked to load on Nov 16, 2026 | Public domain (NASA) |

Notes:
- Distances are rounded central values; Wikipedia gives uncertainties (for example the Crab Nebula is 6,500 ± 1,600 ly).
- `orbit_au` for Mars, Jupiter, Saturn and Uranus was converted from the km value in the infobox using 1 AU = 149,597,870.7 km.
- Moon counts change as new moons are confirmed, so they are marked "as of 2026".
- Card summaries are short paraphrases of the cited articles, written in plain language.

**Moon textures (added Nov 17, 2026; real maps Dec 5, 2026; sharper maps and fuller fills later on Dec 5).** `phobos.jpg` is the [Phobos Viking Mosaic](https://commons.wikimedia.org/wiki/File:Phobos_Viking_Mosaic_DLRcontrol_7200.jpg) (Planetary Data System / Phil Stooke, public domain). All 16 moon maps are downloaded with `python ml/scripts/fetch_scene_images.py` and stored at 2048 x 1024. Two display choices, not data, are made there: (1) Voyager 2 imaged only the southern halves of Miranda, Ariel, Titania, Oberon and Triton, so each unmapped area is filled with real surface from the other side of the globe (the mapped strip half a turn of longitude away, stretched to fit; the two are never in view together; `fill_unmapped`); (2) the Europa map is grey, so it is coloured along a ramp from reddish-brown to icy white, after NASA's realistic-colour mosaic PIA19048 (`colour_ramp`).

| File | Commons source | Author | Licence |
| --- | --- | --- | --- |
| `deimos.jpg` | [Deimos map by Askaniy.png](https://commons.wikimedia.org/wiki/File:Deimos_map_by_Askaniy.png) | Askaniy Anpilogov, John van Vliet | CC BY-SA 3.0 |
| `io.jpg` | [Io from Galileo and Voyager missions.jpg](https://commons.wikimedia.org/wiki/File:Io_from_Galileo_and_Voyager_missions.jpg) (PIA09257); grid painted out, reprojected from equal-area to 2:1 and polar caps blended by `fetch_scene_images.py` | NASA/JPL/USGS | Public domain |
| `europa.jpg` | [Jupiter II-Europa map NASA JPL Voyager.jpg](https://commons.wikimedia.org/wiki/File:Jupiter_II-Europa_map_NASA_JPL_Voyager.jpg); coloured by `fetch_scene_images.py` (see above) | Caltech/JPL/USGS | Public domain |
| `ganymede.jpg` | [Ganymede map by Askaniy.png](https://commons.wikimedia.org/wiki/File:Ganymede_map_by_Askaniy.png) | Askaniy Anpilogov, USGS, Björn Jónsson, NASA/JPL-Caltech/SwRI/MSSS/Brian Swift | CC BY-SA 3.0 |
| `callisto.jpg` | [Callisto map by Askaniy.png](https://commons.wikimedia.org/wiki/File:Callisto_map_by_Askaniy.png) | Askaniy Anpilogov, John van Vliet | CC BY-SA 3.0 |
| `titan.jpg` | [Titan map April 2011 full.png](https://commons.wikimedia.org/wiki/File:Titan_map_April_2011_full.png); recoloured to Titan's orange haze by `fetch_scene_images.py` (a display choice: the map is a near-infrared surface view, the eye sees the haze) | NASA | Public domain |
| `enceladus.jpg` | [Enceladus Color Map.jpg](https://commons.wikimedia.org/wiki/File:Enceladus_Color_Map.jpg) | NASA/JPL-Caltech/Space Science Institute/Lunar and Planetary Institute | Public domain |
| `mimas.jpg` | [Map of Mimas colorized 2014-04 PIA18437.jpg](https://commons.wikimedia.org/wiki/File:Map_of_Mimas_colorized_2014-04_PIA18437.jpg) | NASA/JPL-Caltech/Space Science Institute/Lunar and Planetary Institute | Public domain |
| `rhea.jpg` | [Rhea Color Map.jpg](https://commons.wikimedia.org/wiki/File:Rhea_Color_Map.jpg) | NASA/JPL-Caltech/Space Science Institute/Lunar and Planetary Institute | Public domain |
| `iapetus.jpg` | [Iapetus Color Map.jpg](https://commons.wikimedia.org/wiki/File:Iapetus_Color_Map.jpg) | NASA/JPL-Caltech/Space Science Institute/Lunar and Planetary Institute | Public domain |
| `miranda.jpg` | [Miranda map.jpg](https://commons.wikimedia.org/wiki/File:Miranda_map.jpg) | NASA/Robin Gilbert | Public domain |
| `ariel.jpg` | [Ariel map JPL USGS.jpg](https://commons.wikimedia.org/wiki/File:Ariel_map_JPL_USGS.jpg) | Caltech/JPL/USGS | Public domain |
| `titania.jpg` | [Titania map JPL USGS.jpg](https://commons.wikimedia.org/wiki/File:Titania_map_JPL_USGS.jpg) | Caltech/JPL/USGS | Public domain |
| `oberon.jpg` | [Oberon map JPL USGS.jpg](https://commons.wikimedia.org/wiki/File:Oberon_map_JPL_USGS.jpg) | Caltech/JPL/USGS | Public domain |
| `triton.jpg` | [Triton map no grid.jpg](https://commons.wikimedia.org/wiki/File:Triton_map_no_grid.jpg) | Image selection, radiometric calibration, geographic registration and photometric correction, and final mosaic assembly  | Public domain |

## Star catalogue (`frontend/public/data/hyg_stars.json`)

| What | Source | Licence |
| --- | --- | --- |
| 8,834 naked-eye stars (magnitude below 6.5): position, magnitude, colour index | HYG Database v4.1, `https://github.com/astronexus/HYG-Database` (`hyg/CURRENT/hygdata_v41.csv`) | CC BY-SA 4.0 |

Built with `python ml/scripts/build_stars.py ml/data/raw/hyg/hyg.csv frontend/public/data/hyg_stars.json`.

## Scene images (`frontend/public/textures/`)

Retrieved Nov 16, 2026 with `python ml/scripts/fetch_scene_images.py`, which also printed this table. Planet, Sun and Moon maps are by Solar System Scope (solarsystemscope.com), mirrored on Wikimedia Commons. Each nebula and cluster picture is the lead image of the Wikipedia article linked in that object's `sources`. All are free licences; CC BY and CC BY-SA images need the credit below, which the README links to.

| File | Commons source | Author | Licence |
| --- | --- | --- | --- |
| `sun.jpg` | [Solarsystemscope texture 2k sun.jpg](https://commons.wikimedia.org/wiki/File:Solarsystemscope_texture_2k_sun.jpg) | Solar System Scope | CC BY 4.0 |
| `mercury.jpg` | [Solarsystemscope texture 2k mercury.jpg](https://commons.wikimedia.org/wiki/File:Solarsystemscope_texture_2k_mercury.jpg) | Solar System Scope | CC BY 4.0 |
| `venus.jpg` | [Solarsystemscope texture 2k venus atmosphere.jpg](https://commons.wikimedia.org/wiki/File:Solarsystemscope_texture_2k_venus_atmosphere.jpg) | Solar System Scope | CC BY 4.0 |
| `earth.jpg` | [Solarsystemscope texture 2k earth daymap.jpg](https://commons.wikimedia.org/wiki/File:Solarsystemscope_texture_2k_earth_daymap.jpg) | Solar System Scope | CC BY 4.0 |
| `moon.jpg` | [Solarsystemscope texture 2k moon.jpg](https://commons.wikimedia.org/wiki/File:Solarsystemscope_texture_2k_moon.jpg) | Solar System Scope | CC BY 4.0 |
| `mars.jpg` | [Solarsystemscope texture 2k mars.jpg](https://commons.wikimedia.org/wiki/File:Solarsystemscope_texture_2k_mars.jpg) | Solar System Scope | CC BY 4.0 |
| `jupiter.jpg` | [Solarsystemscope texture 2k jupiter.jpg](https://commons.wikimedia.org/wiki/File:Solarsystemscope_texture_2k_jupiter.jpg) | Solar System Scope | CC BY 4.0 |
| `saturn.jpg` | [Solarsystemscope texture 2k saturn.jpg](https://commons.wikimedia.org/wiki/File:Solarsystemscope_texture_2k_saturn.jpg) | Solar System Scope | CC BY 4.0 |
| `uranus.jpg` | [Solarsystemscope texture 2k uranus.jpg](https://commons.wikimedia.org/wiki/File:Solarsystemscope_texture_2k_uranus.jpg) | Solar System Scope | CC BY 4.0 |
| `neptune.jpg` | [Solarsystemscope texture 2k neptune.jpg](https://commons.wikimedia.org/wiki/File:Solarsystemscope_texture_2k_neptune.jpg) | Solar System Scope | CC BY 4.0 |
| `orion_nebula.jpg` | [Orion Nebula - Hubble 2006 mosaic 18000.jpg](https://commons.wikimedia.org/wiki/File:Orion_Nebula_-_Hubble_2006_mosaic_18000.jpg) | NASA, ESA, M. Robberto (Space Telescope Science Institute/ESA) and the Hubble Space Telescope Orion Treasury Project Tea | Public domain |
| `crab_nebula.jpg` | [Crab Nebula.jpg](https://commons.wikimedia.org/wiki/File:Crab_Nebula.jpg) | NASA, ESA, J. Hester and A. Loll (Arizona State University) | Public domain |
| `ring_nebula.jpg` | [Webb captures detailed beauty of Ring Nebula (NIRCam image) (weic2320b).jpg](https://commons.wikimedia.org/wiki/File:Webb_captures_detailed_beauty_of_Ring_Nebula_(NIRCam_image)_(weic2320b).jpg) | ESA/Webb, NASA, CSA, M. Barlow, N. Cox, R. Wesson | CC BY 4.0 |
| `eagle_nebula.jpg` | [Eagle Nebula from ESO.jpg](https://commons.wikimedia.org/wiki/File:Eagle_Nebula_from_ESO.jpg) | ESO | CC BY 4.0 |
| `carina_nebula.jpg` | [Carina Nebula by Harel Boren (151851961, modified).jpg](https://commons.wikimedia.org/wiki/File:Carina_Nebula_by_Harel_Boren_(151851961,_modified).jpg) | Harel Boren | CC BY-SA 4.0 |
| `horsehead_nebula.jpg` | [Nebulosa testa di cavallo con SPECULOOS.jpg](https://commons.wikimedia.org/wiki/File:Nebulosa_testa_di_cavallo_con_SPECULOOS.jpg) | ESO | CC BY 4.0 |
| `pleiades.jpg` | [Pleiades large.jpg](https://commons.wikimedia.org/wiki/File:Pleiades_large.jpg) | NASA, ESA, AURA/Caltech, Palomar Observatory  The science team consists of: D. Soderblom and E. Nelan (STScI), F. Benedi | Public domain |
| `beehive_cluster.jpg` | [M44-Star-Cluster.png](https://commons.wikimedia.org/wiki/File:M44-Star-Cluster.png) | Chuck Ayoub | CC0 |
| `hercules_cluster.jpg` | [M13-Globular-Cluster.png](https://commons.wikimedia.org/wiki/File:M13-Globular-Cluster.png) | Chuck Ayoub | CC0 |
| `omega_centauri.jpg` | [Omega Centauri Stars.png](https://commons.wikimedia.org/wiki/File:Omega_Centauri_Stars.png) | Chuck Ayoub | CC0 |
| `saturn_ring.png` | [Solarsystemscope texture 2k saturn ring alpha.png](https://commons.wikimedia.org/wiki/File:Solarsystemscope_texture_2k_saturn_ring_alpha.png) | Solar System Scope | CC BY 4.0 |

## Training images (Phase 2)

Retrieved Nov 15-16, 2026. Every image's title, page link, author and licence is in `ml/data/manifest.csv` (Wikimedia Commons) or `ml/data/manifest_topup.csv` (space-agency archives); `ml/data/manifest_unknown.csv` lists the unknown-object test photos, and `ml/data/manifest_people.csv` the 77 photos of people (Wikimedia Commons, retrieved Dec 4, 2026) used only to test the face check. The images themselves are not committed. Counts are the 1,401 images used for training, validation and testing (`ml/data/split.csv`).

**Licence rule** (`ml/scripts/licences.py`, tested in `tests/test_licences.py`): only public domain, CC0, CC BY and CC BY-SA are used, plus NASA/JPL Photojournal images whose credit is NASA or JPL with no copyright notice. Non-commercial (NC), no-derivatives (ND), "all rights reserved" and copyrighted images are left out.

| Source | How it was searched | Images used | Licence |
| --- | --- | --- | --- |
| Wikimedia Commons | Categories and searches per class in `ml/data/collect_sources.json` (`ml/scripts/collect.py`) | 974 | Public domain 308, CC BY 2.0 272, CC BY-SA 4.0 125, CC BY 4.0 116, CC0 57, CC BY-SA 3.0 36, CC BY-SA 2.0 30, CC BY 3.0 25, CC BY-SA 3.0 IGO 4, CC BY 2.5 1 |
| ESA/Hubble (`esahubble.org`) | Archive searches in `ml/data/topup_sources.json` (`ml/scripts/topup.py`) | 158 | CC BY 4.0 |
| NASA/JPL Photojournal (`science.nasa.gov/photojournal`), found through the NASA Images API by PIA number | same | 143 | NASA images, not copyrighted |
| NASA DSCOVR EPIC (`epic.gsfc.nasa.gov`), whole-Earth photos | same | 39 | Public domain (NASA) |
| NOIRLab (`noirlab.edu`) | same | 37 | CC BY 4.0 |
| ESO (`eso.org`) | same | 30 | CC BY 4.0 |
| ESA/Webb (`esawebb.org`) | same | 20 | CC BY 4.0 |

Credit line for the archive images, as the licences ask: NASA, ESA, ESO, NOIRLab/NSF/AURA, ESA/Webb and the individual authors named in the manifests.

## Chat texts (Phase 4; moons added Nov 17, 2026)

Retrieved by `ml/scripts/collect_texts.py` (source list: each object's `sources` in `objects.json` plus `ml/data/text_sources.json`): the 20 original objects on Nov 16, 2026, the 16 moons on Nov 17, 2026. Each text is kept in `backend/app/data/corpus/<object_id>/` with its title, link, licence and date at the top, and the chat cites it by that title and link. 124 documents, 275,307 words (`ml/results/corpus_counts.json`).

| Source | Documents | Licence |
| --- | --- | --- |
| English Wikipedia | 49 | CC BY-SA 4.0 (Wikipedia contributors); reference lists and "See also" sections removed |
| Simple English Wikipedia | 32 | CC BY-SA 4.0 (Wikipedia contributors) |
| NASA Science (`science.nasa.gov`) | 43 | Public domain (NASA; not copyrighted in the United States) |

Simple English Wikipedia has no article for the Ring Nebula, Eagle Nebula, Beehive Cluster or M13; those objects have 3 documents each.

| Object | Documents | Words | Texts |
| --- | --- | --- | --- |
| Sun | 4 | 14,940 | [Wikipedia: Sun](https://en.wikipedia.org/wiki/Sun); [NASA Science: Sun](https://science.nasa.gov/sun/); [Simple English Wikipedia: Sun](https://simple.wikipedia.org/wiki/Sun); [NASA Science: Sun: Facts](https://science.nasa.gov/sun/facts/) |
| Mercury | 4 | 10,727 | [Wikipedia: Mercury (planet)](https://en.wikipedia.org/wiki/Mercury_(planet)); [NASA Science: Mercury](https://science.nasa.gov/mercury/); [Simple English Wikipedia: Mercury (planet)](https://simple.wikipedia.org/wiki/Mercury_(planet)); [NASA Science: Mercury: Facts](https://science.nasa.gov/mercury/facts/) |
| Venus | 4 | 12,869 | [Wikipedia: Venus](https://en.wikipedia.org/wiki/Venus); [NASA Science: Venus](https://science.nasa.gov/venus/); [Simple English Wikipedia: Venus](https://simple.wikipedia.org/wiki/Venus); [NASA Science: Venus: Facts](https://science.nasa.gov/venus/facts/) |
| Earth | 4 | 18,684 | [Wikipedia: Earth](https://en.wikipedia.org/wiki/Earth); [NASA Science: Earth](https://science.nasa.gov/earth/); [Simple English Wikipedia: Earth](https://simple.wikipedia.org/wiki/Earth); [NASA Science: Facts About Earth](https://science.nasa.gov/earth/facts/) |
| Moon | 4 | 17,059 | [Wikipedia: Moon](https://en.wikipedia.org/wiki/Moon); [NASA Science: Earth's Moon](https://science.nasa.gov/moon/); [Simple English Wikipedia: Moon](https://simple.wikipedia.org/wiki/Moon); [NASA Science: Moon Facts](https://science.nasa.gov/moon/facts/) |
| Mars | 4 | 14,518 | [Wikipedia: Mars](https://en.wikipedia.org/wiki/Mars); [NASA Science: Mars](https://science.nasa.gov/mars/); [Simple English Wikipedia: Mars](https://simple.wikipedia.org/wiki/Mars); [NASA Science: Mars: Facts](https://science.nasa.gov/mars/facts/) |
| Phobos | 3 | 4,537 | [Wikipedia: Phobos (moon)](https://en.wikipedia.org/wiki/Phobos_(moon)); [NASA Science: Phobos](https://science.nasa.gov/mars/moons/phobos/); [Simple English Wikipedia: Phobos (moon)](https://simple.wikipedia.org/wiki/Phobos_(moon)) |
| Deimos | 3 | 2,110 | [Wikipedia: Deimos (moon)](https://en.wikipedia.org/wiki/Deimos_(moon)); [NASA Science: Deimos](https://science.nasa.gov/mars/moons/deimos/); [Simple English Wikipedia: Deimos (moon)](https://simple.wikipedia.org/wiki/Deimos_(moon)) |
| Jupiter | 4 | 12,268 | [Wikipedia: Jupiter](https://en.wikipedia.org/wiki/Jupiter); [NASA Science: Jupiter](https://science.nasa.gov/jupiter/); [Simple English Wikipedia: Jupiter](https://simple.wikipedia.org/wiki/Jupiter); [NASA Science: Jupiter Facts](https://science.nasa.gov/jupiter/facts/) |
| Io | 3 | 8,322 | [Wikipedia: Io (moon)](https://en.wikipedia.org/wiki/Io_(moon)); [NASA Science: Io](https://science.nasa.gov/jupiter/jupiter-moons/io/); [Simple English Wikipedia: Io (moon)](https://simple.wikipedia.org/wiki/Io_(moon)) |
| Europa | 3 | 7,641 | [Wikipedia: Europa (moon)](https://en.wikipedia.org/wiki/Europa_(moon)); [NASA Science: Europa](https://science.nasa.gov/jupiter/jupiter-moons/europa/); [Simple English Wikipedia: Europa (moon)](https://simple.wikipedia.org/wiki/Europa_(moon)) |
| Ganymede | 3 | 6,863 | [Wikipedia: Ganymede (moon)](https://en.wikipedia.org/wiki/Ganymede_(moon)); [NASA Science: Ganymede](https://science.nasa.gov/jupiter/jupiter-moons/ganymede/); [Simple English Wikipedia: Ganymede (moon)](https://simple.wikipedia.org/wiki/Ganymede_(moon)) |
| Callisto | 3 | 5,304 | [Wikipedia: Callisto (moon)](https://en.wikipedia.org/wiki/Callisto_(moon)); [NASA Science: Callisto](https://science.nasa.gov/jupiter/jupiter-moons/callisto/); [Simple English Wikipedia: Callisto (moon)](https://simple.wikipedia.org/wiki/Callisto_(moon)) |
| Saturn | 4 | 9,205 | [Wikipedia: Saturn](https://en.wikipedia.org/wiki/Saturn); [NASA Science: Saturn](https://science.nasa.gov/saturn/); [Simple English Wikipedia: Saturn](https://simple.wikipedia.org/wiki/Saturn); [NASA Science: Saturn: Facts](https://science.nasa.gov/saturn/facts/) |
| Titan | 3 | 7,507 | [Wikipedia: Titan (moon)](https://en.wikipedia.org/wiki/Titan_(moon)); [NASA Science: Titan](https://science.nasa.gov/saturn/moons/titan/); [Simple English Wikipedia: Titan (moon)](https://simple.wikipedia.org/wiki/Titan_(moon)) |
| Enceladus | 3 | 8,379 | [Wikipedia: Enceladus](https://en.wikipedia.org/wiki/Enceladus); [NASA Science: Enceladus](https://science.nasa.gov/saturn/moons/enceladus/); [Simple English Wikipedia: Enceladus](https://simple.wikipedia.org/wiki/Enceladus) |
| Mimas | 3 | 2,347 | [Wikipedia: Mimas](https://en.wikipedia.org/wiki/Mimas); [NASA Science: Mimas](https://science.nasa.gov/saturn/moons/mimas/); [Simple English Wikipedia: Mimas (moon)](https://simple.wikipedia.org/wiki/Mimas_(moon)) |
| Rhea | 3 | 3,040 | [Wikipedia: Rhea (moon)](https://en.wikipedia.org/wiki/Rhea_(moon)); [NASA Science: Rhea](https://science.nasa.gov/saturn/moons/rhea/); [Simple English Wikipedia: Rhea (moon)](https://simple.wikipedia.org/wiki/Rhea_(moon)) |
| Iapetus | 3 | 3,902 | [Wikipedia: Iapetus (moon)](https://en.wikipedia.org/wiki/Iapetus_(moon)); [NASA Science: Iapetus](https://science.nasa.gov/saturn/moons/iapetus/); [Simple English Wikipedia: Iapetus (moon)](https://simple.wikipedia.org/wiki/Iapetus_(moon)) |
| Uranus | 4 | 11,753 | [Wikipedia: Uranus](https://en.wikipedia.org/wiki/Uranus); [NASA Science: Uranus](https://science.nasa.gov/uranus/); [Simple English Wikipedia: Uranus](https://simple.wikipedia.org/wiki/Uranus); [NASA Science: Uranus: Facts](https://science.nasa.gov/uranus/facts/) |
| Miranda | 3 | 4,756 | [Wikipedia: Miranda (moon)](https://en.wikipedia.org/wiki/Miranda_(moon)); [NASA Science: Miranda](https://science.nasa.gov/uranus/moons/miranda/); [Simple English Wikipedia: Miranda (moon)](https://simple.wikipedia.org/wiki/Miranda_(moon)) |
| Ariel | 3 | 3,873 | [Wikipedia: Ariel (moon)](https://en.wikipedia.org/wiki/Ariel_(moon)); [NASA Science: Ariel](https://science.nasa.gov/uranus/moons/ariel/); [Simple English Wikipedia: Ariel (moon)](https://simple.wikipedia.org/wiki/Ariel_(moon)) |
| Titania | 3 | 3,595 | [Wikipedia: Titania (moon)](https://en.wikipedia.org/wiki/Titania_(moon)); [NASA Science: Titania](https://science.nasa.gov/uranus/moons/titania/); [Simple English Wikipedia: Titania (moon)](https://simple.wikipedia.org/wiki/Titania_(moon)) |
| Oberon | 3 | 2,514 | [Wikipedia: Oberon (moon)](https://en.wikipedia.org/wiki/Oberon_(moon)); [NASA Science: Oberon](https://science.nasa.gov/uranus/moons/oberon/); [Simple English Wikipedia: Oberon (moon)](https://simple.wikipedia.org/wiki/Oberon_(moon)) |
| Neptune | 4 | 11,164 | [Wikipedia: Neptune](https://en.wikipedia.org/wiki/Neptune); [NASA Science: Neptune](https://science.nasa.gov/neptune/); [Simple English Wikipedia: Neptune](https://simple.wikipedia.org/wiki/Neptune); [NASA Science: Neptune: Facts](https://science.nasa.gov/neptune/facts/) |
| Triton | 3 | 5,376 | [Wikipedia: Triton (moon)](https://en.wikipedia.org/wiki/Triton_(moon)); [NASA Science: Triton](https://science.nasa.gov/neptune/moons/triton/); [Simple English Wikipedia: Triton (moon)](https://simple.wikipedia.org/wiki/Triton_(moon)) |
| Orion Nebula | 4 | 4,282 | [Wikipedia: Orion Nebula](https://en.wikipedia.org/wiki/Orion_Nebula); [NASA Science: Messier 42 (The Orion Nebula)](https://science.nasa.gov/mission/hubble/science/explore-the-night-sky/hubble-messier-catalog/messier-42/); [Simple English Wikipedia: Orion nebula](https://simple.wikipedia.org/wiki/Orion_nebula); [Wikipedia: Trapezium Cluster](https://en.wikipedia.org/wiki/Trapezium_Cluster) |
| Crab Nebula | 5 | 13,447 | [Wikipedia: Crab Nebula](https://en.wikipedia.org/wiki/Crab_Nebula); [NASA Science: Messier 1 (The Crab Nebula)](https://science.nasa.gov/mission/hubble/science/explore-the-night-sky/hubble-messier-catalog/messier-1/); [Simple English Wikipedia: Crab Nebula](https://simple.wikipedia.org/wiki/Crab_Nebula); [Wikipedia: Crab Pulsar](https://en.wikipedia.org/wiki/Crab_Pulsar); [Wikipedia: SN 1054](https://en.wikipedia.org/wiki/SN_1054) |
| Ring Nebula | 3 | 4,442 | [Wikipedia: Ring Nebula](https://en.wikipedia.org/wiki/Ring_Nebula); [NASA Science: Messier 57 (The Ring Nebula)](https://science.nasa.gov/mission/hubble/science/explore-the-night-sky/hubble-messier-catalog/messier-57/); [Wikipedia: Planetary nebula](https://en.wikipedia.org/wiki/Planetary_nebula) |
| Eagle Nebula | 3 | 2,260 | [Wikipedia: Eagle Nebula](https://en.wikipedia.org/wiki/Eagle_Nebula); [NASA Science: Messier 16 (The Eagle Nebula)](https://science.nasa.gov/mission/hubble/science/explore-the-night-sky/hubble-messier-catalog/messier-16/); [Wikipedia: Pillars of Creation](https://en.wikipedia.org/wiki/Pillars_of_Creation) |
| Carina Nebula | 4 | 10,955 | [Wikipedia: Carina Nebula](https://en.wikipedia.org/wiki/Carina_Nebula); [Simple English Wikipedia: Carina nebula](https://simple.wikipedia.org/wiki/Carina_nebula); [Wikipedia: Eta Carinae](https://en.wikipedia.org/wiki/Eta_Carinae); [Wikipedia: Mystic Mountain](https://en.wikipedia.org/wiki/Mystic_Mountain) |
| Horsehead Nebula | 4 | 1,271 | [Wikipedia: Horsehead Nebula](https://en.wikipedia.org/wiki/Horsehead_Nebula); [Simple English Wikipedia: Horsehead nebula](https://simple.wikipedia.org/wiki/Horsehead_nebula); [Wikipedia: IC 434](https://en.wikipedia.org/wiki/IC_434); [Wikipedia: Dark nebula](https://en.wikipedia.org/wiki/Dark_nebula) |
| Pleiades | 4 | 9,500 | [Wikipedia: Pleiades](https://en.wikipedia.org/wiki/Pleiades); [NASA Science: Messier 45 (The Pleiades)](https://science.nasa.gov/mission/hubble/science/explore-the-night-sky/hubble-messier-catalog/messier-45/); [Simple English Wikipedia: Pleiades](https://simple.wikipedia.org/wiki/Pleiades); [Wikipedia: Pleiades in folklore and literature](https://en.wikipedia.org/wiki/Pleiades_in_folklore_and_literature) |
| Beehive Cluster | 3 | 5,580 | [Wikipedia: Beehive Cluster](https://en.wikipedia.org/wiki/Beehive_Cluster); [NASA Science: Messier 44](https://science.nasa.gov/mission/hubble/science/explore-the-night-sky/hubble-messier-catalog/messier-44/); [Wikipedia: Open cluster](https://en.wikipedia.org/wiki/Open_cluster) |
| Hercules Cluster (M13) | 3 | 3,313 | [Wikipedia: Messier 13](https://en.wikipedia.org/wiki/Messier_13); [NASA Science: Messier 13 (The Hercules Cluster)](https://science.nasa.gov/mission/hubble/science/explore-the-night-sky/hubble-messier-catalog/messier-13/); [Wikipedia: Arecibo message](https://en.wikipedia.org/wiki/Arecibo_message) |
| Omega Centauri | 3 | 7,004 | [Wikipedia: Omega Centauri](https://en.wikipedia.org/wiki/Omega_Centauri); [Simple English Wikipedia: Omega Centauri](https://simple.wikipedia.org/wiki/Omega_Centauri); [Wikipedia: Globular cluster](https://en.wikipedia.org/wiki/Globular_cluster) |

**Embedding model:** `sentence-transformers/all-MiniLM-L6-v2` (Apache 2.0), revision `1110a243fdf4706b3f48f1d95db1a4f5529b4d41`, downloaded from Hugging Face.

**Face detector:** YuNet `face_detection_yunet_2023mar.onnx` (OpenCV Zoo, MIT licence, Shiqi Yu), from https://huggingface.co/opencv/face_detection_yunet, SHA-256 `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4`; downloaded by `ml/scripts/fetch_face_model.py`.
