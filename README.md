# PRIRTEM - Gestion Stock & Approvisionnement (React + Node/Express + PostgreSQL)

V1 locale pour gérer :
- Inventaire (stocks)
- Bons d'entrée
- Bons de sortie (workflow Demandeur -> Logistique -> RAF)
- Historique mouvements + filtres
- Import XLSX (tes fichiers existants)
- Export CSV/Excel + impression

## Stack
- Frontend : React (Vite) + MUI + React Router
- Backend : Node.js + Express + JWT (auth) + PostgreSQL
- DB : PostgreSQL (Docker recommandé)

---

## 1) Lancer la base PostgreSQL (Docker)
À la racine:
```bash
docker compose up -d
```

DB par défaut:
- host: localhost
- port: 5432
- db: prirtem_stock
- user: postgres
- pass: postgres

---

## 2) Backend (Express)
```bash
cd backend
cp .env.example .env
npm i
npm run db:migrate
npm run db:seed
npm run dev
```

Backend écoute sur: http://localhost:4000

Compte admin seed:
- username: admin
- password: admin1234

---

## 3) Frontend (React)
```bash
cd frontend
cp .env.example .env
npm i
npm run dev
```

Frontend écoute sur: http://localhost:5173

---

## 4) Import XLSX (tes fichiers)
- Connecte-toi en **LOGISTIQUE** ou **ADMIN**
- Menu **Importation XLSX**
- Upload un .xlsx (le backend détecte la catégorie via le nom de fichier)
- Le système :
  - crée/maj les articles
  - importe les entrées/sorties historiques (sans doublons via hash)

---

## 5) Workflow Demande
1. **Demandeur** crée une demande (statut DRAFT) -> Soumettre (SUBMITTED)
2. **Logistique** valide niveau 1 :
   - ajuste Quantité livrée (<= demandée)
   - Approve => LOG_APPROVED (ou Reject => REJECTED)
3. **RAF** valide final :
   - Approve => RAF_APPROVED + sortie stock (interdit stock négatif)
   - Reject => REJECTED

---

## 6) Impression (templates)
- Bon de sortie : depuis le détail demande (quand RAF_APPROVED)
- Bon d'entrée : depuis la page Bon d'entrée (après création)

> Les templates sont inspirés des images fournies : colonnes + signatures.

---

## 7) Arborescence
- backend/ : API + import/export + DB migrations
- frontend/ : UI + routes role-based + impression

---

## Notes
- Prix & montants en Ariary sont stockés en **INTEGER**.
- Quantités en **NUMERIC(14,3)** (certains articles peuvent être non-entiers).
- Stock négatif interdit : check côté backend (transaction + lock item_stock).

