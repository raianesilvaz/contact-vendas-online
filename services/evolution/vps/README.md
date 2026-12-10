# Evolution de teste na VPS

Terceira opção de conexão na tela **Números** ("Teste no servidor próprio"). Os números do Render não mudam.

## Como os dois servidores convivem
- Os dois gravam no mesmo Supabase. A VPS usa `DATABASE_CONNECTION_CLIENT_NAME=contact_vps`; o Render usa `evolution_exchange`. A Evolution só lista e reconecta os números do próprio `clientName`, então um servidor nunca abre a sessão do outro.
- O nome do número é único no banco: não dá para ter o mesmo nome nos dois servidores.
- O Worker descobre o servidor de cada número perguntando à VPS (`worker/evolution-servers.js`). Se a VPS não tem o número ou está fora do ar, o envio segue pelo Render como hoje.

## Instalar
1. Na VPS: `git clone` do repositório e `cd services/evolution/vps`.
2. `cp .env.example .env` e preencher (valores do banco copiados do Render, chave nova, `contact_vps`).
3. O Traefik da Hostinger roda em modo host, com entrypoint `websecure` e certresolver `letsencrypt`. A VPS de 4 GB precisa de swap (4 GB) para o build não travar.
4. `docker compose up -d --build` e abrir `https://<EVOLUTION_HOST>/` (deve responder a Evolution).

## Ligar no sistema
No Cloudflare (Worker `contact-vendas-online`) criar os secrets:
- `EVOLUTION_VPS_URL` = `https://<EVOLUTION_HOST>` (só https)
- `EVOLUTION_VPS_API_KEY` = a mesma `AUTHENTICATION_API_KEY` do `.env`

Sem esses dois, a seção aparece como "Servidor ainda não instalado" e nada muda para os números do Render.

## Instalação atual
- VPS Hostinger KVM 1 (São Paulo): `srv2261882.hstgr.cloud`, projeto em `/opt/contact-vendas-online`, chave da API em `/root/evolution-vps-api-key.txt`.
