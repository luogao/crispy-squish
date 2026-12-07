const paths = {
  gamepad: '<path d="M7.5 7h9c2.2 0 3.3 1.1 3.8 3.4l1 5.1c.6 3-2 4.4-4.1 2.5l-2.1-2H8.9l-2.1 2c-2.1 1.9-4.7.5-4.1-2.5l1-5.1C4.2 8.1 5.3 7 7.5 7Z"/><path d="M8 9.7v3.8m-1.9-1.9h3.8m5.4-.6h.01m2.2 1.9h.01"/>',
  grid: '<rect x="3.5" y="3.5" width="6" height="6" rx="1.5"/><rect x="14.5" y="3.5" width="6" height="6" rx="1.5"/><rect x="3.5" y="14.5" width="6" height="6" rx="1.5"/><rect x="14.5" y="14.5" width="6" height="6" rx="1.5"/>',
  volume: '<path d="M3 9h4l5-4v14l-5-4H3zM15.4 8.5a5.5 5.5 0 0 1 0 7m2.9-9.7a9 9 0 0 1 0 12.4"/>',
  mute: '<path d="M3 9h4l5-4v14l-5-4H3zM16 9l5 6m0-6-5 6"/>',
  vibrate: '<rect x="8" y="4" width="8" height="16" rx="2"/><path d="M4.8 8.3c-1 2.2-1 5.2 0 7.4m-2.5-9c-1.4 3.2-1.4 7.4 0 10.6m16.9-9c1 2.2 1 5.2 0 7.4m2.5-9c1.4 3.2 1.4 7.4 0 10.6"/>',
  'vibrate-off': '<path d="M8 5c.3-.7.9-1 2-1h4a2 2 0 0 1 2 2v5.6M8 10.7V18a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2v-.6M3 3l18 18"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.3c.1-1.6 1.3-2.5 2.9-2.5 1.8 0 2.9 1.2 2.7 2.7-.2 1.9-2.9 2.2-2.9 4.2m0 3.1h.01"/>',
  headphones: '<path d="M3.3 13v-1.4a8.7 8.7 0 0 1 17.4 0V13"/><rect x="3" y="11.5" width="4.2" height="8" rx="1.8"/><rect x="16.8" y="11.5" width="4.2" height="8" rx="1.8"/>',
  expand: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
  shrink: '<path d="M3 8h5V3m8 0v5h5M8 21v-5H3m13 5v-5h5"/>',
  shell: '<path d="M19.2 9.1c2.7 4.4 1.9 10.2-3.5 12-5 1.5-10.8-.9-11.8-5.7C2.6 9.8 7.6 3 11.7 2.4c2.1-.3 3.7 1 5 2.5l-4.1 3.9 2.4 1.4-1.7 3.4z"/>',
  hand: '<path d="M8.4 12V5.5a1.5 1.5 0 0 1 3 0v6-8a1.5 1.5 0 0 1 3 0v7.3-5.5a1.5 1.5 0 0 1 3 0v6.3-3a1.5 1.5 0 0 1 3 0v6.8c0 4.1-2.6 6.6-6.5 6.6h-.8c-2.6 0-4.5-.8-6-2.8L3.4 14a1.7 1.7 0 0 1 2.6-2.2l2.4 2.5"/>',
  refresh: '<path d="M3.7 10a8.4 8.4 0 1 1 1.4 7.5M3.7 4.2V10h5.8"/>',
  turn: '<path d="M15.8 5.7C7 4.2 2 7.7 2 11.4c0 2.8 3.9 5 8.7 5.2m-2.9-3.1 3.6 3.1-3.6 3M15.8 5.7l-2.1-2.8m2.1 2.8-3.5 1.7m6.5.3c1.9.9 3.2 2.4 3.2 3.8 0 2.3-2.6 4.2-6 4.9"/>',
  cabinet: '<path d="m3 7 8.6-4 9.3 3.4L12 11zM3 7v10.8l9 4 8.9-4.5V6.4M12 11v10.8"/><path d="m7.3 5 9.1 3.6v3.1"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  arrow: '<path d="M4 12h15m-6.5-6.5L19 12l-6.5 6.5"/>',
};
export function icon(name) {
  return '<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' + paths[name] + '</svg>';
}
