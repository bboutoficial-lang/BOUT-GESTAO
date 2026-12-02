# BOUT Business · Design System

Referências de qualidade: Apple, Linear, Notion, Stripe, Raycast, Vercel (sem copiar marcas ou interfaces).
Minimalista, bordas finas, sombras discretas, amarelo só em ações principais, seleção e detalhes. Sem emojis e sem gradientes exagerados no app (a tela de login mantém o visual da v7).

## Fonte
Geist (Google Fonts), com Inter e fontes do sistema como reserva. Números tabulares em todo o app.

## Tokens semânticos (CSS)
Definidos em `public/js/theme-core.js` e aplicados como variáveis em `:root`. **Nunca use cores fixas nos componentes.**

| Token | Uso |
|---|---|
| `--background` / `--foreground` | Fundo da página / texto |
| `--card` / `--card-foreground` | Cards, tabelas, gavetas, modais |
| `--primary` / `--primary-foreground` | Botão principal e seleção |
| `--primary-text` | Primária usada como texto (cai para a cor do texto se o contraste for baixo) |
| `--secondary` / `--secondary-foreground` | Botões e superfícies secundárias |
| `--sidebar`, `--sidebar-foreground`, `--sidebar-muted`, `--sidebar-accent`, `--sidebar-hover` | Menu lateral |
| `--border` | Bordas finas |
| `--muted` / `--muted-foreground` | Superfícies neutras / textos secundários (contraste ≥ 4.5 garantido) |
| `--accent`, `--accent-foreground`, `--accent-soft` | Destaques |
| `--success`, `--warning`, `--destructive` | Semânticas fixas por modo (não mudam com o tema) |
| `--ring` | Foco (≥ 3:1 sobre o fundo) |

Cada tema guarda **7 cores base por modo** (fundo, textos, cards, menu lateral, principal, secundária, destaque). O restante é derivado automaticamente.

## Paleta padrão BOUT
Amarelo BOUT `#FFD500` · Preto Carbon `#101010` · Graphite `#242424` · Branco Ice `#F7F8FA` · Branco `#FFFFFF` · Cinza neutro `#737373`.

## Temas predefinidos
BOUT Original · Clinic Minimal · Pure White · Carbon Black · Corporate Blue · Green Sage (valores em `theme-core.js → PRESETS`). Predefinidos são imutáveis; editar uma cor cria um tema personalizado.

## Validação de contraste (WCAG 2.1)
Bloqueia salvar: texto/fundo e texto/cards abaixo de 4.5:1. Avisa: botão principal, menu, secundário (4.5:1) e destaque/fundo (3:1).

## Componentes (`public/css/app.css` + `public/js/ui.js`)
`.btn` (primary, secondary, ghost, danger, danger-ghost, sm) · `.icon-btn` · `.field`/`.input`/`.select`/`.textarea` · `.switch` · `.seg` (segmentado) · `.check` · `.card` · `.badge` (success, warning, destructive, accent, neutral) · `.table-wrap`/`table.t` · `.pager` · `.empty` · `.skel` · `.callout` · `.pop` (popover) · `.cmdk` (busca) · `modal()` · `drawer()` · `toast()` · `confirmDialog()` · `icon(nome)` (traço estilo Lucide, 24 px).

## Escala
Raios 8/12/16 px · Espaçamento múltiplos de 2/4 px · Sombras `--shadow-sm`, `--shadow`, `--shadow-lg` · Transições 150–250 ms com `--ease`. `prefers-reduced-motion` desliga animações.

## Acessibilidade
Foco visível em todos os controles; navegação por teclado (Ctrl/⌘+K, setas, Enter, Esc); rótulos em botões de ícone; textos de estado vazio explicativos; sem dependência só de cor para status.
