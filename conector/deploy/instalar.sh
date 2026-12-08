#!/usr/bin/env bash
# Instala (ou atualiza) o Conector do Claude do Sistema Postos 2B no servidor da frota (Ubuntu 24.04).
# Usa o mesmo Caddy (cadeado HTTPS automático) que já atende o frota.jagmaq.com.br.
#
#   sudo bash postos2b-mcp/deploy/instalar.sh postos.jagmaq.com.br
#
# Na primeira vez ele pede o login e a senha do conector (criados no Sistema Postos 2B:
# Painel → Conector do Claude) e mostra a CHAVE para colocar no Claude.
# Para atualizar: rode de novo, sem nada depois (o resto fica guardado).
#   sudo bash postos2b-mcp/deploy/instalar.sh --senha    troca o login/senha do conector
set -euo pipefail

ORIGEM="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BASE=/opt/postos2b-mcp
DADOS=/var/lib/postos2b-mcp
CONFIG=/etc/postos2b-mcp
CADDY_SITE=/etc/caddy/postos2b.caddy
PORTA=8792
passo() { printf '\n==> %s\n' "$*"; }
falha() { printf '\nERRO: %s\n' "$*" >&2; exit 1; }

DOMINIO="" TROCAR_SENHA=0
for a in "$@"; do
  case "$a" in
    --senha) TROCAR_SENHA=1 ;;
    -h|--help|ajuda) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    -*) falha "opção desconhecida: $a" ;;
    *) DOMINIO="$a" ;;
  esac
done
[ "$(id -u)" -eq 0 ] || falha "rode como root: sudo bash $0 ..."
[ -f "$ORIGEM/dist/servidor.mjs" ] || falha "não encontrei dist/servidor.mjs em $ORIGEM"
[ -z "$DOMINIO" ] && [ -f "$CONFIG/dominio" ] && DOMINIO="$(cat "$CONFIG/dominio")"
[ -n "$DOMINIO" ] || falha "informe o endereço, ex.: sudo bash $0 postos.jagmaq.com.br"
[[ "$DOMINIO" =~ ^[A-Za-z0-9.-]+$ ]] || falha "endereço inválido: $DOMINIO"
command -v caddy >/dev/null || falha "o Caddy não está instalado (ele vem com o sistema da frota)"

passo "Node.js"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 18 ]; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q && apt-get install -y -q nodejs
fi
node -v

passo "Arquivos"
id postos2b >/dev/null 2>&1 || useradd --system --home "$DADOS" --shell /usr/sbin/nologin postos2b
install -d -m 755 "$BASE"
install -d -m 750 -o postos2b -g postos2b "$DADOS"
install -d -m 750 -o root -g postos2b "$CONFIG"
install -m 644 "$ORIGEM/dist/servidor.mjs" "$BASE/servidor.mjs"
install -m 755 "$ORIGEM/deploy/postos2b-mcp" /usr/local/bin/postos2b-mcp
echo "$DOMINIO" > "$CONFIG/dominio"

passo "Login do conector"
if [ ! -f "$CONFIG/config.json" ] || [ "$TROCAR_SENHA" = 1 ]; then
  echo "Use o login e a senha que o Sistema Postos 2B mostrou em Painel → Conector do Claude."
  read -r -p "Login (ex.: claude.1@rede2b.app): " EMAIL
  read -r -s -p "Senha: " SENHA; echo
  [[ "$EMAIL" =~ ^claude\.[0-9]+@rede2b\.app$ ]] || falha "o login deve ser parecido com claude.1@rede2b.app"
  [ ${#SENHA} -ge 12 ] || falha "senha curta demais; copie a senha inteira da tela do sistema"
  CHAVE=""
  [ -f "$CONFIG/config.json" ] && CHAVE="$(node -p "require('$CONFIG/config.json').chave || ''")"
  [ -n "$CHAVE" ] || CHAVE="$(node -p "require('crypto').randomBytes(32).toString('base64url')")"
  EMAIL="$EMAIL" SENHA="$SENHA" CHAVE="$CHAVE" PORTA="$PORTA" node -e '
    const c = { email: process.env.EMAIL, senha: process.env.SENHA, chave: process.env.CHAVE, porta: Number(process.env.PORTA) };
    require("fs").writeFileSync(process.argv[1], JSON.stringify(c, null, 2));' "$CONFIG/config.json"
  chown root:postos2b "$CONFIG/config.json"; chmod 640 "$CONFIG/config.json"
else
  echo "Já configurado (para trocar: sudo bash $0 --senha)."
fi

passo "Serviço"
cat > /etc/systemd/system/postos2b-mcp.service <<EOF
[Unit]
Description=Conector do Claude - Sistema Postos 2B
After=network-online.target
Wants=network-online.target

[Service]
User=postos2b
Group=postos2b
Environment=TZ=America/Sao_Paulo
Environment=NODE_ENV=production
Environment=POSTOS_CONFIG=$CONFIG/config.json
Environment=POSTOS_CACHE=$DADOS/sistema
Environment=PORTA=$PORTA
ExecStart=/usr/bin/env node $BASE/servidor.mjs
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$DADOS
MemoryMax=400M

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now postos2b-mcp >/dev/null
systemctl restart postos2b-mcp

passo "Endereço com cadeado (Caddy)"
cat > "$CADDY_SITE" <<EOF
$DOMINIO {
	encode gzip
	reverse_proxy 127.0.0.1:$PORTA
}
EOF
# vigia: se uma atualização da frota reescrever o Caddyfile, a linha volta sozinha
cat > /usr/local/sbin/postos2b-caddy-vigia <<'EOF'
#!/usr/bin/env bash
set -e
F=/etc/caddy/Caddyfile
grep -qs '^import /etc/caddy/postos2b.caddy' "$F" && exit 0
printf '\n# Conector do Claude - Sistema Postos 2B\nimport /etc/caddy/postos2b.caddy\n' >> "$F"
caddy validate --config "$F" --adapter caddyfile >/dev/null 2>&1 && systemctl reload caddy
EOF
chmod 755 /usr/local/sbin/postos2b-caddy-vigia
cat > /etc/systemd/system/postos2b-caddy-vigia.service <<'EOF'
[Unit]
Description=Mantém o endereço do conector Postos 2B no Caddy
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/postos2b-caddy-vigia
EOF
cat > /etc/systemd/system/postos2b-caddy-vigia.timer <<'EOF'
[Unit]
Description=Confere o Caddy do conector Postos 2B a cada 10 minutos
[Timer]
OnBootSec=2min
OnUnitActiveSec=10min
[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now postos2b-caddy-vigia.timer >/dev/null
/usr/local/sbin/postos2b-caddy-vigia
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null || falha "o Caddyfile ficou inválido; veja: caddy validate --config /etc/caddy/Caddyfile"
systemctl reload caddy

passo "Conferindo"
OK=""
for i in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:$PORTA/saude" >/dev/null 2>&1; then OK=1; break; fi
  sleep 2
done
SAUDE="$(curl -sS "http://127.0.0.1:$PORTA/saude" || true)"
echo "$SAUDE"
CHAVE="$(node -p "require('$CONFIG/config.json').chave")"
echo
if [ -n "$OK" ]; then
  echo "Pronto! O conector está funcionando."
else
  echo "O serviço subiu, mas ainda não conseguiu entrar no sistema. Veja: sudo postos2b-mcp log"
fi
cat <<EOF

No Claude (Configurações → Conectores → Adicionar conector personalizado):
  URL:   https://$DOMINIO/mcp
  Nome:  Sistema Postos 2B
  Forma de entrar: API key (Authorization: Bearer)
  Chave: $CHAVE

Comandos: sudo postos2b-mcp situacao | log | chave | nova-chave
EOF
