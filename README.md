# BOUT Business

**Sua empresa. Suas necessidades. Seu sistema.**
Sistema operacional empresarial da BOUT Marketing & Consulting. Substitui o app interno do BOUT Gestão v7, mantendo a tela de login, as integrações com marketplaces e as contas existentes.

## Requisitos
- Node.js **22.13 ou mais novo** (usa o SQLite nativo do Node). Nenhuma dependência para instalar.

## Rodar localmente
```bash
cp .env.example .env        # opcional: ajuste as variáveis
npm start                   # http://localhost:3000
npm test                    # testes de integração da API
```
No primeiro acesso, crie a conta do proprietário (com uma verificação simples de conta matemática, o captcha). A primeira conta vira administradora da plataforma. Em seguida, o onboarding configura a empresa.

## Publicar no Render (atualizando o BOUT Gestão já publicado)
1. Envie esta pasta para o mesmo repositório do BOUT Gestão (substituindo os arquivos antigos).
2. O `render.yaml` usa o serviço `bout-business` (antigo `bout-gestao`, renomeado no painel) e o disco `/var/data`, então **os dados e as conexões continuam**. O endereço técnico segue `bout-gestao.onrender.com`; o domínio é `boutbusiness.com.br`.
3. Confira as variáveis: `NODE_VERSION=22`, `PUBLIC_URL`, `APP_KEY`, `DATA_DIR=/var/data`. Opcional: `ALLOW_SIGNUP`, `DEFAULT_PLAN`, `RESEND_API_KEY`, `MAIL_FROM`.
4. Start command: `npm start`.
5. No primeiro start, as contas da v7 são migradas automaticamente: entre com o mesmo e-mail e senha de antes. O dono vira proprietário de "Minha empresa"; o onboarding pede o nome correto.

## O que precisa ser configurado (nada é simulado)
| Recurso | Variáveis | Sem configurar |
|---|---|---|
| E-mails (verificação, recuperação de senha, convites) | `RESEND_API_KEY`, `MAIL_FROM` (domínio verificado no Resend) | Convites geram link para copiar; "Esqueci a senha" informa que não está configurado |
| Cadastro público de empresas ("Criar conta" no login) | aberto por padrão; `ALLOW_SIGNUP=0` fecha | Só a primeira conta e pessoas convidadas entram |
| Integrações de marketplaces e WhatsApp (v7) | ver `.env.example` e `legacy/README-v7.md` | Continuam desconectadas |
| Pagamentos (mensal e único) | `ASAAS_API_KEY`, `ASAAS_WEBHOOK_TOKEN`, `ASAAS_ENV` | Plano definido por `DEFAULT_PLAN` ou pelo Painel BOUT; nenhuma cobrança é gerada |
| Verificação no Google | `GOOGLE_SITE_VERIFICATION` | A página continua indexável, mas sem acesso ao Search Console |
| Inteligência artificial | ainda não implementado | Recomendações por regras, identificadas na tela |

## Google (página pública)
- `/` é a página pública do BOUT Business, gerada no servidor com título, descrição, dados estruturados (Organization, SoftwareApplication, FAQ), `robots.txt` e `sitemap.xml`. O app fica em `/entrar` e não é indexado.
- Depois de publicar no domínio próprio: crie a propriedade no [Google Search Console](https://search.google.com/search-console), escolha a verificação por **tag HTML**, copie só o valor de `content` para `GOOGLE_SITE_VERIFICATION`, publique e clique em Verificar. Em seguida envie `https://seudominio.com.br/sitemap.xml` em **Sitemaps**.
- `CONTACT_WHATSAPP` e/ou `CONTACT_EMAIL` ativam o botão "Falar com a BOUT".

## Pagamentos (Asaas)
- **Mensal:** a empresa assina em Configurações › Plano e pagamentos. O plano só é ativado quando o Asaas confirma o pagamento (o servidor consulta o gateway; não confia no aviso recebido). Troca de plano vale a partir da próxima mensalidade, sem cobrança proporcional. Cancelamento mantém o acesso até o fim do período pago.
- **Única:** a equipe BOUT cria no Painel BOUT (ex.: implantação). A empresa recebe aviso e paga pelo link.
- Configuração: crie a conta no Asaas, gere a chave de API (comece em sandbox) e preencha `ASAAS_API_KEY`. Em Integrações › Webhooks do Asaas, cadastre a URL `https://seudominio.com.br/api/billing/webhook`, o token igual a `ASAAS_WEBHOOK_TOKEN` e os eventos de cobrança (`PAYMENT_*`) e de assinatura (`SUBSCRIPTION_*`). Para produção: `ASAAS_ENV=production` com a chave de produção.

## Rotinas automáticas
Rodam sozinhas no servidor (a cada 10 minutos verificam o que está pendente) e aparecem no Painel BOUT, onde também podem ser executadas na hora: conciliação de pagamentos (1 h), novas mensalidades (24 h), fim de assinaturas canceladas e lembretes de atraso (6 h), avisos de tarefas atrasadas (6 h), backup verificado (24 h) e limpeza (24 h). O `render.yaml` também liga deploy automático a cada push e a verificação de saúde em `/healthz`.

## Backups
```bash
npm run backup    # cópia verificada em DATA_DIR/backups (mantém 14)
```
O backup também roda sozinho uma vez por dia. No Render, ative ainda os snapshots do disco (cópia fora do servidor).

## Instalar como aplicativo
Chrome/Edge: ícone de instalar na barra de endereço. Android: menu ⋮ › Instalar app. iPhone: Safari › Compartilhar › Adicionar à Tela de Início.

## Documentação
PROJECT_SPEC.md · ARCHITECTURE.md · DESIGN_SYSTEM.md · DATABASE.md · ROADMAP.md · PROGRESS.md · CHANGELOG.md · CLAUDE.md · `docs/PROMPT_MASTER.md`
