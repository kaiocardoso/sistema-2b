// Conector do Claude para o Sistema Postos 2B (MCP, somente leitura).
// Endereço: POST/GET /mcp com "Authorization: Bearer <chave>". Saúde: GET /saude.
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { carregar, versaoNoSite, S, lerConfig } from './sistema.mjs';
import { webcrypto } from 'node:crypto';

// Node 18 (o do Ubuntu 24.04) não tem o "crypto" global que a biblioteca do Firebase usa
if (!globalThis.crypto) globalThis.crypto = webcrypto;
import { registrar } from './ferramentas.mjs';

const ARQ_CONFIG = process.env.POSTOS_CONFIG || '/etc/postos2b-mcp/config.json';
const cfg = { ...(await lerConfig(ARQ_CONFIG)) };
cfg.email = process.env.POSTOS_EMAIL || cfg.email;
cfg.senha = process.env.POSTOS_SENHA || cfg.senha;
cfg.chave = process.env.POSTOS_CHAVE || cfg.chave;
const PORTA = Number(process.env.PORTA || cfg.porta || 8792);
const HOST = process.env.HOST || '127.0.0.1';
if (!cfg.email || !cfg.senha || !cfg.chave) { console.error(`Falta email, senha ou chave em ${ARQ_CONFIG}`); process.exit(2); }

const INSTRUCOES = 'Sistema Postos 2B: rede de 7 postos de combustível (Gomes Serpa, Caripare, Nosso Posto, Matopiba, Flex, Divisa, Urucuia). '
    + 'Acesso só de leitura: estoque dos tanques, vendas, fechamentos de turno dos caixas, evolução do estoque (diferença régua × esperado, tolerância 0,6%), '
    + 'relatório mês a mês, notas de combustível (cargas), empréstimos entre postos, registro de atividades e o Portal do Frentista. '
    + 'Volumes em litros (ARLA balde em unidades). O dia das vendas vira às 04:00 (horário de Brasília). Datas no formato AAAA-MM-DD.';

let pronto = null, erroCarga = null, emUso = 0;
async function iniciar() {
    try { await carregar(cfg); erroCarga = null; console.log(`Sistema ${S.versao} carregado; ${S.modulos.D.estado.postos.length} postos visíveis.`); }
    catch (e) { erroCarga = e; console.error('Falha ao carregar o sistema:', e?.message || e); throw e; }
}
pronto = iniciar().catch(() => {});
process.on('unhandledRejection', (e) => console.error('Erro não tratado:', e?.message || e));

// versão nova no site: reinicia (o systemd sobe de novo já com os arquivos novos)
setInterval(async () => {
    try {
        const { versao } = await versaoNoSite();
        if (S.versao && versao !== S.versao) {
            console.log(`Versão nova do sistema (${versao}); reiniciando.`);
            const sair = () => emUso ? setTimeout(sair, 2000) : process.exit(0);
            sair();
        }
    } catch (e) { /* site fora do ar: tenta depois */ }
}, 15 * 60 * 1000).unref();
// sem conseguir carregar: tenta de novo a cada minuto
setInterval(() => { if (erroCarga) pronto = iniciar().catch(() => {}); }, 60 * 1000).unref();

const chaveOk = (req) => {
    const h = String(req.headers.authorization || '');
    const dada = Buffer.from(h.startsWith('Bearer ') ? h.slice(7).trim() : '');
    const certa = Buffer.from(cfg.chave);
    return dada.length === certa.length && timingSafeEqual(dada, certa);
};
const json = (res, status, obj, extra = {}) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...extra }); res.end(JSON.stringify(obj)); };

function lerCorpo(req) {
    return new Promise((ok, falha) => {
        let t = '', tam = 0;
        req.on('data', (c) => { tam += c.length; if (tam > 1e6) { falha(new Error('grande demais')); req.destroy(); } else t += c; });
        req.on('end', () => { try { ok(t ? JSON.parse(t) : undefined); } catch (e) { falha(e); } });
        req.on('error', falha);
    });
}

const servidor = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/saude') return json(res, erroCarga ? 503 : 200, { ok: !erroCarga, versao: S.versao, erro: erroCarga ? String(erroCarga.message || erroCarga) : undefined });
    if (url.pathname !== '/mcp') return json(res, 404, { erro: 'não encontrado' });
    if (!chaveOk(req)) return json(res, 401, { jsonrpc: '2.0', error: { code: -32001, message: 'Chave inválida' }, id: null }, { 'www-authenticate': 'Bearer' });
    if (req.method !== 'POST') return json(res, 405, { jsonrpc: '2.0', error: { code: -32000, message: 'Use POST' }, id: null }, { allow: 'POST' });
    emUso++;
    try {
        await pronto.catch(() => {});
        if (erroCarga) return json(res, 503, { jsonrpc: '2.0', error: { code: -32002, message: 'Conector sem acesso ao sistema: ' + (erroCarga.message || erroCarga) }, id: null });
        const corpo = await lerCorpo(req);
        const mcp = new McpServer({ name: 'postos-2b', title: 'Sistema Postos 2B', version: '1.0.0' }, { instructions: INSTRUCOES });
        registrar(mcp);
        const transporte = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        res.on('close', () => { transporte.close(); mcp.close(); });
        await mcp.connect(transporte);
        await transporte.handleRequest(req, res, corpo);
    } catch (e) {
        console.error('Erro na requisição:', e?.message || e);
        if (!res.headersSent) json(res, 500, { jsonrpc: '2.0', error: { code: -32603, message: 'Erro interno' }, id: null });
    } finally { emUso--; }
});
servidor.listen(PORTA, HOST, () => console.log(`Conector Postos 2B ouvindo em http://${HOST}:${PORTA}/mcp`));
