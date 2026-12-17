<!--
  The night from dusk to dawn: how dark the sky is through it, when the Moon is up, the
  selected target's altitude, and the hours that are dark, moonless and have it high enough. For a
  meteor shower, the meteors to expect each hour, on a scale of their own on the right. Under it, the
  forecast's low, mid and high cloud, hour by hour, where there is a forecast.
  Click or drag to set the time.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { HORIZON, TWILIGHT, type Interval, type Night } from '$core/sky/night';
  import { formatClock, type HourCycle } from '$core/time/format';
  import { toWall, type TimeScale } from '$core/time/timescale';
  import { hourIndex, type Forecast } from '$core/sky/weather';

  interface Props {
    night: Night;
    scale: TimeScale;
    hourCycle: HourCycle;
    time: number;
    /** The selected target's altitude at each of the night's samples. */
    target: Float32Array | null;
    targetName: string;
    /** The target's spans that are dark, moonless and above minAlt. */
    windows: Interval[];
    minAlt: number;
    /** For a meteor shower: the expected meteors an hour at each sample. */
    rate?: Float32Array | null;
    /** The cloud forecast at the place. */
    weather?: Forecast | null;
    onpick: (ms: number) => void;
  }
  let { night, scale, hourCycle, time, target, targetName, windows, minAlt, rate = null, weather = null, onpick }: Props = $props();

  let wrap: HTMLDivElement;
  let canvas: HTMLCanvasElement;
  let width = $state(0);
  /** The cloud band: three rows, high over mid over low, like the sky. */
  const ROW = 8;
  const band = $derived(weather ? 3 * ROW + 4 : 0);
  const height = $derived(150 + band);
  const PAD = $derived({ left: 34, right: rate ? 34 : 10, top: 18, bottom: 34 + band });
  const ALT_MIN = -15;
  const ALT_MAX = 90;
  const HOUR = 3_600_000;

  /** From an hour before sunset to an hour after sunrise, or the whole span when the Sun never sets or rises. */
  const nightSpan = $derived.by(() => {
    const a = night.sunset ? Math.max(night.start, night.sunset - HOUR) : night.start;
    const b = night.sunrise ? Math.min(night.end, night.sunrise + HOUR) : night.end;
    return b > a ? [a, b] : [night.start, night.end];
  });
  /** The whole day from noon to noon, to time things by day too. */
  let wholeDay = $state(false);
  const span = $derived(wholeDay ? [night.start, night.end] : nightSpan);
  // A time in the day (Now at noon, say) opens the whole day, so it can be seen and moved.
  $effect(() => {
    if (time < nightSpan[0] || time > nightSpan[1]) wholeDay = true;
  });
  function toggleDay() {
    wholeDay = !wholeDay;
    if (!wholeDay && (time < nightSpan[0] || time > nightSpan[1])) onpick(Math.max(nightSpan[0], Math.min(nightSpan[1], time)));
  }

  const x = (ms: number) => PAD.left + ((ms - span[0]) / (span[1] - span[0])) * (width - PAD.left - PAD.right);
  const y = (alt: number) => PAD.top + ((ALT_MAX - Math.max(ALT_MIN, Math.min(ALT_MAX, alt))) / (ALT_MAX - ALT_MIN)) * (height - PAD.top - PAD.bottom);
  const timeAt = (px: number) => span[0] + ((px - PAD.left) / (width - PAD.left - PAD.right)) * (span[1] - span[0]);

  function sky(sunAlt: number): string {
    if (sunAlt > HORIZON) return '#36507e';
    if (sunAlt > TWILIGHT.civil) return '#263a66';
    if (sunAlt > TWILIGHT.nautical) return '#18264a';
    if (sunAlt > TWILIGHT.astronomical) return '#0e1631';
    return '#060a18';
  }

  function curve(ctx: CanvasRenderingContext2D, values: Float32Array) {
    ctx.beginPath();
    let pen = false;
    for (let i = 0; i < night.times.length; i++) {
      const t = night.times[i];
      if (t < span[0] || t > span[1]) {
        pen = false;
        continue;
      }
      if (pen) ctx.lineTo(x(t), y(values[i]));
      else ctx.moveTo(x(t), y(values[i]));
      pen = true;
    }
  }

  /** The meteors' scale: a round number at or above the night's highest rate. */
  const rateMax = $derived.by(() => {
    if (!rate) return 1;
    let m = 0;
    for (let i = 0; i < rate.length; i++) if (night.times[i] >= span[0] && night.times[i] <= span[1]) m = Math.max(m, rate[i]);
    for (const step of [5, 10, 20, 50, 100, 150, 200, 300, 500, 1000]) if (m <= step) return step;
    return Math.ceil(m / 1000) * 1000;
  });
  const yRate = (v: number) => height - PAD.bottom - (Math.min(v, rateMax) / rateMax) * (height - PAD.top - PAD.bottom);

  function draw() {
    if (!canvas || !width) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const top = PAD.top;
    const bottom = height - PAD.bottom;

    // How dark, column by column.
    for (let i = 0; i + 1 < night.times.length; i++) {
      const t0 = night.times[i];
      const t1 = night.times[i + 1];
      if (t1 < span[0] || t0 > span[1]) continue;
      ctx.fillStyle = sky(night.sunAlt[i]);
      ctx.fillRect(x(t0), top, x(t1) - x(t0) + 0.6, bottom - top);
    }
    // Ground.
    ctx.fillStyle = 'rgb(8 10 8 / 0.7)';
    ctx.fillRect(PAD.left, y(0), width - PAD.left - PAD.right, bottom - y(0));
    ctx.strokeStyle = 'rgb(150 170 150 / 0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD.left, y(0));
    ctx.lineTo(width - PAD.right, y(0));
    ctx.stroke();

    // Altitude grid and the lowest altitude asked for.
    ctx.font = '10.5px system-ui, sans-serif';
    ctx.fillStyle = 'rgb(180 190 215 / 0.7)';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const a of [0, 30, 60, 90]) ctx.fillText(`${a}°`, PAD.left - 5, y(a));
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgb(255 210 94 / 0.45)';
    ctx.beginPath();
    ctx.moveTo(PAD.left, y(minAlt));
    ctx.lineTo(width - PAD.right, y(minAlt));
    ctx.stroke();
    ctx.setLineDash([]);

    // Dark and moonless along the top; dark with the Moon up, fainter.
    for (const d of night.dark) {
      ctx.fillStyle = 'rgb(150 160 190 / 0.45)';
      ctx.fillRect(x(d.start), top - 7, x(d.end) - x(d.start), 4);
    }
    for (const d of night.moonless) {
      ctx.fillStyle = '#62d394';
      ctx.fillRect(x(d.start), top - 7, x(d.end) - x(d.start), 4);
    }

    // Meteors an hour, filled, with their scale on the right.
    if (rate) {
      ctx.beginPath();
      let first = -1;
      let last = -1;
      for (let i = 0; i < night.times.length; i++) {
        const t = night.times[i];
        if (t < span[0] || t > span[1]) continue;
        if (first < 0) {
          first = i;
          ctx.moveTo(x(t), bottom);
        }
        ctx.lineTo(x(t), yRate(rate[i]));
        last = i;
      }
      if (last >= 0) {
        ctx.lineTo(x(night.times[last]), bottom);
        ctx.closePath();
        ctx.fillStyle = 'rgb(120 210 255 / 0.28)';
        ctx.fill();
        ctx.strokeStyle = '#8fdcff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.font = '10.5px system-ui, sans-serif';
      ctx.fillStyle = 'rgb(160 220 255 / 0.85)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      for (const v of [0, rateMax / 2, rateMax]) ctx.fillText(`${v}`, width - PAD.right + 4, yRate(v));
      ctx.textBaseline = 'top';
      ctx.fillText('/h', width - PAD.right + 4, yRate(rateMax) + 8);
    }

    // The Sun, over the whole day.
    if (wholeDay) {
      ctx.strokeStyle = 'rgb(255 150 70 / 0.8)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([6, 3]);
      curve(ctx, night.sunAlt);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // The Moon.
    ctx.strokeStyle = `rgb(235 235 225 / ${0.35 + 0.5 * night.moon.fraction})`;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([3, 3]);
    curve(ctx, night.moonAlt);
    ctx.stroke();
    ctx.setLineDash([]);

    // The target: thin all night, thick where it is worth photographing.
    if (target) {
      ctx.strokeStyle = 'rgb(255 210 94 / 0.55)';
      ctx.lineWidth = 1.5;
      curve(ctx, target);
      ctx.stroke();
      ctx.save();
      for (const w of windows) {
        ctx.beginPath();
        ctx.rect(x(w.start), 0, x(w.end) - x(w.start), height);
        ctx.save();
        ctx.clip();
        ctx.strokeStyle = '#ffd25e';
        ctx.lineWidth = 3;
        curve(ctx, target);
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }

    // Cloud, hour by hour: grey as thick as the cover, fog in amber on the low row.
    if (weather) {
      const b0 = bottom + 3;
      const rows: [number[], string][] = [
        [weather.high, 'H'],
        [weather.mid, 'M'],
        [weather.low, 'L'],
      ];
      ctx.fillStyle = '#0b1226';
      ctx.fillRect(PAD.left, b0, width - PAD.left - PAD.right, 3 * ROW);
      let any = false;
      for (let i = 0; i < weather.times.length; i++) {
        const t0 = weather.times[i];
        const t1 = t0 + HOUR;
        if (t1 < span[0] || t0 > span[1]) continue;
        any = true;
        const xa = Math.max(PAD.left, x(t0));
        const xb = Math.min(width - PAD.right, x(t1));
        rows.forEach(([cover], r) => {
          ctx.fillStyle = `rgb(215 220 230 / ${(cover[i] / 100) * 0.95})`;
          ctx.fillRect(xa, b0 + r * ROW, xb - xa + 0.5, ROW - 1);
        });
        if (weather.fog[i]) {
          ctx.fillStyle = 'rgb(255 190 90 / 0.9)';
          ctx.fillRect(xa, b0 + 2 * ROW, xb - xa + 0.5, ROW - 1);
        }
      }
      ctx.font = '8px system-ui, sans-serif';
      ctx.fillStyle = 'rgb(180 190 215 / 0.75)';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      rows.forEach(([, name], r) => ctx.fillText(name, PAD.left - 5, b0 + r * ROW + ROW / 2));
      if (!any) {
        ctx.textAlign = 'center';
        ctx.font = '10px system-ui, sans-serif';
        ctx.fillText('No cloud forecast for this night', (PAD.left + width - PAD.right) / 2, b0 + 1.5 * ROW);
      }
    }

    // Hours on the clock.
    ctx.fillStyle = 'rgb(200 208 228 / 0.85)';
    ctx.strokeStyle = 'rgb(200 208 228 / 0.12)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const hours = (span[1] - span[0]) / HOUR;
    const stepH = Math.max(1, Math.ceil(hours / Math.max(1, (width - PAD.left - PAD.right) / 38)));
    let k = 0;
    // Ticks on whole hours of the place's clock, whose offset may be a half hour.
    const offset = toWall(span[0], scale) - span[0];
    for (let t = Math.ceil((span[0] + offset) / HOUR) * HOUR - offset; t <= span[1]; t += HOUR) {
      const label = formatClock(t, scale, hourCycle);
      if (k++ % stepH) continue;
      ctx.beginPath();
      ctx.moveTo(x(t), top);
      ctx.lineTo(x(t), bottom);
      ctx.stroke();
      ctx.fillText(label.replace(/:00(?=\s|$)/, ''), x(t), bottom + band + 4);
    }

    // Now.
    if (time >= span[0] && time <= span[1]) {
      ctx.strokeStyle = '#ff6b6b';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x(time), top - 8);
      ctx.lineTo(x(time), bottom);
      ctx.stroke();
      ctx.fillStyle = '#ff8f8f';
      ctx.textAlign = 'center';
      ctx.fillText(formatClock(time, scale, hourCycle), Math.max(PAD.left + 16, Math.min(width - 24, x(time))), bottom + band + 18);
    }

    // Legend.
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '10.5px system-ui, sans-serif';
    let lx = PAD.left;
    // Up to the 24 h button: on a narrow screen the last items are shortened or left out.
    const room = width - 56;
    const item = (color: string, text: string, dash = false) => {
      if (lx + 40 > room) return;
      if (lx + 18 + ctx.measureText(text).width > room) {
        while (text.length > 1 && lx + 18 + ctx.measureText(text + '…').width > room) text = text.slice(0, -1);
        text = text.trimEnd() + '…';
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = dash ? 1.2 : 3;
      ctx.setLineDash(dash ? [3, 3] : []);
      ctx.beginPath();
      ctx.moveTo(lx, 6);
      ctx.lineTo(lx + 14, 6);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgb(200 208 228 / 0.85)';
      ctx.fillText(text, lx + 18, 6.5);
      lx += 24 + ctx.measureText(text).width;
    };
    item('#62d394', 'Dark, no Moon');
    item('rgb(150 160 190 / 0.8)', 'Dark, Moon up');
    item('rgb(235 235 225 / 0.8)', 'Moon', true);
    if (wholeDay) item('rgb(255 150 70 / 0.9)', 'Sun', true);
    if (target) item('#ffd25e', rate ? `${targetName}' radiant` : targetName);
    if (rate) item('#8fdcff', 'Meteors an hour');
  }

  let queued = 0;
  $effect(() => {
    void [night, time, target, windows, minAlt, width, hourCycle, scale, targetName, span, wholeDay, rate, rateMax, PAD, weather, band, height];
    if (!queued)
      queued = requestAnimationFrame(() => {
        queued = 0;
        draw();
      });
  });

  onMount(() => {
    const ro = new ResizeObserver(() => (width = wrap.clientWidth));
    ro.observe(wrap);
    return () => ro.disconnect();
  });

  let dragging = false;
  let hover = $state<{ x: number; text: string } | null>(null);
  let tipWidth = $state(200);

  /** What the chart says at a moment: the time, the Sun, the Moon and the target. */
  function showHover(e: PointerEvent) {
    const t = timeAt(e.offsetX);
    if (t < span[0] || t > span[1]) return (hover = null);
    const i = Math.max(0, Math.min(night.times.length - 1, Math.round((t - night.start) / (night.times[1] - night.times[0]))));
    const parts = [formatClock(t, scale, hourCycle), `Sun ${Math.round(night.sunAlt[i])}°`, `Moon ${Math.round(night.moonAlt[i])}°`];
    if (target) parts.push(`${rate ? 'radiant' : targetName} ${Math.round(target[i])}°`);
    const w = weather ? hourIndex(weather, t) : -1;
    if (weather && w >= 0)
      parts.push(`cloud low ${weather.low[w]}%, mid ${weather.mid[w]}%, high ${weather.high[w]}%${weather.fog[w] ? ', fog' : ''}`);
    if (rate) parts.push(`about ${rate[i] < 10 ? rate[i].toFixed(1) : Math.round(rate[i])} meteors an hour`);
    hover = { x: e.offsetX, text: parts.join(' · ') };
  }

  /** Arrow keys step ten minutes, an hour with Shift. */
  function key(e: KeyboardEvent) {
    const step = (e.shiftKey ? 60 : 10) * 60_000;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') onpick(Math.max(span[0], time - step));
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') onpick(Math.min(span[1], time + step));
    else return;
    e.preventDefault();
  }
  function at(e: PointerEvent) {
    const t = timeAt(e.offsetX);
    onpick(Math.max(span[0], Math.min(span[1], t)));
  }
</script>

<div class="timeline" bind:this={wrap}>
  <canvas
    bind:this={canvas}
    style:width="{width}px"
    style:height="{height}px"
    onpointerdown={(e) => {
      dragging = true;
      canvas.setPointerCapture(e.pointerId);
      at(e);
    }}
    onpointermove={(e) => (dragging ? at(e) : showHover(e))}
    onpointerup={() => (dragging = false)}
    onpointerleave={() => (hover = null)}
    onkeydown={key}
    aria-label="The night: darkness, the Moon and the target's altitude; click to set the time, arrow keys to step"
    role="slider"
    aria-valuemin={span[0]}
    aria-valuemax={span[1]}
    aria-valuenow={time}
    aria-valuetext={formatClock(time, scale, hourCycle)}
    tabindex="0"
  ></canvas>
  <button
    class="span"
    class:on={wholeDay}
    onclick={toggleDay}
    aria-pressed={wholeDay}
    title={wholeDay ? 'Showing noon to noon: click for the night only' : 'Show the whole day, noon to noon, to set a time by day'}>24 h</button
  >
  {#if hover}
    <div class="hover" bind:offsetWidth={tipWidth} style:left="{Math.max(4, Math.min(hover.x - 70, width - tipWidth - 4))}px">{hover.text}</div>
  {/if}
</div>

<style>
  .timeline {
    position: relative;
    width: 100%;
  }
  .hover {
    position: absolute;
    top: 14px;
    pointer-events: none;
    padding: 2px 8px;
    border-radius: 6px;
    background: rgb(8 12 26 / 0.88);
    color: #e6e9f2;
    font-size: 12px;
    white-space: nowrap;
  }
  .span {
    position: absolute;
    top: 0;
    right: 8px;
    padding: 0 6px;
    height: 15px;
    border: 1px solid rgb(200 208 228 / 0.3);
    border-radius: 4px;
    background: rgb(8 12 26 / 0.6);
    color: rgb(200 208 228 / 0.85);
    font: 10.5px system-ui, sans-serif;
    line-height: 13px;
    cursor: pointer;
  }
  .span.on {
    border-color: #ff8f8f;
    color: #ffb3b3;
  }
  canvas {
    display: block;
    cursor: ew-resize;
    touch-action: pan-y;
  }
</style>
