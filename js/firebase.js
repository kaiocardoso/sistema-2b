// Conexão com o Firebase (banco + login)
// A biblioteca do Firebase fica guardada no próprio site (js/vendor): não depende do gstatic.com, que alguns provedores bloqueiam
import { initializeApp, deleteApp } from "./vendor/firebase-10.8.0.js";
import { getDatabase, ref, set, get, update, push, serverTimestamp, onValue, query, orderByChild, orderByKey, equalTo, startAt, endAt, limitToLast } from "./vendor/firebase-10.8.0.js";
import { getAuth, initializeAuth, inMemoryPersistence, createUserWithEmailAndPassword, updatePassword, signInWithEmailAndPassword, signOut, onAuthStateChanged, setPersistence, browserSessionPersistence } from "./vendor/firebase-10.8.0.js";
import { firebaseConfig } from "./config.js";

const app = initializeApp(firebaseConfig);
export const db = getDatabase(app);
export const auth = getAuth(app);

// A sessão dura enquanto a aba estiver aberta
try { await setPersistence(auth, browserSessionPersistence); } catch (e) { console.warn('Persistência padrão', e); }

export { ref, set, get, update, push, serverTimestamp, onValue, query, orderByChild, orderByKey, equalTo, startAt, endAt, limitToLast, signInWithEmailAndPassword, signOut, onAuthStateChanged };

// Caminhos no banco (os mesmos desde a primeira versão do sistema)
export const CAMINHO = {
    perfis: 'perfis',
    dados: 'postos_2b_dados_oficial',
    historico: 'postos_2b_historico',
    emprestimos: 'postos_2b_emprestimos',
    log: 'postos_2b_log',
    afericoes: 'postos_2b_afericoes',
    manutencao: 'postos_2b_manutencao', cargas: 'postos_2b_cargas', descargas: 'postos_2b_descargas',
    treino: 'postos_2b_treino',
    compras: 'postos_2b_compras', precosBB: 'postos_2b_precos_bb', distribuidoras: 'postos_2b_distribuidoras', comprasRegras: 'postos_2b_compras_regras'
};

// Cria o login de outra pessoa (frentista) sem desconectar quem está usando o sistema:
// usa uma segunda conexão, só na memória, que é desfeita logo depois.
export async function criarLogin(email, senha) {
    const app2 = initializeApp(firebaseConfig, 'cadastro-' + Date.now());
    try {
        const auth2 = initializeAuth(app2, { persistence: inMemoryPersistence });
        await createUserWithEmailAndPassword(auth2, email, senha);
        await signOut(auth2);
    } finally { try { await deleteApp(app2); } catch (e) { /* já desfeita */ } }
}

// A própria pessoa troca a senha dela
export async function trocarMinhaSenha(nova) {
    if (!auth.currentUser) throw new Error('Entre de novo no sistema.');
    await updatePassword(auth.currentUser, nova);
}
