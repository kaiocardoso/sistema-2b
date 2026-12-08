// Biblioteca do Firebase (versão para Node), a mesma versão usada no site
export { initializeApp, deleteApp } from "firebase/app";
export { getDatabase, ref, set, get, update, push, serverTimestamp, onValue, query, orderByChild, orderByKey, equalTo, startAt, endAt, limitToLast } from "firebase/database";
export { getAuth, initializeAuth, inMemoryPersistence, createUserWithEmailAndPassword, updatePassword, signInWithEmailAndPassword, signOut, onAuthStateChanged, setPersistence } from "firebase/auth";
