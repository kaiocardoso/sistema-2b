# Conector do Claude · Sistema Postos 2B (MCP, somente leitura)

Servidor MCP que deixa o Claude consultar o Sistema Postos 2B: estoque, vendas, fechamentos,
evolução do estoque (inclusive mês a mês), cargas, empréstimos, registro de atividades e Portal do Frentista.

- **Não altera nada**: só tem ferramentas de leitura.
- **Mesmas contas da tela**: ao iniciar, baixa os arquivos .js do próprio site
  (kaiocardoso.github.io/sistema-2b) e usa a mesma lógica. Quando o site ganha versão nova,
  o conector percebe (a cada 15 min) e reinicia sozinho com ela.
- Entra no Firebase com o login `claude.N@rede2b.app`, criado pelo administrador em
  **Painel → Conector do Claude** (perfil gestor marcado como conector, com os 7 postos).
- O Claude se conecta em `https://<endereço>/mcp` com `Authorization: Bearer <chave>`.

## Instalar no servidor da frota (Ubuntu 24.04, mesmo Caddy)

    python3 -m zipfile -e postos2b-mcp.zip . && sudo bash postos2b-mcp/deploy/instalar.sh postos.jagmaq.com.br

Comandos: `sudo postos2b-mcp situacao | log | chave | nova-chave | reiniciar`.
Trocar login/senha do conector: `sudo bash postos2b-mcp/deploy/instalar.sh --senha`.

## Desenvolvimento

    npm install
    node build.mjs            # gera dist/servidor.mjs (um arquivo só)
    TESTE=1 node build.mjs    # versão com Firebase falso (teste/)

Ferramentas: estoque_atual, vendas, fechamentos, evolucao_estoque, evolucao_mensal, cargas,
emprestimos, registro_atividades, portal_frentista, situacao_conector.
