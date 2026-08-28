# KrishiDirect

Farm to Consumer. Fair Prices. Smarter Logistics.

## Run

1. Copy `.env.example` to `.env` and change `JWT_SECRET`.
2. Install backend dependencies: `cd backend && npm install`.
3. Start: `npm start` from `backend/` (or `npm run dev`).
4. Open `http://localhost:3000`.

If `DATABASE_URL` is unavailable, the app automatically uses embedded PGlite. Gemini and Stripe are optional for the demo; the application has fallbacks.

## Demo accounts
All seeded demo accounts use `Demo@123`. Example: `admin@krishidirect.demo`, `ramesh.patil@krishidirect.demo`, `priya.mehta@krishidirect.demo`, `imran.driver@krishidirect.demo`.

## Main flows
- Consumer: marketplace → cart → address → demo/Stripe test payment → tracking.
- Farmer/FPO: dashboard → products → orders → inventory → earnings → AI.
- Delivery: claim unassigned delivery → tracking.
- Admin: overview → users → enable/disable.

This is a development/hackathon demo. Never use seeded credentials or test payment configuration in production.
