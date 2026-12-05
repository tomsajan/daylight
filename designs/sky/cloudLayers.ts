/**
 * The cloud map's layers over the background map: the relief, the forecast grid's pictures (low
 * cloud, higher cloud, fog, rain or snow), and the ground above the low cloud's top in green.
 */
import type { ExpressionSpecification, ImageSource, Map as MapLibreMap } from 'maplibre-gl';
import { gridHour, gridPixels, latticeCorners, type Grid, type GridLayer } from '$core/sky/cloudgrid';
import { TERRAIN_CREDIT, TERRARIUM_URL } from '$core/terrain/tiles';

export const GRID_LAYERS: GridLayer[] = ['low', 'higher', 'fog', 'rain'];
/** How strongly each layer shows at its fullest: the cloud lightly, so the ground above it shows through. */
const OPACITY: Record<GridLayer, number> = { low: 0.45, higher: 0.45, fog: 0.6, rain: 0.7 };
export type CloudLayerId = GridLayer | 'above';

/** Green for the ground above the line, amber for the last 80 m under it. */
export const ABOVE = 'rgb(61, 220, 132)';
export const NEAR = 'rgb(255, 179, 71)';

const PLACEHOLDER: [[number, number], [number, number], [number, number], [number, number]] = [
  [0, 1],
  [1, 1],
  [1, 0],
  [0, 0],
];

export function addCloudLayers(m: MapLibreMap): void {
  if (m.getSource('dem')) return;
  const before = m.getStyle().layers.find((l) => l.type === 'symbol')?.id;
  m.addSource('dem', {
    type: 'raster-dem',
    tiles: [TERRARIUM_URL],
    encoding: 'terrarium',
    tileSize: 256,
    maxzoom: 12,
    attribution: TERRAIN_CREDIT,
  });
  m.addLayer(
    {
      id: 'cloud-relief',
      type: 'hillshade',
      source: 'dem',
      layout: { visibility: 'none' },
      paint: { 'hillshade-exaggeration': 0.4, 'hillshade-shadow-color': 'rgba(0,0,0,0.45)', 'hillshade-highlight-color': 'rgba(255,255,255,0.12)' },
    },
    before,
  );
  for (const id of GRID_LAYERS) {
    m.addSource(`cloud-${id}`, { type: 'image', coordinates: PLACEHOLDER });
    m.addLayer(
      {
        id: `cloud-${id}`,
        type: 'raster',
        source: `cloud-${id}`,
        layout: { visibility: 'none' },
        paint: { 'raster-resampling': 'linear', 'raster-fade-duration': 0 },
      },
      before,
    );
  }
  m.addLayer({ id: 'cloud-above', type: 'color-relief', source: 'dem', layout: { visibility: 'none' }, paint: { 'color-relief-color': reliefColours(0) } }, before);
}

/** The colours of the ground by its height around the line. */
function reliefColours(line: number): ExpressionSpecification {
  const alpha = (c: string, a: number) => c.replace('rgb(', 'rgba(').replace(')', `, ${a})`);
  return ['interpolate', ['linear'], ['elevation'], line - 80, alpha(NEAR, 0), line - 1, alpha(NEAR, 0.4), line, alpha(ABOVE, 0.5), line + 400, alpha(ABOVE, 0.7)];
}

export interface CloudState {
  shown: boolean;
  grid: Grid | null;
  time: number;
  layers: Record<CloudLayerId, boolean>;
  line: number | null;
}

let canvas: HTMLCanvasElement | undefined;

/** Brings the layers in line with the state. */
export function updateCloudLayers(m: MapLibreMap, s: CloudState): void {
  if (!m.getSource('dem')) return;
  const vis = (on: boolean) => (on ? 'visible' : 'none');
  m.setLayoutProperty('cloud-relief', 'visibility', vis(s.shown));
  const hour = s.grid ? gridHour(s.grid, s.time) : -1;
  for (const id of GRID_LAYERS) {
    const px = s.shown && s.layers[id] && s.grid ? gridPixels(s.grid, hour, id, OPACITY[id]) : null;
    m.setLayoutProperty(`cloud-${id}`, 'visibility', vis(!!px));
    if (!px || !s.grid) continue;
    canvas ??= document.createElement('canvas');
    canvas.width = s.grid.lattice.cols;
    canvas.height = s.grid.lattice.rows;
    canvas.getContext('2d')!.putImageData(new ImageData(px as ImageDataArray, canvas.width, canvas.height), 0, 0);
    // The source keeps a picture of its own: the canvas is drawn again for the next layer.
    (m.getSource(`cloud-${id}`) as ImageSource).updateImage({ url: canvas.toDataURL(), coordinates: latticeCorners(s.grid.lattice) });
  }
  const above = s.shown && s.layers.above && s.line !== null;
  m.setLayoutProperty('cloud-above', 'visibility', vis(above));
  if (above) m.setPaintProperty('cloud-above', 'color-relief-color', reliefColours(s.line!));
}
