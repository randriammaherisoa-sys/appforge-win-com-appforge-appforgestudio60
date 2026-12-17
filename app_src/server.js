/**
 * Serveur Express & Proxy sécurisé Neon Serverless PostgreSQL pour AppForge Studio
 * Élimine définitivement les erreurs CORS et protège la chaîne DATABASE_URL côté serveur.
 */
import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { neon } from '@neondatabase/serverless';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

// Autorise le frontend AppForge Studio (ou tout domaine configuré via ALLOWED_ORIGIN)
app.use(cors({
    origin: process.env.ALLOWED_ORIGIN || true,
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization']
}));

// Limite augmentée à 50mb pour supporter les archives .ZIP, médias et icônes HD en Base64
app.use(express.json({ limit: '50mb' }));

// Sert le fichier index.html statique d'AppForge Studio
app.use(express.static(__dirname));

/**
 * Route de santé pour Render Health Check
 */
app.get('/api/health', (req, res) => {
    res.json({
        status: 'ok',
        neonConfigured: Boolean(process.env.DATABASE_URL),
        timestamp: Date.now()
    });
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

app.listen(PORT, () => {
    console.log(`AppForge Studio & Neon Proxy actifs sur http://localhost:${PORT}`);
});
