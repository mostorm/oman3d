# OMAN 3D — telecom infrastructure map

An interactive 3D map of Oman's mobile network: every estimated cell-tower site as a 3D model,
data centres, subsea cables and landing stations, every building in the country, on exaggerated,
colour-shaded 3D terrain, with a simulated 2015–2025 EMF (electromagnetic field) measurement
history for every tower.

![stack](https://img.shields.io/badge/MapLibre_GL-5.24-38bdf8) ![deck.gl](https://img.shields.io/badge/deck.gl-9.4-a78bfa) ![no build](https://img.shields.io/badge/build-none-34d399)

## Run it

It's a static site with no build step. It can't be opened as `file://`, because the browser blocks
`fetch` of the data files there.

```powershell
python scripts/serve.py
```

Then open <http://localhost:5173>. `scripts/serve.py` is `python -m http.server` with
`Cache-Control: no-cache`, so a normal reload always picks up changed files. Any other static server
works too, but after updating the code press Ctrl+F5 once so the browser doesn't mix old and new scripts.

## What you can do

| | |
|---|---|
| **Fly to what you click** | Clicking a tower, building, data centre, landing station, wilayat or hexagon (or picking one in search or a list) flies into a tilted 3D close-up of it, centred in the part of the screen the panels leave free. Areas are framed whole. A map click never pulls the camera back out if you are already closer. Flights track the real ground height at the destination and lower the tilt if a hill would block the view (MapLibre 5.24's own `flyTo` loses the ground height on 3D terrain and can end inside a mountain). **Orbit** in the panel slowly circles the camera around the object; drag, scroll or `Esc` stops it. Turn it off with *Fly to what I click* under View. |
| **Every building** | All of Oman's buildings in 3D from zoom 13, streamed from the [Overture Maps](https://overturemaps.org) buildings theme (OpenStreetMap plus Microsoft, Google and Esri footprints). Colour them by **height** or by **data source**. Select a tower and the buildings around it are tinted by distance, with rings at 100 / 250 / 500 m and a count of how many buildings fall in each ring. |
| **Click a building** | Height and floors (real where the data has them, otherwise estimated, and labelled so), footprint and floor area, name and type when OpenStreetMap has them. **Which towers serve it**: the closest site of each operator with distance, direction, technologies and whether the building sits in one of its (simulated) sector beams, drawn on the map as animated radio links. Also nearby buildings, sites within 250 m / 500 m / 1 km, the nearest data centre and place, and the data sources. |
| **3D tower models** | All 8,629 sites are drawn as 3D models of their structure: lattice tower, monopole, rooftop mast, camouflaged palm or guyed mast. Up close each one has sector antennas pointing at its sector azimuths, 5G units, a microwave dish aimed at the nearest hub (or a VSAT dish), one cabinet per operator, a fence, guy wires and blinking aviation lights on structures ≥ 45 m. Towers near the camera get the detailed model; the rest get a light silhouette. Colour by **operator**, **technology** or **EMF level**. |
| **Spikes / Density** | The other two views: data columns sized by cells or EMF, and 3D hexagon bins of observed cells. Click a hexagon to list every tower inside it. |
| **Click a tower** | Sections for exposure, **Inside** (an elevation drawing of the site with its antennas, dishes, cabinets and power, a sector compass, and the base stations per operator inferred from the observed cells, including LTE eNB IDs), measurement history with CSV, the radio network with all cell IDs, and location. On the map you get sector beams, the audit point and a backhaul arc to the nearest data centre. |
| **Click a data centre** | Each facility has its own 3D model, built from public photos and renderings where they exist (e.g. Ooredoo Sohar's curved checkerboard building, the KOM4 crescent, Omantel's fort-style Ruwi tower, the Exahertz and Green Data City mining yards) and otherwise from published sizes and descriptions; the panel says which. Sites under construction get a crane, announced campuses a translucent scale guess. The panel covers the facility facts, an illustrative **Inside** layout, **Connectivity** (backbone links, landing stations and subsea systems within 60 km) and **Nearby** (towers within 5/10/25 km by operator, closest towers, other data centres). The map draws the ±1 km location circle and the 25 km ring. |
| **Click any area** | Click a wilayat on the map, or open a governorate from search, Insights or the wilayat panel. The area lights up, everything outside dims, and the panel lists **everything inside it**: every tower (sortable), data centres, landing stations, cables, places and wilayats, plus operator, technology, structure and backhaul breakdowns and the EMF trend. *Show only this area* hides everything else; *Sites CSV* exports the towers. |
| **Show only…** | Click a number at the top (tower sites, data centres, subsea cables) or the *only* button on a layer to isolate it. The data-centre and cable versions also open a list of all of them. A pill at the top brings everything back. |
| **Subsea cables** | 20 cable systems that land in Oman, with animated light pulses, and 3D landing-station buildings. Click a cable or a station for details. |
| **Terrain** | 3D terrain from the Copernicus GLO-30 elevation model (via [Mapterhorn](https://mapterhorn.com)) with an exaggeration slider and multi-directional hillshading, **terrain colours** on/off with four palettes (Desert, Neon, Thermal, Bands) that also shade the sea floor by depth, generated **contour lines**, **satellite imagery** and NASA **city lights at night**. Arabic place names are shaped right-to-left. |
| **Timeline** | Scrub or play 2015 → 2025. EMF colours, heatmap, 5G rollout (5G units appear on the models), and chips all update. |
| **Insights** | National dashboard: operator split, cells by technology, structure types, EMF trend, 5G rollout, sites per governorate, data centres. |
| **Tour** | Cinematic fly-through: Muscat → Barka → Al Hajar → Sohar → Musandam → Duqm → Salalah. |
| **Search** (`/`) | Tower IDs (e.g. `MCT-0004`), towns, wilayats, governorates, data centres, cables. |

Keys: `/` search · `Space` play/pause · `Shift+←/→` change year · `Esc` stop the tour or orbit, close the panel, or leave "show only".

Shareable links: the camera is stored in the URL hash (`#zoom/lat/lon/bearing/pitch`), and
`?site=MCT-0004` opens a specific tower, e.g. <http://localhost:5173/?site=MCT-0004>.

## Data

| Layer | Source | Real or simulated |
|---|---|---|
| Cell observations | [UN Geoportal — *Oman Cell Towers (OpenCelliD) 2023*](https://geoportal.un.org/arcgis/apps/mapviewer/index.html?layers=3facd927f58840fc8f14b9140c6f72bc), OpenCelliD CC BY-SA 4.0 | **Real.** 60,182 records → 29,985 unique Omani cells after removing duplicates and 212 UAE (MCC 424) records |
| Tower sites | Clusters of the cells above: per operator within 400 m, operators merged into one shared site within 120 m | **Derived estimate** |
| Operator, radio, cell IDs, first/last seen, range | OpenCelliD fields (MNC 02 Omantel, 03 Ooredoo, 06 Vodafone) | **Real** |
| Base stations per site (BTS / NodeB / eNodeB, eNB IDs) | Inferred from the observed cells | **Derived** |
| Ground elevation, hillshade, contours | Copernicus GLO-30 DEM (30 m) as Terrarium WebP tiles from [Mapterhorn](https://mapterhorn.com/attribution), up to z12 over Oman; contours generated in the browser with [maplibre-contour](https://github.com/onthegomap/maplibre-contour). Falls back to AWS Terrain Tiles if Mapterhorn can't be reached | **Real** |
| Sea-floor colours | AWS Terrain Tiles (Terrarium), which include bathymetry | **Real** |
| Structure, height, sectors, backhaul, power, 5G upgrade year | `scripts/build_data.py` (power is derived in the app from area type and backhaul) | **Simulated** |
| 3D models and equipment layout | Procedural meshes in `js/models.js` | **Illustrative** |
| EMF measurements 2015–2025 | `scripts/build_data.py` → `data/emf_measurements_simulated.csv` | **Simulated** |
| Data centres | 26 mapped facilities (19 operational) plus 2 announced projects with no site, compiled Nov 2026 from operator pages, press, DCD, PeeringDB and OSM. Sources are listed per facility in `data/datacenters.json` | **Real.** All coordinates are rounded to about 1 km, and `approx` marks town or campus centroids. The 3D models (`js/dclooks.js`) follow each building's look in public photos or renderings where those exist, otherwise published sizes; they stand at the rounded position, and real buildings under them are hidden |
| Subsea cables and landing points | TeleGeography Submarine Cable Map API (CC BY-NC-SA 3.0) | **Real** |
| Buildings | [Overture Maps Foundation](https://docs.overturemaps.org/guides/buildings/) buildings theme (ODbL) as PMTiles from `tiles.overturemaps.org`. The current release is looked up in Overture's [STAC catalog](https://stac.overturemaps.org/catalog.json) at startup, because Overture keeps only the last two monthly releases. If Overture can't be reached, the map falls back to the OpenStreetMap buildings in the CARTO basemap | **Real footprints.** In Oman most footprints have no height. Those use the floor count when there is one; otherwise they get an estimate from the building type, or 1–3 floors when the type is unknown |
| Wilayat boundaries | geoBoundaries OMN ADM2 (ODbL), grouped into the 11 current governorates | **Real** |
| Place names | GeoNames OM dump (CC BY 4.0) | **Real** |
| City lights | NASA Black Marble (VIIRS 2016) via NASA GIBS | **Real** |
| Basemap | CARTO Dark Matter © OpenStreetMap contributors. Imagery © Esri | **Real** |

> ⚠️ The EMF values are demo data. They are not TRA or operator measurements. The model uses
> plausible magnitudes (median ≈ 0.6 V/m, 95th percentile ≈ 4 V/m, max ≈ 9 V/m, all well under the ICNIRP
> 2020 general-public reference level of 41.25 V/m at 900 MHz). Each value is the root-sum-square of
> per-technology contributions. Contributions scale with structure type, urban density and carrier count,
> follow traffic trends (2G and 3G fading, 4G and 5G growing), and include noise and some missed audits
> (more in 2020).

## Rebuild the data

The pipeline is pure Python 3, with no dependencies.

```powershell
python -I scripts/build_data.py fetch --raw ..\oman3d-raw
python -I scripts/build_data.py build --raw ..\oman3d-raw --out data --tiles ..\oman3d-raw\terrain
```

Options: `--radius` (per-operator clustering radius in metres, default 400) and `--coloc` (shared-site
merge distance, default 120). Everything simulated is seeded from the site ID, so rebuilding with
the same inputs gives the same numbers.

## Project layout

```
index.html            page shell (MapLibre GL, deck.gl, Chart.js, maplibre-contour, pmtiles from CDN with SRI)
css/app.css           glass UI theme
js/main.js            map, terrain + colour relief, native layers, state, selection, LOD refresh, loop
js/camera.js          terrain-safe camera flights and orbit (works around MapLibre 5.24 losing the ground height in flyTo)
js/dclooks.js         facility-specific data-centre models, built from public photos and renderings
js/buildings.js       Overture buildings: release lookup, 3D layers, height estimates, clicked-building data, building counts
js/layers.js          deck.gl layers (3D models, spikes, hexes, cables, data centres, selection effects)
js/models.js          procedural 3D meshes (5 tower types + LOD silhouettes, antennas, dishes, cabinets, DC, CLS)
js/lod.js             picks the towers near the camera and builds the per-part model data
js/schematic.js       SVG drawings for the "Inside" sections
js/ui.js              controls, timeline, legend, search, detail panels, charts
js/data.js            loading + decoding the compact site arrays
js/tour.js            cinematic tour
scripts/build_data.py data pipeline
scripts/serve.py      local no-cache web server
data/                 generated datasets (sites, cells, cables, boundaries, places, data centres, EMF CSV)
```
