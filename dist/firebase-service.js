import { createInitialState } from './timer-core.js';

const CDN_BASE = 'https://www.gstatic.com/firebasejs/10.12.2';
let auth;
let database;
let authSdk;
let dbSdk;

export function isFirebaseConfigured() {
  const config = window.__FIREBASE_CONFIG__;
  return Boolean(config?.apiKey && config?.databaseURL);
}

export async function initializeFirebase() {
  try {
    const [appSdk, authModule, dbModule] = await Promise.all([
      import(`${CDN_BASE}/firebase-app.js`),
      import(`${CDN_BASE}/firebase-auth.js`),
      import(`${CDN_BASE}/firebase-database.js`)
    ]);
    const app = appSdk.initializeApp(window.__FIREBASE_CONFIG__);
    auth = authModule.getAuth(app);
    database = dbModule.getDatabase(app);
    authSdk = authModule;
    dbSdk = dbModule;
    return true;
  } catch (error) {
    console.warn('Cloud sync could not initialize.', error);
    return false;
  }
}

export function onAuthState(callback) {
  return authSdk.onAuthStateChanged(auth, callback);
}

export function signInWithGoogle() {
  const provider = new authSdk.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return authSdk.signInWithPopup(auth, provider);
}

export function signOutUser() {
  return authSdk.signOut(auth);
}

function userRef(uid) {
  return dbSdk.ref(database, `users/${uid}`);
}

export function subscribeToCloud(uid, onUpdate, onError) {
  return dbSdk.onValue(userRef(uid), snapshot => onUpdate(snapshot.val()), onError);
}

export function subscribeToConnection(callback) {
  return dbSdk.onValue(dbSdk.ref(database, '.info/connected'), snapshot => callback(snapshot.val() === true));
}

// Firebase may retry against a newer snapshot. Apply a control only to the
// revision the user saw, and commit the session and break in the same write.
export function applyTimerTransition(userData, expectedVersion, transition) {
  const timer = userData?.activeTimer ?? createInitialState();
  if (timer.version !== expectedVersion) return undefined;

  const { nextState, session } = transition(timer);
  if (nextState === timer) return undefined;

  const nextData = { ...userData, activeTimer: nextState };
  if (session) {
    nextData.sessions = { ...userData?.sessions, [session.id]: session };
  }
  return nextData;
}

export function changeCloudTimer(uid, expectedVersion, transition) {
  return dbSdk.runTransaction(
    userRef(uid),
    data => applyTimerTransition(data, expectedVersion, transition),
    { applyLocally: false }
  );
}

export function deleteRemoteSession(uid, sessionId) {
  return dbSdk.remove(dbSdk.child(userRef(uid), `sessions/${sessionId}`));
}

export async function uploadLocalSessionsToCloud(uid, sessions) {
  const sessionsRef = dbSdk.child(userRef(uid), 'sessions');
  await dbSdk.runTransaction(sessionsRef, current => {
    const merged = { ...current };
    for (const session of sessions) {
      if (!Object.hasOwn(merged, session.id)) merged[session.id] = session;
    }
    return merged;
  }, { applyLocally: false });
}
