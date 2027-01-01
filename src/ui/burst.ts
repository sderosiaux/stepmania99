/**
 * Sparks thrown from around `from`, over `host`: DOM streaks for the menus, where the WebGL field is not drawn.
 * `reach`: how far the fastest go, px
 */
export function burst(host: HTMLElement, from: HTMLElement, count: number, reach: number, colors: readonly string[]): void {
  const a = from.getBoundingClientRect();
  const b = host.getBoundingClientRect();
  const layer = document.createElement('div');
  layer.className = 'burst';
  layer.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < count; i++) {
    const angle = ((i + Math.random()) / count) * 2 * Math.PI;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    // Most of them near, a few far: an even draw makes a ring, not an explosion
    const far = reach * (0.2 + 0.8 * Math.random() ** 2);
    const spark = document.createElement('i');
    spark.style.left = `${a.left - b.left + a.width * (0.5 + 0.45 * cos)}px`;
    spark.style.top = `${a.top - b.top + a.height * (0.5 + 0.4 * sin)}px`;
    spark.style.color = colors[i % colors.length]!;
    spark.animate?.(
      [
        { transform: `rotate(${angle}rad) scaleX(3)`, opacity: 1, easing: 'cubic-bezier(.1,.7,.4,1)' },
        { transform: `translate(${far * cos}px, ${far * sin}px) rotate(${angle}rad) scaleX(1.2)`, opacity: 0.9, offset: 0.6, easing: 'ease-in' },
        { transform: `translate(${far * cos * 1.1}px, ${far * sin + 90}px) rotate(1.57rad)`, opacity: 0 },
      ],
      { duration: 700 + 600 * Math.random(), fill: 'forwards' }
    );
    layer.appendChild(spark);
  }
  host.appendChild(layer);
  setTimeout(() => layer.remove(), 1400);
}
