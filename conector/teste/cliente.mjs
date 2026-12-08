import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const url = new URL(process.env.URL || 'http://127.0.0.1:8799/mcp');
let falhas = 0; const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHA') + ' ' + m); if (!c) falhas++; };
// sem chave
const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{}' });
ok(r.status === 401, 'sem chave: 401');
const cli = new Client({ name: 'teste', version: '1' });
await cli.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: 'Bearer chave-de-teste-1234567890' } } }));
const { tools } = await cli.listTools();
ok(tools.length === 10 && tools.every(t => t.annotations?.readOnlyHint), `10 ferramentas, todas só leitura (${tools.map(t => t.name).join(', ')})`);
const chamar = async (name, args = {}) => { const x = await cli.callTool({ name, arguments: args }); return { erro: x.isError, t: x.content.map(c => c.text).join('\n') }; };
const mostrar = process.env.MOSTRAR === '1';
for (const [nome, args, conf] of [
  ['situacao_conector', {}, t => t.includes('somente leitura') && t.includes('GOMES SERPA')],
  ['estoque_atual', { posto: 'gomes' }, t => t.includes('DIESEL S-10: 1.500 L de 10.000 L (15%)') && t.includes('⚠ baixo')],
  ['vendas', { inicio: new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10), fim: new Date(Date.now() + 86400000).toISOString().slice(0, 10) }, t => t.includes('TOTAL') || t.includes('GOMES SERPA')],
  ['fechamentos', { posto: 'GOMES SERPA' }, t => t.includes('turno') || t.includes('Nenhum')],
  ['cargas', {}, t => t.includes('NF 777 · a_caminho · DIESEL S-10 5.000')],
  ['emprestimos', {}, t => t.includes('POSTO FLEX emprestou 5.000 L de DIESEL S-10 para NOSSO POSTO · devolvido 2.000 · falta 3.000')],
  ['registro_atividades', {}, t => t.includes('Corrigiu encerrantes')],
  ['evolucao_estoque', { posto: 'GOMES SERPA' }, t => t.includes('EVOLUÇÃO DO ESTOQUE')],
  ['evolucao_estoque', { posto: 'NOSSO POSTO' }, t => t.includes('NOSSO POSTO deve 3.000L de DIESEL S-10 ao POSTO FLEX')],
  ['evolucao_mensal', { posto: 'GOMES SERPA' }, t => t.includes('MÊS A MÊS')],
  ['portal_frentista', {}, t => t.includes('Portal do Frentista')],
  ['estoque_atual', { posto: 'Posto Inexistente' }, (t, e) => e && t.includes('não encontrado')]
]) {
  const { erro, t } = await chamar(nome, args);
  if (mostrar) console.log(`--- ${nome}\n${t}\n`);
  ok(conf(t, erro), `${nome} ${JSON.stringify(args)}${!conf(t, erro) ? ' → ' + t.slice(0, 300) : ''}`);
}
await cli.close();
console.log(falhas ? falhas + ' FALHA(S)' : 'TUDO CERTO'); process.exit(falhas ? 1 : 0);
