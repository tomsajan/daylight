<!--
  Night Sky: planning astrophotography for a place and a night. How dark it gets and when, the
  Moon, what is up and for how long, the sky itself with the camera's frame on the chosen
  target, a map of the lights on the ground to find a dark spot, and a map of the cloud forecast
  that tells whether higher ground is above the low cloud or fog.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { app } from '$core/state/app.svelte';
  import { settings, resolvedTheme } from '$core/state/settings.svelte';
  import PlaceSearch from '$core/components/PlaceSearch.svelte';
  import AppSwitch from '$core/components/AppSwitch.svelte';
  import OfflineStorage from '$core/components/OfflineStorage.svelte';
  import Splitter from '$core/components/Splitter.svelte';
  import { clamp, panelSizes } from '$core/state/layout.svelte';
  import '$core/components/controls.css';
  import { BASEMAPS, mapyKey, saveMapyKey } from '$core/map/basemaps';
  import { nightOf, nextMoons, totalMs, type Night } from '$core/sky/night';
  import { TARGETS, findTarget, targetNow, targetVector, visibility, yearNights, yearVisibility, type Target, type YearNights } from '$core/sky/targets';
  import { field } from '$core/sky/camera';
  import { WEATHER_CREDIT, fetchForecast, summarize, type Forecast } from '$core/sky/weather';
  import { fetchProfile, layering, lineOver, profileHour, type Profile } from '$core/sky/profile';
  import { fetchGrid, latticeFor, type Bounds, type Grid } from '$core/sky/cloudgrid';
  import { nearestAbove, tilesAround, type Spot } from '$core/terrain/above';
  import { ElevationTiles, TERRAIN_CREDIT, fetchTerrarium, tileAt } from '$core/terrain/tiles';
  import { bestOfSpan, bestRate, peakNear, showerRates, solarLongitude, zhrAt } from '$core/sky/showers';
  import type { Vec3 } from '$core/sky/frame';
  import { CONSTELLATION_CREDIT, DSO_CREDIT, MILKY_WAY_CREDIT, STAR_CREDIT } from '$core/sky/catalog';
  import type { View } from '$core/sky/projection';
  import { sunAltitude } from '$core/astro/sun';
  import { addDays, civilDateOf, dateKey, sameDate, toWall, type CivilDate } from '$core/time/timescale';
  import { formatClock, formatDate, formatDuration } from '$core/time/format';
  import { prefs, persistPrefs } from './prefs.svelte';
  import SkyChart from './SkyChart.svelte';
  import NightTimeline from './NightTimeline.svelte';
  import TargetList from './TargetList.svelte';
  import TargetDetails from './TargetDetails.svelte';
  import CameraPanel from './CameraPanel.svelte';
  import SiteMap from './SiteMap.svelte';
  import CloudCard from './CloudCard.svelte';

  persistPrefs();

  const DAY = 86_400_000;
  const HOUR = 3_600_000;
  // Night vision needs the dark theme: a light page in red is a red lamp.
  const theme = $derived(prefs.nightVision ? 'dark' : resolvedTheme());
  const place = $derived(app.selected);
  const site = $derived(place ? { lat: place.lat, lon: place.lon } : { lat: 50, lon: 14 });
  /** The place for the night's sums, once it stops moving: a marker being dragged only moves the sky. */
  let planSite = $state(untrack(() => site));
  $effect(() => {
    const s = site;
    if (untrack(() => s.lat === planSite.lat && s.lon === planSite.lon)) return;
    const timer = setTimeout(() => (planSite = s), 250);
    return () => clearTimeout(timer);
  });
  const scale = $derived(app.scale);
  const hc = $derived(settings.hourCycle);
  const clock = (ms: number) => formatClock(ms, scale, hc);

  // The panel's width, dragged.
  const sizes = panelSizes('sky');
  let panelEl: HTMLElement | undefined = $state();
  let startWidth = 0;
  const panelWidth = $derived(sizes.get('panel'));

  // --- The night -----------------------------------------------------------------------------

  /**
   * The evening the shown time belongs to: before noon it is still the night before. Keeps its
   * identity while the night stays the same, so what hangs on it is not redone every second.
   */
  let lastNight: CivilDate = { year: 0, month: 0, day: 0 };
  const nightDate = $derived.by((): CivilDate => {
    const d = civilDateOf(app.time, scale);
    const hour = (((toWall(app.time, scale) % DAY) + DAY) % DAY) / HOUR;
    const n = hour < 12 ? addDays(d, -1) : d;
    if (!sameDate(n, lastNight)) lastNight = n;
    return lastNight;
  });
  const nightKey = $derived(`${planSite.lat},${planSite.lon}|${dateKey(nightDate)}|${scale.kind}|${place?.tz}`);
  const night: Night = $derived.by(() => {
    void nightKey;
    return untrack(() => nightOf(planSite, nightDate, scale));
  });
  const moons = $derived.by(() => {
    void nightKey;
    return untrack(() => nextMoons(night.start));
  });

  // The cloud forecast at the place, fetched again when it moves (and every half hour at most).
  let forecast = $state<Forecast | null>(null);
  $effect(() => {
    const { lat, lon } = planSite;
    void nightKey;
    let current = true;
    fetchForecast(lat, lon).then((f) => current && (forecast = f));
    return () => (current = false);
  });
  /** The night's dark hours, or from sunset to sunrise when it does not get dark. */
  const darkSpans = $derived(night.dark.length ? night.dark : [{ start: night.sunset ?? night.start, end: night.sunrise ?? night.end }]);
  /** The forecast over the dark hours. */
  const clouds = $derived(forecast ? summarize(forecast, darkSpans) : null);

  /** When a night's sky is at its best to look at: the start of the dark, or its darkest moment. */
  const nightStart = (n: Night) => n.dark[0]?.start ?? n.darkest.time;

  // Opened in daylight without a time in the link: tonight once it is dark.
  let started = false;
  $effect(() => {
    if (!app.ready || started) return;
    started = true;
    untrack(() => {
      if (new URLSearchParams(location.search).has('t') || !place) return;
      if (sunAltitude(app.time, place.lat, place.lon) > -6) {
        const today = civilDateOf(app.time, scale);
        const hour = (((toWall(app.time, scale) % DAY) + DAY) % DAY) / HOUR;
        app.setTime(nightStart(nightOf(site, hour < 12 && sunAltitude(app.time, place.lat, place.lon) < 0 ? addDays(today, -1) : today, scale)));
        app.pause();
      }
    });
  });

  function setTime(ms: number) {
    app.setTime(ms);
    app.pause();
  }
  /** Another night, at the same moment of it. */
  const shiftNight = (days: number) => setTime(app.time + days * DAY);
  function goToDate(date: CivilDate) {
    setTime(nightStart(nightOf(site, date, scale)));
  }
  function onDateInput(e: Event) {
    const [y, m, d] = (e.currentTarget as HTMLInputElement).value.split('-').map(Number);
    if (y && m && d) goToDate({ year: y, month: m, day: d });
  }
  const isoDate = (d: CivilDate) => `${String(d.year).padStart(4, '0')}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;

  // --- Targets ---------------------------------------------------------------------------------

  let selectedId = $state<string | null>(findTarget(decodeURIComponent(location.hash.slice(1)))?.id ?? null);
  $effect(() => {
    const id = selectedId;
    untrack(() => history.replaceState(null, '', `${location.pathname}${location.search}${id ? `#${id}` : ''}`));
  });

  /**
   * The lowest altitude that counts for a target: the one chosen, but at most 10° for the core of
   * the Milky Way, which is photographed low over the landscape and from mid-northern latitudes
   * never gets much higher.
   */
  const minAltFor = (t: Target | null) => (t?.kind === 'core' ? Math.min(prefs.minAlt, 10) : prefs.minAlt);

  const rows = $derived.by(() => {
    const n = night;
    void prefs.minAlt;
    const best = prefs.skyLimit;
    return untrack(() =>
      TARGETS.map((t) => {
        const target = targetNow(t, n.darkest.time, planSite);
        const vis = visibility(target, n, planSite, minAltFor(t));
        if (!t.shower) return { target, vis };
        // A shower: the meteors to expect through the night, with its ZHR at the darkest moment.
        const { rate } = showerRates(t.shower, { ...n, moonFraction: n.moon.fraction, best });
        return { target, vis, meteors: { rate, best: bestRate(n.times, rate), zhr: zhrAt(t.shower, solarLongitude(n.darkest.time)) } };
      }).sort((a, b) => b.vis.moonlessMs - a.vis.moonlessMs || b.vis.darkMs - a.vis.darkMs || b.vis.best.alt - a.vis.best.alt),
    );
  });
  const selectedRow = $derived(selectedId ? rows.find((r) => r.target.id === selectedId) ?? null : null);
  const target: Target | null = $derived(selectedRow?.target ?? null);
  /** The target's direction now (planets and the Moon move). */
  const targetV = $derived(target ? targetVector(target, app.time, site) : null);
  const targetDec = $derived(targetV ? (Math.asin(targetV[2]) * 180) / Math.PI : 0);

  // The year of nights, worked out when a target needs it and kept per place and year.
  let yearCache: { key: string; data: YearNights } | null = null;
  const year = $derived.by(() => {
    const t = target;
    if (!t || t.kind === 'planet' || t.kind === 'moon' || t.kind === 'shower') return null;
    const y = nightDate.year;
    const key = `${planSite.lat},${planSite.lon}|${y}|${scale.kind}|${place?.tz}`;
    const min = minAltFor(t);
    return untrack(() => {
      if (yearCache?.key !== key) yearCache = { key, data: yearNights(planSite, y, scale) };
      const nights = yearCache.data.nights;
      return {
        data: yearVisibility(t, yearCache.data, min),
        dates: nights.map((n) => n.date),
        current: nights.findIndex((n) => n.date.month === nightDate.month && n.date.day === nightDate.day),
      };
    });
  });

  // --- The chart --------------------------------------------------------------------------------

  let tab = $state<'sky' | 'map' | 'clouds'>('sky');
  /** On a phone the layer checkboxes fold into a menu under a "Layers" button. */
  let layersOpen = $state(false);
  let view = $state<View>({ az: 180, alt: 90, fov: 186 });
  let chart: SkyChart | undefined = $state();
  let siteMap: SiteMap | undefined = $state();
  const fieldNow = $derived(field(prefs.camera));
  /** The frame moved off the target by dragging it, a J2000 direction; null while it is centred on the target. */
  let frameCentre = $state<Vec3 | null>(null);
  $effect(() => {
    void selectedId;
    frameCentre = null;
  });
  const cameraFrame = $derived(
    targetV
      ? {
          centre: frameCentre ?? targetV,
          width: fieldNow.width,
          height: fieldNow.height,
          rotation: prefs.camera.rotation,
          label: `${prefs.camera.focal} mm · ${fieldNow.width.toFixed(1)}° × ${fieldNow.height.toFixed(1)}°`,
        }
      : null,
  );

  function select(id: string) {
    selectedId = id;
  }
  function look() {
    if (!targetV) return;
    tab = 'sky';
    chart?.lookAt(targetV, Math.max(1, Math.min(120, fieldNow.diagonal * 2.4)));
  }

  /** "sets 15:54 · rises 08:44", in the order they happen. */
  const moonEvents = $derived(
    [...night.moon.rises.map((t) => ({ t, w: 'rises' })), ...night.moon.sets.map((t) => ({ t, w: 'sets' }))]
      .sort((a, b) => a.t - b.t)
      .map((e) => `${e.w} ${clock(e.t)}`)
      .join(' · '),
  );
  const darkMs = $derived(totalMs(night.dark));

  /** The showers active tonight, strongest first. */
  const activeShowers = $derived(
    rows
      .filter((r) => r.meteors && r.meteors.zhr >= 1)
      .sort((a, b) => b.meteors!.zhr - a.meteors!.zhr)
      .map((r) => ({ id: r.target.id, zhr: r.meteors!.zhr, best: r.meteors!.best })),
  );

  /** For the selected shower: its peak and the nights around it, by their best hour. */
  const showerPlan = $derived.by(() => {
    const s = target?.shower;
    if (!s) return null;
    const best = prefs.skyLimit;
    void nightKey;
    return untrack(() => {
      const peak = peakNear(s, night.darkest.time);
      const peakNight = civilDateOf(peak - 12 * HOUR, scale);
      const nights = [-3, -2, -1, 0, 1, 2].map((k) => {
        const date = addDays(peakNight, k);
        const n = nightOf(planSite, date, scale);
        return { date, ...bestOfSpan(s, planSite, n.start, n.end, best), moon: n.moon.fraction };
      });
      return { peak, nights };
    });
  });
  const moonlessMs = $derived(totalMs(night.moonless));

  // --- The cloud map ----------------------------------------------------------------------------

  function showTab(t: typeof tab) {
    tab = t;
    layersOpen = false;
    if (t !== 'sky') requestAnimationFrame(() => siteMap?.resize());
  }

  /** The air above the place through the night: for the cloud map, or when the night has low cloud or fog. */
  let profile = $state<Profile | null>(null);
  let profileLoading = $state(false);
  const wantProfile = $derived(tab === 'clouds' || !!clouds?.inversion || !!clouds?.fog);
  $effect(() => {
    if (!wantProfile) return;
    const { lat, lon } = planSite;
    const { start, end } = night;
    let current = true;
    profileLoading = true;
    fetchProfile(lat, lon, start, end).then((p) => {
      if (!current) return;
      profile = p;
      profileLoading = false;
    });
    return () => (current = false);
  });
  const profileNow = $derived(profile ? profileHour(profile, app.time) : null);
  const layerNow = $derived(profile && profileNow ? layering(profileNow, profile.ground) : null);
  const line = $derived(layerNow?.line ?? null);
  /** The low cloud's usual top over the dark hours. */
  const nightLine = $derived(profile ? lineOver(profile, darkSpans) : null);

  // The ground at the place, and the nearest ground above the line.
  const SEARCH_RADIUS = 50_000;
  const terrain = new ElevationTiles(fetchTerrarium, 64);
  let placeGround = $state<number | null>(null);
  let spot = $state<Spot | null>(null);
  let searching = $state(false);
  $effect(() => {
    if (tab !== 'clouds') return;
    const { lat, lon } = planSite;
    let current = true;
    terrain
      .ensure([tileAt(lat, lon, 12)])
      .then(() => current && (placeGround = terrain.elevation(lat, lon, 12)))
      .catch(() => current && (placeGround = null));
    return () => (current = false);
  });
  /** Ground counts as above with 100 m to spare, in steps of 25 m so the search is not redone for every hour. */
  const wanted = $derived(line === null ? null : Math.round((line + 100) / 25) * 25);
  $effect(() => {
    const h = wanted;
    const { lat, lon } = planSite;
    if (tab !== 'clouds' || h === null) {
      spot = null;
      searching = false;
      return;
    }
    let current = true;
    searching = true;
    const timer = setTimeout(() => {
      terrain
        .ensure(tilesAround(lat, lon, SEARCH_RADIUS, 9))
        .then(() => {
          if (!current) return;
          spot = nearestAbove((a, b) => terrain.elevation(a, b, 9), lat, lon, h, SEARCH_RADIUS);
          searching = false;
        })
        .catch(() => {
          if (!current) return;
          spot = null;
          searching = false;
        });
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  });

  // The forecast over the area in view.
  let mapView = $state<{ bounds: Bounds; zoom: number } | null>(null);
  let grid = $state<Grid | null>(null);
  let gridState = $state<'zoom' | 'loading' | 'none' | 'ok'>('loading');
  $effect(() => {
    if (tab !== 'clouds' || !mapView) return;
    const lattice = mapView.zoom >= 5 ? latticeFor(mapView.bounds) : null;
    if (!lattice) {
      gridState = 'zoom';
      return;
    }
    const { start, end } = night;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      gridState = 'loading';
      fetchGrid(lattice, start, end, ctrl.signal)
        .then((g) => {
          grid = g;
          gridState = g ? 'ok' : 'none';
        })
        .catch(() => {});
    }, 300);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  });
  const gridNote = $derived.by(() => {
    if (!mapView) return '';
    if (gridState === 'zoom') return 'Zoom in to see the forecast over the area.';
    if (gridState === 'loading') return 'Loading the forecast over the area…';
    if (gridState === 'none' || !grid) return 'No forecast over the area for this night.';
    if (app.time < grid.start || app.time >= grid.start + grid.hours * HOUR) return 'No forecast over the area for this hour.';
    const km = grid.lattice.step * 111;
    const points = `Forecast at points about ${km < 10 ? km.toFixed(1) : Math.round(km)} km apart, blended between.`;
    // The model's hills are smoothed over a few kilometres: its cloud lies over hilltops that stand above it.
    return line !== null && prefs.cloudLayers.above
      ? `${points} The model smooths the hills, so its cloud also covers hilltops above the cloud's top: where they are green, trust the green.`
      : points;
  });

  // Mapy.com's maps need an API key: the build's, or one entered here (shared with the Eclipses page).
  let keyInput = $state('');
  let keyVersion = $state(0);
  const apiKey = $derived((void keyVersion, mapyKey()));
  const needsKey = $derived(!!BASEMAPS.find((b) => b.id === prefs.basemap)?.mapy && !apiKey);
  function saveKey() {
    saveMapyKey(keyInput.trim());
    keyInput = '';
    keyVersion++;
  }

  // Light, dark or following the system; shared with the other apps.
  const THEME_ORDER = ['auto', 'light', 'dark'] as const;
  const THEME_TITLES = {
    auto: 'Theme: following the system (click for light)',
    light: 'Theme: light (click for dark)',
    dark: 'Theme: dark (click to follow the system)',
  };
  const cycleTheme = () => (settings.theme = THEME_ORDER[(THEME_ORDER.indexOf(settings.theme) + 1) % 3]);
</script>

<svelte:window
  onclick={(e) => {
    if (layersOpen && !(e.target as Element).closest?.('.checks, .layers-btn')) layersOpen = false;
  }}
/>

{#snippet basemapPicker()}
  <select class="dl-input" bind:value={prefs.basemap} aria-label="Background map">
    {#each BASEMAPS as b (b.id)}<option value={b.id}>{b.name}</option>{/each}
  </select>
  {#if needsKey}
    <form
      class="key"
      onsubmit={(ev) => {
        ev.preventDefault();
        saveKey();
      }}
    >
      <span>Mapy.com needs an API key (free at <a href="https://developer.mapy.com/" target="_blank" rel="noopener">developer.mapy.com</a>); it stays in this browser.</span>
      <input class="dl-input" bind:value={keyInput} placeholder="API key" aria-label="Mapy.com API key" />
      <button class="dl-btn" type="submit">Use</button>
    </form>
  {/if}
{/snippet}

<div class="app" data-theme={theme} style:--panel-width={panelWidth ? `${panelWidth}px` : undefined}>
  <aside class="panel" bind:this={panelEl}>
    <header>
      <h1>Night Sky</h1>
      <button
        class="icon"
        class:on={prefs.nightVision}
        onclick={() => (prefs.nightVision = !prefs.nightVision)}
        title={prefs.nightVision ? 'Night vision on: everything in red (click for normal colours)' : 'Night vision: everything in red, to keep your eyes used to the dark'}
        aria-pressed={prefs.nightVision}
        aria-label="Night vision"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10Z" fill="none" stroke="currentColor" stroke-width="1.5" /><circle cx="10" cy="10" r="2.6" fill="currentColor" /></svg>
      </button>
      <button class="icon" onclick={cycleTheme} title={THEME_TITLES[settings.theme]} aria-label={THEME_TITLES[settings.theme]}>
        <svg viewBox="0 0 20 20" aria-hidden="true">
          {#if settings.theme === 'light'}
            <circle cx="10" cy="10" r="3.6" fill="currentColor" />
            <path d="M10 2v2.4M10 15.6V18M2 10h2.4M15.6 10H18M4.3 4.3l1.7 1.7M14 14l1.7 1.7M4.3 15.7 6 14M14 6l1.7-1.7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
          {:else if settings.theme === 'dark'}
            <path d="M15.5 12.6A6.5 6.5 0 0 1 7.4 4.5a6.5 6.5 0 1 0 8.1 8.1z" fill="currentColor" />
          {:else}
            <circle cx="10" cy="10" r="6.5" fill="none" stroke="currentColor" stroke-width="1.5" />
            <path d="M10 3.5a6.5 6.5 0 0 1 0 13z" fill="currentColor" />
          {/if}
        </svg>
      </button>
      <AppSwitch compact />
    </header>
    <PlaceSearch
      onselect={(p) => {
        app.replaceSelected(p);
        siteMap?.flyTo(p.lat, p.lon);
      }}
    />

    <section class="night">
      <div class="row">
        <button class="dl-btn dl-btn--icon" onclick={() => shiftNight(-1)} aria-label="Night before" title="Night before">‹</button>
        <label class="date">
          <span>Night of</span>
          <input class="dl-input" type="date" value={isoDate(nightDate)} onchange={onDateInput} aria-label="Night of" />
        </label>
        <button class="dl-btn dl-btn--icon" onclick={() => shiftNight(1)} aria-label="Night after" title="Night after">›</button>
        <button class="dl-btn" onclick={() => app.goLive()} title="Back to the real time">Now</button>
      </div>
      <h2>{formatDate(nightDate, 'long')}{place ? ` · ${place.name}` : ''}</h2>
      <dl>
        <dt>Sunset</dt>
        <dd>
          {#if night.sunset || night.sunrise}
            {night.sunset ? clock(night.sunset) : 'none'}{night.sunrise ? ` · sunrise ${clock(night.sunrise)}` : ' · no sunrise'}
          {:else if night.sunAlt[0] < 0}
            Polar night: the Sun stays below the horizon
          {:else}
            Midnight sun: the Sun stays up
          {/if}
        </dd>
        <dt>Dark</dt>
        <dd>
          {#if night.darkness === 'astronomical'}
            {clock(night.dusk.astronomical!)}–{clock(night.dawn.astronomical!)} ({formatDuration(darkMs / 60000)}), the Sun 18° or more below the horizon
          {:else if night.darkness === 'nautical'}
            <span class="warn">No full darkness tonight</span>: the Sun gets only {Math.abs(night.darkest.sunAlt).toFixed(1)}° below the horizon (at {clock(night.darkest.time)}); nautical twilight
            {clock(night.dark[0].start)}–{clock(night.dark[0].end)}
          {:else if night.darkness === 'civil'}
            <span class="warn">Bright all night</span>: the Sun gets only {Math.abs(night.darkest.sunAlt).toFixed(1)}° below the horizon
          {:else}
            <span class="warn">The Sun does not set</span>
          {/if}
        </dd>
        <dt>Moon</dt>
        <dd>
          {night.moon.name}, {Math.round(night.moon.fraction * 100)}% lit{moonEvents ? ` · ${moonEvents}` : night.moon.upAtStart ? ' · up all night' : ' · down all night'}
        </dd>
        <dt>No Moon</dt>
        <dd>
          {#if moonlessMs > 0}
            <b class="good">{formatDuration(moonlessMs / 60000)}</b> of dark with the Moon down: {night.moonless.map((i) => `${clock(i.start)}–${clock(i.end)}`).join(' and ')}
          {:else if darkMs > 0}
            <span class="warn">none</span>: the Moon is up all through the dark
          {:else}
            –
          {/if}
        </dd>
        {#if clouds}
          <dt>Clouds</dt>
          <dd>
            {#if clouds.clearHours === clouds.hours}<b class="good">Clear</b>{:else if clouds.clearHours > 0}<b class="good">{clouds.clearHours} h clear</b> of {clouds.hours}{:else}<span class="warn">No clear hours</span>{/if}
            · low {Math.round(clouds.low)}%, mid {Math.round(clouds.mid)}%, high {Math.round(clouds.high)}%{clouds.fog ? ' · fog' : ''}
            {#if clouds.inversion}<br /><span class="warn">Low cloud or fog under a clear sky:</span> an inversion; higher ground may be above it{nightLine !== null ? `, from about ${Math.round(nightLine / 10) * 10} m` : ''}.{/if}
            <button class="link" onclick={() => showTab('clouds')}>Cloud map</button>
          </dd>
        {/if}
        {#if activeShowers.length}
          <dt>Meteors</dt>
          <dd>
            {#each activeShowers as a, i (a.id)}{i ? ', ' : ''}<button class="link" onclick={() => select(a.id)}>{a.id}</button> (ZHR {a.zhr < 10 ? a.zhr.toFixed(1) : Math.round(a.zhr)}{a.best.rate >= 1 ? `, about ${Math.round(a.best.rate)} an hour at ${clock(a.best.time)}` : ''}){/each}
          </dd>
        {/if}
        <dt>Next</dt>
        <dd>
          {#if moons.newMoon}new Moon {formatDate(civilDateOf(moons.newMoon, scale), 'short')}{/if}{#if moons.fullMoon}, full Moon {formatDate(civilDateOf(moons.fullMoon, scale), 'short')}{/if}
        </dd>
      </dl>
    </section>

    {#if target && selectedRow}
      <TargetDetails
        {target}
        dec={targetDec}
        vis={selectedRow.vis}
        {night}
        minAlt={minAltFor(target)}
        camera={prefs.camera}
        {year}
        meteors={selectedRow.meteors ?? null}
        plan={showerPlan}
        {scale}
        hourCycle={hc}
        onlook={look}
        onframe={(focal) => (prefs.camera.focal = focal)}
        onpickdate={(d) => setTime(app.time + (Date.UTC(d.year, d.month - 1, d.day) - Date.UTC(nightDate.year, nightDate.month - 1, nightDate.day)))}
        onclose={() => (selectedId = null)}
      />
    {/if}

    <CameraPanel />

    <TargetList {rows} darkMs={Math.max(darkMs, 1)} {selectedId} noDark={darkMs === 0} {scale} hourCycle={hc} onselect={select} />

    <footer class="credits">
      <p>
        Sun, Moon and planets: <a href="https://github.com/cosinekitty/astronomy" target="_blank" rel="noopener">astronomy-engine</a>. {STAR_CREDIT}
        {CONSTELLATION_CREDIT}
        {MILKY_WAY_CREDIT}
        {DSO_CREDIT} {WEATHER_CREDIT} {TERRAIN_CREDIT}. Meteor showers: IMO working list, profiles after Jenniskens (1994). Night lights: NASA GIBS, VIIRS 2016.
      </p>
      <OfflineStorage />
    </footer>
  </aside>

  <main class="main">
    <div class="grip">
      <Splitter
        axis="x"
        label="Panel width"
        onstart={() => (startWidth = panelEl?.offsetWidth ?? 0)}
        onmove={(d) => sizes.set('panel', clamp(startWidth + d, 300, Math.min(720, window.innerWidth - 320)))}
        onreset={() => sizes.clear('panel')}
      />
    </div>
    <div class="toolbar">
      <div class="tabs" role="tablist" aria-label="View">
        <button role="tab" aria-selected={tab === 'sky'} class:on={tab === 'sky'} onclick={() => showTab('sky')}>Sky</button>
        <button role="tab" aria-selected={tab === 'map'} class:on={tab === 'map'} onclick={() => showTab('map')}>Dark sites<span class="wide">&nbsp;map</span></button>
        <button role="tab" aria-selected={tab === 'clouds'} class:on={tab === 'clouds'} onclick={() => showTab('clouds')}><span class="wide">Cloud map</span><span class="narrow">Clouds</span></button>
      </div>
      {#if tab !== 'map'}
        <button class="dl-btn layers-btn" class:on={layersOpen} aria-expanded={layersOpen} onclick={() => (layersOpen = !layersOpen)}>Layers ▾</button>
      {/if}
      {#if tab === 'sky'}
        <div class="layers checks" class:open={layersOpen}>
          <label><input type="checkbox" autocomplete="off" bind:checked={prefs.layers.constellations} /> Constellations</label>
          <label><input type="checkbox" autocomplete="off" bind:checked={prefs.layers.names} /> Names</label>
          <label><input type="checkbox" autocomplete="off" bind:checked={prefs.layers.milkyWay} /> Milky Way</label>
          <label><input type="checkbox" autocomplete="off" bind:checked={prefs.layers.deepSky} /> Deep sky</label>
          <label><input type="checkbox" autocomplete="off" bind:checked={prefs.layers.frame} /> Frame</label>
          <label><input type="checkbox" autocomplete="off" bind:checked={prefs.layers.grid} /> Grid</label>
          <label title="Off: see through the ground to what is below the horizon"><input type="checkbox" autocomplete="off" bind:checked={prefs.layers.ground} /> Ground</label>
          <label title="The radiants of the meteor showers active tonight"><input type="checkbox" autocomplete="off" bind:checked={prefs.layers.meteors} /> Meteors</label>
          <label title="Off: a dark sky whatever the Sun and the Moon do, to see what is about to rise"><input type="checkbox" autocomplete="off" bind:checked={prefs.layers.atmosphere} /> Atmosphere</label>
        </div>
        <div class="zoom">
          <button class="dl-btn" onclick={() => chart?.wholeSky()} title="The whole sky, the zenith in the middle">Whole sky</button>
          {#if frameCentre}<button class="dl-btn" onclick={() => (frameCentre = null)} title="Put the frame back on the target">Centre frame</button>{/if}
          {#if targetV}<button class="dl-btn" onclick={look} title="Turn to the selected target">Target</button>{/if}
          <button class="dl-btn dl-btn--icon" onclick={() => chart?.zoom(1 / 1.5)} aria-label="Zoom in">+</button>
          <button class="dl-btn dl-btn--icon" onclick={() => chart?.zoom(1.5)} aria-label="Zoom out">−</button>
        </div>
      {:else if tab === 'clouds'}
        <div class="layers">{@render basemapPicker()}</div>
        <div class="layers checks" class:open={layersOpen}>
          <label><input type="checkbox" autocomplete="off" bind:checked={prefs.cloudLayers.low} /> Low cloud</label>
          <label title="Mid and high cloud"><input type="checkbox" autocomplete="off" bind:checked={prefs.cloudLayers.higher} /> Higher cloud</label>
          <label><input type="checkbox" autocomplete="off" bind:checked={prefs.cloudLayers.fog} /> Fog</label>
          <label><input type="checkbox" autocomplete="off" bind:checked={prefs.cloudLayers.rain} /> Rain or snow</label>
          <label title="The ground above the low cloud's top, estimated from the air above the place"
            ><input type="checkbox" autocomplete="off" bind:checked={prefs.cloudLayers.above} /> Above the cloud</label
          >
        </div>
      {:else}
        <div class="layers">
          {@render basemapPicker()}
          <label>Lights <input type="range" min="0" max="1" step="0.05" bind:value={prefs.lightsOpacity} aria-label="Night lights opacity" /></label>
        </div>
        {#if place}
          <a
            class="dl-btn external"
            href="https://www.lightpollutionmap.info/#zoom=10.00&lat={place.lat.toFixed(4)}&lon={place.lon.toFixed(4)}"
            target="_blank"
            rel="noopener"
            title="The sky's brightness and the Bortle class at the place, from more sources, on lightpollutionmap.info"
            ><span class="wide">Light pollution map</span><span class="narrow">Sky glow</span> ↗</a
          >
        {/if}
      {/if}
    </div>
    <div class="stage">
      <div class="pane" hidden={tab !== 'sky'}>
        <SkyChart
          bind:this={chart}
          bind:view
          {site}
          time={app.time}
          layers={prefs.layers}
          selected={target && targetV ? { id: target.id, v: targetV, label: target.title } : null}
          camera={cameraFrame}
          onpick={select}
          onframemove={(c) => (frameCentre = c)}
        />
        <p class="when">{formatDate(civilDateOf(app.time, scale), 'medium')} {clock(app.time)}{app.live ? ' · now' : ''}</p>
      </div>
      <div class="pane" hidden={tab === 'sky'}>
        <SiteMap
          bind:this={siteMap}
          mode={tab === 'clouds' ? 'clouds' : 'lights'}
          place={place ? { lat: place.lat, lon: place.lon } : null}
          basemap={prefs.basemap}
          {apiKey}
          lightsOpacity={prefs.lightsOpacity}
          {grid}
          time={app.time}
          cloudLayers={prefs.cloudLayers}
          {line}
          {spot}
          onpick={(lat, lon) => app.pickPoint(lat, lon)}
          onmove={(lat, lon) => app.movePoint(lat, lon)}
          onview={(bounds, zoom) => (mapView = { bounds, zoom })}
        />
        {#if tab === 'map'}
          <p class="maplegend">
            <span class="narrow">Night lights seen from space (NASA, 2016). Tap the map to move the place.</span>
            <span class="wide">Lights of the Earth at night seen from space (NASA, VIIRS 2016): the light that brightens the sky. Look for a spot far from the bright patches, and
            with the brightest towns away from the part of the sky to photograph. Click the map to move the place.</span
            >
          </p>
        {:else}
          <CloudCard
            hour={profileNow}
            layering={layerNow}
            modelGround={profile?.ground ?? 0}
            {placeGround}
            {spot}
            {searching}
            radius={SEARCH_RADIUS}
            loading={profileLoading}
            when="{formatDate(civilDateOf(app.time, scale), 'short')} {clock(app.time)}"
            {gridNote}
            layers={prefs.cloudLayers}
            onspot={() => spot && siteMap?.fit(planSite, spot)}
          />
        {/if}
      </div>
    </div>
    <div class="timeline">
      <NightTimeline
        {night}
        {scale}
        hourCycle={hc}
        time={app.time}
        target={selectedRow?.vis.alt ?? null}
        targetName={target?.title ?? ''}
        windows={selectedRow?.meteors ? [] : (selectedRow?.vis.moonlessWindows ?? [])}
        rate={selectedRow?.meteors?.rate ?? null}
        weather={forecast}
        minAlt={minAltFor(target)}
        onpick={setTime}
      />
    </div>
  </main>
  {#if prefs.nightVision}<div class="red" aria-hidden="true"></div>{/if}
</div>

<style>
  :global(body) {
    margin: 0;
    font: 15px/1.45 system-ui, sans-serif;
    background: #090c16;
  }
  .app {
    --bg: #0a0e1a;
    --surface: #131a2b;
    --fg: #e6e9f2;
    --muted: #98a1ba;
    --border: #273149;
    --accent: #ffc247;
    --dl-bg: var(--bg);
    --dl-surface: var(--surface);
    --dl-fg: var(--fg);
    --dl-muted: var(--muted);
    --dl-border: var(--border);
    --dl-accent: var(--accent);
    --dl-color-scheme: dark;
    color-scheme: var(--dl-color-scheme);
    display: grid;
    grid-template-columns: var(--panel-width, minmax(320px, 410px)) minmax(0, 1fr);
    height: 100dvh;
    background: var(--bg);
    color: var(--fg);
  }
  .app[data-theme='light'] {
    --bg: #f5f6fa;
    --surface: #fff;
    --fg: #151a26;
    --muted: #5d6578;
    --border: #d6dae3;
    --accent: #b86e00;
    --dl-color-scheme: light;
  }
  .panel {
    overflow-y: auto;
    padding: 14px 16px 20px;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    gap: 14px;
    border-right: 1px solid var(--border);
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  h1 {
    margin: 0 auto 0 0;
    font-size: 1.35rem;
  }
  .icon {
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--surface);
    color: var(--fg);
    cursor: pointer;
  }
  .icon:hover,
  .icon.on {
    border-color: var(--accent);
  }
  .icon.on {
    color: #ff5a5a;
  }
  .icon svg {
    width: 17px;
    height: 17px;
  }
  .panel :global(section) {
    border-top: 1px solid var(--border);
    padding-top: 12px;
  }
  .panel :global(h2) {
    margin: 0 0 6px;
    font-size: 1.1rem;
  }
  .panel :global(h3) {
    font-size: 1rem;
  }
  .panel :global(h3 small) {
    font-weight: normal;
    color: var(--muted);
    font-size: 0.8rem;
  }
  .panel :global(dl) {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 4px 12px;
    margin: 0;
    font-size: 14px;
  }
  .panel :global(dt) {
    color: var(--muted);
  }
  .panel :global(dd) {
    margin: 0;
    font-variant-numeric: tabular-nums;
  }
  .panel :global(.link) {
    border: 0;
    background: none;
    padding: 0;
    font: inherit;
    color: var(--accent);
    cursor: pointer;
    text-align: left;
  }
  .night h2 {
    margin-top: 10px;
  }
  .row {
    display: flex;
    gap: 6px;
    align-items: end;
  }
  .date {
    flex: 1;
    display: grid;
    min-width: 0;
  }
  .date span {
    font-size: 12px;
    color: var(--muted);
  }
  .date input {
    width: 100%;
    box-sizing: border-box;
  }
  .good {
    color: #62d394;
  }
  .warn {
    color: #ffb347;
  }
  .credits {
    font-size: 12px;
    color: var(--muted);
    border-top: 1px solid var(--border);
    padding-top: 10px;
  }
  .credits a {
    color: var(--accent);
  }
  .main {
    position: relative;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
    /* A column that can shrink: an implicit one keeps the canvases' last width and overflows. */
    grid-template-columns: minmax(0, 1fr);
    min-height: 0;
    min-width: 0;
    background: #03050c;
  }
  .grip {
    position: absolute;
    left: -5px;
    top: 0;
    bottom: 0;
    width: 10px;
    z-index: 5;
  }
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 14px;
    padding: 8px 10px;
    background: var(--bg);
    border-bottom: 1px solid var(--border);
    font-size: 13px;
  }
  .tabs {
    display: flex;
    border: 1px solid var(--border);
    border-radius: 10px;
    overflow: hidden;
  }
  .tabs button {
    font: inherit;
    padding: 6px 12px;
    border: 0;
    background: var(--surface);
    color: var(--muted);
    cursor: pointer;
  }
  .tabs button + button {
    border-left: 1px solid var(--border);
  }
  .tabs button.on {
    background: color-mix(in srgb, var(--accent) 20%, var(--surface));
    color: var(--fg);
    font-weight: 600;
  }
  .layers {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    align-items: center;
    color: var(--muted);
  }
  .layers select {
    height: 32px;
  }
  .layers-btn,
  .narrow {
    display: none;
  }
  .layers-btn {
    height: 32px;
  }
  .layers-btn.on {
    border-color: var(--accent);
  }
  .zoom {
    display: flex;
    gap: 6px;
    margin-left: auto;
  }
  .zoom .dl-btn {
    height: 32px;
    min-width: 32px;
  }
  .key {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    max-width: 520px;
  }
  .key a {
    color: var(--accent);
  }
  .key input {
    height: 32px;
    width: 160px;
  }
  .external {
    height: 32px;
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    text-decoration: none;
  }
  .zoom .dl-btn--icon {
    width: 32px;
  }
  .stage {
    position: relative;
    min-height: 0;
  }
  .pane {
    position: absolute;
    inset: 0;
  }
  .pane[hidden] {
    display: none;
  }
  .when {
    position: absolute;
    left: 10px;
    bottom: 8px;
    margin: 0;
    padding: 3px 8px;
    border-radius: 6px;
    background: rgb(8 12 26 / 0.7);
    color: #e6e9f2;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    pointer-events: none;
  }
  .maplegend {
    position: absolute;
    left: 10px;
    bottom: 30px;
    max-width: 460px;
    margin: 0;
    padding: 6px 10px;
    border-radius: 8px;
    background: color-mix(in srgb, var(--surface) 90%, transparent);
    font-size: 12px;
    pointer-events: none;
  }
  .timeline {
    padding: 4px 6px 2px;
    background: #070a14;
    border-top: 1px solid var(--border);
  }
  /* Night vision: everything multiplied by red, so only red light is left. */
  .red {
    position: fixed;
    inset: 0;
    z-index: 1000;
    background: #c80000;
    mix-blend-mode: multiply;
    pointer-events: none;
  }
  @media (max-width: 760px) {
    .app {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto;
      height: auto;
    }
    .main {
      grid-row: 1;
      grid-template-rows: auto 62dvh auto;
    }
    .grip {
      display: none;
    }
    .panel {
      grid-row: 2;
      overflow: visible;
      border-right: 0;
    }
    .zoom {
      margin-left: 0;
    }
    /* The toolbar on a phone: the tabs with the layer menu's button or the sky-glow link beside them, then the rest. */
    .toolbar {
      position: relative;
      gap: 8px 10px;
    }
    .tabs button {
      padding: 6px 10px;
    }
    .wide {
      display: none;
    }
    .narrow {
      display: inline;
    }
    .layers-btn {
      display: inline-flex;
      align-items: center;
      order: 1;
      margin-left: auto;
    }
    .toolbar .external {
      order: 1;
    }
    .toolbar > :not(.tabs, .layers-btn, .external) {
      order: 2;
    }
    .checks {
      display: none;
      position: absolute;
      top: calc(100% - 4px);
      right: 8px;
      z-index: 20;
      flex-direction: column;
      align-items: flex-start;
      gap: 2px;
      padding: 8px 12px;
      border: 1px solid var(--border);
      border-radius: 10px;
      background: var(--surface);
      box-shadow: 0 6px 20px rgb(0 0 0 / 0.4);
    }
    .checks.open {
      display: flex;
    }
    .checks label {
      padding: 6px 0;
    }
    .maplegend {
      right: 100px;
    }
  }
</style>
