// Banco falso com dados parecidos com os reais (horários relativos a agora)
import { writeFileSync } from 'node:fs';
const k = (e) => e.toLowerCase().replace(/\./g, ',');
const agora = Date.now(), H = 3600000;
const z = (x) => String(x).padStart(2, '0');
const local = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`; };
const fmt = (ms) => { const d = new Date(ms); return `${z(d.getDate())}/${z(d.getMonth() + 1)}/${d.getFullYear()} às ${z(d.getHours())}:${z(d.getMinutes())}`; };
const dia = (ms) => { const d = new Date(ms - 4 * H); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; };
const todos = ['GOMES SERPA', 'POSTO CARIPARE', 'NOSSO POSTO', 'POSTO MATOPIBA', 'POSTO FLEX', 'POSTO DIVISA', 'POSTO URUCUIA'];
const fech = (ms, turno, s10, comum, extra = {}) => ({ evento: 'fechamento', tipoEnvio: 'Fechamento de Turno', turno, diaVendas: dia(ms), dataFormatada: fmt(ms), responsavelFechamento: 'MARIA',
  valores: { s10: { inicial: String(s10[0]), descarga: s10[1] ? String(s10[1]) : '', vendido: String(s10[2]), regua: String(s10[3]) }, comum: { inicial: String(comum[0]), descarga: '', vendido: String(comum[1]), regua: String(comum[2]) } }, ...extra });
const t1 = agora - 30 * H, t2 = agora - 22 * H, t3 = agora - 3 * H;
const db = {
  perfis: { [k('claude@rede2b.app')]: { papel: 'gestor', nome: 'CLAUDE (LEITURA)', postos: Object.fromEntries(todos.map(p => [p, true])) } },
  postos_2b_dados_oficial: { 'GOMES SERPA': { dataFormatada: fmt(t3), responsavelFechamento: 'MARIA', dataEncerrantes: fmt(t3), valores: { s10: { regua: '1500' }, comum: { regua: '8200' }, s500: { regua: '900' } } } },
  postos_2b_historico: { 'GOMES SERPA': { [t1]: fech(t1, 2, [4000, 0, 1000, 3000], [9000, 300, 8700]), [t2]: fech(t2, 3, [3000, 0, 800, 2200], [8700, 200, 8500]), [t3]: fech(t3, 2, [2200, 0, 700, 1500], [8500, 300, 8200]) } },
  postos_2b_cargas: { 'GOMES SERPA': { '26120000000000000000000000000000000000000001': { numero: '777', status: 'a_caminho', itens: { s10: 5000 }, criadoEm: agora - 2 * H, fornecedor: 'DISTRIBUIDORA TESTE', valor: 30000 } } },
  postos_2b_emprestimos: { [agora - 50 * H]: { data: local(agora - 50 * H).slice(0, 10), origem: 'POSTO FLEX', destino: 'NOSSO POSTO', produto: 'DIESEL S-10', volume: 5000, devolvido: 2000, status: 'pendente', timestamp: agora - 50 * H } },
  postos_2b_log: { a1: { quando: agora - H, email: 'x@rede2b.app', nome: 'GERENTE', papel: 'gerente', posto: 'GOMES SERPA', acao: 'encerrantes', detalhe: 'Corrigiu encerrantes (bico 3)' } }
};
writeFileSync(process.argv[2], JSON.stringify(db));
console.log('semente ok');
