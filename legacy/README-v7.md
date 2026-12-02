# BOUT Gestão

> v7: conexões reais com as plataformas (servidor Node), tema escuro corrigido, logos oficiais enviadas pelo próprio app e Calculadora BOUT dentro do sistema.

Sistema da BOUT: ERP no formato do Bling com a identidade BOUT, BOUT IA no centro e a central com todos os apps BOUT liberados por plano.

## Padrão das telas
Listas no estilo Bling com as cores BOUT:
- seletor de loja, conta ou categoria no título (com busca);
- painel **Filtrar**;
- período com calendário duplo e atalhos;
- lista com seleção e menu de ações por linha;
- painel lateral de ações, informações e ferramentas.

Lançamentos, contas a pagar, contas a receber, clientes e fornecedores abrem em gaveta lateral. A impressão cobre etiquetas, declarações de conteúdo, recibos e listas. Há tema escuro e claro (ícone de sol/lua no topo ou Configurações > Aparência).

## Áreas e subcategorias
- **Início**: Hoje, Metas, BOUT IA
- **Vendas**: Pedidos de venda, PDV · balcão, Notas fiscais
- **Cadastros**: Clientes (com categorias: VIP, Consumidor, Atacado…), Fornecedores, Produtos, Pedidos de compra
- **E-commerce**: Plataformas (16 marketplaces + 6 lojas virtuais, conexão direta com taxas automáticas), Anúncios, Expansões
- **Financeiro**: Visão geral, Caixas e bancos, Contas a pagar, Contas a receber
- **Apps BOUT**: Apps (todos com o logo BOUT, liberados por plano) e Planos (Start, Essential, Growth com comparativo ✓/✗)
- **Configurações** (engrenagem): Empresa, Contas e bancos, Formas de pagamento, Categorias, Aparência, Logos das plataformas, Integrações, Backup
- **Calculadora BOUT** (Apps BOUT › Calculadora, planos Essential e Growth): lucro e preço ideal em cada marketplace
- **Mini curso** (ícone de chapéu): aulas de como usar o sistema
- **Notificações** (sino): contas vencendo, estoque baixo, metas atrasadas, perguntas sem resposta

## Metas
A empresa cria as metas dela: faturamento, lucro, pedidos, ticket, margem, por canal, por produto ou teto de taxas, por semana, mês, trimestre ou ano. Ou clica em **Pedir para a IA criar metas** e a BOUT IA sugere alvos com base nas vendas reais dos últimos 30 dias. Também funciona pelo chat: "crie minhas metas".

## Colocar os vídeos do mini curso
No `index.html`, procure `const CURSO`. Cada aula tem `video:''`. Cole o link de incorporação do YouTube ou Vimeo, por exemplo:
`video:'https://www.youtube.com/embed/ID_DO_VIDEO'`

## Logos oficiais das plataformas
Em **Configurações › Logos das plataformas**, use "Enviar várias de uma vez" (selecione todos os arquivos; a marca é reconhecida pelo nome, ex.: `mercado-livre.png`) ou clique em "Enviar" em cada uma e escolha o arquivo oficial de cada marca (PNG, JPG ou SVG do kit de marca da plataforma). Outra opção é colocar os arquivos na pasta `logos/` com o código da plataforma (veja `logos/LEIA-ME.txt`), por exemplo `logos/ml.svg`. Sem logo, aparece a sigla colorida.

Sem servidor (ex.: na pré-visualização), o app roda em modo demonstração com dados de exemplo. Bancos (Open Finance) e SEFAZ ainda são simulados.

## Conexões reais (pedido cai no ML → cai na BOUT com as taxas)
O app agora tem um servidor (`server.js`, sem dependências, Node 18+). Ele faz o login oficial (OAuth), recebe os avisos de pedido (webhooks) e sincroniza a cada 5 minutos. O app busca os pedidos novos a cada 15 segundos e já lança:
- o pedido em Vendas (com baixa de estoque; produto novo é cadastrado sozinho);
- a conta a receber com bruto − comissão − frete = líquido, na data de liberação.

| Plataforma | Como conecta | Taxas |
|---|---|---|
| Mercado Livre | OAuth + webhook `orders_v2` | comissão (sale_fee) e frete reais do pedido |
| Shopee | OAuth (Open Platform v2) + push | comissão, serviço e transação reais (escrow) |
| Amazon | OAuth (SP-API) + sincronização a cada 5 min | taxas reais quando a Amazon libera os eventos financeiros; antes disso, pela tabela |
| TikTok Shop | OAuth (Partner API) + webhook | pela sua tabela de taxas |
| Shopify | OAuth + webhooks criados sozinhos | pela sua tabela de taxas |
| Nuvemshop | OAuth + webhooks criados sozinhos | pela sua tabela de taxas |
| WooCommerce | chaves da loja + webhooks criados sozinhos | pela sua tabela de taxas |
| VTEX | App Key/App Token + sincronização | pela sua tabela de taxas |
| WhatsApp Business | cadastro oficial da Meta (Login for Business) + webhook | — (mensagens) |

Magalu, Shein, Americanas, Casas Bahia, Carrefour, Kabum, Netshoes, Dafiti, MadeiraMadeira, Temu e AliExpress liberam a API de pedidos só para integradores credenciados. Com o credenciamento aprovado, cada uma vira mais um adaptador em `server.js`, no mesmo formato dos que já existem.

### Passo a passo no Render
1. Suba o repositório e no Render escolha **New › Blueprint** (usa o `render.yaml`) ou **New › Web Service** com start command `node server.js`.
2. Variáveis de ambiente:
   - `PUBLIC_URL`: o endereço do app (ex.: `https://bout-gestao.onrender.com`).
   - `APP_KEY`: uma senha longa. Cole a mesma no app em Configurações › Integrações.
   - `DATA_DIR=/var/data` com um disco persistente (sem disco, a conexão se perde a cada deploy).
3. Credenciais de cada plataforma (crie um app de desenvolvedor em cada uma):
   - **Mercado Livre** (developers.mercadolivre.com.br): `ML_CLIENT_ID`, `ML_CLIENT_SECRET`. Redirect URI: `PUBLIC_URL/api/ml/callback`. URL de notificações: `PUBLIC_URL/api/ml/webhook`, tópico **orders_v2**.
   - **Shopee** (open.shopee.com): `SHOPEE_PARTNER_ID`, `SHOPEE_PARTNER_KEY`. Redirect: `PUBLIC_URL/api/sh/callback`. Push: `PUBLIC_URL/api/sh/webhook` (order status).
   - **Amazon** (Seller Central › Desenvolver aplicativos): `AMAZON_APP_ID`, `AMAZON_CLIENT_ID`, `AMAZON_CLIENT_SECRET` (`AMAZON_BETA=1` enquanto o app estiver em rascunho). Redirect: `PUBLIC_URL/api/am/callback`.
   - **TikTok Shop** (partner.tiktokshop.com): `TIKTOK_APP_KEY`, `TIKTOK_APP_SECRET`, `TIKTOK_SERVICE_ID`. Redirect: `PUBLIC_URL/api/tk/callback`. Webhook de pedidos: `PUBLIC_URL/api/tk/webhook`.
   - **Shopify** (Partners): `SHOPIFY_CLIENT_ID`, `SHOPIFY_CLIENT_SECRET`. Redirect: `PUBLIC_URL/api/shopify/callback`.
   - **Nuvemshop** (Portal de parceiros): `NUVEM_APP_ID`, `NUVEM_CLIENT_SECRET`. Redirect: `PUBLIC_URL/api/nuvem/callback`.
   - **WhatsApp Business** (developers.facebook.com › app do tipo Empresa › produto WhatsApp e Login do Facebook para Empresas): `META_APP_ID`, `META_APP_SECRET`, `META_CONFIG_ID` (o ID da configuração de login com o cadastro incorporado do WhatsApp) e `WA_VERIFY_TOKEN` (qualquer senha). Redirect: `PUBLIC_URL/api/wpp/callback`. Webhook: `PUBLIC_URL/api/wpp/webhook` com o mesmo `WA_VERIFY_TOKEN`, campo **messages**.
   - **WooCommerce e VTEX**: nada no Render; as chaves são coladas no próprio app.
4. No app: Configurações › Integrações › cole a `APP_KEY`. Depois disso, qualquer botão **Conectar** (em Plataformas, Expansões ou Integrações) leva direto ao login oficial, sem tela intermediária. Exemplo: Expansões › WhatsApp Business › Conectar abre o cadastro da Meta; ao terminar, volta para a BOUT com o número conectado e o botão "Enviar teste".
    Você vai para o login oficial, autoriza e volta para a BOUT, que importa os pedidos dos últimos 30 dias e passa a receber os novos na hora.
5. Para ficar só com dados reais: Configurações › Dados e backup › Começar do zero.

No plano grátis do Render o serviço "dorme" após 15 minutos parado. O Mercado Livre e a Shopee reenviam o aviso, e a sincronização pega o que faltar, mas para receber na hora use um plano pago.

## Login
- No primeiro acesso ao app publicado, aparece **Criar conta do dono**: nome, e-mail, senha (8+ caracteres) e a `APP_KEY` do Render. A chave garante que só você cria essa primeira conta.
- Depois disso, todo acesso pede e-mail e senha. A senha fica guardada criptografada (scrypt) e a sessão dura 30 dias, num cookie seguro (HttpOnly).
- Depois de 8 tentativas erradas, aquele endereço de internet espera 15 minutos para tentar de novo.
- Em **Configurações › Acesso e equipe**: trocar a senha, sair e dar acesso para a equipe, com cada pessoa usando o próprio e-mail e senha.
- Com o login feito, não é mais preciso colar a APP_KEY em Integrações.

## Domínio próprio e instalação
1. Depois do deploy, o Render já dá um endereço público, como `https://bout-gestao.onrender.com`.
2. Para usar o seu domínio (ex.: `gestao.bout.com.br`): no Render, abra o serviço › **Settings › Custom Domains › Add** e digite o domínio. No painel onde o domínio está registrado (ex.: Registro.br), crie o registro **CNAME** `gestao` apontando para `bout-gestao.onrender.com`. O HTTPS é emitido sozinho.
3. Troque `PUBLIC_URL` para o domínio novo e atualize as URLs de retorno (redirect) e de webhook nos apps de desenvolvedor das plataformas.
4. **Instalar:** no computador (Chrome/Edge), clique no ícone de instalar na barra de endereço ou em Configurações › Aparência › Instalar a BOUT. No Android: menu ⋮ › Instalar app. No iPhone: Safari › Compartilhar › Adicionar à Tela de Início. O ícone é o logo BOUT com fundo verde.

## Publicar no Render
1. Crie o repositório `BOUT-GESTAO` no GitHub e envie estes arquivos (incluindo `server.js`, `package.json`, `render.yaml` e a pasta `logos/`).
2. No Render: **Web Service** (não Static Site, porque as conexões reais precisam do servidor). Start command: `node server.js`.
3. Configure as variáveis da seção acima.
4. Abra o link no celular e use "Adicionar à tela inicial".
