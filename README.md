# Scoreboard — Vercel + Supabase

Personal daily grading system. 70% the four, 30% the rest. One user (you), data synced across devices.

## Setup (once, ~5 minutes)

1. **Database** — Supabase dashboard → SQL Editor → paste `schema.sql` → Run.
2. **Your account** — Supabase → Authentication → Users → Add user → your email + a strong password (this is your login). Then Authentication → Sign In / Providers → turn OFF "Allow new users to sign up" so nobody else can create an account.
3. **Project URL** — Supabase → Project Settings → API → copy the Project URL into `.env` as `VITE_SUPABASE_URL`. The publishable key is already filled in.
4. **Run locally (optional)** — `npm install && npm run dev`
5. **Deploy** — either:
   - `npm i -g vercel && vercel` from this folder, or
   - push the folder to a GitHub repo and import it in vercel.com.
   In Vercel → Project → Settings → Environment Variables, add the same two vars from `.env`, then deploy.

Open the URL on your phone and laptop, sign in once on each. Done.

## Notes

- Only the publishable key lives in this project. It is designed to be public. The secret key and DB password are NOT used anywhere — rotate them if they were ever exposed.
- Data is protected by Row Level Security: every row is scoped to your user id.
- The app refetches when you return to the tab, so phone and laptop stay in sync.
