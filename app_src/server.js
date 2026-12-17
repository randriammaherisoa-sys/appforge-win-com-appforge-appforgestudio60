/**
 * Serveur Express & Proxy sécurisé Neon Serverless PostgreSQL pour AppForge Studio
 * Inclut une protection par mot de passe (HTTP Basic Auth) pour empêcher l'accès non autorisé
 * si le lien Render est partagé accidentellement.
 */
import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { neon } from '@neondatabase/serverless';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;
const SESSION_COOKIE_NAME = 'appforge_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 jours

// Autorise le frontend AppForge Studio (ou tout domaine configuré via ALLOWED_ORIGIN)
app.use(cors({
    origin: process.env.ALLOWED_ORIGIN || true,
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true
}));

// Limite augmentée à 50mb pour supporter les archives .ZIP, médias et icônes HD en Base64
app.use(express.json({ limit: '50mb' }));

/**
 * Utilitaire : parse les cookies HTTP sans dépendance externe
 */
function parseCookies(cookieHeader = '') {
    return cookieHeader.split(';').reduce((acc, part) => {
        const idx = part.indexOf('=');
        if (idx === -1) return acc;
        const key = part.slice(0, idx).trim();
        const val = decodeURIComponent(part.slice(idx + 1).trim());
        acc[key] = val;
        return acc;
    }, {});
}

/**
 * Utilitaire : hachage sécurisé de mot de passe via Node crypto.scryptSync
 */
function hashPassword(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
    if (!storedHash || !storedHash.includes(':')) return false;
    const [salt, keyHex] = storedHash.split(':');
    const derived = crypto.scryptSync(password, salt, 64);
    const keyBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== keyBuf.length) return false;
    return crypto.timingSafeEqual(derived, keyBuf);
}

function getSql() {
    const dbUrl = process.env.DATABASE_URL;
    if (!dbUrl) throw new Error('Variable d’environnement DATABASE_URL manquante sur Render.');
    return neon(dbUrl);
}

/**
 * Initialise les tables d'authentification et de sauvegarde globale dans Neon
 */
async function ensureAuthTables() {
    if (!process.env.DATABASE_URL) return;
    const sql = getSql();
    await sql`
        CREATE TABLE IF NOT EXISTS appforge_users (
            id SERIAL PRIMARY KEY,
            email TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
    `;
    await sql`
        CREATE TABLE IF NOT EXISTS appforge_sessions (
            token TEXT PRIMARY KEY,
            user_email TEXT NOT NULL REFERENCES appforge_users(email) ON DELETE CASCADE,
            expires_at TIMESTAMPTZ NOT NULL,
            created_at TIMESTAMPTZ DEFAULT NOW()
        )
    `;
    await sql`
        CREATE TABLE IF NOT EXISTS appforge_full_backups (
            user_email TEXT PRIMARY KEY REFERENCES appforge_users(email) ON DELETE CASCADE,
            payload JSONB NOT NULL,
            updated_at TIMESTAMPTZ DEFAULT NOW()
        )
    `;

    // Crée ou met à jour le compte propriétaire si ADMIN_EMAIL et APP_PASSWORD sont définis sur Render
    const adminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    const adminPass = process.env.APP_PASSWORD || '';
    if (adminEmail && adminPass) {
        const existing = await sql`SELECT email FROM appforge_users WHERE email = ${adminEmail}`;
        if (!existing.length) {
            const pwdHash = hashPassword(adminPass);
            await sql`INSERT INTO appforge_users (email, password_hash) VALUES (${adminEmail}, ${pwdHash})`;
            console.log(`[Auth Neon] Compte propriétaire initialisé : ${adminEmail}`);
        }
    }
}

/**
 * Route de santé publique pour Render Health Check (ne nécessite pas de mot de passe)
 */
app.get('/api/health', (req, res) => {
    res.json({
        status: 'ok',
        neonConfigured: Boolean(process.env.DATABASE_URL),
        authMode: 'neon-email-session',
        timestamp: Date.now()
    });
});

/**
 * Page de connexion élégante (si l'utilisateur n'est pas authentifié)
 */
function renderLoginPage(errorMsg = '') {
    const errHtml = errorMsg
        ? `<div style="background:rgba(244,63,94,0.12);border:1px solid rgba(244,63,94,0.4);color:#fda4af;padding:10px 14px;border-radius:12px;font-size:12px;margin-bottom:14px;">${errorMsg}</div>`
        : '';
    return `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>Connexion — AppForge Studio</title>
<style>
  body { margin:0; font-family:Inter,system-ui,sans-serif; background:#050914; color:#f1f5f9; min-height:100vh; display:flex; align-items:center; justify-content:center; padding:16px; }
  .card { width:100%; max-width:380px; background:#0d152a; border:1px solid #1e293b; border-radius:24px; padding:28px; box-shadow:0 24px 60px rgba(0,0,0,0.6); }
  h1 { margin:0 0 6px; font-size:22px; }
  p { margin:0 0 20px; font-size:13px; color:#94a3b8; }
  label { display:block; font-size:12px; font-weight:700; margin-bottom:6px; color:#cbd5e1; }
  input { width:100%; box-sizing:border-box; padding:12px 14px; border-radius:12px; border:1px solid #334155; background:#050914; color:#fff; font-size:14px; margin-bottom:14px; }
  input:focus { outline:none; border-color:#3DDC84; }
  button { width:100%; padding:13px; border:none; border-radius:12px; background:linear-gradient(90deg,#3DDC84,#14b8a6); color:#050914; font-weight:800; font-size:14px; cursor:pointer; }
</style>
</head>
<body>
  <div class="card">
    <h1>AppForge <span style="color:#3DDC84;">Studio</span></h1>
    <p>Accès privé sécurisé via Neon PostgreSQL</p>
    ${errHtml}
    <form method="POST" action="/api/auth/login">
      <label for="email">Adresse e-mail</label>
      <input type="email" id="email" name="email" placeholder="votre@email.com" required autofocus>
      <label for="password">Mot de passe</label>
      <input type="password" id="password" name="password" placeholder="••••••••" required>
      <button type="submit">Se connecter</button>
    </form>
  </div>
</body>
</html>`;
}

// Parse aussi les formulaires HTML classiques pour /api/auth/login
app.use(express.urlencoded({ extended: true }));

/**
 * Authentification réelle via Neon (Email + Mot de passe)
 */
app.post('/api/auth/login', async (req, res) => {
    try {
        const email = String(req.body?.email || '').trim().toLowerCase();
        const password = String(req.body?.password || '');
        if (!email || !password) {
            return res.status(400).send(renderLoginPage('Veuillez saisir votre e-mail et votre mot de passe.'));
        }

        const sql = getSql();
        const rows = await sql`SELECT email, password_hash FROM appforge_users WHERE email = ${email}`;
        if (!rows.length || !verifyPassword(password, rows[0].password_hash)) {
            return res.status(401).send(renderLoginPage('Identifiants invalides.'));
        }

        const token = crypto.randomBytes(32).toString('hex');
        const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
        await sql`
            INSERT INTO appforge_sessions (token, user_email, expires_at)
            VALUES (${token}, ${email}, ${expiresAt})
        `;

        res.setHeader(
            'Set-Cookie',
            `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`
        );

        if (req.headers.accept && req.headers.accept.includes('application/json')) {
            return res.json({ ok: true, email });
        }
        return res.redirect('/');
    } catch (err) {
        console.error('[Auth Login Error]', err?.message || err);
        return res.status(500).send(renderLoginPage('Erreur serveur lors de la connexion.'));
    }
});

/**
 * Déconnexion
 */
app.post('/api/auth/logout', async (req, res) => {
    try {
        const cookies = parseCookies(req.headers.cookie || '');
        const token = cookies[SESSION_COOKIE_NAME];
        if (token && process.env.DATABASE_URL) {
            const sql = getSql();
            await sql`DELETE FROM appforge_sessions WHERE token = ${token}`;
        }
    } catch (e) {}
    res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Max-Age=0`);
    return res.redirect('/login');
});

app.get('/login', (req, res) => res.send(renderLoginPage()));

/**
 * Middleware de protection par session Neon PostgreSQL
 */
async function requireAuth(req, res, next) {
    // Si DATABASE_URL n'est pas encore configuré, ne bloque pas en local
    if (!process.env.DATABASE_URL) return next();

    try {
        const cookies = parseCookies(req.headers.cookie || '');
        const token = cookies[SESSION_COOKIE_NAME];
        if (token) {
            const sql = getSql();
            const rows = await sql`
                SELECT user_email, expires_at FROM appforge_sessions
// Protège tout le site (index.html, fichiers statiques) ET la route /api/sql
app.use(requireAuth);

/**
 * Route de vérification du mot de passe pour les actions sensibles
 * (suppression de projet, vidage de la corbeille).
 */
app.post('/api/auth/verify-password', (req, res) => {
    const expectedPass = process.env.APP_PASSWORD;
    // Si aucun APP_PASSWORD n'est défini sur Render, on autorise par défaut
    if (!expectedPass) {
        return res.json({ valid: true });
    }
    const { password } = req.body || {};
    if (typeof password === 'string' && password === expectedPass) {
        return res.json({ valid: true });
    }
    return res.status(401).json({ valid: false, error: 'Mot de passe incorrect.' });
});

// Sert le fichier index.html statique d'AppForge Studio
app.use(express.static(__dirname));

/**
 * Export COMPLET : sauvegarde tout (projets, préférences, personnalisations, corbeille, paramètres)
 */
app.get('/api/backup/export', async (req, res) => {
    try {
        const sql = getSql();
        const rows = await sql`
            SELECT payload, updated_at FROM appforge_full_backups
            WHERE user_email = ${req.userEmail}
        `;
        return res.json({
            userEmail: req.userEmail,
            exportedAt: new Date().toISOString(),
            updatedAt: rows[0]?.updated_at || null,
            payload: rows[0]?.payload || {}
        });
    } catch (err) {
        return res.status(500).json({ error: err?.message || 'Erreur lors de l’export complet.' });
    }
});

/**
 * Import COMPLET : restaure l'intégralité des projets, préférences et personnalisations
 */
app.post('/api/backup/import', async (req, res) => {
    try {
        const payload = req.body?.payload;
        if (!payload || typeof payload !== 'object') {
            return res.status(400).json({ error: 'Payload de sauvegarde invalide.' });
        }
        const sql = getSql();
        await sql`
            INSERT INTO appforge_full_backups (user_email, payload, updated_at)
            VALUES (${req.userEmail}, ${JSON.stringify(payload)}::jsonb, NOW())
            ON CONFLICT (user_email)
            DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
        `;
        return res.json({ ok: true, savedAt: new Date().toISOString() });
    } catch (err) {
        return res.status(500).json({ error: err?.message || 'Erreur lors de la sauvegarde complète.' });
    }
});

/**
 * Route Proxy SQL sécurisée vers Neon PostgreSQL
 * Attend : { query: "SELECT ...", params: [...] }
 */
app.post('/api/sql', async (req, res) => {
    try {
        const dbUrl = process.env.DATABASE_URL;
        if (!dbUrl) {
            return res.status(500).json({
                error: 'Variable d’environnement DATABASE_URL manquante sur Render.'
            });
        }

        const { query, params } = req.body || {};
        if (!query || typeof query !== 'string') {
            return res.status(400).json({
                error: 'Requête SQL invalide ou manquante.'
            });
        }

        const sql = neon(dbUrl);
        const rows = typeof sql.query === 'function'
            ? await sql.query(query, Array.isArray(params) ? params : [])
            : await sql(query, Array.isArray(params) ? params : []);

        return res.json({
            rows: Array.isArray(rows) ? rows : (rows?.rows || [])
        });
    } catch (err) {
        console.error('[Neon Proxy Error]', err?.message || err);
        return res.status(500).json({
            error: err?.message || 'Erreur lors de l’exécution SQL sur Neon.'
        });
    }
});

// Fallback SPA vers index.html
app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

ensureAuthTables()
    .catch(err => console.error('[Init Auth Tables Warning]', err?.message || err))
    .finally(() => {
        app.listen(PORT, () => {
            console.log(`AppForge Studio & Neon Auth Proxy actifs sur http://localhost:${PORT}`);
        });
    });
