// Credits page data, transcribed from ASSET_LEDGER.md (every third-party asset that ships, with
// its licence). Keep in step with the ledger: a new CC-BY, ODbL or OFL row adds an entry here.

export interface CreditGroup { heading: string; items: { what: string; who: string; licence: string; url?: string }[] }

export const CREDITS: readonly CreditGroup[] = [
  {
    heading: 'Bench props (Sketchfab, rematerialed in Blender)',
    items: [
      { what: 'Desk lamp', who: 'KaramellGlass', licence: 'CC BY 4.0', url: 'sketchfab.com/3d-models/desk-lamp-7377ec591df04445a1aae370017aaa13' },
      { what: 'Coffee mug', who: 'The Lister', licence: 'CC BY 4.0', url: 'sketchfab.com/3d-models/coffee-mug-6c95897de04143aeb5c75b7630707d27' },
      { what: 'Beakers', who: 'cesar.seidel', licence: 'CC BY 4.0', url: 'sketchfab.com/3d-models/beakers-b63ae471653f41e4b327cdcc796fc20c' },
    ],
  },
  {
    heading: 'Map data',
    items: [
      { what: 'Rail lines, stations and lakes', who: '(c) OpenStreetMap contributors', licence: 'ODbL 1.0', url: 'openstreetmap.org/copyright' },
      { what: 'Coastlines and land', who: 'Natural Earth', licence: 'Public domain', url: 'naturalearthdata.com' },
      { what: 'Town names and positions (Tokyo matching, Map Lab towns)', who: 'GeoNames', licence: 'CC BY 4.0', url: 'geonames.org' },
      { what: 'Map Lab land, lakes, roads and outlines', who: 'Natural Earth', licence: 'Public domain', url: 'naturalearthdata.com' },
      { what: 'Map Lab elevation', who: 'AWS Terrain Tiles (Mapzen; sources include SRTM, GMTED2010 and ETOPO1)', licence: 'Open data, attribution', url: 'registry.opendata.aws/terrain-tiles' },
    ],
  },
  {
    heading: 'Sound and voice',
    items: [
      { what: 'Music, lab ambience, sound effects and the PI voice memos', who: 'ElevenLabs music, sound and voice design models; the PI is an original designed voice', licence: 'Generated for this game' },
      { what: 'The sound of the mold (gel crackle, streaming swell, retraction rustle)', who: 'Synthesized live in the browser with the Web Audio API', licence: 'Original' },
    ],
  },
  {
    heading: 'Type',
    items: [
      { what: 'Literata', who: 'TypeTogether for Google Fonts', licence: 'SIL Open Font License 1.1', url: 'github.com/googlefonts/literata' },
      { what: 'IBM Plex Mono', who: 'IBM', licence: 'SIL Open Font License 1.1', url: 'github.com/IBM/plex' },
    ],
  },
  {
    heading: 'The science',
    items: [
      { what: 'Maze solving', who: 'Nakagaki, Yamada and Toth, Nature 407:470 (2000)', licence: 'Cited' },
      { what: 'Tokyo rail network', who: 'Tero et al., Science 327:439 (2010)', licence: 'Cited' },
    ],
  },
  {
    heading: 'Software',
    items: [
      { what: 'three.js', who: 'three.js authors', licence: 'MIT' },
      { what: 'Preact and Preact Signals', who: 'Preact team', licence: 'MIT' },
      { what: 'Delaunator', who: 'Mapbox', licence: 'ISC' },
      { what: 'Mediabunny (MP4 time-lapses)', who: 'Vanilagy', licence: 'MPL 2.0' },
      { what: 'gifenc (GIF time-lapses)', who: 'Matt DesLauriers', licence: 'MIT' },
      { what: 'fflate (saves and snapshots)', who: 'Arjun Barrett', licence: 'MIT' },
      { what: 'Fontsource packaging of the typefaces', who: 'Fontsource contributors', licence: 'MIT' },
    ],
  },
];
