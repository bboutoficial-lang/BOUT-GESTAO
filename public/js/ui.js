// Componentes de interface reutilizáveis do BOUT Business (sem dependências)
export { textMatch, textScore } from './textmatch.js';

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- ícones (traço de 24px no estilo Lucide) ---------- */
const P = {
  'layout-dashboard': '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
  briefcase: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
  video: '<path d="m16 13 5.2 3.5a.5.5 0 0 0 .8-.4V7.9a.5.5 0 0 0-.8-.4L16 10.5"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
  'message-circle': '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>',
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
  instagram: '<rect x="2" y="2" width="20" height="20" rx="5"/><circle cx="12" cy="12" r="4"/><path d="M17.5 6.5h.01"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  'external-link':'<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  'check-square': '<path d="m9 11 3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  kanban: '<path d="M6 5v11M12 5v6M18 5v14"/>',
  'credit-card': '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>',
  wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  scissors: '<circle cx="6" cy="6" r="3"/><path d="M8.12 8.12 12 12"/><path d="M20 4 8.12 15.88"/><circle cx="6" cy="18" r="3"/><path d="M14.8 14.8 20 20"/>',
  'paw-print': '<circle cx="11" cy="4" r="2"/><circle cx="18" cy="8" r="2"/><circle cx="20" cy="16" r="2"/><path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z"/>',
  utensils: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  'heart-pulse': '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/><path d="M3.22 12H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27"/>',
  'shopping-bag': '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18M16 10a4 4 0 0 1-8 0"/>',
  package: '<path d="m7.5 4.27 9 5.15M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/>',
  'scan-barcode': '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M8 7v10M12 7v10M17 7v10"/>',
  wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76Z"/>',
  megaphone: '<path d="m3 11 18-5v12L3 14v-3Z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
  'id-card': '<rect x="2" y="5" width="20" height="14" rx="2"/><circle cx="8" cy="12" r="2"/><path d="M14 10h4M14 14h4M5.5 17a3 3 0 0 1 5 0"/>',
  'folder-kanban': '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/><path d="M8 10v4M12 10v2M16 10v6"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  orbit: '<circle cx="12" cy="12" r="3"/><circle cx="19" cy="5" r="2"/><circle cx="5" cy="19" r="2"/><path d="M10.4 21.9a10 10 0 0 0 9.94-15.42"/><path d="M13.5 2.1a10 10 0 0 0-9.84 15.42"/>',
  sparkles: '<path d="M12 3 9.5 9.5 3 12l6.5 2.5L12 21l2.5-6.5L21 12l-6.5-2.5Z"/>',
  workflow: '<rect x="3" y="3" width="8" height="8" rx="2"/><path d="M7 11v4a2 2 0 0 0 2 2h4"/><rect x="13" y="13" width="8" height="8" rx="2"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11Z"/>',
  'file-text': '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4M10 9H8M16 13H8M16 17H8"/>',
  receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8M12 17.5v-11"/>',
  scale: '<path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1ZM2 16l3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10M12 3v18M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>',
  calculator: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8M16 14v4M16 10h.01M12 10h.01M8 10h.01M12 14h.01M8 14h.01M12 18h.01M8 18h.01"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20"/>',
  'bar-chart': '<path d="M3 3v18h18"/><path d="M18 17V9M13 17V5M8 17v-3"/>',
  'graduation-cap': '<path d="M21.42 10.92a1 1 0 0 0-.02-1.84L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.83l8.57 3.91a2 2 0 0 0 1.66 0Z"/><path d="M22 10v6M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>',
  radio: '<path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5M19.1 4.9C23 8.8 23 15.1 19.1 19"/>',
  handshake: '<path d="m11 17 2 2a1 1 0 1 0 3-3"/><path d="m14 14 2.5 2.5a1 1 0 1 0 3-3l-3.88-3.88a3 3 0 0 0-4.24 0l-.88.88a1 1 0 1 1-3-3l2.81-2.81a5.79 5.79 0 0 1 7.06-.87l.47.28a2 2 0 0 0 1.42.25L21 4"/><path d="m21 3 1 11h-2M3 3 2 14l6.5 6.5a1 1 0 1 0 3-3M3 4h8"/>',
  'badge-check': '<path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"/><path d="m9 12 2 2 4-4"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2Z"/><circle cx="12" cy="12" r="3"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>', 'chevron-up': '<path d="m18 15-6-6-6 6"/>',
  'chevron-left': '<path d="m15 18-6-6 6-6"/>', 'chevron-right': '<path d="m9 18 6-6-6-6"/>',
  'chevrons-up-down': '<path d="m7 15 5 5 5-5M7 9l5-5 5 5"/>',
  'panel-left': '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/>',
  'panel-right': '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M15 3v18"/>',
  filter: '<path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3z"/>',
  printer: '<path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 14h12v8H6z"/>',
  star: '<path d="M11.52 2.3a.53.53 0 0 1 .95 0l2.31 4.68a2.12 2.12 0 0 0 1.6 1.16l5.16.76a.53.53 0 0 1 .3.9l-3.74 3.64a2.12 2.12 0 0 0-.61 1.88l.88 5.14a.53.53 0 0 1-.77.56l-4.62-2.43a2.12 2.12 0 0 0-1.97 0L6.4 21.01a.53.53 0 0 1-.77-.56l.88-5.13a2.12 2.12 0 0 0-.61-1.88L2.16 9.8a.53.53 0 0 1 .29-.9l5.17-.76a2.12 2.12 0 0 0 1.6-1.16Z"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>', 'bars-v': '<path d="M7 5v14M12 5v14M17 5v14"/>', x: '<path d="M18 6 6 18M6 6l12 12"/>', check: '<path d="M20 6 9 17l-5-5"/>',
  'log-out': '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  'help-circle': '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01"/>',
  building: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 22v-4h6v4M8 6h.01M16 6h.01M12 6h.01M12 10h.01M12 14h.01M16 10h.01M16 14h.01M8 10h.01M8 14h.01"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1Z"/>',
  palette: '<circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.65-.75 1.65-1.69 0-.44-.18-.84-.44-1.13-.29-.29-.44-.65-.44-1.13a1.64 1.64 0 0 1 1.67-1.67h2c3.05 0 5.56-2.5 5.56-5.55C21.97 6.01 17.46 2 12 2Z"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5M12 7v5l4 2"/>',
  layers: '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65M22 12.65l-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
  'arrow-up': '<path d="m5 12 7-7 7 7M12 19V5"/>', 'arrow-down': '<path d="M12 5v14M19 12l-7 7-7-7"/>',
  'arrow-up-right': '<path d="M7 7h10v10M7 17 17 7"/>', 'arrow-down-right': '<path d="m7 7 10 10M17 7v10H7"/>',
  trash: '<path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  copy: '<rect x="8" y="8" width="14" height="14" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  'rotate-ccw': '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  'alert-triangle': '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  archive: '<rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4"/>',
  edit: '<path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.38 2.62a2.12 2.12 0 1 1 3 3L12 15l-4 1 1-4Z"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  'map-pin': '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  'sticky-note': '<path d="M15.5 3H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h14a2 2 0 0 0 2-2V8.5L15.5 3Z"/><path d="M15 3v6h6"/>',
  'more-horizontal': '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  'grip-vertical': '<circle cx="9" cy="12" r="1"/><circle cx="9" cy="5" r="1"/><circle cx="9" cy="19" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="15" cy="5" r="1"/><circle cx="15" cy="19" r="1"/>',
  zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  'trending-up': '<path d="m22 7-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/>',
  'dollar-sign': '<path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
  'pie-chart': '<path d="M21.21 15.89A10 10 0 1 1 8 2.83"/><path d="M22 12A10 10 0 0 0 12 2v10Z"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  'eye-off': '<path d="M9.88 9.88a3 3 0 1 0 4.24 4.24M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61M2 2l20 20"/>',
};
export const icon = (name, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[name] || P.grid}</svg>`;

/* ---------- BOUT marca ---------- */
export const BOUT_MARK = '<svg viewBox="140 250 960 720" fill="currentColor" aria-hidden="true"><path d="M202 360H858C960 360 1045 410 1045 485C1045 535 1005 578 955 602C1015 618 1058 660 1058 712C1058 795 970 853 858 853H378L500 730H833C852 730 866 716 866 701C866 686 852 672 833 672H543L663 548H833C852 548 866 534 866 517C866 500 852 485 833 485H340Z"/><path d="M406 550H604L379 771H186Z"/></svg>';

/* ---------- formatação ---------- */
export const fmtInt = n => new Intl.NumberFormat('pt-BR').format(n || 0);
export const fmtDate = d => (d ? new Date(d.length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '') : '—');
export const fmtDateFull = d => (d ? new Date(d.length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('pt-BR') : '—');
export const fmtDateTime = d => (d ? new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
export function fmtRel(d) {
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return 'agora';
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  if (s < 86400 * 7) return `há ${Math.floor(s / 86400)} d`;
  return fmtDateFull(d);
}
export const localToday = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };

/* ---------- avisos (toast) ---------- */
let toastWrap;
export function toast(msg, { tone = 'default', action, onAction, timeout = 4200 } = {}) {
  if (!toastWrap) { toastWrap = document.createElement('div'); toastWrap.className = 'toasts'; toastWrap.setAttribute('aria-live', 'polite'); document.body.append(toastWrap); }
  const el = document.createElement('div');
  el.className = `toast ${tone}`;
  el.innerHTML = `${icon(tone === 'error' ? 'alert-triangle' : tone === 'success' ? 'check' : 'info')}<span>${esc(msg)}</span>${action ? `<button class="btn ghost sm">${esc(action)}</button>` : ''}`;
  if (action) el.querySelector('button').onclick = () => { onAction && onAction(); el.remove(); };
  toastWrap.append(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, timeout);
}
export const toastError = e => toast(e && e.message ? e.message : 'Algo deu errado', { tone: 'error' });

/* ---------- diálogos ---------- */
export function modal({ title, body, actions = '', size = '', onMount, dismissable = true }) {
  const d = document.createElement('dialog');
  d.className = `modal ${size}`;
  d.innerHTML = `<div class="modal-h"><h2>${esc(title)}</h2>${dismissable ? `<button class="icon-btn" data-close aria-label="Fechar">${icon('x')}</button>` : ''}</div><div class="modal-b">${body}</div>${actions ? `<div class="modal-f">${actions}</div>` : ''}`;
  document.body.append(d);
  const close = () => { d.close(); };
  d.addEventListener('close', () => setTimeout(() => d.remove(), 10));
  d.addEventListener('click', e => { if (e.target.closest('[data-close]') || (dismissable && e.target === d)) close(); });
  if (!dismissable) d.addEventListener('cancel', e => e.preventDefault());
  d.showModal();
  onMount && onMount(d, close);
  return { el: d, close };
}
export function confirmDialog({ title, message, confirm = 'Confirmar', tone = 'primary' }) {
  return new Promise(res => {
    let ok = false;
    const m = modal({ title, body: `<p class="muted">${message}</p>`, size: 'sm',
      actions: `<button class="btn secondary" data-close>Cancelar</button><button class="btn ${tone}" data-ok>${esc(confirm)}</button>` });
    m.el.querySelector('[data-ok]').onclick = () => { ok = true; m.close(); };
    m.el.addEventListener('close', () => res(ok));
  });
}

/* ---------- gaveta lateral (formulários) ---------- */
export function drawer({ title, body, footer = '', onMount }) {
  const wrap = document.createElement('div');
  wrap.className = 'drawer-wrap';
  wrap.innerHTML = `<div class="drawer-scrim" data-close></div><aside class="drawer" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="drawer-h"><h2>${esc(title)}</h2><button class="icon-btn" data-close aria-label="Fechar">${icon('x')}</button></div>
    <div class="drawer-b">${body}</div>${footer ? `<div class="drawer-f">${footer}</div>` : ''}</aside>`;
  document.body.append(wrap);
  const prev = document.activeElement;
  const close = () => { wrap.classList.add('out'); document.removeEventListener('keydown', onKey); setTimeout(() => { wrap.remove(); prev && prev.focus && prev.focus(); }, 220); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  wrap.addEventListener('click', e => { if (e.target.closest('[data-close]')) close(); });
  requestAnimationFrame(() => { wrap.classList.add('in'); const f = wrap.querySelector('input,select,textarea,button:not([data-close])'); f && f.focus(); });
  onMount && onMount(wrap, close);
  return { el: wrap, close };
}

/* ---------- estados ---------- */
export const empty = (ic, title, text = '', action = '') => `<div class="empty">${icon(ic)}<b>${esc(title)}</b>${text ? `<p>${text}</p>` : ''}${action}</div>`;
export const skeleton = (rows = 3) => `<div class="skel-wrap" aria-busy="true" aria-label="Carregando">${Array.from({ length: rows }, () => '<div class="skel"></div>').join('')}</div>`;
export const errorBox = (e, retry = true) => `<div class="empty error">${icon('alert-triangle')}<b>Não foi possível carregar</b><p>${esc(e && e.message ? e.message : '')}</p>${retry ? '<button class="btn secondary sm" data-retry>Tentar de novo</button>' : ''}</div>`;

export const formData = form => Object.fromEntries(new FormData(form).entries());
export function busy(btn, on) {
  if (!btn) return;
  btn.disabled = on; btn.classList.toggle('is-busy', on);
}
export const opts = (list, sel) => list.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(sel ?? '') ? 'selected' : ''}>${esc(t)}</option>`).join('');

export const PRIORITY = { urgent: ['Urgente', 'destructive'], high: ['Alta', 'warning'], medium: ['Média', 'neutral'], low: ['Baixa', 'muted'] };
export const STATUS = { open: 'Aberta', in_progress: 'Em andamento', done: 'Concluída', canceled: 'Cancelada' };
// Identidade dos PDFs (relatórios e documentos): White Label troca "Gerado no BOUT Business" pela marca da empresa
let PB = {};
export const setPrintBrand = b => { PB = b || {}; };
export const printLogo = () => (PB.hide_bout && PB.report_logo && PB.logo && /^data:image\/(png|jpeg|webp|svg\+xml);base64,/.test(PB.logo) ? `<img src="${esc(PB.logo)}" alt="" style="max-height:44px;max-width:180px;display:block;margin-bottom:12px">` : '');
export const printFooter = () => { const d = new Date().toLocaleString('pt-BR'); return PB.hide_bout ? `${PB.report_footer ? esc(PB.report_footer) + ' · ' : ''}Gerado em ${d}` : `Gerado no BOUT Business em ${d}`; };
/* ---------- impressos: padrão único (logo da empresa no canto superior esquerdo, quadros Empresa e Cliente,
   rodapé "Powered by BOUT"). size 'ticket' = bobina 80 mm. customer: { label, name, document, phone, email, address, extra[] } */
const pDigits = v => String(v || '').replace(/\D/g, '');
export const fmtDocBR = v => { const d = pDigits(v); return d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : String(v || ''); };
export const fmtPhoneBR = v => { let d = pDigits(v); if (d.length > 11 && d.startsWith('55')) d = d.slice(2); return d.length === 11 ? d.replace(/^(\d{2})(\d{5})(\d{4})$/, '($1) $2-$3') : d.length === 10 ? d.replace(/^(\d{2})(\d{4})(\d{4})$/, '($1) $2-$3') : String(v || ''); };
const okImg = s => typeof s === 'string' && /^data:image\/(png|jpeg|webp|svg\+xml);base64,/.test(s);
function printBox(label, x) {
  if (!x || !x.name) return '';
  const lines = [x.document ? (pDigits(x.document).length === 11 ? 'CPF ' : pDigits(x.document).length === 14 ? 'CNPJ ' : '') + fmtDocBR(x.document) + (x.ie ? ` · IE ${x.ie}` : '') : '',
    [x.phone ? fmtPhoneBR(x.phone) : '', x.email || ''].filter(Boolean).join(' · '), x.address || '', ...(x.extra || [])].filter(Boolean);
  return `<div class="bl"><div class="k">${esc(x.label || label)}</div><div class="n">${esc(x.name)}</div>${x.legal_name && x.legal_name !== x.name ? `<div class="l">${esc(x.legal_name)}</div>` : ''}${lines.map(l => `<div class="l">${esc(l)}</div>`).join('')}</div>`;
}
export const custBox = (c, label = 'Cliente', extra = []) => (c && c.name ? { label, name: c.name, document: c.document, phone: c.phone, email: c.email, extra: extra.filter(Boolean),
  address: [[c.street, c.number].filter(Boolean).join(', '), c.complement, c.district, [c.city, c.state].filter(Boolean).join('/'), c.zip ? 'CEP ' + String(c.zip).replace(/^(\d{5})(\d{3})$/, '$1-$2') : ''].filter(Boolean).join(' · ') } : null);
export function printSheet({ title, sub = [], customer = null, body = '', size = 'a4', css = '', company = true, features = 'width=860,height=900' }) {
  const t = size === 'ticket', w = window.open('', '_blank', t ? 'width=420,height=720' : features);
  if (!w) { toast('Permita pop-ups para imprimir', { tone: 'error' }); return null; }
  const C = PB.company || {}, logo = okImg(PB.logo) ? `<img src="${esc(PB.logo)}" alt="">` : `<b>${esc(C.name || '')}</b>`;
  const boxes = [company ? printBox('Empresa', C) : '', printBox('Cliente', customer)].filter(Boolean);
  const subs = (Array.isArray(sub) ? sub : [sub]).filter(Boolean);
  const powered = PB.hide_bout ? '' : `<span class="pb">Powered by <span class="bm">${BOUT_MARK}<b>BOUT</b></span></span>`;
  // cores do padrão BOUT (amarelo #FFD500 + preto #101010); White Label fica neutro
  const brand = PB.hide_bout ? '' : `body{-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .ph{padding-bottom:10px;border-bottom:3px solid #FFD500}.ph h1{color:#101010}
    .bl{background:#FFFBEA;border-color:#F3E3A0;border-left:4px solid #FFD500}.bl .k{display:inline-block;background:#101010;color:#FFD500;border-radius:4px;padding:1px 7px;margin-bottom:4px;letter-spacing:.1em}
    thead th{background:#FFD500;color:#101010;border-bottom:0;font-weight:700}thead th:first-child{border-radius:6px 0 0 6px}thead th:last-child{border-radius:0 6px 6px 0}
    h2{border-left:3px solid #FFD500;padding-left:7px}tfoot td,tfoot th,.tot td{border-top:2px solid #101010}
    .pf{border-top:2px solid #FFD500}.pb .bm{display:inline-flex;align-items:center;gap:4px;background:#101010;border-radius:5px;padding:2px 7px}.pb .bm svg{color:#FFD500}.pb .bm b{color:#FFD500}
    ${t ? '.bl{background:#fff}thead th{background:none;border-bottom:1px solid #000}' : ''}`;
  w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    *{box-sizing:border-box}body{font:12.5px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#111;margin:22px 26px}
    .ph{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:12px}.ph .lg img{max-height:60px;max-width:210px;display:block}.ph .lg b{font-size:18px}
    .ph .tt{text-align:right}.ph h1{font-size:17px;margin:0;line-height:1.25}.ph .sb{color:#555;font-size:11.5px;margin-top:2px}
    .bx{display:grid;grid-template-columns:repeat(${boxes.length > 1 ? 2 : 1},1fr);gap:10px;margin:0 0 14px}
    .bl{border:1px solid #d4d4d8;border-radius:10px;padding:8px 12px;background:#fafafa;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .bl .k{font-size:9.5px;letter-spacing:.08em;text-transform:uppercase;color:#71717a;font-weight:600;margin-bottom:2px}.bl .n{font-weight:600;font-size:13px}.bl .l{color:#3f3f46;font-size:11.5px}
    h2{font-size:14px;margin:16px 0 6px}h3{font-size:13px;margin:12px 0 4px}table{width:100%;border-collapse:collapse;margin:6px 0}th,td{border-bottom:1px solid #e4e4e7;padding:5px 6px;text-align:left;vertical-align:top}th{font-size:11px;color:#52525b;font-weight:600}
    .r,td.r,th.r{text-align:right}.m,.muted,.hint,.h{color:#666}pre{white-space:pre-wrap;font:inherit;margin:0}p{margin:6px 0}
    .sig,.sign{display:flex;gap:40px;margin-top:56px}.sig div,.sign div{flex:1;border-top:1px solid #333;padding-top:4px;text-align:center;font-size:12px}
    .pf{margin-top:22px;padding-top:8px;border-top:1px solid #e4e4e7;display:flex;justify-content:space-between;align-items:center;gap:12px;color:#71717a;font-size:10.5px}
    .pb{display:inline-flex;align-items:center;gap:5px;white-space:nowrap;color:#52525b}.pb svg{height:11px;width:auto;color:#111}.pb b{letter-spacing:.08em;color:#111;font-size:11px}
    ${t ? `body{width:76mm;margin:4mm auto;font-size:11.5px}.ph{flex-direction:column;gap:6px;margin-bottom:8px}.ph .tt{text-align:left}.ph .lg img{max-height:48px;max-width:160px}.ph h1{font-size:14px}
    .bx{grid-template-columns:1fr;gap:6px;margin-bottom:8px}.bl{padding:6px 8px;border-radius:8px}th,td{padding:2px 0;border-bottom:0}hr{border:0;border-top:1px dashed #000;margin:6px 0}.c{text-align:center}.b{font-weight:700}
    .pf{flex-direction:column;gap:4px;margin-top:10px}` : ''}
    ${brand}@media print{body{margin:${t ? '0 auto' : '10mm 12mm'}}}${css}</style></head><body>
    <div class="ph"><div class="lg">${logo}</div><div class="tt"><h1>${esc(title)}</h1>${subs.map(s => `<div class="sb">${s}</div>`).join('')}</div></div>
    ${boxes.length ? `<div class="bx">${boxes.join('')}</div>` : ''}${body}
    <div class="pf"><span>${PB.hide_bout && PB.report_footer ? esc(PB.report_footer) + ' · ' : ''}Gerado em ${new Date().toLocaleString('pt-BR')}</span>${powered}</div></body></html>`);
  w.document.close(); w.focus(); setTimeout(() => w.print(), 350);
  return w;
}
export const badge = (text, tone = 'neutral') => `<span class="badge ${tone}">${esc(text)}</span>`;

// Menu ⋮ de uma linha de lista. items: [chave, ícone, texto] | '-' (separador) | falso (some). onPick(chave)
export function actionMenu(btn, items, onPick) {
  document.querySelectorAll('.fin-rm').forEach(x => x.remove());
  const L = []; for (const x of items) { if (!x) continue; if (x === '-') { if (L.length && L[L.length - 1] !== '-') L.push('-'); } else L.push(x); }
  if (L[L.length - 1] === '-') L.pop();
  const m = document.createElement('div'); m.className = 'fin-rm'; m.setAttribute('role', 'menu');
  m.innerHTML = L.map(x => (x === '-' ? '<div style="border-top:1px solid var(--border);margin:4px 0"></div>' : `<button role="menuitem" data-a="${esc(x[0])}">${icon(x[1])}${esc(x[2])}</button>`)).join('');
  document.body.appendChild(m); const r = btn.getBoundingClientRect();
  m.style.top = `${Math.max(8, Math.min(window.innerHeight - m.offsetHeight - 8, r.bottom + 4))}px`; m.style.left = `${Math.max(8, r.right - m.offsetWidth)}px`;
  const done = () => { m.remove(); document.removeEventListener('click', close, true); };
  const close = ev => { if (!m.contains(ev.target)) done(); };
  setTimeout(() => document.addEventListener('click', close, true), 0);
  m.addEventListener('keydown', ev => { if (ev.key === 'Escape') { done(); btn.focus(); } });
  m.addEventListener('click', ev => { const b = ev.target.closest('[data-a]'); if (!b) return; done(); onPick(b.dataset.a); });
  const f = m.querySelector('button'); if (f) f.focus();
}
