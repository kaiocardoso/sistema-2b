// Carrega a lógica do próprio Sistema Postos 2B (os mesmos arquivos do site) e entra no Firebase
// com o login somente leitura do conector. Assim as contas (vendas, evolução, mês a mês) saem
// exatamente iguais às da tela.
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as fb from './firebase-node.mjs';

const SITE = (process.env.POSTOS_SITE || 'https://kaiocardoso.github.io/sistema-2b/').replace(/\/?$/, '/');
const PASTA = process.env.POSTOS_CACHE || '/var/lib/postos2b-mcp/sistema';

export const S = { versao: null, carregadoEm: null, modulos: null, email: null };

async function baixar(caminho) {
    const r = await fetch(SITE + caminho, { cache: 'no-store' });
    if (!r.ok) throw new Error(`não consegui baixar ${caminho} do site (${r.status})`);
    return r.text();
}

// Lê do sw.js a versão do sistema e a lista de arquivos .js
export async function versaoNoSite() {
    const sw = await baixar('sw.js');
    const versao = (sw.match(/VERSAO\s*=\s*'([^']+)'/) || [])[1];
    if (!versao) throw new Error('não achei a versão no sw.js do site');
    const arquivos = [...sw.matchAll(/'\.\/(js\/[^']+\.js)'/g)].map(m => m[1]).filter(a => !a.includes('/vendor/'));
    return { versao, arquivos };
}

async function prepararArquivos() {
    const { versao, arquivos } = await versaoNoSite();
    const dir = join(PASTA, versao.replace(/[^\w.-]/g, '_'));
    await mkdir(join(dir, 'js'), { recursive: true });
    // os arquivos do site são módulos (import/export); no Node 18 isso precisa estar dito num package.json
    await writeFile(join(dir, 'package.json'), '{"type":"module"}\n');
    // ponte: o firebase.js do site importa a biblioteca do navegador; aqui usamos a do Node
    await writeFile(join(dir, 'js', 'firebase-ponte.mjs'), Object.keys(globalThis.__fb2b).map(k => `export const ${k} = globalThis.__fb2b.${k};`).join('\n') + '\n');
    for (const a of arquivos) {
        let txt = await baixar(a);
        txt = txt.replace(/["']\.\/vendor\/firebase-[\d.]+\.js["']/g, '"./firebase-ponte.mjs"');
        await writeFile(join(dir, a), txt);
    }
    return { versao, dir };
}

export async function carregar({ email, senha }) {
    globalThis.__fb2b = { ...fb, browserSessionPersistence: fb.inMemoryPersistence };
    const { versao, dir } = await prepararArquivos();
    const imp = (nome) => import(pathToFileURL(join(dir, 'js', nome)).href);
    const F = await imp('firebase.js');
    await fb.signInWithEmailAndPassword(F.auth, email, senha);
    const D = await imp('dados.js');
    const perfil = await D.carregarPerfil(email);
    if (!perfil) throw new Error(`o login ${email} não tem perfil no sistema (crie em Sistema Postos 2B → Conector do Claude)`);
    D.iniciarEstado(perfil);
    const [C, E, M, V, U, TD] = await Promise.all([imp('config.js'), imp('evolucao.js'), imp('evolucao-mensal.js'), imp('vendas.js'), imp('util.js'), imp('treino-dados.js')]);
    S.modulos = { F, D, C, E, M, V, U, TD };
    S.versao = versao; S.carregadoEm = new Date(); S.email = email;
    // apaga versões antigas guardadas
    try {
        const { readdir } = await import('node:fs/promises');
        for (const v of await readdir(PASTA)) if (join(PASTA, v) !== dir) await rm(join(PASTA, v), { recursive: true, force: true });
    } catch (e) { /* sem problema */ }
    return S;
}

// lê um caminho do banco
export async function ler(caminho) {
    const { F } = S.modulos;
    const snap = await fb.get(fb.ref(F.db, caminho));
    return snap.val();
}

export const lerConfig = async (arq) => existsSync(arq) ? JSON.parse(await readFile(arq, 'utf8')) : {};
