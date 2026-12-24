import { html } from '/js/ui/components.js';

export function Orbits() {
  return html`<svg viewBox="0 0 560 560" aria-hidden="true" class="rb-orbits">
    <g class="orbit-cw">
      <circle cx="280" cy="280" r="240" fill="none" stroke="rgba(255,255,255,0.06)" stroke-width="1" stroke-dasharray="3 10"/>
      <circle cx="280" cy="280" r="214" fill="none" stroke="rgba(44,229,181,0.32)" stroke-width="1" stroke-dasharray="95 55 15 95"/>
      <path d="M280 28 L280 42 M280 518 L280 532 M28 280 L42 280 M518 280 L532 280" stroke="rgba(44,229,181,0.5)" stroke-width="1.2"/>
    </g>
    <g class="orbit-ccw">
      <circle cx="280" cy="280" r="164" fill="none" stroke="rgba(255,255,255,0.15)" stroke-width="1" stroke-dasharray="36 20"/>
      <circle cx="280" cy="280" r="176" fill="none" stroke="rgba(56,189,248,0.38)" stroke-width="2" stroke-dasharray="76 12 6 459"/>
    </g>
  </svg>`;
}
