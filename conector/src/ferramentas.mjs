// Ferramentas do conector (somente leitura). Cada uma devolve texto pronto para o Claude ler.
import { z } from 'zod';
import { S, ler } from './sistema.mjs';

const n0 = (v) => v === null || v === undefined || Number.isNaN(Number(v)) ? '–' : Math.round(Number(v)).toLocaleString('pt-BR');
const sinal = (v) => v === null || v === undefined ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(Math.round(v)).toLocaleString('pt-BR');
const pct = (x) => x === null || x === undefined ? '–' : (x * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '%';
const dataBR = (iso) => iso ? iso.split('-').reverse().join('/') : '';
const quando = (ms) => ms ? new Date(Number(ms)).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '';
const texto = (t) => ({ content: [{ type: 'text', text: t }] });

const m = () => S.modulos;
const hoje = () => m().U.hojeISO();
const postoValido = (posto) => {
    if (!posto) return null;
    const lista = m().D.estado.postos;
    const p = String(posto).toUpperCase().trim();
    const achado = lista.find(x => x === p) || lista.find(x => x.includes(p)) || lista.find(x => p.includes(x.replace(/^POSTO /, '')));
    if (!achado) throw new Error(`posto "${posto}" não encontrado. Postos: ${lista.join(', ')}`);
    return achado;
};
const postosDe = (posto) => posto ? [postoValido(posto)] : m().D.estado.postos;
const rot = (p) => m().C.rotulosProdutos[p] || p;
// a evolução usa os empréstimos do estado do app (no site vêm de uma escuta em tempo real)
const carregarEmprestimos = async () => { m().D.estado.emprestimos = await ler(m().F.CAMINHO.emprestimos) || {}; };
const isoOk = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use AAAA-MM-DD');

// ---------------- ferramentas ----------------
export function registrar(server) {
    const reg = (nome, titulo, descricao, schema, fn) => server.registerTool(nome, {
        title: titulo, description: descricao, inputSchema: schema,
        annotations: { readOnlyHint: true, openWorldHint: false }
    }, async (args) => {
        try { return await fn(args || {}); }
        catch (e) { return { ...texto('Erro: ' + (e?.message || e)), isError: true }; }
    });

    reg('estoque_atual', 'Estoque atual dos postos',
        'Estoque atual de cada tanque (última régua/atualização), capacidade, % e quem atualizou. Sem posto = todos os postos.',
        { posto: z.string().optional().describe('Nome do posto (ex.: DIVISA, GOMES SERPA). Vazio = todos.') },
        async ({ posto }) => {
            const { C, F } = m();
            const L = [`Estoque atual · ${quando(Date.now())}`];
            for (const p of postosDe(posto)) {
                const d = await ler(`${F.CAMINHO.dados}/${p}`) || {};
                L.push('', `== ${p} == (atualizado ${d.dataFormatada || '–'}${d.responsavelFechamento ? ' por ' + d.responsavelFechamento : ''})`);
                for (const prod of C.getProdutosPermitidos(p)) {
                    const v = d.valores?.[prod] || {};
                    const est = v.regua ?? v.final ?? '';
                    const cap = C.configPostos[p]?.[prod] || 0;
                    const un = C.unidade(prod);
                    L.push(`${rot(prod)}: ${est === '' ? 'sem registro' : n0(est) + ' ' + un}${cap ? ` de ${n0(cap)} ${un} (${pct(Number(est) / cap)})` : ''}${cap && Number(est) / cap < 0.25 ? ' ⚠ baixo' : ''}`);
                }
                if (d.dataEncerrantes) L.push(`Encerrantes: última leitura ${d.dataEncerrantes}`);
            }
            return texto(L.join('\n'));
        });

    reg('vendas', 'Vendas por período',
        'Litros vendidos por dia, posto e produto, somando os fechamentos de turno válidos (o dia das vendas vira às 04:00). Padrão: hoje.',
        { inicio: isoOk.optional().describe('Data inicial AAAA-MM-DD (padrão hoje)'), fim: isoOk.optional().describe('Data final AAAA-MM-DD (padrão = início)'), posto: z.string().optional() },
        async ({ inicio, fim, posto }) => {
            const ini = inicio || hoje(), f = fim || ini;
            const porDia = await m().V.vendasDoPeriodo(ini, f, postosDe(posto));
            const dias = Object.keys(porDia).sort();
            const L = [`Vendas de ${dataBR(ini)} a ${dataBR(f)}${posto ? ' · ' + postoValido(posto) : ' · rede'} (litros; ARLA balde em unidades)`];
            const tot = {}, totPosto = {};
            let total = 0;
            dias.forEach(d => {
                const D = porDia[d];
                total += D.total;
                L.push('', `${dataBR(d)}: ${n0(D.total)} L em ${D.qtd} fechamento(s) · ` + Object.entries(D.produtos).map(([p, v]) => `${rot(p)} ${n0(v)}`).join(', '));
                Object.entries(D.postos).forEach(([po, P]) => {
                    L.push(`   ${po}: ${n0(P.total)} L (${P.qtd} fech., último ${quando(P.ultimo)}${P.nome ? ' · ' + P.nome : ''})`);
                    totPosto[po] = (totPosto[po] || 0) + P.total;
                });
                Object.entries(D.produtos).forEach(([p, v]) => { tot[p] = (tot[p] || 0) + v; });
            });
            if (!dias.length) L.push('', 'Nenhum fechamento no período.');
            else if (dias.length > 1) {
                L.push('', `TOTAL: ${n0(total)} L · média ${n0(total / dias.length)} L/dia em ${dias.length} dia(s)`);
                L.push('Por produto: ' + Object.entries(tot).map(([p, v]) => `${rot(p)} ${n0(v)}`).join(', '));
                L.push('Por posto: ' + Object.entries(totPosto).sort((a, b) => b[1] - a[1]).map(([p, v]) => `${p} ${n0(v)}`).join(', '));
            }
            return texto(L.join('\n'));
        });

    reg('fechamentos', 'Fechamentos de turno de um posto',
        'Fechamentos de turno de um posto num dia (dia das vendas): turno, responsável, e por produto estoque inicial, descarga, vendido e régua. Mostra correções e anulações.',
        { posto: z.string().describe('Nome do posto'), data: isoOk.optional().describe('Dia AAAA-MM-DD (padrão hoje)') },
        async ({ posto, data }) => {
            const p = postoValido(posto), dia = data || hoje();
            const { D, U } = m();
            const [ini] = U.limitesDoDia(U.somarDias(dia, -1));
            const [, fim] = U.limitesDoDia(U.somarDias(dia, 1));
            const hist = await D.buscarHistorico(p, ini, fim);
            const { validos } = D.analisarHistorico(hist);
            const doDia = validos.filter(v => v.dia === dia);
            const L = [`Fechamentos de ${p} em ${dataBR(dia)} (${doDia.length} válido(s))`];
            doDia.forEach(({ ts, reg }) => {
                L.push('', `${quando(ts)} · turno ${reg.turno ?? '?'} · ${reg.responsavelFechamento || reg.enviadoPorNome || ''}${reg.evento === 'correcao' ? ' · CORREÇÃO' + (reg.motivoCorrecao ? ' (' + reg.motivoCorrecao + ')' : '') : ''}`);
                Object.entries(reg.valores || {}).forEach(([prod, v]) => {
                    if (!v || [v.inicial, v.descarga, v.vendido, v.regua].every(x => x === '' || x === undefined)) return;
                    L.push(`   ${rot(prod)}: inicial ${n0(v.inicial)} | descarga ${v.descarga ? n0(v.descarga) : '–'} | vendido ${n0(v.vendido)} | régua ${n0(v.regua)}`);
                });
            });
            const outros = Object.entries(hist || {}).filter(([ts, r]) => r && ['anulacao', 'ajuste', 'encerrantes'].includes(r.evento) && m().D.diaDasVendas?.(Number(ts)) === dia);
            if (outros.length) L.push('', 'Outros registros: ' + outros.map(([ts, r]) => `${quando(ts)} ${r.evento}${r.motivo ? ' (' + r.motivo + ')' : ''}`).join('; '));
            if (!doDia.length) L.push('', 'Nenhum fechamento válido nesse dia.');
            return texto(L.join('\n'));
        });

    reg('evolucao_estoque', 'Evolução do estoque',
        'Evolução do estoque (igual à tela do sistema): estoque inicial + compras ± empréstimos − vendas = esperado; diferença = régua − esperado (tolerância 0,6%). Inclui os pontos a conferir (nota sem descarga, descarga sem nota, datas diferentes). Padrão: mês atual, todos os postos.',
        { posto: z.string().optional(), inicio: isoOk.optional().describe('padrão: dia 1 do mês atual'), fim: isoOk.optional().describe('padrão: hoje') },
        async ({ posto, inicio, fim }) => {
            const { E } = m();
            await carregarEmprestimos();
            const ini = inicio || hoje().slice(0, 8) + '01', f = fim || hoje();
            const lista = [];
            for (const p of postosDe(posto)) {
                try { lista.push(await E.calcularEvolucao(p, ini, f)); } catch (e) { lista.push({ posto: p, erro: e.message }); }
            }
            const L = [E.textoEvolucao(lista.filter(x => !x.erro))];
            lista.filter(x => x.erro).forEach(x => L.push(`${x.posto}: erro ao calcular (${x.erro})`));
            lista.filter(x => !x.erro && x.pontos?.length).forEach(ev => {
                L.push('', `Pontos a conferir · ${ev.posto}:`);
                ev.pontos.slice(0, 40).forEach(pt => L.push(`   [${E.TIPOS_PONTO[pt.tipo]?.titulo || pt.tipo}] ${pt.rot}: ${pt.texto}`));
                if (ev.pontos.length > 40) L.push(`   … e mais ${ev.pontos.length - 40}`);
            });
            return texto(L.join('\n'));
        });

    reg('evolucao_mensal', 'Evolução do estoque mês a mês',
        'Relatório mês a mês (igual ao botão "Mês a mês" do sistema): estoque inicial, compras, vendas, estoque final e diferença de cada mês, e a comparação com o mês anterior (% de crescimento de vendas, compras e estoque; meses incompletos comparados pela média por dia).',
        { meses: z.array(z.string().regex(/^\d{4}-\d{2}$/)).optional().describe('Meses AAAA-MM (padrão: todos desde o início da evolução)'), posto: z.string().optional(), detalhado: z.boolean().optional().describe('true = cada posto e produto; false = rede resumida') },
        async ({ meses, posto, detalhado }) => {
            const { E, M } = m();
            await carregarEmprestimos();
            let lista = E.mesesEvolucao().slice().reverse();
            if (meses?.length) lista = lista.filter(x => meses.includes(x.valor.slice(0, 7)));
            if (!lista.length) throw new Error('nenhum mês válido (a evolução começa em novembro/2026)');
            const res = await M.calcularMensal(postosDe(posto), lista);
            return texto(M.textoMensal(res, !!detalhado));
        });

    reg('cargas', 'Notas de combustível (cargas)',
        'Notas de compra de combustível lançadas: a caminho, recebidas (com descargas, parciais e transferências para outro posto) ou canceladas.',
        { posto: z.string().optional(), situacao: z.enum(['a_caminho', 'recebida', 'parcial', 'cancelada', 'todas']).optional().describe('padrão: todas'), dias: z.number().int().min(1).max(120).optional().describe('lançadas nos últimos N dias (padrão 15)') },
        async ({ posto, situacao, dias }) => {
            const { D } = m();
            const desde = Date.now() - (dias || 15) * 86400000;
            const L = [];
            for (const p of postosDe(posto)) {
                const lista = (await D.buscarCargas(p, 300)).filter(c => (c.criadoEm || 0) >= desde && (!situacao || situacao === 'todas' || c.status === situacao));
                if (!lista.length) continue;
                L.push('', `== ${p} == (${lista.length})`);
                lista.sort((a, b) => (b.criadoEm || 0) - (a.criadoEm || 0)).forEach(c => {
                    const itens = Object.entries(c.itens || {}).map(([pr, l]) => `${rot(pr)} ${n0(l)}`).join(', ');
                    L.push(`NF ${c.numero || '?'} · ${c.status} · ${itens}${c.valor ? ' · R$ ' + Number(c.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : ''}${c.fornecedor || c.emitente ? ' · ' + (c.fornecedor || c.emitente) : ''} · lançada ${quando(c.criadoEm)}`);
                    if (c.recebimento) L.push(`   recebida ${c.recebimento.data?.replace('T', ' ')} por ${c.recebimento.responsavel || c.recebimento.porNome || ''}`);
                    Object.values(c.descargas || {}).forEach(d => L.push(`   descarga ${d.data?.replace('T', ' ')} · ${Object.entries(d.itens || {}).map(([pr, l]) => `${rot(pr)} ${n0(l)}`).join(', ')}${d.transferencias ? ' · transferido: ' + Object.values(d.transferencias).map(t => `${t.posto} ${n0(t.litros)}`).join(', ') : ''}`));
                });
            }
            return texto((L.length ? [`Cargas${situacao && situacao !== 'todas' ? ' (' + situacao + ')' : ''} dos últimos ${dias || 15} dias`, ...L] : ['Nenhuma carga encontrada com esses filtros.']).join('\n'));
        });

    reg('emprestimos', 'Empréstimos entre postos',
        'Empréstimos de combustível entre postos: quem deve a quem, quanto já foi devolvido, e os quitados.',
        { situacao: z.enum(['abertos', 'quitados', 'todos']).optional().describe('padrão: abertos'), posto: z.string().optional() },
        async ({ situacao, posto }) => {
            const { F } = m();
            const p = posto ? postoValido(posto) : null;
            const todos = Object.entries(await ler(F.CAMINHO.emprestimos) || {}).map(([id, e]) => ({ id, ...e }));
            const sit = situacao || 'abertos';
            const lista = todos.filter(e => (!p || e.origem === p || e.destino === p) && (sit === 'todos' || (sit === 'quitados' ? e.status === 'pago' || Number(e.devolvido) >= Number(e.volume) : !(e.status === 'pago' || Number(e.devolvido) >= Number(e.volume)))))
                .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
            const L = [`Empréstimos ${sit}${p ? ' · ' + p : ''}: ${lista.length}`];
            lista.slice(0, 80).forEach(e => L.push(`${e.data ? dataBR(e.data) : quando(e.timestamp)} · ${e.origem} emprestou ${n0(e.volume)} L de ${e.produto} para ${e.destino} · devolvido ${n0(e.devolvido || 0)} · falta ${n0(Math.max(0, Number(e.volume) - Number(e.devolvido || 0)))}${e.status ? ' · ' + e.status : ''}`));
            return texto(L.join('\n'));
        });

    reg('registro_atividades', 'Registro de atividades',
        'O que foi feito no sistema (fechamentos, correções, notas, ajustes, logins…) nas últimas horas, com quem fez.',
        { horas: z.number().int().min(1).max(24 * 31).optional().describe('padrão 24'), busca: z.string().optional().describe('filtra pelo texto (posto, pessoa, ação)') },
        async ({ horas, busca }) => {
            const { D } = m();
            const fim = Date.now(), ini = fim - (horas || 24) * 3600000;
            let lista = await D.buscarLog(ini, fim);
            if (busca) { const b = busca.toLowerCase(); lista = lista.filter(r => JSON.stringify(r).toLowerCase().includes(b)); }
            const L = [`Atividades nas últimas ${horas || 24}h${busca ? ' com "' + busca + '"' : ''}: ${lista.length}`];
            lista.slice(0, 150).forEach(r => L.push(`${quando(r.quando)} · ${r.nome || r.email || ''}${r.posto ? ' · ' + r.posto : ''} · ${r.acao || ''}: ${r.detalhe || ''}`));
            if (lista.length > 150) L.push(`… e mais ${lista.length - 150}`);
            return texto(L.join('\n'));
        });

    reg('portal_frentista', 'Portal do Frentista',
        'Andamento dos treinamentos: cursos publicados, % concluído por posto, quem fez cada curso, notas das provas e quem ainda não fez o primeiro acesso.',
        { posto: z.string().optional() },
        async ({ posto }) => {
            const { TD } = m();
            const p = posto ? postoValido(posto) : null;
            const [cursos, equipe, prog, provas] = await Promise.all([TD.buscarCursos(), TD.buscarFrentistas(), TD.buscarTodoProgresso(), TD.buscarTodasProvas().catch(() => ({}))]);
            const pub = cursos.filter(c => c.ativo !== false && TD.aulasEmOrdem(c).length);
            const ativos = equipe.filter(f => f.ativo !== false && (!p || f.posto === p));
            const L = [`Portal do Frentista · ${pub.length} curso(s) publicado(s) · ${ativos.length} pessoa(s)${p ? ' em ' + p : ''}`];
            const porPosto = {};
            ativos.forEach(f => { (porPosto[f.posto] ||= []).push(f); });
            Object.entries(porPosto).forEach(([po, lista]) => {
                const feitos = lista.reduce((t, f) => t + pub.filter(c => TD.andamento(c, prog[f.usuario], provas[f.usuario]).completo).length, 0);
                const total = lista.length * pub.length;
                L.push('', `== ${po} == ${total ? pct(feitos / total) : '–'} concluído (${feitos}/${total})`);
                lista.forEach(f => L.push(`   ${f.nome} (${f.funcao || 'frentista'}, ${f.usuario}): ` + pub.map(c => { const a = TD.andamento(c, prog[f.usuario], provas[f.usuario]); return `${c.titulo} ${a.completo ? '✔' + (a.prova && a.nota !== null ? ' nota ' + a.nota + '%' : '') : a.faltaProva ? 'falta prova' : a.feitas + '/' + a.total}`; }).join(' | ')));
            });
            return texto(L.join('\n'));
        });

    reg('situacao_conector', 'Situação do conector',
        'Versão do Sistema Postos 2B carregada pelo conector, login usado e postos visíveis.',
        {},
        async () => texto([`Sistema Postos 2B versão ${S.versao} (carregada ${quando(S.carregadoEm)})`, `Login: ${S.email} (somente leitura)`, `Postos: ${m().D.estado.postos.join(', ')}`, `Hoje (dia das vendas): ${dataBR(hoje())}`].join('\n')));
}
