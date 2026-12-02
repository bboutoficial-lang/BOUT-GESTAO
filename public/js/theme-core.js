// BOUT Business · núcleo de temas (compartilhado entre navegador e servidor)
// Cada tema guarda 7 cores base por modo (claro/escuro). Os demais tokens semânticos são derivados aqui,
// com contraste garantido sempre que possível.

export const BASE_KEYS = ['background', 'foreground', 'card', 'sidebar', 'primary', 'secondary', 'accent'];
export const BASE_LABELS = {
  background: 'Fundo', foreground: 'Textos', card: 'Cards', sidebar: 'Menu lateral',
  primary: 'Cor principal', secondary: 'Cor secundária', accent: 'Cor de destaque',
};

export const PRESETS = [
  { key: 'bout-original', name: 'BOUT Original', mode: 'auto',
    light: { background: '#F7F8FA', foreground: '#101010', card: '#FFFFFF', sidebar: '#101010', primary: '#FFD500', secondary: '#242424', accent: '#FFD500' },
    dark: { background: '#101010', foreground: '#F7F8FA', card: '#191919', sidebar: '#0A0A0A', primary: '#FFD500', secondary: '#242424', accent: '#FFD500' } },
  { key: 'clinic-minimal', name: 'Clinic Minimal', mode: 'light',
    light: { background: '#F4F5F6', foreground: '#181818', card: '#FFFFFF', sidebar: '#FFFFFF', primary: '#181818', secondary: '#E1E1E1', accent: '#454545' },
    dark: { background: '#121212', foreground: '#F4F5F6', card: '#1B1B1B', sidebar: '#161616', primary: '#F4F5F6', secondary: '#2A2A2A', accent: '#BDBDBD' } },
  { key: 'pure-white', name: 'Pure White', mode: 'light',
    light: { background: '#FFFFFF', foreground: '#171717', card: '#F8F8F8', sidebar: '#F8F8F8', primary: '#171717', secondary: '#EDEDED', accent: '#171717' },
    dark: { background: '#111111', foreground: '#F8F8F8', card: '#191919', sidebar: '#151515', primary: '#F8F8F8', secondary: '#262626', accent: '#D4D4D4' } },
  { key: 'carbon-black', name: 'Carbon Black', mode: 'dark',
    light: { background: '#F2F2F2', foreground: '#101010', card: '#FFFFFF', sidebar: '#1B1B1B', primary: '#101010', secondary: '#DDDDDD', accent: '#1B1B1B' },
    dark: { background: '#101010', foreground: '#DDDDDD', card: '#1B1B1B', sidebar: '#0C0C0C', primary: '#DDDDDD', secondary: '#2A2A2A', accent: '#DDDDDD' } },
  { key: 'corporate-blue', name: 'Corporate Blue', mode: 'light',
    light: { background: '#F1F5FA', foreground: '#15243A', card: '#FFFFFF', sidebar: '#15243A', primary: '#3167C6', secondary: '#E3EAF5', accent: '#3167C6' },
    dark: { background: '#0E1726', foreground: '#F1F5FA', card: '#15243A', sidebar: '#0B1220', primary: '#3167C6', secondary: '#1E3150', accent: '#7FA6EA' } },
  { key: 'green-sage', name: 'Green Sage', mode: 'light',
    light: { background: '#F2F5F2', foreground: '#243A2F', card: '#FFFFFF', sidebar: '#243A2F', primary: '#557B6B', secondary: '#E3EBE5', accent: '#557B6B' },
    dark: { background: '#111A15', foreground: '#F2F5F2', card: '#1A2620', sidebar: '#0D1410', primary: '#6F9A87', secondary: '#243A2F', accent: '#8DB5A3' } },
];

const SEMANTIC = {
  light: { success: '#15803D', warning: '#B45309', destructive: '#DC2626' },
  dark: { success: '#34D399', warning: '#FBBF24', destructive: '#F87171' },
};

export const isHex = v => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
export const hexToRgb = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
export const rgbToHex = (r, g, b) => '#' + [r, g, b].map(x => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('').toUpperCase();
export function luminance(h) {
  const [r, g, b] = hexToRgb(h).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
export function mix(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  return rgbToHex(...A.map((v, i) => v + (B[i] - v) * t));
}
const INK_DARK = '#101010', INK_LIGHT = '#FFFFFF';
export const onColor = c => (contrast(c, INK_LIGHT) >= contrast(c, INK_DARK) ? INK_LIGHT : INK_DARK);
// Usa a cor preferida se tiver contraste suficiente; senão, a melhor entre preto e branco
const readable = (pref, bg, min = 4.5) => (contrast(pref, bg) >= min ? pref : onColor(bg));

// Gera todos os tokens semânticos a partir das 7 cores base de um modo
export function deriveTokens(base, mode) {
  const b = { ...base };
  const isDark = luminance(b.background) < 0.2;
  const sem = SEMANTIC[mode === 'dark' || isDark ? 'dark' : 'light'];
  let mutedFg = mix(b.foreground, b.background, 0.42);
  for (let t = 0.42; t > 0 && contrast(mutedFg, b.background) < 4.5; t -= 0.04) mutedFg = mix(b.foreground, b.background, t);
  return {
    background: b.background,
    foreground: b.foreground,
    card: b.card,
    'card-foreground': readable(b.foreground, b.card),
    primary: b.primary,
    'primary-foreground': onColor(b.primary),
    'primary-text': readable(b.primary, b.background), // primária usada como texto (links)
    secondary: b.secondary,
    'secondary-foreground': readable(b.foreground, b.secondary),
    sidebar: b.sidebar,
    'sidebar-foreground': readable(b.foreground, b.sidebar),
    'sidebar-muted': mix(readable(b.foreground, b.sidebar), b.sidebar, 0.38),
    'sidebar-accent': contrast(b.accent, b.sidebar) >= 3 ? b.accent : readable(b.foreground, b.sidebar),
    'sidebar-hover': mix(b.sidebar, readable(b.foreground, b.sidebar), 0.07),
    border: mix(b.background, b.foreground, isDark ? 0.14 : 0.11),
    muted: mix(b.card, b.foreground, isDark ? 0.07 : 0.045),
    'muted-foreground': mutedFg,
    accent: b.accent,
    'accent-foreground': onColor(b.accent),
    'accent-soft': mix(b.card, b.accent, isDark ? 0.16 : 0.14),
    success: sem.success,
    warning: sem.warning,
    destructive: sem.destructive,
    ring: contrast(b.accent, b.background) >= 3 ? b.accent : b.foreground,
  };
}

// Verificação automática de contraste (WCAG 2.1). block = impede salvar.
export function checkContrast(base) {
  const t = deriveTokens(base);
  const checks = [
    { label: 'Textos sobre o fundo', ratio: contrast(base.foreground, base.background), min: 4.5, block: true },
    { label: 'Textos sobre os cards', ratio: contrast(base.foreground, base.card), min: 4.5, block: true },
    { label: 'Texto dos botões principais', ratio: contrast(t['primary-foreground'], base.primary), min: 4.5 },
    { label: 'Texto do menu lateral', ratio: contrast(t['sidebar-foreground'], base.sidebar), min: 4.5 },
    { label: 'Texto dos botões secundários', ratio: contrast(t['secondary-foreground'], base.secondary), min: 4.5 },
    { label: 'Destaque sobre o fundo', ratio: contrast(base.accent, base.background), min: 3 },
  ];
  return checks.map(c => ({ ...c, ratio: Math.round(c.ratio * 100) / 100, ok: c.ratio >= c.min }));
}

export function validateBase(base) {
  if (!base || typeof base !== 'object') return 'Cores ausentes';
  for (const k of BASE_KEYS) if (!isHex(base[k])) return `Cor inválida em "${BASE_LABELS[k]}" (use #RRGGBB)`;
  const bad = checkContrast(base).find(c => c.block && !c.ok);
  return bad ? `Contraste insuficiente: ${bad.label} (${bad.ratio}:1, mínimo ${bad.min}:1)` : null;
}
