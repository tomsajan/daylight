<!--
  Stay or go up: over the cloud map, what the air above the place does at the hour shown. Whether
  there is low cloud or fog and how high its top is, whether the place is above it, the nearest
  ground that is, and the profile it comes from: temperature against height, with the cloud and
  the inversion marked.
-->
<script lang="ts">
  import type { Layering, ProfileHour } from '$core/sky/profile';
  import { compassPoint, type Spot } from '$core/terrain/above';
  import { LAYER_COLOURS, type GridLayer } from '$core/sky/cloudgrid';
  import { ABOVE, NEAR, type CloudLayerId } from './cloudLayers';

  interface Props {
    hour: ProfileHour | null;
    layering: Layering | null;
    /** The model's ground and the place's own, metres. */
    modelGround: number;
    placeGround: number | null;
    spot: Spot | null;
    /** Still looking for the nearest ground above. */
    searching: boolean;
    /** How far it was looked for, metres. */
    radius: number;
    loading: boolean;
    when: string;
    /** What the grid shows: the forecast, nothing yet, or why not. */
    gridNote: string;
    layers: Record<CloudLayerId, boolean>;
    onspot: () => void;
  }
  let { hour, layering: l, modelGround, placeGround, spot, searching, radius, loading, when, gridNote, layers, onspot }: Props = $props();

  const m = (v: number) => `${Math.round(v).toLocaleString('en-GB')} m`;
  const ground = $derived(placeGround ?? modelGround);

  // --- The profile ------------------------------------------------------------------------------
  const W = 250;
  const H = 180;
  const PAD = { left: 44, right: 8, top: 8, bottom: 20 };
  const pts = $derived(hour ? [{ z: modelGround, t: hour.t2 ?? hour.levels[0]?.t ?? 0 }, ...hour.levels.map((v) => ({ z: v.z, t: v.t }))] : []);
  const zMin = $derived(Math.max(0, Math.floor(Math.min(ground, modelGround) / 250) * 250 - 100));
  const zMax = $derived(Math.min(3500, Math.max(2500, (l?.line ?? 0) + 600)));
  const shown = $derived(pts.filter((p) => p.z <= zMax + 300));
  const tMin = $derived(Math.floor(Math.min(...shown.map((p) => p.t), 0) - 1));
  const tMax = $derived(Math.ceil(Math.max(...shown.map((p) => p.t), 0) + 1));
  const y = (z: number) => PAD.top + ((zMax - z) / (zMax - zMin)) * (H - PAD.top - PAD.bottom);
  const x = (t: number) => PAD.left + ((t - tMin) / (tMax - tMin)) * (W - PAD.left - PAD.right);
  const yTicks = $derived(Array.from({ length: 8 }, (_, i) => Math.ceil(zMin / 500) * 500 + i * 500).filter((z) => z <= zMax));
  const path = $derived(shown.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(Math.min(p.z, zMax + 300)).toFixed(1)}`).join(''));
  const clip = (z: number) => Math.max(zMin, Math.min(zMax, z));

  /** Collapsed at first on a phone, where the card would cover half the map. */
  let open = $state(typeof matchMedia === 'undefined' || !matchMedia('(max-width: 760px)').matches);

  /** The answer in a few words, for the collapsed card. */
  const short = $derived.by(() => {
    if (!hour || !l) return loading ? 'Reading the air…' : 'No forecast';
    if (l.verdict === 'clear') return l.cloudAbove ? 'No low cloud, but higher cloud' : 'No low cloud or fog';
    if (l.verdict === 'deep') return 'Thick cloud, too deep to get above';
    const what = l.verdict === 'valley' ? 'Valley fog risk' : hour.fog && l.cloud!.base <= modelGround + 30 ? 'Fog' : 'Low cloud';
    const where =
      ground >= l.line! + 100
        ? 'place above it'
        : ground >= l.line! - 150
          ? 'place near its top'
          : spot
            ? `ground above it ${(spot.distance / 1000).toFixed(0)} km ${compassPoint(spot.bearing)}`
            : 'place under it';
    return `${what} to ${m(l.line!)} · ${where}`;
  });

  const LEGEND: { id: CloudLayerId; name: string; colour: string }[] = [
    ...(['low', 'higher', 'fog', 'rain'] as GridLayer[]).map((id) => ({
      id,
      name: { low: 'Low cloud', higher: 'Higher cloud', fog: 'Fog', rain: 'Rain or snow' }[id],
      colour: `rgb(${LAYER_COLOURS[id].join(' ')})`,
    })),
  ];
</script>

<details class="card" bind:open>
  <summary>
    <span class="title">Above the fog? <span>{when}</span></span>
    {#if !open}<span class="short">{short}</span>{/if}
  </summary>
  <div class="verdict">
    {#if loading && !hour}
      <p>Reading the air above the place…</p>
    {:else if !hour || !l}
      <p>No forecast of the air above the place for this hour.</p>
    {:else if l.verdict === 'clear'}
      <p><b class="good">No low cloud or fog</b> here.{#if l.cloudAbove}<br /><span class="warn">Higher cloud covers the sky, though</span> (mid {Math.round(hour.mid)}%, high {Math.round(hour.high)}%).{/if}</p>
    {:else if l.verdict === 'deep'}
      <p><span class="warn">Thick cloud</span> from {m(l.cloud!.base)} up past 2.5 km: higher ground will not get above it.</p>
    {:else}
      <p>
        {#if l.verdict === 'above'}
          <b>{hour.fog && l.cloud!.base <= modelGround + 30 ? 'Fog' : 'Low cloud'}</b> up to about <b>{m(l.line!)}</b>{l.cloud?.guessed ? ' (from the inversion: the levels are too far apart to show the cloud)' : ''}.
        {:else}
          Clear, but damp air under an inversion: <b>fog may form in the valleys</b> below about <b>{m(l.line!)}</b>.
        {/if}
        <br />
        {#if ground >= l.line! + 100}
          <b class="good">The place is above it</b> at {m(ground)}.
        {:else if ground >= l.line! - 150}
          <span class="warn">The place is near its top</span> at {m(ground)}: it may come and go.
        {:else}
          The place is under it at {m(ground)}.
        {/if}
        {#if ground < l.line! + 100}
          {#if spot}
            Nearest ground above it: <button class="link" onclick={onspot}>{m(spot.height)}, {(spot.distance / 1000).toFixed(0)} km {compassPoint(spot.bearing)}</button>.
          {:else if searching}
            Looking for higher ground…
          {:else}
            No ground above it within {radius / 1000} km.
          {/if}
        {/if}
        {#if l.cloudAbove}<br /><span class="warn">But higher cloud covers the sky above it</span> (mid {Math.round(hour.mid)}%, high {Math.round(hour.high)}%).{/if}
      </p>
    {/if}
  </div>

  {#if hour && shown.length > 1}
    <svg viewBox="0 0 {W} {H}" role="img" aria-label="Temperature against height above the place">
      {#each yTicks as z (z)}
        <line x1={PAD.left} x2={W - PAD.right} y1={y(z)} y2={y(z)} class="grid" />
        <text x={PAD.left - 4} y={y(z) + 3} text-anchor="end">{z.toLocaleString('en-GB')} m</text>
      {/each}
      {#if l?.inversion}
        <rect x={PAD.left} width={W - PAD.left - PAD.right} y={y(clip(l.inversion.top))} height={Math.max(0, y(clip(l.inversion.base)) - y(clip(l.inversion.top)))} class="inversion" />
        <text x={W - PAD.right - 3} y={y(clip(l.inversion.top)) + 10} text-anchor="end" class="inv-label">inversion +{l.inversion.strength.toFixed(0)} °C</text>
      {/if}
      {#if l?.cloud}
        <rect x={PAD.left} width={W - PAD.left - PAD.right} y={y(clip(l.cloud.top))} height={Math.max(0, y(clip(l.cloud.base)) - y(clip(l.cloud.top)))} class="cloud" />
      {/if}
      <rect x={PAD.left} width={W - PAD.left - PAD.right} y={y(clip(ground))} height={Math.max(0, H - PAD.bottom - y(clip(ground)))} class="ground" />
      {#if l?.line != null && l.line <= zMax}
        <line x1={PAD.left} x2={W - PAD.right} y1={y(l.line)} y2={y(l.line)} class="line" />
        <text x={PAD.left + 3} y={y(l.line) - 3} class="line-label">{l.verdict === 'valley' ? 'fog up to' : 'top'} ≈ {m(l.line)}</text>
      {/if}
      <path d={path} class="temp" />
      {#each shown as p (p.z)}<circle cx={x(p.t)} cy={y(Math.min(p.z, zMax + 300))} r="2" class="dot" />{/each}
      <text x={PAD.left} y={H - 5}>{tMin} °C</text>
      <text x={W - PAD.right} y={H - 5} text-anchor="end">{tMax} °C</text>
      <text x={(PAD.left + W - PAD.right) / 2} y={H - 5} text-anchor="middle" class="muted">temperature</text>
    </svg>
  {/if}

  <ul class="legend">
    {#each LEGEND.filter((g) => layers[g.id]) as g (g.id)}<li><i style:background={g.colour}></i>{g.name}</li>{/each}
    {#if layers.above && l?.line != null}
      <li><i style:background={ABOVE}></i>Above {m(l.line)}</li>
      <li><i style:background={NEAR}></i>Just under</li>
    {/if}
  </ul>
  {#if gridNote}<p class="note">{gridNote}</p>{/if}
</details>

<style>
  .card {
    position: absolute;
    left: 10px;
    bottom: 30px;
    width: 270px;
    max-height: calc(100% - 50px);
    overflow-y: auto;
    padding: 8px 10px;
    border-radius: 8px;
    background: color-mix(in srgb, var(--surface) 92%, transparent);
    color: var(--fg);
    font-size: 12.5px;
    box-sizing: border-box;
  }
  summary {
    cursor: pointer;
    font-weight: 600;
    font-size: 13px;
    list-style: none;
    position: relative;
    padding-right: 18px;
  }
  summary::-webkit-details-marker {
    display: none;
  }
  /* A chevron at the right: tap to fold or unfold. */
  summary::after {
    content: '';
    position: absolute;
    right: 3px;
    top: 4px;
    width: 6px;
    height: 6px;
    border-right: 2px solid var(--muted);
    border-bottom: 2px solid var(--muted);
    transform: rotate(45deg);
  }
  details[open] > summary::after {
    top: 7px;
    transform: rotate(-135deg);
  }
  .short {
    display: block;
    margin-top: 2px;
    font-weight: normal;
  }
  .title > span {
    font-weight: normal;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .verdict p {
    margin: 6px 0;
  }
  .good {
    color: #62d394;
  }
  .warn {
    color: #ffb347;
  }
  .link {
    border: 0;
    background: none;
    padding: 0;
    font: inherit;
    color: var(--accent);
    cursor: pointer;
    text-decoration: underline;
  }
  svg {
    display: block;
    width: 100%;
    height: auto;
    font-size: 9px;
  }
  svg text {
    fill: var(--muted);
  }
  .grid {
    stroke: var(--border);
    stroke-width: 0.6;
  }
  .inversion {
    fill: rgb(255 150 60 / 0.18);
  }
  .inv-label {
    fill: #ff9a3c;
  }
  .cloud {
    fill: rgb(225 30 40 / 0.22);
  }
  .ground {
    fill: rgb(140 105 70 / 0.55);
  }
  .line {
    stroke: rgb(61 220 132);
    stroke-dasharray: 4 3;
  }
  svg .line-label {
    fill: rgb(61 220 132);
  }
  .temp {
    fill: none;
    stroke: var(--fg);
    stroke-width: 1.5;
  }
  .dot {
    fill: var(--fg);
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 10px;
    margin: 6px 0 0;
    padding: 0;
    list-style: none;
    color: var(--muted);
  }
  .legend i {
    display: inline-block;
    width: 10px;
    height: 10px;
    margin-right: 4px;
    border-radius: 2px;
    vertical-align: -1px;
  }
  .note {
    margin: 4px 0 0;
    color: var(--muted);
  }
  @media (max-width: 760px) {
    .card {
      left: 8px;
      bottom: 8px;
      width: auto;
      max-width: calc(100% - 110px);
      max-height: calc(100% - 16px);
    }
    summary {
      padding: 4px 22px 4px 0;
    }
    summary::after {
      top: 8px;
    }
    details[open] > summary::after {
      top: 11px;
    }
  }
</style>
