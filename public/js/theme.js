// Aplica a identidade visual da empresa ativa por meio de variáveis CSS centralizadas.
import { deriveTokens, PRESETS } from './theme-core.js';

const mq = window.matchMedia('(prefers-color-scheme: dark)');
let current = null;

export const resolveMode = mode => (mode === 'auto' ? (mq.matches ? 'dark' : 'light') : mode);

export function tokensFor(branding) {
  const mode = resolveMode(branding.colorMode);
  return { mode, tokens: deriveTokens(branding[mode], mode) };
}

export function applyTokens(tokens, mode, el = document.documentElement) {
  for (const [k, v] of Object.entries(tokens)) el.style.setProperty('--' + k, v);
  if (el === document.documentElement) {
    el.dataset.mode = mode;
    el.style.colorScheme = mode;
    const meta = document.querySelector('meta[name=theme-color]');
    if (meta) meta.content = tokens.sidebar;
  }
}

export function applyBranding(branding) {
  current = branding;
  const { mode, tokens } = tokensFor(branding);
  applyTokens(tokens, mode);
}
export const currentBranding = () => current;

mq.addEventListener('change', () => { if (current && current.colorMode === 'auto') applyBranding(current); });

// Identidade padrão BOUT (usada antes de carregar a empresa)
export function applyDefault() {
  const p = PRESETS[0];
  applyBranding({ light: p.light, dark: p.dark, colorMode: 'auto' });
}
