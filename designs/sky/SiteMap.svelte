<!--
  The map of the place, in two modes. Dark sites: the lights of the Earth at night as a satellite
  sees them (NASA's VIIRS Night Lights, 2016), to find a spot far from towns. Clouds: the cloud,
  fog and rain forecast over the area, and the ground above the low cloud's top, to tell whether
  to stay or drive up. Click or drag the marker to move the place.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { Map as MapLibreMap, Marker, NavigationControl, ScaleControl, setWorkerUrl } from 'maplibre-gl';
  import 'maplibre-gl/dist/maplibre-gl.css';
  import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
  import { BASEMAPS, offlineStyle } from '$core/map/basemaps';
  import type { Bounds, Grid } from '$core/sky/cloudgrid';
  import { compassPoint, type Spot } from '$core/terrain/above';
  import { addCloudLayers, updateCloudLayers, type CloudLayerId } from './cloudLayers';

  setWorkerUrl(workerUrl);

  interface Props {
    mode: 'lights' | 'clouds';
    place: { lat: number; lon: number } | null;
    basemap: string;
    /** The Mapy.com API key; without one, its maps are replaced by the first. */
    apiKey: string;
    /** 0-1. */
    lightsOpacity: number;
    /** The cloud forecast over the area, and which of its layers to show. */
    grid: Grid | null;
    time: number;
    cloudLayers: Record<CloudLayerId, boolean>;
    /** The height to be above, metres; null when there is none. */
    line: number | null;
    /** The nearest ground above the line. */
    spot: Spot | null;
    onpick: (lat: number, lon: number) => void;
    onmove: (lat: number, lon: number) => void;
    /** The area in view, after each move. */
    onview?: (bounds: Bounds, zoom: number) => void;
  }
  let { mode, place, basemap, apiKey, lightsOpacity, grid, time, cloudLayers, line, spot, onpick, onmove, onview }: Props = $props();

  /** NASA GIBS: night lights on a transparent background, 500 m, in web Mercator tiles to zoom 8. */
  const LIGHTS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Night_Lights/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png';
  const HOUR = 3_600_000;

  let container: HTMLDivElement;
  let map: MapLibreMap | undefined = $state();
  /** Counts the styles loaded, so the layers are brought up to date on a new one. */
  let styles = $state(0);
  let marker: Marker | undefined;
  let spotMarker: Marker | undefined;
  let dragging = false;
  let failed = $state(false);
  const base = $derived.by(() => {
    const b = BASEMAPS.find((b) => b.id === basemap) ?? BASEMAPS[0];
    return b.mapy && !apiKey ? BASEMAPS[0] : b;
  });
  let offline = $state(typeof navigator !== 'undefined' && !navigator.onLine);
  let styleFailed = $state(false);
  const useOffline = $derived(offline || styleFailed);
  const hourStart = $derived(Math.floor(time / HOUR) * HOUR);

  function addLights(m: MapLibreMap) {
    if (m.getSource('lights')) return;
    m.addSource('lights', {
      type: 'raster',
      tiles: [LIGHTS],
      tileSize: 256,
      maxzoom: 8,
      attribution: '<a href="https://earthdata.nasa.gov/gibs" target="_blank" rel="noopener">NASA GIBS</a>, VIIRS Night Lights 2016',
    });
    const firstLabel = m.getStyle().layers.find((l) => l.type === 'symbol')?.id;
    m.addLayer(
      {
        id: 'lights',
        type: 'raster',
        source: 'lights',
        layout: { visibility: 'none' },
        paint: { 'raster-opacity': lightsOpacity, 'raster-resampling': 'linear', 'raster-fade-duration': 0 },
      },
      firstLabel,
    );
  }

  function reportView(m: MapLibreMap) {
    const b = m.getBounds();
    onview?.({ south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() }, m.getZoom());
  }

  onMount(() => {
    const onOnline = () => (offline = false);
    const onOffline = () => (offline = true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    let m: MapLibreMap;
    try {
      m = new MapLibreMap({
        container,
        style: useOffline ? { version: 8, sources: {}, layers: [] } : base.style(apiKey),
        center: [place?.lon ?? 0, place?.lat ?? 20],
        zoom: place ? 7 : 1.6,
        attributionControl: { compact: true },
        maxPitch: 0,
      });
    } catch {
      // No WebGL in this browser.
      failed = true;
      return;
    }
    m.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    m.addControl(new ScaleControl({ unit: 'metric' }), 'bottom-right');
    m.on('style.load', () => {
      addLights(m);
      addCloudLayers(m);
      styles++;
    });
    m.on('error', () => {
      if (!m.isStyleLoaded()) styleFailed = true;
    });
    m.on('click', (ev) => onpick(ev.lngLat.lat, ev.lngLat.lng));
    m.on('moveend', () => reportView(m));
    m.once('load', () => {
      reportView(m);
      // On a phone the credits start folded to their ⓘ, as they would cover a fifth of the map.
      if (container.clientWidth < 640) container.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
    });
    map = m;
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      m.remove();
      map = undefined;
    };
  });

  let shownStyle = '';
  $effect(() => {
    const key = `${base.id}|${useOffline}|${base.mapy ? apiKey : ''}`;
    const m = map;
    if (!m || key === shownStyle) return;
    const first = !shownStyle;
    shownStyle = key;
    if (useOffline) {
      offlineStyle(base, apiKey).then((style) => {
        if (shownStyle === key) m.setStyle(style, { diff: false });
      });
    } else if (!first) m.setStyle(base.style(apiKey), { diff: false });
  });

  $effect(() => {
    const o = lightsOpacity;
    const shown = mode === 'lights';
    void styles;
    if (!map?.getLayer('lights')) return;
    map.setPaintProperty('lights', 'raster-opacity', o);
    map.setLayoutProperty('lights', 'visibility', shown ? 'visible' : 'none');
  });

  $effect(() => {
    const state = { shown: mode === 'clouds', grid, time: hourStart, layers: { ...cloudLayers }, line };
    void styles;
    if (map) updateCloudLayers(map, state);
  });

  $effect(() => {
    if (!map || !place) return;
    if (!marker) {
      const mk = new Marker({ color: '#ffd25e', draggable: true }).setLngLat([place.lon, place.lat]).addTo(map);
      mk.getElement().title = 'Drag to move';
      let pending = 0;
      mk.on('dragstart', () => (dragging = true));
      mk.on('drag', () => {
        cancelAnimationFrame(pending);
        pending = requestAnimationFrame(() => {
          const at = mk.getLngLat();
          onmove(at.lat, at.lng);
        });
      });
      mk.on('dragend', () => {
        cancelAnimationFrame(pending);
        dragging = false;
        const at = mk.getLngLat();
        onpick(at.lat, at.lng);
      });
      marker = mk;
    } else if (!dragging) marker.setLngLat([place.lon, place.lat]);
  });

  // The nearest ground above the line, in the cloud mode.
  $effect(() => {
    const m = map;
    const s = mode === 'clouds' && cloudLayers.above && line !== null ? spot : null;
    if (!m || !s || s.distance === 0) {
      spotMarker?.remove();
      spotMarker = undefined;
      return;
    }
    if (!spotMarker) {
      spotMarker = new Marker({ color: '#3ddc84', scale: 0.8 });
      spotMarker.getElement().addEventListener('click', (e) => {
        e.stopPropagation();
        const at = spotMarker!.getLngLat();
        onpick(at.lat, at.lng);
      });
      spotMarker.getElement().style.cursor = 'pointer';
    }
    spotMarker.setLngLat([s.lon, s.lat]).addTo(m);
    spotMarker.getElement().title = `Nearest ground above the cloud: ${Math.round(s.height)} m, ${(s.distance / 1000).toFixed(0)} km ${compassPoint(s.bearing)}. Click to move the place here.`;
  });

  export function flyTo(lat: number, lon: number, zoom = 8) {
    map?.flyTo({ center: [lon, lat], zoom, essential: true });
  }

  /** Brings two points into view. */
  export function fit(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
    map?.fitBounds(
      [
        [Math.min(a.lon, b.lon), Math.min(a.lat, b.lat)],
        [Math.max(a.lon, b.lon), Math.max(a.lat, b.lat)],
      ],
      { padding: 80, maxZoom: 11 },
    );
  }

  export function resize() {
    map?.resize();
  }
</script>

<div class="map" bind:this={container}>
  {#if base.mapy}
    <a class="mapy-logo" href="https://mapy.com/" target="_blank" rel="noopener">
      <img src="https://api.mapy.com/img/api/logo.svg" alt="Mapy.com" />
    </a>
  {/if}
  {#if failed}<p class="failed">The map needs WebGL, which this browser does not offer.</p>{/if}
</div>

<style>
  .map {
    position: absolute;
    inset: 0;
  }
  /* Mapy.com's terms ask for its logo on the map. */
  .mapy-logo {
    position: absolute;
    left: 10px;
    top: 10px;
    z-index: 2;
  }
  .mapy-logo img {
    display: block;
    height: 28px;
  }
  .failed {
    margin: 0;
    padding: 40px 20px;
    text-align: center;
    color: #98a1ba;
  }
</style>
